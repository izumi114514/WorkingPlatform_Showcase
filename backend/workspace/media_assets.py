"""工作目录中的视频素材和提示词。"""

import json
import os
import re

from backend import runtime


def _natural_sort_key(text):
    return [int(tok) if tok.isdigit() else tok.lower() for tok in re.split(r"(\d+)", str(text or ""))]


def scan_workspace_prompt_assets():
    """扫描所有员工 outputs/*/结果展示/ 下的 .txt/.md 文本素材，按 员工/任务/子目录 分组供前端一键多选。"""
    groups = []
    root_abs = os.path.abspath(runtime.ws_root())
    if not os.path.isdir(root_abs):
        return groups

    for ws_name in sorted(os.listdir(root_abs)):
        if not ws_name or ws_name.startswith("."):
            continue
        ws_dir = os.path.join(root_abs, ws_name)
        outputs_dir = os.path.join(ws_dir, "outputs")
        if not os.path.isdir(outputs_dir):
            continue

        member_name = ws_name
        profile_path = os.path.join(ws_dir, "profile", "profile.json")
        if os.path.isfile(profile_path):
            try:
                with open(profile_path, "r", encoding="utf-8") as fh:
                    prof = json.load(fh)
                if isinstance(prof, dict) and prof.get("name"):
                    member_name = str(prof["name"]).strip()
            except Exception:
                pass

        try:
            task_folders = sorted(
                [d for d in os.listdir(outputs_dir) if os.path.isdir(os.path.join(outputs_dir, d))],
                reverse=True,
            )
        except OSError:
            continue

        for task_folder in task_folders:
            showcase_dir = os.path.join(outputs_dir, task_folder, "结果展示")
            if not os.path.isdir(showcase_dir):
                continue

            sub_buckets = {}
            for dirpath, _, filenames in os.walk(showcase_dir):
                rel_sub = os.path.relpath(dirpath, showcase_dir).replace("\\", "/")
                if rel_sub == ".":
                    rel_sub = ""
                for fname in filenames:
                    ext = os.path.splitext(fname)[1].lower()
                    if ext not in (".txt", ".md"):
                        continue
                    full_path = os.path.join(dirpath, fname)
                    try:
                        size = os.path.getsize(full_path)
                        if size <= 0 or size > 64 * 1024:
                            continue
                        with open(full_path, "r", encoding="utf-8-sig", errors="replace") as fh:
                            content = fh.read().strip()
                    except OSError:
                        continue
                    if not content:
                        continue
                    rel_from_ws = os.path.relpath(full_path, root_abs).replace("\\", "/")
                    preview = re.sub(r"\s+", " ", content)[:72]
                    sub_buckets.setdefault(rel_sub, []).append({
                        "relPath": rel_from_ws,
                        "name": fname,
                        "chars": len(content),
                        "preview": preview,
                    })

            def _bucket_rank(sub_key):
                low = sub_key.lower()
                if "视频提示词" in sub_key or "video" in low or "提示词" in sub_key or "prompt" in low:
                    return (0, sub_key)
                if sub_key == "":
                    return (1, sub_key)
                return (2, sub_key)

            for sub_key in sorted(sub_buckets.keys(), key=_bucket_rank):
                files = sorted(sub_buckets[sub_key], key=lambda item: _natural_sort_key(item["name"]))
                if not files:
                    continue
                groups.append({
                    "groupId": f"{ws_name}/{task_folder}/{sub_key}",
                    "memberName": member_name,
                    "workspaceDir": ws_name,
                    "taskFolder": task_folder,
                    "subFolder": sub_key or "结果展示根目录",
                    "isVideoPromptHint": ("视频提示词" in sub_key or "提示词" in sub_key or "prompt" in sub_key.lower()),
                    "count": len(files),
                    "files": files,
                })

    groups.sort(key=lambda g: (0 if g["isVideoPromptHint"] else 1, g["taskFolder"]), reverse=False)
    # 同一优先级按 taskFolder 时间倒序（最新任务排前面）
    prompt_groups = sorted([g for g in groups if g["isVideoPromptHint"]], key=lambda g: g["taskFolder"], reverse=True)
    other_groups = sorted([g for g in groups if not g["isVideoPromptHint"]], key=lambda g: g["taskFolder"], reverse=True)
    return prompt_groups + other_groups


def load_video_prompt_items(req_data):
    """安全解析批量视频提示词素材列表（支持 workspaces 相对路径与内联文本）。"""
    raw_items = req_data.get("videoPromptAssets")
    if not isinstance(raw_items, list) or not raw_items:
        return []

    root_abs = os.path.abspath(runtime.ws_root())
    loaded = []
    for idx, entry in enumerate(raw_items, start=1):
        if isinstance(entry, str):
            rel_path = entry.strip()
            name = os.path.basename(rel_path) or f"clip_{idx:02d}.txt"
            inline_text = ""
        elif isinstance(entry, dict):
            rel_path = str(entry.get("relPath") or "").strip()
            name = str(entry.get("name") or os.path.basename(rel_path) or f"clip_{idx:02d}.txt").strip()
            inline_text = str(entry.get("content") or entry.get("prompt") or "").strip()
        else:
            continue

        prompt_text = inline_text
        if rel_path and not prompt_text:
            norm_rel = rel_path.replace("\\", "/").lstrip("/")
            candidate = os.path.abspath(os.path.join(root_abs, norm_rel))
            if not (candidate == root_abs or candidate.startswith(root_abs + os.sep)):
                continue
            if not os.path.isfile(candidate):
                continue
            try:
                with open(candidate, "r", encoding="utf-8-sig", errors="replace") as fh:
                    prompt_text = fh.read().strip()
            except OSError:
                continue

        if not prompt_text:
            continue
        stem = os.path.splitext(os.path.basename(name))[0] or f"clip_{idx:02d}"
        loaded.append({
            "name": os.path.basename(name),
            "stem": stem,
            "relPath": rel_path,
            "prompt": prompt_text,
        })
    return loaded
