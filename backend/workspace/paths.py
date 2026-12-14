"""工作目录路径校验与单次执行产出清理。"""

import os
import re
import shutil

from backend import runtime


def sanitize_segment(name, fallback="item"):
    raw = str(name or "").strip()
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "_", raw)
    cleaned = re.sub(r"\s+", "_", cleaned).strip("._ ")
    if not cleaned or cleaned in (".", ".."):
        return fallback
    return cleaned[:64]


def _cleanup_cancelled_output(job):
    """Delete only the server-allocated output folder for this execution."""
    workspace = str(job.get("workspaceDir") or "")
    folder = str(job.get("folderName") or "")
    if not folder:
        return
    _delete_run_output(runtime._job_workspaces_root(job), workspace, folder)


def _run_output_path(workspaces, workspace, folder):
    if (
        not workspace or sanitize_segment(workspace, "") != workspace
        or re.search(r'[<>:"/\\|?*\x00-\x1f]', folder) or folder != folder.strip(". ")
    ):
        raise ValueError("本轮产出目录无效，未清理。")
    root = os.path.realpath(workspaces)
    target = os.path.abspath(os.path.join(root, workspace, "outputs", folder))
    if (
        os.path.commonpath([root, target]) != root
        or os.path.normcase(os.path.realpath(target)) != os.path.normcase(target)
    ):
        raise ValueError("本轮产出目录超出允许的范围，未清理。")
    return target


def _delete_run_output(workspaces, workspace, folder):
    target = _run_output_path(workspaces, workspace, folder)
    try:
        shutil.rmtree(target)
        return True
    except FileNotFoundError:
        if os.path.lexists(target):
            raise
        return False
