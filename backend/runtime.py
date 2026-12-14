"""本地服务共享的账号路径、运行状态、锁和通知。"""

from types import SimpleNamespace
import os
import threading
import time

import accounts
import app_config
import app_lifecycle
import project_library


STARTUP_ENVIRONMENT = None
ENVIRONMENT_API = "/api/environment"
PROJECT_ROOT = app_config.APP_DIR
WORKSPACES_ROOT = os.path.join(app_config.DATA_DIR, "workspaces")
RUNTIME_DIR = os.path.join(WORKSPACES_ROOT, ".runtime")
JOBS_FILE = os.path.join(RUNTIME_DIR, "jobs.json")
MARKET_CACHE_FILE = os.path.join(RUNTIME_DIR, "market_cache.json")
MEMBER_ID_REGISTRY_FILE = os.path.join(RUNTIME_DIR, "member_id_registry.json")
STATE_DB_FILE = os.path.join(RUNTIME_DIR, "workbench.db")
BACKUP_DIR = os.path.join(RUNTIME_DIR, "backups")
# 管理员账号沿用上面这些原有位置；其他账号各自放在 accounts/<账号名>/workspaces/ 下
ACCOUNTS_ROOT = os.path.join(app_config.DATA_DIR, "accounts")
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


def load_dotenv(path=app_config.ENV_FILE):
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


_reconcile_wakeup = threading.Event()


def request_reconcile():
    _reconcile_wakeup.set()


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
