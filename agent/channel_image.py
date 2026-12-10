#!/usr/bin/env python3
"""生产渠道 · 图片：Gemini 出图。

从 agent_runtime.py 拆出，逻辑未改。
"""

import base64
import datetime
import json
import os
import time
import urllib.request

import dashscope_image
import fal_image
from agent.sandbox import PROCESS_DIR, SHOWCASE_DIR, _sanitize_image_stem
from agent.net import _post_json


def _mime_to_image_ext(mime_type):
    mt = str(mime_type or "").lower().split(";", 1)[0].strip()
    if mt in ("image/jpeg", "image/jpg"):
        return ".jpg"
    if mt == "image/webp":
        return ".webp"
    if mt == "image/gif":
        return ".gif"
    return ".png"


def _load_rework_reference_images(member_outputs_dir, previous_folder_name, max_images=3):
    """打回重做时，从上一版产出的「结果展示/」读取已有成图作为参考图喂给生图模型多轮改图。"""
    if not member_outputs_dir or not previous_folder_name:
        return []
    safe_folder = os.path.basename(str(previous_folder_name).strip())
    if not safe_folder or safe_folder in (".", ".."):
        return []
    outputs_real = os.path.realpath(member_outputs_dir)
    prev_showcase = os.path.realpath(os.path.join(outputs_real, safe_folder, SHOWCASE_DIR))
    if not prev_showcase.startswith(outputs_real + os.sep) or not os.path.isdir(prev_showcase):
        return []

    mime_map = {
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".webp": "image/webp",
    }
    parts = []
    for name in sorted(os.listdir(prev_showcase)):
        if len(parts) >= max_images:
            break
        ext = os.path.splitext(name)[1].lower()
        if ext not in mime_map:
            continue
        full_path = os.path.join(prev_showcase, name)
        if not os.path.isfile(full_path):
            continue
        try:
            if os.path.getsize(full_path) > 12 * 1024 * 1024:
                continue
            with open(full_path, "rb") as fh:
                b64 = base64.b64encode(fh.read()).decode("ascii")
            parts.append({"inlineData": {"mimeType": mime_map[ext], "data": b64}})
        except OSError:
            continue
    return parts


