"""Local Whisper transcription and narration alignment for workbench tools."""

import array
import ctypes
import difflib
import hashlib
import math
import os
import re
import shutil
import unicodedata
import wave
from pathlib import Path


MODEL_DIR = Path(__file__).resolve().parent / "runtime" / "whisper"
MODEL_NAME = "ggml-small-q5_1.bin"
AUDIO_FORMATS = {".wav": "wav", ".mp3": "mp3", ".m4a": "mov", ".flac": "flac", ".ogg": "ogg", ".opus": "ogg"}
MIN_START_MATCH = 0.78
FRAME_MS = 20          # 能量分析帧长（毫秒）
SNAP_LEAD_MS = 40      # 对齐到真实开口时预留的提前量（毫秒）
MAX_SNAP_MS = 1500     # 切点与真实开口的最大可校正距离（毫秒）
MIN_PAUSE_MS = 120     # 切点前方至少这么长的停顿，才算句间静音
MIN_AUTO_PASS_SCORE = 0.5  # 位置合法时，仍允许直接放行的文本匹配下限
SRT_CUE = re.compile(
    r"^\d+\s*\n(\d+:\d\d:\d\d,\d\d\d) --> (\d+:\d\d:\d\d,\d\d\d)\s*\n(.+)$",
    re.S,
)


