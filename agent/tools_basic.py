#!/usr/bin/env python3
"""通用工具：联网搜索、抓网页、读写文件、导出 Word、运行 Python。

从 agent_runtime.py 拆出，逻辑未改。
"""

import datetime
import email.utils
import html
import os
import re
import subprocess
import sys
import tempfile
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from report_docx import write_report_docx

from agent.execution import BEIJING_TZ, _run_execution_process, beijing_time_context
from agent.sandbox import PROCESS_DIR, REPORT_DOCX, SHOWCASE_DIR, _extract_docx_text, is_safe_public_url, list_sandbox_files, resolve_sandbox_path, scan_python_code_safety
from agent.net import HTTP_TIMEOUT, _html_to_text, _http_get_text
from agent.delivery import showcase_file_problem, text_delivery_problem


_FRESHNESS_ALIASES = {
    "": "any",
    "any": "any",
    "all": "any",
    "today": "today",
    "今日": "today",
    "今天": "today",
    "当天": "today",
    "本日": "today",
    "day": "day",
    "1d": "day",
    "24h": "day",
    "week": "week",
    "7d": "week",
    "month": "month",
    "30d": "month",
}
_TODAY_QUERY_RE = re.compile(r"今日|今天|当天|本日")


def _normalize_search_freshness(raw_freshness, query=""):
    raw = str(raw_freshness or "").strip().lower()
    if raw in _FRESHNESS_ALIASES:
        norm = _FRESHNESS_ALIASES[raw]
    else:
        norm = "any"
    if not raw and _TODAY_QUERY_RE.search(str(query or "")):
        return "today"
    return norm


def _parse_pub_date_beijing(raw_text):
    """将 RSS/网页发布时间统一解析并换算为北京时间（UTC+8）。"""
    text = str(raw_text or "").strip()
    if not text:
        return None, "", ""
    dt = None
    try:
        dt = email.utils.parsedate_to_datetime(text)
    except (TypeError, ValueError, IndexError):
        dt = None
    if dt is None:
        iso_candidate = text[:-1] + "+00:00" if text.endswith(("Z", "z")) else text
        try:
            dt = datetime.datetime.fromisoformat(iso_candidate)
        except ValueError:
            m = re.match(r"^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$", text)
            if m:
                y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
                hh = int(m.group(4) or 0)
                mm = int(m.group(5) or 0)
                ss = int(m.group(6) or 0)
                try:
                    dt = datetime.datetime(y, mo, d, hh, mm, ss, tzinfo=BEIJING_TZ)
                except ValueError:
                    dt = None
    if dt is None:
        return None, "", ""
    dt_bj = dt.astimezone(BEIJING_TZ) if dt.tzinfo else dt.replace(tzinfo=BEIJING_TZ)
    return dt_bj, dt_bj.strftime("%Y-%m-%d %H:%M:%S +08:00"), dt_bj.strftime("%Y-%m-%d")


def _unwrap_bing_news_link(link):
    raw = str(link or "").strip()
    if "bing.com/news/apiclick.aspx" in raw.lower():
        try:
            qs = urllib.parse.parse_qs(urllib.parse.urlsplit(raw).query)
            target = (qs.get("url") or [""])[0].strip()
            if target.startswith(("http://", "https://")):
                return target
        except Exception:
            pass
    return raw


def _extract_rss_item_meta(item):
    title = (item.findtext("title") or "").strip()
    link = _unwrap_bing_news_link(item.findtext("link") or "")
    desc = _html_to_text(item.findtext("description") or "")
    pub_raw = (item.findtext("pubDate") or "").strip()
    source = ""
    for child in list(item):
        tag = str(child.tag or "")
        local = tag.rsplit("}", 1)[-1].lower()
        val = (child.text or "").strip()
        if not val:
            continue
        if not pub_raw and local in ("pubdate", "date", "published", "updated"):
            pub_raw = val
        elif not source and local == "source":
            source = val
    return {
        "title": title,
        "url": link,
        "snippet": desc[:320],
        "source": source,
        "rawPubDate": pub_raw,
    }


