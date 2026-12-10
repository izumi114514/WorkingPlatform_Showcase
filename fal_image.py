"""fal.ai 生图渠道（Z-Image-Turbo 同步 HTTP 接口）。

接口：POST {origin}/fal-ai/z-image/turbo
鉴权：Authorization: Key <FAL_KEY>
按百万像素计费（约 $0.005/MP，1K / 1280×720 约 ¥0.036/张），返回图片 URL 后立即下载落盘。
"""

import json
import os
import re
import urllib.error
import urllib.request

import dashscope_image

DEFAULT_ORIGIN = "https://fal.run"
DEFAULT_MODEL = "fal-ai/z-image/turbo"
DEFAULT_TIMEOUT = 180
DEFAULT_STEPS = 8

_MODEL_PATH_MAP = {
    "fal/z-image-turbo": "fal-ai/z-image/turbo",
    "fal/z-image/turbo": "fal-ai/z-image/turbo",
}


def is_fal_model(model_name):
    text = str(model_name or "").strip()
    if not text:
        return False
    low = text.lower()
    if low.startswith(("fal-ai/", "fal/")):
        return True
    # fal.ai 平台所有模型 endpoint 均采用 owner/model[/variant] 路径格式，阿里云百炼模型不含斜杠
    return "/" in text and not text.startswith(("http://", "https://"))


def normalize_origin(base_url):
    raw = str(base_url or "").strip().rstrip("/")
    if not raw:
        return DEFAULT_ORIGIN
    raw = re.sub(r"/fal-ai/.*$", "", raw, flags=re.I)
    return raw.rstrip("/") or DEFAULT_ORIGIN


def resolve_model_path(model_name):
    text = str(model_name or DEFAULT_MODEL).strip().strip("/")
    if not text:
        return "fal-ai/z-image/turbo"
    low = text.lower()
    if low in _MODEL_PATH_MAP:
        return _MODEL_PATH_MAP[low]
    if low.startswith("fal/"):
        return "fal-ai/" + text[4:].lstrip("/")
    if "/" in text:
        return text
    return "fal-ai/z-image/turbo"


def clean_api_key(api_key):
    key = str(api_key or "").strip()
    key = re.sub(r"^(?:Key|Bearer)\s+", "", key, flags=re.I).strip()
    return key


def _size_to_image_size(norm_size):
    if norm_size and "*" in norm_size:
        w_str, h_str = norm_size.split("*", 1)
        return {"width": int(w_str), "height": int(h_str)}
    return {"width": 1024, "height": 1024}


def _output_format_for_path(output_path):
    ext = os.path.splitext(str(output_path or ""))[1].lower()
    if ext in (".jpg", ".jpeg"):
        return "jpeg"
    if ext == ".webp":
        return "webp"
    return "png"


def _explain_error(status, detail):
    text = str(detail or "")
    raw = text[:400]
    message = raw
    try:
        payload = json.loads(text)
        if isinstance(payload, dict):
            msg = payload.get("detail") or payload.get("message") or payload.get("error")
            if isinstance(msg, list) and msg:
                first = msg[0]
                message = first.get("msg") if isinstance(first, dict) else str(first)
            elif msg:
                message = str(msg)
    except (ValueError, TypeError):
        pass

    hint = ""
    if status == 401:
        hint = "fal.ai API Key 无效或已失效，请检查「配置模型 → fal.ai」里的 API Key。"
    elif status == 402 or "balance" in message.lower() or "exhausted" in message.lower():
        hint = "fal.ai 账户余额不足或已耗尽，请前往 fal.ai 控制台充值后再试。"
    elif status == 403:
        hint = "fal.ai 拒绝访问（HTTP 403），请确认 API Key 权限与账户状态。"
    elif status == 404:
        hint = "fal.ai 模型接口地址不存在，请检查模型名与 API 地址（默认 https://fal.run）。"
    elif status == 422:
        hint = "fal.ai 生图参数校验未通过，请检查画面描述或分辨率设置。"
    elif status == 429:
        hint = "fal.ai 请求过于频繁（触发限流），请稍后重试。"

    return f"{hint}（原文：{raw}）" if hint else raw


