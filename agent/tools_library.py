#!/usr/bin/env python3
"""往期查重工具：对比项目库里今天之前最近几天的稿件，找出今天候选新闻中与往期重复的条目。

- 只在步骤绑定了项目库（libraryCheck）时开放给模型；项目路径由本地服务按账号登记的项目解析，模型拿不到也改不了。
- 只读：只扫描 <项目>/<YYYY-MM-DD>/<子文件夹>/ 下的 .md / .txt / .docx，今天及以后的日期文件夹不算往期。
- 工具只给判断依据：链接相同判为「重复」，标题、要点相近判为「疑似」；是否剔除由模型逐条决定。
"""

import contextlib
import datetime
import os
import re
from pathlib import Path, PureWindowsPath
from urllib.parse import parse_qsl, urlencode, urlsplit

from agent.execution import _execution, beijing_now
from agent.sandbox import _extract_docx_text, resolve_sandbox_path

PROJECTS_KEY = "workbench_projects_v1"
DAYS_DEFAULT = 2
DAYS_MAX = 14
MIN_LOOKBACK_DAYS = 7
TEXT_EXTS = (".md", ".txt", ".docx")
MAX_FILES_PER_DAY = 30
MAX_FILE_BYTES = 3 * 1024 * 1024
MAX_CANDIDATES = 40
MAX_MATCHES = 3
SUSPECT_SCORE = 0.35  # 偏宽：疑似条目还要 AI 判断，漏掉比多看一眼代价大
DATE_DIR_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
ITEM_RE = re.compile(
    r"^(?:#{1,6}\s*)?(?:\*\*)?\s*(?:第\s*)?(\d{1,2}|[一二三四五六七八九十]{1,3})\s*条?\s*[｜|、.．:：)）]\s*(.+)$"
)
HEADING_RE = re.compile(r"^(#{2,6})\s+(.+)$")
# 文末的信源 / 核验说明小节：标题里有「信源说明」「抓取与核验说明」或以「来源」「参考资料」开头
SOURCE_HEAD_RE = re.compile(
    r"(信源|来源|出处|核验|检索|抓取)[^｜|]{0,8}说明|^(信源|来源|参考资料|参考来源|参考链接|sources?|references?)(\s|$|[:：])",
    re.I,
)
SOURCE_LINE_RE = re.compile(r"^(?:[-*]\s*)?(\d{1,2})\s*[.、．)）]\s*(.*)$")
URL_RE = re.compile(r"https?://[^\s<>()（）\"'，。；、\]【】]+", re.I)
CN_NUMS = {"一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9, "十": 10}
TRACKING_PARAMS = re.compile(r"^(utm_.*|spm|from|source|share.*|ref|fbclid|gclid|mc_.*)$", re.I)
# 新闻标题里到处都是、不说明是同一件事的词
STOP_GRAMS = {
    "中国", "美国", "全球", "市场", "宣布", "发布", "首次", "公司", "企业", "经济", "科技", "增长", "下跌", "上涨",
    "同比", "环比", "亿元", "美元", "万亿", "亿美", "今日", "今天", "明年", "今年", "报道", "消息", "表示", "数据",
    "国内", "国际", "行业", "预计", "或将", "据报", "最新", "进一", "一步", "提高", "推出", "计划",
}


class LibraryCheckError(ValueError):
    pass


# -------------------- 绑定解析（本地服务调用） --------------------

def resolve_library_check(task, projects, app_root):
    """把步骤上的 libraryCheck 绑定解析成本次执行的查重设置；未绑定返回 None，绑定失效时带 error。"""
    raw = (task or {}).get("libraryCheck") if isinstance(task, dict) else None
    if not isinstance(raw, dict) or not str(raw.get("projectId") or "").strip():
        return None
    project_id = str(raw.get("projectId")).strip()
    try:
        days = int(raw.get("days") or DAYS_DEFAULT)
    except (TypeError, ValueError):
        days = DAYS_DEFAULT
    days = max(1, min(DAYS_MAX, days))
    step_title = str(task.get("runTitle") or task.get("title") or "").strip()
    folder = str(raw.get("folder") or "").strip() or _segment(step_title)
    project = next((p for p in (projects or []) if isinstance(p, dict) and p.get("id") == project_id), None)
    ctx = {"projectName": "", "root": "", "folder": folder, "days": days, "error": ""}
    if not project:
        ctx["error"] = "步骤绑定的往期查重项目库已不存在，请在步骤设置里重新选择项目库。"
        return ctx
    ctx["projectName"] = str(project.get("name") or "").strip() or Path(str(project.get("path") or "")).name
    try:
        ctx["root"] = str(_project_root(project.get("path"), app_root))
        _folder_parts(folder)
    except LibraryCheckError as exc:
        ctx["error"] = f"往期查重项目库「{ctx['projectName']}」不可用：{exc}"
    return ctx


def _segment(name):
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "_", str(name or "")).strip(" .")[:60].rstrip(" .")
    if name and PureWindowsPath(name).is_reserved():
        name = "_" + name
    return name


