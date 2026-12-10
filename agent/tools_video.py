#!/usr/bin/env python3
"""视频模板工具：Remotion 渲染、新闻简报参数校验、动画设置与预览图。

从 agent_runtime.py 拆出，逻辑未改。
"""

import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
import threading
import uuid
from contextlib import contextmanager
from task_inputs import read_mounted_inputs

from agent.execution import PORTABLE_NODE_DIR, REMOTION_STUDIO_DIR, _execution, _execution_lock, _run_execution_process
from agent.sandbox import PROCESS_DIR, SHOWCASE_DIR, resolve_sandbox_path
from agent.tools_narration import NARRATION_PAUSE_KEY, _measure_wav_duration, _read_narration_frames


REMOTION_RENDER_TIMEOUT = 480


def remotion_render_timeout(audio_sec):
    """正式渲染的超时：至少 480 秒，按配音时长放宽。本机渲染约是时长的 0.8 倍，
    10 分钟以上的长片固定 480 秒会超时；按 2.5 倍时长 + 4 分钟留余量，慢机器和带插图的帧也够用。"""
    try:
        sec = float(audio_sec or 0)
    except (TypeError, ValueError):
        sec = 0.0
    return int(max(REMOTION_RENDER_TIMEOUT, sec * 2.5 + 240))


FFMPEG_SPEED_TIMEOUT = 300
REMOTION_RENDER_LOCK = threading.Lock()

PLAYBACK_SPEED_KEY = "playbackSpeed"
DEFAULT_PLAYBACK_SPEED = 1.25
MIN_PLAYBACK_SPEED = 0.5
MAX_PLAYBACK_SPEED = 2.5

_GPU_ENCODER_CACHE = {}
_GPU_ENCODER_LOCK = threading.Lock()
_HW_ENCODER_CANDIDATES = (
    ("h264_videotoolbox",)
    if os.name == "posix" and hasattr(os, "uname") and os.uname().sysname == "Darwin"
    else ("h264_nvenc", "h264_qsv", "h264_amf")
)
_HW_FFMPEG_VIDEO_ARGS = {
    "h264_nvenc": ["-c:v", "h264_nvenc", "-preset", "p4", "-rc", "vbr", "-cq", "18", "-b:v", "0", "-pix_fmt", "yuv420p"],
    "h264_qsv": ["-c:v", "h264_qsv", "-global_quality", "18", "-pix_fmt", "yuv420p"],
    "h264_amf": ["-c:v", "h264_amf", "-quality", "balanced", "-rc", "cqp", "-qp_i", "18", "-qp_p", "18", "-pix_fmt", "yuv420p"],
    "h264_videotoolbox": ["-c:v", "h264_videotoolbox", "-q:v", "65", "-pix_fmt", "yuv420p"],
}
_CPU_FFMPEG_VIDEO_ARGS = ["-c:v", "libx264", "-preset", "medium", "-crf", "14", "-pix_fmt", "yuv420p"]


def _gpu_acceleration_disabled():
    return str(os.environ.get("WORKBENCH_VIDEO_GPU") or "auto").strip().lower() in ("0", "false", "off", "no", "cpu")


def _detect_gpu_encoder(ffmpeg_exe=None):
    """探测本机可用的 H.264 硬件编码器（优先 NVIDIA NVENC，其次 Intel QSV / AMD AMF），结果按路径缓存。"""
    if _gpu_acceleration_disabled():
        return ""
    if not ffmpeg_exe:
        ffmpeg_exe, _ = _resolve_ffmpeg_executables()
    if not ffmpeg_exe:
        return ""
    cache_key = os.path.abspath(ffmpeg_exe)
    with _GPU_ENCODER_LOCK:
        if cache_key in _GPU_ENCODER_CACHE:
            return _GPU_ENCODER_CACHE[cache_key]

    found = ""
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    for enc in _HW_ENCODER_CANDIDATES:
        try:
            proc = subprocess.run(
                [
                    ffmpeg_exe, "-v", "error",
                    "-f", "lavfi", "-i", "color=c=black:s=256x256:d=0.1",
                    "-frames:v", "1", "-c:v", enc, "-pix_fmt", "yuv420p",
                    "-f", "null", "-",
                ],
                capture_output=True,
                timeout=15,
                creationflags=creationflags,
            )
            if proc.returncode == 0:
                found = enc
                break
        except Exception:
            continue

    with _GPU_ENCODER_LOCK:
        _GPU_ENCODER_CACHE[cache_key] = found
    return found