def _fetch_bing_rss(url, limit):
    xml_text, _, _ = _http_get_text(url, timeout=18, max_bytes=250_000)
    root = ET.fromstring(xml_text)
    items = []
    for item in root.findall(".//item")[:limit]:
        meta = _extract_rss_item_meta(item)
        if meta["title"] or meta["url"]:
            items.append(meta)
    return items


def tool_web_search(args):
    query = str(args.get("query") or "").strip()
    if not query:
        return {"ok": False, "error": "搜索关键词 query 不能为空"}
    max_results = max(1, min(10, int(args.get("max_results") or 6)))
    freshness = _normalize_search_freshness(args.get("freshness"), query=query)
    use_news = bool(args.get("news")) or freshness == "today"
    time_ctx = beijing_time_context()
    today_bj = time_ctx["today"]
    now_bj = time_ctx["now"]

    raw_items = []
    errors = []
    engine_used = ""
    raw_limit = max(max_results * 3, 20) if freshness != "any" else max_results
    quoted_q = urllib.parse.quote(query)

    # 引擎 1：Bing News RSS（新闻模式或 freshness=today 优先，自带精确 pubDate 与来源媒体）
    if use_news:
        news_intervals = {"today": "7", "day": "7", "week": "8", "month": "9"}
        news_urls = []
        if freshness in news_intervals:
            interval = news_intervals[freshness]
            news_urls.append(f"https://cn.bing.com/news/search?q={quoted_q}&format=rss&qft=interval%3d%22{interval}%22")
        news_urls.append(f"https://cn.bing.com/news/search?q={quoted_q}&format=rss")
        for url in news_urls:
            try:
                fetched = _fetch_bing_rss(url, raw_limit)
                if fetched:
                    raw_items = fetched
                    engine_used = "bing_news_rss"
                    break
            except Exception as exc:
                errors.append(f"BingNews: {exc}")

    # 引擎 2：Bing 网页 RSS（国内与海外均可稳定访问，结构干净）
    if not raw_items:
        web_filters = {"today": "ez1", "day": "ez1", "week": "ez2", "month": "ez3"}
        web_urls = []
        if freshness in web_filters:
            ez = web_filters[freshness]
            web_urls.append(f"https://cn.bing.com/search?format=rss&q={quoted_q}&filters=ex1%3a%22{ez}%22")
        web_urls.append(f"https://cn.bing.com/search?format=rss&q={quoted_q}")
        for url in web_urls:
            try:
                fetched = _fetch_bing_rss(url, raw_limit)
                if fetched:
                    raw_items = fetched
                    engine_used = "bing_rss"
                    break
            except Exception as exc:
                errors.append(f"Bing: {exc}")

    # 引擎 3：DuckDuckGo HTML 兜底
    if not raw_items:
        try:
            ddg_df = {"today": "d", "day": "d", "week": "w", "month": "m"}.get(freshness, "")
            ddg_url = f"https://html.duckduckgo.com/html/?q={quoted_q}" + (f"&df={ddg_df}" if ddg_df else "")
            raw_html, _, _ = _http_get_text(ddg_url, timeout=18, max_bytes=250_000)
            blocks = re.findall(
                r'<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)</a>',
                raw_html,
                flags=re.IGNORECASE,
            )
            snippets = re.findall(
                r'<a[^>]+class="result__snippet"[^>]*>([\s\S]*?)</a>|<div[^>]+class="result__snippet"[^>]*>([\s\S]*?)</div>',
                raw_html,
                flags=re.IGNORECASE,
            )
            for idx, (href, raw_title) in enumerate(blocks[:raw_limit]):
                real_url = html.unescape(href)
                m = re.search(r"uddg=([^&]+)", real_url)
                if m:
                    real_url = urllib.parse.unquote(m.group(1))
                snip = ""
                if idx < len(snippets):
                    snip = _html_to_text(snippets[idx][0] or snippets[idx][1] or "")
                raw_items.append({
                    "title": _html_to_text(raw_title),
                    "url": real_url,
                    "snippet": snip[:320],
                    "source": "",
                    "rawPubDate": "",
                })
            if raw_items:
                engine_used = "duckduckgo"
        except Exception as exc:
            errors.append(f"DDG: {exc}")

    if not raw_items:
        return {
            "ok": False,
            "query": query,
            "freshness": freshness,
            "beijingNow": time_ctx["nowStr"],
            "beijingToday": today_bj,
            "timezone": "UTC+8",
            "results": [],
            "error": "未检索到结果或网络受限：" + "; ".join(errors),
        }

    verified_results = []
    unverified_results = []
    filtered_out = 0
    max_age_sec = {"day": 86400, "week": 7 * 86400, "month": 30 * 86400}.get(freshness)

    for raw in raw_items:
        dt_bj, pub_at, pub_date = _parse_pub_date_beijing(raw.get("rawPubDate"))
        if dt_bj is not None:
            is_today = pub_date == today_bj
            if freshness == "today" and not is_today:
                filtered_out += 1
                continue
            if max_age_sec is not None and (now_bj - dt_bj).total_seconds() > max_age_sec:
                filtered_out += 1
                continue
            item_out = {
                "title": raw["title"],
                "url": raw["url"],
                "snippet": raw["snippet"],
                "publishedAt": pub_at,
                "publishedDate": pub_date,
                "isTodayBeijing": is_today,
                "dateVerified": True,
            }
            if raw.get("source"):
                item_out["source"] = raw["source"]
            verified_results.append(item_out)
        else:
            item_out = {
                "title": raw["title"],
                "url": raw["url"],
                "snippet": raw["snippet"],
                "publishedAt": "",
                "publishedDate": "",
                "isTodayBeijing": None,
                "dateVerified": False,
            }
            if raw.get("source"):
                item_out["source"] = raw["source"]
            if freshness == "today":
                item_out["dateNote"] = f"未提供发布时间，采用前必须用 fetch_url 核实原文发布日期是否为北京时间 {today_bj}"
            unverified_results.append(item_out)

    note = ""
    if freshness == "today":
        if verified_results:
            results = verified_results[:max_results]
        elif filtered_out > 0:
            results = []
            note = (
                f"检索到的 {filtered_out} 条带时间戳结果发布时间均非北京时间今日（{today_bj}），"
                "已按严格自然日规则全部过滤。请调整关键词，或用 fetch_url 直接抓取权威信源核实当日新闻。"
            )
        else:
            results = unverified_results[:max_results]
            note = (
                f"当前搜索引擎未返回发布时间字段；采用以下条目作为今日（北京时间 {today_bj}）新闻前，"
                "必须通过 fetch_url 打开原文核实发布日期。"
            )
    else:
        results = (verified_results + unverified_results)[:max_results]

    res = {
        "ok": True,
        "query": query,
        "engine": engine_used,
        "freshness": freshness,
        "beijingNow": time_ctx["nowStr"],
        "beijingToday": today_bj,
        "timezone": "UTC+8",
        "count": len(results),
        "filteredOutCount": filtered_out,
        "results": results,
    }
    if note:
        res["note"] = note
    return res


