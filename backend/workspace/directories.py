"""员工目录、交付目录命名和系统文件夹操作。"""

import ctypes
import datetime
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time

import state_store
from backend import runtime
from backend.workspace import paths


def resolve_member_workspace(dir_name):
    safe_dir = paths.sanitize_segment(dir_name, fallback="")
    if not safe_dir:
        raise ValueError("无效的员工工作目录名称")
    root = runtime.ws_root()
    os.makedirs(root, exist_ok=True)
    root_real = os.path.realpath(root)
    target_real = os.path.realpath(os.path.join(root_real, safe_dir))
    if not (target_real.startswith(root_real + os.sep)):
        raise ValueError("禁止访问项目工作目录沙盒之外的路径")
    return safe_dir, target_real


def merge_or_rename_workspace(prev_dir, target_dir):
    """安全将旧员工工作目录重命名为新目录；若目标已存在则合并迁移文件后清理旧目录。"""
    if not os.path.isdir(prev_dir) or os.path.realpath(prev_dir) == os.path.realpath(target_dir):
        return False
    if not os.path.exists(target_dir):
        os.rename(prev_dir, target_dir)
        return True

    # 目标目录已存在时，逐项安全合并迁移，不覆盖已有文件
    for cur_root, dirnames, filenames in os.walk(prev_dir):
        rel_root = os.path.relpath(cur_root, prev_dir)
        dst_root = target_dir if rel_root == "." else os.path.join(target_dir, rel_root)
        os.makedirs(dst_root, exist_ok=True)
        for fn in filenames:
            src_f = os.path.join(cur_root, fn)
            dst_f = os.path.join(dst_root, fn)
            if not os.path.exists(dst_f):
                shutil.move(src_f, dst_f)
            elif fn == "activity.jsonl":
                try:
                    with open(src_f, "r", encoding="utf-8") as rf, open(dst_f, "a", encoding="utf-8") as wf:
                        wf.write(rf.read())
                except OSError:
                    pass
                try:
                    os.remove(src_f)
                except OSError:
                    pass
    shutil.rmtree(prev_dir, ignore_errors=True)
    return True


def ensure_member_workspace_structure(member_dir_path):
    profile_dir = os.path.join(member_dir_path, "profile")
    outputs_dir = os.path.join(member_dir_path, "outputs")
    logs_dir = os.path.join(member_dir_path, "logs")
    os.makedirs(profile_dir, exist_ok=True)
    os.makedirs(outputs_dir, exist_ok=True)
    os.makedirs(logs_dir, exist_ok=True)
    return profile_dir, outputs_dir, logs_dir


def normalize_positive_int(raw_val, fallback=0):
    try:
        n = int(raw_val)
        if n >= 1:
            return n
    except (TypeError, ValueError):
        pass
    return fallback


def resolve_round_and_step(req_data, task=None):
    """轮次与步骤只由 store.js 的 computeNextRoundAndStep 判定并写进执行记录。

    服务端不再自行编号：优先采用请求里随执行记录带来的编号，其次按 logId 从卡片的执行记录读取。
    """
    round_num = normalize_positive_int(req_data.get("roundNumber") or req_data.get("runNumber"), 0)
    if round_num >= 1:
        return round_num, normalize_positive_int(req_data.get("stepNumber"), 1)
    log_id = str(req_data.get("logId") or "")
    task_id = str((task or {}).get("id") or "")
    if log_id and task_id:
        stored, _ = state_store.get_task(task_id)
        for log in ((stored or task or {}).get("executionLogs") or []):
            if isinstance(log, dict) and log.get("id") == log_id:
                return (normalize_positive_int(log.get("roundNumber") or log.get("runNumber"), 1),
                        normalize_positive_int(log.get("stepNumber"), 1))
    return 1, 1


RUN_FOLDER_RE = re.compile(r"_round(\d+)(?:_step(\d+))?$")


def parse_run_folder(name):
    """从产出目录名解析 (轮次, 步骤)；无法识别时返回 None。"""
    match = RUN_FOLDER_RE.search(str(name or ""))
    if not match:
        return None
    return int(match.group(1)), int(match.group(2) or 1)


def create_task_output_dir(outputs_dir, task_title, round_number=None, step_number=None):
    stamp = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")
    task_slug = paths.sanitize_segment(task_title, fallback="task")[:36]
    round_num = normalize_positive_int(round_number, 0)
    step_num = normalize_positive_int(step_number, 1) if round_num >= 1 else 0
    if round_num >= 1:
        # 统一写出 step，避免 `_round2` 与 `_round2_step7` 并存造成的解析歧义
        base_name = f"{stamp}_{task_slug}_round{round_num}_step{step_num}"
    else:
        base_name = f"{stamp}_{task_slug}"
    folder_name = base_name
    suffix = 2
    while True:
        path = os.path.join(outputs_dir, folder_name)
        try:
            os.mkdir(path)
            return folder_name, path
        except FileExistsError:
            folder_name = f"{base_name}_{suffix}"
            suffix += 1