def _resolve_remotion_concurrency():
    """确定 Remotion 并发渲染槽数：环境变量优先，默认取 CPU 核心数的 75%（夹在 2～12，12 核机为 9），
    相比 Remotion 默认 50% 可明显缩短长视频渲染耗时，同时留出余量给系统与硬件编码器。"""
    raw = str(os.environ.get("WORKBENCH_REMOTION_CONCURRENCY") or "").strip()
    if raw:
        try:
            val = int(raw)
            if val >= 1:
                return min(32, val)
        except ValueError:
            pass
    cpus = os.cpu_count() or 4
    return max(2, min(12, (cpus * 3) // 4))


def _build_remotion_render_cmd(
    node_exe,
    remotion_cli_js,
    composition_id,
    out_mp4,
    props_path,
    *,
    crf=16,
    hw_bitrate="12M",
    use_gpu=True,
    hw_encoder="",
    concurrency=None,
):
    """构造 Remotion render 命令：检测到 GPU 时启用 ANGLE 合成与硬件编码（NVENC/VideoToolbox 须用 bitrate 代替 crf）。"""
    cmd = [
        node_exe,
        remotion_cli_js,
        "render",
        "src/index.ts",
        composition_id,
        out_mp4,
        "--props",
        props_path,
        "--codec=h264",
    ]
    eff_concurrency = _resolve_remotion_concurrency() if concurrency is None else int(concurrency)
    if eff_concurrency >= 1:
        cmd.append(f"--concurrency={eff_concurrency}")
    accel_mode = "cpu"
    if use_gpu and hw_encoder:
        # Windows / 桌面 GPU 使用 ANGLE 硬件合成，避免 Chromium 走纯 CPU SwiftShader 软渲染
        if os.name == "nt":
            cmd.append("--gl=angle")
        # Remotion 4.x 在 Windows/Linux 仅将 h264 硬件编码映射到 h264_nvenc（macOS 为 h264_videotoolbox），
        # 且指定 --crf 会强制关闭硬件编码，因此改用高码率 --video-bitrate 激活 GPU 编码
        if hw_encoder in ("h264_nvenc", "h264_videotoolbox"):
            cmd.extend(["--hardware-acceleration=if-possible", f"--video-bitrate={hw_bitrate}"])
            accel_mode = hw_encoder
        else:
            cmd.append(f"--crf={crf}")
            accel_mode = f"gl-angle+{hw_encoder}"
    else:
        cmd.append(f"--crf={crf}")
    cmd.append("--log=error")
    return cmd, accel_mode


def clean_playback_speed(value, default=None):
    """把成片倍速清洗到 0.5～2.5（保留两位小数）；非数字或布尔返回 default。"""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return default
    if value != value or value in (float("inf"), float("-inf")):
        return default
    clamped = min(MAX_PLAYBACK_SPEED, max(MIN_PLAYBACK_SPEED, float(value)))
    return round(clamped, 2)


def resolve_render_speed(args, bound_motion=None):
    """确定本次 Remotion 渲染的成片倍速：工具显式传 speed > 账号设置 playbackSpeed > 默认 1.25x。"""
    if isinstance(args, dict) and args.get("speed") is not None:
        explicit = clean_playback_speed(args.get("speed"))
        if explicit is not None:
            return explicit
    if isinstance(bound_motion, dict) and PLAYBACK_SPEED_KEY in bound_motion:
        saved = clean_playback_speed(bound_motion.get(PLAYBACK_SPEED_KEY))
        if saved is not None:
            return saved
    return DEFAULT_PLAYBACK_SPEED


def _resolve_ffmpeg_executables():
    """查找 ffmpeg 与 ffprobe：优先用系统 PATH（完整版），其次回退到 Remotion 自带的 compositor 副本。"""
    ffmpeg_exe = shutil.which("ffmpeg") or ""
    ffprobe_exe = shutil.which("ffprobe") or ""
    if ffmpeg_exe and ffprobe_exe:
        return ffmpeg_exe, ffprobe_exe
    base = os.path.join(REMOTION_STUDIO_DIR, "node_modules", "@remotion")
    try:
        names = sorted(os.listdir(base))
    except OSError:
        names = []
    for name in names:
        if not name.startswith("compositor-"):
            continue
        folder = os.path.join(base, name)
        if not ffmpeg_exe:
            for exe in ("ffmpeg.exe", "ffmpeg"):
                cand = os.path.join(folder, exe)
                if os.path.isfile(cand):
                    ffmpeg_exe = cand
                    break
        if not ffprobe_exe:
            for exe in ("ffprobe.exe", "ffprobe"):
                cand = os.path.join(folder, exe)
                if os.path.isfile(cand):
                    ffprobe_exe = cand
                    break
    return ffmpeg_exe, ffprobe_exe


def _build_atempo_filter(speed):
    """构建 ffmpeg atempo 滤镜链（单段范围 0.5～2.0，超界自动级联，保持原调不变音）。"""
    rem = float(speed)
    parts = []
    while rem > 2.0 + 1e-6:
        parts.append("atempo=2.0")
        rem /= 2.0
    while rem < 0.5 - 1e-6:
        parts.append("atempo=0.5")
        rem /= 0.5
    parts.append(f"atempo={rem:.6g}")
    return ",".join(parts)


def _mp4_has_audio(ffprobe_exe, mp4_path):
    if not ffprobe_exe:
        return True
    try:
        proc = subprocess.run(
            [ffprobe_exe, "-v", "error", "-select_streams", "a",
             "-show_entries", "stream=codec_type", "-of", "json", mp4_path],
            capture_output=True, text=True, encoding="utf-8", errors="replace",
            timeout=30, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        if proc.returncode != 0:
            return True
        info = json.loads(proc.stdout or "{}")
        return bool(info.get("streams"))
    except Exception:
        return True


def _build_speed_ffmpeg_cmd(ffmpeg_exe, mp4_path, out_path, speed, has_audio, hw_encoder=""):
    vfilter = f"setpts=PTS/{speed:.6g}"
    cmd = [ffmpeg_exe, "-y", "-v", "error", "-i", mp4_path, "-filter:v", vfilter]
    if has_audio:
        cmd.extend(["-filter:a", _build_atempo_filter(speed)])
    else:
        cmd.append("-an")
    v_args = _HW_FFMPEG_VIDEO_ARGS.get(hw_encoder) if hw_encoder else None
    cmd.extend(v_args if v_args else _CPU_FFMPEG_VIDEO_ARGS)
    if has_audio:
        cmd.extend(["-c:a", "aac", "-b:a", "192k"])
    cmd.extend(["-movflags", "+faststart", out_path])
    return cmd


def _apply_video_speed(mp4_path, speed, use_execution=True):
    """用 ffmpeg 原地对 MP4 做整体变速（优先 GPU 硬件编码，失败自动回退 CPU libx264）。返回 (ok, error_msg)。"""
    cleaned = clean_playback_speed(speed, default=1.0)
    if abs(cleaned - 1.0) < 1e-4:
        return True, ""
    ffmpeg_exe, ffprobe_exe = _resolve_ffmpeg_executables()
    if not ffmpeg_exe:
        return False, "未找到 ffmpeg 可执行文件（Remotion 内置或系统 PATH），无法执行视频倍速处理。"

    has_audio = _mp4_has_audio(ffprobe_exe, mp4_path)
    out_path = os.path.join(os.path.dirname(mp4_path), f".speed_{uuid.uuid4().hex[:8]}.mp4")
    hw_encoder = _detect_gpu_encoder(ffmpeg_exe)
    attempts = [hw_encoder, ""] if hw_encoder else [""]

    run_fn = _run_execution_process if use_execution else subprocess.run
    kwargs = {
        "capture_output": True,
        "text": True,
        "encoding": "utf-8",
        "errors": "replace",
        "timeout": FFMPEG_SPEED_TIMEOUT,
    }
    if not use_execution:
        kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    last_err = ""
    try:
        for encoder in attempts:
            if os.path.isfile(out_path):
                try:
                    os.remove(out_path)
                except OSError:
                    pass
            cmd = _build_speed_ffmpeg_cmd(ffmpeg_exe, mp4_path, out_path, cleaned, has_audio, hw_encoder=encoder)
            proc = run_fn(cmd, **kwargs)
            if proc.returncode == 0 and os.path.isfile(out_path) and os.path.getsize(out_path) >= 1024:
                os.replace(out_path, mp4_path)
                return True, ""
            detail = ((proc.stderr or "") + "\n" + (proc.stdout or "")).strip()
            last_err = f"视频 {cleaned:g}x 倍速处理失败（退出码 {proc.returncode}）：{detail[-800:]}"
        return False, last_err
    except subprocess.TimeoutExpired:
        return False, f"视频倍速处理超时（超过 {FFMPEG_SPEED_TIMEOUT} 秒）。"
    except Exception as exc:
        return False, f"视频倍速处理异常：{exc}"
    finally:
        if os.path.isfile(out_path):
            try:
                os.remove(out_path)
            except OSError:
                pass


# 与 remotion_studio/src/newsbrief/theme.ts 的 MOTION / MOTION_RANGES 保持一致
_BRIEFING_MOTION_SPEED_DEFAULTS = {
    "pace": (1.6, 0.5, 2.5),
    "exitSec": (0.4, 0.0, 1.0),
    "openingMinSec": (2.6, 1.0, 6.0),
    "closingMinSec": (4.5, 2.0, 8.0),
    "interstitialMaxSec": (3.5, 1.5, 6.0),
}


def _apply_audio_speed(src_audio, dst_audio, speed, use_execution=True):
    """渲染前用 ffmpeg 只对配音音频做 atempo 变速并输出标准 WAV（仅耗时约 1 秒，免去全片视频二次重编码）。"""
    cleaned = clean_playback_speed(speed, default=1.0)
    if abs(cleaned - 1.0) < 1e-4:
        shutil.copy2(src_audio, dst_audio)
        return True, ""
    ffmpeg_exe, _ = _resolve_ffmpeg_executables()
    if not ffmpeg_exe:
        return False, "未找到 ffmpeg 可执行文件（Remotion 内置或系统 PATH），无法执行配音倍速处理。"

    cmd = [
        ffmpeg_exe, "-y", "-v", "error",
        "-i", src_audio,
        "-vn",
        "-filter:a", _build_atempo_filter(cleaned),
        "-c:a", "pcm_s16le",
        dst_audio,
    ]
    run_fn = _run_execution_process if use_execution else subprocess.run
    kwargs = {
        "capture_output": True,
        "text": True,
        "encoding": "utf-8",
        "errors": "replace",
        "timeout": FFMPEG_SPEED_TIMEOUT,
    }
    if not use_execution:
        kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        proc = run_fn(cmd, **kwargs)
        if proc.returncode == 0 and os.path.isfile(dst_audio) and os.path.getsize(dst_audio) >= 128:
            return True, ""
        detail = ((proc.stderr or "") + "\n" + (proc.stdout or "")).strip()
        return False, f"配音 {cleaned:g}x 倍速处理失败（退出码 {proc.returncode}）：{detail[-800:]}"
    except subprocess.TimeoutExpired:
        return False, f"配音倍速处理超时（超过 {FFMPEG_SPEED_TIMEOUT} 秒）。"
    except Exception as exc:
        return False, f"配音倍速处理异常：{exc}"


def _scale_template_props_for_speed(props, composition_id, speed):
    """模板渲染前置倍速：按 1/speed 缩放时间轴帧号、字幕帧号、分段时长与动画节奏，
    让 Remotion 直接渲染成片时长的帧数，免去全片二次解码与重编码。原地修改并返回 props。"""
    cleaned = clean_playback_speed(speed, default=1.0)
    if not isinstance(props, dict) or abs(cleaned - 1.0) < 1e-4:
        return props

    # 1. 语音时间轴帧号（严格单调递增，避免极短段落撞帧）
    timing = props.get("narrationTiming")
    if isinstance(timing, dict):
        scaled_timing = dict(timing)
        raw_starts = timing.get("itemStarts")
        new_starts = []
        if isinstance(raw_starts, list):
            for idx, frame_val in enumerate(raw_starts):
                val = max(0, int(round(float(frame_val) / cleaned)))
                if idx > 0 and val <= new_starts[-1]:
                    val = new_starts[-1] + 1
                new_starts.append(val)
            scaled_timing["itemStarts"] = new_starts
        if isinstance(timing.get("outroStart"), (int, float)):
            min_outro = (new_starts[-1] + 1) if new_starts else 0
            scaled_timing["outroStart"] = max(min_outro, int(round(float(timing["outroStart"]) / cleaned)))
        if isinstance(timing.get("totalFrames"), (int, float)):
            min_total = int(scaled_timing.get("outroStart", 0)) + 1
            scaled_timing["totalFrames"] = max(min_total, int(round(float(timing["totalFrames"]) / cleaned)))
        props["narrationTiming"] = scaled_timing

    # 2. 字幕帧范围
    captions = props.get("captions")
    if isinstance(captions, list):
        scaled_caps = []
        for cue in captions:
            if not isinstance(cue, dict):
                scaled_caps.append(cue)
                continue
            item = dict(cue)
            if isinstance(item.get("from"), (int, float)) and isinstance(item.get("to"), (int, float)):
                nf = max(0, int(round(float(item["from"]) / cleaned)))
                nt = max(nf + 1, int(round(float(item["to"]) / cleaned)))
                item["from"] = nf
                item["to"] = nt
            scaled_caps.append(item)
        props["captions"] = scaled_caps

    # 3. 总时长（有配音无时间轴或显式指定总时长）
    total_sec = props.get("totalDurationSec")
    if isinstance(total_sec, (int, float)) and not isinstance(total_sec, bool) and total_sec > 0:
        props["totalDurationSec"] = max(1.0, round(float(total_sec) / cleaned, 2))

    # 4. 模板专属分段时长与动画节奏
    if composition_id in BRIEFING_COMPOSITIONS:
        stories = props.get("stories")
        if isinstance(stories, list):
            has_timing_or_total = bool(props.get("narrationTiming")) or bool(props.get("totalDurationSec"))
            scaled_stories = []
            for story in stories:
                if not isinstance(story, dict):
                    scaled_stories.append(story)
                    continue
                s = dict(story)
                dur = s.get("durationSec")
                if isinstance(dur, (int, float)) and not isinstance(dur, bool) and dur > 1:
                    s["durationSec"] = max(1.01, round(float(dur) / cleaned, 3))
                elif not has_timing_or_total:
                    chars = len(str(s.get("headline") or "")) + len(str(s.get("subheadline") or "")) + len("".join(str(p) for p in (s.get("points") or [])))
                    est = max(6.0, min(20.0, chars / 12.0))
                    s["durationSec"] = max(1.01, round(est / cleaned, 3))
                scaled_stories.append(s)
            props["stories"] = scaled_stories

        motion = dict(props.get("motion")) if isinstance(props.get("motion"), dict) else {}
        for key, (default_val, lo, hi) in _BRIEFING_MOTION_SPEED_DEFAULTS.items():
            raw_val = motion.get(key)
            base_val = float(raw_val) if isinstance(raw_val, (int, float)) and not isinstance(raw_val, bool) else default_val
            scaled_val = min(hi, max(lo, base_val / cleaned))
            motion[key] = round(scaled_val, 3)
        props["motion"] = motion

    elif composition_id == "NewsFlash":
        items = props.get("items")
        if isinstance(items, list):
            has_timing_or_total = bool(props.get("narrationTiming")) or bool(props.get("totalDurationSec"))
            scaled_items = []
            for item in items:
                if not isinstance(item, dict):
                    scaled_items.append(item)
                    continue
                it = dict(item)
                dur = it.get("durationSec")
                if isinstance(dur, (int, float)) and not isinstance(dur, bool) and dur > 0.5:
                    it["durationSec"] = max(0.55, round(float(dur) / cleaned, 3))
                elif not has_timing_or_total:
                    chars = len(str(it.get("headline") or "")) + len(str(it.get("summary") or ""))
                    est = max(3.5, min(18.0, chars / 13.0))
                    it["durationSec"] = max(0.55, round(est / cleaned, 3))
                scaled_items.append(it)
            props["items"] = scaled_items

        for key, default_val in (("introDurationSec", 2.2), ("outroDurationSec", 1.8)):
            raw_val = props.get(key)
            base_val = float(raw_val) if isinstance(raw_val, (int, float)) and not isinstance(raw_val, bool) else default_val
            props[key] = max(0.5, round(base_val / cleaned, 3))

    return props


def _resolve_mp4_target(sandbox_root, filename):
    raw = str(filename or "").strip().replace("\\", "/")
    if not raw or raw in (".", "./"):
        raw = "动效视频.mp4"
    if "\x00" in raw or raw.startswith("/") or re.match(r"^[A-Za-z]:", raw):
        return resolve_sandbox_path(sandbox_root, raw)
    raw_parts = [p for p in raw.split("/") if p and p != "."]
    if not raw_parts or any(p == ".." for p in raw_parts):
        return resolve_sandbox_path(sandbox_root, raw)
    safe_parts = []
    for part in raw_parts:
        cleaned = re.sub(r'[<>:"|?*]', "_", part).strip(" .")
        if cleaned:
            safe_parts.append(cleaned)
    if not safe_parts:
        safe_parts = ["动效视频.mp4"]
    if safe_parts[0] != SHOWCASE_DIR:
        safe_parts = [SHOWCASE_DIR] + safe_parts
    if not safe_parts[-1].lower().endswith(".mp4"):
        safe_parts[-1] = f"{safe_parts[-1]}.mp4"
    return resolve_sandbox_path(sandbox_root, "/".join(safe_parts))


def _resolve_node_executable():
    portable_exe = os.path.join(PORTABLE_NODE_DIR, "node.exe" if os.name == "nt" else "node")
    if os.path.isfile(portable_exe):
        return portable_exe, PORTABLE_NODE_DIR
    sys_node = shutil.which("node")
    if sys_node:
        return sys_node, os.path.dirname(sys_node)
    return "", ""


def _resolve_remotion_audio(sandbox_root, audio_file, source_output_dir=""):
    """解析 Remotion 配音音频：支持沙盒内路径、引用产出目录内文件名，或 'auto' 自动匹配首个音频。"""
    raw = str(audio_file or "").strip().replace("\\", "/")
    if not raw:
        return "", ""

    audio_exts = (".wav", ".mp3", ".m4a", ".ogg")

    def _scan_audio_files(root_dir):
        found = []
        if not root_dir or not os.path.isdir(root_dir):
            return found
        root_real = os.path.realpath(root_dir)
        showcase = os.path.join(root_real, SHOWCASE_DIR)
        scan_base = showcase if os.path.isdir(showcase) else root_real
        for cur_dir, dirnames, filenames in os.walk(scan_base):
            dirnames[:] = sorted([d for d in dirnames if not d.startswith(".") and d != PROCESS_DIR])
            for fn in sorted(filenames):
                if fn.lower().endswith(audio_exts):
                    full = os.path.realpath(os.path.join(cur_dir, fn))
                    if full.startswith(root_real + os.sep):
                        rel = os.path.relpath(full, root_real).replace("\\", "/")
                        found.append((fn, rel, full))
        return found

    if raw.lower() == "auto":
        for root_dir in (sandbox_root, source_output_dir):
            items = _scan_audio_files(root_dir)
            if items:
                return items[0][2], items[0][1]
        return "", ""

    # 1. 先检查当前任务沙盒
    try:
        rel, abs_p = resolve_sandbox_path(sandbox_root, raw)
        if os.path.isfile(abs_p) and abs_p.lower().endswith(audio_exts):
            return abs_p, rel
    except ValueError:
        pass

    # 2. 再检查引用产出目录（按精确路径、文件名或包含匹配）
    want_low = raw.lower()
    want_base = os.path.basename(raw).lower()
    for root_dir in (source_output_dir, sandbox_root):
        items = _scan_audio_files(root_dir)
        for fn, rel, full in items:
            if rel.lower() == want_low or fn.lower() == want_base or want_base in fn.lower():
                return full, rel

    return "", ""


def _scan_remotion_tsx_safety(code):
    patterns = [
        (r"\bchild_process\b|\bworker_threads\b|\bnode:(?:fs|os|child_process|net|http|https|path)\b", "禁止在动效组件中导入 Node 系统模块"),
        (r"""(?:from\s+['"]|require\s*\(\s*['"])(?:fs|os|path|net|http|https|dgram|tls|cluster|vm)['"]""", "禁止在动效组件中调用文件系统或网络模块"),
        (r"\bprocess\.env\b|\beval\s*\(|\bnew\s+Function\b", "禁止读取环境变量或动态 eval 代码"),
    ]
    for pat, reason in patterns:
        if re.search(pat, code, re.IGNORECASE):
            return False, reason
    return True, ""


@contextmanager
def _briefing_motion(motion):
    """本次执行渲染新闻简报视频时套用的「动画与音效」设置（工作台里调好、存在本地服务的那份）。"""
    prior = getattr(_execution, "briefing_motion", None)
    _execution.briefing_motion = dict(motion) if isinstance(motion, dict) and motion else None
    try:
        yield
    finally:
        _execution.briefing_motion = prior


REMOTION_TEMPLATES = ("NewsFlash", "NewsBriefing", "NewsBriefing2")
BRIEFING_COMPOSITIONS = ("NewsBriefing", "NewsBriefing2")
BRIEFING_MOODS = ("bearish", "bullish", "policy", "tech", "tribute")
BRIEFING_LAYOUTS = ("number", "chart", "image", "quote")
BRIEFING_SKILL_PATH = os.path.join(REMOTION_STUDIO_DIR, "src", "newsbrief", "SKILL.md")
BRIEFING2_SKILL_PATH = os.path.join(REMOTION_STUDIO_DIR, "src", "newsbrief2", "SKILL.md")


def _briefing_chart_problem(chart):
    """检查一张图表的必填字段，返回问题描述；没问题返回空字符串。"""
    kind = chart.get("type")

    def num(value):
        return isinstance(value, (int, float)) and not isinstance(value, bool)

    def listed(key, low, high):
        items = chart.get(key)
        return isinstance(items, list) and low <= len(items) <= high

    if kind == "trend":
        points = chart.get("points")
        return "" if isinstance(points, list) and 2 <= len(points) <= 16 and all(num(v) for v in points) else "trend 需要 points：2～16 个数字"
    if kind == "rings":
        ok = listed("items", 1, 3) and all(isinstance(i, dict) and num(i.get("percent")) and 0 <= i["percent"] <= 100 and i.get("label") for i in chart["items"])
        return "" if ok else "rings 需要 items：1～3 个，每个有 label 和 0～100 的 percent"
    if kind == "bars":
        ok = listed("items", 2, 5) and all(isinstance(i, dict) and num(i.get("value")) and i.get("label") for i in chart["items"])
        return "" if ok else "bars 需要 items：2～5 个，每个有 label 和数字 value"
    if kind == "gauge":
        ok = num(chart.get("value")) and 0 <= chart["value"] <= 100 and chart.get("label")
        return "" if ok else "gauge 需要 0～100 的 value 和 label"
    if kind == "timeline":
        ok = listed("steps", 2, 4) and all(isinstance(s, dict) and s.get("when") and s.get("title") for s in chart["steps"])
        return "" if ok else "timeline 需要 steps：2～4 个，每个有 when 和 title"
    if kind == "hub":
        ok = chart.get("center") and listed("nodes", 3, 6) and all(isinstance(n, str) and n for n in chart["nodes"])
        return "" if ok else "hub 需要 center 和 nodes：3～6 个文字"
    if kind == "stats":
        ok = listed("items", 2, 4) and all(isinstance(i, dict) and i.get("label") and i.get("value") for i in chart["items"])
        return "" if ok else "stats 需要 items：2～4 个，每个有 label 和 value"
    return f"chart.type 只能是 trend / rings / bars / gauge / timeline / hub / stats，收到的是「{kind}」"


def _validate_briefing_props(props):
    """新闻简报的参数检查：一次列出所有问题，方便低成本模型照着改一遍就能出片。"""
    problems = []
    if not isinstance(props.get("stories"), list) or not props["stories"]:
        hint = "（新闻简报用 stories，不是 NewsFlash 的 items）" if props.get("items") else ""
        return [f"props 必须有非空的 stories 列表{hint}"]
    for key in ("programName", "date"):
        if not str(props.get(key) or "").strip():
            problems.append(f"缺少 {key}")
    if len(props["stories"]) > 20:
        problems.append("stories 最多 20 段")
    for i, story in enumerate(props["stories"][:20], 1):
        if not isinstance(story, dict):
            problems.append(f"第 {i} 段不是对象")
            continue
        for key in ("tag", "headline"):
            if not str(story.get(key) or "").strip():
                problems.append(f"第 {i} 段缺少 {key}")
        key_data = story.get("keyData")
        if not isinstance(key_data, dict) or not str(key_data.get("value") or "").strip():
            problems.append(f"第 {i} 段缺少 keyData.value（右栏最大的数字）")
        if story.get("mood") is not None and story.get("mood") not in BRIEFING_MOODS:
            problems.append(f"第 {i} 段 mood 只能是 {' / '.join(BRIEFING_MOODS)}")
        if story.get("layout") is not None and story.get("layout") not in BRIEFING_LAYOUTS:
            problems.append(f"第 {i} 段 layout 只能是 {' / '.join(BRIEFING_LAYOUTS)}")
        points = story.get("points")
        if points is not None and (not isinstance(points, list) or len(points) > 4):
            problems.append(f"第 {i} 段 points 最多 4 条")
        chart = story.get("chart")
        if chart is not None:
            problem = _briefing_chart_problem(chart) if isinstance(chart, dict) else "chart 必须是对象"
            if problem:
                problems.append(f"第 {i} 段：{problem}")
    return problems[:12]


def _resolve_briefing_image(sandbox_root, raw, mounted_images, source_output_dir=""):
    """把 story.image 找成真实文件：先认本轮挂载的引用图片（完整路径或文件名），再认沙盒里的路径，
    最后在引用产出里按文件名找。找不到返回空字符串。"""
    want = str(raw or "").strip().replace("\\", "/")
    if not want:
        return ""
    base = os.path.basename(want).lower()
    for entry in mounted_images:
        if entry["path"] == want or os.path.basename(entry["path"]).lower() == base:
            try:
                _, abs_p = resolve_sandbox_path(sandbox_root, entry["path"])
            except ValueError:
                continue
            if os.path.isfile(abs_p):
                return abs_p
    try:
        _, abs_p = resolve_sandbox_path(sandbox_root, want)
        if os.path.isfile(abs_p) and abs_p.lower().endswith(BRIEFING_IMAGE_EXTS):
            return abs_p
    except ValueError:
        pass
    if source_output_dir and os.path.isdir(source_output_dir):
        root_real = os.path.realpath(source_output_dir)
        for cur_dir, dirnames, filenames in os.walk(root_real):
            dirnames[:] = sorted(d for d in dirnames if not d.startswith(".") and d != PROCESS_DIR)
            for fn in sorted(filenames):
                if fn.lower() == base and fn.lower().endswith(BRIEFING_IMAGE_EXTS):
                    full = os.path.realpath(os.path.join(cur_dir, fn))
                    if full.startswith(root_real + os.sep):
                        return full
    return ""


def _collect_briefing_images(props, sandbox_root, source_output_dir="", motion=None, composition_id="NewsBriefing"):
    """新闻简报的插图：1.0 过场页或插图关掉时去掉 image；2.0 仅在插图总开关关闭时去掉（正文也可展示插图）。
    返回 ({段下标: 绝对路径}, 问题列表)。"""
    settings = clean_briefing_motion(motion or {})
    stories = props.get("stories") or []
    drop_images = (
        settings.get("interstitialImage") is False
        or (composition_id == "NewsBriefing" and settings.get("interstitial") is False)
    )
    if drop_images:
        for story in stories:
            if isinstance(story, dict):
                story.pop("image", None)
        return {}, []
    mounted = [entry for entry in read_mounted_inputs(sandbox_root) if entry["type"] == "image"]
    found, problems = {}, []
    for i, story in enumerate(stories):
        if not isinstance(story, dict) or story.get("image") in (None, ""):
            continue
        raw = story.get("image")
        if not isinstance(raw, str):
            problems.append(f"第 {i + 1} 段 image 必须是图片路径或文件名")
            continue
        abs_p = _resolve_briefing_image(sandbox_root, raw, mounted, source_output_dir)
        if not abs_p:
            names = "、".join(os.path.basename(entry["path"]) for entry in mounted[:12]) or "无"
            problems.append(f"第 {i + 1} 段 image「{raw}」找不到；本轮可用的图片：{names}")
        elif not abs_p.lower().endswith(BRIEFING_IMAGE_EXTS):
            problems.append(f"第 {i + 1} 段 image「{raw}」不是 png / jpg / webp 图片")
        elif os.path.getsize(abs_p) > BRIEFING_IMAGE_MAX_BYTES:
            problems.append(f"第 {i + 1} 段 image「{raw}」超过 30 MB")
        else:
            found[i] = abs_p
    return found, problems


def load_briefing_skill():
    """读新闻简报的 Skill 说明，注入给执行模型；文件缺失时返回空字符串。"""
    try:
        with open(BRIEFING_SKILL_PATH, encoding="utf-8") as source:
            return source.read().strip()
    except OSError:
        return ""


def load_briefing2_skill():
    """读新闻简讯 2.0 的 Skill 说明，注入给执行模型；文件缺失时返回空字符串。"""
    try:
        with open(BRIEFING2_SKILL_PATH, encoding="utf-8") as source:
            return source.read().strip()
    except OSError:
        return ""


def tool_render_remotion_video(args, sandbox_root, source_output_dir="", allow_pending_review=False):
    """
    基于内置 Remotion 底座渲染动效视频（.mp4）：
    - mode='template'（默认）：使用预置模板（如 NewsFlash），传入结构化 props JSON，零编译风险；
    - mode='freeform'：传入自定义 React/Remotion 组件 TSX 源码（scene_tsx 或 scene_file），自由创作动效，
      若编译/渲染报错将详细日志返回给模型自修重试。
    """
    node_exe, node_dir = _resolve_node_executable()
    if not node_exe:
        return {"ok": False, "error": "未找到 Node.js 运行时（runtime/node/node.exe 或系统 PATH）。"}

    remotion_cli_js = os.path.join(REMOTION_STUDIO_DIR, "node_modules", "@remotion", "cli", "remotion-cli.js")
    if not os.path.isfile(remotion_cli_js):
        return {
            "ok": False,
            "error": (
                "Remotion 底座尚未完成安装（缺少 remotion_studio/node_modules/@remotion/cli）。"
                "请先在项目 remotion_studio 目录执行 npm ci（需 Node.js ≥ 20.19 / 推荐 22.12+）后再重试。"
            ),
        }

    raw_name = args.get("filename") or args.get("relative_path") or args.get("path") or ""
    try:
        clean_rel, abs_out_path = _resolve_mp4_target(sandbox_root, raw_name)
    except Exception as exc:
        return {"ok": False, "error": str(exc)}

    briefing_images = {}  # 新闻简报插图：段下标 → 引用里的图片文件
    raw_mode = str(args.get("mode") or "").strip().lower()
    scene_tsx = str(args.get("scene_tsx") or args.get("code") or "").strip()
    scene_file = str(args.get("scene_file") or "").strip()
    if not raw_mode:
        raw_mode = "freeform" if (scene_tsx or scene_file) else "template"
    mode = "freeform" if raw_mode in ("freeform", "custom", "code", "tsx") else "template"

    bound_motion_ctx = getattr(_execution, "briefing_motion", None)
    raw_width = args.get("width")
    raw_height = args.get("height")
    has_explicit_size = bool(raw_width or raw_height)
    width = max(360, min(1920, int(raw_width or 1920)))
    height = max(360, min(1920, int(raw_height or 1080)))
    fps = max(15, min(60, int(args.get("fps") or 30)))

    raw_props = args.get("props")
    if isinstance(raw_props, str) and raw_props.strip():
        try:
            props_obj = json.loads(raw_props)
        except Exception as exc:
            return {"ok": False, "error": f"props 不是合法 JSON：{exc}"}
    elif isinstance(raw_props, dict):
        props_obj = dict(raw_props)
    else:
        props_obj = {}

    if mode == "freeform":
        if not scene_tsx and scene_file:
            try:
                _, scene_abs = resolve_sandbox_path(sandbox_root, scene_file)
                if not os.path.isfile(scene_abs):
                    return {"ok": False, "error": f"scene_file 不存在：{scene_file}"}
                with open(scene_abs, "r", encoding="utf-8-sig", errors="replace") as fh:
                    scene_tsx = fh.read().strip()
            except Exception as exc:
                return {"ok": False, "error": f"读取 scene_file 失败：{exc}"}
        if not scene_tsx:
            return {"ok": False, "error": "自由模式（mode=freeform）必须提供 scene_tsx 源码或 scene_file 路径。"}
        safe, reason = _scan_remotion_tsx_safety(scene_tsx)
        if not safe:
            return {"ok": False, "error": f"安全红线拦截：{reason}"}
        if "export default" not in scene_tsx:
            if "ActiveScene" in scene_tsx:
                scene_tsx = scene_tsx + "\nexport default ActiveScene;\n"
            else:
                return {"ok": False, "error": "scene_tsx 必须包含 `export default` 导出的 React 组件。"}
        composition_id = "CustomScene"
    else:
        composition_id = str(args.get("template") or "NewsFlash").strip() or "NewsFlash"
        comp_low = composition_id.lower()
        if composition_id in ("新闻简报",) or comp_low in ("newsbriefing", "news_briefing", "briefing"):
            composition_id = "NewsBriefing"
        elif composition_id in ("新闻简讯2.0", "新闻简报2.0", "新闻简讯2", "新闻简报2") or comp_low in ("newsbriefing2", "news_briefing_2", "news_briefing2", "briefing2"):
            composition_id = "NewsBriefing2"
        if composition_id not in REMOTION_TEMPLATES:
            return {"ok": False, "error": f"暂不支持模板「{composition_id}」，内置模板有 NewsFlash、NewsBriefing 和 NewsBriefing2（或将 mode 设为 freeform 自由编写动效）。"}
        if composition_id in BRIEFING_COMPOSITIONS:
            if composition_id == "NewsBriefing2" and not has_explicit_size and isinstance(bound_motion_ctx, dict) and bound_motion_ctx.get("portrait") is True:
                width, height = 1080, 1920
            if composition_id == "NewsBriefing" and height > width:
                return {"ok": False, "error": "新闻简报只支持横屏 1920×1080，请去掉 width / height 参数。"}
            problems = _validate_briefing_props(props_obj)
            if not problems:
                briefing_images, problems = _collect_briefing_images(
                    props_obj, sandbox_root, source_output_dir, bound_motion_ctx, composition_id=composition_id)
            if problems:
                return {"ok": False, "error": "新闻简报参数需要修改：\n- " + "\n- ".join(problems)}
        else:
            if not props_obj.get("items") and isinstance(args.get("items"), list):
                props_obj["items"] = args["items"]
            if not props_obj.get("title") and args.get("title"):
                props_obj["title"] = str(args.get("title"))
            if not props_obj.get("items"):
                return {"ok": False, "error": "模板模式（NewsFlash）必须在 props 中提供非空的 items 列表（每项含 headline、summary 等字段）。"}

    # 统一按「短边 ≥1080」出片：低分辨率放大到 1080p 会发糊，这里直接抬到 1080
    short_side = min(width, height)
    if short_side < 1080:
        scale = 1080.0 / short_side
        width = min(1920, int(round(width * scale)))
        height = min(1920, int(round(height * scale)))
    width += width % 2      # h264 要求偶数尺寸
    height += height % 2

    audio_arg = str(args.get("audio_file") or "").strip()
    input_group = str(args.get("input_group") or "").strip()
    audio_abs, audio_label = ("", "")
    audio_dur = 0.0
    mounted_audio = [entry for entry in read_mounted_inputs(sandbox_root) if entry["type"] == "audio"]
    if input_group:
        group_audio = [entry["path"] for entry in mounted_audio if entry["group"] == input_group]
        if len(group_audio) != 1:
            return {"ok": False, "error": f"「{input_group}」需要恰好一份已挂载音轨，请检查引用输入。"}
        if audio_arg and audio_arg != group_audio[0]:
            return {"ok": False, "error": f"音轨与分组「{input_group}」不匹配。"}
        audio_arg = group_audio[0]
    elif mounted_audio:
        if len({entry["group"] for entry in mounted_audio if entry["group"]}) > 1:
            return {"ok": False, "error": "本次有多组音频，请用 input_group 指定稿件与音轨所属分组。"}
        audio_paths = [entry["path"] for entry in mounted_audio]
        if not audio_arg or audio_arg == "auto":
            if len(audio_paths) != 1:
                return {"ok": False, "error": "本次挂载了多份音轨，请指定素材清单中的完整 audio_file 路径。"}
            audio_arg = audio_paths[0]
        elif audio_arg not in audio_paths:
            return {"ok": False, "error": "请使用本次素材清单中的完整音轨路径。"}
    if audio_arg:
        if mounted_audio:
            audio_label, audio_abs = resolve_sandbox_path(sandbox_root, audio_arg)
            if not os.path.isfile(audio_abs):
                return {"ok": False, "error": f"本轮音轨文件已缺失：{audio_label}"}
        else:
            audio_abs, audio_label = _resolve_remotion_audio(sandbox_root, audio_arg, source_output_dir=source_output_dir)
        if not audio_abs:
            return {"ok": False, "error": f"未找到指定的配音音频文件：{audio_arg}（可传 'auto' 自动查找引用产出中的 .wav/.mp3）"}
        audio_dur = _measure_wav_duration(audio_abs)

    timeline_path = str(args.get("narration_timeline") or "").strip()
    props_obj.pop("narrationTiming", None)
    if timeline_path:
        if mode != "template" or not audio_abs:
            return {"ok": False, "error": "语音时间轴需要模板模式（NewsFlash / NewsBriefing / NewsBriefing2）和原配音文件。"}
        briefing = composition_id in BRIEFING_COMPOSITIONS
        try:
            timing = _read_narration_frames(
                sandbox_root, timeline_path, audio_abs, props_obj["stories" if briefing else "items"], fps,
                allow_pending=allow_pending_review, allow_bare=briefing,
            )
            captions_frames = timing.pop("captions", None)
            props_obj["narrationTiming"] = timing
            if captions_frames:
                props_obj["captions"] = captions_frames
        except (OSError, ValueError) as exc:
            return {"ok": False, "error": str(exc)}

    process_dir = os.path.join(sandbox_root, PROCESS_DIR)
    remotion_log_dir = os.path.join(process_dir, "remotion")
    os.makedirs(remotion_log_dir, exist_ok=True)
    os.makedirs(os.path.dirname(abs_out_path), exist_ok=True)
    stem = os.path.splitext(os.path.basename(abs_out_path))[0]

    env = os.environ.copy()
    env["PATH"] = node_dir + os.pathsep + env.get("PATH", "")
    env["PYTHONIOENCODING"] = "utf-8"

    public_audio_rel = ""
    public_audio_abs = ""
    staged_images = []
    active_scene_path = os.path.join(REMOTION_STUDIO_DIR, "src", "generated", "ActiveScene.tsx")
    orig_active_scene = ""
    restored_scene_needed = False

    effective_speed = resolve_render_speed(args, getattr(_execution, "briefing_motion", None))
    # 模板模式（NewsBriefing / NewsFlash）直接前置倍速：先只给配音做 atempo 并缩放时间轴/动效，
    # Remotion 一步渲染成片帧数，省掉 20%+ 帧渲染与全片视频二次重编码；自由 TSX 模式仍走后置变速兜底。
    prescaled_speed = (mode == "template" and abs(effective_speed - 1.0) >= 1e-4)
    effective_audio_dur = audio_dur

    with _execution_lock(REMOTION_RENDER_LOCK):
        try:
            if audio_abs:
                audio_ext = ".wav" if prescaled_speed else (os.path.splitext(audio_abs)[1].lower() or ".wav")
                public_audio_dir = os.path.join(REMOTION_STUDIO_DIR, "public", "_render_audio")
                os.makedirs(public_audio_dir, exist_ok=True)
                staged_name = f"audio_{uuid.uuid4().hex[:10]}{audio_ext}"
                public_audio_abs = os.path.join(public_audio_dir, staged_name)
                if prescaled_speed:
                    audio_ok, audio_err = _apply_audio_speed(audio_abs, public_audio_abs, effective_speed, use_execution=True)
                    if not audio_ok:
                        return {"ok": False, "error": audio_err}
                    measured_scaled = _measure_wav_duration(public_audio_abs)
                    effective_audio_dur = measured_scaled if measured_scaled > 0 else (audio_dur / effective_speed if audio_dur > 0 else 0.0)
                else:
                    shutil.copy2(audio_abs, public_audio_abs)
                public_audio_rel = f"_render_audio/{staged_name}"

            # 新闻简报插图：复制到渲染目录，image 换成模板能读的路径；渲染完删掉
            if briefing_images:
                public_image_dir = os.path.join(REMOTION_STUDIO_DIR, "public", "_render_images")
                os.makedirs(public_image_dir, exist_ok=True)
                for index, image_abs in briefing_images.items():
                    ext = os.path.splitext(image_abs)[1].lower()
                    staged_image = os.path.join(public_image_dir, f"img_{uuid.uuid4().hex[:10]}{ext}")
                    shutil.copy2(image_abs, staged_image)
                    staged_images.append(staged_image)
                    props_obj["stories"][index]["image"] = "_render_images/" + os.path.basename(staged_image)

            if mode == "freeform":
                if os.path.isfile(active_scene_path):
                    with open(active_scene_path, "r", encoding="utf-8") as fh:
                        orig_active_scene = fh.read()
                os.makedirs(os.path.dirname(active_scene_path), exist_ok=True)
                with open(active_scene_path, "w", encoding="utf-8") as fh:
                    fh.write(scene_tsx + "\n")
                restored_scene_needed = True
                with open(os.path.join(remotion_log_dir, f"{stem}.tsx"), "w", encoding="utf-8") as fh:
                    fh.write(scene_tsx + "\n")

                duration_sec = float(args.get("duration_sec") or props_obj.get("durationSec") or (audio_dur if audio_dur > 0 else 8))
                render_props = {
                    "width": width,
                    "height": height,
                    "fps": fps,
                    "durationSec": max(1.0, min(600.0, duration_sec)),
                    "autoMountAudio": bool(args.get("auto_mount_audio", True)),
                    "sceneProps": props_obj,
                }
                if public_audio_rel:
                    render_props["audioFile"] = public_audio_rel
            else:
                render_props = dict(props_obj)
                render_props["width"] = width
                render_props["height"] = height
                render_props["fps"] = fps
                had_explicit_total = bool(render_props.get("totalDurationSec"))
                bound_motion = getattr(_execution, "briefing_motion", None)
                if composition_id in BRIEFING_COMPOSITIONS and bound_motion:
                    cleaned_motion = clean_briefing_motion(bound_motion)
                    if composition_id == "NewsBriefing":
                        cleaned_motion.pop("portrait", None)
                    else:
                        cleaned_motion["portrait"] = height > width
                    render_props["motion"] = cleaned_motion
                    typography = clean_briefing_typography(bound_motion.get(BRIEFING_TYPE_FIELD))
                    if typography:
                        render_props["typography"] = typography
                elif composition_id == "NewsBriefing2" and height > width:
                    render_props["motion"] = {**(render_props.get("motion") or {}), "portrait": True}
                if public_audio_rel:
                    render_props["audioFile"] = public_audio_rel
                    if audio_dur > 0 and not had_explicit_total:
                        render_props["totalDurationSec"] = round(audio_dur + 0.8, 2)
                if prescaled_speed:
                    _scale_template_props_for_speed(render_props, composition_id, effective_speed)
                    if public_audio_rel and not had_explicit_total and effective_audio_dur > 0:
                        render_props["totalDurationSec"] = round(effective_audio_dur + 0.8 / effective_speed, 2)
                with open(os.path.join(remotion_log_dir, f"{stem}_props.json"), "w", encoding="utf-8") as fh:
                    json.dump(render_props, fh, ensure_ascii=False, indent=2)

            with tempfile.TemporaryDirectory(dir=process_dir, prefix=".remotion-", ignore_cleanup_errors=True) as temp:
                props_path = os.path.join(temp, "props.json")
                temp_mp4 = os.path.join(temp, "output.mp4")
                with open(props_path, "w", encoding="utf-8") as fh:
                    json.dump(render_props, fh, ensure_ascii=False)

                hw_encoder = _detect_gpu_encoder()
                cmd, accel_mode = _build_remotion_render_cmd(
                    node_exe, remotion_cli_js, composition_id, temp_mp4, props_path,
                    crf=16, hw_bitrate="12M", use_gpu=bool(hw_encoder), hw_encoder=hw_encoder,
                )
                proc = _run_execution_process(
                    cmd,
                    cwd=REMOTION_STUDIO_DIR,
                    capture_output=True,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                    timeout=remotion_render_timeout(audio_dur),
                    env={**env, "TEMP": temp, "TMP": temp, "TMPDIR": temp},
                )
                if (proc.returncode != 0 or not os.path.isfile(temp_mp4) or os.path.getsize(temp_mp4) < 1024) and accel_mode != "cpu":
                    # GPU 渲染遇驱动或硬件会话异常时，自动回退 CPU 软渲染，确保不阻断出片
                    if os.path.isfile(temp_mp4):
                        try:
                            os.remove(temp_mp4)
                        except OSError:
                            pass
                    cmd, accel_mode = _build_remotion_render_cmd(
                        node_exe, remotion_cli_js, composition_id, temp_mp4, props_path,
                        crf=16, use_gpu=False,
                    )
                    proc = _run_execution_process(
                        cmd,
                        cwd=REMOTION_STUDIO_DIR,
                        capture_output=True,
                        text=True,
                        encoding="utf-8",
                        errors="replace",
                        timeout=remotion_render_timeout(audio_dur),
                        env={**env, "TEMP": temp, "TMP": temp, "TMPDIR": temp},
                    )
                if proc.returncode != 0 or not os.path.isfile(temp_mp4) or os.path.getsize(temp_mp4) < 1024:
                    err_detail = ((proc.stderr or "") + "\n" + (proc.stdout or "")).strip()
                    return {
                        "ok": False,
                        "error": f"Remotion 渲染失败（退出码 {proc.returncode}）：\n{err_detail[-1800:]}",
                    }
                if not prescaled_speed and abs(effective_speed - 1.0) >= 1e-4:
                    speed_ok, speed_err = _apply_video_speed(temp_mp4, effective_speed, use_execution=True)
                    if not speed_ok:
                        return {"ok": False, "error": speed_err}
                os.replace(temp_mp4, abs_out_path)

            final_size = os.path.getsize(abs_out_path)
            speed_note = f"，已按 {effective_speed:g}x 倍速处理" if abs(effective_speed - 1.0) >= 1e-4 else ""
            accel_note = f"，显卡加速 {accel_mode}" if accel_mode != "cpu" else ""
            return {
                "ok": True,
                "path": clean_rel,
                "bytes": final_size,
                "mode": mode,
                "composition": composition_id,
                "resolution": f"{width}x{height}@{fps}fps",
                "playbackSpeed": effective_speed,
                "hardwareAcceleration": accel_mode,
                "audioUsed": audio_label,
                "inputGroup": input_group,
                "message": (
                    f"已通过 Remotion（{'模板 ' + composition_id if mode == 'template' else '自由 TSX 场景'}）"
                    f"渲染输出 {clean_rel}（{width}x{height}@{fps}fps{accel_note}，{final_size} 字节"
                    + (f"，已挂载音频 {audio_label}" if audio_label else "")
                    + speed_note
                    + "）"
                ),
            }
        except subprocess.TimeoutExpired:
            return {"ok": False, "error": f"Remotion 渲染超时（超过 {remotion_render_timeout(audio_dur)} 秒），请缩短视频时长或降低分辨率后重试。"}
        except Exception as exc:
            return {"ok": False, "error": f"Remotion 渲染异常：{exc}"}
        finally:
            for staged_image in staged_images:
                try:
                    os.remove(staged_image)
                except OSError:
                    pass
            if public_audio_abs and os.path.isfile(public_audio_abs):
                try:
                    os.remove(public_audio_abs)
                except OSError:
                    pass
            if restored_scene_needed and orig_active_scene:
                try:
                    with open(active_scene_path, "w", encoding="utf-8") as fh:
                        fh.write(orig_active_scene)
                except OSError:
                    pass


BRIEFING_PREVIEW_EXAMPLE = os.path.join(REMOTION_STUDIO_DIR, "src", "newsbrief", "examples", "example-tech.json")
BRIEFING_PREVIEW_STORIES = 3
BRIEFING_PREVIEW_STORY_SEC = 6
BRIEFING_PREVIEW_KEEP = 8
BRIEFING_MOTION_KEYS = ("pace", "exitSec", "sfx", "sfxVolume", "openingMinSec", "closingMinSec",
                        "interstitial", "interstitialImage", "interstitialMaxSec", "interstitialAiLabel", "portrait")
BRIEFING_MOTION_TOGGLES = ("sfx", "interstitial", "interstitialImage", "interstitialAiLabel", "portrait")
BRIEFING_IMAGE_EXTS = (".png", ".jpg", ".jpeg", ".webp")
BRIEFING_IMAGE_MAX_BYTES = 30 * 1024 * 1024
# 「字体与字幕」各项，和 store.js 的 BRIEFING_TYPE_FIELDS、theme.ts 的 TYPE 对应；随「动画与音效」一起放在执行上下文的 typography 里
BRIEFING_TYPE_KEYS = ("headline", "subheadline", "point", "badge", "keyValue", "keyLabel", "keyNote",
                      "chartScale", "caption", "captionOffsetY", "openingTitle", "closingTitle")
BRIEFING_TYPE_FIELD = "typography"
_briefing_preview_lock = threading.Lock()


def clean_briefing_settings(raw, typography=None):
    """本账号保存的「动画与音效」：模板参数 + 配音段间停顿（秒，0～2）+ 成片倍速（0.5～2.5）；「字体与字幕」放在 typography 里一起带上。"""
    clean = clean_briefing_motion(raw)
    pause = raw.get(NARRATION_PAUSE_KEY) if isinstance(raw, dict) else None
    if isinstance(pause, (int, float)) and not isinstance(pause, bool) and 0 <= pause <= 2:
        clean[NARRATION_PAUSE_KEY] = pause
    speed = raw.get(PLAYBACK_SPEED_KEY) if isinstance(raw, dict) else None
    if isinstance(speed, (int, float)) and not isinstance(speed, bool) and MIN_PLAYBACK_SPEED <= speed <= MAX_PLAYBACK_SPEED:
        clean[PLAYBACK_SPEED_KEY] = round(float(speed), 2)
    type_clean = clean_briefing_typography(typography)
    if type_clean:
        clean[BRIEFING_TYPE_FIELD] = type_clean
    return clean


def clean_briefing_typography(raw):
    """只留「字体与字幕」认识的几项数字；范围由模板自己夹（resolveTypeSettings）。"""
    if not isinstance(raw, dict):
        return {}
    return {key: raw[key] for key in BRIEFING_TYPE_KEYS
            if isinstance(raw.get(key), (int, float)) and not isinstance(raw.get(key), bool)}


def clean_briefing_motion(raw):
    """只留「动画与音效」认识的几项、且类型对得上的值；范围由模板自己夹（resolveMotionSettings）。"""
    if not isinstance(raw, dict):
        return {}
    clean = {}
    for key in BRIEFING_MOTION_KEYS:
        value = raw.get(key)
        if key in BRIEFING_MOTION_TOGGLES:
            if isinstance(value, bool):
                clean[key] = value
        elif isinstance(value, (int, float)) and not isinstance(value, bool):
            clean[key] = value
    return clean


def render_briefing_preview(motion, out_dir, typography=None, template="NewsBriefing"):
    """用科技示例的前 3 条新闻（每条 6 秒、无配音）按给定的动画与字体设置渲染一段试看小样片。
    支持 NewsBriefing（1.0）和 NewsBriefing2（2.0，含竖屏开关）；同样的设置渲染过就直接复用；同一时间只渲染一段。"""
    raw_tpl = str(template or "NewsBriefing").strip()
    comp_id = "NewsBriefing2" if raw_tpl in ("NewsBriefing2", "新闻简讯2.0", "briefing2") else "NewsBriefing"
    raw_speed = motion.get(PLAYBACK_SPEED_KEY) if isinstance(motion, dict) else None
    preview_speed = clean_playback_speed(raw_speed, default=1.0)
    motion = clean_briefing_motion(motion)
    if comp_id == "NewsBriefing":
        motion.pop("portrait", None)
    portrait = comp_id == "NewsBriefing2" and bool(motion.get("portrait"))
    typography = clean_briefing_typography(typography)
    node_exe, node_dir = _resolve_node_executable()
    if not node_exe:
        return {"ok": False, "error": "未找到 Node.js 运行时（runtime/node/node.exe 或系统 PATH）。"}
    remotion_cli_js = os.path.join(REMOTION_STUDIO_DIR, "node_modules", "@remotion", "cli", "remotion-cli.js")
    if not os.path.isfile(remotion_cli_js):
        return {
            "ok": False,
            "error": (
                "Remotion 底座尚未完成安装（缺少 remotion_studio/node_modules/@remotion/cli）。"
                "请先在项目 remotion_studio 目录执行 npm ci（需 Node.js ≥ 20.19 / 推荐 22.12+）后再重试。"
            ),
        }

    cache_obj = motion
    if typography or abs(preview_speed - 1.0) >= 1e-4 or comp_id != "NewsBriefing":
        cache_obj = {"motion": motion}
        if comp_id != "NewsBriefing":
            cache_obj["template"] = comp_id
        if typography:
            cache_obj["typography"] = typography
        if abs(preview_speed - 1.0) >= 1e-4:
            cache_obj[PLAYBACK_SPEED_KEY] = preview_speed
    key = json.dumps(cache_obj, sort_keys=True)
    digest = hashlib.sha1(key.encode("utf-8")).hexdigest()[:12]
    out_path = os.path.join(out_dir, f"preview-{digest}.mp4")
    if os.path.isfile(out_path) and os.path.getsize(out_path) > 1024:
        return {"ok": True, "path": out_path, "cached": True}
    if not _briefing_preview_lock.acquire(blocking=False):
        return {"ok": False, "busy": True, "error": "上一段试看还在生成，请稍等再点。"}
    try:
        with open(BRIEFING_PREVIEW_EXAMPLE, encoding="utf-8") as fh:
            props = json.load(fh)
        stories = []
        for story in (props.get("stories") or [])[:BRIEFING_PREVIEW_STORIES]:
            story = dict(story)
            story.pop("newsIndex", None)
            story.pop("part", None)
            story["durationSec"] = BRIEFING_PREVIEW_STORY_SEC
            stories.append(story)
        props["stories"] = stories
        props["motion"] = motion
        if portrait:
            props["width"] = 1080
            props["height"] = 1920
        if typography:
            props["typography"] = typography
        if abs(preview_speed - 1.0) >= 1e-4:
            _scale_template_props_for_speed(props, comp_id, preview_speed)
        os.makedirs(out_dir, exist_ok=True)
        env = os.environ.copy()
        env["PATH"] = node_dir + os.pathsep + env.get("PATH", "")
        with tempfile.TemporaryDirectory(dir=out_dir, prefix=".render-", ignore_cleanup_errors=True) as temp:
            props_path = os.path.join(temp, "props.json")
            temp_mp4 = os.path.join(temp, "preview.mp4")
            with open(props_path, "w", encoding="utf-8") as fh:
                json.dump(props, fh, ensure_ascii=False)
            hw_encoder = _detect_gpu_encoder()
            cmd, accel_mode = _build_remotion_render_cmd(
                node_exe, remotion_cli_js, comp_id, temp_mp4, props_path,
                crf=23, hw_bitrate="6M", use_gpu=bool(hw_encoder), hw_encoder=hw_encoder,
            )
            try:
                proc = subprocess.run(cmd, cwd=REMOTION_STUDIO_DIR, capture_output=True, text=True, encoding="utf-8",
                                      errors="replace", timeout=REMOTION_RENDER_TIMEOUT,
                                      env={**env, "TEMP": temp, "TMP": temp, "TMPDIR": temp})
                if (proc.returncode != 0 or not os.path.isfile(temp_mp4) or os.path.getsize(temp_mp4) < 1024) and accel_mode != "cpu":
                    if os.path.isfile(temp_mp4):
                        try:
                            os.remove(temp_mp4)
                        except OSError:
                            pass
                    cmd, accel_mode = _build_remotion_render_cmd(
                        node_exe, remotion_cli_js, comp_id, temp_mp4, props_path,
                        crf=23, use_gpu=False,
                    )
                    proc = subprocess.run(cmd, cwd=REMOTION_STUDIO_DIR, capture_output=True, text=True, encoding="utf-8",
                                          errors="replace", timeout=REMOTION_RENDER_TIMEOUT,
                                          env={**env, "TEMP": temp, "TMP": temp, "TMPDIR": temp})
            except subprocess.TimeoutExpired:
                return {"ok": False, "error": f"试看渲染超时（超过 {REMOTION_RENDER_TIMEOUT} 秒）。"}
            if proc.returncode != 0 or not os.path.isfile(temp_mp4) or os.path.getsize(temp_mp4) < 1024:
                detail = ((proc.stderr or "") + "\n" + (proc.stdout or "")).strip()
                return {"ok": False, "error": f"试看渲染失败（退出码 {proc.returncode}）：{detail[-800:]}"}
            os.replace(temp_mp4, out_path)
        # 只留最近几段试看，旧的删掉
        previews = sorted((os.path.join(out_dir, name) for name in os.listdir(out_dir)
                           if name.startswith("preview-") and name.endswith(".mp4")), key=os.path.getmtime)
        for old in previews[:-BRIEFING_PREVIEW_KEEP]:
            try:
                os.remove(old)
            except OSError:
                pass
        return {"ok": True, "path": out_path, "cached": False}
    finally:
        _briefing_preview_lock.release()
