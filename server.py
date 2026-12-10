#!/usr/bin/env python3
"""
工作台本地服务与多模型 API 安全代理（支持 Gemini / DeepSeek / 阿里云百炼，零第三方依赖）

用法：
  1. 可在同目录创建 .env 文件写入 GEMINI_API_KEY / DEEPSEEK_API_KEY / ALIYUN_API_KEY
  2. 运行 python server.py（或双击 start.bat）
  3. 浏览器访问 http://127.0.0.1:8765
"""

import base64
import calendar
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
import urllib.error
import urllib.parse
import urllib.request
import uuid
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from types import SimpleNamespace

import accounts
import agent_runtime
import app_lifecycle
import market_data
import data_backup
import environment_check
import project_library
import prompt_library
import state_store
import store_ops
import task_storage
import windows_folder_picker

HOST = "127.0.0.1"
PORT = int(os.environ.get("WORKBENCH_PORT", "8765"))
STARTUP_ENVIRONMENT = None
ENVIRONMENT_API = "/api/environment"
DEFAULT_GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta"
DEFAULT_DEEPSEEK_BASE_URL = "https://api.deepseek.com"
DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1"
DEFAULT_ALIYUN_BASE_URL = "https://dashscope.aliyuncs.com"
ALIYUN_PRESET_VIDEO_MODELS = [
    {"id": "wan2.6-t2v", "label": "万相 2.6 文生视频 (wan2.6-t2v)"},
    {"id": "wan2.6-i2v", "label": "万相 2.6 图生视频 (wan2.6-i2v)"},
    {"id": "wan2.6-i2v-flash", "label": "万相 2.6 图生视频极速版 (wan2.6-i2v-flash)"},
    {"id": "wan2.5-t2v-preview", "label": "万相 2.5 文生视频 (wan2.5-t2v-preview)"},
    {"id": "wan2.5-i2v-preview", "label": "万相 2.5 图生视频 (wan2.5-i2v-preview)"},
    {"id": "wan2.2-t2v-plus", "label": "万相 2.2 文生视频 Plus (wan2.2-t2v-plus)"},
    {"id": "wan2.2-i2v-plus", "label": "万相 2.2 图生视频 Plus (wan2.2-i2v-plus)"},
    {"id": "wan2.1-t2v-turbo", "label": "万相 2.1 文生视频 Turbo (wan2.1-t2v-turbo)"},
    {"id": "wan2.1-t2v-plus", "label": "万相 2.1 文生视频 Plus (wan2.1-t2v-plus)"},
    {"id": "wan2.1-i2v-turbo", "label": "万相 2.1 图生视频 Turbo (wan2.1-i2v-turbo)"},
    {"id": "wan2.1-i2v-plus", "label": "万相 2.1 图生视频 Plus (wan2.1-i2v-plus)"},
]
PROJECT_ROOT = os.path.dirname(os.path.abspath(__file__))
WORKSPACES_ROOT = os.path.join(PROJECT_ROOT, "workspaces")
RUNTIME_DIR = os.path.join(WORKSPACES_ROOT, ".runtime")
JOBS_FILE = os.path.join(RUNTIME_DIR, "jobs.json")
MARKET_CACHE_FILE = os.path.join(RUNTIME_DIR, "market_cache.json")
MEMBER_ID_REGISTRY_FILE = os.path.join(RUNTIME_DIR, "member_id_registry.json")
STATE_DB_FILE = os.path.join(RUNTIME_DIR, "workbench.db")
BACKUP_DIR = os.path.join(RUNTIME_DIR, "backups")
# 管理员账号 izumi 沿用上面这些原有位置；其他账号各自放在 accounts/<账号名>/workspaces/ 下
ACCOUNTS_ROOT = os.path.join(PROJECT_ROOT, "accounts")
RUNTIME_LOCK = threading.Lock()
JOB_START_LOCK = threading.Lock()
PROJECT_LIBRARY = project_library.Session()
PROJECT_API = "/api/project-library/"
PROJECT_PREVIEW = PROJECT_API + "file"
TASK_SPACE_USAGE = "/api/tasks/space-usage"
PROJECT_POST_ACTIONS = ("pick-folder", "create", "open", "inspect", "files", "open-folder", "preview", "sync")
PROJECT_PREVIEW_TYPES = project_library.PREVIEW_TYPES
PROMPT_API = "/api/prompt-library/"
PROMPT_POST_ACTIONS = ("list", "get", "save", "delete", "open-folder", "create-folder", "delete-folder", "move")

_jobs_store = {}
_job_cancel_events = {}
LEGACY_SCHEDULE_INGEST_MS = 3 * 24 * 60 * 60 * 1000
_runtime_initialized = False


def account_paths():
    """当前账号的磁盘位置。没有设定账号时（单元测试、旧调用）按管理员账号的原有位置。"""
    acct = accounts.current()
    if acct is not None:
        return acct
    return SimpleNamespace(workspaces_root=WORKSPACES_ROOT, runtime_dir=RUNTIME_DIR, db_file=STATE_DB_FILE,
                           member_registry_file=MEMBER_ID_REGISTRY_FILE, backup_dir=BACKUP_DIR)


def ws_root():
    return account_paths().workspaces_root


def current_account_name():
    acct = accounts.current()
    return acct.name if acct is not None else accounts.ADMIN


def _job_account_key(job):
    # 账号功能上线前登记的后台任务都属于管理员账号
    return accounts.account_key(job.get("account") or accounts.ADMIN)


def _job_is_mine(job):
    return _job_account_key(job) == accounts.account_key(current_account_name())


def _job_workspaces_root(job):
    """后台任务所属账号的员工目录根；管理员账号就是原有的 workspaces/。"""
    name = job.get("account") or accounts.ADMIN
    if accounts.account_key(name) == accounts.account_key(accounts.ADMIN):
        return WORKSPACES_ROOT
    acct = accounts.get(name)
    if acct is None:
        raise ValueError(f"找不到这次执行所属的账号「{name}」。")
    return acct.workspaces_root


def sanitize_segment(name, fallback="item"):
    raw = str(name or "").strip()
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "_", raw)
    cleaned = re.sub(r"\s+", "_", cleaned).strip("._ ")
    if not cleaned or cleaned in (".", ".."):
        return fallback
    return cleaned[:64]


def resolve_member_workspace(dir_name):
    safe_dir = sanitize_segment(dir_name, fallback="")
    if not safe_dir:
        raise ValueError("无效的员工工作目录名称")
    root = ws_root()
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
    task_slug = sanitize_segment(task_title, fallback="task")[:36]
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


def normalize_employee_id(raw):
    if raw is None or raw == "":
        return ""
    cleaned = str(raw).strip().lstrip("#")
    if not re.fullmatch(r"\d{1,4}", cleaned):
        return ""
    num = int(cleaned)
    if num < 0 or num > 9999:
        return ""
    return f"{num:04d}"


def load_member_id_registry():
    registry_file = account_paths().member_registry_file
    with RUNTIME_LOCK:
        if os.path.isfile(registry_file):
            try:
                with open(registry_file, "r", encoding="utf-8") as fh:
                    data = json.load(fh)
                if isinstance(data, dict):
                    recs = data.get("records") if isinstance(data.get("records"), dict) else {}
                    next_id = int(data.get("nextId") or 0)
                    return {"nextId": max(0, next_id), "records": recs}
            except Exception:
                pass
        return {"nextId": 0, "records": {}}


def upsert_member_id_registry(member, status="active", files_deleted=False):
    if not isinstance(member, dict):
        return
    emp_id = normalize_employee_id(member.get("employeeId"))
    if not emp_id:
        return
    now_iso = datetime.datetime.now().isoformat(timespec="seconds")
    now_ms = int(time.time() * 1000)
    registry_file = account_paths().member_registry_file
    with RUNTIME_LOCK:
        reg = {"nextId": 0, "records": {}}
        if os.path.isfile(registry_file):
            try:
                with open(registry_file, "r", encoding="utf-8") as fh:
                    loaded = json.load(fh)
                if isinstance(loaded, dict):
                    reg["nextId"] = max(0, int(loaded.get("nextId") or 0))
                    if isinstance(loaded.get("records"), dict):
                        reg["records"] = loaded["records"]
            except Exception:
                pass

        prev = reg["records"].get(emp_id) if isinstance(reg["records"].get(emp_id), dict) else {}
        history = list(prev.get("nameHistory") or [])
        cur_name = str(member.get("name") or prev.get("name") or "").strip()
        if cur_name and cur_name not in history:
            history.append(cur_name)

        next_status = "deleted" if status == "deleted" else "active"
        reg["records"][emp_id] = {
            "employeeId": emp_id,
            "memberId": str(member.get("id") or prev.get("memberId") or ""),
            "name": cur_name,
            "nameHistory": history,
            "type": str(member.get("type") or prev.get("type") or "human"),
            "rank": str(member.get("rank") or prev.get("rank") or "specialist"),
            "workspaceDir": str(member.get("workspaceDir") or prev.get("workspaceDir") or ""),
            "status": next_status,
            "filesDeleted": bool(files_deleted) if next_status == "deleted" else False,
            "createdAt": member.get("createdAt") or prev.get("createdAt") or now_ms,
            "updatedAt": now_ms,
            "updatedAtIso": now_iso,
            "deletedAt": (prev.get("deletedAt") or now_ms) if next_status == "deleted" else None,
        }
        reg["nextId"] = max(int(reg.get("nextId") or 0), int(emp_id) + 1)
        try:
            _atomic_write_json(registry_file, reg)
        except OSError:
            pass


def write_member_profile_files(member_dir_path, member, log_event=None):
    profile_dir, outputs_dir, logs_dir = ensure_member_workspace_structure(member_dir_path)

    # 1. 保存结构化 profile.json（头像单独保存为图片文件，JSON 仅记路径）
    avatar_data = member.get("avatarImage") or ""
    avatar_file = os.path.join(profile_dir, "avatar.jpg")
    has_avatar_file = False
    if isinstance(avatar_data, str) and avatar_data.startswith("data:image/") and "," in avatar_data:
        try:
            b64_part = avatar_data.split(",", 1)[1]
            with open(avatar_file, "wb") as img_fh:
                img_fh.write(base64.b64decode(b64_part))
            has_avatar_file = True
        except Exception:
            has_avatar_file = False
    elif os.path.isfile(avatar_file):
        try:
            os.remove(avatar_file)
        except OSError:
            pass

    rank_val = "manager" if member.get("rank") == "manager" else "specialist"
    rank_label = "主管" if rank_val == "manager" else "专员"
    is_ai = member.get("type") == "ai"
    pub_perm = ("auto_execute" if member.get("publishPermission") == "auto_execute" else "auto_create") if is_ai else None
    approval_perm = ("auto_approve" if member.get("managerApprovalPermission") == "auto_approve" else "human_approve") if is_ai else None

    emp_id = normalize_employee_id(member.get("employeeId"))
    profile_payload = {
        "id": member.get("id", ""),
        "employeeId": emp_id,
        "name": member.get("name", ""),
        "rank": rank_val,
        "role": member.get("role") or rank_label,
        "type": member.get("type", "human"),
        "bio": member.get("bio", ""),
        "defaultModel": member.get("defaultModel"),
        "modelMode": member.get("modelMode") or ("image" if member.get("isImageModel") else "text"),
        "isImageModel": bool(member.get("isImageModel") or member.get("modelMode") == "image"),
        "ttsVoice": member.get("ttsVoice") or "Kore",
        "videoSize": member.get("videoSize") or "1280*720",
        "videoDuration": int(member.get("videoDuration") or 5),
        "permissionLevel": member.get("permissionLevel"),
        "publishPermission": pub_perm,
        "managerApprovalPermission": approval_perm,
        "systemPrompt": member.get("systemPrompt", ""),
        "workspaceDir": member.get("workspaceDir", ""),
        "avatarFile": "avatar.jpg" if has_avatar_file else "",
        "updatedAt": datetime.datetime.now().isoformat(timespec="seconds"),
    }
    with open(os.path.join(profile_dir, "profile.json"), "w", encoding="utf-8") as fh:
        json.dump(profile_payload, fh, ensure_ascii=False, indent=2)
    if emp_id:
        upsert_member_id_registry(profile_payload, status="active")

    # 2. 保存人类可读的员工档案 README.md
    type_label = "AI 员工" if profile_payload["type"] == "ai" else "人类成员"
    title_id_bit = f" [ID {emp_id}]" if emp_id else ""
    readme_lines = [
        f"# {profile_payload['name']}{title_id_bit} — 员工档案与工作目录",
        "",
        f"- **员工永久 ID**：`{emp_id or '未分配'}`（改名与删除后均永久保留）",
        f"- **人员类型**：{type_label}",
        f"- **职级**：{rank_label}",
        f"- **简介与专长**：{profile_payload['bio'] or '暂无'}",
        f"- **专属工作目录**：`workspaces/{profile_payload['workspaceDir']}/`",
        f"- **更新时间**：{profile_payload['updatedAt']}",
        "",
        "## 目录结构",
        "",
        "- `profile/`：员工档案资料（`profile.json`、`README.md`、`avatar.jpg`）",
        "- `outputs/`：该员工任务产出资料文件夹（按任务分目录存放）",
        "- `logs/`：员工执行与变更日志（`activity.jsonl`）",
    ]
    if profile_payload["type"] == "ai":
        ai_lines = [
            "",
            "## AI 员工配置",
            "",
            f"- **默认模型**：`{profile_payload['defaultModel'] or '未配置'}`",
            f"- **模型能力类型**：`{profile_payload['modelMode']}`" + (
                f"（音色：{profile_payload['ttsVoice']}）"
                if profile_payload["modelMode"] == "tts"
                else (
                    f"（分辨率：{profile_payload['videoSize']} · 时长：{profile_payload['videoDuration']}s）"
                    if profile_payload["modelMode"] == "video"
                    else ""
                )
            ),
            f"- **执行权限**：`{profile_payload['permissionLevel'] or 'ask_important'}`",
        ]
        if rank_val == "manager":
            publish_label = "自动执行" if pub_perm == "auto_execute" else "自动建卡"
            approval_label = "自动审批" if approval_perm == "auto_approve" else "人类审批"
            ai_lines.extend([
                f"- **主管发布任务权限**：{publish_label}（`{pub_perm}`）",
                f"- **主管审批权限**：{approval_label}（`{approval_perm}`）",
            ])
        ai_lines.append(f"- **系统提示词**：{profile_payload['systemPrompt'] or '（使用工作台默认基准）'}")
        readme_lines.extend(ai_lines)

    with open(os.path.join(profile_dir, "README.md"), "w", encoding="utf-8") as fh:
        fh.write("\n".join(readme_lines) + "\n")

    if log_event:
        append_workspace_log(logs_dir, {"event": log_event, "name": profile_payload["name"]})

    outputs_count = 0
    try:
        outputs_count = len([x for x in os.listdir(outputs_dir) if not x.startswith(".")])
    except OSError:
        pass
    return outputs_count


def load_dotenv(path=".env"):
    env_map = {}
    if not os.path.isfile(path):
        return env_map
    try:
        with open(path, "r", encoding="utf-8") as fh:
            for raw in fh:
                line = raw.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                key, val = line.split("=", 1)
                env_map[key.strip()] = val.strip().strip('"').strip("'")
    except OSError:
        pass
    return env_map


def _now_ms():
    return int(time.time() * 1000)


def _atomic_write_json(file_path, payload):
    os.makedirs(os.path.dirname(file_path), exist_ok=True)
    tmp_path = f"{file_path}.{os.getpid()}.{threading.get_ident()}.tmp"
    with open(tmp_path, "w", encoding="utf-8") as fh:
        json.dump(payload, fh, ensure_ascii=False, indent=2)
    os.replace(tmp_path, file_path)


def _quarantine_unreadable_file(file_path, exc):
    """Keep an unreadable runtime file aside so the next save cannot erase it."""
    stamp = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")
    backup_path = f"{file_path}.corrupt-{stamp}"
    try:
        shutil.copy2(file_path, backup_path)
        saved = f"原文件已另存为 {backup_path}"
    except OSError as copy_exc:
        saved = f"备份失败：{copy_exc}"
    print("=" * 60)
    print(f"[警告] 无法读取 {os.path.basename(file_path)}：{exc}")
    print(f"[警告] {saved}。本次启动按空记录继续运行。")
    print("=" * 60)


def _job_needs_reconcile(job):
    return int(job.get("updatedAt") or 0) > int(job.get("reconciledAt") or 0)


