"""账号：每个账号有自己的数据库和员工工作目录，互相看不到。

本阶段没有密码，选或输入账号名即可进入。账号功能上线前的全部数据属于管理员账号
ADMIN（默认 izumi，见 app_config.py），并且原地不动：数据库仍是 workspaces/.runtime/workbench.db，员工目录仍在
workspaces/ 下，所以旧版本的数据、产出路径和备份都照常可用。其他账号放在
accounts/<账号名>/workspaces/ 下，目录结构与管理员完全相同。

账号名单记在 workspaces/.runtime/accounts.json。当前线程正在为哪个账号工作由
use() 设定：网页请求按请求头里的账号设定，后台任务、定时派发和结算按任务所属账号设定。
"""

import base64
import contextlib
import datetime
import json
import os
import re
import shutil
import threading
import time
import urllib.parse

import app_config
import state_store

ADMIN = app_config.ADMIN_NAME
NAME_MAX = 24
AVATAR_MAX_BYTES = 512 * 1024
_NAME_RE = re.compile(r"[\w-]+")
_AVATAR_DATA_URL_RE = re.compile(r"^data:image/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=\s]+)$", re.I)
_AVATAR_FILES = (
    ("avatar.jpg", "image/jpeg"),
    ("avatar.png", "image/png"),
    ("avatar.webp", "image/webp"),
)
# Windows 不允许用作文件夹名的保留名
_RESERVED = {"con", "prn", "aux", "nul", *(f"com{i}" for i in range(1, 10)), *(f"lpt{i}" for i in range(1, 10))}

_lock = threading.RLock()
_local = threading.local()
_legacy_root = None
_accounts_root = None
_registry_file = None
_records = []


class Account:
    """一个账号在磁盘上的位置。"""

    def __init__(self, record, workspaces_root):
        self.name = record["name"]
        self.key = account_key(self.name)
        self.role = record.get("role") or "member"
        self.created_at = record.get("createdAt") or 0
        self.avatar_updated_at = int(record.get("avatarUpdatedAt") or 0)
        self.workspaces_root = workspaces_root
        self.runtime_dir = os.path.join(workspaces_root, ".runtime")
        self.db_file = os.path.join(self.runtime_dir, "workbench.db")
        self.backup_dir = os.path.join(self.runtime_dir, "backups")
        self.member_registry_file = os.path.join(self.runtime_dir, "member_id_registry.json")

    @property
    def is_admin(self):
        return self.role == "admin"

    def avatar_file(self):
        for filename, mime in _AVATAR_FILES:
            path = os.path.join(self.runtime_dir, filename)
            if os.path.isfile(path):
                return path, mime
        return None, None

    def public(self):
        avatar_path, _ = self.avatar_file()
        has_avatar = bool(avatar_path)
        ver = self.avatar_updated_at or (int(os.path.getmtime(avatar_path) * 1000) if has_avatar else 0)
        avatar_url = (
            f"/api/accounts/avatar?name={urllib.parse.quote(self.name, safe='')}&v={ver}"
            if has_avatar else ""
        )
        return {
            "name": self.name,
            "role": self.role,
            "isAdmin": self.is_admin,
            "createdAt": self.created_at,
            "hasAvatar": has_avatar,
            "avatarUpdatedAt": ver if has_avatar else 0,
            "avatar": avatar_url,
        }


def account_key(name):
    return str(name or "").strip().casefold()


def validate_name(raw):
    """返回规范后的账号名；不合规时抛出 ValueError（提示语直接给用户看）。"""
    name = str(raw or "").strip()
    if not name:
        raise ValueError("请输入账号名。")
    if len(name) > NAME_MAX:
        raise ValueError(f"账号名最多 {NAME_MAX} 个字。")
    if not _NAME_RE.fullmatch(name):
        raise ValueError("账号名只能用中文、英文字母、数字、下划线和短横线。")
    if name.casefold() in _RESERVED:
        raise ValueError("这个名字是系统保留名，请换一个。")
    return name


def _now_ms():
    return int(time.time() * 1000)


def _save_locked():
    os.makedirs(os.path.dirname(_registry_file), exist_ok=True)
    tmp = f"{_registry_file}.{os.getpid()}.{threading.get_ident()}.tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump({"accounts": _records, "updatedAt": _now_ms()}, fh, ensure_ascii=False, indent=2)
    os.replace(tmp, _registry_file)


def init(legacy_workspaces_root, accounts_root):
    """读取账号名单；第一次启动时建立管理员账号，原有数据全部归它。"""
    global _legacy_root, _accounts_root, _registry_file, _records
    with _lock:
        _legacy_root = legacy_workspaces_root
        _accounts_root = accounts_root
        _registry_file = os.path.join(legacy_workspaces_root, ".runtime", "accounts.json")
        records = []
        if os.path.isfile(_registry_file):
            try:
                with open(_registry_file, "r", encoding="utf-8") as fh:
                    loaded = json.load(fh)
                records = [r for r in (loaded.get("accounts") or [])
                           if isinstance(r, dict) and isinstance(r.get("name"), str) and r["name"].strip()]
            except (OSError, ValueError, AttributeError) as exc:
                # 名单读不出来时不覆盖原文件，先另存一份，再按只有管理员继续
                stamp = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")
                try:
                    os.replace(_registry_file, f"{_registry_file}.corrupt-{stamp}")
                except OSError:
                    pass
                print(f"[警告] 账号名单无法读取（{exc}），已另存并按管理员账号 {ADMIN} 继续。")
                records = []
        changed = False
        admin = next((r for r in records if account_key(r["name"]) == account_key(ADMIN)), None)
        if admin is None:
            records.insert(0, {"name": ADMIN, "role": "admin", "createdAt": _now_ms(), "legacyData": True})
            changed = True
        elif admin.get("role") != "admin":
            admin["role"] = "admin"
            changed = True
        _records = records
        if changed:
            _save_locked()
    for account in all_accounts():
        _fill_new_account(account)


