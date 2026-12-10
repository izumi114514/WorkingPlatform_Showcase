"""Per-account Prompt Library (.txt files + subfolders) and live task-binding resolution.

Prompts are stored as plain UTF-8 `.txt` files inside each account's workspace
root (`<workspaces_root>/提示词库/`), with optional real subfolders on disk so
files stay human-inspectable, gitignored, and isolated per account.
"""

import os
import re
import tempfile
from pathlib import Path, PureWindowsPath

PROMPT_DIR_NAME = "提示词库"
MAX_PROMPT_BYTES = 200 * 1024
MAX_STEM_LEN = 80
MAX_FOLDER_DEPTH = 5
_INVALID_CHARS_RE = re.compile(r'[<>:"/\\|?*\x00-\x1f]')


class PromptLibraryError(ValueError):
    pass


def prompt_dir(workspaces_root):
    if not workspaces_root:
        raise PromptLibraryError("工作目录未初始化。")
    return Path(workspaces_root).resolve() / PROMPT_DIR_NAME


def _validate_segment(raw, *, empty_msg, kind_label="名称"):
    seg = str(raw or "").strip().strip(".")
    if not seg:
        raise PromptLibraryError(empty_msg)
    if "/" in seg or "\\" in seg or ".." in seg or "\x00" in seg:
        raise PromptLibraryError(f"{kind_label}不能包含路径分隔符或 ..。")
    if _INVALID_CHARS_RE.search(seg):
        raise PromptLibraryError(f'{kind_label}不能包含 < > : " / \\ | ? * 等特殊字符。')
    if len(seg) > MAX_STEM_LEN:
        raise PromptLibraryError(f"{kind_label}过长，请控制在 {MAX_STEM_LEN} 个字符以内。")
    if PureWindowsPath(seg).is_reserved():
        raise PromptLibraryError(f"{kind_label}使用了系统保留名称，请换一个。")
    return seg


def normalize_folder_path(raw):
    text = str(raw or "").strip()
    if not text:
        return ""
    if "\\" in text or "\x00" in text:
        raise PromptLibraryError("文件夹路径无效。")
    parts = [p for p in text.split("/") if p != ""]
    if text.startswith("/") or text.endswith("/") or any(p in (".", "..") for p in parts):
        raise PromptLibraryError("文件夹路径无效。")
    if len(parts) > MAX_FOLDER_DEPTH:
        raise PromptLibraryError(f"文件夹嵌套最多支持 {MAX_FOLDER_DEPTH} 层。")
    clean_parts = [
        _validate_segment(part, empty_msg="请输入有效的文件夹名称。", kind_label="文件夹名称")
        for part in parts
    ]
    return "/".join(clean_parts)


def normalize_filename(raw):
    text = str(raw or "").strip()
    if not text:
        raise PromptLibraryError("请输入提示词文件名。")
    if "/" in text or "\\" in text or ".." in text or "\x00" in text:
        raise PromptLibraryError("文件名不能包含路径分隔符或 ..。")
    if _INVALID_CHARS_RE.search(text):
        raise PromptLibraryError('文件名不能包含 < > : " / \\ | ? * 等特殊字符。')
    stem = text[:-4] if text.lower().endswith(".txt") else text
    stem = _validate_segment(stem, empty_msg="请输入有效的提示词文件名。", kind_label="文件名")
    return f"{stem}.txt"


def normalize_prompt_path(raw, folder=""):
    """Normalize a prompt relative path (e.g. 'foo.txt' or '新闻类/foo.txt')."""
    text = str(raw or "").strip()
    if not text:
        raise PromptLibraryError("请输入提示词文件名。")
    if "\\" in text or "\x00" in text or text.startswith("/"):
        raise PromptLibraryError("提示词路径无效。")
    if "/" in text:
        dir_part, base_part = text.rsplit("/", 1)
        clean_dir = normalize_folder_path(dir_part)
        clean_file = normalize_filename(base_part)
        return f"{clean_dir}/{clean_file}" if clean_dir else clean_file
    clean_dir = normalize_folder_path(folder)
    clean_file = normalize_filename(text)
    return f"{clean_dir}/{clean_file}" if clean_dir else clean_file


def _resolve_folder(workspaces_root, folder_rel=""):
    root = prompt_dir(workspaces_root)
    clean_rel = normalize_folder_path(folder_rel)
    target = (root / clean_rel).resolve() if clean_rel else root
    if not target.is_relative_to(root):
        raise PromptLibraryError("文件夹路径越界。")
    return root, clean_rel, target


def _resolve_prompt_file(workspaces_root, raw_path, folder=""):
    root = prompt_dir(workspaces_root)
    rel_path = normalize_prompt_path(raw_path, folder=folder)
    target = (root / rel_path).resolve()
    if not target.is_relative_to(root):
        raise PromptLibraryError("提示词文件路径越界。")
    return root, rel_path, target


def _make_preview(content, limit=160):
    compact = re.sub(r"\s+", " ", str(content or "")).strip()
    return compact[:limit] + ("…" if len(compact) > limit else "")