def _save_jobs_locked():
    jobs_list = list(_jobs_store.values())
    active = [j for j in jobs_list
              if j.get("status") in ("running", "cancelling") or _pending_rounds(j) or _job_needs_reconcile(j)]
    active_ids = {j["jobId"] for j in active}
    finished = [j for j in jobs_list if j["jobId"] not in active_ids]
    finished.sort(key=lambda j: j.get("startedAt") or 0, reverse=True)
    kept = active + finished[:200]
    # 每个任务最近一次定时触发的记录长期保留，作为该计划槽位已派发的凭据
    kept_ids = {j["jobId"] for j in kept}
    receipt_tasks = set()
    for job in sorted(jobs_list, key=lambda j: j.get("startedAt") or 0, reverse=True):
        receipt_key = (_job_account_key(job), job.get("taskId"))
        if job.get("scheduledSlot") and receipt_key not in receipt_tasks:
            receipt_tasks.add(receipt_key)
            if job["jobId"] not in kept_ids:
                kept.append(job)
                kept_ids.add(job["jobId"])
    _atomic_write_json(JOBS_FILE, {"jobs": kept, "updatedAt": _now_ms()})
    for jid in list(_jobs_store.keys()):
        if jid not in kept_ids:
            del _jobs_store[jid]


def _existing_job_locked(task_id, *, log_id="", approval_id="", scheduled_slot=""):
    if not task_id or not (log_id or scheduled_slot):
        return None
    for job in reversed(tuple(_jobs_store.values())):
        if job.get("taskId") != task_id or not _job_is_mine(job):
            continue
        if scheduled_slot:
            if job.get("triggerSource") == "schedule" and job.get("scheduledSlot") == scheduled_slot:
                return job
        elif (job.get("triggerSource") == "manual" and job.get("logId") == log_id
              and (job.get("approvalRequestId") or "") == approval_id):
            return job
    return None


def _cleanup_cancelled_output(job):
    """Delete only the server-allocated output folder for this execution."""
    workspace = str(job.get("workspaceDir") or "")
    folder = str(job.get("folderName") or "")
    if not folder:
        return
    _delete_run_output(_job_workspaces_root(job), workspace, folder)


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


def _output_folder_owners(workspaces):
    """Discover old runs even when their execution log has been trimmed."""
    root = Path(workspaces).resolve()
    if not root.is_dir():
        return {}
    owners = {}
    for workspace in root.iterdir():
        outputs = workspace / "outputs"
        if not outputs.is_dir() or outputs.resolve() != outputs:
            continue
        for folder in outputs.iterdir():
            if not folder.is_dir() or folder.resolve() != folder:
                continue
            for meta in (folder / "过程资料" / "meta.json", folder / "meta.json"):
                if not meta.is_file() or meta.resolve() != meta:
                    continue
                try:
                    with meta.open(encoding="utf-8-sig") as handle:
                        data = json.load(handle)
                except (OSError, ValueError):
                    continue
                if isinstance(data, dict) and isinstance(data.get("taskId"), str) and data["taskId"]:
                    owners[(workspace.name, folder.name)] = data["taskId"]
                    break
    return owners


def _task_output_locations(plan, workspaces, jobs):
    known = {}
    for job in jobs:
        pair = (job.get("workspaceDir"), job.get("folderName"))
        if all(isinstance(part, str) and part for part in pair):
            known.setdefault(job.get("taskId"), set()).add(pair)

    def folder_key(pair):
        return tuple(os.path.normcase(part) for part in pair)

    disk_owners = _output_folder_owners(workspaces)
    owners_by_key = {folder_key(pair): task_id for pair, task_id in disk_owners.items()}
    claimed = {}
    for task in plan:
        task_folders = known.setdefault(task["id"], set())
        task_folders.update(tuple(pair) for pair in task["folders"])
        for pair in task_folders:
            claimed.setdefault(folder_key(pair), set()).add(task["id"])
    for pair, task_id in disk_owners.items():
        known.setdefault(task_id, set()).add(pair)

    locations = {}
    for task in plan:
        if not task["selected"]:
            continue
        task_id = task["id"]
        owned = []
        for pair in sorted(known.get(task_id, ())):
            key = folder_key(pair)
            if owners_by_key.get(key, task_id) == task_id:
                owned.append((pair, not (claimed.get(key, set()) - {task_id})))
        locations[task_id] = owned
    return locations


def _purge_confirmed_task_outputs(plan, workspaces, jobs, confirmed_count):
    updates, failures, removed = [], [], 0
    targets = [task for task in plan if task["selected"]]
    skipped = confirmed_count - len(targets)
    if not targets:
        return {"updates": updates, "failures": failures, "foldersRemoved": removed, "skipped": skipped}

    active = {job.get("taskId") for job in jobs if job.get("status") in ("pending", "running", "cancelling")}
    locations = _task_output_locations(plan, workspaces, jobs)

    for task in targets:
        task_id = task["id"]
        if task_id in active:
            failures.append({"title": task["title"], "message": "仍有任务在执行或取消中，请稍后重试。"})
            continue
        failed = []
        for pair, unambiguous in locations[task_id]:
            if not unambiguous:
                failed.append(pair)
                failures.append({"title": task["title"], "message": "有产出目录关联多个任务，未清理该目录。"})
                continue
            try:
                if _delete_run_output(workspaces, *pair):
                    removed += 1
            except (OSError, ValueError) as exc:
                failed.append(pair)
                failures.append({"title": task["title"], "message": str(exc)})
        updates.append({"id": task_id, "failed": failed})
    return {"updates": updates, "failures": failures, "foldersRemoved": removed, "skipped": skipped}


def task_space_usage(section):
    plan = store_ops.task_space_plan(section, _now_ms())
    targets = [task for task in plan if task["selected"]]
    if not targets:
        return []
    _ensure_runtime_initialized()
    with RUNTIME_LOCK:
        jobs = [job.copy() for job in _jobs_store.values() if _job_is_mine(job)]
    workspaces = ws_root()
    locations = _task_output_locations(plan, workspaces, jobs)
    rows = []
    for task in targets:
        paths = {}
        missing_measurements = False
        for pair, unambiguous in locations[task["id"]]:
            if not unambiguous:
                missing_measurements = True
                continue
            try:
                path = _run_output_path(workspaces, *pair)
            except (ValueError, OSError):
                missing_measurements = True
            else:
                paths[os.path.normcase(path)] = path
        size = task_storage.measure_folders(paths.values())
        rows.append({"title": task["title"], "timestamp": task["timestamp"], "priority": task["priority"],
                     **size, "partial": size["partial"] or missing_measurements})
    return sorted(rows, key=lambda row: (-row["bytes"], -row["timestamp"]))


def clear_deleted_task_outputs(selection, section="deleted"):
    _ensure_runtime_initialized()
    with JOB_START_LOCK:
        with RUNTIME_LOCK:
            jobs = [job.copy() for job in _jobs_store.values() if _job_is_mine(job)]
        result = store_ops.clear_deleted_outputs(
            selection, lambda plan: _purge_confirmed_task_outputs(plan, ws_root(), jobs, len(selection)), _now_ms(),
            section=section,
        )
        cleared = set(result.pop("clearedIds", []))
        with RUNTIME_LOCK:
            changed = False
            for job in _jobs_store.values():
                if job.get("taskId") in cleared and job.get("result") is not None and _job_is_mine(job):
                    job["result"] = None
                    job["reconciledAt"] = job.get("updatedAt") or _now_ms()
                    _remove_round_checkpoint(job["jobId"])
                    changed = True
            if changed:
                _save_jobs_locked()
        return {**result, "clearedTasks": len(cleared)}


def _settle_cancelled_job(job):
    try:
        _cleanup_cancelled_output(job)
        job["cleanupError"] = ""
    except (OSError, ValueError) as exc:
        job["cleanupError"] = str(exc)
    is_manual_stop = job.get("cancelReason") == "manual_stop"
    job.update(
        status="cancelled",
        liveStage="已手动切断" if is_manual_stop else "已取消",
        result=None,
        error="",
        endedAt=_now_ms(),
    )
    job["updatedAt"] = job["endedAt"]
    _remove_round_checkpoint(job["jobId"])


def cancel_agent_jobs(task_id, runs, reason=""):
    """Acknowledge cancellation under the same lock that commits completion."""
    _ensure_runtime_initialized()
    if not task_id or not isinstance(runs, list) or len(runs) > 100:
        raise ValueError("需要指定任务和要取消的执行记录。")
    cancel_reason = "manual_stop" if str(reason or "").strip() == "manual_stop" else ""
    is_manual_stop = cancel_reason == "manual_stop"
    outcomes = []
    events_to_trigger = []
    with RUNTIME_LOCK:
        selected = {}
        for ref in runs:
            if not isinstance(ref, dict):
                raise ValueError("无效的执行记录。")
            job_id = str(ref.get("jobId") or "")
            log_id = str(ref.get("logId") or "")
            job = _jobs_store.get(job_id) if job_id else next((
                j for j in _jobs_store.values() if log_id and j.get("logId") == log_id
                and j.get("taskId") == task_id and _job_is_mine(j)
            ), None)
            if job is not None and not _job_is_mine(job):
                job = None
            if not job:
                if job_id:
                    raise ValueError("找不到要取消的后台执行，任务状态尚未变更。" if is_manual_stop else "找不到要取消的后台执行，任务尚未移动。")
                continue
            if job.get("taskId") != task_id:
                raise ValueError("执行记录不属于此任务。")
            selected[job["jobId"]] = job
        for job_id, job in _jobs_store.items():
            if job.get("taskId") == task_id and job.get("status") in ("running", "cancelling") and _job_is_mine(job):
                selected[job_id] = job
        for job_id, job in selected.items():
            result = job.get("result") or {}
            if job["status"] == "completed" and (result.get("showcaseFiles") or not result.get("approvalRequest")):
                outcomes.append({
                    "jobId": job_id, "logId": job.get("logId"), "status": "delivered",
                    "delivery": {
                        "output": result.get("text"), "model": job.get("model"), "assigneeName": job.get("memberName"),
                        "workspaceDir": job.get("workspaceDir"), "folderName": job.get("folderName"),
                        "files": result.get("files"), "fileGroups": result.get("fileGroups"),
                        "toolSteps": result.get("toolSteps"), "endedAt": job.get("endedAt"),
                        "summary": "切断确认前已完成交付" if is_manual_stop else "移出确认前已完成交付",
                    },
                })
                continue
            if job["status"] != "cancelled" or job.get("cleanupError"):
                if is_manual_stop:
                    job["cancelReason"] = "manual_stop"
                    job["cancelSummary"] = "负责人手动切断本轮执行"
                event = _job_cancel_events.get(job_id)
                if event is not None:
                    job.update(
                        status="cancelling",
                        liveStage="正在切断执行并清理本轮产出…" if is_manual_stop else "正在取消并清理本轮产出…",
                        updatedAt=_now_ms(),
                    )
                    event.set()
                    events_to_trigger.append(event)
                else:
                    _settle_cancelled_job(job)
            outcomes.append({"jobId": job_id, "status": job["status"], "cleanupError": job.get("cleanupError", "")})
        _save_jobs_locked()
    for ev in events_to_trigger:
        agent_runtime.trigger_execution_cancel(ev)
    return outcomes


def init_runtime_state(mark_stale_running=True):
    """加载后台任务队列与定时调度持久化状态；服务刚启动时把上次残留的 running 标记为服务重启中断。"""
    global _runtime_initialized
    with RUNTIME_LOCK:
        os.makedirs(RUNTIME_DIR, exist_ok=True)
        _jobs_store.clear()
        changed_jobs = False
        if os.path.isfile(JOBS_FILE):
            try:
                with open(JOBS_FILE, "r", encoding="utf-8") as fh:
                    data = json.load(fh)
                for item in (data.get("jobs") or []):
                    if not isinstance(item, dict) or not item.get("jobId"):
                        continue
                    if mark_stale_running and item.get("status") == "cancelling":
                        _settle_cancelled_job(item)
                        changed_jobs = True
                    elif mark_stale_running and item.get("status") == "running":
                        item["status"] = "failed"
                        item["liveStage"] = "服务关闭中断"
                        item["error"] = "本地后台服务（server.py）曾关闭或重启，导致该任务中断，请重新执行。"
                        item["endedAt"] = _now_ms()
                        item["updatedAt"] = item["endedAt"]
                        if item.get("roundExtensionUsed"):
                            _remove_round_checkpoint(item["jobId"])
                        changed_jobs = True
                    if "reconciledAt" not in item and "reconcileFailures" not in item and not (
                            item.get("triggerSource") == "schedule"
                            and _now_ms() - int(item.get("startedAt") or 0) < LEGACY_SCHEDULE_INGEST_MS):
                        # 升级前的后台任务已由浏览器结算；近几天的定时任务仍交给服务端补登记
                        item["reconciledAt"] = int(item.get("updatedAt") or 0)
                        changed_jobs = True
                    _jobs_store[item["jobId"]] = item
            except Exception as exc:
                _jobs_store.clear()
                _quarantine_unreadable_file(JOBS_FILE, exc)
        if changed_jobs:
            try:
                _save_jobs_locked()
            except OSError:
                pass
        _runtime_initialized = True


def _ensure_runtime_initialized():
    if not _runtime_initialized:
        init_runtime_state(mark_stale_running=False)


def list_recent_jobs(limit=150):
    """当前账号最近的后台任务。"""
    _ensure_runtime_initialized()
    with RUNTIME_LOCK:
        items = [json.loads(json.dumps(j)) for j in _jobs_store.values() if _job_is_mine(j)]
    items.sort(key=lambda j: j.get("startedAt") or 0, reverse=True)
    return items[:limit]


def count_active_jobs():
    """所有账号里还在排队、执行或取消中的后台任务数；「停止工作台服务」据此提醒会不会打断任务。"""
    _ensure_runtime_initialized()
    with RUNTIME_LOCK:
        return sum(1 for j in _jobs_store.values() if j.get("status") in ("pending", "running", "cancelling"))


def get_job_by_id(job_id):
    _ensure_runtime_initialized()
    with RUNTIME_LOCK:
        job = _jobs_store.get(str(job_id or ""))
        return json.loads(json.dumps(job)) if job and _job_is_mine(job) else None


def has_running_job_for_task(task_id):
    _ensure_runtime_initialized()
    tid = str(task_id or "")
    if not tid:
        return False
    with RUNTIME_LOCK:
        for job in _jobs_store.values():
            if job.get("taskId") == tid and job.get("status") == "running" and _job_is_mine(job):
                return True
    return False


def normalize_provider(raw):
    p = str(raw or "").strip().lower()
    if p in ("deepseek", "aliyun", "fal", "agy_cli", "gemini", "openai"):
        return p
    return "gemini"


def resolve_source_output_dir(req_data):
    ws = str(req_data.get("sourceWorkspaceDir") or "").strip()
    folder = str(req_data.get("sourceFolderName") or "").strip()
    if not ws or not folder:
        return ""
    try:
        _, ws_dir = resolve_member_workspace(ws)
        candidate = os.path.abspath(os.path.join(ws_dir, "outputs", os.path.basename(folder)))
        if candidate.startswith(os.path.abspath(ws_root())) and os.path.isdir(candidate):
            return candidate
    except Exception:
        return ""
    return ""


def _natural_sort_key(text):
    return [int(tok) if tok.isdigit() else tok.lower() for tok in re.split(r"(\d+)", str(text or ""))]


def scan_workspace_prompt_assets():
    """扫描所有员工 outputs/*/结果展示/ 下的 .txt/.md 文本素材，按 员工/任务/子目录 分组供前端一键多选。"""
    groups = []
    root_abs = os.path.abspath(ws_root())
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

    root_abs = os.path.abspath(ws_root())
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


def infer_model_provider(model_id, providers=None):
    mid = str(model_id or "").strip()
    if not mid:
        return "gemini"
    low = mid.lower()
    if low.startswith("agy:"):
        return "agy_cli"
    if low.startswith("deepseek"):
        return "deepseek"
    if low.startswith(("gpt", "o1-", "o3-", "o4-", "chatgpt", "tts-1", "text-embedding", "dall-e", "whisper")):
        return "openai"
    if low.startswith(("wan", "qwen", "qvq", "qwq", "cosyvoice", "paraformer", "sambert")):
        return "aliyun"
    provs = providers or {}
    for prov_key in ("agy_cli", "aliyun", "openai", "deepseek", "gemini"):
        p_cfg = provs.get(prov_key) or {}
        if mid in (p_cfg.get("enabledModels") or []) or any(
            isinstance(m, dict) and m.get("id") == mid for m in (p_cfg.get("fetchedModels") or [])
        ):
            return prov_key
    return "gemini"


