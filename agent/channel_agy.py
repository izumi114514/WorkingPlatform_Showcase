#!/usr/bin/env python3
"""生产渠道 · Antigravity CLI：本机套餐额度渠道。

从 agent_runtime.py 拆出，逻辑未改。
"""

import datetime
import json
import os
import re
import shutil
import subprocess
import tempfile
import time
from report_docx import write_report_docx

from agent.execution import (
    _run_execution_process,
    beijing_time_context,
    format_info_research_time_guide,
    is_info_research_category,
)
from agent.sandbox import PROCESS_DIR, REPORT_DOCX, REPORT_DRAFT, SHOWCASE_DIR, list_sandbox_files
from agent.delivery import delivery_contract, parse_delivery_reply, requires_word_file, text_delivery_problem


AGY_CLI_TIMEOUT = 360

_AGY_WEB_SEARCH_NAMES = {
    "web_search", "search_web", "google_search", "bing_search",
    "tavily_search", "internet_search", "websearch",
}
_AGY_URL_FETCH_NAMES = {
    "fetch_url", "web_fetch", "read_url_content", "url_fetch",
    "get_url", "browse_url", "webfetch",
}


def strip_agy_model_prefix(model):
    raw = str(model or "").strip()
    if raw.lower().startswith("agy:"):
        return raw[4:].strip()
    return raw


def resolve_agy_cli_binary(custom_path=""):
    """查找本机 Antigravity CLI (agy) 可执行文件路径。"""
    candidates = []
    if custom_path:
        cp = os.path.expanduser(str(custom_path).strip().strip('"').strip("'"))
        if cp:
            candidates.append(cp)
    for env_key in ("AGY_CLI_PATH", "ANTIGRAVITY_CLI_PATH"):
        ev = (os.environ.get(env_key) or "").strip()
        if ev:
            candidates.append(os.path.expanduser(ev))
    for name in ("agy", "agy.exe"):
        found = shutil.which(name)
        if found:
            candidates.append(found)
    if os.name == "nt":
        local_app = os.environ.get("LOCALAPPDATA") or os.path.expanduser(r"~\AppData\Local")
        candidates.extend([
            r"D:\antigravityCLI\bin\agy.exe",
            r"D:\antigravityCLI\agy.exe",
            os.path.join(local_app, "agy", "bin", "agy.exe"),
        ])
    else:
        candidates.extend([
            os.path.expanduser("~/.local/bin/agy"),
            os.path.expanduser("~/bin/agy"),
            "/usr/local/bin/agy",
        ])

    for path in candidates:
        if path and os.path.isfile(path):
            return path
    raise RuntimeError(
        "未在本机找到 Antigravity CLI（agy）。请先在 PowerShell 运行 "
        "`irm https://antigravity.google/cli/install.ps1 | iex` 安装，或在「配置模型 → Antigravity CLI」中填写 agy.exe 完整路径。"
    )


def _extract_last_json_object(stdout_text):
    text = str(stdout_text or "").strip()
    if not text:
        return None
    try:
        obj = json.loads(text)
        if isinstance(obj, dict):
            return obj
    except Exception:
        pass
    for line in reversed(text.splitlines()):
        line = line.strip()
        if line.startswith("{") and line.endswith("}"):
            try:
                obj = json.loads(line)
                if isinstance(obj, dict):
                    return obj
            except Exception:
                continue
    return None


def _canonical_agy_web_tool(raw_name):
    name = str(raw_name or "").strip().lower()
    if ":" in name:
        name = name.rsplit(":", 1)[-1]
    if "." in name:
        name = name.rsplit(".", 1)[-1]
    if name in _AGY_WEB_SEARCH_NAMES:
        return "web_search"
    if name in _AGY_URL_FETCH_NAMES:
        return "fetch_url"
    return ""


