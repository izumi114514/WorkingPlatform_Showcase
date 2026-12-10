#!/usr/bin/env python3
"""生产渠道 · 配音：Gemini、千问、本机配音，长文切段与合并。

从 agent_runtime.py 拆出，逻辑未改。
"""

import base64
import io
import os
import re
import subprocess
import time
import urllib.request
import wave
import piper_tts
import dashscope_tts
from task_inputs import read_mounted_inputs

from agent.execution import _execution_sleep
from agent.sandbox import PROCESS_DIR, SHOWCASE_DIR, _extract_docx_text, _sanitize_image_stem, resolve_sandbox_path
from agent.net import _post_json


TTS_CHUNK_MAX_CHARS = 1000
TTS_MAX_TOTAL_CHARS = 15000
TTS_CHUNK_TIMEOUT = 300
TTS_SINGLE_TIMEOUT = 300
TTS_CHUNK_MAX_ATTEMPTS = 3
TTS_SEGMENT_PAUSE_SEC = 0.35


def _strip_markdown_for_speech(text):
    """清理 Markdown 与制作说明，只保留应当朗读的正文。"""
    s = str(text or "")
    # 整段去掉「制作说明 / 备注 / 提示」类小节
    s = re.sub(
        r"(?m)^#{1,6}[ \t]*(?:制作说明|备注|说明|提示|注意事项|播报说明)[ \t]*$[\s\S]*?(?=^#{1,6}[ \t]|\Z)",
        "", s,
    )
    # 标题里的「（约 45 秒）」「（约 900 字）」这类备注
    s = re.sub(
        r"(?m)^(#{1,6}[ \t]+[^\n（(]*?)[ \t]*[（(][ \t]*约?[ \t]*[\d.]+[ \t]*(?:秒|分钟|字|条)[ \t]*[）)][ \t]*$",
        r"\1", s,
    )
    # 开头的元信息行（日期、条数、字数、时长等）
    s = re.sub(
        r"(?m)^[ \t]*[-*+]?[ \t]*(?:日期|条数|总字数|字数|预计口播时长|口播时长|时长|作者|主播|编辑|来源)[ \t]*[:：].*$",
        "", s,
    )
    # 分隔线
    s = re.sub(r"(?m)^[ \t]*-{3,}[ \t]*$", "", s)
    # 文档一级标题（栏目名/日期）与「开场」「结尾」这类舞台提示，不念
    s = re.sub(r"(?m)^#[ \t]+.*$", "", s)
    s = re.sub(r"(?m)^#{0,6}[ \t]*(?:开场|结尾|正文|导语|片头|片尾|正文开始|正文结束)[ \t]*$", "", s)
    s = re.sub(r"```[\s\S]*?```", "", s)
    s = re.sub(r"`([^`]+)`", r"\1", s)
    s = re.sub(r"\[([^\]]+)\]\((https?://[^\s)]+)\)", r"\1", s)
    s = re.sub(r"https?://\S+", "", s)
    s = re.sub(r"^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$", "", s, flags=re.M)
    s = re.sub(r"^\s*#{1,6}\s+", "", s, flags=re.M)
    s = re.sub(r"^\s*[-*+]\s+", "", s, flags=re.M)
    s = s.replace("**", "").replace("__", "").replace("|", "，").replace("〇", "零")
    s = re.sub(r"\n{3,}", "\n\n", s)
    return s.strip()


def _write_pcm_to_wav(out_path, raw_bytes, sample_rate=24000, channels=1, sampwidth=2):
    with wave.open(out_path, "wb") as wf:
        wf.setnchannels(channels)
        wf.setsampwidth(sampwidth)
        wf.setframerate(sample_rate)
        wf.writeframes(raw_bytes)
    denom = max(1, sample_rate * channels * sampwidth)
    return len(raw_bytes) / float(denom)