def tool_fetch_url(args):
    url = str(args.get("url") or "").strip()
    if not url:
        return {"ok": False, "error": "url 不能为空"}
    safe, reason = is_safe_public_url(url)
    if not safe:
        return {"ok": False, "error": reason}

    max_chars = max(1000, min(24000, int(args.get("max_chars") or 12000)))
    try:
        text, content_type, status = _http_get_text(url, timeout=HTTP_TIMEOUT, max_bytes=400_000)
        if "html" in content_type.lower():
            text = _html_to_text(text)
        truncated = len(text) > max_chars
        return {
            "ok": True,
            "status": status,
            "url": url,
            "contentType": content_type,
            "truncated": truncated,
            "content": text[:max_chars],
        }
    except Exception as exc:
        return {"ok": False, "url": url, "error": f"抓取失败: {exc}"}


def tool_write_file(args, sandbox_root):
    rel_path = args.get("relative_path") or args.get("path") or ""
    content = args.get("content")
    if content is None:
        return {"ok": False, "error": "content 不能为空"}
    try:
        clean_rel, abs_path = resolve_sandbox_path(sandbox_root, rel_path)
        if clean_rel.startswith(f"{PROCESS_DIR}/inputs/"):
            return {"ok": False, "error": "输入快照不可用 write_file 修改。请另存到过程资料。"}
        os.makedirs(os.path.dirname(abs_path), exist_ok=True)
        text = str(content)
        with open(abs_path, "w", encoding="utf-8") as fh:
            fh.write(text)
        return {
            "ok": True,
            "path": clean_rel,
            "bytes": len(text.encode("utf-8")),
            "message": f"已成功写入文件 {clean_rel}",
        }
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