def _read_entry(root, path):
    stat = path.stat()
    if stat.st_size > MAX_PROMPT_BYTES:
        raise PromptLibraryError(f"提示词文件过大（超过 {MAX_PROMPT_BYTES // 1024} KiB）。")
    content = path.read_text(encoding="utf-8-sig", errors="replace")
    rel = path.relative_to(root).as_posix()
    folder_rel = path.parent.relative_to(root).as_posix()
    if folder_rel == ".":
        folder_rel = ""
    return {
        "name": rel,
        "filename": path.name,
        "title": path.stem,
        "folder": folder_rel,
        "content": content,
        "preview": _make_preview(content),
        "chars": len(content),
        "size": stat.st_size,
        "updatedAt": int(stat.st_mtime * 1000),
    }


def list_prompts(workspaces_root):
    root = prompt_dir(workspaces_root)
    items = []
    folders = []
    folder_counts = {}

    if root.is_dir():
        for dirpath, dirnames, filenames in os.walk(root):
            dirnames[:] = sorted(d for d in dirnames if not d.startswith("."))
            cur = Path(dirpath)
            rel_dir = cur.relative_to(root).as_posix()
            if rel_dir == ".":
                rel_dir = ""
            elif len(rel_dir.split("/")) > MAX_FOLDER_DEPTH:
                dirnames[:] = []
                continue
            else:
                folder_counts.setdefault(rel_dir, 0)

            for fn in sorted(filenames):
                if fn.startswith(".") or not fn.lower().endswith(".txt"):
                    continue
                full = cur / fn
                if not full.is_file():
                    continue
                try:
                    entry = _read_entry(root, full)
                    items.append(entry)
                    # 计入本目录及所有祖先目录的提示词数量
                    if rel_dir:
                        parts = rel_dir.split("/")
                        for depth in range(1, len(parts) + 1):
                            anc = "/".join(parts[:depth])
                            folder_counts[anc] = folder_counts.get(anc, 0) + 1
                except (OSError, PromptLibraryError):
                    continue

        for rel_dir in sorted(folder_counts.keys(), key=lambda p: (p.count("/"), p.casefold())):
            full_dir = root / rel_dir
            parent = rel_dir.rsplit("/", 1)[0] if "/" in rel_dir else ""
            name = rel_dir.rsplit("/", 1)[-1]
            try:
                mtime = int(full_dir.stat().st_mtime * 1000)
            except OSError:
                mtime = 0
            folders.append({
                "path": rel_dir,
                "name": name,
                "parent": parent,
                "count": folder_counts[rel_dir],
                "updatedAt": mtime,
            })

    items.sort(key=lambda item: (-item["updatedAt"], item["name"].casefold()))
    return {
        "folder": str(root),
        "folders": folders,
        "items": items,
    }


def get_prompt(workspaces_root, raw_path):
    root, rel_path, target = _resolve_prompt_file(workspaces_root, raw_path)
    if target.is_file():
        return _read_entry(root, target)
    # 兜底：若文件被拖拽移入子文件夹，按唯一同名文件名查找，避免旧绑定失效
    if "/" not in rel_path and root.is_dir():
        matches = [
            p for p in root.rglob("*.txt")
            if p.is_file() and not p.name.startswith(".") and p.name.casefold() == rel_path.casefold()
        ]
        if len(matches) == 1:
            return _read_entry(root, matches[0])
    raise PromptLibraryError(f"找不到提示词文件「{rel_path}」。")


def create_folder(workspaces_root, folder_name, parent=""):
    clean_name = _validate_segment(folder_name, empty_msg="请输入文件夹名称。", kind_label="文件夹名称")
    clean_parent = normalize_folder_path(parent)
    rel = f"{clean_parent}/{clean_name}" if clean_parent else clean_name
    _, clean_rel, target = _resolve_folder(workspaces_root, rel)
    if target.exists():
        raise PromptLibraryError(f"文件夹「{clean_name}」已存在。")
    target.mkdir(parents=True, exist_ok=False)
    return {
        "folder": {
            "path": clean_rel,
            "name": clean_name,
            "parent": clean_parent,
            "count": 0,
            "updatedAt": int(target.stat().st_mtime * 1000),
        }
    }


def delete_folder(workspaces_root, folder_path):
    _, clean_rel, target = _resolve_folder(workspaces_root, folder_path)
    if not clean_rel:
        raise PromptLibraryError("不能删除提示词库根目录。")
    if not target.is_dir():
        raise PromptLibraryError(f"文件夹「{clean_rel}」不存在。")
    remaining = [p for p in target.iterdir() if not p.name.startswith(".")]
    if remaining:
        raise PromptLibraryError("该文件夹内还有提示词或子文件夹，请先移出或删除后再删除文件夹。")
    target.rmdir()
    return {"path": clean_rel, "deleted": True}