def _summarize_agy_tool_args(args):
    if isinstance(args, str):
        return args.strip()[:72]
    if isinstance(args, dict):
        for key in ("query", "url", "q", "search_query", "uri"):
            val = args.get(key)
            if isinstance(val, str) and val.strip():
                return val.strip()[:72]
    return ""


def _parse_agy_stream_output(stdout_text):
    """解析 Antigravity CLI 的 json / stream-json 输出，提取最终结果对象与内部联网工具调用轨迹。"""
    text = str(stdout_text or "").strip()
    if not text:
        return None, []

    objects = []
    try:
        whole = json.loads(text)
        if isinstance(whole, dict):
            objects.append(whole)
        elif isinstance(whole, list):
            objects.extend(item for item in whole if isinstance(item, dict))
    except Exception:
        for raw_line in text.splitlines():
            line = raw_line.strip()
            if not (line.startswith("{") and line.endswith("}")):
                continue
            try:
                item = json.loads(line)
            except Exception:
                continue
            if isinstance(item, dict):
                objects.append(item)

    if not objects:
        return None, []

    result_obj = None
    text_chunks = []
    pending_calls = {}
    tracked_calls = []

    def _record_call(raw_name, call_id="", args=None, ok=None):
        canonical = _canonical_agy_web_tool(raw_name)
        if not canonical:
            return
        entry = {
            "tool": canonical,
            "rawName": str(raw_name or "").strip(),
            "args": _summarize_agy_tool_args(args),
            "ok": ok,  # True / False / None（尚未确认结果）
        }
        tracked_calls.append(entry)
        if call_id:
            pending_calls[str(call_id)] = entry

    def _apply_result(call_id="", raw_name="", ok=True):
        entry = pending_calls.get(str(call_id)) if call_id else None
        if entry is None and raw_name:
            canonical = _canonical_agy_web_tool(raw_name)
            for cand in reversed(tracked_calls):
                if cand["tool"] == canonical and cand["ok"] is None:
                    entry = cand
                    break
            if entry is None and canonical:
                _record_call(raw_name, call_id=call_id, ok=ok)
                return
        if entry is not None:
            entry["ok"] = bool(ok)

    def _status_to_ok(node):
        if not isinstance(node, dict):
            return None
        if node.get("is_error") is True or node.get("isError") is True:
            return False
        if node.get("ok") is False or node.get("success") is False:
            return False
        if isinstance(node.get("error"), str) and node["error"].strip():
            return False
        if isinstance(node.get("error"), dict) and node["error"]:
            return False
        status = str(node.get("status") or "").strip().upper()
        if status in ("ERROR", "FAILED", "FAILURE", "DENIED", "CANCELLED", "TIMEOUT"):
            return False
        if status in ("SUCCESS", "OK", "COMPLETED", "DONE"):
            return True
        if node.get("ok") is True or node.get("success") is True or node.get("is_error") is False or node.get("isError") is False:
            return True
        return None

    def _inspect(node):
        if isinstance(node, list):
            for elem in node:
                _inspect(elem)
            return
        if not isinstance(node, dict):
            return

        kind = str(node.get("type") or node.get("event") or "").strip().lower()

        # Tool call block: Anthropic tool_use / Gemini functionCall / AGY tool_call
        if kind in ("tool_use", "tool_call", "function_call"):
            name = node.get("name") or node.get("tool") or node.get("tool_name") or node.get("toolName")
            call_id = node.get("id") or node.get("tool_use_id") or node.get("call_id") or node.get("callId") or ""
            args = node.get("input") if "input" in node else (node.get("arguments") or node.get("args"))
            _record_call(name, call_id=call_id, args=args, ok=_status_to_ok(node))
        elif kind in ("tool_result", "function_response"):
            call_id = node.get("tool_use_id") or node.get("call_id") or node.get("callId") or node.get("id") or ""
            name = node.get("name") or node.get("tool") or node.get("tool_name") or node.get("toolName") or ""
            ok = _status_to_ok(node)
            _apply_result(call_id=call_id, raw_name=name, ok=(True if ok is None else ok))

        # Nested camelCase / snake_case tool call / result envelopes
        for key in ("tool_call", "toolCall", "function_call", "functionCall"):
            sub = node.get(key)
            if isinstance(sub, dict):
                name = sub.get("name") or sub.get("tool") or sub.get("toolName")
                call_id = sub.get("id") or sub.get("call_id") or sub.get("callId") or node.get("id") or ""
                args = sub.get("args") if "args" in sub else (sub.get("arguments") or sub.get("input"))
                ok = _status_to_ok(sub)
                if ok is None:
                    ok = _status_to_ok(node)
                _record_call(name, call_id=call_id, args=args, ok=ok)

        for key in ("tool_result", "toolResult", "function_response", "functionResponse"):
            sub = node.get(key)
            if isinstance(sub, dict):
                call_id = sub.get("tool_use_id") or sub.get("call_id") or sub.get("callId") or sub.get("id") or ""
                name = sub.get("name") or sub.get("tool") or sub.get("toolName") or ""
                ok = _status_to_ok(sub)
                if ok is None:
                    ok = _status_to_ok(node)
                _apply_result(call_id=call_id, raw_name=name, ok=(True if ok is None else ok))

        # Recurse into standard container keys
        for key in ("message", "content", "parts", "step_update", "stepUpdate", "data", "payload", "delta", "tool_calls", "toolCalls"):
            if key in node and isinstance(node[key], (dict, list)):
                _inspect(node[key])

    for obj in objects:
        _inspect(obj)
        event_kind = str(obj.get("event") or obj.get("type") or "").strip().lower()
        if isinstance(obj.get("result"), dict) and any(
            k in obj["result"] for k in ("response", "status", "usage", "error", "num_turns")
        ):
            result_obj = obj["result"]
        elif event_kind == "result" or any(k in obj for k in ("response", "num_turns", "usage")):
            result_obj = obj
        elif event_kind in ("assistant", "message", "text_delta", "content_block_delta"):
            if isinstance(obj.get("text"), str) and obj["text"]:
                text_chunks.append(obj["text"])
            elif isinstance(obj.get("delta"), dict) and isinstance(obj["delta"].get("text"), str):
                text_chunks.append(obj["delta"]["text"])
            elif isinstance(obj.get("message"), dict):
                for part in obj["message"].get("content") or ():
                    if isinstance(part, dict) and part.get("type") == "text" and isinstance(part.get("text"), str):
                        text_chunks.append(part["text"])

    if result_obj is None:
        result_obj = objects[-1]
    if isinstance(result_obj, dict) and not result_obj.get("response"):
        if isinstance(result_obj.get("result"), str) and result_obj["result"].strip():
            result_obj = dict(result_obj, response=result_obj["result"])
        elif text_chunks:
            result_obj = dict(result_obj, response="".join(text_chunks).strip())

    web_steps = []
    for entry in tracked_calls:
        if entry["ok"] is None:
            continue  # 仅看到发起、未确认执行结果的调用不计入成功
        web_steps.append({
            "tool": entry["tool"],
            "args": entry["args"] or entry["rawName"],
            "ok": bool(entry["ok"]),
            "summary": (
                f"Antigravity CLI 内部调用 {entry['rawName']} 成功"
                if entry["ok"]
                else f"Antigravity CLI 内部调用 {entry['rawName']} 失败"
            ),
            "durationMs": 0,
        })
    return result_obj, web_steps


