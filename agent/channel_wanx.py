#!/usr/bin/env python3
"""生产渠道 · 视频：阿里云万相生成视频。

从 agent_runtime.py 拆出，逻辑未改。
"""

import base64
import os
import time
import urllib.request

from agent.execution import _execution_sleep
from agent.sandbox import SHOWCASE_DIR, _sanitize_image_stem
from agent.net import WANX_DOWNLOAD_TIMEOUT, _download_binary_file, _http_get_json_with_headers, _normalize_dashscope_origin, _post_json
from agent.channel_tts import _strip_markdown_for_speech


WANX_POLL_INTERVAL = 6
WANX_MAX_WAIT_SECONDS = 600


def _video_size_to_resolution(video_size):
    s = str(video_size or "1280*720").upper()
    if "1080" in s or "1920" in s:
        return "1080P"
    if "480" in s:
        return "480P"
    return "720P"


def _find_first_reference_image_data_uri(source_output_dir="", member_outputs_dir="", previous_folder_name=""):
    """优先从引用任务产出目录、其次从上一版产出目录查找首帧参考图并编码为 Data URI。"""
    candidate_dirs = []
    for d in (source_output_dir,):
        if d and os.path.isdir(d):
            candidate_dirs.append(os.path.join(d, SHOWCASE_DIR))
            candidate_dirs.append(d)
    if member_outputs_dir and previous_folder_name:
        prev_dir = os.path.join(member_outputs_dir, os.path.basename(previous_folder_name))
        if os.path.isdir(prev_dir):
            candidate_dirs.append(os.path.join(prev_dir, SHOWCASE_DIR))
            candidate_dirs.append(prev_dir)

    seen = set()
    img_exts = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".bmp": "image/bmp"}
    for folder in candidate_dirs:
        norm = os.path.normpath(folder)
        if norm in seen or not os.path.isdir(norm):
            continue
        seen.add(norm)
        try:
            names = sorted(os.listdir(norm))
        except OSError:
            continue
        for name in names:
            ext = os.path.splitext(name)[1].lower()
            if ext not in img_exts:
                continue
            full_path = os.path.join(norm, name)
            if not os.path.isfile(full_path):
                continue
            try:
                if os.path.getsize(full_path) > 10 * 1024 * 1024:
                    continue
                with open(full_path, "rb") as fh:
                    raw = fh.read()
                if not raw:
                    continue
                b64 = base64.b64encode(raw).decode("ascii")
                return f"data:{img_exts[ext]};base64,{b64}", name
            except OSError:
                continue
    return "", ""


