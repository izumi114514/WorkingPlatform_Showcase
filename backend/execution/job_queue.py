"""执行队列的登记、持久化、去重和启动恢复。"""

import datetime
import json
import os
import re
import shutil
import threading
import uuid

from backend import runtime
from backend.workspace import paths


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
    jobs_list = list(runtime._jobs_store.values())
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
        receipt_key = (runtime._job_account_key(job), job.get("taskId"))
        if job.get("scheduledSlot") and receipt_key not in receipt_tasks:
            receipt_tasks.add(receipt_key)
            if job["jobId"] not in kept_ids:
                kept.append(job)
                kept_ids.add(job["jobId"])
    _atomic_write_json(runtime.JOBS_FILE, {"jobs": kept, "updatedAt": runtime._now_ms()})
    for jid in list(runtime._jobs_store.keys()):
        if jid not in kept_ids:
            del runtime._jobs_store[jid]


def _existing_job_locked(task_id, *, log_id="", approval_id="", scheduled_slot=""):
    if not task_id or not (log_id or scheduled_slot):
        return None
    for job in reversed(tuple(runtime._jobs_store.values())):
        if job.get("taskId") != task_id or not runtime._job_is_mine(job):
            continue
        if scheduled_slot:
            if job.get("triggerSource") == "schedule" and job.get("scheduledSlot") == scheduled_slot:
                return job
        elif (job.get("triggerSource") == "manual" and job.get("logId") == log_id
              and (job.get("approvalRequestId") or "") == approval_id):
            return job
    return None


def _settle_cancelled_job(job):
    try:
        paths._cleanup_cancelled_output(job)
        job["cleanupError"] = ""
    except (OSError, ValueError) as exc:
        job["cleanupError"] = str(exc)
    is_manual_stop = job.get("cancelReason") == "manual_stop"
    job.update(
        status="cancelled",
        liveStage="已手动切断" if is_manual_stop else "已取消",
        result=None,
        error="",
        endedAt=runtime._now_ms(),
    )
    job["updatedAt"] = job["endedAt"]
    _remove_round_checkpoint(job["jobId"])


def init_runtime_state(mark_stale_running=True):
    """加载后台任务队列与定时调度持久化状态；服务刚启动时把上次残留的 running 标记为服务重启中断。"""
    with runtime.RUNTIME_LOCK:
        os.makedirs(runtime.RUNTIME_DIR, exist_ok=True)
        runtime._jobs_store.clear()
        changed_jobs = False
        if os.path.isfile(runtime.JOBS_FILE):
            try:
                with open(runtime.JOBS_FILE, "r", encoding="utf-8") as fh:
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
                        item["endedAt"] = runtime._now_ms()
                        item["updatedAt"] = item["endedAt"]
                        if item.get("roundExtensionUsed"):
                            _remove_round_checkpoint(item["jobId"])
                        changed_jobs = True
                    if "reconciledAt" not in item and "reconcileFailures" not in item and not (
                            item.get("triggerSource") == "schedule"
                            and runtime._now_ms() - int(item.get("startedAt") or 0) < runtime.LEGACY_SCHEDULE_INGEST_MS):
                        # 升级前的后台任务已由浏览器结算；近几天的定时任务仍交给服务端补登记
                        item["reconciledAt"] = int(item.get("updatedAt") or 0)
                        changed_jobs = True
                    runtime._jobs_store[item["jobId"]] = item
            except Exception as exc:
                runtime._jobs_store.clear()
                _quarantine_unreadable_file(runtime.JOBS_FILE, exc)
        if changed_jobs:
            try:
                _save_jobs_locked()
            except OSError:
                pass
        runtime._runtime_initialized = True


def _ensure_runtime_initialized():
    if not runtime._runtime_initialized:
        init_runtime_state(mark_stale_running=False)


def list_recent_jobs(limit=150):
    """当前账号最近的后台任务。"""
    _ensure_runtime_initialized()
    with runtime.RUNTIME_LOCK:
        items = [json.loads(json.dumps(j)) for j in runtime._jobs_store.values() if runtime._job_is_mine(j)]
    items.sort(key=lambda j: j.get("startedAt") or 0, reverse=True)
    return items[:limit]


def count_active_jobs():
    """所有账号里还在排队、执行或取消中的后台任务数；「停止工作台服务」据此提醒会不会打断任务。"""
    _ensure_runtime_initialized()
    with runtime.RUNTIME_LOCK:
        return sum(1 for j in runtime._jobs_store.values() if j.get("status") in ("pending", "running", "cancelling"))


def get_job_by_id(job_id):
    _ensure_runtime_initialized()
    with runtime.RUNTIME_LOCK:
        job = runtime._jobs_store.get(str(job_id or ""))
        return json.loads(json.dumps(job)) if job and runtime._job_is_mine(job) else None


def has_running_job_for_task(task_id):
    _ensure_runtime_initialized()
    tid = str(task_id or "")
    if not tid:
        return False
    with runtime.RUNTIME_LOCK:
        for job in runtime._jobs_store.values():
            if job.get("taskId") == tid and job.get("status") == "running" and runtime._job_is_mine(job):
                return True
    return False


def record_failed_launch(task, member, trigger_source="schedule", scheduled_slot="", error_msg="", model="", provider="",
                         log_id=""):
    """卡片已登记、后台却没能启动：留一条失败记录，由统一结算写成报错。"""
    _ensure_runtime_initialized()
    now = runtime._now_ms()
    job_id = f"job_{uuid.uuid4().hex[:12]}"
    job = {
        "jobId": job_id,
        "taskId": str(task.get("id") or ""),
        "taskTitle": str(task.get("title") or ""),
        "logId": str(log_id or ""),
        "status": "failed",
        "triggerSource": trigger_source,
        "scheduledSlot": str(scheduled_slot or ""),
        "startedAt": now,
        "endedAt": now,
        "updatedAt": now,
        "liveStage": "执行报错",
        "reconciledAt": 0,
        "toolSteps": [],
        "result": None,
        "error": str(error_msg or ""),
        "memberId": str((member or {}).get("id") or ""),
        "memberName": str((member or {}).get("name") or "AI 员工"),
        "memberRole": str((member or {}).get("role") or ""),
        "provider": provider,
        "model": model,
        "workspaceDir": str((member or {}).get("workspaceDir") or ""),
        "folderName": "",
        "account": runtime.current_account_name(),
    }
    with runtime.JOB_START_LOCK, runtime.RUNTIME_LOCK:
        existing = _existing_job_locked(job["taskId"], scheduled_slot=job["scheduledSlot"])
        if existing:
            return json.loads(json.dumps(existing))
        runtime._jobs_store[job_id] = job
        try:
            _save_jobs_locked()
        except OSError:
            runtime._jobs_store.pop(job_id, None)
            raise
    runtime.request_reconcile()
    return json.loads(json.dumps(job))


def _round_checkpoint_dir():
    return os.path.join(runtime.RUNTIME_DIR, "round-checkpoints")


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
    root = os.path.realpath(runtime._job_workspaces_root(job))
    folder = os.path.abspath(os.path.join(root, job["workspaceDir"], "outputs", job["folderName"]))
    expected_parent = os.path.join(root, job["workspaceDir"], "outputs")
    if (os.path.commonpath([root, folder]) != root or os.path.dirname(folder) != expected_parent
            or os.path.normcase(os.path.realpath(folder)) != os.path.normcase(folder) or not os.path.isdir(folder)):
        raise ValueError("本次执行的产出目录不可用，无法续跑。")
    return folder