def tool_read_file(args, sandbox_root):
    rel_path = args.get("relative_path") or args.get("path") or ""
    max_chars = max(500, min(24000, int(args.get("max_chars") or 12000)))
    try:
        clean_rel, abs_path = resolve_sandbox_path(sandbox_root, rel_path)
        if not os.path.isfile(abs_path):
            return {"ok": False, "error": f"文件不存在: {clean_rel}"}
        if abs_path.lower().endswith(".docx"):
            data = _extract_docx_text(abs_path)
            if not data:
                return {"ok": False, "error": f"无法读取 Word 正文：{clean_rel}"}
        else:
            with open(abs_path, "r", encoding="utf-8-sig", errors="replace") as fh:
                data = fh.read(max_chars + 1)
        return {
            "ok": True,
            "path": clean_rel,
            "truncated": len(data) > max_chars,
            "content": data[:max_chars],
        }
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


def tool_list_files(args, sandbox_root):
    rel_path = args.get("relative_path") or "."
    try:
        _, abs_path = resolve_sandbox_path(sandbox_root, rel_path, allow_root=True)
        if not os.path.isdir(abs_path):
            return {"ok": False, "error": "指定目录不存在"}
        files = list_sandbox_files(abs_path)
        return {"ok": True, "count": len(files), "files": files}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


def _resolve_docx_target(sandbox_root, filename):
    raw = str(filename or "").strip().replace("\\", "/")
    if not raw or raw in (".", "./"):
        raw = REPORT_DOCX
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
        safe_parts = [REPORT_DOCX]
    if safe_parts[0] != SHOWCASE_DIR:
        safe_parts = [SHOWCASE_DIR] + safe_parts
    if not safe_parts[-1].lower().endswith(".docx"):
        safe_parts[-1] = f"{safe_parts[-1]}.docx"
    return resolve_sandbox_path(sandbox_root, "/".join(safe_parts))