def _project_root(raw, app_root):
    if not isinstance(raw, str) or not raw.strip() or not Path(raw.strip()).is_absolute():
        raise LibraryCheckError("项目路径无效")
    root = Path(raw.strip()).resolve()
    if not root.is_dir():
        raise LibraryCheckError("找不到项目文件夹")
    if app_root and root.is_relative_to(Path(app_root).resolve()):
        raise LibraryCheckError("项目文件夹不能放在工作台安装目录内")
    return root


def _folder_parts(folder):
    if not folder:
        return []
    if re.search(r'[:\x00-\x1f]', folder):
        raise LibraryCheckError("子文件夹名称无效")
    parts = [p for p in re.split(r"[\\/]+", folder) if p]
    if any(p in (".", "..") or p.rstrip(" .") != p for p in parts):
        raise LibraryCheckError("子文件夹名称无效")
    return parts


@contextlib.contextmanager
def _library_check(ctx):
    prior = getattr(_execution, "library_check", None)
    _execution.library_check = dict(ctx) if isinstance(ctx, dict) else None
    try:
        yield
    finally:
        _execution.library_check = prior


def library_check_active():
    return bool(getattr(_execution, "library_check", None))


def library_check_guide(ctx):
    """绑定了项目库时追加到系统提示里的流程说明。"""
    if not ctx:
        return ""
    where = f"「{ctx.get('projectName') or '项目库'}」" + (f" / {ctx['folder']}" if ctx.get("folder") else "")
    return (
        "\n\n【往期查重（本步骤已绑定项目库，必须执行）】\n"
        f"- 本步骤要和项目库{where}里今天之前最近 {ctx.get('days') or DAYS_DEFAULT} 天的稿件查重，"
        "日期由系统按北京时间判定，你不用自己找往期文件。\n"
        "- 初选时多选 3~5 条候选（比最终条数多），先调用 `check_library_duplicates`，"
        "用 `items` 传每条候选的 title、一句话 summary 和信源 urls，再定稿。\n"
        "- 返回 duplicate（与往期用了同一篇报道）或 suspect（标题、要点相近）的条目要逐条判断："
        "是往期已经报过的同一件事就剔除，用剩下的候选补足条数；确认是不同的事可以保留。new 的条目直接可用。\n"
        "- 定稿写进文件后，用 `draft_file` 传成品文件路径再调用一次复核，确认没有漏网的重复。\n"
        "- 在最终回复的执行汇报里写明剔除了哪几条、各与哪天的哪条重复。不要把查重过程写进成品文件。\n"
        "- 工具报错（项目库不可用等）时不要跳过查重，按报错流程输出 error_report 说明原因。"
    )


# -------------------- 读取往期稿件 --------------------

def _today(now=None):
    current = now or beijing_now()
    return current.date() if isinstance(current, datetime.datetime) else current


def collect_past_drafts(root, folder, days, today):
    """返回 (picked, skipped)：picked 为最近 days 个有稿件的日期 [(date_str, [Path...])]，按日期倒序。"""
    root_path = Path(root).resolve()
    lookback = max(MIN_LOOKBACK_DAYS, days * 2)
    earliest = today - datetime.timedelta(days=lookback)
    dated = []
    try:
        entries = list(os.scandir(root_path))
    except OSError as exc:
        raise LibraryCheckError(f"无法读取项目文件夹：{exc}") from exc
    for entry in entries:
        if not entry.is_dir() or not DATE_DIR_RE.match(entry.name):
            continue
        try:
            day = datetime.date.fromisoformat(entry.name)
        except ValueError:
            continue
        if earliest <= day < today:
            dated.append(entry.name)
    dated.sort(reverse=True)
    parts = _folder_parts(folder)
    picked, skipped = [], []
    for name in dated:
        base = root_path.joinpath(name, *parts).resolve()
        if not base.is_relative_to(root_path) or not base.is_dir():
            continue
        files = []
        for dirpath, dirnames, filenames in os.walk(base):
            depth = len(Path(dirpath).relative_to(base).parts)
            if depth >= 2:
                dirnames[:] = []
            for fn in sorted(filenames):
                low = fn.lower()
                path = Path(dirpath) / fn
                if low.endswith(".doc"):
                    skipped.append(f"{name}/{path.relative_to(base).as_posix()}（老版 .doc 读不了）")
                elif low.endswith(TEXT_EXTS):
                    try:
                        if path.stat().st_size > MAX_FILE_BYTES:
                            skipped.append(f"{name}/{path.relative_to(base).as_posix()}（文件过大）")
                            continue
                    except OSError:
                        continue
                    files.append(path)
        if files:
            picked.append((name, files[:MAX_FILES_PER_DAY]))
            if len(picked) >= days:
                break
    return picked, skipped


