"""阿里云百炼 Qwen-TTS 非实时语音合成（HTTP）。

接口：POST {origin}/api/v1/services/aigc/multimodal-generation/generation
非流式返回 output.audio.url（24 小时有效），需要再下载一次。
单次输入上限 600 字，本模块按 550 字自动分段后拼接。
"""

import json
import os
import re
import urllib.request
import wave

DEFAULT_MODEL = "qwen3-tts-flash"
DEFAULT_VOICE = "Cherry"
DEFAULT_TIMEOUT = 300
TTS_PATH = "/api/v1/services/aigc/multimodal-generation/generation"
CHUNK_MAX_CHARS = 550


def normalize_origin(base_url):
    raw = str(base_url or "").strip().rstrip("/")
    if not raw:
        return "https://dashscope.aliyuncs.com"
    raw = re.sub(r"/(?:compatible-mode/v\d+|api/v\d+|api-ws/v\d+)(?:/.*)?$", "", raw, flags=re.I)
    return raw.rstrip("/") or "https://dashscope.aliyuncs.com"


def _explain_error(status, detail):
    """把阿里云的错误码翻译成可执行的排查提示。"""
    text = str(detail or "")
    raw = text[:400]
    try:
        payload = json.loads(text)
        code = str(payload.get("code") or "")
        message = str(payload.get("message") or "")
    except (ValueError, TypeError):
        code = ""
        message = raw

    hint = ""
    if status == 403 and ("Endpoint.AccessDenied" in code or "Endpoint.AccessDenied" in message):
        hint = ("该 API Key 无权访问当前工作空间端点：请确认 Key 是在同一个业务空间创建的，"
                "且该空间已开通 Qwen-TTS；也可以把 DashScope 原生地址改为 https://dashscope.aliyuncs.com 再试。")
    elif status == 401 or "InvalidApiKey" in code:
        hint = "API Key 无效或已失效，请重新复制「配置模型 → 阿里云百炼」里的 Key。"
    elif "Unpurchased" in code or "AccessDenied" in code or "Forbidden" in code:
        hint = "该语音模型尚未在百炼控制台开通，请先在「模型广场」开通后再试。"
    elif status == 404:
        hint = "接口地址或模型名不存在，请检查 DashScope 原生地址与模型名（如 qwen3-tts-flash）。"

    return f"{hint}（原文：{raw}）" if hint else raw


def _run_io(fn):
    try:
        from agent.execution import run_cancellable_call
    except Exception:
        return fn()
    return run_cancellable_call(fn)


def _post(endpoint, api_key, payload, timeout):
    request = urllib.request.Request(
        endpoint,
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
        method="POST",
    )

    def _do():
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                return json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as err:
            detail = err.read().decode("utf-8", errors="replace")
            raise ValueError(
                f"语音合成接口返回 {err.code}：{_explain_error(err.code, detail)}｜实际请求：{endpoint}"
            )
        except (urllib.error.URLError, OSError) as err:
            raise ValueError(f"语音合成请求失败：{err}")

    return _run_io(_do)


def _download(url, path, timeout):
    def _do():
        with urllib.request.urlopen(url, timeout=timeout) as remote, open(path, "wb") as target:
            while True:
                chunk = remote.read(1024 * 256)
                if not chunk:
                    break
                target.write(chunk)

    return _run_io(_do)


def _split_text(text, limit=CHUNK_MAX_CHARS):
    """按句末标点切成不超过 limit 的小段，避免切断句子。"""
    body = str(text or "").strip()
    if len(body) <= limit:
        return [body] if body else []
    pieces, buf = [], ""
    for sentence in re.split(r"(?<=[。！？；!?;\n])", body):
        if not sentence:
            continue
        if len(buf) + len(sentence) <= limit:
            buf += sentence
            continue
        if buf:
            pieces.append(buf.strip())
        while len(sentence) > limit:
            pieces.append(sentence[:limit].strip())
            sentence = sentence[limit:]
        buf = sentence
    if buf.strip():
        pieces.append(buf.strip())
    return [piece for piece in pieces if piece]


def synthesize(text, output_path, api_key, base_url, model=DEFAULT_MODEL, voice=DEFAULT_VOICE,
               timeout=DEFAULT_TIMEOUT):
    """合成语音并写到 output_path，返回音频秒数。"""
    body = str(text or "").strip()
    if not body:
        raise ValueError("合成文本为空。")
    key = str(api_key or "").strip()
    if not key:
        raise ValueError("缺少阿里云 API Key，请先在「配置模型 → 阿里云百炼」中填写。")

    model_name = str(model or DEFAULT_MODEL).strip() or DEFAULT_MODEL
    voice_name = str(voice or DEFAULT_VOICE).strip() or DEFAULT_VOICE
    endpoint = normalize_origin(base_url) + TTS_PATH

    pieces = _split_text(body)
    target_dir = os.path.dirname(os.path.abspath(output_path))
    if target_dir:
        os.makedirs(target_dir, exist_ok=True)

    temp_files = []
    try:
        for index, piece in enumerate(pieces):
            data = _post(endpoint, key, {
                "model": model_name,
                "input": {"text": piece, "voice": voice_name, "language_type": "Chinese"},
            }, timeout)
            audio = ((data or {}).get("output") or {}).get("audio") or {}
            url = str(audio.get("url") or "").strip()
            if not url:
                raise ValueError(f"Qwen-TTS 未返回音频地址：{json.dumps(data, ensure_ascii=False)[:300]}")
            part = f"{output_path}.part{index}.wav"
            _download(url, part, timeout)
            temp_files.append(part)

        # 接口返回的 WAV 头里长度是占位值（流式写出），一律按实际数据重写成标准 WAV，
        # 后续的时长计算、拼接和时间轴才能读到真实长度。
        with wave.open(temp_files[0], "rb") as first:
            params = first.getparams()
        with wave.open(output_path, "wb") as merged:
            merged.setnchannels(params.nchannels)
            merged.setsampwidth(params.sampwidth)
            merged.setframerate(params.framerate)
            frame_size = params.nchannels * params.sampwidth
            for path in temp_files:
                with wave.open(path, "rb") as source:
                    if (source.getnchannels(), source.getsampwidth(), source.getframerate()) !=                             (params.nchannels, params.sampwidth, params.framerate):
                        raise ValueError("Qwen-TTS 各段音频格式不一致。")
                    while True:
                        chunk = source.readframes(65536)
                        if not chunk:
                            break
                        merged.writeframes(chunk[:len(chunk) - len(chunk) % frame_size])
    finally:
        for path in temp_files:
            if os.path.isfile(path):
                try:
                    os.remove(path)
                except OSError:
                    pass

    if not os.path.isfile(output_path) or os.path.getsize(output_path) < 1024:
        raise ValueError("Qwen-TTS 返回的音频文件无效。")
    with wave.open(output_path, "rb") as audio_file:
        return round(audio_file.getnframes() / audio_file.getframerate(), 3)