def _list_explorer_hwnds_windows():
    """枚举当前所有 Windows 资源管理器窗口 (CabinetWClass) 及其标题。"""
    if os.name != "nt":
        return []
    user32 = ctypes.windll.user32
    hwnds = []
    enum_proc_t = ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p)

    def _callback(hwnd, _lparam):
        if not user32.IsWindowVisible(hwnd):
            return True
        cls_buf = ctypes.create_unicode_buffer(128)
        user32.GetClassNameW(hwnd, cls_buf, 128)
        if cls_buf.value == "CabinetWClass":
            title_buf = ctypes.create_unicode_buffer(512)
            user32.GetWindowTextW(hwnd, title_buf, 512)
            hwnds.append((hwnd, title_buf.value or ""))
        return True

    user32.EnumWindows(enum_proc_t(_callback), 0)
    return hwnds


def _bring_window_to_front_windows(hwnd):
    """将指定资源管理器窗口置顶弹出到浏览器前方（不保持永久置顶）。"""
    if os.name != "nt" or not hwnd:
        return
    try:
        user32 = ctypes.windll.user32
        SW_RESTORE = 9
        SW_SHOW = 5
        HWND_TOPMOST = ctypes.c_void_p(-1)
        HWND_NOTOPMOST = ctypes.c_void_p(-2)
        SWP_NOMOVE = 0x0002
        SWP_NOSIZE = 0x0001
        SWP_SHOWWINDOW = 0x0040

        if user32.IsIconic(hwnd):
            user32.ShowWindow(hwnd, SW_RESTORE)
        else:
            user32.ShowWindow(hwnd, SW_SHOW)

        fg_hwnd = user32.GetForegroundWindow()
        cur_tid = ctypes.windll.kernel32.GetCurrentThreadId()
        fg_tid = user32.GetWindowThreadProcessId(fg_hwnd, None) if fg_hwnd else 0
        target_tid = user32.GetWindowThreadProcessId(hwnd, None)

        attached_fg = bool(fg_tid and fg_tid != cur_tid and user32.AttachThreadInput(cur_tid, fg_tid, True))
        attached_tg = bool(target_tid and target_tid != cur_tid and user32.AttachThreadInput(cur_tid, target_tid, True))
        try:
            user32.SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW)
            user32.SetWindowPos(hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW)
            user32.BringWindowToTop(hwnd)
            user32.SetForegroundWindow(hwnd)
        finally:
            if attached_tg:
                user32.AttachThreadInput(cur_tid, target_tid, False)
            if attached_fg:
                user32.AttachThreadInput(cur_tid, fg_tid, False)
    except Exception:
        pass


def open_folder_in_os(open_path):
    """打开本地文件夹并在 Windows 下主动将资源管理器弹出到最前，避免藏在浏览器后面。"""
    norm_path = os.path.normpath(open_path)
    if os.name == "nt":
        before_list = _list_explorer_hwnds_windows()
        before_hwnds = {h for h, _ in before_list}
        folder_label = os.path.basename(norm_path.rstrip("\\/"))

        try:
            # 放行新打开的资源管理器获取前台焦点（ASFW_ANY = -1）
            ctypes.windll.user32.AllowSetForegroundWindow(ctypes.c_uint(-1))
        except Exception:
            pass

        os.startfile(norm_path)

        def _focus_worker():
            started = time.time()
            deadline = started + 1.8
            target_hwnd = None
            while time.time() < deadline:
                time.sleep(0.08)
                after_list = _list_explorer_hwnds_windows()
                new_hwnds = [h for h, _ in after_list if h not in before_hwnds]
                if new_hwnds:
                    target_hwnd = new_hwnds[0]
                    break
                if folder_label and (time.time() - started) >= 0.25:
                    matched = [h for h, t in after_list if folder_label.lower() in t.lower()]
                    if matched:
                        target_hwnd = matched[0]
                        break
            if target_hwnd:
                _bring_window_to_front_windows(target_hwnd)

        threading.Thread(target=_focus_worker, name="focus-explorer", daemon=True).start()
    elif sys.platform == "darwin":
        subprocess.Popen(["open", norm_path])
    else:
        subprocess.Popen(["xdg-open", norm_path])


def append_workspace_log(logs_dir, entry):
    log_path = os.path.join(logs_dir, "activity.jsonl")
    record = dict(entry)
    record.setdefault("timestamp", datetime.datetime.now().isoformat(timespec="seconds"))
    with open(log_path, "a", encoding="utf-8") as fh:
        fh.write(json.dumps(record, ensure_ascii=False) + "\n")