def resolve_provider_credentials(provider, req_data, dotenv, fallback_providers=None):
    provider = normalize_provider(provider)
    fb = (fallback_providers or {}).get(provider) or {}
    if provider == "agy_cli":
        cli_path = (
            (req_data.get("baseUrl") or "").strip()
            or (fb.get("baseUrl") or "").strip()
            or os.environ.get("AGY_CLI_PATH")
            or dotenv.get("AGY_CLI_PATH")
            or ""
        )
        # 校验本机 agy 可执行文件存在
        resolved = agent_runtime.resolve_agy_cli_binary(cli_path)
        return "", resolved
    if provider == "deepseek":
        api_key = (
            (req_data.get("apiKey") or "").strip()
            or (fb.get("apiKey") or "").strip()
            or os.environ.get("DEEPSEEK_API_KEY")
            or dotenv.get("DEEPSEEK_API_KEY")
            or ""
        )
        base_url = (
            (req_data.get("baseUrl") or "").strip()
            or (fb.get("baseUrl") or "").strip()
            or os.environ.get("DEEPSEEK_BASE_URL")
            or dotenv.get("DEEPSEEK_BASE_URL")
            or DEFAULT_DEEPSEEK_BASE_URL
        ).rstrip("/")
        if not api_key:
            raise ValueError("未提供 DeepSeek API Key（请在前端配置或 .env 中填入）")
        return api_key, base_url

    if provider == "openai":
        oa_key = (
            (req_data.get("apiKey") or "").strip()
            or (fb.get("apiKey") or "").strip()
            or os.environ.get("OPENAI_API_KEY")
            or dotenv.get("OPENAI_API_KEY")
            or ""
        )
        oa_base = (
            (req_data.get("baseUrl") or "").strip()
            or (fb.get("baseUrl") or "").strip()
            or os.environ.get("OPENAI_BASE_URL")
            or dotenv.get("OPENAI_BASE_URL")
            or DEFAULT_OPENAI_BASE_URL
        ).rstrip("/")
        if not oa_key:
            raise ValueError("未提供 OpenAI API Key（请在前端配置或 .env 中填入）")
        return oa_key, oa_base

    if provider == "fal":
        fal_key = (
            (req_data.get("apiKey") or "").strip()
            or (fb.get("apiKey") or "").strip()
            or os.environ.get("FAL_KEY")
            or os.environ.get("FAL_API_KEY")
            or dotenv.get("FAL_KEY")
            or dotenv.get("FAL_API_KEY")
            or ""
        )
        fal_key = re.sub(r"^(?:Key|Bearer)\s+", "", fal_key, flags=re.I).strip()
        fal_base = (
            (req_data.get("baseUrl") or "").strip()
            or (fb.get("baseUrl") or "").strip()
            or os.environ.get("FAL_BASE_URL")
            or dotenv.get("FAL_BASE_URL")
            or "https://fal.run"
        ).rstrip("/")
        if not fal_key:
            raise ValueError("缺少 fal.ai API Key（请在「配置模型 → fal.ai」或 .env 中填入 FAL_KEY）")
        return fal_key, fal_base

    if provider == "aliyun":
        api_key = (
            (req_data.get("apiKey") or "").strip()
            or (fb.get("apiKey") or "").strip()
            or os.environ.get("ALIYUN_API_KEY")
            or os.environ.get("DASHSCOPE_API_KEY")
            or dotenv.get("ALIYUN_API_KEY")
            or dotenv.get("DASHSCOPE_API_KEY")
            or ""
        )
        base_url = (
            (req_data.get("baseUrl") or "").strip()
            or (fb.get("baseUrl") or "").strip()
            or os.environ.get("ALIYUN_BASE_URL")
            or os.environ.get("DASHSCOPE_BASE_URL")
            or dotenv.get("ALIYUN_BASE_URL")
            or dotenv.get("DASHSCOPE_BASE_URL")
            or DEFAULT_ALIYUN_BASE_URL
        ).rstrip("/")
        if not api_key:
            raise ValueError("未提供阿里云百炼 API Key（请在前端「配置模型 → 阿里云百炼」或 .env 中填入 ALIYUN_API_KEY）")
        return api_key, base_url

    api_key = (
        (req_data.get("apiKey") or "").strip()
        or (fb.get("apiKey") or "").strip()
        or os.environ.get("GEMINI_API_KEY")
        or dotenv.get("GEMINI_API_KEY")
        or ""
    )
    base_url = (
        (req_data.get("baseUrl") or "").strip()
        or (fb.get("baseUrl") or "").strip()
        or os.environ.get("GEMINI_BASE_URL")
        or dotenv.get("GEMINI_BASE_URL")
        or DEFAULT_GEMINI_BASE_URL
    ).rstrip("/")
    if not api_key:
        raise ValueError("未提供 Gemini API Key（请在前端配置或 .env 中填入）")
    return api_key, base_url


def _effective_image_enabled_models(provider_fallback, dotenv, image_settings):
    fal_models = list((provider_fallback.get("fal") or {}).get("enabledModels") or [])
    ali_models = list((provider_fallback.get("aliyun") or {}).get("enabledModels") or [])
    out = []
    seen = set()
    for m in fal_models + ali_models:
        clean = str(m or "").strip()
        low = clean.lower()
        if clean and low not in seen:
            seen.add(low)
            out.append(clean)
    return out


def _narration_provider_credentials(provider, req_data, dotenv, fallback_providers=None):
    providers = dict(fallback_providers or {})
    browser_config = req_data.get("narrationProviders")
    browser_config = browser_config.get(provider) if isinstance(browser_config, dict) else None
    if isinstance(browser_config, dict):
        providers[provider] = browser_config
    current = req_data if normalize_provider(req_data.get("provider")) == provider else {}
    api_key, base_url = resolve_provider_credentials(provider, current, dotenv, providers)
    if provider == "aliyun":
        settings = providers.get(provider) or {}
        base_url = current.get("dashscopeUrl") or settings.get("dashscopeUrl") or base_url
    return api_key, base_url


def record_non_run_job(
    task,
    member,
    status,
    trigger_source="schedule",
    scheduled_slot="",
    error_msg="",
    approval_request=None,
    human_notice=False,
    model="",
    provider="",
    log_id="",
):
    """记录后台调度器直接产生的审批挂起 / 配置缺失报错 / 人类定时提醒记录。"""
    _ensure_runtime_initialized()
    now = _now_ms()
    job_id = f"job_{uuid.uuid4().hex[:12]}"
    result_obj = None
    if approval_request is not None:
        result_obj = {
            "ok": True,
            "text": "",
            "model": model,
            "provider": provider,
            "approvalRequest": approval_request,
            "files": [],
            "toolSteps": [],
            "agentUsed": True,
        }
    elif human_notice:
        result_obj = {
            "ok": True,
            "humanNotice": True,
            "text": "",
            "files": [],
            "toolSteps": [],
        }

    job = {
        "jobId": job_id,
        "taskId": str(task.get("id") or ""),
        "taskTitle": str(task.get("title") or ""),
        "logId": str(log_id or ""),
        "status": status,
        "triggerSource": trigger_source,
        "scheduledSlot": str(scheduled_slot or ""),
        "startedAt": now,
        "endedAt": now,
        "updatedAt": now,
        "liveStage": "等待人工审批" if approval_request else ("已触发人类提醒" if human_notice else "执行报错"),
        "reconciledAt": 0,
        "toolSteps": [],
        "result": result_obj,
        "error": str(error_msg or ""),
        "memberId": str((member or {}).get("id") or ""),
        "memberName": str((member or {}).get("name") or ("未指派" if human_notice else "AI 员工")),
        "memberRole": str((member or {}).get("role") or ""),
        "provider": provider,
        "model": model,
        "workspaceDir": str((member or {}).get("workspaceDir") or ""),
        "folderName": "",
        "account": current_account_name(),
    }
    with JOB_START_LOCK, RUNTIME_LOCK:
        existing = _existing_job_locked(job["taskId"], scheduled_slot=job["scheduledSlot"])
        if existing:
            return json.loads(json.dumps(existing))
        _jobs_store[job_id] = job
        try:
            _save_jobs_locked()
        except OSError:
            _jobs_store.pop(job_id, None)
            raise
    request_reconcile()
    return json.loads(json.dumps(job))


def _round_checkpoint_dir():
    return os.path.join(RUNTIME_DIR, "round-checkpoints")


def _round_checkpoint_path(job_id):
    if not re.fullmatch(r"job_[a-f0-9]{12}", job_id):
        raise ValueError("执行轮次审批记录无效。")
    return os.path.join(_round_checkpoint_dir(), f"{job_id}.json")


def _remove_round_checkpoint(job_id):
    try:
        os.remove(_round_checkpoint_path(job_id))
    except (OSError, ValueError):
        pass


def _pending_rounds(job):
    return job.get("status") == "completed" and bool((job.get("result") or {}).get("roundExtensionRounds"))


def _round_task_snapshot(task):
    return {key: task.get(key) for key in ("title", "note", "noteMode", "promptTemplateFile", "categoryId", "priority", "inputs", "sourceTaskId",
                                           "sourceFile", "videoPromptAssets", "taskLevel", "parentTaskId", "remotionMode",
                                           "groupStepId", "groupRunId")}


def _round_output_dir(job):
    root = os.path.realpath(_job_workspaces_root(job))
    folder = os.path.abspath(os.path.join(root, job["workspaceDir"], "outputs", job["folderName"]))
    expected_parent = os.path.join(root, job["workspaceDir"], "outputs")
    if (os.path.commonpath([root, folder]) != root or os.path.dirname(folder) != expected_parent
            or os.path.normcase(os.path.realpath(folder)) != os.path.normcase(folder) or not os.path.isdir(folder)):
        raise ValueError("本次执行的产出目录不可用，无法续跑。")
    return folder


def reject_round_extension(task_id, job_id, note=""):
    _ensure_runtime_initialized()
    with RUNTIME_LOCK:
        job = _jobs_store.get(job_id)
        if not job or job["taskId"] != task_id or not _job_is_mine(job):
            raise ValueError("找不到本任务的追加轮次审批。")
        if job.get("roundExtensionRejected"):
            return
        if not _pending_rounds(job):
            raise ValueError("该追加轮次申请已处理。")
        output = _round_output_dir(job)
        for entry in agent_runtime.list_sandbox_files(os.path.join(output, agent_runtime.SHOWCASE_DIR)):
            agent_runtime.retain_unfinished_file(output, entry["path"])
        end = _now_ms()
        job.update(status="failed", endedAt=end, updatedAt=end, liveStage="追加轮次已驳回",
                   error="负责人已驳回追加轮次申请。", roundExtensionRejected=True, roundDecisionNote=note[:1500])
        job["result"].update(approvalRequest=None, roundExtensionRounds=0,
                             errorReport=agent_runtime.delivery_error(job["error"]))
        _save_jobs_locked()
        _remove_round_checkpoint(job_id)


def launch_background_agent_job(req_data, dotenv, trigger_source="manual", scheduled_slot="", fallback_providers=None):
    """同一手动请求或定时槽位只登记一次；后台线程独立运行。"""
    _ensure_runtime_initialized()
    task_id = str((req_data.get("task") or {}).get("id") or "")
    log_id = str(req_data.get("logId") or "")
    approval_id = ""
    if req_data.get("approvalGranted"):
        approval_id = str(req_data.get("approvalRequestId") or "approved")
    with JOB_START_LOCK:
        if not req_data.get("roundResumeJobId"):
            with RUNTIME_LOCK:
                existing = _existing_job_locked(
                    task_id, log_id=log_id, approval_id=approval_id, scheduled_slot=scheduled_slot,
                )
                if existing:
                    return json.loads(json.dumps(existing))
        return _launch_background_agent_job(req_data, dotenv, trigger_source, scheduled_slot, fallback_providers, approval_id)


def _task_requires_remotion(task, categories):
    if not isinstance(task, dict):
        return False
    cat_id = str(task.get("categoryId") or "").strip()
    if cat_id == "cat_remotion":
        return True
    cat_name = str(task.get("categoryName") or "").strip()
    if cat_name and re.search(r"动效视频|remotion", cat_name, re.IGNORECASE):
        return True
    if cat_id and isinstance(categories, (list, tuple)):
        for cat in categories:
            if isinstance(cat, dict) and str(cat.get("id") or "").strip() == cat_id:
                if re.search(r"动效视频|remotion", str(cat.get("name") or ""), re.IGNORECASE):
                    return True
    return False


