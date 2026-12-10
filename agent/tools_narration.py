#!/usr/bin/env python3
"""口播配套工具：配音转写对齐、分段配音、生成时间轴、选声音。

从 agent_runtime.py 拆出，逻辑未改。
"""

import datetime
import json
import os
import re
import subprocess
import uuid
import wave
import piper_tts
import dashscope_tts
import narration_workflow
from contextlib import contextmanager
from pathlib import Path
from task_inputs import read_mounted_inputs
from whisper_runtime import AUDIO_FORMATS, audio_hash, build_alignment, captions_from_alignment, refine_sections, sections_from_alignment, subtitles_srt, transcribe_audio

from agent.execution import _execution, _run_execution_process, check_execution_cancelled
from agent.sandbox import PROCESS_DIR, SHOWCASE_DIR, _extract_docx_text, resolve_sandbox_path
from agent.channel_tts import _run_gemini_tts_generation, _strip_markdown_for_speech


def _measure_wav_duration(abs_path):
    if not abs_path or not os.path.isfile(abs_path):
        return 0.0
    if not abs_path.lower().endswith(".wav"):
        return 0.0
    try:
        with wave.open(abs_path, "rb") as wf:
            rate = wf.getframerate() or 0
            frames = wf.getnframes() or 0
            return round(frames / float(rate), 2) if rate > 0 else 0.0
    except Exception:
        return 0.0


def tool_transcribe_narration(args, sandbox_root):
    try:
        group = str(args.get("input_group") or "").strip()
        mounted = read_mounted_inputs(sandbox_root)
        audio_refs = [entry["path"] for entry in mounted
                      if entry["type"] == "audio" and (not group or entry["group"] == group)]
        audio = str(args.get("audio_file") or "").strip()
        if not audio or audio == "auto":
            if len(audio_refs) != 1:
                raise ValueError("请指定要识别的 audio_file，或选择只有一份音频的输入分组。")
            audio = audio_refs[0]
        audio_rel, audio_path = resolve_sandbox_path(sandbox_root, audio)
        if group and audio_rel not in audio_refs:
            raise ValueError(f"音频与输入分组「{group}」不匹配。")
        if os.path.splitext(audio_rel)[1].lower() not in AUDIO_FORMATS or not os.path.isfile(audio_path):
            raise ValueError("请引用一份可读取的 WAV、MP3、M4A、FLAC、OGG 或 OPUS 音频。")

        script_rel = ""
        script_arg = str(args.get("script_file") or "").strip()
        if not script_arg:
            raise ValueError(
                "缺少播音稿：必须同时传入与该音轨配套的 script_file。"
                "字幕文字与分段切点都来自原稿，只给音轨无法生成可用的时间轴。"
            )
        script_rel, script_path = resolve_sandbox_path(sandbox_root, script_arg)
        if group and not any(entry["path"] == script_rel and entry["group"] == group for entry in mounted):
            raise ValueError(f"播音稿与输入分组「{group}」不匹配。")
        ext = os.path.splitext(script_path)[1].lower()
        if ext not in (".md", ".txt", ".docx") or not os.path.isfile(script_path):
            raise ValueError("请引用一份可读取的 Markdown、TXT 或 Word 播音稿。")
        if ext == ".docx":
            script = _extract_docx_text(script_path)
        else:
            with open(script_path, encoding="utf-8-sig") as source:
                script = source.read(100001)
        if len(script) > 100000:
            raise ValueError("播音稿正文过长，无法可靠对齐。")
        script = _strip_markdown_for_speech(script)
        if not script:
            raise ValueError("播音稿没有可用于对齐的正文。")

        language = str(args.get("language") or "zh").strip().lower()
        duration, segments = transcribe_audio(audio_path, language, _run_execution_process)
        check_execution_cancelled()
        alignment = build_alignment(script, segments, check_execution_cancelled)
        sections = sections_from_alignment(alignment, check_execution_cancelled)
        sections = refine_sections(sections, audio_path)
        check_execution_cancelled()
        captions = captions_from_alignment(alignment, sections)
        if not captions:
            raise ValueError("播音稿没有切出可用字幕，请检查稿件格式（需要自然段与句号断句）。")
        caption_source = "script"
        caption_list = captions
        digest = audio_hash(audio_path)
        draft = {"audioFile": audio_rel, "audioSha256": digest, "durationMs": duration,
                 "scriptFile": script_rel, "language": language, "segments": segments,
                 "sections": sections, "captions": caption_list, "captionSource": caption_source}
        base = os.path.splitext(os.path.basename(audio_rel))[0][:64].rstrip(". ") or "配音"
        # 同名音频或不同文稿分别保留自己的时间轴。
        tag = uuid.uuid5(uuid.NAMESPACE_URL, json.dumps([digest, script, language])).hex[:10]
        timeline_rel, timeline_path = resolve_sandbox_path(sandbox_root, f"{SHOWCASE_DIR}/{base}_{tag}_时间轴.json")
        srt_rel, srt_path = resolve_sandbox_path(sandbox_root, f"{SHOWCASE_DIR}/{base}_{tag}_字幕.srt")
        os.makedirs(os.path.dirname(timeline_path), exist_ok=True)
        with open(timeline_path, "w", encoding="utf-8") as destination:
            json.dump(draft, destination, ensure_ascii=False, indent=2)
        with open(srt_path, "w", encoding="utf-8") as destination:
            destination.write(subtitles_srt(caption_list))
        review = [{"section": section["section"], "text": section["text"]}
                  for section in sections if section["needsReview"]]
        adjusted = [{"section": section["section"], "fromMs": section["originalStartMs"],
                     "toMs": section["startMs"]}
                    for section in sections if "originalStartMs" in section]
        return {"ok": True, "timelinePath": timeline_rel, "subtitlePath": srt_rel,
                "segmentsCount": len(segments), "sectionsCount": len(sections),
                "captionsCount": len(caption_list), "captionSource": caption_source,
                "needsReview": review, "adjusted": adjusted}
    except subprocess.TimeoutExpired:
        return {"ok": False, "error": "本地语音识别超时，请缩短音频后重试。"}
    except (OSError, ValueError, KeyError) as exc:
        return {"ok": False, "error": str(exc)}