def _run_agy_subprocess(cmd, cwd=None, timeout=60):
    creationflags = 0x08000000 if os.name == "nt" else 0  # CREATE_NO_WINDOW
    proc = _run_execution_process(
        cmd,
        cwd=cwd,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
        creationflags=creationflags,
    )
    return proc


def list_agy_cli_models(custom_path=""):
    """调用 `agy models` 拉取当前登录账号实际可用的模型列表，并统一加 `agy:` 前缀防与直连 API 冲突。"""
    agy_bin = resolve_agy_cli_binary(custom_path)
    try:
        proc = _run_agy_subprocess([agy_bin, "models"], timeout=45)
    except subprocess.TimeoutExpired:
        raise RuntimeError("调用 `agy models` 超时，请检查网络连接或先在终端运行 `agy` 确认已登录。")

    combined_err = (proc.stderr or "").strip() or (proc.stdout or "").strip()
    if proc.returncode != 0:
        raise RuntimeError(f"拉取 Antigravity CLI 模型失败（退出码 {proc.returncode}）：{combined_err[:280]}")

    models = []
    seen = set()
    for raw_line in (proc.stdout or "").splitlines():
        line = raw_line.strip()
        if not line or line.lower().startswith("fetching") or line.lower().startswith("warning"):
            continue
        if "\t" in line:
            parts = [p.strip() for p in line.split("\t") if p.strip()]
            raw_id = parts[0]
            disp = parts[1] if len(parts) > 1 else raw_id
        else:
            parts = line.split(None, 1)
            raw_id = parts[0].strip()
            disp = parts[1].strip() if len(parts) > 1 else raw_id
        if not raw_id or " " in raw_id or raw_id.startswith("-"):
            continue
        prefixed = raw_id if raw_id.lower().startswith("agy:") else f"agy:{raw_id}"
        if prefixed not in seen:
            seen.add(prefixed)
            models.append({"id": prefixed, "label": f"{disp} ({prefixed})"})

    if not models:
        raise RuntimeError("未从 `agy models` 解析到可用模型，请先在终端运行 `agy` 完成 Google 账号登录。")
    return models, agy_bin