def _format_audio_duration(seconds):
    sec = max(0.0, float(seconds or 0.0))
    if sec >= 60.0:
        mins = int(sec // 60)
        rem = int(round(sec - mins * 60))
        if rem == 60:
            mins += 1
            rem = 0
        return f"约 {mins} 分 {rem} 秒"
    return f"约 {sec:.1f} 秒"


_TTS_STYLE_PREFIX_RE = re.compile(
    r"^(请(?:严格)?按(?:照)?以下(?:播报)?风格朗读(?:正文)?（不要念出指令本身）：[^\n]+"
    r"|请用清晰、自然、专业的中文朗读以下正文：)\s*\n\n([\s\S]+)$"
)


def _split_tts_style_and_body(tts_script, tts_style, fallback_prompt):
    """分离播报风格指令和待朗读正文，保证分段合成时每段都能带上统一的风格提示。"""
    explicit_style = str(tts_style or "").strip()
    raw_script = str(tts_script or "").strip()

    if explicit_style and raw_script:
        style_prefix, body = explicit_style, raw_script
    elif raw_script:
        m = _TTS_STYLE_PREFIX_RE.match(raw_script)
        if m:
            style_prefix = m.group(1).strip()
            body = m.group(2).strip()
        else:
            style_prefix = explicit_style
            body = raw_script
    else:
        style_prefix = explicit_style
        body = str(fallback_prompt or "").strip()

    # 清理纯分隔线行，避免朗读异常停顿
    cleaned_lines = []
    for line in body.replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        if re.match(r"^\s*[-*_—=]{3,}\s*$", line):
            cleaned_lines.append("")
        else:
            cleaned_lines.append(line.rstrip())
    body = re.sub(r"\n{3,}", "\n\n", "\n".join(cleaned_lines)).strip()
    return style_prefix, body


def _split_long_paragraph_for_tts(para, max_chars):
    """将超长单段优先按句末标点、其次按逗号停顿、最后按长度切分。"""
    text = para.strip()
    if not text:
        return []
    if len(text) <= max_chars:
        return [text]

    sentences = [s.strip() for s in re.split(r"(?<=[。！？；!?;])", text) if s.strip()]
    pieces = []
    for sent in sentences:
        if len(sent) <= max_chars:
            pieces.append(sent)
            continue
        clauses = [c.strip() for c in re.split(r"(?<=[，、：,:])", sent) if c.strip()]
        buf = ""
        for clause in clauses:
            if len(clause) > max_chars:
                if buf:
                    pieces.append(buf)
                    buf = ""
                for i in range(0, len(clause), max_chars):
                    sub = clause[i:i + max_chars].strip()
                    if sub:
                        pieces.append(sub)
            elif not buf:
                buf = clause
            elif len(buf) + len(clause) <= max_chars:
                buf += clause
            else:
                pieces.append(buf)
                buf = clause
        if buf:
            pieces.append(buf)

    chunks = []
    buf = ""
    for piece in pieces:
        if not buf:
            buf = piece
        elif len(buf) + len(piece) <= max_chars:
            buf += piece
        else:
            chunks.append(buf)
            buf = piece
    if buf:
        chunks.append(buf)
    return chunks


def _split_text_for_tts(text, max_chars=TTS_CHUNK_MAX_CHARS):
    """按自然段与句末标点将长文切分为适合单次 TTS 稳定合成的文本块。"""
    normalized = str(text or "").replace("\r\n", "\n").replace("\r", "\n").strip()
    if not normalized:
        return []
    if len(normalized) <= max_chars:
        return [normalized]

    raw_paras = [p.strip() for p in re.split(r"\n+", normalized) if p.strip()]
    units = []
    for para in raw_paras:
        if len(para) <= max_chars:
            units.append(para)
        else:
            units.extend(_split_long_paragraph_for_tts(para, max_chars))

    chunks = []
    buf = ""
    for unit in units:
        if not buf:
            buf = unit
        elif len(buf) + 1 + len(unit) <= max_chars:
            buf = buf + "\n" + unit
        else:
            chunks.append(buf)
            buf = unit
    if buf:
        chunks.append(buf)
    return chunks


def _extract_tts_audio_parts(data):
    """从 Gemini generateContent 响应中解析音频数据，统一 PCM/WAV 与压缩音频结构。"""
    candidates = data.get("candidates") or []
    if not candidates:
        feedback = data.get("promptFeedback") if isinstance(data, dict) else None
        block_reason = feedback.get("blockReason") if isinstance(feedback, dict) else ""
        return [], "", str(block_reason or "")

    candidate = candidates[0]
    finish_reason = str(candidate.get("finishReason") or "")
    parts = ((candidate.get("content") or {}).get("parts")) or []
    items = []
    for part in parts:
        if not isinstance(part, dict):
            continue
        inline = part.get("inlineData") or part.get("inline_data")
        if not isinstance(inline, dict) or not inline.get("data"):
            continue
        mime = str(inline.get("mimeType") or inline.get("mime_type") or "audio/L16;rate=24000")
        if not mime.lower().startswith("audio/"):
            continue
        try:
            raw_bytes = base64.b64decode(inline["data"])
        except Exception:
            continue
        if not raw_bytes:
            continue

        mime_low = mime.lower()
        if "mpeg" in mime_low or "mp3" in mime_low or raw_bytes[:3] == b"ID3":
            items.append({"kind": "encoded", "ext": ".mp3", "raw": raw_bytes})
        elif "ogg" in mime_low or raw_bytes[:4] == b"OggS":
            items.append({"kind": "encoded", "ext": ".ogg", "raw": raw_bytes})
        elif raw_bytes[:4] == b"RIFF":
            try:
                with wave.open(io.BytesIO(raw_bytes), "rb") as wf:
                    pcm_bytes = wf.readframes(wf.getnframes())
                    items.append({
                        "kind": "pcm",
                        "pcm": pcm_bytes,
                        "sample_rate": wf.getframerate() or 24000,
                        "channels": wf.getnchannels() or 1,
                        "sampwidth": wf.getsampwidth() or 2,
                    })
            except Exception:
                items.append({"kind": "encoded", "ext": ".wav", "raw": raw_bytes})
        else:
            rate_match = re.search(r"rate=(\d+)", mime_low)
            sample_rate = int(rate_match.group(1)) if rate_match else 24000
            items.append({
                "kind": "pcm",
                "pcm": raw_bytes,
                "sample_rate": sample_rate,
                "channels": 1,
                "sampwidth": 2,
            })
    return items, finish_reason, ""


def _resolve_tts_scripts_from_source(source_output_dir, source_file="", task=None):
    """
    当配音任务引用了前序任务产出目录时，直接从磁盘「结果展示/」读取交付文稿（支持 .docx / .txt / .md）：
    - 若显式绑定了 source_file，仅读取该文件；
    - 若任务标题/正文明确点名了 1 个或多个文件名，仅读取被点名的文件；
    - 否则自动识别前序交付的多份文稿（如两份独立 .docx 新闻或两份口播稿），返回列表供逐份独立配音。
    返回 list of (clean_text, matched_rel_path, stem)。
    """
    if not source_output_dir or not os.path.isdir(source_output_dir):
        return []

    src_real = os.path.realpath(source_output_dir)
    showcase_dir = os.path.join(src_real, SHOWCASE_DIR)
    search_root = showcase_dir if os.path.isdir(showcase_dir) else src_real

    # 收集候选交付文档（支持 .docx / .txt / .md，忽略过程留档与隐藏文件）
    candidates = []
    for cur_dir, dirnames, filenames in os.walk(search_root):
        dirnames[:] = sorted([d for d in dirnames if not d.startswith(".") and d != PROCESS_DIR])
        for fn in sorted(filenames):
            if fn.startswith("."):
                continue
            ext = os.path.splitext(fn)[1].lower()
            if ext not in (".docx", ".txt", ".md"):
                continue
            full = os.path.realpath(os.path.join(cur_dir, fn))
            if not full.startswith(src_real + os.sep):
                continue
            rel = os.path.relpath(full, src_real).replace("\\", "/")
            candidates.append((fn, rel, full, ext))

    if not candidates:
        return []

    def _read_candidate(fn, rel_path, full_path, ext):
        if ext == ".docx":
            raw = _extract_docx_text(full_path)
        else:
            try:
                with open(full_path, "r", encoding="utf-8-sig", errors="replace") as fh:
                    raw = fh.read().strip()
            except OSError:
                return None
        if not raw:
            return None
        cleaned = raw.strip()
        if not cleaned:
            return None
        stem = os.path.splitext(os.path.basename(fn))[0]
        return (cleaned, rel_path, stem)

    # 1. 显式绑定的 source_file 优先精确匹配（单文件绑定）
    explicit = str(source_file or "").strip().replace("\\", "/")
    if explicit:
        want_low = explicit.lower()
        want_base = os.path.basename(explicit).lower()
        for fn, rel, full, ext in candidates:
            if rel.lower() == want_low or fn.lower() == want_base or want_base in fn.lower():
                item = _read_candidate(fn, rel, full, ext)
                if item:
                    return [item]

    # 2. 从任务标题与正文中提取明确点名的 .docx / .txt / .md 文件名（支持点名多个）
    task_text = f"{(task or {}).get('title') or ''}\n{(task or {}).get('note') or ''}"
    want_names = []
    for m in re.finditer(r"([\w\u4e00-\u9fff\-_.()（）]+\.(?:docx|txt|md))", task_text, re.I):
        fname = m.group(1).strip()
        if fname and fname not in want_names:
            want_names.append(fname)

    if want_names:
        matched_items = []
        seen_rels = set()
        for want in want_names:
            want_low = want.lower()
            want_base = os.path.basename(want).lower()
            for fn, rel, full, ext in candidates:
                if rel in seen_rels:
                    continue
                if rel.lower() == want_low or fn.lower() == want_base or want_base in fn.lower():
                    item = _read_candidate(fn, rel, full, ext)
                    if item:
                        matched_items.append(item)
                        seen_rels.add(rel)
                        break
        if matched_items:
            return matched_items

    # 3. 未点名时智能筛选：
    #    - 若存在专门的纯享/口播/配音稿，优先全部读取这些口播稿（不误读说明或研报）；
    #    - 否则过滤掉「结果说明.md」等辅助说明文件；若存在 .docx 成品则全部读取这些 .docx（如多份新闻 Word）；
    #    - 若全为 .txt/.md 交付文稿则全部读取；仅剩说明文件时兜底读取。
    speech_re = re.compile(r"纯享|口播|配音|播音|旁白|朗读|台词")
    meta_re = re.compile(r"^(?:结果说明|说明|清单|目录)\.(?:md|txt)$|说明|清单|汇报|总结|大纲|笔记", re.I)

    speech_candidates = [c for c in candidates if speech_re.search(c[0])]
    if speech_candidates:
        selected = speech_candidates
    else:
        non_meta = [c for c in candidates if c[0].lower() != "结果说明.md" and not meta_re.search(c[0])]
        pool = non_meta if non_meta else [c for c in candidates if c[0].lower() != "结果说明.md"] or candidates
        docx_pool = [c for c in pool if c[3] == ".docx"]
        selected = docx_pool if docx_pool else pool

    results = []
    for fn, rel, full, ext in selected:
        item = _read_candidate(fn, rel, full, ext)
        if item:
            results.append(item)
    return results


def _resolve_tts_script_from_source(source_output_dir, source_file="", task=None):
    """兼容单文稿调用入口，返回首份匹配文稿 (clean_text, matched_rel_path)。"""
    items = _resolve_tts_scripts_from_source(source_output_dir, source_file=source_file, task=task)
    if not items:
        return "", ""
    return items[0][0], items[0][1]


_TTS_OP_SENTENCE_RE = re.compile(
    r"读取|交付|产出|文件|\.docx|\.txt|\.md|\.wav|\.mp3|保存到|路径|目录|子任务|派发|归档|工具|脚本|请根据|请完成|生成音频|录制.*音频|输出.*音频|分别配音|两份|多份",
    re.I,
)


def _sanitize_tts_style_prompt(raw_style):
    """过滤掉包含文件读取/交付操作指令的句子，只保留纯语气与播报风格描述，避免 Gemini TTS 误生成文本报 HTTP 400。"""
    s = str(raw_style or "").strip()
    if not s:
        return ""
    s = re.sub(
        r"^(?:请(?:严格)?按(?:照)?以下(?:播报)?风格朗读(?:正文)?（不要念出指令本身）：|请用清晰、自然、专业的中文朗读以下正文：)\s*",
        "",
        s,
    ).strip()
    if not s:
        return ""
    parts = [p.strip() for p in re.split(r"[；;。\n]+", s) if p.strip()]
    clean_parts = []
    for p in parts:
        if _TTS_OP_SENTENCE_RE.search(p):
            continue
        if len(p) > 60:
            p = p[:60]
        clean_parts.append(p)
        if sum(len(x) for x in clean_parts) >= 110:
            break
    return "；".join(clean_parts)[:120].strip()


def _merge_wav_files(target_path, sources):
    """把多个同格式 wav 顺序拼接，并在片段之间插入固定停顿。"""
    if not sources:
        raise ValueError("没有可合并的音频。")
    with wave.open(sources[0], "rb") as first:
        params = first.getparams()
    with wave.open(target_path, "wb") as out:
        out.setparams(params)
        pause = b"\x00" * int(params.framerate * TTS_SEGMENT_PAUSE_SEC) * params.sampwidth * params.nchannels
        for index, path in enumerate(sources):
            with wave.open(path, "rb") as source:
                if (source.getnchannels(), source.getframerate(), source.getsampwidth()) != (
                    params.nchannels, params.framerate, params.sampwidth
                ):
                    raise ValueError("待合并音频的格式不一致。")
                out.writeframes(source.readframes(source.getnframes()))
            if index < len(sources) - 1:
                out.writeframes(pause)


def _run_cloud_tts_generation(task, member, sandbox_root, api_key="", base_url="", tts_script="",
                              source_output_dir="", source_file="", tts_output_mode="separate",
                              voice="", user_prompt="", on_progress=None, model=""):
    """阿里云 Qwen-TTS 云端配音：稿件解析与本地配音一致，合成走 DashScope 原生接口。"""
    tool_steps = []
    _, fallback_body = _split_tts_style_and_body(tts_script, "", user_prompt)
    output_mode = "merged" if str(
        tts_output_mode or (task or {}).get("audioOutputMode") or "separate"
    ).strip().lower() == "merged" else "separate"

    candidate_model = str((member or {}).get("dashscopeModel") or model or "").strip()
    # 员工默认模型可能是对话模型（如 deepseek-flash），不能拿去做语音合成
    model_name = candidate_model if "tts" in candidate_model.lower() else dashscope_tts.DEFAULT_MODEL
    voice_name = str(voice or (member or {}).get("dashscopeVoice") or dashscope_tts.DEFAULT_VOICE).strip() or dashscope_tts.DEFAULT_VOICE

    jobs, matched_scripts = [], []
    mounted = read_mounted_inputs(sandbox_root)
    if mounted:
        for entry in mounted:
            name = entry["name"]
            if os.path.splitext(name)[1].lower() not in (".docx", ".txt", ".md"):
                continue
            _, path = resolve_sandbox_path(sandbox_root, entry["path"])
            raw = _extract_docx_text(path) if name.lower().endswith(".docx") else (
                open(path, encoding="utf-8-sig", errors="replace").read(TTS_MAX_TOTAL_CHARS + 1)
            )
            body = str(raw or "").strip()
            if not body:
                return "", tool_steps, None, f"引用文稿「{name}」为空或无法读取。"
            if len(body) > TTS_MAX_TOTAL_CHARS:
                return "", tool_steps, None, f"引用文稿「{name}」超过配音长度限制，请拆分稿件。"
            matched_scripts.append((body, entry["path"], os.path.splitext(name)[0]))
        if not matched_scripts:
            return "", tool_steps, None, "已引用素材，但没有可朗读的 .docx、.txt 或 .md 文稿。"
    elif source_output_dir:
        matched_scripts = _resolve_tts_scripts_from_source(source_output_dir, source_file=source_file, task=task)

    for file_script, matched_rel, file_stem in matched_scripts:
        jobs.append({"text": file_script, "sourceRel": matched_rel, "sourceStem": file_stem})
        tool_steps.append({
            "step": len(tool_steps) + 1,
            "tool": "read_source_script",
            "args": matched_rel,
            "ok": True,
            "summary": f"已读取配音文稿（{len(file_script)} 字）",
            "durationMs": 0,
        })
    if not jobs and fallback_body:
        jobs.append({"text": fallback_body, "sourceRel": "", "sourceStem": ""})
    if not jobs:
        return "", tool_steps, None, "配音文稿为空，请在任务正文填写要朗读的内容，或通过「引用产出」选择前序文稿。"

    if output_mode == "merged" and len(jobs) > 1:
        merged_body = "\n\n".join(job["text"].strip() for job in jobs if job.get("text", "").strip())
        merged_sources = [job["sourceRel"] for job in jobs if job.get("sourceRel")]
        jobs = [{"text": merged_body, "sourceRel": "、".join(merged_sources), "sourceStem": ""}]

    showcase_dir = os.path.join(sandbox_root, SHOWCASE_DIR)
    os.makedirs(showcase_dir, exist_ok=True)
    default_stem = _sanitize_image_stem((task or {}).get("title") or "云端配音")
    total_jobs = len(jobs)
    produced, total_seconds = [], 0.0

    for job_idx, job in enumerate(jobs, start=1):
        body_text = str(job.get("text") or "").strip()
        if not body_text:
            continue
        stem = _sanitize_image_stem(job.get("sourceStem") or "") if (total_jobs > 1 and job.get("sourceStem")) else default_stem
        target_rel = f"{SHOWCASE_DIR}/{stem}.wav"
        _, target_abs = resolve_sandbox_path(sandbox_root, target_rel)
        seg_started = time.time()
        if on_progress:
            on_progress(f"云端配音合成中（{job_idx}/{total_jobs}）…", tool_steps)
        try:
            duration = dashscope_tts.synthesize(
                body_text, target_abs, api_key=api_key, base_url=base_url,
                model=model_name, voice=voice_name,
            )
        except subprocess.TimeoutExpired:
            return "", tool_steps, None, "云端配音请求超时，请缩短文本或稍后重试。"
        except (OSError, ValueError) as exc:
            return "", tool_steps, None, f"云端配音失败：{exc}"
        total_seconds += duration
        produced.append(target_abs)
        tool_steps.append({
            "step": len(tool_steps) + 1,
            "tool": "cloud_tts_gen",
            "args": f"{model_name} · 音色 {voice_name}" + (f" · 第 {job_idx}/{total_jobs} 份" if total_jobs > 1 else ""),
            "ok": True,
            "summary": f"合成 {duration} 秒音频 → {target_rel}",
            "durationMs": int((time.time() - seg_started) * 1000),
            "audioPath": target_rel.replace("\\", "/"),
        })

    if not produced:
        return "", tool_steps, None, "云端配音没有生成任何音频。"
    if output_mode == "merged" and len(produced) > 1:
        merged_rel = f"{SHOWCASE_DIR}/{default_stem}.wav"
        _, merged_abs = resolve_sandbox_path(sandbox_root, merged_rel)
        _merge_wav_files(merged_abs, produced)
        for path in produced:
            try:
                os.remove(path)
            except OSError:
                pass
        produced = [merged_abs]
        with wave.open(merged_abs, "rb") as audio:
            total_seconds = round(audio.getnframes() / audio.getframerate(), 3)

    names = [os.path.basename(path) for path in produced]
    message = (
        f"已完成云端配音（{model_name}），交付 {len(names)} 个音频：{'、'.join(names)}"
        f"（合计约 {round(total_seconds, 1)} 秒，音色 {voice_name}）"
    )
    return message, tool_steps, None, ""


def _run_local_tts_generation(task, member, sandbox_root, tts_script="", source_output_dir="",
                              source_file="", tts_output_mode="separate", voice="", user_prompt="",
                              on_progress=None):
    """本地 Piper 离线配音：稿件解析与云端 TTS 一致，合成完全在本机完成。"""
    tool_steps = []
    _, fallback_body = _split_tts_style_and_body(tts_script, "", user_prompt)
    output_mode = "merged" if str(
        tts_output_mode or (task or {}).get("audioOutputMode") or "separate"
    ).strip().lower() == "merged" else "separate"

    chosen_voice = str(voice or (member or {}).get("ttsVoice") or piper_tts.DEFAULT_VOICE).strip()
    if chosen_voice not in piper_tts.available_voices():
        chosen_voice = piper_tts.DEFAULT_VOICE

    jobs = []
    matched_scripts = []
    mounted = read_mounted_inputs(sandbox_root)
    if mounted:
        for entry in mounted:
            name = entry["name"]
            if os.path.splitext(name)[1].lower() not in (".docx", ".txt", ".md"):
                continue
            _, path = resolve_sandbox_path(sandbox_root, entry["path"])
            if name.lower().endswith(".docx"):
                raw = _extract_docx_text(path)
            else:
                with open(path, encoding="utf-8-sig", errors="replace") as fh:
                    raw = fh.read(TTS_MAX_TOTAL_CHARS + 1)
            clean = raw.strip()
            if not clean:
                return "", tool_steps, None, f"引用文稿「{name}」为空或无法读取。"
            if len(raw) > TTS_MAX_TOTAL_CHARS or len(clean) > TTS_MAX_TOTAL_CHARS:
                return "", tool_steps, None, f"引用文稿「{name}」超过配音长度限制，请拆分稿件。"
            matched_scripts.append((clean, entry["path"], os.path.splitext(name)[0]))
        if not matched_scripts:
            return "", tool_steps, None, "已引用素材，但没有可朗读的 .docx、.txt 或 .md 文稿。"
    elif source_output_dir:
        matched_scripts = _resolve_tts_scripts_from_source(source_output_dir, source_file=source_file, task=task)

    for file_script, matched_rel, file_stem in matched_scripts:
        jobs.append({"text": file_script, "sourceRel": matched_rel, "sourceStem": file_stem})
        tool_steps.append({
            "step": len(tool_steps) + 1,
            "tool": "read_source_script",
            "args": matched_rel,
            "ok": True,
            "summary": f"已读取配音文稿（{len(file_script)} 字）",
            "durationMs": 0,
        })
    if not jobs and fallback_body:
        jobs.append({"text": fallback_body, "sourceRel": "", "sourceStem": ""})
    if not jobs:
        return "", tool_steps, None, "配音文稿为空，请在任务正文填写要朗读的内容，或通过「引用产出」选择前序文稿。"

    if output_mode == "merged" and len(jobs) > 1:
        merged_body = "\n\n".join(job["text"].strip() for job in jobs if job.get("text", "").strip())
        merged_sources = [job["sourceRel"] for job in jobs if job.get("sourceRel")]
        jobs = [{"text": merged_body, "sourceRel": "、".join(merged_sources), "sourceStem": ""}]

    showcase_dir = os.path.join(sandbox_root, SHOWCASE_DIR)
    os.makedirs(showcase_dir, exist_ok=True)
    default_stem = _sanitize_image_stem((task or {}).get("title") or "本地配音")
    total_jobs = len(jobs)
    produced = []
    total_seconds = 0.0

    for job_idx, job in enumerate(jobs, start=1):
        body_text = str(job.get("text") or "").strip()
        if not body_text:
            continue
        if len(body_text) > TTS_MAX_TOTAL_CHARS:
            return "", tool_steps, None, f"配音文稿超过 {TTS_MAX_TOTAL_CHARS} 字，请拆分稿件后重试。"
        stem = _sanitize_image_stem(job.get("sourceStem") or "") if (total_jobs > 1 and job.get("sourceStem")) else default_stem
        target_rel = f"{SHOWCASE_DIR}/{stem}.wav"
        _, target_abs = resolve_sandbox_path(sandbox_root, target_rel)
        seg_started = time.time()
        if on_progress:
            on_progress(f"本地配音合成中（{job_idx}/{total_jobs}）…", tool_steps)
        try:
            duration = piper_tts.synthesize(body_text, target_abs, voice=chosen_voice,
                                            length_scale=1.0, sentence_silence=0.25)
        except subprocess.TimeoutExpired:
            return "", tool_steps, None, "本地配音合成超时，请缩短文本或拆分成多份文稿。"
        except (OSError, ValueError) as exc:
            return "", tool_steps, None, f"本地配音失败：{exc}"
        total_seconds += duration
        produced.append(target_abs)
        tool_steps.append({
            "step": len(tool_steps) + 1,
            "tool": "local_tts_gen",
            "args": f"{chosen_voice}" + (f" · 第 {job_idx}/{total_jobs} 份" if total_jobs > 1 else ""),
            "ok": True,
            "summary": f"合成 {duration} 秒音频 → {target_rel}",
            "durationMs": int((time.time() - seg_started) * 1000),
            "audioPath": target_rel.replace("\\", "/"),
        })

    if not produced:
        return "", tool_steps, None, "本地配音没有生成任何音频。"
    if output_mode == "merged" and len(produced) > 1:
        merged_rel = f"{SHOWCASE_DIR}/{default_stem}.wav"
        _, merged_abs = resolve_sandbox_path(sandbox_root, merged_rel)
        _merge_wav_files(merged_abs, produced)
        for path in produced:
            try:
                os.remove(path)
            except OSError:
                pass
        produced = [merged_abs]
        with wave.open(merged_abs, "rb") as audio:
            total_seconds = round(audio.getnframes() / audio.getframerate(), 3)

    names = [os.path.basename(path) for path in produced]
    message = f"已完成本地 Piper 配音，交付 {len(names)} 个音频：{'、'.join(names)}（合计约 {round(total_seconds, 1)} 秒，音色 {chosen_voice}）"
    return message, tool_steps, None, ""


def _run_gemini_tts_generation(
    api_key,
    base_url,
    model,
    user_prompt,
    sandbox_root,
    task,
    member,
    on_progress=None,
    tts_script="",
    tts_style="",
    voice_name="Kore",
    source_output_dir="",
    source_file="",
    tts_output_mode="separate",
):
    """Gemini 原生语音合成（TTS）：支持读取前序 .docx/.txt/.md 交付文稿，支持按「单独输出 / 合并输出」生成独立或合并 .wav 存至 结果展示/。"""
    endpoint = (
        f"{base_url}/models/{urllib.parse.quote(model, safe='')}:generateContent"
        f"?key={urllib.parse.quote(api_key, safe='')}"
    )
    chosen_voice = str(voice_name or (member or {}).get("ttsVoice") or "Kore").strip() or "Kore"
    raw_output_mode = str(tts_output_mode or (task or {}).get("audioOutputMode") or "separate").strip().lower()
    output_mode = "merged" if raw_output_mode in ("merged", "merge") else "separate"
    tool_steps = []

    raw_style_prefix, fallback_body = _split_tts_style_and_body(tts_script, tts_style, user_prompt)
    # 若存在前序引用产出目录，直接从磁盘读取指定或全部交付文稿（支持 .docx / .txt / .md，覆盖聊天摘要）
    tts_jobs = []
    mounted = read_mounted_inputs(sandbox_root)
    matched_scripts = []
    if mounted:
        for entry in mounted:
            name = entry["name"]
            if os.path.splitext(name)[1].lower() not in (".docx", ".txt", ".md"):
                continue
            _, path = resolve_sandbox_path(sandbox_root, entry["path"])
            if name.lower().endswith(".docx"):
                raw = _extract_docx_text(path)
            else:
                with open(path, encoding="utf-8-sig", errors="replace") as fh:
                    raw = fh.read(TTS_MAX_TOTAL_CHARS + 1)
            clean = raw.strip()
            if not clean:
                return "", tool_steps, None, f"引用文稿「{name}」为空或无法读取。"
            if len(raw) > TTS_MAX_TOTAL_CHARS or len(clean) > TTS_MAX_TOTAL_CHARS:
                return "", tool_steps, None, f"引用文稿「{name}」超过配音长度限制，请拆分稿件。"
            matched_scripts.append((clean, entry["path"], os.path.splitext(name)[0]))
        if not matched_scripts:
            return "", tool_steps, None, "已引用素材，但没有可朗读的 .docx、.txt 或 .md 文稿。"
    elif source_output_dir:
        matched_scripts = _resolve_tts_scripts_from_source(source_output_dir, source_file=source_file, task=task)
    if matched_scripts:
        for file_script, matched_rel, file_stem in matched_scripts:
            tts_jobs.append({
                "text": file_script,
                "sourceRel": matched_rel,
                "sourceStem": file_stem,
                "mergedSources": [matched_rel],
            })
            tool_steps.append({
                "step": len(tool_steps) + 1,
                "tool": "read_source_script",
                "args": matched_rel,
                "ok": True,
                "summary": f"已读取前序交付文稿（{len(file_script)} 字）",
                "durationMs": 0,
            })

    if not tts_jobs and fallback_body:
        tts_jobs.append({
            "text": fallback_body,
            "sourceRel": "",
            "sourceStem": "",
            "mergedSources": [],
        })

    if output_mode == "merged" and len(tts_jobs) > 1:
        merged_sources = [j["sourceRel"] for j in tts_jobs if j.get("sourceRel")]
        merged_body = "\n\n".join(j["text"].strip() for j in tts_jobs if j.get("text", "").strip())
        tts_jobs = [{
            "text": merged_body,
            "sourceRel": "、".join(merged_sources),
            "sourceStem": "",
            "mergedSources": merged_sources,
        }]

    clean_style = _sanitize_tts_style_prompt(raw_style_prefix)
    if not tts_jobs:
        return "", tool_steps, None, "配音文稿为空，请在任务正文填写要朗读的内容，或通过「引用产出」选择前序任务的文字/Word 产出。"

    showcase_dir = os.path.join(sandbox_root, SHOWCASE_DIR)
    os.makedirs(showcase_dir, exist_ok=True)
    default_stem = _sanitize_image_stem((task or {}).get("title") or "配音成品")
    total_jobs = len(tts_jobs)
    used_file_names = set()
    saved_records = []
    total_audio_sec_all = 0.0
    truncated_notes = []

    for job_idx, job in enumerate(tts_jobs, start=1):
        body_text = job["text"]
        src_rel = job["sourceRel"]
        src_stem = job["sourceStem"]
        job_stem = _sanitize_image_stem(src_stem) if (total_jobs > 1 and src_stem) else default_stem
        job_label = f"第 {job_idx}/{total_jobs} 份（{job_stem}）" if total_jobs > 1 else ""

        if len(body_text) > TTS_MAX_TOTAL_CHARS:
            body_text = body_text[:TTS_MAX_TOTAL_CHARS]
            truncated_notes.append(f"{job_stem} 原稿超过 {TTS_MAX_TOTAL_CHARS} 字，已截取前 {TTS_MAX_TOTAL_CHARS} 字")

        chunks = _split_text_for_tts(body_text, max_chars=TTS_CHUNK_MAX_CHARS)
        total_chunks = len(chunks)
        req_timeout = TTS_SINGLE_TIMEOUT if total_chunks == 1 else TTS_CHUNK_TIMEOUT

        pcm_groups = []  # list of {"sample_rate", "channels", "sampwidth", "segments": [bytes, ...]}
        encoded_outputs = []  # list of (ext, bytes)
        job_audio_sec = 0.0

        for idx, chunk_text in enumerate(chunks, start=1):
            seg_label = f"第 {idx}/{total_chunks} 段" if total_chunks > 1 else ""
            step_tag = " · ".join(filter(None, [job_label, seg_label]))
            if on_progress:
                if step_tag:
                    stage = f"正在合成语音（{step_tag} · 音色 {chosen_voice}）…"
                else:
                    stage = f"正在调用语音合成模型配音（音色：{chosen_voice}）…"
                on_progress(stage, tool_steps)

            if clean_style:
                chunk_prompt = (
                    f"Read the following Chinese transcript aloud verbatim using this speaking style ({clean_style}). "
                    f"Output audio only and never generate text commentary:\n\n{chunk_text}"
                )
            else:
                chunk_prompt = (
                    "Read the following text aloud verbatim. Output audio only and never generate text commentary:\n\n"
                    f"{chunk_text}"
                )
            payload = {
                "contents": [{"role": "user", "parts": [{"text": chunk_prompt}]}],
                "generationConfig": {
                    "responseModalities": ["AUDIO"],
                    "speechConfig": {
                        "voiceConfig": {
                            "prebuiltVoiceConfig": {
                                "voiceName": chosen_voice,
                            }
                        }
                    },
                },
            }

            seg_started = time.time()
            last_error = ""
            audio_items = []
            finish_reason = ""
            block_reason = ""

            for attempt in range(1, TTS_CHUNK_MAX_ATTEMPTS + 1):
                try:
                    status, data = _post_json(endpoint, payload, timeout=req_timeout)
                except (OSError, ValueError) as exc:
                    last_error = str(exc) or "网络读取超时"
                    if attempt < TTS_CHUNK_MAX_ATTEMPTS:
                        if on_progress:
                            retry_hint = f"{step_tag}响应超时/波动" if step_tag else "语音合成响应超时/波动"
                            on_progress(f"{retry_hint}，正在自动重试（第 {attempt + 1} 次）…", tool_steps)
                        _execution_sleep(2.5)
                        continue
                    elapsed_ms = int((time.time() - seg_started) * 1000)
                    tool_steps.append({
                        "step": len(tool_steps) + 1,
                        "tool": "native_tts_gen",
                        "args": f"{model} · 音色 {chosen_voice}" + (f" · {step_tag}" if step_tag else ""),
                        "ok": False,
                        "summary": f"请求异常：{last_error[:80]}",
                        "durationMs": elapsed_ms,
                    })
                    prefix = f"{step_tag}语音合成超时或网络中断" if step_tag else "Gemini 语音合成超时或网络中断"
                    raise RuntimeError(f"{prefix}：{last_error}")

                if status < 200 or status >= 300:
                    err_msg = (data.get("error") or {}).get("message") if isinstance(data, dict) else str(data)
                    last_error = f"HTTP {status}：{err_msg or data}"
                    # 若 Gemini TTS 因风格提示词误触发「tried to generate text」，自动降级为纯朗读指令重试一次
                    if (
                        status == 400
                        and "tried to generate text" in str(err_msg or "").lower()
                        and attempt < TTS_CHUNK_MAX_ATTEMPTS
                    ):
                        payload["contents"] = [{"role": "user", "parts": [{"text": f"Say verbatim:\n{chunk_text}"}]}]
                        if on_progress:
                            on_progress(f"{step_tag or '语音合成'}自动切换纯净朗读指令重试…", tool_steps)
                        _execution_sleep(1.0)
                        continue
                    if status in (429, 500, 502, 503, 504) and attempt < TTS_CHUNK_MAX_ATTEMPTS:
                        if on_progress:
                            retry_hint = f"{step_tag}遇接口限流/服务波动（HTTP {status}）" if step_tag else f"遇接口波动（HTTP {status}）"
                            on_progress(f"{retry_hint}，正在自动重试…", tool_steps)
                        _execution_sleep(3.0)
                        continue
                    elapsed_ms = int((time.time() - seg_started) * 1000)
                    tool_steps.append({
                        "step": len(tool_steps) + 1,
                        "tool": "native_tts_gen",
                        "args": f"{model} · 音色 {chosen_voice}" + (f" · {step_tag}" if step_tag else ""),
                        "ok": False,
                        "summary": f"HTTP {status}",
                        "durationMs": elapsed_ms,
                    })
                    prefix = f"{step_tag}语音合成失败" if step_tag else "Gemini 语音合成失败"
                    raise RuntimeError(f"{prefix}（{last_error}）")

                audio_items, finish_reason, block_reason = _extract_tts_audio_parts(data)
                if audio_items:
                    break

                last_error = (
                    f"安全策略拦截（{block_reason}）" if block_reason
                    else (f"未返回音频数据（finishReason={finish_reason}）" if finish_reason else "未返回音频数据")
                )
                if not block_reason and attempt < TTS_CHUNK_MAX_ATTEMPTS:
                    if on_progress:
                        on_progress(f"{step_tag or '语音合成'}未返回音频数据，正在自动重试…", tool_steps)
                    _execution_sleep(2.0)
                    continue

            elapsed_ms = int((time.time() - seg_started) * 1000)
            if not audio_items:
                tool_steps.append({
                    "step": len(tool_steps) + 1,
                    "tool": "native_tts_gen",
                    "args": f"{model} · 音色 {chosen_voice}" + (f" · {step_tag}" if step_tag else ""),
                    "ok": False,
                    "summary": last_error or "未返回音频数据",
                    "durationMs": elapsed_ms,
                })
                if on_progress:
                    on_progress(f"{step_tag or '语音合成'}未收到音频数据", tool_steps)
                detail = f"{step_tag}未返回有效音频数据（{last_error}）" if step_tag else f"语音合成模型未返回有效音频数据（{last_error}）"
                return "", tool_steps, None, f"{detail}，请确认所选模型支持音频输出（TTS）或调整配音文稿后重试。"

            seg_sec = 0.0
            for item in audio_items:
                if item["kind"] == "pcm":
                    sr = item["sample_rate"]
                    ch = item["channels"]
                    sw = item["sampwidth"]
                    pcm_data = item["pcm"]
                    denom = max(1, sr * ch * sw)
                    seg_sec += len(pcm_data) / float(denom)
                    if pcm_groups and (
                        pcm_groups[-1]["sample_rate"] == sr
                        and pcm_groups[-1]["channels"] == ch
                        and pcm_groups[-1]["sampwidth"] == sw
                    ):
                        pcm_groups[-1]["segments"].append(pcm_data)
                    else:
                        pcm_groups.append({
                            "sample_rate": sr,
                            "channels": ch,
                            "sampwidth": sw,
                            "segments": [pcm_data],
                        })
                else:
                    encoded_outputs.append((item["ext"], item["raw"]))

            job_audio_sec += seg_sec
            seg_dur_hint = f" · {_format_audio_duration(seg_sec)}" if seg_sec > 0 else ""
            tool_steps.append({
                "step": len(tool_steps) + 1,
                "tool": "native_tts_gen",
                "args": f"{model} · 音色 {chosen_voice}" + (f" · {step_tag}" if step_tag else ""),
                "ok": True,
                "summary": (
                    f"{step_tag}合成完成（{len(chunk_text)} 字{seg_dur_hint}）"
                    if step_tag
                    else f"合成完成（{len(chunk_text)} 字{seg_dur_hint}）"
                ),
                "durationMs": elapsed_ms,
            })
            if on_progress:
                prefix_prog = f"{job_label} " if job_label else ""
                progress_msg = (
                    f"{prefix_prog}已完成 {idx}/{total_chunks} 段语音合成（本份累计 {_format_audio_duration(job_audio_sec)}）"
                    if total_chunks > 1 and job_audio_sec > 0
                    else (f"{prefix_prog}已完成 {idx}/{total_chunks} 段语音合成" if total_chunks > 1 else f"{prefix_prog}已完成语音合成")
                )
                on_progress(progress_msg, tool_steps)

        def _alloc_audio_name(base_stem, ext):
            cand = f"{base_stem}{ext}"
            seq = 2
            while cand.lower() in used_file_names:
                cand = f"{base_stem}_{seq}{ext}"
                seq += 1
            used_file_names.add(cand.lower())
            return cand

        job_saved_files = []
        job_final_sec = 0.0
        for grp in pcm_groups:
            sr = grp["sample_rate"]
            ch = grp["channels"]
            sw = grp["sampwidth"]
            pause_frames = int(sr * TTS_SEGMENT_PAUSE_SEC)
            pause_bytes = b"\x00" * (pause_frames * ch * sw)
            merged_pcm = pause_bytes.join(grp["segments"])
            file_name = _alloc_audio_name(job_stem, ".wav")
            job_final_sec += _write_pcm_to_wav(
                os.path.join(showcase_dir, file_name),
                merged_pcm,
                sample_rate=sr,
                channels=ch,
                sampwidth=sw,
            )
            job_saved_files.append(file_name)

        for ext, raw_bytes in encoded_outputs:
            file_name = _alloc_audio_name(job_stem, ext)
            with open(os.path.join(showcase_dir, file_name), "wb") as fh:
                fh.write(raw_bytes)
            job_saved_files.append(file_name)

        total_audio_sec_all += job_final_sec
        saved_records.append({
            "files": job_saved_files,
            "sourceRel": src_rel,
            "mergedSources": job.get("mergedSources") or ([src_rel] if src_rel else []),
            "stem": job_stem,
            "duration": job_final_sec,
            "chunks": total_chunks,
            "chars": len(body_text),
            "excerpt": body_text[:280],
        })

    all_saved_names = [fn for rec in saved_records for fn in rec["files"]]
    if not all_saved_names:
        return "", tool_steps, None, "语音合成模型未返回有效音频数据，请确认所选模型支持音频输出（TTS）。"

    dur_str = _format_audio_duration(total_audio_sec_all) if total_audio_sec_all > 0 else ""
    dur_hint = f"，总时长 {dur_str}" if dur_str else ""
    truncated_note = f"（{'；'.join(truncated_notes)}）" if truncated_notes else ""
    mode_label = "合并输出" if output_mode == "merged" else "单独输出"
    if on_progress:
        on_progress(f"已完成 {len(all_saved_names)} 份语音合成并保存（{dur_str or '音频已保存'}）", tool_steps)

    if len(saved_records) > 1:
        detail_lines = []
        for idx, rec in enumerate(saved_records, start=1):
            rec_dur = f" · {_format_audio_duration(rec['duration'])}" if rec["duration"] > 0 else ""
            rec_src = f"（源自 `{rec['sourceRel']}`）" if rec["sourceRel"] else ""
            detail_lines.append(
                f"{idx}. `{'、'.join(rec['files'])}`{rec_src}：{rec['chars']} 字 / 分 {rec['chunks']} 段{rec_dur}"
            )
        caption = (
            f"已按「{mode_label}」识别并完成 {len(saved_records)} 份文稿的独立配音（音色：{chosen_voice}{dur_hint}），"
            f"共交付 {len(all_saved_names)} 个音频文件。{truncated_note}\n\n"
            f"【配音交付清单】\n" + "\n".join(detail_lines)
        )
    else:
        rec = saved_records[0]
        chunk_hint = f"，共分 {rec['chunks']} 段生成" if rec["chunks"] > 1 else ""
        merged_cnt = len(rec.get("mergedSources") or [])
        if merged_cnt > 1:
            src_hint = f"（按「合并输出」合并 {merged_cnt} 份文稿：`{rec['sourceRel']}`）"
        else:
            src_hint = f"（源自 `{rec['sourceRel']}`）" if rec["sourceRel"] else ""
        caption = (
            f"已完成配音{src_hint}（输出方式：{mode_label}，音色：{chosen_voice}{dur_hint}{chunk_hint}），"
            f"交付音频文件：{'、'.join(all_saved_names)}。{truncated_note}\n\n"
            f"【朗读文稿摘录】\n{rec['excerpt']}{'...' if rec['chars'] > 280 else ''}"
        )
    return caption, tool_steps, None, ""
