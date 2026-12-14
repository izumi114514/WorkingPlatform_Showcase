"""本地 Piper 语音合成（离线 TTS）。

Piper 依赖的 onnxruntime 在 Windows 上无法从含中文的路径加载模型（会直接崩溃），
因此这里在必要时用「目录联接（junction）」把 piper/ 映射到一个纯 ASCII 路径下再调用，
联接不可用时退回整份复制。
"""

import hashlib
import os
import shutil
import subprocess
import tempfile
import wave

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
PIPER_DIR = os.path.join(BASE_DIR, "piper")
VOICES_DIR = os.path.join(PIPER_DIR, "voices")
DEFAULT_VOICE = "zh_CN-huayan-medium"
DEFAULT_TIMEOUT = 300


def _is_ascii(path):
    return all(ord(char) < 128 for char in path)


def _candidate_roots():
    """名字带上本项目位置的编号，同一台电脑上的几份工作台各用各的；用户名是中文时用公共目录。"""
    name = "WorkbenchPiper-" + hashlib.md5(os.path.normcase(PIPER_DIR).encode("utf-8")).hexdigest()[:10]
    folders = [os.environ.get(key) for key in ("LOCALAPPDATA", "PROGRAMDATA", "PUBLIC")] + [tempfile.gettempdir()]
    return [os.path.join(folder, name) for folder in folders if folder and _is_ascii(folder)]


def resolve_workspace():
    """返回一个可用的 ASCII 工作目录；中文路径时自动建立联接或复制。"""
    if _is_ascii(PIPER_DIR):
        return PIPER_DIR

    errors = []
    for link in _candidate_roots():
        marker = os.path.join(link, "piper.exe")
        if os.path.isfile(marker):
            return link
        if os.path.isdir(link):
            shutil.rmtree(link, ignore_errors=True)
        try:
            subprocess.run(
                ["cmd", "/c", "mklink", "/J", link, PIPER_DIR],
                capture_output=True, timeout=60,
            )
        except (OSError, subprocess.SubprocessError) as exc:
            errors.append(str(exc))
        if os.path.isfile(marker):
            return link
        try:
            shutil.copytree(PIPER_DIR, link, dirs_exist_ok=True)
        except (OSError, shutil.Error) as exc:
            errors.append(str(exc))
            continue
        if os.path.isfile(marker):
            return link

    detail = errors[-1] if errors else "未知原因"
    raise ValueError(f"无法把 Piper 映射到可用的路径（{detail}），请确认 piper/ 目录完整。")


def available_voices():
    if not os.path.isdir(VOICES_DIR):
        return []
    names = []
    for name in sorted(os.listdir(VOICES_DIR)):
        if name.endswith(".onnx"):
            stem = name[: -len(".onnx")]
            if os.path.isfile(os.path.join(VOICES_DIR, stem + ".onnx.json")):
                names.append(stem)
    return names


def synthesize(text, output_path, voice=DEFAULT_VOICE, length_scale=1.0,
               sentence_silence=0.25, timeout=DEFAULT_TIMEOUT):
    """把文本合成为 wav 并写到 output_path（可含中文路径），返回音频秒数。"""
    body = str(text or "").strip()
    if not body:
        raise ValueError("合成文本为空。")

    work = resolve_workspace()
    exe = os.path.join(work, "piper.exe")
    if not os.path.isfile(exe):
        raise ValueError("Piper 未安装：缺少 piper/piper.exe")

    chosen = str(voice or DEFAULT_VOICE).strip() or DEFAULT_VOICE
    model = os.path.join(work, "voices", chosen + ".onnx")
    if not os.path.isfile(model):
        raise ValueError(f"缺少音色模型：{chosen}（可选：{'、'.join(available_voices()) or '无'}）")

    handle, temp_wav = tempfile.mkstemp(prefix="piper-", suffix=".wav", dir=work)
    os.close(handle)
    try:
        # 先写到 ASCII 临时文件，避开中文路径写盘问题
        proc = subprocess.run(
            [exe, "--model", model, "--output_file", temp_wav,
             "--length_scale", str(length_scale), "--sentence_silence", str(sentence_silence)],
            input=body.encode("utf-8"),
            cwd=work, capture_output=True, timeout=timeout,
        )
        if proc.returncode != 0:
            detail = proc.stderr.decode("utf-8", "replace").strip()[-300:]
            raise ValueError(f"Piper 合成失败（退出码 {proc.returncode}）：{detail or '无输出'}")
        if not os.path.isfile(temp_wav) or os.path.getsize(temp_wav) < 1024:
            raise ValueError("Piper 没有返回有效音频。")
        os.makedirs(os.path.dirname(os.path.abspath(output_path)), exist_ok=True)
        shutil.move(temp_wav, output_path)
    finally:
        if os.path.isfile(temp_wav):
            try:
                os.remove(temp_wav)
            except OSError:
                pass

    with wave.open(output_path, "rb") as audio:
        return round(audio.getnframes() / audio.getframerate(), 3)
