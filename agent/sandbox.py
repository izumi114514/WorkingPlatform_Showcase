#!/usr/bin/env python3
"""沙盒安全：路径不越界、网址安全、Python 代码安全检查、列出产出文件。

从 agent_runtime.py 拆出，逻辑未改。
"""

import ipaddress
import os
import re
import socket
import urllib.request
import xml.etree.ElementTree as ET
import zipfile


REPORT_CHECKPOINT = "报告断点.json"
REPORT_DRAFT = "报告正文.md"
REPORT_DOCX = "报告.docx"
SHOWCASE_DIR = "结果展示"
PROCESS_DIR = "过程资料"


SHOWCASE_EXTS = (
    ".html", ".htm", ".png", ".jpg", ".jpeg", ".svg", ".webp",
    ".pdf", ".docx", ".wav", ".mp3", ".ogg", ".m4a", ".mp4", ".webm", ".mov",
)


def resolve_sandbox_path(sandbox_root, relative_path, allow_root=False):
    raw = str(relative_path or "").strip().replace("\\", "/")
    if not raw or raw in (".", "./"):
        if allow_root:
            return ".", os.path.realpath(sandbox_root)
        raise ValueError("文件路径不能为空")
    if "\x00" in raw or raw.startswith("/") or re.match(r"^[A-Za-z]:", raw):
        raise ValueError("禁止使用绝对路径或磁盘根目录路径，请使用相对于当前任务产出目录的路径")

    parts = [p for p in raw.split("/") if p and p != "."]
    if not parts or any(p == ".." for p in parts):
        raise ValueError("路径包含非法上级跳转（..），已拦截以保护项目沙盒")

    root_real = os.path.realpath(sandbox_root)
    target_real = os.path.realpath(os.path.join(root_real, *parts))
    if target_real != root_real and not target_real.startswith(root_real + os.sep):
        raise ValueError("目标路径超出任务产出沙盒目录，已拒绝访问")

    return "/".join(parts), target_real


def is_safe_public_url(url):
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme not in ("http", "https"):
        return False, "仅允许访问 http:// 或 https:// 协议的公开网址"
    host = (parsed.hostname or "").strip().lower()
    if not host:
        return False, "网址缺少有效主机名"
    if host in ("localhost", "127.0.0.1", "::1", "0.0.0.0") or host.endswith(".local"):
        return False, "禁止访问本机或内网地址"
    try:
        ip = ipaddress.ip_address(host)
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved:
            return False, "禁止访问私有或保留 IP 地址"
    except ValueError:
        try:
            resolved = socket.getaddrinfo(host, None)[0][4][0]
            ip = ipaddress.ip_address(resolved)
            if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved:
                return False, "域名解析为内网或本机地址，已拦截"
        except Exception:
            pass
    return True, ""


_DOUBLE_PARENT_LITERAL_RE = re.compile(
    r"""(['"])(\.\.(?:/|\\\\)\.\.(?:(?:/|\\\\)[^'"]*)?)\1"""
)


def _is_in_sandbox_file_relative(code, match, script_rel):
    """允许位于 过程资料/code/ 等深层目录的脚本通过 __file__ 相对跳回沙盒内（且经 normpath 校验绝不越界）。"""
    if not script_rel:
        return False
    norm_script = str(script_rel).strip().replace("\\", "/")
    script_parts = [p for p in norm_script.split("/") if p and p != "."]
    if len(script_parts) < 3 or any(p == ".." for p in script_parts):
        return False
    # 检查同一行前方是否以 __file__ 为基准拼接路径
    line_start = code.rfind("\n", 0, match.start()) + 1
    prefix = code[line_start:match.start()]
    if "__file__" not in prefix:
        return False
    rel_lit = match.group(2).replace("\\\\", "/").replace("\\", "/")
    script_dir = script_parts[:-1]
    resolved = os.path.normpath("/".join(script_dir + [rel_lit])).replace("\\", "/")
    return resolved != ".." and not resolved.startswith("../") and not resolved.startswith("/")


def scan_python_code_safety(code, script_rel=""):
    patterns = [
        (r"\bwinreg\b|regedit|HKEY_", "检测到修改系统注册表行为"),
        (r"[A-Za-z]:\\\\Windows|[A-Za-z]:/Windows|/etc/passwd|/etc/shadow", "检测到访问系统敏感目录行为"),
        (r"\bshutdown\b|\bformat\s+[A-Za-z]:|\brm\s+-rf\s+/", "检测到系统高危破坏命令"),
    ]
    for pat, reason in patterns:
        if re.search(pat, code, re.IGNORECASE):
            return False, reason
    for match in _DOUBLE_PARENT_LITERAL_RE.finditer(code):
        if not _is_in_sandbox_file_relative(code, match, script_rel):
            return False, "检测到跨目录向上越出沙盒路径"
    return True, ""


def list_sandbox_files(sandbox_root):
    root_real = os.path.realpath(sandbox_root)
    result = []
    for cur_dir, dirnames, filenames in os.walk(root_real):
        dirnames[:] = sorted([d for d in dirnames if not d.startswith(".") and d != "__pycache__"])
        for fn in sorted(filenames):
            if fn.startswith("."):
                continue
            full = os.path.join(cur_dir, fn)
            rel = os.path.relpath(full, root_real).replace("\\", "/")
            try:
                size = os.path.getsize(full)
            except OSError:
                size = 0
            result.append({"path": rel, "size": size})
    return result


def _sanitize_image_stem(title):
    raw = str(title or "").strip()
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "_", raw)
    cleaned = re.sub(r"\s+", "_", cleaned).strip("._ ")
    if not cleaned or cleaned in (".", ".."):
        return "generated_image"
    return cleaned[:40]


def _extract_docx_text(full_path):
    """使用 Python 标准库从 .docx 的 word/document.xml 中提取可读纯文本段落（零第三方依赖）。"""
    try:
        with zipfile.ZipFile(full_path) as doc:
            if doc.getinfo("word/document.xml").file_size > 8 * 1024 * 1024:
                return ""
            with doc.open("word/document.xml") as source:
                root = ET.parse(source).getroot()
    except (OSError, KeyError, ValueError, RuntimeError, zipfile.BadZipFile, ET.ParseError):
        return ""

    paragraphs = []
    for p in root.iter():
        if not p.tag.endswith("}p"):
            continue
        parts = []
        for node in p.iter():
            tag = node.tag
            if tag.endswith("}t") and node.text:
                parts.append(node.text)
            elif tag.endswith("}br"):
                parts.append("\n")
            elif tag.endswith("}tab"):
                parts.append(" ")
        line = "".join(parts).strip()
        if line:
            paragraphs.append(line)
    return "\n\n".join(paragraphs).strip()
