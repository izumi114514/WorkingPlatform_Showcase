"""员工资料回收站：整个文件夹一次移走，再改名单；哪一步没成就全部还原。

文件夹放在各账号的 workspaces/.trash/<回收编号>，名单和到期时间记在数据库（规则在
src/js/domain/members/trash.js）。清空时先改成 .purging_ 开头再删，中途断了下次接着删。
"""

import os
import shutil
import stat
import threading

import state_store
import store_ops
from backend import runtime
from backend.execution import job_queue
from backend.workspace import directories
from backend.workspace import profiles

TRASH_KEY = "workbench_member_trash_v1"
PURGING = ".purging_"
LEGACY_DELETING = ".deleting_"  # v0.56 以前删除中断留下的文件夹
# 回收站里没有登记、也找不到原员工的文件夹（例如数据库从旧备份恢复过），过这么久再清
ORPHAN_KEEP_MS = 7 * 24 * 3600 * 1000
_LOCK = threading.Lock()


def _root():
    return os.path.join(runtime.ws_root(), ".trash")


def _entries():
    return {item["trashId"]: item for item in state_store.get_collection(TRASH_KEY, []) or []
            if isinstance(item, dict) and item.get("trashId") and isinstance(item.get("member"), dict)}


def _ensure_idle(safe_dir):
    with runtime.RUNTIME_LOCK:
        if any(job.get("workspaceDir") == safe_dir and runtime._job_is_mine(job)
               and (job.get("status") in ("running", "cancelling") or job_queue._pending_rounds(job))
               for job in runtime._jobs_store.values()):
            raise ValueError("还有任务正在这位员工的文件夹里执行，请先切断或等它完成。")


def _move(source, target, busy_message):
    """整个文件夹一次移走。Windows 下只要里面有文件被打开就会失败，这时原样不动。"""
    if not os.path.isdir(source):
        return False
    os.makedirs(os.path.dirname(target), exist_ok=True)
    try:
        os.rename(source, target)
    except OSError:
        raise ValueError(busy_message) from None
    return True


def _run_or_move_back(op, args, moved, source, target):
    try:
        result = store_ops.run(op, args)
        if result.get("error"):
            raise ValueError(result["error"])
        return result
    except BaseException:
        if moved:
            os.rename(target, source)
        raise


def trash_member(member_id, workspace_dir=""):
    """把员工移出名单，资料整个移进回收站。"""
    # 和启动后台任务共用一把锁，不会一边删一边有新任务往里写
    with _LOCK, runtime.JOB_START_LOCK:
        member = next((m for m in state_store.get_collection("workbench_members_v1", []) or []
                       if isinstance(m, dict) and m.get("id") == member_id), None)
        if not member:
            raise ValueError("这位员工已经不在名单里了，请刷新页面。")
        safe_dir, source = directories.resolve_member_workspace(member.get("workspaceDir") or workspace_dir)
        _ensure_idle(safe_dir)
        now = runtime._now_ms()
        trash_id = f"{safe_dir}__{now}"
        target = os.path.join(_root(), trash_id)
        moved = _move(source, target, "文件夹里有文件正被其他程序打开，员工和资料都没有动。请关闭相关文件后重试。")
        result = _run_or_move_back("trashMember", {
            "memberId": member_id, "trashId": trash_id, "workspaceDir": safe_dir, "now": now,
        }, moved, source, target)
    profiles.upsert_member_id_registry(result["member"], status="deleted")
    return {"trashId": trash_id, "expiresAt": result["expiresAt"]}


