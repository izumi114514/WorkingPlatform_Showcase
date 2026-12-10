#!/usr/bin/env python3
"""项目内置字体库工具：列出项目 fonts/ 目录中的常用字体，并按需复制到任务沙盒。

特性：
- 面向所有 AI 员工开放（get_project_fonts），避免脚本扫描 C:\\Windows\\Fonts 触发沙盒外审批；
- 支持自动识别用户自行拖入 fonts/ 目录的 .ttf / .otf / .ttc 字体文件；
- 按文件名、中文名或别名匹配，复制到当前任务沙盒的「过程资料/fonts/」，返回可直接传给 Pillow / Matplotlib 的沙盒相对路径。
"""

import os
import shutil

from agent.execution import PROJECT_ROOT_DIR
from agent.sandbox import PROCESS_DIR, resolve_sandbox_path

FONTS_DIR = os.path.join(PROJECT_ROOT_DIR, "fonts")
FONT_EXTS = (".ttf", ".otf", ".ttc")

# 常见内置字体的中文说明与别名（用于界面展示与模型按中文名选用）
BUILTIN_FONT_META = {
    "msyh.ttc": {
        "displayName": "微软雅黑（常规）",
        "family": "Microsoft YaHei",
        "weight": "常规",
        "language": "中英",
        "usage": "正文、说明文字、数据标签",
        "aliases": ["微软雅黑", "雅黑", "microsoft yahei", "msyh"],
    },
    "msyhbd.ttc": {
        "displayName": "微软雅黑（粗体）",
        "family": "Microsoft YaHei Bold",
        "weight": "粗体",
        "language": "中英",
        "usage": "封面标题、重点数字、醒目标签",
        "aliases": ["微软雅黑粗体", "雅黑粗体", "粗雅黑", "microsoft yahei bold", "msyhbd"],
    },
    "simhei.ttf": {
        "displayName": "黑体（SimHei）",
        "family": "SimHei",
        "weight": "粗黑",
        "language": "中英",
        "usage": "新闻封面大字、海报标题、强辨识度字幕",
        "aliases": ["黑体", "中易黑体", "simhei", "heiti"],
    },
    "simsun.ttc": {
        "displayName": "宋体（SimSun）",
        "family": "SimSun",
        "weight": "常规",
        "language": "中英",
        "usage": "正式文稿、研报排版、传统风格标题",
        "aliases": ["宋体", "中易宋体", "simsun", "songti"],
    },
    "simkai.ttf": {
        "displayName": "楷体（KaiTi）",
        "family": "KaiTi",
        "weight": "常规",
        "language": "中英",
        "usage": "引用金句、文化/人文类封面与注释",
        "aliases": ["楷体", "kaiti", "simkai"],
    },
    "notosanssc-vf.ttf": {
        "displayName": "思源黑体（Noto Sans SC 可变字重）",
        "family": "Noto Sans SC",
        "weight": "可变字重",
        "language": "中英",
        "usage": "现代海报、信息图、多层级标题与正文",
        "aliases": ["思源黑体", "noto sans sc", "notosanssc", "思源黑"],
    },
    "notoserifsc-vf.ttf": {
        "displayName": "思源宋体（Noto Serif SC 可变字重）",
        "family": "Noto Serif SC",
        "weight": "可变字重",
        "language": "中英",
        "usage": "深度报道封面、财经期刊风格排版",
        "aliases": ["思源宋体", "noto serif sc", "notoserifsc", "思源宋"],
    },
    "arial.ttf": {
        "displayName": "Arial（常规）",
        "family": "Arial",
        "weight": "常规",
        "language": "英数",
        "usage": "英文缩写、纯数字指标、图表坐标轴",
        "aliases": ["arial", "arial常规"],
    },
    "arialbd.ttf": {
        "displayName": "Arial Bold（粗体）",
        "family": "Arial Bold",
        "weight": "粗体",
        "language": "英数",
        "usage": "醒目英文品牌词、大号数据数字",
        "aliases": ["arial bold", "arial粗体", "arialbd"],
    },
    "consola.ttf": {
        "displayName": "Consolas（等宽）",
        "family": "Consolas",
        "weight": "常规",
        "language": "英数",
        "usage": "代码片段、等宽数据表格、时间戳",
        "aliases": ["consolas", "consola", "等宽字体"],
    },
}

_BUILTIN_ORDER = {name: idx for idx, name in enumerate(BUILTIN_FONT_META.keys())}