def fetch_agy_cli_usage(custom_path=""):
    """调用 `agy usage` 读取当前 Antigravity 套餐的真实剩余额度。"""
    try:
        agy_bin = resolve_agy_cli_binary(custom_path)
    except RuntimeError as exc:
        return {"ok": True, "supported": False, "reason": str(exc)}

    try:
        proc = _run_agy_subprocess([agy_bin, "usage"], timeout=35)
    except subprocess.TimeoutExpired:
        return {"ok": True, "supported": False, "reason": "查询 `agy usage` 超时"}
    except Exception as exc:
        return {"ok": True, "supported": False, "reason": f"查询套餐额度失败：{exc}"}

    if proc.returncode != 0:
        msg = ((proc.stderr or "") + " " + (proc.stdout or "")).strip()[:160]
        return {"ok": True, "supported": False, "reason": msg or "请先在终端运行 agy 登录账号"}

    rows = []
    for raw_line in (proc.stdout or "").splitlines():
        line = raw_line.strip()
        if not line or "\t" not in line:
            continue
        parts = [p.strip() for p in line.split("\t")]
        if len(parts) >= 3:
            rows.append({
                "group": parts[0],
                "metric": parts[1],
                "remaining": parts[2],
                "resetAt": parts[3] if len(parts) > 3 else "",
            })

    if not rows:
        return {"ok": True, "supported": False, "reason": "未获取到套餐额度明细"}

    gem_5h = next((r for r in rows if "gemini" in r["group"].lower() and "five hour" in r["metric"].lower()), None)
    gem_wk = next((r for r in rows if "gemini" in r["group"].lower() and "weekly" in r["metric"].lower()), None)
    primary = gem_5h or gem_wk or rows[0]

    pct_match = re.search(r"(\d+(?:\.\d+)?)\s*%", primary["remaining"])
    pct_num = float(pct_match.group(1)) if pct_match else 100.0

    display_parts = []
    if gem_5h:
        display_parts.append(f"5h余 {gem_5h['remaining']}")
    if gem_wk:
        display_parts.append(f"周余 {gem_wk['remaining']}")
    display = " · ".join(display_parts) if display_parts else f"余 {primary['remaining']}"

    detail_parts = [f"{r['group']} {r['metric']}: {r['remaining']}" for r in rows[:4]]
    return {
        "ok": True,
        "supported": True,
        "currency": "QUOTA",
        "totalBalance": pct_num,
        "display": display,
        "detail": " | ".join(detail_parts),
        "isAvailable": pct_num > 0,
        "rows": rows,
    }