def _read_text(path):
    if str(path).lower().endswith(".docx"):
        return _extract_docx_text(str(path))
    try:
        with open(path, "r", encoding="utf-8-sig", errors="replace") as fh:
            return fh.read(MAX_FILE_BYTES)
    except OSError:
        return ""


def _clean_md(text):
    text = re.sub(r"!\[[^\]]*\]\([^)]*\)", "", text)
    text = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", text)
    text = re.sub(r"[*_`>#]+", "", text)
    return re.sub(r"\s+", " ", text).strip()


def _is_source_heading(line):
    text = _clean_md(line)
    m = ITEM_RE.match(text)
    if m:
        text = m.group(2).strip()
    return len(text) <= 30 and bool(SOURCE_HEAD_RE.search(text))


def _item_number(token):
    if token.isdigit():
        return int(token)
    if token in CN_NUMS:
        return CN_NUMS[token]
    if len(token) == 2 and token[0] == "十":
        return 10 + CN_NUMS.get(token[1], 0)
    if len(token) >= 2 and token[-1] == "十":
        return CN_NUMS.get(token[0], 0) * 10
    if len(token) == 3 and token[1] == "十":
        return CN_NUMS.get(token[0], 0) * 10 + CN_NUMS.get(token[2], 0)
    return 0


def parse_news_items(text):
    """把一份新闻稿拆成条目：[{no, title, summary, urls}]。认「01｜标题」「一、标题」「### 标题」三种写法，
    文末「信源/来源」小节里按编号列出的链接归到对应条目。"""
    items = []
    current = None
    mode = "items"
    source_no = 0
    for raw_line in (text or "").splitlines():
        line = raw_line.strip()
        if not line:
            continue
        heading = HEADING_RE.match(line)
        is_heading_like = bool(heading) or (line.startswith("**") and line.endswith("**") and len(line) < 60)
        if is_heading_like and _is_source_heading(line):
            mode = "sources"
            current = None
            continue
        if mode == "sources":
            if heading:
                mode = "items"
            else:
                m = SOURCE_LINE_RE.match(line)
                if m:
                    source_no = int(m.group(1))
                target = next((it for it in items if it["no"] == source_no), None)
                if target is not None:
                    target["urls"].extend(URL_RE.findall(line))
                continue
        m = ITEM_RE.match(line)
        if m and len(_clean_md(m.group(2))) >= 4:
            current = {"no": _item_number(m.group(1)), "title": "", "body": [], "urls": []}
            title_text = _clean_md(m.group(2))
            # 口播稿「一、标题。正文……」：标题取第一句
            head, sep, rest = title_text.partition("。")
            current["title"] = head[:80] if sep and len(head) >= 4 else title_text[:80]
            if sep and rest:
                current["body"].append(rest)
            current["urls"].extend(URL_RE.findall(line))
            items.append(current)
            continue
        if heading and len(heading.group(1)) >= 2:
            current = {"no": 0, "title": _clean_md(heading.group(2))[:80], "body": [], "urls": []}
            items.append(current)
            continue
        if current is not None:
            current["body"].append(line)
            current["urls"].extend(URL_RE.findall(line))
    out = []
    for idx, it in enumerate(items, 1):
        # 「今日头条」「精选要闻」这类栏目标题：没有正文、没有链接、字很少
        if not it["title"] or (not it["body"] and not it["urls"] and len(it["title"]) < 8):
            continue
        summary = _clean_md(URL_RE.sub("", " ".join(it["body"])))[:160]
        out.append({
            "no": it["no"] or idx,
            "title": it["title"],
            "summary": summary,
            "text": _clean_md(URL_RE.sub("", " ".join(it["body"])))[:1000],
            "urls": _unique(it["urls"]),
        })
    if not out:
        lines = [ln.strip() for ln in (text or "").splitlines() if ln.strip()]
        if lines:
            body = " ".join(lines[1:])
            out.append({"no": 1, "title": _clean_md(lines[0])[:80], "summary": _clean_md(URL_RE.sub("", body))[:160],
                        "text": _clean_md(URL_RE.sub("", body))[:1000], "urls": _unique(URL_RE.findall(text))})
    return out