def list_project_fonts(fonts_dir=None):
    """扫描项目内置字体库目录，返回全部可用字体元数据列表。"""
    root = os.path.realpath(fonts_dir or FONTS_DIR)
    if not os.path.isdir(root):
        return []

    items = []
    for entry in os.listdir(root):
        ext = os.path.splitext(entry)[1].lower()
        if ext not in FONT_EXTS:
            continue
        full = os.path.join(root, entry)
        if os.path.islink(full) or not os.path.isfile(full):
            continue
        real = os.path.realpath(full)
        if not (real == root or real.startswith(root + os.sep)):
            continue
        try:
            size = os.path.getsize(full)
        except OSError:
            continue
        low = entry.lower()
        meta = BUILTIN_FONT_META.get(low)
        stem = os.path.splitext(entry)[0]
        if meta:
            items.append({
                "fileName": entry,
                "displayName": meta["displayName"],
                "family": meta["family"],
                "weight": meta["weight"],
                "language": meta["language"],
                "usage": meta["usage"],
                "ext": ext,
                "bytes": size,
                "aliases": list(meta["aliases"]),
                "isCustom": False,
            })
        else:
            items.append({
                "fileName": entry,
                "displayName": stem,
                "family": stem,
                "weight": "自定义",
                "language": "自定义",
                "usage": "用户放入 fonts/ 目录的自定义字体",
                "ext": ext,
                "bytes": size,
                "aliases": [stem.lower()],
                "isCustom": True,
            })

    items.sort(key=lambda item: (
        0 if not item["isCustom"] else 1,
        _BUILTIN_ORDER.get(item["fileName"].lower(), 999),
        item["fileName"].lower(),
    ))
    return items


def _match_font(query, available):
    raw = str(query or "").strip()
    if not raw:
        return None
    if "/" in raw or "\\" in raw or ".." in raw or "\x00" in raw:
        return None
    low = raw.lower()
    # 1. 精确匹配文件名或去后缀名
    for item in available:
        fname_low = item["fileName"].lower()
        stem_low = os.path.splitext(fname_low)[0]
        if low in (fname_low, stem_low):
            return item
    # 2. 精确匹配展示名、家族名或别名
    for item in available:
        candidates = [item["displayName"].lower(), item["family"].lower()] + [
            str(a).lower() for a in item.get("aliases") or []
        ]
        if low in candidates:
            return item
    # 3. 子串兜底（如「黑体」「雅黑」「思源」）
    for item in available:
        haystack = " ".join([
            item["fileName"].lower(),
            item["displayName"].lower(),
            item["family"].lower(),
            *(str(a).lower() for a in item.get("aliases") or []),
        ])
        if low in haystack:
            return item
    return None


def tool_get_project_fonts(args, sandbox_root, fonts_dir=None):
    """列出项目内置字体库，或将指定字体复制到当前任务沙盒「过程资料/fonts/」供脚本直接加载。"""
    root = os.path.realpath(fonts_dir or FONTS_DIR)
    available = list_project_fonts(root)
    if not available:
        return {
            "ok": False,
            "count": 0,
            "fonts": [],
            "error": "项目内置字体库目录（fonts/）当前没有可用字体文件，请在工作台「设置管理 → 工具设置 → 项目内置字体库」中放入 .ttf/.otf/.ttc 字体。",
        }

    req = args.get("fonts")
    if isinstance(req, str):
        req_list = [part.strip() for part in req.replace("，", ",").split(",") if part.strip()]
    elif isinstance(req, list):
        req_list = [str(part or "").strip() for part in req if str(part or "").strip()]
    else:
        req_list = []

    if not req_list:
        return {
            "ok": True,
            "mode": "list",
            "count": len(available),
            "targetDir": f"{PROCESS_DIR}/fonts",
            "fonts": [
                {
                    "fileName": item["fileName"],
                    "displayName": item["displayName"],
                    "weight": item["weight"],
                    "language": item["language"],
                    "usage": item["usage"],
                    "bytes": item["bytes"],
                }
                for item in available
            ],
            "hint": "传入 fonts 参数（如 [\"simhei.ttf\", \"msyhbd.ttc\"] 或 [\"黑体\"] 或 [\"all\"]）即可把对应字体复制到任务沙盒的「过程资料/fonts/」，随后在 run_python 中直接使用相对路径加载，无需访问系统目录。",
        }

    if any(token.lower() in ("all", "*", "全部") for token in req_list):
        selected = list(available)
        not_found = []
    else:
        selected = []
        seen = set()
        not_found = []
        for token in req_list:
            matched = _match_font(token, available)
            if not matched:
                not_found.append(token)
                continue
            if matched["fileName"] not in seen:
                seen.add(matched["fileName"])
                selected.append(matched)

    if not selected:
        names = ", ".join(f"{item['fileName']}({item['displayName']})" for item in available)
        return {
            "ok": False,
            "notFound": not_found,
            "error": f"未匹配到请求的字体：{', '.join(not_found)}。可用字体：{names}",
        }

    copied = []
    for item in selected:
        fname = item["fileName"]
        src_path = os.path.join(root, fname)
        rel_target, abs_target = resolve_sandbox_path(sandbox_root, f"{PROCESS_DIR}/fonts/{fname}")
        os.makedirs(os.path.dirname(abs_target), exist_ok=True)
        src_size = os.path.getsize(src_path)
        reused = os.path.isfile(abs_target) and os.path.getsize(abs_target) == src_size
        if not reused:
            shutil.copy2(src_path, abs_target)
        copied.append({
            "fileName": fname,
            "displayName": item["displayName"],
            "sandboxPath": rel_target,
            "bytes": src_size,
            "reused": reused,
        })

    result = {
        "ok": True,
        "mode": "copy",
        "count": len(copied),
        "targetDir": f"{PROCESS_DIR}/fonts",
        "fonts": copied,
        "message": f"已将 {len(copied)} 个字体准备到沙盒目录「{PROCESS_DIR}/fonts/」，在 Python 中直接传入 sandboxPath 即可加载。",
    }
    if not_found:
        result["notFound"] = not_found
    return result