def test_agy_cli_connection(model="", custom_path=""):
    """通过 `agy --print` 真实跑通一次最小对话，验证安装与登录态。"""
    agy_bin = resolve_agy_cli_binary(custom_path)
    raw_model = strip_agy_model_prefix(model)
    cmd = [
        agy_bin,
        "--output-format", "json",
        "--disable-slash-commands",
        "--print-timeout", "60s",
    ]
    if raw_model:
        cmd.extend(["--model", raw_model])
    cmd.append("--print=请只回复四个字：连接成功")

    try:
        proc = _run_agy_subprocess(cmd, timeout=70)
    except subprocess.TimeoutExpired:
        raise RuntimeError("测试 Antigravity CLI 超时（60 秒），请确认本机网络可访问 Google 并已在终端登录 `agy`。")

    parsed = _extract_last_json_object(proc.stdout)
    if proc.returncode != 0:
        err_msg = (
            (parsed.get("error") if isinstance(parsed, dict) else "")
            or (proc.stderr or "").strip()
            or (proc.stdout or "").strip()
        )
        raise RuntimeError(f"Antigravity CLI 测试失败（退出码 {proc.returncode}）：{str(err_msg)[:280]}")

    reply = ""
    if isinstance(parsed, dict):
        reply = str(parsed.get("response") or "").strip()
    if not reply:
        reply = (proc.stdout or "").strip()
    if not reply:
        raise RuntimeError("Antigravity CLI 返回内容为空，请确认登录态正常。")
    return {
        "ok": True,
        "text": reply,
        "model": model or (f"agy:{raw_model}" if raw_model else "agy:default"),
        "provider": "agy_cli",
        "cliPath": agy_bin,
        "usage": parsed.get("usage") if isinstance(parsed, dict) else None,
    }


def review_with_agy_cli(model, custom_path, prompt):
    """评议只需要文字回复，使用独立目录的计划模式。"""
    agy_bin = resolve_agy_cli_binary(custom_path)
    command = [
        agy_bin, "--output-format", "json", "--disable-slash-commands",
        "--sandbox", "--mode", "plan", "--print-timeout", "30s",
    ]
    raw_model = strip_agy_model_prefix(model)
    if raw_model and not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9:._/-]{0,127}", raw_model):
        raise ValueError("主管模型名称无效。")
    if raw_model:
        command.extend(["--model", raw_model])
    command.append("--print=" + prompt)
    with tempfile.TemporaryDirectory(prefix="workbench-review-") as directory:
        process = _run_agy_subprocess(command, cwd=directory, timeout=40)
    parsed = _extract_last_json_object(process.stdout)
    reply = str(parsed.get("response") or "").strip() if isinstance(parsed, dict) else ""
    if process.returncode or not reply:
        raise RuntimeError("Antigravity CLI 未能返回主管评议。")
    return reply