def _unique(values):
    seen, out = set(), []
    for v in values:
        v = str(v or "").strip().rstrip(".,;)")
        if v and v not in seen:
            seen.add(v)
            out.append(v)
    return out


# -------------------- 比对 --------------------

def normalize_url(url):
    """统一链接写法；栏目首页这类泛链接返回空串，不参与比对。"""
    try:
        parts = urlsplit(str(url or "").strip())
    except ValueError:
        return ""
    if parts.scheme.lower() not in ("http", "https") or not parts.hostname:
        return ""
    host = parts.hostname.lower()
    if host.startswith("www."):
        host = host[4:]
    path = re.sub(r"/+$", "", parts.path or "")
    segments = [s for s in path.split("/") if s]
    query = urlencode(sorted((k, v) for k, v in parse_qsl(parts.query) if not TRACKING_PARAMS.match(k)))
    if not query and (len(segments) < 2 and not re.search(r"\d", path)):
        return ""
    return f"{host}{path}" + (f"?{query}" if query else "")


def _grams(text):
    text = str(text or "").lower()
    grams = set()
    for run in re.findall(r"[一-鿿]+", text):
        if len(run) == 1:
            continue
        for i in range(len(run) - 1):
            g = run[i:i + 2]
            if g not in STOP_GRAMS:
                grams.add(g)
    for tok in re.findall(r"[a-z][a-z0-9.+-]*|\d+(?:\.\d+)?", text):
        if len(tok) >= 2:
            grams.add(tok)
    return grams


def _entities(text):
    """英文专名和有辨识度的数字（如 deepseek、kospi、2500、4.6）。"""
    text = str(text or "").lower()
    ents = set(re.findall(r"[a-z][a-z0-9+-]{2,}", text))
    ents.update(n for n in re.findall(r"\d+(?:\.\d+)?", text) if len(n) >= 3 and not re.fullmatch(r"20\d\d", n))
    return ents


def _overlap(a, b):
    if not a or not b:
        return 0.0
    return len(a & b) / min(len(a), len(b))


def _prepare(item):
    title = str(item.get("title") or "")
    text = str(item.get("text") or item.get("summary") or "")
    return {
        **item,
        "_title": _grams(title),
        "_all": _grams(title + " " + text),
        "_ent": _entities(title + " " + text),
        "_urls": {u for u in (normalize_url(x) for x in item.get("urls") or []) if u},
    }


def _score(c, p):
    """标题相似度与「候选的字词有多少出现在往期这条里」取大，再按共同专名加分。"""
    title_score = _overlap(c["_title"], p["_title"])
    if min(len(c["_title"]), len(p["_title"])) < 3:
        title_score *= 0.6
    contained = len(c["_all"] & p["_all"]) / len(c["_all"]) if c["_all"] else 0.0
    shared_ent = sorted(c["_ent"] & p["_ent"])
    score = max(title_score, contained * 0.8) + min(0.3, 0.1 * len(shared_ent))
    return round(min(score, 1.0), 2), shared_ent


def compare_items(candidates, past_items):
    prepared_past = [_prepare(p) for p in past_items]
    results = []
    for idx, cand in enumerate(candidates, 1):
        c = _prepare(cand)
        matches = []
        for p in prepared_past:
            shared_urls = sorted(c["_urls"] & p["_urls"])
            score, shared_ent = _score(c, p)
            if shared_urls:
                reason = "用了同一篇报道：" + shared_urls[0]
            elif score >= SUSPECT_SCORE:
                reason = "标题或要点相近" + (f"（共同关键词：{'、'.join(shared_ent[:4])}）" if shared_ent else "")
            else:
                continue
            matches.append({
                "date": p.get("date", ""),
                "no": p.get("no"),
                "title": p.get("title", ""),
                "score": 1.0 if shared_urls else score,
                "reason": reason,
                "_dup": bool(shared_urls),
            })
        matches.sort(key=lambda m: (m["_dup"], m["score"]), reverse=True)
        verdict = "duplicate" if any(m["_dup"] for m in matches) else ("suspect" if matches else "new")
        for m in matches:
            m.pop("_dup", None)
        results.append({
            "index": idx,
            "title": str(cand.get("title") or ""),
            "verdict": verdict,
            "matches": matches[:MAX_MATCHES],
        })
    return results