def _read_narration_frames(sandbox_root, filename, audio_path, items, fps, allow_pending=False, allow_bare=False):
    """读配音时间轴并换算成帧。
    时间轴通常是「开场 + 每条新闻 + 结尾」；allow_bare=True 时也接受只有每条新闻的时间轴
    （配音里没有开场白和结束语），这时片头片尾由模板自己补。"""
    _, path = resolve_sandbox_path(sandbox_root, filename)
    if os.path.getsize(path) > 4 * 1024 * 1024:
        raise ValueError("语音时间轴文件过大。")
    with open(path, encoding="utf-8-sig") as source:
        timeline = json.load(source)
    if not isinstance(timeline, dict) or not audio_path or timeline.get("audioSha256") != audio_hash(audio_path):
        raise ValueError("语音时间轴与本次挂载的配音不是同一文件。")
    sections = timeline.get("sections")
    bare = bool(allow_bare and isinstance(items, list) and isinstance(sections, list) and len(sections) == len(items))
    if not isinstance(items, list) or not isinstance(sections, list) or (len(sections) != len(items) + 2 and not bare):
        count = len(sections) if isinstance(sections, list) else 0
        if allow_bare:
            raise ValueError(
                f"语音时间轴有 {count} 段，分镜有 {len(items) if isinstance(items, list) else 0} 条 stories；"
                "两者要一一对应，或者时间轴比 stories 多出开场和结尾两段。"
            )
        raise ValueError("语音时间轴需要包含开场、每条新闻和结尾，段数必须与分镜对应。")
    for i, section in enumerate(sections):
        if not isinstance(section, dict):
            raise ValueError("语音时间轴的段落结构不正确。")
        if section.get("needsReview") is not False and not allow_pending:
            if bare:
                name = f"第 {i + 1} 段"
            else:
                name = "开场" if i == 0 else "结尾" if i == len(sections) - 1 else f"第 {i} 条新闻"
            detail = str(section.get("text") or "")[:40]
            raise ValueError(f"{name}的切点需要核对（{detail}），请确认时间轴后再渲染。")
    starts = [section.get("startMs") for section in sections]
    duration = timeline.get("durationMs")
    if any(type(value) is not int or value < 0 for value in [*starts, duration]):
        raise ValueError("语音时间轴的起点和时长必须是非负整数毫秒。")
    if duration > 30 * 60 * 1000:
        raise ValueError("语音时间轴的时长不能超过 30 分钟。")
    sample_rate = timeline.get("sampleRate")
    total_samples = timeline.get("totalSamples")
    sample_starts = [section.get("startSample") for section in sections]
    if sample_rate is not None:
        if (type(sample_rate) is not int or not 8000 <= sample_rate <= 192000
                or type(total_samples) is not int or not 0 < total_samples <= sample_rate * 1800
                or any(type(start) is not int or not 0 <= start < total_samples for start in sample_starts)):
            raise ValueError("语音时间轴的采样位置无效。")
        frames = [(value * fps + sample_rate // 2) // sample_rate for value in sample_starts]
        total = (total_samples * fps + sample_rate - 1) // sample_rate
    else:
        frames = [(value * fps + 500) // 1000 for value in starts]
        total = (duration * fps + 999) // 1000
    if starts[-1] >= duration or any(b <= a for a, b in zip(frames, [*frames[1:], total])):
        raise ValueError("语音切点必须按顺序排列并留出至少一帧。")
    if bare:
        # 没有开场段和结尾段：每段都是一条新闻，配音结束处就是片尾开始
        frames = [*frames, total]
        frames.insert(0, 0)

    captions = []
    raw_captions = timeline.get("captions")
    if isinstance(raw_captions, list):
        for item in raw_captions[:1500]:
            if not isinstance(item, dict):
                continue
            start_ms, end_ms = item.get("startMs"), item.get("endMs")
            text = str(item.get("text") or "").strip()
            if type(start_ms) is not int or type(end_ms) is not int or end_ms <= start_ms or not text:
                continue
            begin = (start_ms * fps + 500) // 1000
            captions.append({
                "from": begin,
                "to": max((end_ms * fps + 500) // 1000, begin + 1),
                "text": text[:120],
            })
    return {"itemStarts": frames[1:-1], "outroStart": frames[-1], "totalFrames": total,
            "captions": captions}


def tool_synthesize_speech(args, sandbox_root):
    """本地 Piper 离线配音：把文本合成为 .wav 并落盘到「结果展示/」。"""
    try:
        text = str(args.get("text") or "").strip()
        if not text:
            raise ValueError("请提供要合成的配音文本 text。")
        if len(text) > 8000:
            raise ValueError("单次配音文本请控制在 8000 字以内，长稿请分段调用。")
        voice = str(args.get("voice") or piper_tts.DEFAULT_VOICE).strip()
        try:
            length_scale = float(args.get("length_scale") or 1.0)
            sentence_silence = float(args.get("sentence_silence") or 0.25)
        except (TypeError, ValueError):
            raise ValueError("length_scale 与 sentence_silence 必须是数字。")
        length_scale = max(0.6, min(1.6, length_scale))
        sentence_silence = max(0.0, min(1.0, sentence_silence))

        raw_name = str(args.get("filename") or "").strip()
        if not raw_name:
            raw_name = "配音_" + datetime.datetime.now().strftime("%Y%m%d_%H%M%S") + ".wav"
        if not raw_name.lower().endswith(".wav"):
            raw_name += ".wav"
        rel, abs_path = resolve_sandbox_path(sandbox_root, f"{SHOWCASE_DIR}/{raw_name}")
        duration = piper_tts.synthesize(
            text, abs_path, voice=voice,
            length_scale=length_scale, sentence_silence=sentence_silence,
        )
        return {
            "ok": True,
            "files": [rel],
            "durationSec": duration,
            "voice": voice,
            "message": f"已用本地 Piper 合成配音 {rel}（{duration} 秒，音色 {voice}）",
        }
    except subprocess.TimeoutExpired:
        return {"ok": False, "error": "本地配音超时，请缩短文本后重试。"}
    except (OSError, ValueError) as exc:
        return {"ok": False, "error": str(exc)}


@contextmanager
def _narration_tools(credentials, progress, previous, voices=None, task_text=""):
    prior = getattr(_execution, "narration", None)
    prior_voices = getattr(_execution, "narration_voices", None)
    _execution.narration = (credentials, progress, previous)
    _execution.narration_voices = (dict(voices or {}), str(task_text or ""))
    try:
        yield
    finally:
        _execution.narration = prior
        _execution.narration_voices = prior_voices


def choose_narration_voice(engine, requested, bound, task_text, default):
    """分段配音用哪个音色：工作台「查看音色」里选定的音色优先；
    AI 另传的音色只有在任务正文里写明时才采用（说明是人指定的）；都没有就用默认音色。"""
    requested = str(requested or "").strip()
    bound = str(bound or "").strip()
    if requested and requested != bound and requested.lower() in str(task_text or "").lower():
        return requested
    return bound or requested or default


def _previous_narration_clips(task, member, outputs_dir, current_folder):
    if not outputs_dir or not task.get("id"):
        return None
    for log in task.get("executionLogs") or []:
        folder = log.get("folderName") if isinstance(log, dict) else ""
        if not folder or folder == current_folder or log.get("status") not in ("completed", "failed"):
            continue
        if task.get("isGroup") and log.get("groupStepId") != task.get("groupStepId"):
            continue
        try:
            if folder != os.path.basename(folder) or "\\" in folder or folder in (".", ".."):
                continue
            _, previous = resolve_sandbox_path(outputs_dir, folder)
            _, meta_path = resolve_sandbox_path(previous, f"{PROCESS_DIR}/meta.json")
            with open(meta_path, encoding="utf-8") as source:
                meta = json.load(source)
            if (meta.get("taskId"), meta.get("memberId"), meta.get("groupStepId", "")) != (
                task["id"], member.get("id", ""), task.get("groupStepId", ""),
            ):
                continue
            _, clips = resolve_sandbox_path(previous, narration_workflow.CLIPS_DIR)
            if os.path.isdir(clips):
                return Path(clips)
        except (OSError, ValueError, AttributeError):
            continue
    return None


def tool_synthesize_narration_segments(args, sandbox_root):
    try:
        _rel, storyboard = resolve_sandbox_path(sandbox_root, args.get("storyboard_file"))
        _, clips = resolve_sandbox_path(sandbox_root, narration_workflow.CLIPS_DIR)
        credentials, progress, previous = getattr(_execution, "narration", None) or (None, lambda _: None, None)
        engine = args.get("engine") or "piper"
        if engine not in ("piper", "qwen", "gemini"):
            raise ValueError("engine 必须是 piper、qwen 或 gemini。")
        default_model, default_voice = {
            "piper": ("local_piper", piper_tts.DEFAULT_VOICE),
            "qwen": (dashscope_tts.DEFAULT_MODEL, dashscope_tts.DEFAULT_VOICE),
            "gemini": ("gemini-2.5-flash-preview-tts", "Kore"),
        }[engine]
        model = str(args.get("model") or default_model).strip()
        bound_voices, task_text = getattr(_execution, "narration_voices", None) or ({}, "")
        bound = str(bound_voices.get(engine) or "").strip()
        if engine == "piper" and bound and bound not in piper_tts.available_voices():
            bound = ""  # 选定的本地音色已被删除：回到默认
        voice = choose_narration_voice(engine, args.get("voice"), bound, task_text, default_voice)
        if engine == "piper" and (model != default_model or voice not in piper_tts.available_voices()):
            raise ValueError("请选择本地已安装的 Piper 音色。")
        voice_pattern = r"[A-Za-z0-9_.:-]+(?: [A-Za-z0-9_.:-]+)*" if engine == "qwen" else r"[A-Za-z0-9_.:-]+"
        if engine != "piper" and (len(voice) > 100 or not re.fullmatch(voice_pattern, voice)):
            raise ValueError("云端音色名称无效。")
        if engine == "qwen" and not re.fullmatch(r"qwen[\w.-]*tts[\w.-]*", model, re.I):
            raise ValueError("Qwen 分段配音需要 Qwen TTS 模型。")
        if engine == "gemini" and not re.fullmatch(r"gemini[\w.-]*tts[\w.-]*", model, re.I):
            raise ValueError("Gemini 分段配音需要 Gemini TTS 模型。")
        settings = {"engine": engine, "model": model, "voice": voice}
        connection = None

        def synthesize(text, target):
            nonlocal connection
            if engine == "piper":
                piper_tts.synthesize(text, str(target), voice=voice)
                return
            if not credentials:
                raise ValueError("请从工作台本地服务执行此云端配音工具。")
            if connection is None:
                connection = credentials("aliyun" if engine == "qwen" else "gemini")
            key, url = connection
            try:
                if engine == "qwen":
                    dashscope_tts.synthesize(text, str(target), key, url, model=model, voice=voice)
                else:
                    _, _, _, error = _run_gemini_tts_generation(
                        key, url, model, "", str(target.parent), {"title": "clip"}, {},
                        tts_script=text, voice_name=voice,
                    )
                    waves = list((target.parent / SHOWCASE_DIR).glob("*.wav"))
                    if error or len(waves) != 1:
                        raise ValueError(error or "Gemini 未返回一份可用的 WAV。")
                    waves[0].replace(target)
            except (OSError, ValueError, RuntimeError) as exc:
                raise ValueError(str(exc).replace(key, "[API Key]")) from None

        return narration_workflow.synthesize_segments(
            storyboard, clips, settings, synthesize, check_execution_cancelled, progress,
            previous_clip_dir=previous, force_ids=args.get("force_scene_ids") or (),
        )
    except (OSError, ValueError, subprocess.TimeoutExpired, EOFError, wave.Error) as exc:
        return {"ok": False, "error": str(exc)}


def tool_build_narration_timeline(args, sandbox_root):
    try:
        rel, manifest = resolve_sandbox_path(sandbox_root, args.get("manifest_file"))
        if not re.fullmatch(re.escape(narration_workflow.CLIPS_DIR) + r"/配音片段-[a-f0-9]{16}\.json", rel):
            raise ValueError("manifest_file 必须是本步「分段配音」工具返回的 manifestPath。")
        _, progress, _ = getattr(_execution, "narration", None) or (None, lambda _: None, None)
        language = str(args.get("language") or "zh").strip().lower()

        def align_clip(path, text, duration):
            _, segments = transcribe_audio(str(path), language, _run_execution_process)
            ctx = build_alignment(" ".join(text.split()), segments, check_execution_cancelled)
            ctx["duration_ms"] = duration
            if ctx["match_ratio"] < 0.45:
                raise ValueError("语音与字幕文字匹配度较低，请核对朗读稿、字幕和音频。")
            return captions_from_alignment(ctx, [{"startMs": 0}])

        return narration_workflow.build_timeline(
            manifest, lambda path: resolve_sandbox_path(sandbox_root, path)[1],
            fps=args.get("fps", 30), pause_ms=_narration_pause_ms(args.get("pause_ms")),
            caption_mode=args.get("caption_mode", "whisper"), language=language, align_clip=align_clip,
            check_cancelled=check_execution_cancelled, progress=progress,
        )
    except (OSError, ValueError, subprocess.TimeoutExpired, EOFError, wave.Error) as exc:
        return {"ok": False, "error": str(exc)}


NARRATION_PAUSE_KEY = "narrationPauseSec"
NARRATION_PAUSE_DEFAULT_MS = 250


def _narration_pause_ms(requested):
    """拼接分段配音的停顿：AI 传了就用传的，否则用负责人设的，都没有用 250 毫秒。"""
    if requested is not None:
        return requested
    bound = getattr(_execution, "briefing_motion", None) or {}
    pause = bound.get(NARRATION_PAUSE_KEY)
    if isinstance(pause, (int, float)) and not isinstance(pause, bool) and 0 <= pause <= 2:
        return int(round(pause * 1000))
    return NARRATION_PAUSE_DEFAULT_MS


def _pending_narration_sections(sandbox_root, timeline_rel):
    """列出语音时间轴里仍待人工确认的段落，供工具层生成审批单。"""
    try:
        _, path = resolve_sandbox_path(sandbox_root, timeline_rel)
        if os.path.getsize(path) > 4 * 1024 * 1024:
            return []
        with open(path, encoding="utf-8-sig") as source:
            timeline = json.load(source)
    except (OSError, ValueError):
        return []
    sections = timeline.get("sections") if isinstance(timeline, dict) else None
    if not isinstance(sections, list):
        return []
    pending = []
    for index, section in enumerate(sections):
        if not isinstance(section, dict) or section.get("needsReview") is False:
            continue
        pending.append({
            "section": section.get("section") or index + 1,
            "text": str(section.get("text") or "")[:32],
            "score": float(section.get("matchScore") or 0.0),
            "suggestedMs": section.get("suggestedStartMs"),
        })
    return pending