def save_prompt(workspaces_root, raw_name, content, *, folder="", original_name="", overwrite=False):
    if content is None or not isinstance(content, str):
        raise PromptLibraryError("提示词正文必须是文本。")
    encoded = content.encode("utf-8")
    if len(encoded) > MAX_PROMPT_BYTES:
        raise PromptLibraryError(f"提示词内容超过 {MAX_PROMPT_BYTES // 1024} KiB 上限。")

    orig_rel = ""
    orig_target = None
    eff_folder = folder
    if original_name:
        _, orig_rel, orig_target = _resolve_prompt_file(workspaces_root, original_name)
        if not orig_target.is_file():
            raise PromptLibraryError(f"原提示词文件「{orig_rel}」不存在。")
        if not eff_folder and "/" in orig_rel:
            eff_folder = orig_rel.rsplit("/", 1)[0]

    clean_file = normalize_filename(raw_name)
    root, rel_path, target = _resolve_prompt_file(workspaces_root, clean_file, folder=eff_folder)
    target.parent.mkdir(parents=True, exist_ok=True)

    renaming = bool(orig_target and orig_rel.casefold() != rel_path.casefold())
    if not orig_target and not overwrite and target.exists():
        raise PromptLibraryError(f"提示词文件「{target.name}」已存在，请换一个名称。")
    if renaming and target.exists():
        raise PromptLibraryError(f"目标位置已存在同名文件「{target.name}」，无法覆盖。")

    tmp_path = None
    try:
        fd, tmp_name = tempfile.mkstemp(prefix=".prompt-", suffix=".tmp", dir=str(target.parent))
        tmp_path = Path(tmp_name)
        with os.fdopen(fd, "wb") as stream:
            stream.write(encoded)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(tmp_path, target)
        tmp_path = None
        if renaming and orig_target and orig_target.is_file():
            try:
                orig_target.unlink()
            except OSError:
                pass
    finally:
        if tmp_path and tmp_path.exists():
            try:
                tmp_path.unlink()
            except OSError:
                pass

    return _read_entry(root, target)


def move_prompt(workspaces_root, source_path, target_folder=""):
    """Move a `.txt` prompt file to another folder (or '' for root) on disk."""
    root, src_rel, src_file = _resolve_prompt_file(workspaces_root, source_path)
    if not src_file.is_file():
        raise PromptLibraryError(f"找不到要移动的提示词文件「{src_rel}」。")
    _, dst_folder_rel, dst_dir = _resolve_folder(workspaces_root, target_folder)
    if dst_folder_rel and not dst_dir.is_dir():
        raise PromptLibraryError(f"目标文件夹「{dst_folder_rel}」不存在。")
    dst_dir.mkdir(parents=True, exist_ok=True)
    dst_file = (dst_dir / src_file.name).resolve()
    if not dst_file.is_relative_to(root):
        raise PromptLibraryError("目标路径越界。")
    dst_rel = dst_file.relative_to(root).as_posix()
    if src_rel.casefold() == dst_rel.casefold():
        return {"from": src_rel, "moved": False, "item": _read_entry(root, src_file)}
    if dst_file.exists():
        raise PromptLibraryError(f"目标文件夹中已存在同名文件「{src_file.name}」。")
    os.replace(src_file, dst_file)
    return {"from": src_rel, "moved": True, "item": _read_entry(root, dst_file)}


def delete_prompt(workspaces_root, raw_path):
    _, rel_path, target = _resolve_prompt_file(workspaces_root, raw_path)
    if not target.is_file():
        raise PromptLibraryError(f"提示词文件「{rel_path}」不存在或已删除。")
    target.unlink()
    return {"name": rel_path, "deleted": True}


def resolve_bound_prompt_text(workspaces_root, task):
    """If task binds a prompt library `.txt` file, return (latest_text, True)."""
    if not isinstance(task, dict):
        return None, False
    if str(task.get("noteMode") or "").strip().lower() != "template":
        return None, False
    raw_name = str(task.get("promptTemplateFile") or "").strip()
    if not raw_name:
        return None, False
    try:
        entry = get_prompt(workspaces_root, raw_name)
        return entry["content"], True
    except (OSError, PromptLibraryError):
        return None, False


def apply_bound_prompt_to_request(workspaces_root, task, user_prompt, tts_script="", video_prompt=""):
    """Refresh task note and prompt body from bound `.txt` prompt file before running an agent job."""
    latest, found = resolve_bound_prompt_text(workspaces_root, task)
    if not found:
        return task, user_prompt, tts_script, video_prompt
    old_note = str((task or {}).get("note") or "")
    new_note = latest.strip()
    updated_task = dict(task)
    updated_task["note"] = new_note

    old_marker = "正文说明：" + (old_note if old_note else "（无补充正文，请根据标题合理拆解并完成）")
    new_marker = "正文说明：" + (new_note if new_note else "（无补充正文，请根据标题合理拆解并完成）")
    updated_prompt = str(user_prompt or "")
    if old_marker in updated_prompt:
        updated_prompt = updated_prompt.replace(old_marker, new_marker, 1)

    updated_tts = tts_script
    if tts_script and old_note and tts_script.strip() == old_note.strip():
        updated_tts = new_note
    updated_video = video_prompt
    if video_prompt and old_note and video_prompt.strip() == old_note.strip():
        updated_video = new_note

    return updated_task, updated_prompt, updated_tts, updated_video