def _candidate_items(args, sandbox_root):
    raw = args.get("items")
    if isinstance(raw, list) and raw:
        items = []
        for entry in raw[:MAX_CANDIDATES]:
            if isinstance(entry, str):
                entry = {"title": entry}
            if not isinstance(entry, dict) or not str(entry.get("title") or "").strip():
                continue
            urls = entry.get("urls") or entry.get("url") or []
            if isinstance(urls, str):
                urls = URL_RE.findall(urls) or [urls]
            items.append({
                "title": str(entry["title"]).strip()[:120],
                "summary": str(entry.get("summary") or "").strip()[:300],
                "urls": [str(u) for u in urls if isinstance(u, str)][:10],
            })
        if items:
            return items, ""
    draft = str(args.get("draft_file") or "").strip()
    if draft:
        clean_rel, abs_path = resolve_sandbox_path(sandbox_root, draft)
        if not os.path.isfile(abs_path):
            raise LibraryCheckError(f"文件不存在：{clean_rel}")
        items = parse_news_items(_read_text(abs_path))
        if not items:
            raise LibraryCheckError(f"没能从 {clean_rel} 里拆出新闻条目")
        return items[:MAX_CANDIDATES], clean_rel
    raise LibraryCheckError("请用 items 传今天的候选新闻（每条至少有 title），或用 draft_file 传已写好的稿件路径。")


def _past_titles(past, limit=60):
    seen, out = set(), []
    for p in past:
        key = (p["date"], p["title"])
        if key not in seen:
            seen.add(key)
            out.append({"date": p["date"], "no": p["no"], "title": p["title"]})
    return out[:limit]


def tool_check_library_duplicates(args, sandbox_root, now=None):
    ctx = getattr(_execution, "library_check", None)
    if not ctx:
        return {"ok": False, "error": "本步骤没有绑定往期查重的项目库，不需要调用这个工具。"}
    if ctx.get("error"):
        return {"ok": False, "error": ctx["error"]}
    if not isinstance(args, dict):
        args = {}
    try:
        candidates, draft_rel = _candidate_items(args, sandbox_root)
        today = _today(now)
        if "_past" not in ctx:
            picked, skipped = collect_past_drafts(ctx["root"], ctx.get("folder") or "", ctx["days"], today)
            past = []
            compared = []
            for day, files in picked:
                count = 0
                for path in files:
                    for item in parse_news_items(_read_text(path)):
                        past.append({**item, "date": day, "file": path.name})
                        count += 1
                compared.append({"date": day, "files": [p.name for p in files], "items": count})
            ctx["_past"], ctx["_compared"], ctx["_skipped"] = past, compared, skipped
            _execution.library_check = ctx
    except (LibraryCheckError, ValueError) as exc:
        return {"ok": False, "error": str(exc)}
    past = ctx["_past"]
    results = compare_items(candidates, past)
    counts = {v: sum(1 for r in results if r["verdict"] == v) for v in ("duplicate", "suspect", "new")}
    summary = (f"候选 {len(results)} 条：重复 {counts['duplicate']} 条，疑似 {counts['suspect']} 条，"
               f"新 {counts['new']} 条（对比了 {len(ctx['_compared'])} 天、{len(past)} 条往期新闻）")
    res = {
        "ok": True,
        "today": today.isoformat(),
        "project": ctx.get("projectName") or "",
        "folder": ctx.get("folder") or "",
        "days": ctx["days"],
        "compared": ctx["_compared"],
        "skipped": ctx["_skipped"][:10],
        "summary": summary,
        "results": results,
        "pastTitles": _past_titles(past),
        "counts": counts,
    }
    if draft_rel:
        res["draftFile"] = draft_rel
    if not past:
        res["note"] = (f"项目库里今天之前 {max(MIN_LOOKBACK_DAYS, ctx['days'] * 2)} 天内没找到"
                       f"{'「' + ctx['folder'] + '」下的' if ctx.get('folder') else ''}稿件，可能往期没有同步到项目库；本次视为没有往期可比。")
    else:
        res["guide"] = ("duplicate / suspect 的条目逐条判断：同一件事就剔除并用其他候选补足，确认不同可保留；"
                        "最终回复里说明剔除了哪几条。")
    return res
