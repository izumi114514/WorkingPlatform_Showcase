#!/usr/bin/env python3
"""交付校验：解析交付回复、检查成品文件能否打开及数量格式、整理「结果展示」。

从 agent_runtime.py 拆出，逻辑未改。
"""

import json
import math
import os
import re
import shutil
import subprocess
import wave
import xml.etree.ElementTree as ET
import zipfile
from task_inputs import InputReferenceError

from agent.execution import REMOTION_STUDIO_DIR
from agent.sandbox import PROCESS_DIR, SHOWCASE_DIR, SHOWCASE_EXTS, list_sandbox_files


TOOL_MARKUP = re.compile(r"<\s*/?\s*(?:[|｜]+DSML[|｜]+|tool_calls?\b|function_call\b)", re.I)
SIGNAL_BLOCK = re.compile(r"```(approval_request|error_report)\s*([\s\S]*?)```", re.I)


def delivery_error(reason, model_mode="text"):
    reason_text = str(reason or "").strip()
    reason_low = reason_text.lower()
    mode = str(model_mode or "text").strip().lower()
    is_timeout = ("timed out" in reason_low) or ("timeout" in reason_low) or ("超时" in reason_text)

    if is_timeout:
        if mode == "tts":
            human_action = (
                "语音合成接口响应超时（可能因网络波动或单段生成耗时过长）。"
                "请点击「按说明重新执行」重试；如持续超时，请检查网络或 API 中转服务稳定性。"
            )
        elif mode == "video":
            human_action = (
                "视频生成任务排队或渲染超时（通常与云端算力排队有关）。"
                "请点击「按说明重新执行」重试，或适当缩短视频时长/降低分辨率。"
            )
        else:
            human_action = (
                "上游模型响应超时（可能因网络波动或单次生成耗时过长）。"
                "请点击「按说明重新执行」重试；如持续超时，请检查网络或 API 中转服务稳定性。"
            )
    elif mode == "tts":
        human_action = (
            "请点击「按说明重新执行」重试；如再次失败，请确认该员工选用的是支持音频输出的 TTS 模型，"
            "检查配音文稿是否为空或触发内容安全策略，或更换音色后重试。"
        )
    elif mode == "video":
        human_action = (
            "请点击「按说明重新执行」重试；如再次失败，请确认已配置阿里云百炼 API Key 并选用万相视频模型（如 wan2.6-t2v / wan2.6-i2v），"
            "检查画面描述是否合规或分辨率/时长参数是否与该模型匹配。"
        )
    elif mode == "image":
        human_action = (
            "请点击「按说明重新执行」重试；如再次失败，请确认所选模型支持原生生图，"
            "或补充更清晰的画面描述。"
        )
    else:
        human_action = "请点击「按说明重新执行」。如再次失败，可补充交付要求或改用支持工具调用的模型。"

    return {
        "title": "任务未完成，未能交付成品",
        "reason": reason_text,
        "humanAction": human_action,
    }


def parse_delivery_reply(text):
    signals = {}
    for match in SIGNAL_BLOCK.finditer(text):
        try:
            value = json.loads(match[2])
            if not isinstance(value, dict) or not isinstance(value.get("reason"), str) or not value["reason"].strip():
                raise ValueError("信号缺少原因")
            signals[match[1].lower()] = value
        except ValueError:
            signals["error_report"] = delivery_error("模型报告任务受阻，但没有返回有效的报错或审批说明。")
    return SIGNAL_BLOCK.sub("", text).strip(), signals


def _requests_remotion(task):
    return bool(
        task.get("remotionMode") in ("template", "briefing", "freeform")
        or re.search(r"Remotion|动效视频|\.mp4\b", f"{task.get('title') or ''}\n{task.get('note') or ''}", re.I)
    )


def _required_video_groups(task, inputs):
    if not _requests_remotion(task):
        return set()
    groups = {}
    audio = [entry for entry in inputs if entry["type"] == "audio"]
    scripts = [entry for entry in inputs if os.path.splitext(entry["path"])[1].lower() in (".md", ".txt", ".docx")]
    for entry in inputs:
        if entry["group"]:
            groups.setdefault(entry["group"], set()).add(entry["type"])
    expected = {name for name, types in groups.items() if {"document", "audio"} <= types}
    if task.get("isGroup") and len(audio) > 1:
        labels = {entry["group"] for entry in audio}
        script_groups = [entry["group"] for entry in scripts]
        if "" in labels or len(labels) != len(audio) or any(script_groups.count(label) != 1 for label in labels):
            raise InputReferenceError("多组视频的文稿与音轨未能一一配对。请使用同名稿件和音轨，或在引用输入中为每对素材设置相同的分组名。")
        return labels
    return expected