def _run_single_wanx_video_item(
    origin,
    api_key,
    model,
    prompt_text,
    chosen_size,
    chosen_duration,
    is_i2v,
    ref_img_uri,
    showcase_dir,
    file_name,
    progress_prefix="",
    on_poll_progress=None,
):
    """提交单条万相视频任务并轮询下载（严格不自动重试 POST 提交，避免重复扣费）。"""
    submit_url = f"{origin}/api/v1/services/aigc/video-generation/video-synthesis"
    model_low = str(model or "").strip().lower()

    clean_prompt = str(prompt_text or "").strip()
    if not clean_prompt:
        return {"ok": False, "error": "提示词内容为空", "durationMs": 0}
    if len(clean_prompt) > 1500:
        clean_prompt = clean_prompt[:1500]

    input_obj = {"prompt": clean_prompt}
    if is_i2v and ref_img_uri:
        input_obj["img_url"] = ref_img_uri

    params_obj = {
        "prompt_extend": True,
        "watermark": False,
    }
    # wan2.1 系列默认固定 5 秒，部分子版本不接受 duration 参数；其余版本传 duration
    if not model_low.startswith("wan2.1"):
        params_obj["duration"] = chosen_duration
    if is_i2v:
        params_obj["resolution"] = _video_size_to_resolution(chosen_size)
    else:
        params_obj["size"] = chosen_size

    payload = {
        "model": model,
        "input": input_obj,
        "parameters": params_obj,
    }
    headers = {
        "Authorization": f"Bearer {api_key}",
        "X-DashScope-Async": "enable",
    }

    started = time.time()
    try:
        status, data = _post_json(submit_url, payload, headers=headers, timeout=60)
    except (OSError, ValueError) as exc:
        return {
            "ok": False,
            "error": f"提交请求波动/超时（未重试防重复扣费）：{exc}",
            "durationMs": int((time.time() - started) * 1000),
        }

    if status < 200 or status >= 300:
        err_msg = ""
        if isinstance(data, dict):
            err_msg = data.get("message") or (data.get("error") or {}).get("message") or data.get("code") or ""
        return {
            "ok": False,
            "error": f"提交失败（HTTP {status}）：{err_msg or data}",
            "durationMs": int((time.time() - started) * 1000),
        }

    output = (data.get("output") or {}) if isinstance(data, dict) else {}
    task_id = str(output.get("task_id") or "").strip()
    if not task_id:
        return {
            "ok": False,
            "error": f"未返回有效的 task_id：{data}",
            "durationMs": int((time.time() - started) * 1000),
        }

    poll_url = f"{origin}/api/v1/tasks/{urllib.parse.quote(task_id, safe='')}"
    poll_headers = {"Authorization": f"Bearer {api_key}"}
    poll_started = time.time()
    video_url = ""
    actual_prompt = ""
    usage_duration = chosen_duration
    last_task_status = str(output.get("task_status") or "PENDING").upper()
    consecutive_poll_errors = 0

    while True:
        waited = int(time.time() - poll_started)
        if waited > WANX_MAX_WAIT_SECONDS:
            return {
                "ok": False,
                "taskId": task_id,
                "error": f"渲染等待超时（>{WANX_MAX_WAIT_SECONDS // 60} 分钟，状态：{last_task_status}，task_id={task_id}）",
                "durationMs": int((time.time() - started) * 1000),
            }

        if on_poll_progress:
            status_cn = "排队中" if last_task_status == "PENDING" else ("渲染中" if last_task_status == "RUNNING" else last_task_status)
            on_poll_progress(f"{progress_prefix}{status_cn} · 已等待 {waited} 秒…")

        _execution_sleep(WANX_POLL_INTERVAL)
        try:
            p_status, p_data = _http_get_json_with_headers(poll_url, headers=poll_headers, timeout=30)
        except OSError as exc:
            consecutive_poll_errors += 1
            if consecutive_poll_errors >= 3:
                return {
                    "ok": False,
                    "taskId": task_id,
                    "error": f"查询状态连续网络异常（未重新提交，task_id={task_id}）：{exc}",
                    "durationMs": int((time.time() - started) * 1000),
                }
            continue

        if p_status < 200 or p_status >= 300:
            consecutive_poll_errors += 1
            err_msg = (p_data.get("message") if isinstance(p_data, dict) else "") or str(p_data)
            if p_status in (429, 500, 502, 503, 504) and consecutive_poll_errors < 3:
                continue
            return {
                "ok": False,
                "taskId": task_id,
                "error": f"查询任务状态失败（HTTP {p_status}，task_id={task_id}）：{err_msg}",
                "durationMs": int((time.time() - started) * 1000),
            }

        consecutive_poll_errors = 0
        p_out = (p_data.get("output") or {}) if isinstance(p_data, dict) else {}
        last_task_status = str(p_out.get("task_status") or "UNKNOWN").upper()

        if last_task_status == "SUCCEEDED":
            video_url = str(p_out.get("video_url") or "").strip()
            actual_prompt = str(p_out.get("actual_prompt") or "").strip()
            usage = (p_data.get("usage") or {}) if isinstance(p_data, dict) else {}
            usage_duration = usage.get("video_duration") or usage.get("duration") or chosen_duration
            break
        if last_task_status in ("FAILED", "CANCELED", "UNKNOWN"):
            err_code = str(p_out.get("code") or "")
            err_msg = str(p_out.get("message") or "云端视频生成失败")
            return {
                "ok": False,
                "taskId": task_id,
                "error": f"云端生成失败（{err_code or last_task_status}）：{err_msg}",
                "durationMs": int((time.time() - started) * 1000),
            }

    if not video_url:
        return {
            "ok": False,
            "taskId": task_id,
            "error": "任务已完成但未返回可下载的视频链接",
            "durationMs": int((time.time() - started) * 1000),
        }

    if on_poll_progress:
        on_poll_progress(f"{progress_prefix}正在下载成品 {file_name}…")

    out_path = os.path.join(showcase_dir, file_name)
    try:
        size_bytes = _download_binary_file(video_url, out_path, timeout=WANX_DOWNLOAD_TIMEOUT)
    except OSError as exc:
        return {
            "ok": False,
            "taskId": task_id,
            "error": f"下载成品 MP4 失败（未重试，task_id={task_id}）：{exc}",
            "durationMs": int((time.time() - started) * 1000),
        }

    if size_bytes <= 0:
        return {
            "ok": False,
            "taskId": task_id,
            "error": "下载的视频文件大小为 0",
            "durationMs": int((time.time() - started) * 1000),
        }

    return {
        "ok": True,
        "taskId": task_id,
        "fileName": file_name,
        "sizeMb": size_bytes / (1024.0 * 1024.0),
        "videoDuration": usage_duration,
        "actualPrompt": actual_prompt,
        "durationMs": int((time.time() - started) * 1000),
    }