def tool_export_word_docx(args, sandbox_root):
    raw_name = args.get("filename") or args.get("relative_path") or args.get("path") or ""
    source_md = str(args.get("source_md") or args.get("source_path") or "").strip()
    markdown = args.get("markdown")
    if markdown is None:
        markdown = args.get("content")
    body = str(markdown or "").strip()

    try:
        clean_rel, abs_path = _resolve_docx_target(sandbox_root, raw_name)
    except Exception as exc:
        return {"ok": False, "error": str(exc)}

    used_source_md = ""
    if not body and source_md:
        try:
            src_rel, src_abs = resolve_sandbox_path(sandbox_root, source_md)
            if not os.path.isfile(src_abs):
                return {"ok": False, "error": f"源 Markdown 文件不存在: {src_rel}"}
            with open(src_abs, "r", encoding="utf-8-sig", errors="replace") as fh:
                body = fh.read().strip()
            used_source_md = src_rel
        except Exception as exc:
            return {"ok": False, "error": f"读取源 Markdown 失败: {exc}"}

    if not body:
        return {"ok": False, "error": "导出 Word 失败：请提供 markdown 正文内容，或提供已写入沙盒的 source_md 路径"}

    problem = text_delivery_problem(body)
    if problem:
        return {"ok": False, "error": f"正文未通过校验：{problem}"}

    stem = os.path.splitext(os.path.basename(abs_path))[0]
    title = str(args.get("title") or "").strip() or stem
    font_cn = str(args.get("font_cn") or args.get("font") or "Microsoft YaHei").strip() or "Microsoft YaHei"
    font_ascii = str(args.get("font_ascii") or "Times New Roman").strip() or "Times New Roman"

    process_dir = os.path.join(sandbox_root, PROCESS_DIR)
    os.makedirs(process_dir, exist_ok=True)
    os.makedirs(os.path.dirname(abs_path), exist_ok=True)

    try:
        if not used_source_md:
            drafts_dir = os.path.join(process_dir, "word_drafts")
            os.makedirs(drafts_dir, exist_ok=True)
            with open(os.path.join(drafts_dir, f"{stem}.md"), "w", encoding="utf-8") as fh:
                fh.write(body + "\n")

        with tempfile.TemporaryDirectory(dir=process_dir, prefix=".word-") as temp:
            draft_path = os.path.join(temp, os.path.basename(abs_path))
            write_report_docx(draft_path, title, body, font_cn=font_cn, font_ascii=font_ascii)
            file_size = os.path.getsize(draft_path)
            issue = showcase_file_problem(draft_path, os.path.basename(abs_path), file_size)
            if issue:
                return {"ok": False, "error": f"生成的 Word 校验未通过：{issue}"}
            os.replace(draft_path, abs_path)

        return {
            "ok": True,
            "path": clean_rel,
            "bytes": os.path.getsize(abs_path),
            "title": title,
            "fontCn": font_cn,
            "message": f"已成功导出 Word 文档 {clean_rel}（{os.path.getsize(abs_path)} 字节）并校验通过",
        }
    except Exception as exc:
        return {"ok": False, "error": f"Word 导出失败: {exc}"}


def tool_run_python(args, sandbox_root):
    code = str(args.get("code") or "")
    if not code.strip():
        return {"ok": False, "error": "Python 代码不能为空"}

    script_name = str(args.get("script_name") or f"{PROCESS_DIR}/code/run_script.py").strip()
    if not script_name.endswith(".py"):
        script_name += ".py"

    safe, reason = scan_python_code_safety(code, script_rel=script_name)
    if not safe:
        return {
            "ok": False,
            "sandboxViolation": True,
            "error": f"安全红线拦截（{reason}）：禁止在沙盒外执行危险操作，如有确切需求请提交 approval_request 审批。",
        }

    timeout_sec = max(5, min(45, int(args.get("timeout_sec") or 30)))

    try:
        clean_rel, abs_script = resolve_sandbox_path(sandbox_root, script_name)
        os.makedirs(os.path.dirname(abs_script), exist_ok=True)
        with open(abs_script, "w", encoding="utf-8") as fh:
            fh.write(code)

        env = os.environ.copy()
        env["PYTHONIOENCODING"] = "utf-8"
        env["PYTHONUTF8"] = "1"

        proc = _run_execution_process(
            [sys.executable, abs_script],
            cwd=sandbox_root,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout_sec,
            env=env,
        )
        return {
            "ok": proc.returncode == 0,
            "script": clean_rel,
            "returncode": proc.returncode,
            "stdout": (proc.stdout or "")[:8000],
            "stderr": (proc.stderr or "")[:4000],
            "filesInWorkspace": [f["path"] for f in list_sandbox_files(sandbox_root)],
        }
    except subprocess.TimeoutExpired:
        return {"ok": False, "error": f"Python 脚本执行超时（超过 {timeout_sec} 秒已终止）"}
    except Exception as exc:
        return {"ok": False, "error": f"Python 脚本运行失败: {exc}"}