def _launch_background_agent_job(req_data, dotenv, trigger_source, scheduled_slot, fallback_providers, approval_id):
    provider = normalize_provider(req_data.get("provider"))
    model = str(req_data.get("model") or "").strip()
    local_tts = str(
        (req_data.get("member") or {}).get("modelMode") or req_data.get("modelMode") or ""
    ).strip().lower() == "local_tts"
    if not model:
        if not local_tts:
            raise ValueError("未指定执行模型 ID，请先在「配置模型」拉取并添加")
        model = "local_piper"

    task_preview = dict(req_data.get("task") or {})
    if isinstance(req_data.get("categories"), list):
        cats_preview = req_data.get("categories")
    else:
        try:
            cats_preview = store_categories()
        except Exception:
            cats_preview = []
    if _task_requires_remotion(task_preview, cats_preview):
        remotion_err = environment_check.remotion_missing_message()
        if remotion_err:
            raise ValueError(remotion_err)

    if local_tts:
        api_key, base_url = "", ""
    else:
        api_key, base_url = resolve_provider_credentials(provider, req_data, dotenv, fallback_providers=fallback_providers)

    member = dict(req_data.get("member") or {})
    task = dict(req_data.get("task") or {})
    safe_dir, target_dir = resolve_member_workspace(member.get("workspaceDir") or member.get("id") or "ai_agent")
    member["workspaceDir"] = safe_dir
    _, outputs_dir, logs_dir = ensure_member_workspace_structure(target_dir)
    if member.get("name"):
        write_member_profile_files(target_dir, member, None)

    round_number, step_number = resolve_round_and_step(req_data, task)
    resume_job_id = str(req_data.get("roundResumeJobId") or "")
    round_checkpoint = None
    round_extension_used = False
    if resume_job_id:
        with RUNTIME_LOCK:
            old_job = _jobs_store.get(resume_job_id)
            if (not old_job or old_job.get("taskId") != task.get("id") or not _job_is_mine(old_job)
                    or (old_job.get("logId") and old_job["logId"] != str(req_data.get("logId") or ""))
                    or old_job.get("memberId") != str(member.get("id") or "")
                    or old_job.get("workspaceDir") != safe_dir or old_job.get("provider") != provider
                    or old_job.get("model") != model):
                raise ValueError("续跑需要原任务、执行员工和模型。")
            if old_job.get("roundExtensionUsed") and old_job.get("status") not in ("cancelling", "cancelled"):
                return json.loads(json.dumps(old_job))
            if not _pending_rounds(old_job) or resume_job_id in _job_cancel_events:
                raise ValueError("追加轮次申请当前不可续跑，请稍后刷新。")
            try:
                with open(_round_checkpoint_path(resume_job_id), encoding="utf-8") as source:
                    round_checkpoint = json.load(source)
            except (OSError, ValueError) as exc:
                raise ValueError("追加轮次的执行断点已丢失，请重新执行任务。") from exc
            if round_checkpoint.get("taskSnapshot") != _round_task_snapshot(task):
                raise ValueError("任务内容或引用已修改，请按新内容重新执行。")
            if round_checkpoint.get("baseUrl") != base_url:
                raise ValueError("模型服务地址已更改，请按新配置重新执行。")
            task_output_dir = _round_output_dir(old_job)
            folder_name = old_job["folderName"]
            round_number, step_number = old_job["roundNumber"], old_job["stepNumber"]
            trigger_source, scheduled_slot = old_job["triggerSource"], old_job["scheduledSlot"]
            round_extension_used = True
    else:
        folder_name, task_output_dir = create_task_output_dir(
            outputs_dir, task.get("title"), round_number=round_number, step_number=step_number,
        )
        if req_data.get("approvalGranted"):
            with RUNTIME_LOCK:
                round_extension_used = any(
                    job.get("roundExtensionUsed") and job.get("taskId") == task.get("id")
                    and job.get("roundNumber") == round_number and _job_is_mine(job) for job in _jobs_store.values()
                )
    resume_report = agent_runtime.load_report_checkpoint(
        outputs_dir, str(req_data.get("resumeFolderName") or ""), task, member.get("id"),
    )

    now = _now_ms()
    job_id = resume_job_id or f"job_{uuid.uuid4().hex[:12]}"
    cancel_event = threading.Event()
    job_record = {
        "jobId": job_id,
        "taskId": str(task.get("id") or ""),
        "taskTitle": str(task.get("title") or ""),
        "logId": str(req_data.get("logId") or ""),
        "groupStepId": str(task.get("groupStepId") or ""),
        "groupRunId": str(task.get("groupRunId") or ""),
        "roundNumber": round_number,
        "stepNumber": step_number,
        "status": "running",
        "triggerSource": trigger_source,
        "scheduledSlot": str(scheduled_slot or ""),
        "startedAt": now,
        "endedAt": None,
        "updatedAt": now,
        "liveStage": "已启动后台执行线程...",
        "reconciledAt": 0,  # 显式记为未结算：重启时不会被当成升级前的旧记录直接跳过
        "toolSteps": [],
        "result": None,
        "error": "",
        "memberId": str(member.get("id") or ""),
        "memberName": str(member.get("name") or "AI 员工"),
        "memberRole": str(member.get("role") or ""),
        "provider": provider,
        "model": model,
        "workspaceDir": safe_dir,
        "folderName": folder_name,
        "account": current_account_name(),
        **({"approvalRequestId": approval_id} if approval_id else {}),
        **({"roundExtensionUsed": True} if round_extension_used else {}),
    }

    with RUNTIME_LOCK:
        if round_checkpoint:
            old_job = _jobs_store.get(job_id)
            if not old_job or not _pending_rounds(old_job):
                if old_job and old_job.get("roundExtensionUsed") and old_job["status"] not in ("cancelling", "cancelled"):
                    return json.loads(json.dumps(old_job))
                raise ValueError("追加轮次申请已处理。")
            job_record.update(startedAt=old_job["startedAt"], toolSteps=round_checkpoint["toolSteps"],
                              liveStage="已批准追加轮次，恢复执行中…", roundExtensionUsed=True,
                              roundDecisionNote=str(req_data.get("roundApprovalNote") or "")[:1500])
        _jobs_store[job_id] = job_record
        _job_cancel_events[job_id] = cancel_event
        try:
            _save_jobs_locked()
        except OSError:
            _job_cancel_events.pop(job_id, None)
            if round_checkpoint:
                _jobs_store[job_id] = old_job
            else:
                _jobs_store.pop(job_id, None)
            raise

    system_instruction = str(req_data.get("systemInstruction") or "")
    user_prompt = str(req_data.get("prompt") or "")
    raw_tts_script = str(req_data.get("ttsScript") or "")
    raw_video_prompt = str(req_data.get("videoPrompt") or "")
    task, user_prompt, raw_tts_script, raw_video_prompt = prompt_library.apply_bound_prompt_to_request(
        ws_root(), task, user_prompt, raw_tts_script, raw_video_prompt
    )
    permission_level = str(member.get("permissionLevel") or "ask_important")
    supervisor_approval = bool(req_data.get("supervisorApproval"))
    if supervisor_approval and permission_level == "ask_all":
        permission_level = "ask_important"
    approval_granted = bool(req_data.get("approvalGranted")) and not supervisor_approval

    def _on_progress(stage_text, steps):
        agent_runtime.check_execution_cancelled()
        with RUNTIME_LOCK:
            cur = _jobs_store.get(job_id)
            if not cur or cur.get("status") != "running":
                return
            cur["liveStage"] = str(stage_text or "")
            if isinstance(steps, list):
                cur["toolSteps"] = list(steps)
            cur["updatedAt"] = _now_ms()
            try:
                _save_jobs_locked()
            except OSError:
                pass

    job_account = accounts.current()
    workspaces_root = ws_root()

    def _worker():
        # 后台线程不继承请求线程的账号：显式切到发起这次执行的账号，结算和员工名单都读写它的数据
        with accounts.use(job_account):
            _run_worker()

    def _run_worker():
        tag = "定时任务" if trigger_source == "schedule" else "后台任务"
        print(f"[{tag}开始] {job_record['taskTitle']} → {job_record['memberName']} ({model}) [job={job_id}]")
        agent_runtime.set_execution_cancel_event(cancel_event)
        try:
            agent_runtime.check_execution_cancelled()
            provider_fallback = fallback_providers or store_providers()
            result = agent_runtime.run_agent_task(
                provider=provider,
                api_key=api_key,
                base_url=base_url,
                native_base_url=str(req_data.get("dashscopeUrl") or (provider_fallback.get("aliyun") or {}).get("dashscopeUrl") or ""),
                model=model,
                reasoning_effort=str(req_data.get("reasoningEffort") or ""),
                system_instruction=system_instruction,
                user_prompt=user_prompt,
                sandbox_root=task_output_dir,
                workspace_dir=safe_dir,
                folder_name=folder_name,
                member=member,
                task=task,
                permission_level=permission_level,
                approval_granted=approval_granted,
                on_progress=_on_progress,
                resume_report=resume_report,
                retry_note=str(req_data.get("retryNote") or ""),
                is_image_model=bool(member.get("isImageModel") or member.get("modelMode") == "image"),
                model_mode=str(member.get("modelMode") or req_data.get("modelMode") or ("image" if member.get("isImageModel") else "text")),
                tts_voice=str(req_data.get("ttsVoice") or member.get("ttsVoice") or "Kore"),
                tts_script=raw_tts_script,
                tts_style=str(req_data.get("ttsStyle") or ""),
                tts_output_mode=str(req_data.get("ttsOutputMode") or (task or {}).get("audioOutputMode") or "separate"),
                video_prompt=raw_video_prompt,
                video_prompt_items=load_video_prompt_items(req_data),
                video_size=str(req_data.get("videoSize") or member.get("videoSize") or "1280*720"),
                video_duration=int(req_data.get("videoDuration") or member.get("videoDuration") or 5),
                source_output_dir=resolve_source_output_dir(req_data),
                source_file=str(req_data.get("sourceFile") or (task or {}).get("sourceFile") or ""),
                member_outputs_dir=outputs_dir,
                previous_folder_name=str(req_data.get("previousFolderName") or ""),
                input_workspaces_root=workspaces_root,
                input_resume_folder=str(req_data.get("resumeFolderName") or ""),
                narration_credentials=lambda engine: _narration_provider_credentials(engine, req_data, dotenv, provider_fallback),
                narration_voices=store_narration_voices(),
                image_enabled_models=_effective_image_enabled_models(provider_fallback, dotenv, store_image_gen_settings()),
                image_gen_settings=store_image_gen_settings(),
                briefing_motion=store_briefing_motion(),
                round_number=round_number,
                step_number=step_number,
                team_members=req_data.get("teamMembers") if isinstance(req_data.get("teamMembers"), list) else store_members(),
                categories=req_data.get("categories") if isinstance(req_data.get("categories"), list) else store_categories(),
                allow_round_approval=not round_extension_used,
                round_checkpoint=round_checkpoint,
                round_approval_note=str(req_data.get("roundApprovalNote") or "")[:1500],
            )
            round_request = result.pop("_roundCheckpoint", None)
            append_workspace_log(logs_dir, {
                "event": "agent_task_executed",
                "jobId": job_id,
                "triggerSource": trigger_source,
                "taskId": task.get("id", ""),
                "taskTitle": task.get("title", ""),
                "provider": provider,
                "model": model,
                "folderName": folder_name,
                "filesCount": len(result.get("files") or []),
                "toolStepsCount": len(result.get("toolSteps") or []),
            })
            end_ts = _now_ms()
            error_report = result.get("errorReport")
            with RUNTIME_LOCK:
                agent_runtime.check_execution_cancelled()
                cur = _jobs_store.get(job_id)
                if cur:
                    if round_request:
                        round_request["taskSnapshot"] = _round_task_snapshot(task)
                        round_request["baseUrl"] = base_url
                        _atomic_write_json(_round_checkpoint_path(job_id), round_request)
                        result["roundExtensionRounds"] = round_request["extraRounds"]
                    cur["status"] = "failed" if error_report else "completed"
                    cur["result"] = result
                    cur["error"] = str(error_report.get("reason") or "任务未完成") if error_report else ""
                    cur["toolSteps"] = list(result.get("toolSteps") or [])
                    cur["liveStage"] = "执行报错" if error_report else "等待人工审批" if result.get("approvalRequest") else "执行完成"
                    cur["endedAt"] = end_ts
                    cur["updatedAt"] = end_ts
                    _save_jobs_locked()
            if error_report:
                print(f"[{tag}报错] {job_record['taskTitle']} [job={job_id}]: {error_report.get('reason', '任务未完成')}")
            else:
                print(f"[{tag}结束] {job_record['taskTitle']} [job={job_id}] 成品 {len(result.get('showcaseFiles') or [])} 份")
        except agent_runtime.AgentCancelled:
            pass
        except Exception as exc:
            end_ts = _now_ms()
            err_text = str(exc)
            with RUNTIME_LOCK:
                cur = _jobs_store.get(job_id)
                if cur and not cancel_event.is_set():
                    cur["status"] = "failed"
                    cur["error"] = err_text
                    cur["liveStage"] = "执行报错"
                    cur["endedAt"] = end_ts
                    cur["updatedAt"] = end_ts
                    _save_jobs_locked()
            print(f"[{tag}报错] {job_record['taskTitle']} [job={job_id}]: {err_text}")
        finally:
            agent_runtime.set_execution_cancel_event(None)
            with RUNTIME_LOCK:
                if cancel_event.is_set() and job_id in _jobs_store:
                    _settle_cancelled_job(_jobs_store[job_id])
                    _save_jobs_locked()
                _job_cancel_events.pop(job_id, None)
                if round_checkpoint:
                    _remove_round_checkpoint(job_id)
            request_reconcile()

    t = threading.Thread(target=_worker, name=f"agent-{job_id}", daemon=True)
    try:
        t.start()
    except (OSError, RuntimeError) as exc:
        with RUNTIME_LOCK:
            end_ts = _now_ms()
            job_record.update(status="failed", error=f"无法启动后台执行：{exc}",
                              liveStage="执行报错", endedAt=end_ts, updatedAt=end_ts)
            _job_cancel_events.pop(job_id, None)
            _save_jobs_locked()
    request_reconcile()
    return json.loads(json.dumps(job_record))


MEMBERS_KEY = "workbench_members_v1"
CATEGORIES_KEY = "workbench_categories_v1"
PROVIDER_CONFIG_KEYS = {
    "gemini": "workbench_gemini_config_v1",
    "deepseek": "workbench_deepseek_config_v1",
    "openai": "workbench_openai_config_v1",
    "aliyun": "workbench_aliyun_config_v1",
    "fal": "workbench_fal_config_v1",
    "agy_cli": "workbench_agy_cli_config_v1",
}
RECONCILE_RETRY_BASE_MS = 5_000
RECONCILE_RETRY_MAX_MS = 10 * 60_000
RECONCILE_PROGRESS_INTERVAL_MS = 3000
ORPHAN_SWEEP_INTERVAL_S = 60
_reconcile_wakeup = threading.Event()


def store_members():
    members = state_store.get_collection(MEMBERS_KEY, [])
    return [m for m in members if isinstance(m, dict)] if isinstance(members, list) else []


def store_categories():
    cats = state_store.get_collection(CATEGORIES_KEY, [])
    return [c for c in cats if isinstance(c, dict)] if isinstance(cats, list) else []


def store_providers():
    return {name: state_store.get_collection(key, {}) or {} for name, key in PROVIDER_CONFIG_KEYS.items()}


# 「工具查看 → 分段配音 → 查看音色」里为各配音引擎选定的音色（由 store.js 的 setNarrationVoice 保存）
NARRATION_VOICES_KEY = "workbench_narration_voices_v1"


# 「工具查看 → 新闻简报 → 动画与音效」的设置（由 store.js 的 setBriefingMotion 保存），渲染新闻简报视频时带给模板
BRIEFING_MOTION_KEY = "workbench_briefing_motion_v1"
# 「工具查看 → 新闻简报 → 字体大小」（store.js 的 setBriefingType 保存），随动画设置一起带给模板
BRIEFING_TYPE_KEY = "workbench_briefing_type_v1"
BRIEFING_PREVIEW_DIR = os.path.join(PROJECT_ROOT, "remotion_studio", "out", "briefing-preview")


def store_briefing_motion():
    return agent_runtime.clean_briefing_settings(state_store.get_collection(BRIEFING_MOTION_KEY, {}),
                                                 state_store.get_collection(BRIEFING_TYPE_KEY, {}))


# 「工具查看 → AI 批量生图 → 生图设置」（store.js 的 setImageGenSettings 保存）
IMAGE_GEN_SETTINGS_KEY = "workbench_image_gen_settings_v1"


def store_image_gen_settings():
    return agent_runtime.clean_image_gen_settings(state_store.get_collection(IMAGE_GEN_SETTINGS_KEY, {}))


def store_narration_voices():
    saved = state_store.get_collection(NARRATION_VOICES_KEY, {})
    return {engine: voice for engine, voice in (saved or {}).items()
            if engine in ("gemini", "qwen", "piper") and isinstance(voice, str) and voice.strip()} if isinstance(saved, dict) else {}


def request_reconcile():
    _reconcile_wakeup.set()


def _scheduled_slot_logged(task, slot):
    return any(isinstance(log, dict) and log.get("scheduledSlot") == slot for log in (task.get("executionLogs") or []))


def check_due_scheduled_tasks_once(now=None, dry_run=False):
    """检查到点的单次/周期任务并派发。任务数据直接读取本地数据库里的正本。"""
    _ensure_runtime_initialized()
    dt = now if isinstance(now, datetime.datetime) else datetime.datetime.now()
    now_ms = int(dt.timestamp() * 1000)
    today_date_str = dt.strftime("%Y-%m-%d")
    current_weekday = dt.isoweekday()  # 1=周一 .. 7=周日
    days_in_month = calendar.monthrange(dt.year, dt.month)[1]

    tasks_list = [t for t in state_store.list_tasks()
                  if isinstance(t, dict) and isinstance(t.get("schedule"), dict) and not t.get("cycleClosed")]
    if not tasks_list:
        return []
    members_by_id = {m.get("id"): m for m in store_members()}

    due_entries = []
    with RUNTIME_LOCK:
        running_task_ids = {
            j.get("taskId") for j in _jobs_store.values() if j.get("taskId") and _job_is_mine(j)
            and (j.get("status") in ("running", "cancelling") or _pending_rounds(j))
        }
        for task in tasks_list:
            tid = task.get("id")
            status = task.get("status")
            sched = task.get("schedule")
            if not tid or status in ("deleted", "archived") or tid in running_task_ids:
                continue
            appr = task.get("approval")
            if isinstance(appr, dict) and appr.get("status") == "pending":
                continue

            stype = sched.get("type")
            triggered_slot = None
            if stype == "once":
                run_at = int(sched.get("runAt") or 0)
                if status == "todo" and not sched.get("lastTriggeredAt") and run_at > 0 and now_ms >= run_at:
                    triggered_slot = str(run_at)
            elif stype == "recurring":
                if status not in ("todo", "done"):
                    continue
                freq = sched.get("frequency") or "daily"
                date_match = True
                if freq == "weekly":
                    date_match = current_weekday == int(sched.get("weekday") or 1)
                elif freq == "monthly":
                    target_day = min(int(sched.get("dayOfMonth") or 1), days_in_month)
                    date_match = dt.day == target_day
                if not date_match:
                    continue

                s_hour = max(0, min(23, int(sched.get("hour") or 0)))
                s_min = max(0, min(59, int(sched.get("minute") or 0)))
                today_target_ms = int(dt.replace(hour=s_hour, minute=s_min, second=0, microsecond=0).timestamp() * 1000)
                if now_ms < today_target_ms:
                    continue

                # 当日计划槽位：到点或当天晚开机均补跑一次，前几天未跑不追补
                today_slot = f"{today_date_str} {s_hour:02d}:{s_min:02d}"
                last_slot = str(sched.get("lastTriggeredSlot") or "")
                last_trig_at = int(sched.get("lastTriggeredAt") or 0)
                if last_slot == today_slot or last_slot.startswith(today_date_str + " ") or last_trig_at >= today_target_ms:
                    continue

                # 当天到点之后已执行或完成过（含手动执行），不再重复触发
                exec_logs = task.get("executionLogs")
                latest_log_started = 0
                if isinstance(exec_logs, list) and exec_logs and isinstance(exec_logs[0], dict):
                    latest_log_started = int(exec_logs[0].get("startedAt") or 0)
                if max(latest_log_started, int(task.get("completedAt") or 0)) >= today_target_ms:
                    continue

                # 规则在今天设定时间之后才新建/修改的，留待下个周期
                anchor_at = int(sched.get("configuredAt") or task.get("createdAt") or 0)
                exact_minute = (dt.hour == s_hour and dt.minute == s_min)
                if anchor_at > today_target_ms and not exact_minute:
                    continue
                triggered_slot = today_slot

            if (triggered_slot is not None and not _scheduled_slot_logged(task, triggered_slot)
                    and not _existing_job_locked(tid, scheduled_slot=triggered_slot)):
                due_entries.append({
                    "task": task,
                    "member": members_by_id.get(task.get("assigneeId")),
                    "slot": triggered_slot,
                })

    if dry_run or not due_entries:
        return due_entries

    dotenv = load_dotenv(os.path.join(PROJECT_ROOT, ".env"))
    providers_snap = store_providers()
    launched = []
    for entry in due_entries:
        launched.append(_dispatch_scheduled_entry(entry, dotenv, providers_snap))
    request_reconcile()
    return [job for job in launched if job]


def _member_run_model(member, providers_snap):
    """后台派发时这个 AI 员工用哪个模型、哪个服务商。"""
    chosen_model = str(member.get("defaultModel") or "").strip()
    model_mode = member.get("modelMode")
    if model_mode == "local_tts":
        chosen_model = "local_piper"
    elif model_mode == "cloud_tts":
        chosen_model = str(member.get("dashscopeModel") or chosen_model).strip()
        if "tts" not in chosen_model.lower():
            chosen_model = "qwen3-tts-flash"
    if not chosen_model:
        return "", ""
    provider = "aliyun" if model_mode == "cloud_tts" else infer_model_provider(chosen_model, providers_snap)
    return chosen_model, provider