def _fill_new_account(account):
    """全新的账号放进初始模板（app_config.SEED_DIR）；已有数据的账号不动。"""
    source = app_config.SEED_DIR
    if not source:
        return
    with use(account):
        if state_store.snapshot()["collections"]:
            return
        prompts = os.path.join(account.workspaces_root, "提示词库")
        if not os.path.exists(prompts):
            shutil.copytree(os.path.join(source, "提示词库"), prompts)
        with open(os.path.join(source, "templates.json"), encoding="utf-8") as fh:
            collections = json.load(fh)
        state_store.commit(collections=[
            {"key": key, "value": json.dumps(value, ensure_ascii=False), "baseVersion": 0}
            for key, value in collections.items()])


def _account_for(record):
    if account_key(record["name"]) == account_key(ADMIN):
        return Account(record, _legacy_root)
    return Account(record, os.path.join(_accounts_root, record["name"], "workspaces"))


def get(name):
    key = account_key(name)
    if not key:
        return None
    with _lock:
        for record in _records:
            if account_key(record["name"]) == key:
                return _account_for(record)
    return None


def all_accounts():
    with _lock:
        return [_account_for(r) for r in _records]


def list_public():
    with _lock:
        items = [dict(_account_for(r).public(), lastLoginAt=r.get("lastLoginAt") or 0) for r in _records]
    items.sort(key=lambda it: (0 if it["isAdmin"] else 1, -(it["lastLoginAt"] or 0), it["name"]))
    return items


def create(raw_name):
    name = validate_name(raw_name)
    with _lock:
        if get(name):
            raise ValueError(f"账号「{name}」已存在。")
        record = {"name": name, "role": "member", "createdAt": _now_ms()}
        account = _account_for(record)
        os.makedirs(account.runtime_dir, exist_ok=True)
        _records.append(record)
        _save_locked()
    _fill_new_account(account)
    return account


def touch_login(account):
    with _lock:
        for record in _records:
            if account_key(record["name"]) == account.key:
                record["lastLoginAt"] = _now_ms()
                try:
                    _save_locked()
                except OSError:
                    pass
                return


def _detect_avatar_image(raw_bytes):
    if raw_bytes.startswith(b"\xff\xd8\xff"):
        return "avatar.jpg"
    if raw_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
        return "avatar.png"
    if len(raw_bytes) >= 12 and raw_bytes[:4] == b"RIFF" and raw_bytes[8:12] == b"WEBP":
        return "avatar.webp"
    return ""


def set_avatar(account, data_url):
    """保存或清除账号头像（落盘到该账号自己的 .runtime/avatar.*）。"""
    if account is None:
        raise ValueError("请先登录账号。")
    raw_text = str(data_url or "").strip()
    if not raw_text:
        with _lock:
            for filename, _ in _AVATAR_FILES:
                path = os.path.join(account.runtime_dir, filename)
                try:
                    if os.path.isfile(path):
                        os.remove(path)
                except OSError:
                    pass
            updated = None
            for record in _records:
                if account_key(record["name"]) == account.key:
                    record["avatarUpdatedAt"] = 0
                    updated = _account_for(record)
                    break
            _save_locked()
            return updated or account

    match = _AVATAR_DATA_URL_RE.match(raw_text)
    if not match:
        raise ValueError("头像图片格式不支持，请上传 JPG、PNG 或 WebP 图片。")
    try:
        raw_bytes = base64.b64decode(match.group(2), validate=True)
    except Exception as exc:
        raise ValueError("头像图片数据无效，请重新选择图片。") from exc
    if not raw_bytes:
        raise ValueError("头像图片为空，请重新选择图片。")
    if len(raw_bytes) > AVATAR_MAX_BYTES:
        raise ValueError("头像文件体积过大，请裁剪后重试。")
    target_name = _detect_avatar_image(raw_bytes)
    if not target_name:
        raise ValueError("无法识别图片内容，请更换一张图片重试。")

    with _lock:
        os.makedirs(account.runtime_dir, exist_ok=True)
        target_path = os.path.join(account.runtime_dir, target_name)
        tmp_path = f"{target_path}.{os.getpid()}.{threading.get_ident()}.tmp"
        with open(tmp_path, "wb") as fh:
            fh.write(raw_bytes)
        os.replace(tmp_path, target_path)
        for filename, _ in _AVATAR_FILES:
            if filename != target_name:
                old_path = os.path.join(account.runtime_dir, filename)
                try:
                    if os.path.isfile(old_path):
                        os.remove(old_path)
                except OSError:
                    pass
        now_ms = _now_ms()
        updated = None
        for record in _records:
            if account_key(record["name"]) == account.key:
                record["avatarUpdatedAt"] = now_ms
                updated = _account_for(record)
                break
        _save_locked()
        return updated or account


def current():
    """当前线程正在为哪个账号工作；没有设定时为 None（由调用方按管理员账号的原有位置处理）。"""
    return getattr(_local, "account", None)


@contextlib.contextmanager
def use(account):
    """在这段代码里切到指定账号：数据库、员工目录都换成这个账号的。"""
    prev = getattr(_local, "account", None)
    _local.account = account
    try:
        with state_store.using(account.db_file if account else None):
            yield account
    finally:
        _local.account = prev
