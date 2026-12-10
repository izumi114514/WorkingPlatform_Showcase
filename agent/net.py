#!/usr/bin/env python3
"""网络请求：调用模型接口、抓网页、下载文件、阿里云接口地址整理。

从 agent_runtime.py 拆出，逻辑未改。
"""

import html
import json
import re
import urllib.request

from agent.execution import (
    check_execution_cancelled,
    register_cancel_closer,
    run_cancellable_call,
    unregister_cancel_closer,
)


HTTP_TIMEOUT = 25
MODEL_TIMEOUT = 900
WANX_DOWNLOAD_TIMEOUT = 180


USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)


def _http_get_text(url, timeout=HTTP_TIMEOUT, max_bytes=350_000):
    check_execution_cancelled()
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": USER_AGENT,
            "Accept": "text/html,application/xhtml+xml,application/xml,application/json,text/plain,*/*;q=0.8",
            "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
        },
        method="GET",
    )

    def _do_get():
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            tok = register_cancel_closer(resp.close)
            try:
                content_type = resp.headers.get("Content-Type", "")
                raw = resp.read(max_bytes)
                return raw, content_type, resp.status
            finally:
                unregister_cancel_closer(tok)

    raw, content_type, status = run_cancellable_call(_do_get)
    check_execution_cancelled()
    charset = "utf-8"
    m = re.search(r"charset=([\w-]+)", content_type, re.IGNORECASE)
    if m:
        charset = m.group(1)
    try:
        text = raw.decode(charset, errors="replace")
    except LookupError:
        text = raw.decode("utf-8", errors="replace")
    return text, content_type, status


def _html_to_text(raw_html):
    cleaned = re.sub(r"<!--[\s\S]*?-->", " ", raw_html)
    cleaned = re.sub(r"<(script|style|noscript|svg)[^>]*>[\s\S]*?</\1>", " ", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"<(br|p|div|li|tr|h[1-6])[^>]*>", "\n", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"<[^>]+>", " ", cleaned)
    cleaned = html.unescape(cleaned)
    lines = [re.sub(r"[ \t]+", " ", ln).strip() for ln in cleaned.splitlines()]
    lines = [ln for ln in lines if ln]
    return "\n".join(lines)


def _post_json(url, payload, headers=None, timeout=MODEL_TIMEOUT):
    check_execution_cancelled()
    req_headers = {"Content-Type": "application/json"}
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(
        url,
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers=req_headers,
        method="POST",
    )

    def _do_post():
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                tok = register_cancel_closer(resp.close)
                try:
                    data = json.loads(resp.read().decode("utf-8"))
                    return resp.status, data
                finally:
                    unregister_cancel_closer(tok)
        except urllib.error.HTTPError as err:
            err_text = err.read().decode("utf-8", errors="replace")
            try:
                err_json = json.loads(err_text)
            except Exception:
                err_json = {"error": {"message": err_text or str(err)}}
            return err.code, err_json

    status, data = run_cancellable_call(_do_post)
    check_execution_cancelled()
    return status, data


def _normalize_dashscope_origin(base_url):
    """将阿里云百炼 Base URL 统一为协议+域名根路径（去掉 /compatible-mode/v1 或 /api/v1 等后缀）。"""
    raw = str(base_url or "https://dashscope.aliyuncs.com").strip().rstrip("/")
    if not raw:
        return "https://dashscope.aliyuncs.com"
    raw = re.sub(r"/(?:compatible-mode/v\d+|api/v\d+|v\d+)(?:/.*)?$", "", raw, flags=re.I)
    return raw.rstrip("/") or "https://dashscope.aliyuncs.com"


def _normalize_dashscope_openai_base(base_url):
    """阿里云百炼 OpenAI 兼容接口根路径（{origin}/compatible-mode/v1）。"""
    raw = str(base_url or "https://dashscope.aliyuncs.com").strip().rstrip("/")
    if "/compatible-mode/v1" in raw.lower():
        return re.sub(r"/chat/completions$", "", raw, flags=re.I)
    origin = _normalize_dashscope_origin(raw)
    return f"{origin}/compatible-mode/v1"


def _http_get_json_with_headers(url, headers=None, timeout=30):
    check_execution_cancelled()
    req = urllib.request.Request(url, headers=headers or {}, method="GET")

    def _do_get_json():
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                tok = register_cancel_closer(resp.close)
                try:
                    data = json.loads(resp.read().decode("utf-8"))
                    return resp.status, data
                finally:
                    unregister_cancel_closer(tok)
        except urllib.error.HTTPError as err:
            err_text = err.read().decode("utf-8", errors="replace")
            try:
                err_json = json.loads(err_text)
            except Exception:
                err_json = {"message": err_text or str(err)}
            return err.code, err_json

    status, data = run_cancellable_call(_do_get_json)
    check_execution_cancelled()
    return status, data


def _download_binary_file(url, out_path, timeout=WANX_DOWNLOAD_TIMEOUT):
    check_execution_cancelled()
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT}, method="GET")

    def _do_download():
        total_bytes = 0
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            tok = register_cancel_closer(resp.close)
            try:
                with open(out_path, "wb") as fh:
                    while True:
                        check_execution_cancelled()
                        chunk = resp.read(256 * 1024)
                        if not chunk:
                            break
                        fh.write(chunk)
                        total_bytes += len(chunk)
            finally:
                unregister_cancel_closer(tok)
        return total_bytes

    total_bytes = run_cancellable_call(_do_download)
    check_execution_cancelled()
    return total_bytes