def _post(endpoint, api_key, payload, timeout):
    request = urllib.request.Request(
        endpoint,
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers={
            "Authorization": f"Key {api_key}",
            "Content-Type": "application/json",
            "User-Agent": "Workbench-Image/1.0",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            req_id = str(response.headers.get("x-fal-request-id") or "").strip()
            body = json.loads(response.read().decode("utf-8"))
            if isinstance(body, dict) and req_id and not body.get("request_id"):
                body["request_id"] = req_id
            return body
    except urllib.error.HTTPError as err:
        detail = err.read().decode("utf-8", errors="replace")
        raise ValueError(
            f"fal.ai 生图接口返回 {err.code}：{_explain_error(err.code, detail)}｜实际请求：{endpoint}"
        ) from None
    except (urllib.error.URLError, OSError) as err:
        raise ValueError(f"fal.ai 生图请求失败：{err}（请确认本机网络/代理可访问 {DEFAULT_ORIGIN}）") from None


def _extract_image_url(data):
    if not isinstance(data, dict):
        return ""
    images = data.get("images")
    if isinstance(images, list):
        for item in images:
            if isinstance(item, dict):
                url = str(item.get("url") or "").strip()
                if url:
                    return url
    single = data.get("image")
    if isinstance(single, dict):
        url = str(single.get("url") or "").strip()
        if url:
            return url
    return ""


def generate(
    prompt,
    output_path,
    api_key,
    base_url="",
    model=DEFAULT_MODEL,
    size="",
    negative_prompt="",
    prompt_extend=False,
    watermark=False,
    seed=None,
    num_inference_steps=DEFAULT_STEPS,
    timeout=DEFAULT_TIMEOUT,
):
    """调用 fal.ai 同步生图接口并立即下载落盘，返回与 dashscope_image.generate 一致的字典。"""
    body = str(prompt or "").strip()
    if not body:
        raise ValueError("画面描述 prompt 不能为空。")
    key = clean_api_key(api_key)
    if not key:
        raise ValueError("缺少 fal.ai API Key，请先在「配置模型 → fal.ai」中填写。")

    model_name = str(model or DEFAULT_MODEL).strip() or DEFAULT_MODEL
    norm_size = dashscope_image.normalize_size(size)
    image_size = _size_to_image_size(norm_size)
    model_path = resolve_model_path(model_name)
    endpoint = f"{normalize_origin(base_url)}/{model_path}"

    payload = {
        "prompt": body,
        "image_size": image_size,
        "num_images": 1,
        "output_format": _output_format_for_path(output_path),
    }
    if "z-image" in model_path.lower() and num_inference_steps:
        payload["num_inference_steps"] = int(num_inference_steps)
    if seed is not None and not isinstance(seed, bool):
        try:
            seed_int = int(seed)
        except (TypeError, ValueError):
            raise ValueError("seed 必须是 0 到 2147483647 之间的整数。") from None
        if not 0 <= seed_int <= 2147483647:
            raise ValueError("seed 必须在 0 到 2147483647 之间。")
        payload["seed"] = seed_int

    try:
        data = _post(endpoint, key, payload, timeout)
    except ValueError as exc:
        raise ValueError(str(exc).replace(key, "[API Key]")) from None

    image_url = _extract_image_url(data)
    if not image_url:
        detail = json.dumps(data, ensure_ascii=False)[:300]
        raise ValueError(f"fal.ai 生图未返回图片地址：{detail}")

    request_id = str((data or {}).get("request_id") or "").strip()
    try:
        raw_bytes, content_type = dashscope_image._download_bytes(image_url, timeout)
        if len(raw_bytes) < 128:
            raise ValueError("fal.ai 生图返回的图片文件无效或为空。")

        actual_ext = dashscope_image.detect_image_ext(raw_bytes, content_type)
        abs_target = os.path.abspath(output_path)
        root_no_ext, cur_ext = os.path.splitext(abs_target)
        if not cur_ext:
            abs_target = root_no_ext + actual_ext
        target_dir = os.path.dirname(abs_target)
        if target_dir:
            os.makedirs(target_dir, exist_ok=True)
        tmp_path = f"{abs_target}.tmp.{os.getpid()}"
        try:
            with open(tmp_path, "wb") as fh:
                fh.write(raw_bytes)
            os.replace(tmp_path, abs_target)
        finally:
            if os.path.exists(tmp_path):
                try:
                    os.remove(tmp_path)
                except OSError:
                    pass
    except (ValueError, OSError) as exc:
        raise dashscope_image.ImageDownloadError(
            f"fal.ai 生图已成功生成并计费，但下载或保存图片失败：{exc}",
            model=model_name,
            image_url=image_url,
            request_id=request_id,
        ) from None

    return {
        "path": abs_target,
        "bytes": len(raw_bytes),
        "ext": actual_ext,
        "model": model_name,
        "size": norm_size or f"{image_size['width']}*{image_size['height']}",
        "caption": "",
        "request_id": request_id,
    }