def audio_hash(path):
    digest = hashlib.sha256()
    with open(path, "rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _milliseconds(timecode):
    hours, minutes, seconds, millis = map(int, re.split("[:,]", timecode))
    return ((hours * 60 + minutes) * 60 + seconds) * 1000 + millis


def transcribe_audio(audio_path, language, run_process):
    ffmpeg, ffprobe = shutil.which("ffmpeg"), shutil.which("ffprobe")
    if not ffmpeg or not ffprobe:
        raise ValueError("本地 Whisper 需要 PATH 中的 FFmpeg 和 FFprobe。")
    if not (MODEL_DIR / MODEL_NAME).is_file():
        raise ValueError(f"本地 Whisper 缺少模型，请检查 runtime/whisper/{MODEL_NAME}。")
    if not re.fullmatch(r"auto|[a-z]{2,3}", language):
        raise ValueError("语音识别语言请用 zh、en 或 auto 等语言代码。")

    path = Path(audio_path).resolve()
    media_format = AUDIO_FORMATS.get(path.suffix.lower())
    if not media_format:
        raise ValueError("本地 Whisper 不支持此音频格式。")
    path = str(path)
    options = {"capture_output": True, "encoding": "utf-8", "errors": "replace"}
    info = run_process([
        ffprobe, "-v", "error", "-protocol_whitelist", "file,pipe", "-f", media_format, "-select_streams", "a:0",
        "-show_entries", "stream=codec_type:format=duration", "-of", "default=nw=1", path,
    ], timeout=20, **options)
    duration = re.search(r"^duration=([0-9]+(?:\.[0-9]+)?)$", info.stdout, re.M)
    if info.returncode or "codec_type=audio" not in info.stdout or not duration:
        raise ValueError("无法读取音频轨及其时长，请检查引用文件。")
    duration_ms = round(float(duration[1]) * 1000)
    if not 0 < duration_ms <= 30 * 60 * 1000:
        raise ValueError("本地 Whisper 单次支持 30 分钟以内的音频。")

    for use_gpu in ("true", "false"):
        whisper = (f"whisper=model={MODEL_NAME}:language={language}:queue=25:max_len=16:"
                   f"use_gpu={use_gpu}:destination='pipe\\:1':format=srt")
        result = run_process([
            ffmpeg, "-hide_banner", "-loglevel", "error", "-nostdin", "-protocol_whitelist", "file,pipe",
            "-f", media_format, "-i", path, "-map", "0:a:0", "-af", whisper, "-f", "null", "-",
        ], cwd=MODEL_DIR, timeout=900, **options)
        if result.returncode == 0:
            break
        if "No such filter" in result.stderr:
            raise ValueError("当前 FFmpeg 未包含 Whisper 滤镜。")
    if result.returncode:
        raise ValueError("本地 Whisper 执行失败：" + result.stderr.strip()[-650:])

    segments = []
    for cue in re.split(r"\n[ \t]*\n", result.stdout.strip()):
        match = SRT_CUE.fullmatch(cue)
        if match:
            start, end = _milliseconds(match[1]), min(duration_ms, _milliseconds(match[2]))
            if start < end:
                segments.append({"startMs": start, "endMs": end, "text": match[3].strip()})
    if not segments:
        raise ValueError("本地 Whisper 未识别到可用语音。")
    return duration_ms, segments


def subtitles_srt(segments):
    def timestamp(ms):
        minutes, remainder = divmod(ms, 60000)
        hours, minutes = divmod(minutes, 60)
        seconds, milliseconds = divmod(remainder, 1000)
        return f"{hours:02d}:{minutes:02d}:{seconds:02d},{milliseconds:03d}"

    return "\n\n".join(
        f"{i}\n{timestamp(segment['startMs'])} --> {timestamp(segment['endMs'])}\n{segment['text']}"
        for i, segment in enumerate(segments, 1)
    ) + "\n"


def _normalize(text):
    if os.name == "nt" and text:
        change = ctypes.windll.kernel32.LCMapStringW
        change.argtypes = (ctypes.c_uint32, ctypes.c_uint32, ctypes.c_wchar_p,
                           ctypes.c_int, ctypes.c_wchar_p, ctypes.c_int)
        size = change(0x0804, 0x02000000, text, -1, None, 0)
        if size > 0:
            buffer = ctypes.create_unicode_buffer(size)
            if change(0x0804, 0x02000000, text, -1, buffer, size):
                text = buffer.value
    return "".join(c for c in unicodedata.normalize("NFKC", text).casefold() if c.isalnum())


def build_alignment(script, segments, check_cancelled):
    """把播音稿按段落对齐到转写文本，返回切分与字幕共用的对齐上下文。"""
    paragraphs = [part.strip() for part in re.split(r"\n[ \t]*\n", script) if part.strip()]
    if len(paragraphs) == 1:
        paragraphs = [part.strip() for part in script.splitlines() if part.strip()]
    references = [(paragraph, _normalize(paragraph)) for paragraph in paragraphs]
    references = [(paragraph, chars) for paragraph, chars in references if chars]
    expected = "".join(chars for _, chars in references)
    if not expected or len(expected) > 18000:
        raise ValueError("播音稿无有效正文，或正文超过 18,000 字，无法可靠对齐。")

    parts, times = [], []
    for segment in segments:
        chars = _normalize(segment["text"])
        parts.append(chars)
        start, end = segment["startMs"], segment["endMs"]
        times.extend(start + round((end - start) * i / len(chars)) for i in range(len(chars)))
    actual = "".join(parts)
    check_cancelled()
    matcher = difflib.SequenceMatcher(a=expected, b=actual, autojunk=False)
    return {
        "references": references,
        "expected": expected,
        "actual": actual,
        "times": times,
        "matches": matcher.get_matching_blocks(),
        "match_ratio": matcher.ratio(),
        "duration_ms": segments[-1]["endMs"] if segments else 0,
    }


def sections_from_alignment(ctx, check_cancelled):
    """按段落开头在转写文本中的位置，给出每段的起点与置信度。"""
    references = ctx["references"]
    actual, times, matches = ctx["actual"], ctx["times"], ctx["matches"]
    match_ratio = ctx["match_ratio"]

    sections = []
    offset, last_time = 0, -1
    for index, (paragraph, chars) in enumerate(references, 1):
        check_cancelled()
        anchor = chars[:24]
        known = next((block for block in matches
                      if min(block.a + block.size, offset + min(45, len(chars))) - max(block.a, offset)
                      >= min(7, len(anchor))), None)
        start, score = None, 0.0
        if known:
            inferred = known.b + offset - known.a
            best = (-1.0, 0.0, 0)
            for position in range(max(0, inferred - 10), min(len(actual), inferred + 12)):
                for length in range(max(1, len(anchor) - 4), len(anchor) + 5):
                    sample = actual[position:position + length]
                    ratio = difflib.SequenceMatcher(a=anchor, b=sample, autojunk=False).ratio()
                    best = max(best, (ratio - abs(position - inferred) * .003, ratio, position))
            if best[0] >= 0:
                _, score, position = best
                start = times[position]
        needs_review = match_ratio < .60 or score < MIN_START_MATCH or start is None or start <= last_time
        sections.append({"section": index, "text": paragraph[:48], "startMs": start,
                         "matchScore": round(score, 3), "needsReview": needs_review})
        if not needs_review:
            last_time = start
        offset += len(chars)
    return sections


def align_script(script, segments, check_cancelled):
    """Match paragraph openings against the full transcript, in spoken order."""
    return sections_from_alignment(build_alignment(script, segments, check_cancelled), check_cancelled)


def _load_wav_samples(audio_path):
    """读取 16-bit WAV 采样；其他格式或位深返回 (None, 0)，由调用方退回纯文本判定。"""
    try:
        with wave.open(str(audio_path), "rb") as handle:
            if handle.getsampwidth() != 2:
                return None, 0
            channels, rate = handle.getnchannels(), handle.getframerate()
            raw = handle.readframes(handle.getnframes())
    except (wave.Error, OSError, ValueError, EOFError):
        return None, 0
    samples = array.array("h")
    samples.frombytes(raw)
    if channels > 1:            # 只取第一声道做能量分析，避免大文件逐样本重采样
        samples = samples[0::channels]
    return samples, rate


def _frame_levels(samples, rate, start_ms, end_ms):
    hop = max(1, int(rate * FRAME_MS / 1000))
    begin = max(0, int(start_ms * rate / 1000))
    end = min(len(samples), int(end_ms * rate / 1000))
    levels = []
    for index in range(begin, end - hop + 1, hop):
        block = samples[index:index + hop]
        energy = math.sqrt(sum(float(value) * value for value in block) / len(block))
        levels.append((index * 1000 / rate, 20 * math.log10(energy / 32768) if energy > 0 else -99.0))
    return levels


def analyze_cut(samples, rate, start_ms, window_ms=1200, lookahead_ms=MAX_SNAP_MS):
    """判断切点是否落在句间静音里，并找出下一句真正的开口时刻。

    以窗口内 90 分位响度作为语音基准，低 15dB 以下计为静音；只有切点前方确实
    存在停顿、后方又能定位到新的开口，才算「位置可以被音频证据确认」。
    """
    levels = _frame_levels(samples, rate, max(0, start_ms - window_ms), start_ms + lookahead_ms)
    if len(levels) < 5:
        return None
    ordered = sorted(level for _, level in levels)
    speech, floor = ordered[int(len(ordered) * 0.9)], ordered[int(len(ordered) * 0.1)]
    if speech - floor < 10:
        return {"inSilence": False, "settled": False, "onsetMs": None, "gapMs": 0}
    threshold = max(speech - 15, floor + 6)
    at_start = next((level for time_ms, level in levels if time_ms >= start_ms), None)
    if at_start is None:
        return None
    previous_end = next((time_ms for time_ms, level in reversed(levels)
                         if time_ms < start_ms and level > threshold), None)
    onset = next((time_ms for time_ms, level in levels
                  if time_ms >= start_ms and level > threshold), None)
    in_silence = at_start <= threshold
    pause = None if previous_end is None else start_ms - previous_end
    return {
        "inSilence": in_silence,
        "settled": in_silence and (pause is None or pause >= MIN_PAUSE_MS),
        "onsetMs": None if onset is None else int(round(onset)),
        "gapMs": 0 if onset is None else int(round(onset - start_ms)),
    }


def refine_sections(sections, audio_path):
    """按音频开口校正每段起点，并据此判断是否真的需要人工核对。

    - 文本匹配达标时维持原判定，只把起点对齐到真实开口，消除画面前置的静音；
    - 文本匹配偏低、但切点确实落在句间静音并能定位到下一句开口时，视为位置合法
      直接放行；否则保留 needsReview，交给负责人确认。
    """
    samples, rate = _load_wav_samples(audio_path)
    if not samples:
        return sections

    planned = {}
    for index, section in enumerate(sections):
        start = section.get("startMs")
        if not isinstance(start, int):
            continue
        info = analyze_cut(samples, rate, start)
        if not info:
            continue
        score = float(section.get("matchScore") or 0.0)
        low_text = score < MIN_START_MATCH
        onset, gap = info["onsetMs"], info["gapMs"]
        section["cutInSilence"] = info["inSilence"]
        workable = info["settled"] and onset is not None and 0 <= gap <= MAX_SNAP_MS
        section["needsReview"] = low_text and not (workable and score >= MIN_AUTO_PASS_SCORE)
        if workable:
            planned[index] = onset - SNAP_LEAD_MS
        elif low_text and onset is not None and gap > 0:
            section["suggestedStartMs"] = onset

    starts = [section.get("startMs") for section in sections]
    last = -1
    for index, section in enumerate(sections):
        current = starts[index]
        if not isinstance(current, int):
            continue
        target = planned.get(index)
        if target is not None:
            later = [value for value in starts[index + 1:] if isinstance(value, int)]
            upper = min(later) - FRAME_MS if later else target
            if target > current and upper > current and last < upper:
                value = max(min(target, upper), last + FRAME_MS, 0)
                if value > current:
                    section["originalStartMs"] = current
                    section["startMs"] = value
                    starts[index] = value
        last = starts[index]
    return sections


# -------------------- 字幕：文字取播音稿，时间取转写 --------------------

CAPTION_MAX_CHARS = 40      # 单条字幕最多容纳的规范化字符数
CAPTION_MIN_MS = 700        # 单条字幕最短停留时间
CAPTION_GAP_MS = 40         # 相邻两条字幕之间的间隔
SENTENCE_SPLIT = re.compile(r"[^。！？；!?；\n]+[。！？；!?]?")


def _map_char_time(ctx, position):
    """把播音稿第 position 个规范化字符映射回它在音频里的时间。"""
    times, matches = ctx["times"], ctx["matches"]
    if not times:
        return None
    if position < 0:
        position = 0
    real_matches = [(start, target, size) for start, target, size in matches if size > 0]
    if not real_matches:
        return times[0]
    prev_match = None
    next_match = None
    for start, target, size in real_matches:
        if start <= position < start + size:
            index = target + (position - start)
            return times[index] if 0 <= index < len(times) else None
        if start + size <= position:
            prev_match = (start, target, size)
        elif next_match is None:
            next_match = (start, target, size)
            break
    # 落在未匹配的间隙（如数字格式差异或同音字错写）：在前后最近的匹配锚点之间线性插值，避免回跳到开头。
    if prev_match is not None and next_match is not None:
        prev_pos = prev_match[0] + prev_match[2] - 1
        prev_time = times[min(len(times) - 1, prev_match[1] + prev_match[2] - 1)]
        next_pos = next_match[0]
        next_time = max(prev_time, times[min(len(times) - 1, next_match[1])])
        ratio = (position - prev_pos) / max(1, next_pos - prev_pos)
        return prev_time + round((next_time - prev_time) * ratio)
    if prev_match is not None:
        prev_pos = prev_match[0] + prev_match[2] - 1
        prev_time = times[min(len(times) - 1, prev_match[1] + prev_match[2] - 1)]
        end_pos = len(ctx.get("expected") or "")
        end_time = max(prev_time, int(ctx.get("duration_ms") or times[-1]))
        if end_pos > prev_pos:
            ratio = min(1.0, (position - prev_pos) / (end_pos - prev_pos))
            return prev_time + round((end_time - prev_time) * ratio)
        return prev_time
    next_pos = next_match[0]
    next_time = times[min(len(times) - 1, next_match[1])]
    if next_pos > 0:
        start_time = min(times[0], next_time)
        return start_time + round((next_time - start_time) * (position / next_pos))
    return times[0]


def _split_caption_text(sentence, limit=CAPTION_MAX_CHARS):
    """长句先按逗号级标点切，仍超长再按字数硬切，保证单条字幕不铺满整屏。"""
    if len(_normalize(sentence)) <= limit:
        return [sentence]
    chunks, current = [], ""
    for piece in re.split(r"(?<=[，、,：:])", sentence):
        if not piece:
            continue
        if current and len(_normalize(current + piece)) > limit:
            chunks.append(current)
            current = piece
        else:
            current += piece
    if current:
        chunks.append(current)

    result = []
    for chunk in chunks:
        if len(_normalize(chunk)) <= limit:
            result.append(chunk)
            continue
        pieces, current, count = [], "", 0
        for char in chunk:
            current += char
            if char.isalnum():
                count += 1
            if count >= limit:
                pieces.append(current)
                current, count = "", 0
        if current.strip():
            pieces.append(current)
        result.extend(pieces)
    return result or [sentence]


def captions_from_alignment(ctx, sections):
    """用原稿文本 + 转写时间生成字幕条目，文本不会再出现听写错字。"""
    captions = []
    boundary = ctx.get("duration_ms") or 0
    section_starts = [section.get("startMs") for section in sections]
    for index, (paragraph, _chars) in enumerate(ctx["references"]):
        section_start = section_starts[index] if index < len(section_starts) else None
        next_start = section_starts[index + 1] if index + 1 < len(section_starts) else None
        section_start = 0 if section_start is None else int(section_start)
        section_end = int(next_start) if next_start else (boundary or section_start + 8000)
        if section_end <= section_start:
            section_end = section_start + (boundary or 8000)

        offset = sum(len(chars) for _, chars in ctx["references"][:index])
        entries, cursor = [], 0
        for match in SENTENCE_SPLIT.finditer(paragraph):
            sentence = match.group(0).strip()
            for chunk in _split_caption_text(sentence):
                length = len(_normalize(chunk))
                if length <= 0:
                    continue
                entries.append((chunk, offset + cursor, length))
                cursor += length
        if not entries:
            continue

        times = [_map_char_time(ctx, position) for _text, position, _length in entries]
        last_end = section_start
        for i, (text, _position, _length) in enumerate(entries):
            start = times[i]
            start = last_end if start is None else max(last_end, int(start))
            stop = times[i + 1] if i + 1 < len(times) else None
            stop = section_end if stop is None else min(section_end, int(stop))
            if stop <= start + 200:
                stop = min(section_end, start + CAPTION_MIN_MS)
            if stop <= start:
                continue
            text = text.strip()
            if text.endswith(("，", "、", "：", ",")):
                text = text[:-1]  # 换行处的逗号不留在字幕末尾
            if not text:
                continue
            captions.append({"startMs": start, "endMs": stop, "text": text})
            last_end = stop

    for i in range(1, len(captions)):  # 收紧相邻字幕，避免重叠
        previous_end = captions[i - 1]["endMs"]
        if captions[i]["startMs"] < previous_end + CAPTION_GAP_MS:
            captions[i]["startMs"] = previous_end + CAPTION_GAP_MS
        if captions[i]["endMs"] <= captions[i]["startMs"]:
            captions[i]["endMs"] = captions[i]["startMs"] + 400
    return captions
