"""Local project folder archive & scanner.

Only real deliverable files are written into the user's selected folder
(single tasks under <project_root>/<YYYY-MM-DD>/<filename>, task groups
under <project_root>/<YYYY-MM-DD>/<step_title>/<filename>). No metadata,
manifest, note, or hidden config files are left inside the project folder.
"""

import datetime as dt
import hashlib
import json
import os
import re
import shutil
import threading
import uuid
from contextlib import suppress
from pathlib import Path, PureWindowsPath

import app_config

FINAL = "final"
ALL = "all"

TEMP_PREFIX = ".wb-tmp-"
IGNORED_FILENAMES = frozenset({"thumbs.db", ".ds_store", "desktop.ini"})

VIDEO_EXTS = frozenset({".mp4", ".webm", ".mov", ".mkv", ".avi", ".m4v"})
AUDIO_EXTS = frozenset({".wav", ".mp3", ".ogg", ".flac", ".m4a", ".aac"})
IMAGE_EXTS = frozenset({".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".svg"})
DOC_EXTS = frozenset({
    ".md", ".txt", ".pdf", ".docx", ".doc", ".xlsx", ".xls",
    ".csv", ".pptx", ".ppt", ".srt", ".vtt", ".json", ".html", ".htm",
})

PREVIEW_TYPES = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".wav": "audio/wav",
    ".mp3": "audio/mpeg",
    ".ogg": "audio/ogg",
    ".flac": "audio/flac",
    ".m4a": "audio/mp4",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".pdf": "application/pdf",
    **dict.fromkeys((".txt", ".md", ".srt", ".json", ".csv", ".vtt"), "text/plain; charset=utf-8"),
}

DATE_FOLDER_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


class LibraryError(ValueError):
    pass


class PlanChanged(LibraryError):
    pass


def _json(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True)


def _hash(value):
    return hashlib.sha256(value).hexdigest()


def _file_sha256(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def _segment(name, fallback):
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "_", str(name or "")).strip(" .")[:60].rstrip(" .")
    if name and PureWindowsPath(name).is_reserved():
        name = "_" + name
    return name or fallback


def _parts(relative):
    if not isinstance(relative, str) or not relative or re.search(r'[\\:\x00-\x1f]', relative):
        raise LibraryError("文件路径无效。")
    parts = relative.split("/")
    if any(not part or part in (".", "..") or part.rstrip(" .") != part for part in parts):
        raise LibraryError("文件路径无效。")
    return parts


def _child(root, *parts):
    path = root.joinpath(*parts)
    if not path.resolve().is_relative_to(root.resolve()):
        raise LibraryError("文件位置超出目录。")
    return path


def _project_root(raw, app_root):
    if not isinstance(raw, str) or not raw.strip() or not Path(raw.strip()).is_absolute():
        raise LibraryError("请选择电脑上的本地文件夹。")
    root = Path(raw.strip()).resolve()
    if not root.is_dir():
        raise LibraryError("找不到这个文件夹，请重新选择。")
    if any(root.is_relative_to(folder) for folder in [Path(app_root).resolve(), *app_config.protected_dirs()]):
        raise LibraryError("请选择工作台安装目录之外的文件夹。")
    return root


def _file_category(suffix):
    ext = suffix.lower()
    if ext in VIDEO_EXTS:
        return "video"
    if ext in AUDIO_EXTS:
        return "audio"
    if ext in IMAGE_EXTS:
        return "image"
    if ext in DOC_EXTS:
        return "doc"
    return "other"


def _numbered_filename(filename, index):
    if index <= 1:
        return filename
    path = PureWindowsPath(filename)
    stem = path.stem or "file"
    suffix = path.suffix
    return f"{stem} ({index}){suffix}"


def _same_content(dest_path, source_path, data, expected_size, source_digest_box):
    try:
        dest_stat = dest_path.stat()
    except OSError:
        return False
    if not dest_path.is_file() or dest_stat.st_size != expected_size:
        return False
    if source_digest_box[0] is None:
        source_digest_box[0] = _hash(data) if data is not None else _file_sha256(source_path)
    try:
        return _file_sha256(dest_path) == source_digest_box[0]
    except OSError:
        return False


def _copy_verified(target, source, data, size, stamp):
    with target.open("wb") as out:
        if source:
            digest = hashlib.sha256()
            with source.open("rb") as incoming:
                for chunk in iter(lambda: incoming.read(1024 * 1024), b""):
                    out.write(chunk)
                    digest.update(chunk)
                expected = digest.hexdigest()
        else:
            out.write(data)
            expected = stamp
        out.flush()
        os.fsync(out.fileno())
    with target.open("rb") as written:
        if target.stat().st_size != size or hashlib.file_digest(written, "sha256").hexdigest() != expected:
            raise LibraryError(f"「{target.name}」复制校验失败，请重试。")
    if source and source.stat().st_mtime_ns != stamp:
        raise PlanChanged(f"「{target.name}」在同步期间发生变化，请重新预览。")
    return expected


def _folder_sort_key(item):
    name = item["name"]
    if DATE_FOLDER_RE.match(name):
        # Date folders newest first
        return (0, -int(name.replace("-", "")), "")
    if name == "":
        # Root files last
        return (2, 0, "")
    return (1, 0, name.lower())


class Library:
    def __init__(self, root):
        self.root = root
        self.lock = threading.Lock()

    def _ensure_exists(self):
        if not self.root.is_dir():
            raise LibraryError("找不到该项目文件夹，请检查磁盘或重新关联目录。")

    def _walk_files(self):
        self._ensure_exists()
        resolved_root = self.root.resolve()
        files = []
        for dirpath, dirnames, filenames in os.walk(self.root):
            # Keep deterministic order and avoid temp dirs or escaping symlinks
            kept_dirs = []
            for dname in dirnames:
                if dname.startswith(TEMP_PREFIX):
                    continue
                dpath = Path(dirpath) / dname
                if dpath.is_symlink():
                    continue
                kept_dirs.append(dname)
            dirnames[:] = kept_dirs

            for fname in filenames:
                if fname.startswith(TEMP_PREFIX) or fname.lower() in IGNORED_FILENAMES:
                    continue
                fpath = Path(dirpath) / fname
                if fpath.is_symlink():
                    continue
                try:
                    resolved = fpath.resolve()
                    if not resolved.is_relative_to(resolved_root):
                        continue
                    stat = fpath.stat()
                except OSError:
                    continue
                rel = fpath.relative_to(self.root).as_posix()
                rel_parts = rel.split("/")
                folder = rel_parts[0] if len(rel_parts) > 1 else ""
                subpath = "/".join(rel_parts[1:]) if len(rel_parts) > 1 else fname
                suffix = fpath.suffix.lower()
                files.append({
                    "relativePath": rel,
                    "name": fname,
                    "folder": folder,
                    "subpath": subpath,
                    "bytes": stat.st_size,
                    "modifiedAt": int(stat.st_mtime * 1000),
                    "category": _file_category(suffix),
                    "previewType": PREVIEW_TYPES.get(suffix, ""),
                })
        return files

    def stats(self):
        files = self._walk_files()
        folders = {item["folder"] for item in files if item["folder"]}
        total_bytes = sum(item["bytes"] for item in files)
        latest = max((item["modifiedAt"] for item in files), default=None)
        return {
            "exists": True,
            "fileCount": len(files),
            "folderCount": len(folders),
            "totalBytes": total_bytes,
            "latestModifiedAt": latest,
        }

    def scan(self):
        files = self._walk_files()
        files.sort(key=lambda item: (-item["modifiedAt"], item["relativePath"].lower()))

        folder_map = {}
        category_counts = {"video": 0, "audio": 0, "image": 0, "doc": 0, "other": 0}
        total_bytes = 0
        latest = None
        for item in files:
            total_bytes += item["bytes"]
            if latest is None or item["modifiedAt"] > latest:
                latest = item["modifiedAt"]
            cat = item["category"]
            if cat in category_counts:
                category_counts[cat] += 1
            folder = item["folder"]
            entry = folder_map.get(folder)
            if entry is None:
                entry = {
                    "name": folder,
                    "count": 0,
                    "totalBytes": 0,
                    "latestModifiedAt": item["modifiedAt"],
                }
                folder_map[folder] = entry
            entry["count"] += 1
            entry["totalBytes"] += item["bytes"]
            if item["modifiedAt"] > entry["latestModifiedAt"]:
                entry["latestModifiedAt"] = item["modifiedAt"]

        folders = sorted(folder_map.values(), key=_folder_sort_key)
        return {
            "path": str(self.root),
            "fileCount": len(files),
            "folderCount": sum(1 for f in folders if f["name"]),
            "totalBytes": total_bytes,
            "latestModifiedAt": latest,
            "categories": category_counts,
            "folders": folders,
            "files": files,
        }

    def file(self, relative_path):
        self._ensure_exists()
        path = _child(self.root, *_parts(relative_path))
        if not path.is_file():
            raise LibraryError("找不到这个文件。")
        return path

    def folder(self, relative_path=None):
        self._ensure_exists()
        if not relative_path:
            return self.root
        path = _child(self.root, *_parts(relative_path))
        if path.is_file():
            return path.parent
        if path.is_dir():
            return path
        raise LibraryError("找不到这个目录。")

    def _plan(self, delivery, workspace, scope, date):
        self._ensure_exists()
        if not delivery:
            raise LibraryError("这个任务没有可同步的已验收交付。请确认已验收并保存。")
        if scope not in (FINAL, ALL):
            raise LibraryError("请选择同步范围。")
        try:
            date = dt.date.fromisoformat(date).isoformat()
        except (TypeError, ValueError) as exc:
            raise LibraryError("请选择有效的归档日期。") from exc

        planned = []
        pending = []
        used_targets = set()
        stages = delivery.get("stages") or []
        is_group = bool(delivery.get("isGroup")) or len(stages) > 1

        for stage_index, stage in enumerate(stages, start=1):
            origin = stage.get("delivery")
            text_body = stage.get("text") or ""
            stage_num = stage.get("number") or stage_index
            stage_folder = _segment(stage.get("title"), f"步骤{stage_num}") if is_group else ""
            if origin:
                paths = list(dict.fromkeys(origin.get("files") or []))
            elif text_body:
                base_title = stage.get("title") if is_group else delivery.get("title")
                paths = [_segment(base_title, "交付正文") + ".md"]
            else:
                paths = []

            for relative in paths:
                source = None
                parts = _parts(relative)
                if origin:
                    workspace_dir = _parts(origin["workspaceDir"])
                    run_folder = _parts(origin["folderName"])
                    if len(workspace_dir) != 1 or len(run_folder) != 1 or parts[0] != "结果展示" or len(parts) < 2:
                        raise LibraryError("任务交付记录中的文件位置无效。")
                    source = _child(workspace, *workspace_dir, "outputs", *run_folder, *parts)
                    sub_parts = parts[1:]
                else:
                    sub_parts = parts

                if source:
                    try:
                        source_stat = source.stat()
                    except FileNotFoundError as exc:
                        raise LibraryError(f"找不到交付文件「{sub_parts[-1]}」，请恢复后再同步。") from exc
                    if not source.is_file():
                        raise LibraryError(f"交付文件「{sub_parts[-1]}」不可读取。")
                    size = source_stat.st_size
                    data = None
                    stamp = source_stat.st_mtime_ns
                else:
                    data = text_body.encode("utf-8")
                    size = len(data)
                    stamp = _hash(data)

                parent_sub = sub_parts[:-1]
                orig_name = sub_parts[-1]
                digest_box = [None]
                suffix_index = 1
                matched_existing = False
                chosen_parts = None
                chosen_rel = None

                while True:
                    cand_name = _numbered_filename(orig_name, suffix_index)
                    cand_parts = [date, stage_folder, *parent_sub, cand_name] if stage_folder else [date, *parent_sub, cand_name]
                    cand_rel = "/".join(cand_parts)
                    cand_key = cand_rel.lower()
                    cand_path = _child(self.root, *cand_parts)

                    if cand_key not in used_targets:
                        if cand_path.exists():
                            if _same_content(cand_path, source, data, size, digest_box):
                                matched_existing = True
                                chosen_parts = cand_parts
                                chosen_rel = cand_rel
                                used_targets.add(cand_key)
                                break
                        else:
                            chosen_parts = cand_parts
                            chosen_rel = cand_rel
                            used_targets.add(cand_key)
                            break
                    suffix_index += 1

                info = {
                    "name": chosen_parts[-1],
                    "targetPath": chosen_rel,
                    "stage": stage.get("title") or "",
                    "bytes": size,
                    "added": not matched_existing,
                }
                planned.append(info)
                if not matched_existing:
                    pending.append((info, chosen_parts, source, data, stamp))

        if not planned:
            raise LibraryError("所选范围没有交付文件，请尝试同步全阶段。")

        token_payload = [
            str(self.root),
            date,
            scope,
            delivery.get("taskId"),
            delivery.get("run"),
            [(item["targetPath"], item["bytes"], item["added"]) for item in planned],
            [(parts, stamp) for _info, parts, _src, _data, stamp in pending],
        ]
        token = _hash(_json(token_payload).encode("utf-8"))
        return token, date, planned, pending

    def preview(self, delivery, workspace, scope, date):
        token, resolved_date, planned, pending = self._plan(delivery, workspace, scope, date)
        return {
            "token": token,
            "date": resolved_date,
            "targetFolder": resolved_date,
            "addedCount": len(pending),
            "skippedCount": len(planned) - len(pending),
            "addedBytes": sum(info["bytes"] for info, *_ in pending),
            "files": planned,
        }

    def sync(self, delivery, workspace, scope, date, token):
        with self.lock:
            fresh, resolved_date, planned, pending = self._plan(delivery, workspace, scope, date)
            if not token or token != fresh:
                raise PlanChanged("交付或目标目录已更新，请重新核对后再同步。")
            if not pending:
                return {"added": 0, "skipped": len(planned), "date": resolved_date}
            need_bytes = sum(info["bytes"] for info, *_ in pending)
            if need_bytes > shutil.disk_usage(self.root).free:
                raise LibraryError("目标盘可用空间不足，请释放空间后重试。")

            created_dirs = []
            temp_files = []
            try:
                staged = []
                for info, target_parts, source, data, stamp in pending:
                    dest = _child(self.root, *target_parts)
                    missing_dirs = []
                    cur = dest.parent
                    while cur != self.root and not cur.exists():
                        missing_dirs.append(cur)
                        cur = cur.parent
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    for d in missing_dirs:
                        if d not in created_dirs:
                            created_dirs.append(d)
                    tmp = dest.parent / f"{TEMP_PREFIX}{uuid.uuid4().hex}.tmp"
                    temp_files.append(tmp)
                    _copy_verified(tmp, source, data, info["bytes"], stamp)
                    staged.append((tmp, dest))
                for tmp, dest in staged:
                    os.replace(tmp, dest)
                    if tmp in temp_files:
                        temp_files.remove(tmp)
            finally:
                for tmp in temp_files:
                    with suppress(OSError):
                        tmp.unlink(missing_ok=True)
                for d in sorted(created_dirs, key=lambda p: len(p.parts), reverse=True):
                    if d.is_dir():
                        with suppress(OSError):
                            if not any(d.iterdir()):
                                d.rmdir()
            return {
                "added": len(pending),
                "skipped": len(planned) - len(pending),
                "date": resolved_date,
            }


class Session:
    """Process-local path registry mapping per-account handles to verified local folders."""

    def __init__(self):
        self._lock = threading.Lock()
        self._opened = {}
        self._by_root = {}
        self._libraries = {}

    def _register(self, account, root):
        key = (account, root)
        if key in self._by_root:
            handle = self._by_root[key]
            library = self._opened[handle][1]
        else:
            handle = uuid.uuid4().hex
            self._by_root[key] = handle
            library = self._libraries.setdefault(root, Library(root))
            self._opened[handle] = (account, library)
        return handle, library

    def open(self, account, raw_path, app_root, create_name=None):
        root = _project_root(raw_path, app_root)
        with self._lock:
            display_name = root.name or str(root)
            if create_name is not None:
                name = create_name.strip() if isinstance(create_name, str) else ""
                if not name or len(name) > 60:
                    raise LibraryError("请输入 1 到 60 个字的项目名称。")
                root = _child(root, _segment(name, "项目"))
                try:
                    root.mkdir()
                except FileExistsError as exc:
                    raise LibraryError("这里已有同名文件夹，请换个项目名称或直接打开该文件夹。") from exc
                display_name = name
            handle, library = self._register(account, root)
            return {
                "handle": handle,
                "name": display_name,
                "path": str(root),
                **library.stats(),
            }

    def inspect_paths(self, account, items, app_root):
        if not isinstance(items, list):
            raise LibraryError("项目列表格式不正确。")
        results = []
        for item in items:
            if not isinstance(item, dict):
                continue
            item_id = str(item.get("id") or "")
            raw_path = item.get("path") or ""
            try:
                root = _project_root(raw_path, app_root)
                with self._lock:
                    handle, library = self._register(account, root)
                stats = library.stats()
                results.append({
                    "id": item_id,
                    "handle": handle,
                    "path": str(root),
                    **stats,
                })
            except (ValueError, OSError) as exc:
                results.append({
                    "id": item_id,
                    "handle": "",
                    "path": str(raw_path),
                    "exists": False,
                    "error": str(exc),
                    "fileCount": 0,
                    "folderCount": 0,
                    "totalBytes": 0,
                    "latestModifiedAt": None,
                })
        return results

    def get(self, account, handle):
        with self._lock:
            opened = self._opened.get(handle) if isinstance(handle, str) else None
        if not opened or opened[0] != account:
            raise LibraryError("请先选择或打开项目文件夹。")
        return opened[1]

    def resolve(self, account, handle, raw_path, app_root):
        with self._lock:
            opened = self._opened.get(handle) if isinstance(handle, str) else None
            if opened and opened[0] == account:
                return handle, opened[1]
        if isinstance(raw_path, str) and raw_path.strip():
            root = _project_root(raw_path, app_root)
            with self._lock:
                return self._register(account, root)
        raise LibraryError("请先选择或打开项目文件夹。")