def restore_member(trash_id):
    """资料移回原处，员工回到名单。"""
    with _LOCK:
        entry = _entries().get(trash_id)
        if not entry:
            raise ValueError("回收站里已经没有这位员工，请刷新页面。")
        safe_dir, target = directories.resolve_member_workspace(entry["member"].get("workspaceDir"))
        if os.path.isdir(target):
            raise ValueError(f"原来的位置 workspaces/{safe_dir}/ 已经有同名文件夹，请先把它改名或移走。")
        source = os.path.join(_root(), trash_id)
        moved = _move(source, target, "回收站里有文件正被其他程序打开，还没有恢复。请关闭相关文件后重试。")
        result = _run_or_move_back("restoreMember", {"trashId": trash_id}, moved, source, target)
    profiles.upsert_member_id_registry(result["member"], status="active")
    return {"memberId": result["member"]["id"], "filesRestored": moved}


def _delete_tree(path):
    def retry_writable(func, target, _exc):
        os.chmod(target, stat.S_IWRITE)  # 只读文件
        func(target)

    try:
        shutil.rmtree(path, onerror=retry_writable)
        return True
    except OSError as exc:
        print(f"[员工回收站] 有文件没能删除，下次接着清：{exc}")
        return False


def _purge(trash_ids):
    """先把文件夹整个标成待清空，再去掉登记，最后删文件。"""
    entries = _entries()
    purged, failed = [], []
    for trash_id in trash_ids:
        source = os.path.join(_root(), trash_id)
        try:
            _move(source, os.path.join(_root(), PURGING + trash_id), "")
            purged.append(trash_id)
        except ValueError:
            failed.append(entries[trash_id]["member"].get("name") or trash_id)
    if purged:
        store_ops.run("dropTrashedMembers", {"trashIds": purged})
    for trash_id in purged:
        if trash_id in entries:
            profiles.upsert_member_id_registry(entries[trash_id]["member"], status="deleted", files_deleted=True)
    return purged, failed, _finish_purging()


def _finish_purging():
    """删掉已标成待清空的文件夹，返回还没删干净的个数。"""
    if not os.path.isdir(_root()):
        return 0
    return sum(not _delete_tree(os.path.join(_root(), name))
               for name in os.listdir(_root()) if name.startswith(PURGING))


def purge_members(trash_ids):
    """彻底删除。不可恢复，页面已二次确认。"""
    with _LOCK:
        known = _entries()
        purged, failed, leftovers = _purge([item for item in trash_ids if item in known])
    return {"purged": len(purged), "failed": failed, "leftovers": leftovers}


def sweep():
    """每个账号定期执行：接着清没删完的、清到期的，把删到一半的文件夹归位。"""
    with _LOCK:
        workspaces = runtime.ws_root()
        if os.path.isdir(workspaces):
            for name in os.listdir(workspaces):
                if name.startswith(LEGACY_DELETING):
                    origin, _, stamp = name[len(LEGACY_DELETING):].rpartition("_")
                    try:
                        _move(os.path.join(workspaces, name), os.path.join(_root(), f"{origin}__{stamp}"), "")
                    except ValueError:
                        pass  # 还有文件被打开，下次再来
        if not os.path.isdir(_root()):
            return
        now = runtime._now_ms()
        entries = _entries()
        members = {m.get("workspaceDir") for m in state_store.get_collection("workbench_members_v1", []) or []
                   if isinstance(m, dict)}
        expired = [key for key, item in entries.items() if (item.get("expiresAt") or 0) <= now]
        for name in os.listdir(_root()):
            if name.startswith(PURGING) or name in entries:
                continue
            origin, _, stamp = name.rpartition("__")
            home = os.path.join(workspaces, origin)
            if origin in members and not os.path.exists(home):
                # 移走之后服务中断，员工还在名单里：放回原处
                try:
                    _move(os.path.join(_root(), name), home, "")
                except ValueError:
                    pass
            elif stamp.isdigit() and now - int(stamp) > ORPHAN_KEEP_MS:
                _move_to_purging(name)
        if expired:
            _purge(expired)
        else:
            _finish_purging()


def _move_to_purging(name):
    try:
        _move(os.path.join(_root(), name), os.path.join(_root(), PURGING + name), "")
    except ValueError:
        pass
