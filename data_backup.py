"""本地数据备份：手动备份、每日自动备份、恢复前自动备份，以及从备份恢复。

备份文件放在各账号自己的 .runtime/backups/（管理员账号 izumi 仍是 workspaces/.runtime/backups/），
文件名里带时间和类型。备份只包含当前账号的数据库（任务、人员、类别、模板和各项设置，含模型接口配置），
不含员工工作目录里的交付文件。每日自动备份逐个账号进行。
"""

import datetime
import os
import re
import threading
import time

import state_store

KIND_LABELS = {
    "manual": "手动备份",
    "auto": "每日自动备份",
    "pre-restore": "恢复前自动备份",
}
# 自动产生的备份只保留最近几份；手动备份不自动删除
KEEP = {"auto": 7, "pre-restore": 5}
_NAME_RE = re.compile(r"^workbench-(\d{8})-(\d{6})-(manual|auto|pre-restore)\.db$")
_SIZE_SCAN_SECONDS = 1.5

_lock = threading.Lock()
_backup_dir = None
_accounts = None


def init(backup_dir, accounts=None):
    """backup_dir：备份目录，或返回当前账号备份目录的函数。accounts：账号模块，每日备份逐个账号进行。"""
    global _backup_dir, _accounts
    _backup_dir = backup_dir
    _accounts = accounts


def backup_dir():
    return _backup_dir() if callable(_backup_dir) else _backup_dir


def list_backups():
    folder = backup_dir()
    if not folder or not os.path.isdir(folder):
        return []
    items = []
    for name in os.listdir(folder):
        match = _NAME_RE.match(name)
        if not match:
            continue
        path = os.path.join(folder, name)
        created = datetime.datetime.strptime(match.group(1) + match.group(2), "%Y%m%d%H%M%S")
        items.append({
            "name": name,
            "kind": match.group(3),
            "kindLabel": KIND_LABELS[match.group(3)],
            "createdAt": int(created.timestamp() * 1000),
            "size": os.path.getsize(path),
        })
    items.sort(key=lambda it: it["createdAt"], reverse=True)
    return items


def create_backup(kind="manual"):
    if kind not in KIND_LABELS:
        raise ValueError("未知的备份类型")
    with _lock:
        folder = backup_dir()
        os.makedirs(folder, exist_ok=True)
        stamp = datetime.datetime.now().replace(microsecond=0)
        while True:
            name = f"workbench-{stamp:%Y%m%d-%H%M%S}-{kind}.db"
            path = os.path.join(folder, name)
            if not os.path.exists(path):
                break
            stamp += datetime.timedelta(seconds=1)
        state_store.backup_to(path)
        _prune(kind)
        return name


def _prune(kind):
    keep = KEEP.get(kind)
    if not keep:
        return
    for item in [b for b in list_backups() if b["kind"] == kind][keep:]:
        try:
            os.remove(os.path.join(backup_dir(), item["name"]))
        except OSError:
            pass


def restore(name):
    """先把当前数据备份一份，再用指定备份替换。返回恢复前备份的文件名。"""
    if not _NAME_RE.match(str(name or "")):
        raise ValueError("备份文件名无效")
    path = os.path.join(backup_dir(), name)
    if not os.path.isfile(path):
        raise FileNotFoundError("找不到这份备份，可能已被移走")
    safety = create_backup("pre-restore")
    result = state_store.restore_from(path)
    return {"safetyBackup": safety, "revision": result["revision"]}


def ensure_daily_backup():
    """当天还没有自动备份时补一份。数据库还是空的就不备份。"""
    if not state_store.is_initialized():
        return None
    today = datetime.date.today().strftime("%Y%m%d")
    if any(b["kind"] == "auto" and b["name"].startswith(f"workbench-{today}-") for b in list_backups()):
        return None
    return create_backup("auto")


def ensure_daily_backups():
    """每个账号各补一份当天的自动备份。"""
    if _accounts is None:
        ensure_daily_backup()
        return
    for account in _accounts.all_accounts():
        try:
            with _accounts.use(account):
                ensure_daily_backup()
        except Exception as exc:  # 一个账号备份失败不影响其他账号
            print(f"[自动备份失败] 账号 {account.name}：{exc}")


def daemon_loop():
    while True:
        try:
            ensure_daily_backups()
        except Exception as exc:  # 备份失败不影响服务运行，下个小时再试
            print(f"[自动备份失败] {exc}")
        time.sleep(3600)


def _file_size(path):
    try:
        return os.path.getsize(path)
    except OSError:
        return 0


def _folder_size(root, skip_dir):
    """统计交付文件占用；文件太多时在时限内停下，返回 None 表示没统计完。"""
    deadline = time.monotonic() + _SIZE_SCAN_SECONDS
    total = 0
    for current, dirs, files in os.walk(root):
        dirs[:] = [d for d in dirs if os.path.join(current, d) != skip_dir]
        for name in files:
            total += _file_size(os.path.join(current, name))
        if time.monotonic() > deadline:
            return None
    return total


def info(workspaces_root, runtime_dir):
    db = state_store.db_path()
    backups = list_backups()
    return {
        "dbPath": db,
        "dbSize": _file_size(db) + _file_size(db + "-wal"),
        "workspacesPath": workspaces_root,
        "workspacesSize": _folder_size(workspaces_root, runtime_dir) if os.path.isdir(workspaces_root) else 0,
        "backupDir": backup_dir(),
        "backups": backups,
        "lastBackupAt": backups[0]["createdAt"] if backups else None,
        "keep": KEEP,
    }