def _run_agy_cli_task(
    base_url,
    model,
    system_instruction,
    user_prompt,
    sandbox_root,
    workspace_dir,
    folder_name,
    task,
    permission_level="ask_important",
    approval_granted=False,
    on_progress=None,
    manager_publish_guide="",
    categories=None,
):
    """通过本机 Antigravity CLI (`agy`) 执行任务，直接消耗个人反重力订阅套餐额度。"""
    agy_bin = resolve_agy_cli_binary(base_url)
    raw_model = strip_agy_model_prefix(model)
    time_ctx = beijing_time_context()
    now_str = time_ctx["nowStr"]

    cli_guide = (
        f"【工作台运行环境与目录规范（当前北京时间：{now_str} UTC+8，今日 {time_ctx['today']}）】\n"
        f"你当前的工作目录就是本次任务的专属沙盒产出目录 `workspaces/{workspace_dir}/outputs/{folder_name}/`。\n"
        f"- 请将最终给人类阅读的成品文件（如 `.md`、`.html`、`.txt`、`.docx` 等）直接写入当前目录下的 `{SHOWCASE_DIR}/`；\n"
        f"- 请将脚本与中间数据写入 `{PROCESS_DIR}/`，严禁改动当前任务目录之外的任何项目源码或系统文件。\n"
        "- 如遇真实阻塞或缺少核心数据时，严禁编造数据，请在回复末尾输出 ```error_report JSON 块；如遇必须由负责人拍板的高危/越界决策，请在回复末尾输出 ```approval_request JSON 块。\n"
        "- 请直接给出面向读者的完整结论或交付说明，不要输出工具调用计划。\n"
    )
    if is_info_research_category(task, categories):
        cli_guide += "\n" + format_info_research_time_guide(time_ctx["now"]) + "\n"
    if requires_word_file(task):
        cli_guide += (
            f"- 本任务要求交付 Word（.docx）文档：请严格按照任务正文中要求的文件份数、准确文件名、字体与排版结构，"
            f"在 `{SHOWCASE_DIR}/` 中直接生成规范且可打开的 `.docx` 文件（要求多份时分别生成多个文件）；"
            "仅当任务未要求多份且你只输出了单篇完整 Markdown 正文时，后端才会兜底自动导出为 `.docx`。\n"
        )
    if manager_publish_guide:
        cli_guide += "\n" + manager_publish_guide

    combined_prompt = (
        f"{system_instruction or ''}\n\n"
        f"{cli_guide}\n"
        f"{user_prompt or ''}"
    ).strip()

    # 超长提示词落盘到 过程资料/cli_task_prompt.md，避免 Windows 命令行长度限制
    if len(combined_prompt) > 16000:
        prompt_file = os.path.join(sandbox_root, PROCESS_DIR, "cli_task_prompt.md")
        with open(prompt_file, "w", encoding="utf-8") as fh:
            fh.write(combined_prompt + "\n")
        cli_prompt_arg = (
            f"请先完整读取当前目录下的 `{PROCESS_DIR}/cli_task_prompt.md` 获取本次任务的完整角色设定、约束与要求，"
            f"随后严格按其中规范执行并将最终成品交付至 `{SHOWCASE_DIR}/`，最后用中文简洁汇报交付结果。"
        )
    else:
        cli_prompt_arg = combined_prompt

    tool_steps = []
    if on_progress:
        on_progress(f"正在调用本机 Antigravity CLI（{raw_model or '默认模型'} · 套餐额度）执行任务…", tool_steps)

    require_web = bool(delivery_contract(task).get("requireWebSearch"))
    output_format = "stream-json" if require_web else "json"

    def _build_cmd(fmt):
        c = [
            agy_bin,
            "--output-format", fmt,
            "--disable-slash-commands",
            "--sandbox",
            "--print-timeout", f"{AGY_CLI_TIMEOUT}s",
            "--mode", "auto" if (permission_level == "full_in_sandbox" or approval_granted) else "accept-edits",
        ]
        if raw_model:
            c.extend(["--model", raw_model])
        c.append(f"--print={cli_prompt_arg}")
        return c

    cmd = _build_cmd(output_format)

    started = time.time()
    try:
        proc = _run_agy_subprocess(cmd, cwd=sandbox_root, timeout=AGY_CLI_TIMEOUT + 20)
        if require_web and proc.returncode != 0 and "stream-json" in ((proc.stderr or "") + (proc.stdout or "")).lower():
            # 兼容不支持 stream-json 的旧版 CLI，回退到 json（仍由交付校验严格核查联网轨迹，不放行）
            proc = _run_agy_subprocess(_build_cmd("json"), cwd=sandbox_root, timeout=AGY_CLI_TIMEOUT + 20)
    except subprocess.TimeoutExpired:
        dur_ms = int((time.time() - started) * 1000)
        tool_steps.append({
            "step": 1,
            "tool": "agy_cli",
            "args": raw_model or "default",
            "ok": False,
            "summary": f"执行超过 {AGY_CLI_TIMEOUT} 秒超时",
            "durationMs": dur_ms,
        })
        return "", tool_steps, None, f"Antigravity CLI 执行超时（超过 {AGY_CLI_TIMEOUT} 秒），请精简任务或重试。"

    dur_ms = int((time.time() - started) * 1000)
    parsed, observed_web_steps = _parse_agy_stream_output(proc.stdout)
    if parsed is None:
        parsed = _extract_last_json_object(proc.stdout)

    if proc.returncode != 0:
        err_detail = (
            (parsed.get("error") if isinstance(parsed, dict) else "")
            or (proc.stderr or "").strip()
            or (proc.stdout or "").strip()
            or f"退出码 {proc.returncode}"
        )
        tool_steps.append({
            "step": 1,
            "tool": "agy_cli",
            "args": raw_model or "default",
            "ok": False,
            "summary": f"退出码 {proc.returncode}",
            "durationMs": dur_ms,
        })
        return "", tool_steps, None, f"Antigravity CLI 执行失败：{str(err_detail)[:400]}"

    status_str = str((parsed or {}).get("status") or "SUCCESS").upper() if isinstance(parsed, dict) else "SUCCESS"
    response_text = str((parsed or {}).get("response") or "").strip() if isinstance(parsed, dict) else (proc.stdout or "").strip()
    usage = (parsed or {}).get("usage") if isinstance(parsed, dict) else None
    num_turns = (parsed or {}).get("num_turns") if isinstance(parsed, dict) else None
    total_tokens = (usage or {}).get("total_tokens") if isinstance(usage, dict) else None

    summary_bits = [f"状态 {status_str}"]
    if num_turns:
        summary_bits.append(f"{num_turns} 轮工具交互")
    if total_tokens:
        summary_bits.append(f"{total_tokens} tokens")
    tool_steps.append({
        "step": 1,
        "tool": "agy_cli",
        "args": raw_model or "default",
        "ok": status_str == "SUCCESS" or bool(response_text),
        "summary": " · ".join(summary_bits),
        "durationMs": dur_ms,
    })
    for idx, web_step in enumerate(observed_web_steps, start=2):
        tool_steps.append({"step": idx, **web_step})

    if status_str not in ("SUCCESS", "OK", "") and not response_text:
        return "", tool_steps, None, f"Antigravity CLI 返回异常状态：{status_str}"

    # 若任务要求 Word 报告且 CLI 未直接写出 .docx，则自动把正文导出为标准 Word
    if requires_word_file(task) and response_text:
        clean_body, sigs = parse_delivery_reply(response_text)
        showcase_dir = os.path.join(sandbox_root, SHOWCASE_DIR)
        has_docx = any(f["path"].lower().endswith(".docx") for f in list_sandbox_files(showcase_dir))
        if not sigs and not has_docx and clean_body and not text_delivery_problem(clean_body):
            try:
                if on_progress:
                    on_progress("正在将 CLI 报告正文导出为 Word 文档…", tool_steps)
                with open(os.path.join(sandbox_root, PROCESS_DIR, REPORT_DRAFT), "w", encoding="utf-8") as fh:
                    fh.write(clean_body + "\n")
                draft_docx = os.path.join(sandbox_root, SHOWCASE_DIR, REPORT_DOCX)
                write_report_docx(draft_docx, (task or {}).get("title") or "任务报告", clean_body)
            except Exception as exc:
                return response_text, tool_steps, None, f"CLI 正文已生成，但自动导出 Word 失败：{exc}"

    if on_progress:
        on_progress("Antigravity CLI 执行完成，正在归档交付文件…", tool_steps)
    return response_text, tool_steps, None, ""