_WORD_TOKEN = r"(?<![A-Za-z])(?:word|docx)(?![A-Za-z])"


def requires_word_file(task):
    contract_format = delivery_contract(task).get("format")
    if contract_format:
        return contract_format == "docx"  # 任务卡写明了交付格式，就不再从正文里猜
    request = f"{task.get('title') or ''}\n{task.get('note') or ''}"
    if task.get("inputs") and _requests_remotion(task):
        # Attached Word files are inputs. A mixed export must ask for Word itself.
        return bool(re.search(r"(?:生成|输出|交付|导出|制作|另附)\s*(?:一份|两份|各一份)?\s*"
                              r"(?:Word\s*(?:报告|文档|稿件)|\.docx)", request, re.I))
    # 注意：不能用 \bWord\b —— 中文属于 \w，「word文档」中间没有词边界，会漏判
    return bool(re.search(
        r"(?:生成|输出|交付|提交|导出|保存|制作|提供|写成|整理成|产出|格式(?:为|[:：]))"
        r"[^\n。；，,]{0,36}?" + _WORD_TOKEN + r"|"
        r"(?:用|以|为)\s*" + _WORD_TOKEN + r"\s*(?:格式|文件|文档|交付|输出)|"
        + _WORD_TOKEN + r"\s*(?:版|研报|周报|日报|报告|格式|文档)|"
        + _WORD_TOKEN + r"\s*文档",
        request,
        re.I | re.M,
    ))


def text_delivery_problem(text):
    if TOOL_MARKUP.search(text) or re.search(r"```(?:approval_request|error_report)\b", text, re.I):
        return "回复包含未处理的工具调用或运行信号。"
    if re.match(r"^(?:抱歉[，,。]\s*)?(?:本次任务|任务|本次执行|我)\s*(?:尚未|未能|无法|未)\s*完成", text):
        return "模型已说明任务未完成，但未提供结构化报错。"
    if re.fullmatch(
        r"(?:数据已核实[。！!]\s*)?(?:现在|接下来|即将|正在|将要|稍后)\s*"
        r"(?:生成|制作|撰写|整理|创建|保存|导出|继续)[^\n。！？!?]*[。！？!?]?",
        text,
    ):
        return "模型仅说明接下来要执行的操作，没有给出完成的结果。"
    return ""


def showcase_file_problem(path, relative, size):
    if not size:
        return "文件为空"
    ext = os.path.splitext(relative)[1].lower()
    if ext in (".py", ".pyw") or relative.split("/", 1)[0] in ("code", "data"):
        return "文件属于过程资料"
    if ext in (".md", ".html", ".htm", ".txt"):
        with open(path, encoding="utf-8-sig", errors="replace") as fh:
            body = re.sub(r"\A\s*# [^\n]+\n", "", fh.read(), count=1).strip()
        return text_delivery_problem(body) if body else "文件没有正文"
    if ext == ".docx":
        try:
            with zipfile.ZipFile(path) as doc:
                for part in ("[Content_Types].xml", "_rels/.rels", "word/document.xml"):
                    with doc.open(part) as source:
                        root = ET.parse(source).getroot()
                if not root.tag.endswith("}document") or not any(
                    node.text and node.text.strip() for node in root.iter() if node.tag.endswith("}t")
                ):
                    return "Word 文档没有可读正文"
        except (OSError, KeyError, ValueError, RuntimeError, zipfile.BadZipFile, ET.ParseError):
            return "Word 文件损坏或缺少必要内容"
    if ext in OFFICE_PARTS:
        label, part = OFFICE_PARTS[ext]
        try:
            with zipfile.ZipFile(path) as doc:
                doc.getinfo(part)
        except (OSError, KeyError, zipfile.BadZipFile):
            return f"{label} 文件损坏或缺少必要内容"
    if ext == ".pdf":
        return pdf_file_problem(path, size)
    if ext in IMAGE_EXTS:
        return image_file_problem(path)
    if ext in VIDEO_EXTS or ext in AUDIO_EXTS:
        return media_file_problem(path, ext)
    return ""