def _run_gemini_image_generation(
    api_key,
    base_url,
    model,
    system_instruction,
    user_prompt,
    sandbox_root,
    task,
    on_progress=None,
    member_outputs_dir="",
    previous_folder_name="",
):
    """Gemini 原生生图执行分支：开启 responseModalities=['TEXT','IMAGE']，不挂载代码工具，直接解码落盘至 结果展示/。"""
    endpoint = (
        f"{base_url}/models/{urllib.parse.quote(model, safe='')}:generateContent"
        f"?key={urllib.parse.quote(api_key, safe='')}"
    )
    tool_steps = []
    started = time.time()
    if on_progress:
        on_progress("正在调用生图模型构思并绘制图片…", tool_steps)

    ref_images = _load_rework_reference_images(member_outputs_dir, previous_folder_name)
    user_parts = list(ref_images)
    prompt_text = str(user_prompt or "")
    if ref_images:
        prompt_text = "（上方已附上上一版生成的图片，请结合本次审核修改意见在此基础上重绘优化。）\n\n" + prompt_text
    user_parts.append({"text": prompt_text})

    payload = {
        "contents": [{"role": "user", "parts": user_parts}],
        "generationConfig": {
            "responseModalities": ["TEXT", "IMAGE"],
        },
    }
    if system_instruction:
        payload["systemInstruction"] = {"parts": [{"text": system_instruction}]}

    status, data = _post_json(endpoint, payload, timeout=180)
    if status == 400 and system_instruction:
        err_msg = str((data.get("error") or {}).get("message") or data)
        if "system" in err_msg.lower():
            payload.pop("systemInstruction", None)
            merged_prompt = f"{system_instruction}\n\n{prompt_text}"
            payload["contents"] = [{"role": "user", "parts": list(ref_images) + [{"text": merged_prompt}]}]
            status, data = _post_json(endpoint, payload, timeout=180)

    elapsed_ms = int((time.time() - started) * 1000)
    if status < 200 or status >= 300:
        err_msg = (data.get("error") or {}).get("message") if isinstance(data, dict) else str(data)
        tool_steps.append({
            "step": 1,
            "tool": "native_image_gen",
            "args": model,
            "ok": False,
            "summary": f"HTTP {status}",
            "durationMs": elapsed_ms,
        })
        raise RuntimeError(f"Gemini 生图调用失败（HTTP {status}）：{err_msg or data}")

    candidates = data.get("candidates") or []
    if not candidates:
        block_reason = ""
        feedback = data.get("promptFeedback") if isinstance(data, dict) else None
        if isinstance(feedback, dict) and feedback.get("blockReason"):
            block_reason = f"（安全策略拦截：{feedback.get('blockReason')}）"
        return "", tool_steps, None, f"生图模型未返回任何内容{block_reason}，请调整画面描述后重试。"

    candidate = candidates[0]
    parts = (candidate.get("content") or {}).get("parts") or []
    showcase_dir = os.path.join(sandbox_root, SHOWCASE_DIR)
    os.makedirs(showcase_dir, exist_ok=True)
    stem = _sanitize_image_stem((task or {}).get("title"))

    saved_names = []
    text_parts = []
    for part in parts:
        if not isinstance(part, dict) or part.get("thought"):
            continue
        if part.get("text"):
            text_parts.append(str(part["text"]).strip())
        inline = part.get("inlineData") or part.get("inline_data")
        if isinstance(inline, dict) and inline.get("data"):
            mime = str(inline.get("mimeType") or inline.get("mime_type") or "image/png")
            if not mime.lower().startswith("image/"):
                continue
            try:
                raw_bytes = base64.b64decode(inline["data"])
            except Exception:
                continue
            if not raw_bytes:
                continue
            ext = _mime_to_image_ext(mime)
            idx = len(saved_names) + 1
            file_name = f"{stem}{ext}" if idx == 1 else f"{stem}_{idx}{ext}"
            out_path = os.path.join(showcase_dir, file_name)
            with open(out_path, "wb") as fh:
                fh.write(raw_bytes)
            saved_names.append(file_name)

    caption = "\n".join([t for t in text_parts if t]).strip()
    tool_steps.append({
        "step": 1,
        "tool": "native_image_gen",
        "args": model + (f"（含 {len(ref_images)} 张参考图）" if ref_images else ""),
        "ok": len(saved_names) > 0,
        "summary": (f"成功生成 {len(saved_names)} 张图片：{', '.join(saved_names)}" if saved_names else "未返回图片数据"),
        "durationMs": elapsed_ms,
    })
    if on_progress:
        on_progress(f"已完成图片绘制（{len(saved_names)} 张）" if saved_names else "未收到图片数据", tool_steps)

    if not saved_names:
        finish_reason = str(candidate.get("finishReason") or "")
        hint = f"（finishReason={finish_reason}）" if finish_reason and finish_reason.upper() != "STOP" else ""
        detail = f" 模型回复：{caption[:200]}" if caption else ""
        return caption, tool_steps, None, f"生图模型未返回图片数据{hint}，请确认该模型支持原生生图或补充更清晰的画面描述。{detail}"

    if not caption:
        caption = f"已完成图片生成，共交付 {len(saved_names)} 张成品图：" + "、".join(saved_names)
    return caption, tool_steps, None, ""


def _load_rework_reference_data_uris(member_outputs_dir, previous_folder_name, max_images=2):
    """打回重做时将上一版成图编码为 data URI，传给阿里云百炼多模态生图参考。"""
    parts = _load_rework_reference_images(member_outputs_dir, previous_folder_name, max_images=max_images)
    uris = []
    for part in parts:
        inline = (part or {}).get("inlineData") or {}
        mime = str(inline.get("mimeType") or "image/png").strip()
        data = str(inline.get("data") or "").strip()
        if data:
            uris.append(f"data:{mime};base64,{data}")
    return uris


