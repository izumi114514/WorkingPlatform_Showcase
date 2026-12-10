"""阿里云百炼多模态生图（Qwen-Image 3.0 / Z-Image / Wan2.6+ 等同步 HTTP 接口）。

接口：POST {origin}/api/v1/services/aigc/multimodal-generation/generation
返回图片 URL（24 小时有效），本模块立即下载并落盘到本地路径。
"""

import json
import os
import re
import urllib.error
import urllib.request

DEFAULT_MODEL = "qwen-image-3.0"
DEFAULT_TIMEOUT = 180
IMAGE_PATH = "/api/v1/services/aigc/multimodal-generation/generation"
MIN_PIXELS = 512 * 512
MAX_PIXELS = 2048 * 2048


class ImageDownloadError(ValueError):
    """云端生图接口已成功返回图片地址（已产生计费），但后续下载或本地落盘失败。"""

    def __init__(self, message, *, model="", image_url="", request_id=""):
        super().__init__(message)
        self.billed = True
        self.model = str(model or "")
        self.image_url = str(image_url or "")
        self.request_id = str(request_id or "")


def normalize_origin(base_url):
    raw = str(base_url or "").strip().rstrip("/")
    if not raw:
        return "https://dashscope.aliyuncs.com"
    raw = re.sub(r"/(?:compatible-mode/v\d+|api/v\d+|api-ws/v\d+)(?:/.*)?$", "", raw, flags=re.I)
    return raw.rstrip("/") or "https://dashscope.aliyuncs.com"


def normalize_size(size):
    raw = str(size or "").strip()
    if not raw:
        return ""
    match = re.fullmatch(r"(\d{3,4})\s*[*xX×]\s*(\d{3,4})", raw)
    if not match:
        raise ValueError(f"图片分辨率「{raw}」格式无效，请使用「宽*高」格式，例如 1280*720 或 1024*1024。")
    width, height = int(match.group(1)), int(match.group(2))
    pixels = width * height
    if pixels < MIN_PIXELS or pixels > MAX_PIXELS:
        raise ValueError(
            f"图片分辨率 {width}*{height} 超出范围（总像素需在 512*512 至 2048*2048 之间）。"
        )
    return f"{width}*{height}"


def detect_image_ext(raw_bytes, content_type=""):
    head = raw_bytes[:16] if isinstance(raw_bytes, (bytes, bytearray)) else b""
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png"
    if head.startswith(b"\xff\xd8\xff"):
        return ".jpg"
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return ".webp"
    if head.startswith((b"GIF87a", b"GIF89a")):
        return ".gif"
    mt = str(content_type or "").lower().split(";", 1)[0].strip()
    if mt in ("image/jpeg", "image/jpg"):
        return ".jpg"
    if mt == "image/webp":
        return ".webp"
    if mt == "image/gif":
        return ".gif"
    return ".png"


def _explain_error(status, detail):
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
        hint = (
            "该 API Key 无权访问当前工作空间端点：请确认 Key 是在同一个业务空间创建的，"
            "且该空间已开通 Qwen-Image；也可以把 DashScope 原生地址改为 https://dashscope.aliyuncs.com 再试。"
        )
    elif status == 401 or "InvalidApiKey" in code:
        hint = "API Key 无效或已失效，请重新复制「配置模型 → 阿里云百炼」里的 Key。"
    elif "Unpurchased" in code or "AccessDenied" in code or "Forbidden" in code:
        hint = "该生图模型尚未在百炼控制台开通，请先在「模型广场」开通后再试。"
    elif "DataInspectionFailed" in code or "Inappropriate" in message:
        hint = "提示词或生成画面未通过内容安全审核，请调整画面描述后重试。"
    elif status == 404:
        hint = "接口地址或模型名不存在，请检查 DashScope 原生地址与模型名（如 qwen-image-3.0）。"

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
                f"生图接口返回 {err.code}：{_explain_error(err.code, detail)}｜实际请求：{endpoint}"
            ) from None
        except (urllib.error.URLError, OSError) as err:
            raise ValueError(f"生图请求失败：{err}") from None

    return _run_io(_do)