IMAGE_EXTS = (".png", ".jpg", ".jpeg", ".webp", ".gif")
VIDEO_EXTS = (".mp4", ".webm", ".mov")
AUDIO_EXTS = (".wav", ".mp3", ".ogg", ".m4a")
OFFICE_PARTS = {".pptx": ("PPT", "ppt/presentation.xml"), ".xlsx": ("Excel", "xl/workbook.xml")}
_IMAGE_SIGNATURES = (b"\x89PNG\r\n\x1a\n", b"\xff\xd8\xff", b"GIF87a", b"GIF89a")


def image_file_problem(path):
    """确认图片文件真的是图片：先看文件头（JPEG 存成 .png 这类能正常打开的不拦），装了 Pillow 再完整校验一遍。"""
    with open(path, "rb") as fh:
        head = fh.read(16)
    if not (head.startswith(_IMAGE_SIGNATURES) or (head[:4] == b"RIFF" and head[8:12] == b"WEBP")):
        return "图片文件损坏，或者根本不是图片"
    try:
        from PIL import Image
    except ImportError:
        return ""
    try:
        with Image.open(path) as img:
            img.verify()
    except Exception:  # Pillow 对各种损坏抛出的异常类型不统一
        return "图片文件损坏，无法打开"
    return ""


def _ffprobe_executable():
    found = shutil.which("ffprobe")
    if found:
        return found
    base = os.path.join(REMOTION_STUDIO_DIR, "node_modules", "@remotion")
    try:
        names = sorted(os.listdir(base))
    except OSError:
        return ""
    for name in names:
        for exe in ("ffprobe.exe", "ffprobe"):
            candidate = os.path.join(base, name, exe)
            if name.startswith("compositor-") and os.path.isfile(candidate):
                return candidate
    return ""