def _append_native_image_ledger(sandbox_root, entry, billed_failed=False):
    """记录原生生图渠道的计费账本（含已扣费但下载失败的情况），与批量生图账本格式一致。"""
    ledger_path = os.path.join(sandbox_root, PROCESS_DIR, "image_gen_ledger.json")
    os.makedirs(os.path.dirname(ledger_path), exist_ok=True)
    data = {"billedCount": 0, "billedFailedCount": 0, "entries": []}
    if os.path.isfile(ledger_path):
        try:
            with open(ledger_path, encoding="utf-8") as fh:
                loaded = json.load(fh)
            if isinstance(loaded, dict):
                data["billedCount"] = max(0, int(loaded.get("billedCount") or 0))
                data["billedFailedCount"] = max(0, int(loaded.get("billedFailedCount") or 0))
                if isinstance(loaded.get("entries"), list):
                    data["entries"] = loaded["entries"]
        except (OSError, ValueError, TypeError):
            pass
    data["billedCount"] += 1
    if billed_failed:
        data["billedFailedCount"] += 1
    data["entries"].append(entry)
    with open(ledger_path, "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=2)


def _run_aliyun_image_generation(
    api_key,
    base_url,
    model,
    system_instruction,
    user_prompt,
    sandbox_root,
    task,
    on_progress=None,
    member_outputs_dir="",
    previous_folder_name="",
):
    """阿里云百炼原生生图执行分支（Qwen-Image 3.0 / Z-Image / Wan-Image）。"""
    tool_steps = []
    started = time.time()
    model_name = str(model or dashscope_image.DEFAULT_MODEL).strip() or dashscope_image.DEFAULT_MODEL
    if on_progress:
        on_progress(f"正在调用阿里云百炼生图（{model_name}）…", tool_steps)

    ref_uris = _load_rework_reference_data_uris(member_outputs_dir, previous_folder_name)
    prompt_text = str(user_prompt or "").strip()
    if system_instruction and str(system_instruction).strip():
        prompt_text = f"{str(system_instruction).strip()}\n\n{prompt_text}".strip()
    if ref_uris:
        prompt_text = "（已附上上一版成图，请结合本次修改意见在其基础上重绘优化。）\n\n" + prompt_text

    showcase_dir = os.path.join(sandbox_root, SHOWCASE_DIR)
    os.makedirs(showcase_dir, exist_ok=True)
    stem = _sanitize_image_stem((task or {}).get("title"))
    out_path = os.path.join(showcase_dir, f"{stem}.png")

    try:
        info = dashscope_image.generate(
            prompt=prompt_text,
            output_path=out_path,
            api_key=api_key,
            base_url=base_url,
            model=model_name,
            ref_images=ref_uris,
        )
    except ValueError as exc:
        elapsed_ms = int((time.time() - started) * 1000)
        if getattr(exc, "billed", False):
            _append_native_image_ledger(
                sandbox_root,
                {
                    "status": "download_failed",
                    "billed": True,
                    "saved": False,
                    "path": f"{SHOWCASE_DIR}/{stem}.png",
                    "model": model_name,
                    "requestId": str(getattr(exc, "request_id", "") or ""),
                    "error": str(exc)[:300],
                    "createdAt": datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                    "durationMs": elapsed_ms,
                },
                billed_failed=True,
            )
        tool_steps.append({
            "step": 1,
            "tool": "native_image_gen",
            "args": model_name,
            "ok": False,
            "summary": str(exc)[:90],
            "durationMs": elapsed_ms,
        })
        return "", tool_steps, None, str(exc)

    elapsed_ms = int((time.time() - started) * 1000)
    saved_name = os.path.basename(info["path"])
    _append_native_image_ledger(
        sandbox_root,
        {
            "status": "ok",
            "billed": True,
            "saved": True,
            "path": f"{SHOWCASE_DIR}/{saved_name}",
            "model": model_name,
            "bytes": info.get("bytes", 0),
            "requestId": str(info.get("request_id") or ""),
            "createdAt": datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "durationMs": elapsed_ms,
        },
        billed_failed=False,
    )
    tool_steps.append({
        "step": 1,
        "tool": "native_image_gen",
        "args": model_name + (f"（含 {len(ref_uris)} 张参考图）" if ref_uris else ""),
        "ok": True,
        "summary": f"成功生成 1 张图片：{saved_name}",
        "durationMs": elapsed_ms,
    })
    if on_progress:
        on_progress(f"已完成图片绘制：{saved_name}", tool_steps)

    caption = info.get("caption") or f"已完成图片生成（{model_name}），交付成品图：{saved_name}"
    return caption, tool_steps, None, ""


def _run_fal_image_generation(
    api_key,
    base_url,
    model,
    system_instruction,
    user_prompt,
    sandbox_root,
    task,
    on_progress=None,
):
    """fal.ai 原生生图执行分支（Z-Image-Turbo / FLUX 等）。"""
    tool_steps = []
    started = time.time()
    model_name = str(model or fal_image.DEFAULT_MODEL).strip() or fal_image.DEFAULT_MODEL
    if on_progress:
        on_progress(f"正在调用 fal.ai 生图（{model_name}）…", tool_steps)

    prompt_text = str(user_prompt or "").strip()
    if system_instruction and str(system_instruction).strip():
        prompt_text = f"{str(system_instruction).strip()}\n\n{prompt_text}".strip()

    showcase_dir = os.path.join(sandbox_root, SHOWCASE_DIR)
    os.makedirs(showcase_dir, exist_ok=True)
    stem = _sanitize_image_stem((task or {}).get("title"))
    out_path = os.path.join(showcase_dir, f"{stem}.png")

    try:
        info = fal_image.generate(
            prompt=prompt_text,
            output_path=out_path,
            api_key=api_key,
            base_url=base_url,
            model=model_name,
        )
    except ValueError as exc:
        elapsed_ms = int((time.time() - started) * 1000)
        if getattr(exc, "billed", False):
            _append_native_image_ledger(
                sandbox_root,
                {
                    "status": "download_failed",
                    "billed": True,
                    "saved": False,
                    "path": f"{SHOWCASE_DIR}/{stem}.png",
                    "model": model_name,
                    "requestId": str(getattr(exc, "request_id", "") or ""),
                    "error": str(exc)[:300],
                    "createdAt": datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                    "durationMs": elapsed_ms,
                },
                billed_failed=True,
            )
        tool_steps.append({
            "step": 1,
            "tool": "native_image_gen",
            "args": model_name,
            "ok": False,
            "summary": str(exc)[:90],
            "durationMs": elapsed_ms,
        })
        return "", tool_steps, None, str(exc)

    elapsed_ms = int((time.time() - started) * 1000)
    saved_name = os.path.basename(info["path"])
    _append_native_image_ledger(
        sandbox_root,
        {
            "status": "ok",
            "billed": True,
            "saved": True,
            "path": f"{SHOWCASE_DIR}/{saved_name}",
            "model": model_name,
            "bytes": info.get("bytes", 0),
            "requestId": str(info.get("request_id") or ""),
            "createdAt": datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "durationMs": elapsed_ms,
        },
        billed_failed=False,
    )
    tool_steps.append({
        "step": 1,
        "tool": "native_image_gen",
        "args": model_name,
        "ok": True,
        "summary": f"成功生成 1 张图片：{saved_name}",
        "durationMs": elapsed_ms,
    })
    if on_progress:
        on_progress(f"已完成图片绘制：{saved_name}", tool_steps)

    return f"已完成图片生成（{model_name}），交付成品图：{saved_name}", tool_steps, None, ""