def check_auto_workflow_once():
    """自动工作流：任务组上一步完成后，由本地服务接着执行下一步。
    出错、等待审批、下一步需要人处理时不派发，留在「待继续」等人。"""
    _ensure_runtime_initialized()
    candidates = [t for t in state_store.list_tasks()
                  if isinstance(t, dict) and t.get("isGroup") and t.get("autoWorkflow")
                  and t.get("awaitingNextStep") and t.get("status") == "in_progress"]
    if not candidates:
        return []
    due = store_ops.run("listAutoWorkflowDue") or []
    if not due:
        return []
    with RUNTIME_LOCK:
        busy = {j.get("taskId") for j in _jobs_store.values() if j.get("taskId") and _job_is_mine(j)
                and (j.get("status") in ("running", "cancelling") or _pending_rounds(j))}
    members_by_id = {m.get("id"): m for m in store_members()}
    dotenv = load_dotenv()
    providers_snap = store_providers()
    started = []
    for entry in due:
        if entry.get("taskId") in busy:
            continue
        try:
            job = _dispatch_auto_workflow_entry(entry, members_by_id.get(entry.get("assigneeId")), dotenv, providers_snap)
        except Exception as exc:
            print(f"[自动工作流启动失败] 任务 {entry.get('taskId')}: {exc}")
            continue
        if job:
            started.append(job)
    return started


def _dispatch_auto_workflow_entry(entry, member, dotenv, providers_snap):
    if not member or member.get("type") != "ai":
        return None
    chosen_model, provider = _member_run_model(member, providers_snap)
    begun = store_ops.run("beginAutoWorkflowStep", {
        "taskId": entry["taskId"], "stepId": entry["stepId"], "model": chosen_model,
        "memberName": member.get("name") or "AI 员工", "memberRole": member.get("role") or "",
    })
    if not begun:
        return None
    task = begun.get("task") or {"id": entry["taskId"]}
    request = begun.get("request")
    error = ""
    if not chosen_model:
        error = "自动工作流执行下一步时，该员工还没有绑定模型，请先在「人员」中设置。"
    elif not request:
        error = f"自动工作流启动下一步失败：{begun.get('requestError') or '无法生成执行请求'}"
    if not error:
        request = dict(request, logId=begun["logId"])
        if not request.get("dashscopeUrl"):
            request["dashscopeUrl"] = (providers_snap.get(request.get("provider")) or {}).get("dashscopeUrl") or ""
        try:
            print(f"[自动工作流] 「{task.get('title')}」开始执行下一步")
            return launch_background_agent_job(request, dotenv, trigger_source="auto_workflow",
                                               fallback_providers=providers_snap)
        except Exception as exc:
            error = f"自动工作流启动下一步失败：{exc}"
    print(f"[自动工作流] 「{task.get('title')}」{error}")
    return record_non_run_job(task, member, status="failed", trigger_source="auto_workflow", model=chosen_model,
                              provider=provider, error_msg=error, log_id=begun["logId"])


def _dispatch_scheduled_entry(entry, dotenv, providers_snap):
    task, member, slot = entry["task"], entry["member"], entry["slot"]

    if not member or member.get("type") != "ai":
        print(f"[定时提醒] 「{task.get('title')}」已到设定时间（人类/未指派任务）")
        return record_non_run_job(task, member, status="completed", scheduled_slot=slot, human_notice=True)

    chosen_model, provider = _member_run_model(member, providers_snap)
    if not chosen_model:
        return record_non_run_job(task, member, status="failed", scheduled_slot=slot,
                                  error_msg="后台定时任务到点，请先在「人员」中为该员工绑定模型。")

    # 权限为「向我申请」时，不越权自动执行，直接登记待审批
    if str(member.get("permissionLevel") or "ask_important") == "ask_all":
        print(f"[定时待审批] 「{task.get('title')}」已到点，因员工权限为「向我申请」已挂起等待审批")
        return record_non_run_job(
            task, member, status="completed", scheduled_slot=slot, model=chosen_model, provider=provider,
            approval_request={
                "title": "定时任务申请执行许可",
                "reason": "该 AI 员工权限设为「向我申请」，定时任务到点后需经负责人审批确认再启动执行。",
                "scope": "项目沙盒内（按目录规范整理产出）",
                "outsideSandbox": False,
                "proposedAction": f"批准后将调用 {chosen_model} 启动后台执行。",
            },
        )

    # 先在卡片上登记执行记录（含轮次、步骤与计划槽位），再启动后台任务
    begun = store_ops.run("beginScheduledRun", {
        "taskId": task.get("id"), "slot": slot, "model": chosen_model,
        "memberName": member.get("name") or "AI 员工", "memberRole": member.get("role") or "",
    })
    if not begun:
        return None
    request = begun.get("request")
    if not request:
        reason = begun.get("requestError") or "无法生成执行请求"
        print(f"[定时启动失败] 「{task.get('title')}」: {reason}")
        return record_non_run_job(task, member, status="failed", scheduled_slot=slot, model=chosen_model,
                                  provider=provider, error_msg=f"后台定时任务启动失败：{reason}", log_id=begun["logId"])
    # 请求由 settlement.beginScheduledRun 调用浏览器同一个入口（gemini.js buildAgentRequest）拼装，这里只补后台字段
    request = dict(request, logId=begun["logId"])
    if not request.get("dashscopeUrl"):
        request["dashscopeUrl"] = (providers_snap.get(request.get("provider")) or {}).get("dashscopeUrl") or ""
    try:
        return launch_background_agent_job(
            request,
            dotenv,
            trigger_source="schedule",
            scheduled_slot=slot,
            fallback_providers=providers_snap,
        )
    except Exception as exc:
        print(f"[定时启动失败] 「{task.get('title')}」: {exc}")
        return record_non_run_job(task, member, status="failed", scheduled_slot=slot, model=chosen_model,
                                  provider=provider, error_msg=f"后台定时任务启动失败：{exc}", log_id=begun["logId"])


def reconcile_jobs_once(include_ids=None):
    """把后台任务的进度和结果写回任务卡片（审批、报错、交付、周期下一期等）。"""
    _ensure_runtime_initialized()
    now = _now_ms()
    include_ids = set(include_ids or ())
    with RUNTIME_LOCK:
        candidates = []
        for job in _jobs_store.values():
            if not _job_is_mine(job):
                continue
            updated = int(job.get("updatedAt") or 0)
            reconciled = int(job.get("reconciledAt") or 0)
            if job["jobId"] not in include_ids and updated <= reconciled:
                continue
            if (job.get("status") in ("running", "cancelling") and job["jobId"] not in include_ids
                    and now - int(job.get("reconciledRunAt") or 0) < RECONCILE_PROGRESS_INTERVAL_MS):
                continue
            if job["jobId"] not in include_ids and now < int(job.get("reconcileRetryAt") or 0):
                continue  # 上次结算失败，等退避时间到了再试
            candidates.append(json.loads(json.dumps(job)))
    if not candidates:
        return []
    results = store_ops.run("reconcileJobs", {"jobs": candidates}) or []
    by_id = {r.get("jobId"): r for r in results if isinstance(r, dict)}
    with RUNTIME_LOCK:
        for snap in candidates:
            cur = _jobs_store.get(snap["jobId"])
            outcome = by_id.get(snap["jobId"])
            failed = outcome is None or outcome.get("outcome") == "error"
            if failed:
                reason = outcome.get("error", "") if outcome else "没有拿到结算结果"
                print(f"[结算失败] {snap.get('taskTitle')} [job={snap['jobId']}]: {reason[:400]}")
            if cur is None:
                continue
            cur["reconciledRunAt"] = now
            if failed:
                # 不记为已结算：保留待结算状态，按 5 秒、10 秒、20 秒……最长 10 分钟的间隔重试
                failures = int(cur.get("reconcileFailures") or 0) + 1
                cur["reconcileFailures"] = failures
                cur["reconcileRetryAt"] = now + min(RECONCILE_RETRY_MAX_MS, RECONCILE_RETRY_BASE_MS * 2 ** min(failures - 1, 16))
                continue
            cur.pop("reconcileFailures", None)
            cur.pop("reconcileRetryAt", None)
            if int(cur.get("updatedAt") or 0) == int(snap.get("updatedAt") or 0):
                cur["reconciledAt"] = int(snap.get("updatedAt") or 0)
        try:
            _save_jobs_locked()
        except OSError as exc:
            print(f"[结算记录保存失败] {exc}")
    return results


def sweep_running_logs():
    """卡片上仍在「进行中」的执行记录：后台任务已结束的重新结算，找不到后台任务的转为报错。"""
    _ensure_runtime_initialized()
    referenced = set()
    running_log_ids = set()
    for task in state_store.list_tasks():
        for log in task.get("executionLogs") or []:
            if isinstance(log, dict) and log.get("status") == "running":
                if log.get("jobId"):
                    referenced.add(log["jobId"])
                elif log.get("id"):
                    running_log_ids.add(log["id"])
    with RUNTIME_LOCK:
        mine = [j for j in _jobs_store.values() if _job_is_mine(j)]
        # 首次结算失败时卡片还没记上后台任务 ID，按执行记录 ID 找回对应的后台任务
        referenced.update(j["jobId"] for j in mine if j.get("logId") in running_log_ids)
        stale = [jid for jid in referenced
                 if jid in _jobs_store and _jobs_store[jid].get("status") not in ("running", "cancelling")]
        job_ids = [j["jobId"] for j in mine]
        job_log_ids = [j.get("logId") for j in mine if j.get("logId")]
    if stale:
        reconcile_jobs_once(include_ids=stale)
    store_ops.run("reportOrphanLogs", {"jobIds": job_ids, "jobLogIds": job_log_ids, "now": _now_ms()})


def scheduler_tick(sweep=False):
    """为每个账号巡检一次定时任务并结算后台任务；各账号只读写自己的数据库。"""
    for acct in accounts.all_accounts():
        try:
            with accounts.use(acct):
                if not state_store.is_initialized():
                    continue
                check_due_scheduled_tasks_once()
                reconcile_jobs_once()
                check_auto_workflow_once()
                if sweep:
                    sweep_running_logs()
        except Exception as exc:
            print(f"[定时调度器异常] 账号 {acct.name}：{exc}")


def scheduler_daemon_loop():
    """后台守护线程：只要 server.py 窗口开着，每 2 秒巡检定时任务并结算后台任务。"""
    last_sweep = 0.0
    while True:
        sweep = time.time() - last_sweep >= ORPHAN_SWEEP_INTERVAL_S
        if sweep:
            last_sweep = time.time()
        scheduler_tick(sweep=sweep)
        _reconcile_wakeup.wait(2)
        _reconcile_wakeup.clear()


class WorkbenchServer(ThreadingHTTPServer):
    allow_reuse_address = False


def _inside(path, root):
    path = os.path.normcase(os.path.realpath(path))
    root = os.path.normcase(os.path.realpath(root))
    return path == root or path.startswith(root + os.sep)


ACCOUNT_HEADER = "X-Workbench-Account"
ACCOUNT_COOKIE = "wb_account"
# 不需要登录就能调用的接口：服务状态、账号登录本身，以及与账号无关的公共信息
OPEN_API_PATHS = {
    "/api/health", "/api/accounts", "/api/accounts/login",
    "/api/market/dashboard", "/api/agent/tools", "/api/agent/piper-voices", "/api/agent/fonts",
    "/api/client/ping", "/api/client/bye",
}
# 哪些工作台页面还开着；用桌面快捷方式启动时，页面都关了服务就自动退出（见 app_lifecycle.py）
APP_PRESENCE = app_lifecycle.Presence()