def media_file_problem(path, ext):
    """用 ffprobe（系统自带或 Remotion 附带）确认音视频能解码、有对应的轨道和时长。找不到 ffprobe 时 WAV 用标准库检查，其余放行。"""
    is_video = ext in VIDEO_EXTS
    kind = "视频" if is_video else "音频"
    if ext == ".wav":
        try:
            with wave.open(path, "rb") as clip:
                if clip.getnframes() > 0:
                    return ""
                return "音频文件没有声音数据"
        except (wave.Error, EOFError):
            pass  # 浮点等标准库读不了的编码，交给 ffprobe 判断
    ffprobe = _ffprobe_executable()
    if not ffprobe:
        if ext == ".wav":
            with open(path, "rb") as fh:
                head = fh.read(12)
            return "" if head[:4] == b"RIFF" and head[8:12] == b"WAVE" else "音频文件损坏，无法读取"
        return ""
    try:
        proc = subprocess.run(
            [ffprobe, "-v", "error", "-show_entries", "stream=codec_type:format=duration", "-of", "json", path],
            capture_output=True, timeout=60, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        info = json.loads(proc.stdout.decode("utf-8", "replace") or "{}") if proc.returncode == 0 else None
    except (OSError, subprocess.TimeoutExpired, ValueError):
        return ""  # 检查工具本身出问题时不误判成品
    if not info:
        return f"{kind}文件损坏，无法读取"
    streams = {stream.get("codec_type") for stream in info.get("streams") or []}
    if ("video" if is_video else "audio") not in streams:
        return f"{kind}文件里没有{'画面' if is_video else '声音'}"
    try:
        duration = float((info.get("format") or {}).get("duration") or 0)
    except ValueError:
        duration = 0
    if duration <= 0:
        return f"{kind}文件时长为 0"
    return ""


_CN_DIGITS = {"一": 1, "两": 2, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9, "十": 10}
_MAKE_VERB = r"(?:生成|输出|交付|制作|产出|画|做|出|渲染|设计)"


_COUNT_RULES = (
    ("张图片", IMAGE_EXTS, r"(?:张|幅)\s*(?:图|图片|照片|海报|插画|配图|封面)"),
    ("个视频", VIDEO_EXTS, r"(?:段|条|个|支)\s*(?:动效|短)?(?:视频|成片)"),
)


_FORMAT_RULES = (
    ("PPT", (".pptx",), r"(?<![A-Za-z])(?:pptx?|powerpoint)(?![A-Za-z])|幻灯片|演示文稿"),
    ("Excel", (".xlsx",), r"(?<![A-Za-z])(?:excel|xlsx)(?![A-Za-z])|电子表格"),
    ("PDF", (".pdf",), r"(?<![A-Za-z])pdf(?![A-Za-z])"),
)


def required_file_counts(task):
    """任务正文写明「生成 3 张图」「做两段视频」时返回 [(说明, 扩展名, 数量)]，取最大的那个数。"""
    request = f"{task.get('title') or ''}\n{task.get('note') or ''}"
    found = []
    for label, exts, unit in _COUNT_RULES:
        counts = []
        for raw in re.findall(_MAKE_VERB + r"\s*(?:出)?\s*(\d{1,2}|[一两二三四五六七八九十])\s*" + unit, request):
            counts.append(int(raw) if raw.isdigit() else _CN_DIGITS[raw])
        if counts and max(counts) > 1:
            found.append((label, exts, max(counts)))
    return found


def pdf_file_problem(path, size):
    """PDF 开头要有 %PDF-，结尾要有 startxref 和 %%EOF（截断或只有文件头的过不了）；装了 pypdf 再确认至少有一页。"""
    with open(path, "rb") as fh:
        head = fh.read(1024)
        fh.seek(max(0, size - 2048))
        tail = fh.read()
    if not head.lstrip().startswith(b"%PDF-"):
        return "PDF 文件损坏或不是真正的 PDF"
    if b"startxref" not in tail or b"%%EOF" not in tail:
        return "PDF 文件不完整（缺少文件结尾），可能只写了一半"
    try:
        from pypdf import PdfReader
    except ImportError:
        return ""
    try:
        if not PdfReader(path).pages:
            return "PDF 文件没有任何页面"
    except Exception:  # pypdf 对各种损坏抛出的异常类型不统一
        return "PDF 文件损坏，无法打开"
    return ""


def required_file_formats(task):
    """任务正文要求交付 PPT / Excel / PDF 时返回 [(名称, 扩展名)]；只是提到或引用这些文件不算。Word 另由 requires_word_file 判断。"""
    request = f"{task.get('title') or ''}\n{task.get('note') or ''}"
    found = []
    for label, exts, token in _FORMAT_RULES:
        # 「PDF 文件」「PDF 格式的报告」「PDF 里的数据」通常指输入材料：只有交付动词后面跟着格式名，或写明「PDF 版」才算交付要求
        token = f"(?:{token})(?!\\s*的?\\s*(?:大纲|讲稿|脚本|文案|提纲|内容|素材|模板|中|里|内|所在))"
        if re.search(
            r"(?:生成|输出|交付|提交|导出|保存|制作|提供|写成|整理成|做成|产出|格式(?:为|[:：]))"
            r"[^\n。；，,]{0,36}?" + token + r"|" + token + r"\s*版(?!本)",
            request, re.I,
        ):
            found.append((label, exts))
    return found


WEB_RESEARCH_TOOLS = ("web_search", "fetch_url")


def delivery_contract(task):
    """任务卡上的「交付要求」：由 store.js 的 resolveDeliveryContract 拼好随请求带来（含名称、单位、扩展名）；没填返回 {}。"""
    raw = (task or {}).get("deliveryContract")
    return raw if isinstance(raw, dict) else {}


def media_duration(path):
    """音视频时长（秒）。读不出来返回 None；当任务卡约定了最短时长时，读不出时长的媒体不会计入合格数量。"""
    if os.path.splitext(path)[1].lower() == ".wav":
        try:
            with wave.open(path, "rb") as clip:
                if clip.getframerate():
                    val = clip.getnframes() / clip.getframerate()
                    if math.isfinite(val):
                        return val
        except (wave.Error, EOFError, OSError):
            pass
    ffprobe = _ffprobe_executable()
    if not ffprobe:
        return None
    try:
        proc = subprocess.run(
            [ffprobe, "-v", "error", "-show_entries", "format=duration", "-of", "json", path],
            capture_output=True, timeout=60, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        if proc.returncode != 0:
            return None
        val = float((json.loads(proc.stdout.decode("utf-8", "replace") or "{}").get("format") or {}).get("duration"))
        return val if math.isfinite(val) else None
    except (OSError, subprocess.TimeoutExpired, ValueError, TypeError):
        return None


def contract_problems(contract, showcase_dir, valid_files, tool_steps):
    """按任务卡的交付要求逐项检查：格式与数量、每个文件的最短时长、是否成功联网查证。valid_files 是已通过能否打开检查的成品。"""
    problems = []
    exts = tuple(str(ext).lower() for ext in contract.get("exts") or ())
    if contract.get("format") and exts:
        label = contract.get("label") or contract["format"]
        unit = contract.get("unit") or "个"
        need = max(1, int(contract.get("minCount") or 1))
        min_seconds = float(contract.get("minDurationSec") or 0)
        qualified, too_short, unreadable_duration = 0, [], []
        for relative in (path for path in valid_files if path.lower().endswith(exts)):
            if min_seconds:
                seconds = media_duration(os.path.join(showcase_dir, *relative.split("/")))
                if seconds is None:
                    unreadable_duration.append(relative)
                    continue
                if seconds < min_seconds:
                    too_short.append(f"{relative}（{seconds:.1f} 秒）")
                    continue
            qualified += 1
        if qualified < need:
            message = f"交付要求至少 {need} {unit}{label}（{' / '.join(exts)}）"
            if min_seconds:
                message += f"，每{unit}不少于 {min_seconds:g} 秒"
            message += f"，「结果展示/」里符合要求的只有 {qualified} {unit}"
            if too_short:
                message += "；时长不够的：" + "、".join(too_short)
            if unreadable_duration:
                message += "；无法读取时长的：" + "、".join(unreadable_duration)
            problems.append(message + "。")
    cli_run = any(step.get("tool") == "agy_cli" for step in tool_steps)
    has_web_research = any(
        step.get("ok") and step.get("tool") in WEB_RESEARCH_TOOLS for step in tool_steps
    )
    if contract.get("requireWebSearch") and not has_web_research:
        if cli_run:
            problems.append(
                "交付要求必须联网查证，但本次 Antigravity CLI 执行中未检测到成功的联网搜索或网页抓取记录"
                "（请确认 CLI 返回了工具调用轨迹，或改用支持工具调用的模型执行）。"
            )
        else:
            problems.append("交付要求必须联网查证，但本次没有成功调用联网搜索（web_search）或网页抓取（fetch_url）。")
    return problems


def retain_unfinished_file(sandbox_root, relative):
    source = os.path.join(sandbox_root, SHOWCASE_DIR, *relative.split("/"))
    destination = os.path.join(sandbox_root, PROCESS_DIR, "未交付", *relative.split("/"))
    os.makedirs(os.path.dirname(destination), exist_ok=True)
    stem, ext = os.path.splitext(destination)
    suffix = 1
    while os.path.exists(destination):
        destination = f"{stem}_{suffix}{ext}"
        suffix += 1
    shutil.move(source, destination)


def organize_task_deliverables(sandbox_root):
    """
    确保任务产出目录顶层严格只保留两个清晰文件夹：
    - 结果展示/：给人看的最终成果（图表 HTML、图片、文字简报 .md 等）
    - 过程资料/：脚本、原始 JSON/CSV、完整执行轨迹 output.md 与 meta.json
    """
    showcase_path = os.path.join(sandbox_root, SHOWCASE_DIR)
    process_path = os.path.join(sandbox_root, PROCESS_DIR)
    os.makedirs(showcase_path, exist_ok=True)
    os.makedirs(process_path, exist_ok=True)

    # 扫描并归位任何散落在 结果展示/ 和 过程资料/ 之外的文件
    all_entries = list_sandbox_files(sandbox_root)
    for item in all_entries:
        rel = item["path"]
        if rel.startswith(SHOWCASE_DIR + "/") or rel.startswith(PROCESS_DIR + "/"):
            continue
        src = os.path.join(sandbox_root, *rel.split("/"))
        if not os.path.isfile(src):
            continue

        ext = os.path.splitext(rel)[1].lower()
        base = os.path.basename(rel)
        is_human_md = ext == ".md" and (rel.startswith("docs/") or "/" not in rel)
        is_showcase = ((ext in SHOWCASE_EXTS) or is_human_md) and (
            rel not in ("output.md", "meta.json") and not rel.startswith(("code/", "data/"))
        )

        if is_showcase:
            dst = os.path.join(showcase_path, base)
            if os.path.exists(dst):
                stem, suffix = os.path.splitext(base)
                dst = os.path.join(showcase_path, f"{stem}_copy{suffix}")
            shutil.move(src, dst)
        else:
            dst = os.path.join(process_path, *rel.split("/"))
            if rel in ("output.md", "meta.json"):
                dst = os.path.join(process_path, "未交付", rel)
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            if os.path.exists(dst):
                os.remove(dst)
            shutil.move(src, dst)

    # 清理归位后遗留的空目录（如空的 assets/ docs/ code/ data/）
    for name in list(os.listdir(sandbox_root)):
        if name in (SHOWCASE_DIR, PROCESS_DIR):
            continue
        full = os.path.join(sandbox_root, name)
        if os.path.isdir(full):
            for dirpath, dirnames, filenames in os.walk(full, topdown=False):
                if not dirnames and not filenames:
                    try:
                        os.rmdir(dirpath)
                    except OSError:
                        pass