def _run_aliyun_wanx_video_generation(
    api_key,
    base_url,
    model,
    user_prompt,
    sandbox_root,
    task,
    member,
    on_progress=None,
    video_prompt="",
    video_prompt_items=None,
    video_size="1280*720",
    video_duration=5,
    source_output_dir="",
    source_file="",
    member_outputs_dir="",
    previous_folder_name="",
):
    """阿里云百炼万相（Wanx）异步视频生成：支持单条与多素材批量生成，波动不重试防重复扣费，部分失败保留已生成 MP4。"""
    origin = _normalize_dashscope_origin(base_url)
    model_low = str(model or "").strip().lower()
    is_i2v = ("i2v" in model_low) or ("kf2v" in model_low)

    chosen_size = str(video_size or (member or {}).get("videoSize") or "1280*720").strip() or "1280*720"
    try:
        chosen_duration = int(video_duration or (member or {}).get("videoDuration") or 5)
    except (TypeError, ValueError):
        chosen_duration = 5
    chosen_duration = max(2, min(15, chosen_duration))

    tool_steps = []
    ref_img_uri, ref_img_name = ("", "")
    if is_i2v:
        ref_img_uri, ref_img_name = _find_first_reference_image_data_uri(
            source_output_dir=source_output_dir,
            member_outputs_dir=member_outputs_dir,
            previous_folder_name=previous_folder_name,
        )
        if not ref_img_uri:
            return (
                "",
                tool_steps,
                None,
                f"当前选用的「{model}」属于图生视频模型，需要一张首帧参考图。请通过「引用产出」关联美工/生图任务的成品图，或在员工档案切换为文生视频模型（如 wan2.6-t2v）。",
            )

    showcase_dir = os.path.join(sandbox_root, SHOWCASE_DIR)
    os.makedirs(showcase_dir, exist_ok=True)

    # ---------- 批量提示词素材模式 ----------
    batch_items = [it for it in (video_prompt_items or []) if isinstance(it, dict) and str(it.get("prompt") or "").strip()]
    if batch_items:
        total = len(batch_items)
        extra_note = str((task or {}).get("note") or "").strip()
        used_names = set()
        succeeded = []
        failed = []

        for idx, item in enumerate(batch_items, start=1):
            src_name = str(item.get("name") or f"clip_{idx:02d}.txt")
            raw_stem = _sanitize_image_stem(item.get("stem") or os.path.splitext(src_name)[0] or f"clip_{idx:02d}")
            file_name = f"{raw_stem}.mp4"
            dup_i = 2
            while file_name.lower() in used_names:
                file_name = f"{raw_stem}_{dup_i}.mp4"
                dup_i += 1
            used_names.add(file_name.lower())

            seg_prompt = str(item.get("prompt") or "").strip()
            if extra_note:
                seg_prompt = f"{seg_prompt}\n补充要求：{extra_note}"

            prefix = f"批量生成第 {idx}/{total} 个（{src_name}）："
            if on_progress:
                on_progress(f"{prefix}正在提交万相任务（{model} · {chosen_size}）…", tool_steps)

            res = _run_single_wanx_video_item(
                origin=origin,
                api_key=api_key,
                model=model,
                prompt_text=seg_prompt,
                chosen_size=chosen_size,
                chosen_duration=chosen_duration,
                is_i2v=is_i2v,
                ref_img_uri=ref_img_uri,
                showcase_dir=showcase_dir,
                file_name=file_name,
                progress_prefix=prefix,
                on_poll_progress=(lambda msg: on_progress(msg, tool_steps)) if on_progress else None,
            )

            if res.get("ok"):
                succeeded.append({
                    "index": idx,
                    "sourceName": src_name,
                    "fileName": res["fileName"],
                    "sizeMb": res["sizeMb"],
                    "videoDuration": res["videoDuration"],
                })
                tool_steps.append({
                    "step": idx,
                    "tool": "wanx_video_batch",
                    "args": f"{idx}/{total} · {src_name} ({model})",
                    "ok": True,
                    "summary": f"已生成 {res['fileName']}（约 {res['videoDuration']} 秒 · {res['sizeMb']:.2f} MB）",
                    "durationMs": res.get("durationMs", 0),
                })
                if on_progress:
                    on_progress(f"已完成 {len(succeeded)}/{total} 个视频（最新：{res['fileName']}）", tool_steps)
            else:
                err_text = str(res.get("error") or "生成失败")
                failed.append({
                    "index": idx,
                    "sourceName": src_name,
                    "error": err_text,
                })
                tool_steps.append({
                    "step": idx,
                    "tool": "wanx_video_batch",
                    "args": f"{idx}/{total} · {src_name} ({model})",
                    "ok": False,
                    "summary": f"失败（未重试）：{err_text[:90]}",
                    "durationMs": res.get("durationMs", 0),
                })
                if on_progress:
                    on_progress(f"第 {idx}/{total} 个（{src_name}）失败已跳过，继续后续素材…", tool_steps)

        if not succeeded:
            sample_errs = "；".join([f"{f['sourceName']}：{f['error']}" for f in failed[:3]])
            return "", tool_steps, None, f"批量视频生成全部失败（共 {total} 个，未自动重试以防重复扣费）。失败示例：{sample_errs}"

        total_mb = sum(s["sizeMb"] for s in succeeded)
        summary_lines = [
            f"已完成阿里云万相批量视频生成（模型：`{model}`，规格 `{chosen_size}`，目标时长 {chosen_duration} 秒）：**成功 {len(succeeded)} / {total} 个**，失败 {len(failed)} 个，成品总大小 {total_mb:.2f} MB。",
            "",
            "### 成功交付的视频成品（结果展示/）",
        ]
        for s in succeeded:
            summary_lines.append(f"- `{s['fileName']}`（来源：`{s['sourceName']}`，约 {s['videoDuration']} 秒，{s['sizeMb']:.2f} MB）")

        if failed:
            summary_lines.extend([
                "",
                "### 未生成条目（遇波动/错误已直接记录失败，未自动重试）",
            ])
            for f in failed:
                summary_lines.append(f"- `{f['sourceName']}`：{f['error']}")
            summary_lines.append("")
            summary_lines.append("> 提示：已成功的视频全部完整保留，下次可在「选择提示词素材」中仅勾选上述失败条目进行补跑。")

        if on_progress:
            on_progress(f"批量视频生成结束：成功 {len(succeeded)}/{total} 个", tool_steps)
        return "\n".join(summary_lines), tool_steps, None, ""

    # ---------- 单条视频生成模式 ----------
    prompt_text = str(video_prompt or "").strip() or _strip_markdown_for_speech(user_prompt)
    if not prompt_text:
        return "", tool_steps, None, "视频画面描述为空，请在任务正文填写期望的画面内容，或通过「选择提示词素材」导入提示词文件。"

    stem = _sanitize_image_stem((task or {}).get("title") or "万相视频成品")
    file_name = f"{stem}.mp4"
    mode_hint = f"图生视频 · 参考图 {ref_img_name}" if is_i2v else f"文生视频 · {chosen_size}"
    if on_progress:
        on_progress(f"正在向阿里云万相提交视频生成任务（{model} · {mode_hint}）…", tool_steps)

    res = _run_single_wanx_video_item(
        origin=origin,
        api_key=api_key,
        model=model,
        prompt_text=prompt_text,
        chosen_size=chosen_size,
        chosen_duration=chosen_duration,
        is_i2v=is_i2v,
        ref_img_uri=ref_img_uri,
        showcase_dir=showcase_dir,
        file_name=file_name,
        progress_prefix="阿里云万相正在生成视频（",
        on_poll_progress=(lambda msg: on_progress(msg.rstrip("…") + "）…", tool_steps)) if on_progress else None,
    )

    if not res.get("ok"):
        err_text = str(res.get("error") or "视频生成失败")
        tool_steps.append({
            "step": 1,
            "tool": "wanx_video_gen",
            "args": f"{model} · {chosen_size} · {chosen_duration}s",
            "ok": False,
            "summary": err_text[:100],
            "durationMs": res.get("durationMs", 0),
        })
        raise RuntimeError(f"阿里云万相视频生成失败：{err_text}")

    tool_steps.append({
        "step": 1,
        "tool": "wanx_video_gen",
        "args": f"{model} · {'参考图 ' + ref_img_name if is_i2v else chosen_size} · {chosen_duration}s",
        "ok": True,
        "summary": f"已生成 {res['fileName']}（约 {res['videoDuration']} 秒 · {res['sizeMb']:.2f} MB）",
        "durationMs": res.get("durationMs", 0),
    })
    if on_progress:
        on_progress(f"已完成视频生成并保存成品（{res['fileName']} · {res['sizeMb']:.2f} MB）", tool_steps)

    caption_lines = [
        f"已完成阿里云万相视频生成（模型：`{model}`，{'图生视频 · 参考图 ' + ref_img_name if is_i2v else '分辨率 ' + chosen_size}，时长约 {res['videoDuration']} 秒，文件大小 {res['sizeMb']:.2f} MB），交付成品：`{res['fileName']}`。",
        "",
        "【输入画面描述】",
        prompt_text[:400] + ("..." if len(prompt_text) > 400 else ""),
    ]
    actual_prompt = str(res.get("actualPrompt") or "").strip()
    if actual_prompt and actual_prompt != prompt_text:
        caption_lines.extend([
            "",
            "【万相智能扩写后的实际渲染描述】",
            actual_prompt[:500] + ("..." if len(actual_prompt) > 500 else ""),
        ])
    return "\n".join(caption_lines), tool_steps, None, ""