class WorkbenchHandler(SimpleHTTPRequestHandler):
    def translate_path(self, path):
        """员工产出文件统一以 /workspaces/... 访问，按当前账号映射到它自己的员工目录。"""
        local = super().translate_path(path)
        acct = accounts.current()
        if acct is not None and _inside(local, WORKSPACES_ROOT):
            rel = os.path.relpath(os.path.realpath(local), os.path.realpath(WORKSPACES_ROOT))
            return os.path.join(acct.workspaces_root, "" if rel == "." else rel)
        return local

    def send_head(self):
        raw_path = SimpleHTTPRequestHandler.translate_path(self, self.path)
        # 其他账号的目录不能直接按路径访问；员工目录必须先登录，只能看到自己账号的
        if _inside(raw_path, ACCOUNTS_ROOT) or (accounts.current() is None and _inside(raw_path, WORKSPACES_ROOT)):
            self.send_error(404)
            return None
        local_path = self.translate_path(self.path)
        if _inside(local_path, RUNTIME_DIR) or _inside(local_path, account_paths().runtime_dir):
            self.send_error(404)
            return None
        return super().send_head()

    def _request_account(self):
        """请求属于哪个账号：接口调用看请求头（每个标签页各自的账号），图片等文件链接看 Cookie。"""
        raw = (self.headers.get(ACCOUNT_HEADER) or "").strip()
        if not raw:
            return None
        return accounts.get(urllib.parse.unquote(raw))

    def _cookie_account(self):
        for part in (self.headers.get("Cookie") or "").split(";"):
            key, _, value = part.strip().partition("=")
            if key == ACCOUNT_COOKIE and value:
                return accounts.get(urllib.parse.unquote(value))
        return None

    def _send_need_login(self):
        self._send_json(401, {"ok": False, "needLogin": True,
                              "error": {"message": "请先登录账号（账号不存在或页面需要刷新）。"}})

    def _dispatch(self, handler):
        clean_path = urllib.parse.urlparse(self.path).path
        if not clean_path.startswith("/api/"):
            with accounts.use(self._cookie_account()):
                return handler()
        if clean_path in OPEN_API_PATHS or (clean_path == "/api/accounts/avatar" and self.command in ("GET", "HEAD")):
            return handler()
        acct = self._request_account()
        if acct is None and clean_path == PROJECT_PREVIEW and self.command in ("GET", "HEAD"):
            acct = self._cookie_account()
        if acct is None:
            return self._send_need_login()
        with accounts.use(acct):
            return handler()

    def do_GET(self):
        self._dispatch(self._do_get)

    def do_HEAD(self):
        if urllib.parse.urlparse(self.path).path == PROJECT_PREVIEW:
            self._dispatch(self._send_project_file)
        else:
            self._dispatch(super().do_HEAD)

    def do_POST(self):
        self._dispatch(self._do_post)

    def end_headers(self):
        clean_path = (self.path or "").split("?", 1)[0].lower()
        if (clean_path in ("", "/", TASK_SPACE_USAGE, ENVIRONMENT_API) or clean_path.startswith(PROJECT_API)
                or clean_path.startswith(PROMPT_API)
                or clean_path.endswith((".html", ".css", ".js"))):
            self.send_header("Cache-Control", "no-cache, no-store, must-revalidate")
            self.send_header("Pragma", "no-cache")
            self.send_header("Expires", "0")
        super().end_headers()

    def _send_cors_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", f"Content-Type, Authorization, {ACCOUNT_HEADER}")

    def _send_json(self, status_code, data):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status_code)
        self._send_cors_headers()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _forward_request(self, upstream_req, provider_name):
        try:
            with urllib.request.urlopen(upstream_req, timeout=90) as resp:
                resp_body = resp.read().decode("utf-8")
                self._send_json(resp.status, json.loads(resp_body))
        except urllib.error.HTTPError as err:
            err_text = err.read().decode("utf-8", errors="replace")
            try:
                err_json = json.loads(err_text)
            except Exception:
                err_json = {"error": {"message": err_text or str(err)}}
            self._send_json(err.code, err_json)
        except Exception as exc:
            self._send_json(502, {"error": {"message": f"上游 {provider_name} 接口连接失败: {exc}"}})

    def log_message(self, format, *args):
        # 过滤高频轮询接口日志，让黑窗口保持干净，聚焦任务执行输出
        try:
            first_arg = str(args[0]) if args else ""
            if any(p in first_arg for p in ("/api/agent/jobs", "/api/agent/status", "/api/scheduler/sync", "/api/state")):
                return
        except Exception:
            pass
        super().log_message(format, *args)

    def do_OPTIONS(self):
        self.send_response(204)
        self._send_cors_headers()
        self.end_headers()

    def _do_get(self):
        if urllib.parse.urlparse(self.path).path == PROJECT_PREVIEW:
            return self._send_project_file()
        parsed = urllib.parse.urlparse(self.path)
        clean_path = parsed.path
        if clean_path == ENVIRONMENT_API:
            if STARTUP_ENVIRONMENT is not None and urllib.parse.parse_qs(parsed.query).get("startup") == ["1"]:
                report = STARTUP_ENVIRONMENT
            else:
                provider = store_providers().get("agy_cli") or {}
                cli_path = provider.get("baseUrl") if isinstance(provider, dict) else ""
                report = environment_check.inspect_environment(cli_path or load_dotenv().get("AGY_CLI_PATH", ""))
            self._send_json(200, {"ok": True, **report})
            return
        if clean_path == TASK_SPACE_USAGE:
            section = urllib.parse.parse_qs(parsed.query).get("section", [""])[0]
            if section not in ("done", "archived", "deleted"):
                self._send_json(400, {"ok": False, "error": {"message": "请选择已完成、历史任务或已删除板块。"}})
                return
            try:
                items = task_space_usage(section)
            except (OSError, ValueError, store_ops.StoreOpError, subprocess.SubprocessError) as exc:
                self._send_json(500, {"ok": False, "error": {"message": f"无法统计产出占用：{exc}"}})
            else:
                self._send_json(200, {"ok": True, "items": items})
            return
        if clean_path == "/api/accounts":
            self._send_json(200, {"ok": True, "accounts": accounts.list_public(), "admin": accounts.ADMIN})
            return
        if clean_path == "/api/accounts/avatar":
            self._handle_account_avatar_get(parsed)
            return
        if clean_path == "/api/health":
            self._send_json(200, {
                "ok": True,
                "service": "workbench-server",
                "providers": ["gemini", "deepseek", "aliyun", "agy_cli"],
                "backgroundJobs": True,
                "backendScheduler": True,
                "managerDelegation": True,
                "activeJobs": count_active_jobs(),
                "exitWithApp": app_lifecycle.enabled(),
                "openWindows": APP_PRESENCE.open_count(),
            })
            return
        if clean_path == "/api/agent/jobs":
            self._send_json(200, {
                "ok": True,
                "jobs": list_recent_jobs(limit=150),
                "serverTime": _now_ms(),
            })
            return
        if clean_path == "/api/agent/tools":
            tools = agent_runtime.get_callable_tools_catalog()
            self._send_json(200, {
                "ok": True,
                "count": len(tools),
                "tools": tools,
            })
            return
        if clean_path == "/api/agent/piper-voices":
            self._send_json(200, {
                "ok": True,
                "voices": agent_runtime.piper_tts.available_voices(),
                "defaultVoice": agent_runtime.piper_tts.DEFAULT_VOICE,
            })
            return
        if clean_path == "/api/agent/fonts":
            fonts = agent_runtime.list_project_fonts()
            self._send_json(200, {
                "ok": True,
                "fontsDir": agent_runtime.FONTS_DIR,
                "count": len(fonts),
                "fonts": fonts,
            })
            return
        if clean_path == "/api/agent/status":
            qs = urllib.parse.parse_qs(parsed.query)
            job_id = (qs.get("jobId") or [""])[0].strip()
            job = get_job_by_id(job_id)
            if not job:
                self._send_json(404, {"error": {"message": f"未找到后台任务: {job_id}"}})
                return
            self._send_json(200, {"ok": True, "job": job})
            return
        if clean_path == "/api/workspace/prompt-assets":
            self._send_json(200, {
                "ok": True,
                "groups": scan_workspace_prompt_assets(),
            })
            return
        if clean_path == "/api/workspace/member-ids":
            self._send_json(200, {
                "ok": True,
                "registry": load_member_id_registry(),
            })
            return
        if clean_path == "/api/state":
            self._send_json(200, {"ok": True, **state_store.snapshot()})
            return
        if clean_path == "/api/data/info":
            running = sum(1 for job in list_recent_jobs() if job.get("status") == "running")
            paths = account_paths()
            self._send_json(200, {"ok": True, "runningJobs": running, "account": current_account_name(),
                                  **data_backup.info(paths.workspaces_root, paths.runtime_dir)})
            return
        if clean_path == "/api/state/changes":
            query = urllib.parse.parse_qs(parsed.query)
            try:
                since = int((query.get("since") or ["0"])[0])
            except ValueError:
                since = 0
            self._send_json(200, {"ok": True, **state_store.changes_since(since)})
            return
        if clean_path == "/api/scheduler/state":
            count = sum(1 for t in state_store.list_tasks()
                        if isinstance(t.get("schedule"), dict) and not t.get("cycleClosed")
                        and t.get("status") not in ("deleted", "archived"))
            self._send_json(200, {"ok": True, "scheduledCount": count, "updatedAt": state_store.revision()})
            return
        if clean_path == "/api/market/dashboard":
            qs = urllib.parse.parse_qs(parsed.query)
            force_flag = (qs.get("force") or [""])[0].strip().lower() in ("1", "true", "yes")
            try:
                data = market_data.get_market_dashboard(force=force_flag)
                self._send_json(200, data)
            except Exception as exc:
                self._send_json(502, {"ok": False, "error": {"message": f"拉取数据表盘行情失败: {exc}"}})
            return
        super().do_GET()

    def _handle_workspace_api(self, clean_path, req_data):
        try:
            if clean_path == "/api/workspace/sync":
                member = req_data.get("member") or {}
                safe_dir, target_dir = resolve_member_workspace(member.get("workspaceDir") or member.get("id"))
                member["workspaceDir"] = safe_dir

                renamed_from = ""
                prev_raw = (req_data.get("previousWorkspaceDir") or "").strip()
                if prev_raw:
                    prev_safe, prev_dir = resolve_member_workspace(prev_raw)
                    if prev_safe != safe_dir and merge_or_rename_workspace(prev_dir, target_dir):
                        renamed_from = prev_safe

                outputs_count = write_member_profile_files(target_dir, member, req_data.get("logEvent"))
                if renamed_from:
                    _, _, logs_dir = ensure_member_workspace_structure(target_dir)
                    append_workspace_log(logs_dir, {
                        "event": "workspace_renamed",
                        "from": renamed_from,
                        "to": safe_dir,
                        "name": member.get("name", ""),
                    })

                self._send_json(200, {
                    "ok": True,
                    "workspaceDir": safe_dir,
                    "workspacePath": f"workspaces/{safe_dir}",
                    "renamedFrom": renamed_from,
                    "outputsCount": outputs_count,
                })
                return

            if clean_path == "/api/workspace/save-output":
                member = req_data.get("member") or {}
                task = req_data.get("task") or {}
                output_text = str(req_data.get("output") or "")
                clean_text, signals = agent_runtime.parse_delivery_reply(output_text)
                problem = agent_runtime.text_delivery_problem(clean_text)
                if agent_runtime.requires_word_file(task) or signals or problem or not clean_text:
                    reason = problem or "这次回复没有可归档的正文或任务要求的成品。"
                    self._send_json(422, {"ok": False, "error": {"message": reason}})
                    return
                model_id = str(req_data.get("model") or "")
                safe_dir, target_dir = resolve_member_workspace(member.get("workspaceDir") or member.get("id"))
                member["workspaceDir"] = safe_dir
                _, outputs_dir, logs_dir = ensure_member_workspace_structure(target_dir)
                if member.get("name"):
                    write_member_profile_files(target_dir, member, None)

                round_number, step_number = resolve_round_and_step(req_data, task)
                folder_name, task_output_dir = create_task_output_dir(
                    outputs_dir, task.get("title"), round_number=round_number, step_number=step_number,
                )
                showcase_dir = os.path.join(task_output_dir, "结果展示")
                process_dir = os.path.join(task_output_dir, "过程资料")
                os.makedirs(showcase_dir, exist_ok=True)
                os.makedirs(process_dir, exist_ok=True)

                with open(os.path.join(showcase_dir, "结果说明.md"), "w", encoding="utf-8") as fh:
                    fh.write(f"# {task.get('title') or '未命名任务'}\n\n{clean_text}\n")

                task_code = str(task.get("taskCode") or "").strip()
                task_level_label = "子任务（S）" if task.get("taskLevel") == "sub" else "主任务（M）"
                md_lines = [
                    f"# {task.get('title') or '未命名任务'}（完整执行留档）",
                    "",
                    f"- **任务编号**：`{task_code or '未编号'}`（{task_level_label}）",
                    f"- **执行员工**：{member.get('name') or 'AI 员工'}（{member.get('role') or ''}）",
                    f"- **使用模型**：`{model_id or '未知'}`",
                    f"- **产出时间**：{datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S')}",
                    f"- **结果展示目录**：`workspaces/{safe_dir}/outputs/{folder_name}/结果展示/`",
                    "",
                    "---",
                    "",
                    output_text,
                    "",
                ]
                with open(os.path.join(process_dir, "output.md"), "w", encoding="utf-8") as fh:
                    fh.write("\n".join(md_lines))

                meta = {
                    "taskId": task.get("id", ""),
                    "taskCode": task_code,
                    "taskLevel": "sub" if task.get("taskLevel") == "sub" else "main",
                    "taskTitle": task.get("title", ""),
                    "memberId": member.get("id", ""),
                    "memberEmployeeId": str(member.get("employeeId") or ""),
                    "memberName": member.get("name", ""),
                    "model": model_id,
                    "folderName": folder_name,
                    "showcaseFiles": ["结果展示/结果说明.md"],
                    "files": ["结果展示/结果说明.md", "过程资料/output.md"],
                    "savedAt": datetime.datetime.now().isoformat(timespec="seconds"),
                }
                with open(os.path.join(process_dir, "meta.json"), "w", encoding="utf-8") as fh:
                    json.dump(meta, fh, ensure_ascii=False, indent=2)

                append_workspace_log(logs_dir, {
                    "event": "task_output_saved",
                    "taskId": task.get("id", ""),
                    "taskTitle": task.get("title", ""),
                    "model": model_id,
                    "relativePath": f"workspaces/{safe_dir}/outputs/{folder_name}/结果展示/结果说明.md",
                })

                self._send_json(200, {
                    "ok": True,
                    "folderName": folder_name,
                    "fileName": "结果说明.md",
                    "relativePath": f"workspaces/{safe_dir}/outputs/{folder_name}/结果展示/结果说明.md",
                })
                return

            if clean_path == "/api/agent/fonts/open-folder":
                os.makedirs(agent_runtime.FONTS_DIR, exist_ok=True)
                open_folder_in_os(agent_runtime.FONTS_DIR)
                self._send_json(200, {"ok": True, "path": agent_runtime.FONTS_DIR})
                return

            if clean_path == "/api/workspace/open":
                safe_dir, target_dir = resolve_member_workspace(req_data.get("workspaceDir"))
                subfolder = str(req_data.get("subfolder") or "").strip()
                folder_name = sanitize_segment(req_data.get("folderName") or "", fallback="")
                ensure_member_workspace_structure(target_dir)
                open_path = target_dir
                if req_data.get("requireShowcase"):
                    outputs_real = os.path.realpath(os.path.join(target_dir, "outputs"))
                    showcase = os.path.realpath(os.path.join(outputs_real, folder_name, agent_runtime.SHOWCASE_DIR))
                    if (
                        subfolder != "outputs"
                        or not folder_name
                        or not showcase.startswith(outputs_real + os.sep)
                        or not any(entry["size"] for entry in agent_runtime.list_sandbox_files(showcase))
                    ):
                        self._send_json(404, {"error": {"message": "该次交付的文件不存在或已移走。"}})
                        return
                    open_path = showcase
                elif subfolder in ("profile", "outputs", "logs"):
                    open_path = os.path.join(target_dir, subfolder)
                    if subfolder == "outputs" and folder_name:
                        outputs_real = os.path.realpath(open_path)
                        candidate = os.path.realpath(os.path.join(outputs_real, folder_name))
                        if candidate.startswith(outputs_real + os.sep) and os.path.isdir(candidate):
                            showcase_candidate = os.path.join(candidate, "结果展示")
                            if os.path.isdir(showcase_candidate) and not req_data.get("preferRoot"):
                                open_path = showcase_candidate
                            else:
                                open_path = candidate

                open_folder_in_os(open_path)

                self._send_json(200, {"ok": True, "path": open_path})
                return

            if clean_path == "/api/workspace/delete":
                safe_dir, target_dir = resolve_member_workspace(req_data.get("workspaceDir"))
                delete_files = bool(req_data.get("deleteFiles"))
                emp_id = normalize_employee_id(req_data.get("employeeId"))
                member_name = str(req_data.get("memberName") or "").strip()
                member_id = str(req_data.get("memberId") or "").strip()

                # 若请求未传 employeeId，尝试在删除前从 profile.json 补读一次
                if not emp_id and os.path.isdir(target_dir):
                    prof_path = os.path.join(target_dir, "profile", "profile.json")
                    if os.path.isfile(prof_path):
                        try:
                            with open(prof_path, "r", encoding="utf-8") as fh:
                                prof_data = json.load(fh)
                            emp_id = normalize_employee_id(prof_data.get("employeeId"))
                            if not member_name:
                                member_name = str(prof_data.get("name") or "").strip()
                            if not member_id:
                                member_id = str(prof_data.get("id") or "").strip()
                        except Exception:
                            pass

                if emp_id:
                    upsert_member_id_registry({
                        "employeeId": emp_id,
                        "id": member_id,
                        "name": member_name,
                        "workspaceDir": safe_dir,
                    }, status="deleted", files_deleted=delete_files)

                if delete_files:
                    if os.path.isdir(target_dir):
                        shutil.rmtree(target_dir)
                    self._send_json(200, {"ok": True, "deleted": True, "workspaceDir": safe_dir, "employeeId": emp_id})
                else:
                    if os.path.isdir(target_dir):
                        profile_dir, _, logs_dir = ensure_member_workspace_structure(target_dir)
                        id_line = f"员工永久 ID：{emp_id}（编号已永久保留，不会被新员工复用）\n" if emp_id else ""
                        archived_note = (
                            f"该员工（{member_name or safe_dir}）已于 {datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S')} 从工作台人员列表移除。\n"
                            + id_line
                            + "根据负责人选择，其历史档案与产出资料已完整保留在此工作目录中。\n"
                        )
                        with open(os.path.join(profile_dir, "ARCHIVED.txt"), "w", encoding="utf-8") as fh:
                            fh.write(archived_note)
                        append_workspace_log(logs_dir, {"event": "member_deleted_files_retained", "employeeId": emp_id})
                    self._send_json(200, {"ok": True, "deleted": False, "workspaceDir": safe_dir, "employeeId": emp_id})
                return
        except ValueError as exc:
            self._send_json(400, {"error": {"message": str(exc)}})
        except Exception as exc:
            self._send_json(500, {"error": {"message": f"员工工作目录操作失败: {exc}"}})

    def _http_get_json_safe(self, url, headers=None, timeout=15):
        req = urllib.request.Request(url, headers=headers or {}, method="GET")
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return resp.status, json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as err:
            err_text = err.read().decode("utf-8", errors="replace")
            try:
                return err.code, json.loads(err_text)
            except Exception:
                return err.code, {"error": {"message": err_text or str(err)}}
        except Exception as exc:
            return 0, {"error": {"message": str(exc)}}

    def _query_openai_relay_balance(self, base_url, api_key):
        """
        依次尝试查询余额：
        1. DeepSeek 官方 & 兼容接口：GET {root}/user/balance
        2. OneAPI / NewAPI 等常见中转站：GET {root}/v1/dashboard/billing/subscription + usage
        """
        headers = {"Authorization": f"Bearer {api_key}"}
        clean_base = base_url.rstrip("/")
        root_base = re.sub(r"/v1$", "", clean_base)

        # 1. 尝试 /user/balance（DeepSeek 官方接口）
        tried = []
        for candidate in (f"{root_base}/user/balance", f"{clean_base}/user/balance"):
            if candidate in tried:
                continue
            tried.append(candidate)
            code, data = self._http_get_json_safe(candidate, headers=headers)
            if code == 200 and isinstance(data, dict) and isinstance(data.get("balance_infos"), list):
                infos = data["balance_infos"]
                if infos:
                    primary = infos[0]
                    currency = str(primary.get("currency") or "CNY").upper()
                    symbol = "¥" if currency == "CNY" else ("$" if currency == "USD" else currency + " ")
                    total_str = str(primary.get("total_balance") or "0.00")
                    granted_str = str(primary.get("granted_balance") or "0.00")
                    topped_str = str(primary.get("topped_up_balance") or "0.00")
                    try:
                        total_num = float(total_str)
                    except ValueError:
                        total_num = 0.0
                    return {
                        "ok": True,
                        "supported": True,
                        "currency": currency,
                        "totalBalance": total_num,
                        "display": f"{symbol}{total_str}",
                        "detail": f"充值 {symbol}{topped_str} · 赠送 {symbol}{granted_str}",
                        "isAvailable": bool(data.get("is_available", True)),
                    }
            if code in (401, 403):
                return {"ok": True, "supported": False, "reason": "API Key 无效或无查询权限"}

        # 2. 尝试 OneAPI / OpenAI Billing 接口（常见中转站）
        sub_url = f"{root_base}/v1/dashboard/billing/subscription"
        code, sub_data = self._http_get_json_safe(sub_url, headers=headers)
        if code == 200 and isinstance(sub_data, dict) and "hard_limit_usd" in sub_data:
            hard_limit = float(sub_data.get("hard_limit_usd") or 0)
            now = datetime.date.today()
            start_str = f"{now.year}-{now.month:02d}-01"
            end_str = (now + datetime.timedelta(days=1)).isoformat()
            usage_url = f"{root_base}/v1/dashboard/billing/usage?start_date={start_str}&end_date={end_str}"
            u_code, u_data = self._http_get_json_safe(usage_url, headers=headers)
            used_usd = 0.0
            if u_code == 200 and isinstance(u_data, dict) and "total_usage" in u_data:
                used_usd = float(u_data.get("total_usage") or 0) / 100.0
            remain = max(0.0, hard_limit - used_usd)
            return {
                "ok": True,
                "supported": True,
                "currency": "USD",
                "totalBalance": remain,
                "display": f"${remain:.2f}",
                "detail": f"总额度 ${hard_limit:.2f} · 已用 ${used_usd:.2f}",
                "isAvailable": remain > 0,
            }

        return {"ok": True, "supported": False, "reason": "当前接口暂不支持 API 查询余额"}

    def _handle_provider_balance(self, req_data, dotenv):
        provider = normalize_provider(req_data.get("provider"))
        if provider == "deepseek":
            api_key = (
                (req_data.get("apiKey") or "").strip()
                or os.environ.get("DEEPSEEK_API_KEY")
                or dotenv.get("DEEPSEEK_API_KEY")
                or ""
            )
            base_url = (
                (req_data.get("baseUrl") or "").strip()
                or os.environ.get("DEEPSEEK_BASE_URL")
                or dotenv.get("DEEPSEEK_BASE_URL")
                or DEFAULT_DEEPSEEK_BASE_URL
            ).rstrip("/")
            if not api_key:
                self._send_json(200, {"ok": True, "supported": False, "reason": "未配置 API Key"})
                return
            self._send_json(200, self._query_openai_relay_balance(base_url, api_key))
            return

        if provider == "agy_cli":
            cli_path = (
                (req_data.get("baseUrl") or "").strip()
                or os.environ.get("AGY_CLI_PATH")
                or dotenv.get("AGY_CLI_PATH")
                or ""
            )
            self._send_json(200, agent_runtime.fetch_agy_cli_usage(cli_path))
            return

        if provider == "fal":
            self._send_json(200, {"ok": True, "supported": False, "reason": "请在 fal.ai 控制台查看账户余额"})
            return

        if provider == "aliyun":
            api_key = (
                (req_data.get("apiKey") or "").strip()
                or os.environ.get("ALIYUN_API_KEY")
                or os.environ.get("DASHSCOPE_API_KEY")
                or dotenv.get("ALIYUN_API_KEY")
                or dotenv.get("DASHSCOPE_API_KEY")
                or ""
            )
            base_url = (
                (req_data.get("baseUrl") or "").strip()
                or os.environ.get("ALIYUN_BASE_URL")
                or os.environ.get("DASHSCOPE_BASE_URL")
                or dotenv.get("ALIYUN_BASE_URL")
                or dotenv.get("DASHSCOPE_BASE_URL")
                or DEFAULT_ALIYUN_BASE_URL
            ).rstrip("/")
            if not api_key:
                self._send_json(200, {"ok": True, "supported": False, "reason": "未配置 API Key"})
                return
            if "aliyuncs.com" in base_url.lower():
                self._send_json(200, {
                    "ok": True,
                    "supported": False,
                    "reason": "阿里云百炼官方暂不支持通过 API Key 查余额（请到百炼控制台账单查看）",
                })
                return
            self._send_json(200, self._query_openai_relay_balance(base_url, api_key))
            return

        # Gemini 分支
        api_key = (
            (req_data.get("apiKey") or "").strip()
            or os.environ.get("GEMINI_API_KEY")
            or dotenv.get("GEMINI_API_KEY")
            or ""
        )
        base_url = (
            (req_data.get("baseUrl") or "").strip()
            or os.environ.get("GEMINI_BASE_URL")
            or dotenv.get("GEMINI_BASE_URL")
            or DEFAULT_GEMINI_BASE_URL
        ).rstrip("/")
        if not api_key:
            self._send_json(200, {"ok": True, "supported": False, "reason": "未配置 API Key"})
            return
        if "generativelanguage.googleapis.com" in base_url.lower():
            self._send_json(200, {
                "ok": True,
                "supported": False,
                "reason": "Google 官方不支持通过 API Key 查余额（请到 AI Studio / Cloud 账单查看）",
            })
            return
        self._send_json(200, self._query_openai_relay_balance(base_url, api_key))

    def _handle_agent_execute(self, req_data, dotenv):
        try:
            provider = normalize_provider(req_data.get("provider"))
            model = str(req_data.get("model") or "").strip()
            local_tts = str(
                (req_data.get("member") or {}).get("modelMode") or req_data.get("modelMode") or ""
            ).strip().lower() == "local_tts"
            if not model:
                if not local_tts:
                    self._send_json(400, {"error": {"message": "未指定执行模型 ID，请先在「配置模型」拉取并添加"}})
                    return
                model = "local_piper"

            if local_tts:
                api_key, base_url = "", ""
            else:
                try:
                    api_key, base_url = resolve_provider_credentials(provider, req_data, dotenv)
                except ValueError as exc:
                    self._send_json(400, {"error": {"message": str(exc)}})
                    return

            member = req_data.get("member") or {}
            task = req_data.get("task") or {}
            safe_dir, target_dir = resolve_member_workspace(member.get("workspaceDir") or member.get("id") or "ai_agent")
            member["workspaceDir"] = safe_dir
            _, outputs_dir, logs_dir = ensure_member_workspace_structure(target_dir)
            if member.get("name"):
                write_member_profile_files(target_dir, member, None)

            round_number, step_number = resolve_round_and_step(req_data, task)
            folder_name, task_output_dir = create_task_output_dir(
                outputs_dir, task.get("title"), round_number=round_number, step_number=step_number,
            )
            resume_report = agent_runtime.load_report_checkpoint(
                outputs_dir, str(req_data.get("resumeFolderName") or ""), task, member.get("id"),
            )

            provider_fallback = store_providers()
            sync_user_prompt = str(req_data.get("prompt") or "")
            raw_tts_script = str(req_data.get("ttsScript") or "")
            raw_video_prompt = str(req_data.get("videoPrompt") or "")
            task, sync_user_prompt, raw_tts_script, raw_video_prompt = prompt_library.apply_bound_prompt_to_request(
                ws_root(), task, sync_user_prompt, raw_tts_script, raw_video_prompt
            )
            result = agent_runtime.run_agent_task(
                provider=provider,
                api_key=api_key,
                base_url=base_url,
                native_base_url=str(req_data.get("dashscopeUrl") or (provider_fallback.get("aliyun") or {}).get("dashscopeUrl") or ""),
                model=model,
                reasoning_effort=str(req_data.get("reasoningEffort") or ""),
                system_instruction=str(req_data.get("systemInstruction") or ""),
                user_prompt=sync_user_prompt,
                sandbox_root=task_output_dir,
                workspace_dir=safe_dir,
                folder_name=folder_name,
                member=member,
                task=task,
                permission_level=str(member.get("permissionLevel") or "ask_important"),
                approval_granted=bool(req_data.get("approvalGranted")),
                resume_report=resume_report,
                retry_note=str(req_data.get("retryNote") or ""),
                is_image_model=bool(member.get("isImageModel") or member.get("modelMode") == "image"),
                model_mode=str(member.get("modelMode") or req_data.get("modelMode") or ("image" if member.get("isImageModel") else "text")),
                tts_voice=str(req_data.get("ttsVoice") or member.get("ttsVoice") or "Kore"),
                tts_script=raw_tts_script,
                tts_style=str(req_data.get("ttsStyle") or ""),
                tts_output_mode=str(req_data.get("ttsOutputMode") or (task or {}).get("audioOutputMode") or "separate"),
                video_prompt=raw_video_prompt,
                video_prompt_items=load_video_prompt_items(req_data),
                video_size=str(req_data.get("videoSize") or member.get("videoSize") or "1280*720"),
                video_duration=int(req_data.get("videoDuration") or member.get("videoDuration") or 5),
                source_output_dir=resolve_source_output_dir(req_data),
                source_file=str(req_data.get("sourceFile") or (task or {}).get("sourceFile") or ""),
                member_outputs_dir=outputs_dir,
                previous_folder_name=str(req_data.get("previousFolderName") or ""),
                input_workspaces_root=ws_root(),
                input_resume_folder=str(req_data.get("resumeFolderName") or ""),
                narration_credentials=lambda engine: _narration_provider_credentials(engine, req_data, dotenv, provider_fallback),
                narration_voices=store_narration_voices(),
                image_enabled_models=_effective_image_enabled_models(provider_fallback, dotenv, store_image_gen_settings()),
                image_gen_settings=store_image_gen_settings(),
                briefing_motion=store_briefing_motion(),
                round_number=round_number,
                step_number=step_number,
                team_members=req_data.get("teamMembers") if isinstance(req_data.get("teamMembers"), list) else store_members(),
                categories=req_data.get("categories") if isinstance(req_data.get("categories"), list) else store_categories(),
            )

            append_workspace_log(logs_dir, {
                "event": "agent_task_executed",
                "taskId": task.get("id", ""),
                "taskTitle": task.get("title", ""),
                "provider": provider,
                "model": model,
                "folderName": folder_name,
                "filesCount": len(result.get("files") or []),
                "toolStepsCount": len(result.get("toolSteps") or []),
            })

            result["roundNumber"] = round_number
            result["stepNumber"] = step_number
            self._send_json(200, result)
        except ValueError as exc:
            self._send_json(400, {"error": {"message": str(exc)}})
        except Exception as exc:
            self._send_json(502, {"error": {"message": str(exc)}})

    def _handle_account_login(self, req_data):
        name = str(req_data.get("name") or "").strip()
        try:
            acct = accounts.get(name)
            created = False
            if acct is None:
                accounts.validate_name(name)
                if not req_data.get("create"):
                    self._send_json(404, {"ok": False, "notFound": True,
                                          "error": {"message": f"账号「{name}」还不存在。"}})
                    return
                acct = accounts.create(name)
                created = True
        except ValueError as exc:
            self._send_json(400, {"ok": False, "error": {"message": str(exc)}})
            return
        except OSError as exc:
            self._send_json(500, {"ok": False, "error": {"message": f"账号目录创建失败：{exc}"}})
            return
        accounts.touch_login(acct)
        print(f"[账号] {'新建并' if created else ''}登录：{acct.name}")
        self._send_json(200, {"ok": True, "created": created, "account": acct.public()})

    def _handle_account_avatar_get(self, parsed):
        qs = urllib.parse.parse_qs(parsed.query)
        name = (qs.get("name") or [""])[0].strip()
        acct = accounts.get(name) if name else None
        avatar_path, mime = acct.avatar_file() if acct else (None, None)
        if not avatar_path:
            self.send_error(404)
            return
        try:
            with open(avatar_path, "rb") as fh:
                data = fh.read()
        except OSError:
            self.send_error(404)
            return
        has_ver = bool((qs.get("v") or [""])[0].strip())
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "public, max-age=31536000" if has_ver else "no-cache")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def _handle_account_avatar_save(self, req_data):
        acct = accounts.current()
        try:
            updated = accounts.set_avatar(acct, req_data.get("avatar"))
        except ValueError as exc:
            self._send_json(400, {"ok": False, "error": {"message": str(exc)}})
            return
        except OSError as exc:
            self._send_json(500, {"ok": False, "error": {"message": f"头像保存失败：{exc}"}})
            return
        self._send_json(200, {"ok": True, "account": updated.public()})

    def _handle_agent_start(self, req_data, dotenv):
        try:
            slot = str(req_data.get("scheduledSlot") or "")
            job = launch_background_agent_job(
                req_data, dotenv, trigger_source="schedule" if slot else "manual", scheduled_slot=slot,
            )
            self._send_json(200, {"ok": True, "job": job})
        except ValueError as exc:
            self._send_json(400, {"error": {"message": str(exc)}})
        except Exception as exc:
            self._send_json(502, {"error": {"message": str(exc)}})

    def _handle_scheduler_sync(self, req_data):
        # 旧版页面仍会调用；定时任务现在直接读取本地数据库，无需同步
        self._send_json(200, {"ok": True, "scheduledCount": 0, "serverTime": _now_ms(), "obsolete": True})

    def _handle_project_api(self, action, data):
        account = accounts.account_key(current_account_name())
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
                result = {"project": PROJECT_LIBRARY.open(account, data.get("path"), PROJECT_ROOT, name)}
            elif action == "inspect":
                result = {"items": PROJECT_LIBRARY.inspect_paths(account, data.get("projects"), PROJECT_ROOT)}
            else:
                handle, library = PROJECT_LIBRARY.resolve(account, data.get("handle"), data.get("path"), PROJECT_ROOT)
                if action == "files":
                    result = {"handle": handle, **library.scan()}
                elif action == "open-folder":
                    open_folder_in_os(str(library.folder(data.get("subpath"))))
                    result = {}
                else:
                    task_id, scope = data.get("taskId"), data.get("scope")
                    if not isinstance(task_id, str) or scope not in (project_library.FINAL, project_library.ALL):
                        raise project_library.LibraryError("请选择任务和同步范围。")
                    delivery = store_ops.project_delivery(task_id, scope)
                    args = (delivery, Path(ws_root()), scope, data.get("date"))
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
            root = ws_root()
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
                open_folder_in_os(str(folder))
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
            library = PROJECT_LIBRARY.get(accounts.account_key(current_account_name()), query["project"][0])
            path = library.file(query["path"][0])
            content_type = PROJECT_PREVIEW_TYPES.get(path.suffix.lower())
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

    def _do_post(self):
        clean_path = self.path.split("?", 1)[0]
        if clean_path in ("/api/client/ping", "/api/client/bye"):
            # 页面在线上报：不带请求体（关窗口时用 sendBeacon 发），不需要登录
            length = int(self.headers.get("Content-Length") or 0)
            if length:
                self.rfile.read(min(length, 4096))
            client_id = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query).get("id", [""])[0]
            if clean_path.endswith("/bye"):
                APP_PRESENCE.bye(client_id)
            else:
                APP_PRESENCE.ping(client_id)
            # 页面据此在关闭前提示「有任务正在跑，退出会中断」
            self._send_json(200, {"ok": True, "exitWithApp": app_lifecycle.enabled(), "activeJobs": count_active_jobs()})
            return
        allowed_paths = (
            "/api/accounts/login",
            "/api/accounts/avatar",
            "/api/gemini",
            "/api/gemini/models",
            "/api/deepseek",
            "/api/deepseek/models",
            "/api/openai",
            "/api/openai/models",
            "/api/aliyun",
            "/api/aliyun/models",
            "/api/fal/models",
            "/api/provider/balance",
            "/api/agent/execute",
            "/api/agent/start",
            "/api/agent/cancel",
            "/api/agent/resume-rounds",
            "/api/agent/reject-rounds",
            "/api/agy-cli/models",
            "/api/agy-cli/test",
            "/api/agy-cli/review",
            "/api/scheduler/sync",
            "/api/state/commit",
            "/api/state/import",
            "/api/data/backup",
            "/api/data/restore",
            "/api/data/open-backups",
            "/api/workspace/sync",
            "/api/workspace/save-output",
            "/api/workspace/open",
            "/api/workspace/delete",
            "/api/tasks/clear-deleted-outputs",
            "/api/remotion/briefing-preview",
        )
        project_action = clean_path.removeprefix(PROJECT_API) if clean_path.startswith(PROJECT_API) else None
        prompt_action = clean_path.removeprefix(PROMPT_API) if clean_path.startswith(PROMPT_API) else None
        if (clean_path not in allowed_paths
                and project_action not in PROJECT_POST_ACTIONS
                and prompt_action not in PROMPT_POST_ACTIONS):
            self._send_json(404, {"error": {"message": f"未知接口路径: {clean_path}"}})
            return

        try:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length) if length > 0 else b"{}"
            req_data = json.loads(raw.decode("utf-8"))
        except Exception as exc:
            self._send_json(400, {"error": {"message": f"请求体解析失败: {exc}"}})
            return

        if project_action in PROJECT_POST_ACTIONS:
            self._handle_project_api(project_action, req_data)
            return

        if prompt_action in PROMPT_POST_ACTIONS:
            self._handle_prompt_api(prompt_action, req_data)
            return

        if clean_path == "/api/accounts/login":
            self._handle_account_login(req_data)
            return

        if clean_path == "/api/accounts/avatar":
            self._handle_account_avatar_save(req_data)
            return

        if clean_path == "/api/remotion/briefing-preview":
            result = agent_runtime.render_briefing_preview(
                req_data.get("motion"),
                BRIEFING_PREVIEW_DIR,
                req_data.get("typography"),
                req_data.get("template") or "NewsBriefing",
            )
            if not result.get("ok"):
                self._send_json(409 if result.get("busy") else 500, {"ok": False, "error": {"message": result.get("error")}})
                return
            name = os.path.basename(result["path"])
            self._send_json(200, {"ok": True, "cached": result.get("cached", False),
                                  "url": "/remotion_studio/out/briefing-preview/" + urllib.parse.quote(name)})
            return

        if clean_path.startswith("/api/workspace/"):
            self._handle_workspace_api(clean_path, req_data)
            return

        if clean_path == "/api/tasks/clear-deleted-outputs":
            section = req_data.get("section", "deleted") if isinstance(req_data, dict) else "deleted"
            if section not in ("deleted", "archived"):
                self._send_json(400, {"ok": False, "error": {"message": "仅支持清理历史任务或已删除板块的产出。"}})
                return
            selection = req_data.get("tasks") if isinstance(req_data, dict) and req_data.get("confirmed") is True else None
            if not isinstance(selection, list) or not selection or any(
                not isinstance(item, dict) or not isinstance(item.get("id"), str) or not item["id"]
                or type(item.get("deletedAt")) is not int for item in selection
            ):
                self._send_json(400, {"ok": False, "error": {"message": "请重新确认要清理的任务。"}})
                return
            try:
                result = clear_deleted_task_outputs(list({item["id"]: item for item in selection}.values()), section=section)
            except (OSError, ValueError, store_ops.StoreOpError, subprocess.SubprocessError) as exc:
                self._send_json(500, {"ok": False, "error": {"message": f"产出清理未完成：{exc}"}})
            else:
                self._send_json(200, {"ok": True, **result})
            return

        if clean_path == "/api/scheduler/sync":
            self._handle_scheduler_sync(req_data)
            return

        if clean_path == "/api/state/commit":
            try:
                result = state_store.commit(
                    collections=req_data.get("collections") or [],
                    tasks=req_data.get("tasks") or [],
                    task_order=req_data.get("taskOrder"),
                )
                self._send_json(200, {"ok": True, **result})
            except state_store.Conflict as exc:
                self._send_json(409, {"ok": False, "conflicts": exc.conflicts,
                                      "error": {"message": "数据已被其他页面或后台更新"}})
            return

        if clean_path == "/api/data/backup":
            try:
                name = data_backup.create_backup("manual")
                self._send_json(200, {"ok": True, "name": name})
            except Exception as exc:
                self._send_json(500, {"ok": False, "error": {"message": f"备份失败：{exc}"}})
            return

        if clean_path == "/api/data/restore":
            try:
                result = data_backup.restore(str(req_data.get("name") or ""))
                self._send_json(200, {"ok": True, **result})
            except (ValueError, FileNotFoundError) as exc:
                self._send_json(400, {"ok": False, "error": {"message": str(exc)}})
            except Exception as exc:
                self._send_json(500, {"ok": False, "error": {"message": f"恢复失败：{exc}"}})
            return

        if clean_path == "/api/data/open-backups":
            backup_dir = account_paths().backup_dir
            os.makedirs(backup_dir, exist_ok=True)
            open_folder_in_os(backup_dir)
            self._send_json(200, {"ok": True, "path": backup_dir})
            return

        if clean_path == "/api/state/import":
            # 浏览器里的旧数据只属于管理员账号（账号功能上线前的使用者），新账号从空工作台开始
            acct = accounts.current()
            result = None
            if acct is None or acct.is_admin:
                result = state_store.import_legacy(req_data.get("collections") or {}, req_data.get("tasks") or [])
            self._send_json(200, {"ok": True, "imported": result is not None, **state_store.snapshot()})
            return

        if clean_path == "/api/agent/cancel":
            try:
                outcomes = cancel_agent_jobs(
                    str(req_data.get("taskId") or ""),
                    req_data.get("runs"),
                    reason=str(req_data.get("reason") or ""),
                )
                self._send_json(200, {"ok": True, "outcomes": outcomes})
            except ValueError as exc:
                self._send_json(409, {"error": {"message": str(exc)}})
            return

        if clean_path == "/api/agent/reject-rounds":
            try:
                reject_round_extension(str(req_data.get("taskId") or ""), str(req_data.get("jobId") or ""),
                                       str(req_data.get("note") or ""))
                self._send_json(200, {"ok": True})
            except (OSError, ValueError) as exc:
                self._send_json(409, {"error": {"message": str(exc)}})
            return

        dotenv = load_dotenv(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env"))

        if clean_path == "/api/provider/balance":
            self._handle_provider_balance(req_data, dotenv)
            return

        if clean_path in ("/api/agent/start", "/api/agent/resume-rounds"):
            if bool(req_data.get("roundResumeJobId")) != (clean_path == "/api/agent/resume-rounds"):
                self._send_json(400, {"error": {"message": "追加执行需要有效的审批记录。"}})
                return
            self._handle_agent_start(req_data, dotenv)
            return

        if clean_path == "/api/agent/execute":
            self._handle_agent_execute(req_data, dotenv)
            return

        if clean_path == "/api/agy-cli/models":
            cli_path = (
                (req_data.get("baseUrl") or "").strip()
                or os.environ.get("AGY_CLI_PATH")
                or dotenv.get("AGY_CLI_PATH")
                or ""
            )
            try:
                models, resolved_bin = agent_runtime.list_agy_cli_models(cli_path)
                self._send_json(200, {"data": models, "cliPath": resolved_bin})
            except Exception as exc:
                self._send_json(400, {"error": {"message": str(exc)}})
            return

        if clean_path == "/api/agy-cli/review":
            custom_path = str(
                req_data.get("baseUrl") or os.environ.get("AGY_CLI_PATH") or dotenv.get("AGY_CLI_PATH") or ""
            ).strip()
            model = str(req_data.get("model") or "").strip()
            prompt = str(req_data.get("prompt") or "").strip()
            if not model or not prompt or len(prompt) > 9000:
                self._send_json(400, {"error": {"message": "缺少主管模型或评议内容无效。"}})
                return
            try:
                text = agent_runtime.review_with_agy_cli(model, custom_path, prompt)
                self._send_json(200, {"ok": True, "text": text})
            except (OSError, RuntimeError, ValueError, subprocess.TimeoutExpired):
                self._send_json(502, {"error": {"message": "Antigravity CLI 未能完成主管评议。"}})
            return

        if clean_path == "/api/agy-cli/test":
            cli_path = (
                (req_data.get("baseUrl") or "").strip()
                or os.environ.get("AGY_CLI_PATH")
                or dotenv.get("AGY_CLI_PATH")
                or ""
            )
            model = (req_data.get("model") or "").strip()
            try:
                res = agent_runtime.test_agy_cli_connection(model=model, custom_path=cli_path)
                self._send_json(200, res)
            except Exception as exc:
                self._send_json(400, {"error": {"message": str(exc)}})
            return

        if clean_path.startswith("/api/deepseek"):
            api_key = (
                os.environ.get("DEEPSEEK_API_KEY")
                or dotenv.get("DEEPSEEK_API_KEY")
                or (req_data.get("apiKey") or "").strip()
            )
            if not api_key:
                self._send_json(
                    400,
                    {"error": {"message": "服务端未配置 DEEPSEEK_API_KEY（请在 .env 或前端配置中填入）"}},
                )
                return

            base_url = (
                os.environ.get("DEEPSEEK_BASE_URL")
                or dotenv.get("DEEPSEEK_BASE_URL")
                or (req_data.get("baseUrl") or DEFAULT_DEEPSEEK_BASE_URL).strip()
            ).rstrip("/")

            if clean_path == "/api/deepseek/models":
                upstream_req = urllib.request.Request(
                    f"{base_url}/models",
                    headers={"Authorization": f"Bearer {api_key}"},
                    method="GET",
                )
            else:
                endpoint = base_url if base_url.endswith("/chat/completions") else f"{base_url}/chat/completions"
                payload = req_data.get("payload") or {}
                upstream_req = urllib.request.Request(
                    endpoint,
                    data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                    headers={
                        "Content-Type": "application/json",
                        "Authorization": f"Bearer {api_key}",
                    },
                    method="POST",
                )

            self._forward_request(upstream_req, "DeepSeek")
            return

        if clean_path.startswith("/api/openai"):
            api_key = (
                os.environ.get("OPENAI_API_KEY")
                or dotenv.get("OPENAI_API_KEY")
                or (req_data.get("apiKey") or "").strip()
            )
            if not api_key:
                self._send_json(
                    400,
                    {"error": {"message": "服务端未配置 OPENAI_API_KEY（请在 .env 或前端配置中填入）"}},
                )
                return

            base_url = (
                os.environ.get("OPENAI_BASE_URL")
                or dotenv.get("OPENAI_BASE_URL")
                or (req_data.get("baseUrl") or DEFAULT_OPENAI_BASE_URL).strip()
            ).rstrip("/")

            if clean_path == "/api/openai/models":
                upstream_req = urllib.request.Request(
                    f"{base_url}/models",
                    headers={"Authorization": f"Bearer {api_key}"},
                    method="GET",
                )
            elif clean_path == "/api/openai/speech":
                endpoint = base_url if base_url.endswith("/audio/speech") else f"{base_url}/audio/speech"
                payload = req_data.get("payload") or {}
                upstream_req = urllib.request.Request(
                    endpoint,
                    data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                    headers={
                        "Content-Type": "application/json",
                        "Authorization": f"Bearer {api_key}",
                    },
                    method="POST",
                )
            else:
                endpoint = base_url if base_url.endswith("/chat/completions") else f"{base_url}/chat/completions"
                payload = req_data.get("payload") or {}
                upstream_req = urllib.request.Request(
                    endpoint,
                    data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                    headers={
                        "Content-Type": "application/json",
                        "Authorization": f"Bearer {api_key}",
                    },
                    method="POST",
                )

            self._forward_request(upstream_req, "OpenAI")
            return

        if clean_path == "/api/fal/models":
            dotenv = load_dotenv()
            saved_fal = store_providers().get("fal") or {}
            fal_key = (
                (req_data.get("apiKey") or "").strip()
                or (saved_fal.get("apiKey") or "").strip()
                or os.environ.get("FAL_KEY")
                or os.environ.get("FAL_API_KEY")
                or dotenv.get("FAL_KEY")
                or dotenv.get("FAL_API_KEY")
                or ""
            )
            fal_key = re.sub(r"^(?:Key|Bearer)\s+", "", fal_key, flags=re.I).strip()
            if not fal_key:
                self._send_json(
                    400,
                    {"error": {"message": "未提供 fal.ai API Key（请在「配置模型 → fal.ai」或 .env 中填入 FAL_KEY）"}},
                )
                return
            upstream_req = urllib.request.Request(
                "https://api.fal.ai/v1/models?limit=100&status=active",
                headers={
                    "Authorization": f"Key {fal_key}",
                    "User-Agent": "Workbench-ModelFetch/1.0",
                },
                method="GET",
            )
            self._forward_request(upstream_req, "fal.ai")
            return

        if clean_path.startswith("/api/aliyun"):
            api_key = (
                os.environ.get("ALIYUN_API_KEY")
                or os.environ.get("DASHSCOPE_API_KEY")
                or dotenv.get("ALIYUN_API_KEY")
                or dotenv.get("DASHSCOPE_API_KEY")
                or (req_data.get("apiKey") or "").strip()
            )
            if not api_key:
                self._send_json(
                    400,
                    {"error": {"message": "服务端未配置 ALIYUN_API_KEY（请在 .env 或前端配置中填入）"}},
                )
                return

            raw_base = (
                os.environ.get("ALIYUN_BASE_URL")
                or os.environ.get("DASHSCOPE_BASE_URL")
                or dotenv.get("ALIYUN_BASE_URL")
                or dotenv.get("DASHSCOPE_BASE_URL")
                or (req_data.get("baseUrl") or DEFAULT_ALIYUN_BASE_URL).strip()
            ).rstrip("/")
            openai_base = agent_runtime._normalize_dashscope_openai_base(raw_base)

            if clean_path == "/api/aliyun/models":
                upstream_req = urllib.request.Request(
                    f"{openai_base}/models",
                    headers={"Authorization": f"Bearer {api_key}"},
                    method="GET",
                )
                try:
                    with urllib.request.urlopen(upstream_req, timeout=30) as resp:
                        upstream_data = json.loads(resp.read().decode("utf-8"))
                except urllib.error.HTTPError as err:
                    err_body = err.read()
                    try:
                        err_json = json.loads(err_body.decode("utf-8", errors="replace"))
                    except Exception:
                        err_json = {"error": {"message": f"阿里云百炼接口返回 HTTP {err.code}"}}
                    self._send_json(err.code, err_json)
                    return
                except Exception as exc:
                    self._send_json(502, {"error": {"message": f"连接阿里云百炼接口失败: {exc}"}})
                    return

                remote_items = upstream_data.get("data") if isinstance(upstream_data, dict) else []
                merged = []
                seen_ids = set()
                for preset in ALIYUN_PRESET_VIDEO_MODELS:
                    seen_ids.add(preset["id"])
                    merged.append({"id": preset["id"], "label": preset["label"]})
                if isinstance(remote_items, list):
                    for item in remote_items:
                        if isinstance(item, dict) and isinstance(item.get("id"), str):
                            mid = item["id"].strip()
                            if mid and mid not in seen_ids:
                                seen_ids.add(mid)
                                merged.append({"id": mid, "label": mid})
                self._send_json(200, {"data": merged})
                return

            endpoint = openai_base if openai_base.endswith("/chat/completions") else f"{openai_base}/chat/completions"
            payload = req_data.get("payload") or {}
            upstream_req = urllib.request.Request(
                endpoint,
                data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                headers={
                    "Content-Type": "application/json",
                    "Authorization": f"Bearer {api_key}",
                },
                method="POST",
            )
            self._forward_request(upstream_req, "阿里云百炼")
            return

        # Gemini 代理分支
        api_key = (
            os.environ.get("GEMINI_API_KEY")
            or dotenv.get("GEMINI_API_KEY")
            or (req_data.get("apiKey") or "").strip()
        )
        if not api_key:
            self._send_json(
                400,
                {"error": {"message": "服务端未配置 GEMINI_API_KEY（请在 .env 或前端配置中填入）"}},
            )
            return

        base_url = (
            os.environ.get("GEMINI_BASE_URL")
            or dotenv.get("GEMINI_BASE_URL")
            or (req_data.get("baseUrl") or DEFAULT_GEMINI_BASE_URL).strip()
        ).rstrip("/")

        if clean_path == "/api/gemini/models":
            endpoint = f"{base_url}/models?key={urllib.parse.quote(api_key, safe='')}"
            upstream_req = urllib.request.Request(endpoint, method="GET")
        else:
            model = (req_data.get("model") or "").strip()
            if not model:
                self._send_json(400, {"error": {"message": "未指定 Gemini 模型 ID，请先在「配置模型」拉取并添加"}})
                return
            payload = req_data.get("payload") or {}
            endpoint = (
                f"{base_url}/models/{urllib.parse.quote(model, safe='')}:generateContent"
                f"?key={urllib.parse.quote(api_key, safe='')}"
            )
            upstream_req = urllib.request.Request(
                endpoint,
                data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )

        self._forward_request(upstream_req, "Gemini")


def main(open_browser=False):
    global STARTUP_ENVIRONMENT
    root = os.path.dirname(os.path.abspath(__file__))
    os.chdir(root)
    STARTUP_ENVIRONMENT = environment_check.inspect_environment(load_dotenv().get("AGY_CLI_PATH", ""))
    environment_check.print_environment(STARTUP_ENVIRONMENT)
    if not STARTUP_ENVIRONMENT["ready"]:
        sys.exit(2)
    url = f"http://{HOST}:{PORT}/"
    try:
        server = WorkbenchServer((HOST, PORT), WorkbenchHandler)
    except OSError as exc:
        if open_browser:
            try:
                with urllib.request.urlopen(url + "api/health", timeout=2) as response:
                    running = json.load(response).get("service") == "workbench-server"
            except (OSError, ValueError, AttributeError):
                running = False
            if running:
                webbrowser.open(url)
                return
        print(f"\n[启动失败] 端口 {PORT} 已被占用: {exc}")
        print("请先关闭之前打开的旧命令行窗口（例如旧版 http.server），然后再重新运行 start.bat。")
        sys.exit(1)

    try:
        state_store.init(STATE_DB_FILE)
        accounts.init(WORKSPACES_ROOT, ACCOUNTS_ROOT)
        data_backup.init(lambda: account_paths().backup_dir, accounts=accounts)
        init_runtime_state(mark_stale_running=True)
        market_data.init_market_cache(MARKET_CACHE_FILE)
    except Exception:
        server.server_close()
        raise

    scheduler_thread = threading.Thread(target=scheduler_daemon_loop, name="workbench-scheduler", daemon=True)
    scheduler_thread.start()
    market_thread = threading.Thread(target=market_data.market_daemon_loop, name="workbench-market", daemon=True)
    market_thread.start()
    backup_thread = threading.Thread(target=data_backup.daemon_loop, name="workbench-backup", daemon=True)
    backup_thread.start()
    lifecycle_stop = threading.Event()
    if app_lifecycle.enabled():
        def stop_with_app():
            lifecycle_stop.set()
            server.shutdown()
        app_lifecycle.watch(APP_PRESENCE, stop_with_app)
        print("随窗口开关：工作台窗口都关闭后，本地服务会自动停止（正在执行的任务会中断）")

    print(f"工作台本地服务（server.py）已启动: http://{HOST}:{PORT}")
    print("✓ 后台任务队列、定时/周期任务调度器、数据表盘 5 分钟自动抓取与每日自动备份线程已启动")
    print("支持接口: /api/agent/start, /api/agent/jobs, /api/scheduler/sync, /api/market/dashboard, /api/workspace/*")
    print(f"账号：{'、'.join(a.name for a in accounts.all_accounts())}（管理员 {accounts.ADMIN}，打开页面先选账号登录）")
    print("按 Ctrl+C 停止服务")
    if open_browser:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n服务已停止")
    finally:
        server.server_close()
        if lifecycle_stop.is_set():
            app_lifecycle.kill_own_children()


if __name__ == "__main__":
    main(open_browser="--open-browser" in sys.argv[1:])