def _download_bytes(url, timeout):
    req = urllib.request.Request(url, headers={"User-Agent": "Workbench-Image/1.0"})

    def _do():
        try:
            with urllib.request.urlopen(req, timeout=timeout) as remote:
                content_type = remote.headers.get("Content-Type", "")
                chunks = []
                total = 0
                max_bytes = 30 * 1024 * 1024
                while True:
                    chunk = remote.read(1024 * 256)
                    if not chunk:
                        break
                    total += len(chunk)
                    if total > max_bytes:
                        raise ValueError("返回图片体积超过 30MB 上限。")
                    chunks.append(chunk)
                return b"".join(chunks), content_type
        except urllib.error.HTTPError as err:
            raise ValueError(f"下载生成图片失败（HTTP {err.code}）。") from None
        except (urllib.error.URLError, OSError) as err:
            raise ValueError(f"下载生成图片失败：{err}") from None

    return _run_io(_do)


def _extract_images_and_text(data):
    urls = []
    texts = []
    output = (data or {}).get("output") or {}
    choices = output.get("choices")
    if isinstance(choices, list):
        for choice in choices:
            if not isinstance(choice, dict):
                continue
            message = choice.get("message") or {}
            content = message.get("content")
            if isinstance(content, list):
                for part in content:
                    if not isinstance(part, dict):
                        continue
                    img = str(part.get("image") or "").strip()
                    if img:
                        urls.append(img)
                    txt = str(part.get("text") or "").strip()
                    if txt:
                        texts.append(txt)
            elif isinstance(content, str) and content.strip():
                texts.append(content.strip())
    results = output.get("results")
    if not urls and isinstance(results, list):
        for item in results:
            if isinstance(item, dict):
                img = str(item.get("url") or item.get("image") or "").strip()
                if img:
                    urls.append(img)
    return urls, "\n".join(texts).strip()


def generate(
    prompt,
    output_path,
    api_key,
    base_url="",
    model=DEFAULT_MODEL,
    size="",
    negative_prompt="",
    prompt_extend=True,
    watermark=False,
    seed=None,
    ref_images=None,
    timeout=DEFAULT_TIMEOUT,
):
    """调用阿里云百炼多模态生图并立即下载落盘，返回落盘信息字典。"""
    body = str(prompt or "").strip()
    if not body:
        raise ValueError("画面描述 prompt 不能为空。")
    key = str(api_key or "").strip()
    if not key:
        raise ValueError("缺少阿里云 API Key，请先在「配置模型 → 阿里云百炼」中填写。")

    model_name = str(model or DEFAULT_MODEL).strip() or DEFAULT_MODEL
    norm_size = normalize_size(size)
    endpoint = normalize_origin(base_url) + IMAGE_PATH

    content_parts = []
    for ref in ref_images or ():
        ref_str = str(ref or "").strip()
        if ref_str:
            content_parts.append({"image": ref_str})
    content_parts.append({"text": body})

    params = {
        "prompt_extend": bool(prompt_extend),
        "watermark": bool(watermark),
    }
    if norm_size:
        params["size"] = norm_size
    neg = str(negative_prompt or "").strip()
    if neg:
        params["negative_prompt"] = neg[:500]
    if seed is not None and not isinstance(seed, bool):
        try:
            seed_int = int(seed)
        except (TypeError, ValueError):
            raise ValueError("seed 必须是 0 到 2147483647 之间的整数。") from None
        if not 0 <= seed_int <= 2147483647:
            raise ValueError("seed 必须在 0 到 2147483647 之间。")
        params["seed"] = seed_int

    payload = {
        "model": model_name,
        "input": {
            "messages": [
                {
                    "role": "user",
                    "content": content_parts,
                }
            ]
        },
        "parameters": params,
    }

    try:
        data = _post(endpoint, key, payload, timeout)
    except ValueError as exc:
        raise ValueError(str(exc).replace(key, "[API Key]")) from None

    urls, caption = _extract_images_and_text(data)
    if not urls:
        code = str((data or {}).get("code") or "")
        msg = str((data or {}).get("message") or "")
        detail = f"{code}: {msg}".strip(": ") or json.dumps(data, ensure_ascii=False)[:300]
        raise ValueError(f"百炼生图未返回图片地址：{detail}")

    request_id = str((data or {}).get("request_id") or "").strip()
    try:
        raw_bytes, content_type = _download_bytes(urls[0], timeout)
        if len(raw_bytes) < 128:
            raise ValueError("百炼生图返回的图片文件无效或为空。")

        actual_ext = detect_image_ext(raw_bytes, content_type)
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
        raise ImageDownloadError(
            f"生图接口已成功生成并计费，但下载或保存图片失败：{exc}",
            model=model_name,
            image_url=urls[0],
            request_id=request_id,
        ) from None

    return {
        "path": abs_target,
        "bytes": len(raw_bytes),
        "ext": actual_ext,
        "model": model_name,
        "size": norm_size,
        "caption": caption,
        "request_id": request_id,
    }
