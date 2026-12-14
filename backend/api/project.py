"""项目库、提示词库与文件预览接口。"""

from pathlib import Path
import os
import re
import subprocess
import urllib.request

import accounts
import project_library
import prompt_library
import store_ops
import windows_folder_picker
from backend import runtime
from backend.workspace import directories


class ProjectAPI:
    def _handle_project_api(self, action, data):
        account = accounts.account_key(runtime.current_account_name())
        try:
            if not isinstance(data, dict):
                raise project_library.LibraryError("请求格式不正确。")
            if action == "pick-folder":
                path = data.get("path", "")
                if not isinstance(path, str):
                    raise project_library.LibraryError("目录路径格式不正确。")
                result = {"path": windows_folder_picker.pick_folder(path)}
            elif action in ("create", "open"):
                name = (data.get("name") or "") if action == "create" else None
                result = {"project": runtime.PROJECT_LIBRARY.open(account, data.get("path"), runtime.PROJECT_ROOT, name)}
            elif action == "inspect":
                result = {"items": runtime.PROJECT_LIBRARY.inspect_paths(account, data.get("projects"), runtime.PROJECT_ROOT)}
            else:
                handle, library = runtime.PROJECT_LIBRARY.resolve(account, data.get("handle"), data.get("path"), runtime.PROJECT_ROOT)
                if action == "files":
                    result = {"handle": handle, **library.scan()}
                elif action == "open-folder":
                    directories.open_folder_in_os(str(library.folder(data.get("subpath"))))
                    result = {}
                else:
                    task_id, scope = data.get("taskId"), data.get("scope")
                    if not isinstance(task_id, str) or scope not in (project_library.FINAL, project_library.ALL):
                        raise project_library.LibraryError("请选择任务和同步范围。")
                    delivery = store_ops.project_delivery(task_id, scope)
                    args = (delivery, Path(runtime.ws_root()), scope, data.get("date"))
                    result = library.preview(*args) if action == "preview" else library.sync(*args, data.get("token"))
        except project_library.PlanChanged as exc:
            self._send_json(409, {"ok": False, "error": {"message": str(exc)}})
        except (ValueError, OSError, store_ops.StoreOpError, subprocess.SubprocessError) as exc:
            self._send_json(400, {"ok": False, "error": {"message": str(exc)}})
        else:
            self._send_json(200, {"ok": True, **result})

    def _handle_prompt_api(self, action, data):
        try:
            if not isinstance(data, dict):
                raise prompt_library.PromptLibraryError("请求格式不正确。")
            root = runtime.ws_root()
            if action == "list":
                result = prompt_library.list_prompts(root)
            elif action == "get":
                result = {"item": prompt_library.get_prompt(root, data.get("name"))}
            elif action == "save":
                item = prompt_library.save_prompt(
                    root,
                    data.get("name"),
                    data.get("content", ""),
                    folder=str(data.get("folder") or ""),
                    original_name=str(data.get("originalName") or ""),
                    overwrite=bool(data.get("overwrite")),
                )
                result = {"item": item}
            elif action == "delete":
                result = prompt_library.delete_prompt(root, data.get("name"))
            elif action == "create-folder":
                result = prompt_library.create_folder(
                    root,
                    data.get("name"),
                    parent=str(data.get("parent") or ""),
                )
            elif action == "delete-folder":
                result = prompt_library.delete_folder(root, data.get("path"))
            elif action == "move":
                result = prompt_library.move_prompt(
                    root,
                    data.get("name"),
                    str(data.get("targetFolder") or ""),
                )
            elif action == "open-folder":
                rel_folder = prompt_library.normalize_folder_path(data.get("folder") or "")
                folder = prompt_library.prompt_dir(root) / rel_folder if rel_folder else prompt_library.prompt_dir(root)
                folder.mkdir(parents=True, exist_ok=True)
                directories.open_folder_in_os(str(folder))
                result = {"folder": str(folder)}
            else:
                raise prompt_library.PromptLibraryError("未知的提示词库操作。")
        except (ValueError, OSError, subprocess.SubprocessError) as exc:
            self._send_json(400, {"ok": False, "error": {"message": str(exc)}})
        else:
            self._send_json(200, {"ok": True, **result})

    def _send_project_file(self):
        query = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
        try:
            library = runtime.PROJECT_LIBRARY.get(accounts.account_key(runtime.current_account_name()), query["project"][0])
            path = library.file(query["path"][0])
            content_type = runtime.PROJECT_PREVIEW_TYPES.get(path.suffix.lower())
            if not content_type or not path.is_file():
                raise ValueError("归档文件不可预览。")
            stream = path.open("rb")
        except (KeyError, ValueError, OSError):
            self.send_error(404, "Project file unavailable")
            return

        with stream:
            size = os.fstat(stream.fileno()).st_size
            if size == 0:
                self.send_response(200)
                self.send_header("Content-Type", content_type)
                self.send_header("X-Content-Type-Options", "nosniff")
                self.send_header("Accept-Ranges", "bytes")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            start, end = 0, size - 1
            byte_range = self.headers.get("Range")
            if byte_range:
                bounds = re.fullmatch(r"bytes=(\d{0,20})-(\d{0,20})", byte_range)
                if bounds:
                    first, last = bounds.groups()
                    start = int(first) if first else max(0, size - int(last or "0"))
                    end = min(end, int(last)) if first and last else end
                if not bounds or not 0 <= start <= end < size:
                    self.send_response(416)
                    self.send_header("Content-Range", f"bytes */{size}")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
            self.send_response(206 if byte_range else 200)
            self.send_header("Content-Type", content_type)
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Content-Length", str(end - start + 1))
            if byte_range:
                self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
            self.end_headers()
            if self.command == "HEAD":
                return
            stream.seek(start)
            remaining = end - start + 1
            try:
                while remaining > 0 and (chunk := stream.read(min(remaining, 256 * 1024))):
                    self.wfile.write(chunk)
                    remaining -= len(chunk)
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                pass
