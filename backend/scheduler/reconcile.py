"""调用共享结算规则、重试并修复中断记录。"""

import json

import state_store
import store_ops
from backend import runtime
from backend.execution import job_queue


RECONCILE_RETRY_BASE_MS = 5_000
RECONCILE_RETRY_MAX_MS = 10 * 60_000
RECONCILE_PROGRESS_INTERVAL_MS = 3000
ORPHAN_SWEEP_INTERVAL_S = 60
def reconcile_jobs_once(include_ids=None):
    """把后台任务的进度和结果写回任务卡片（审批、报错、交付、周期下一期等）。"""
    job_queue._ensure_runtime_initialized()
    now = runtime._now_ms()
    include_ids = set(include_ids or ())
    with runtime.RUNTIME_LOCK:
        candidates = []
        for job in runtime._jobs_store.values():
            if not runtime._job_is_mine(job):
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
    with runtime.RUNTIME_LOCK:
        for snap in candidates:
            cur = runtime._jobs_store.get(snap["jobId"])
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
            job_queue._save_jobs_locked()
        except OSError as exc:
            print(f"[结算记录保存失败] {exc}")
    return results


def sweep_running_logs():
    """卡片上仍在「进行中」的执行记录：后台任务已结束的重新结算，找不到后台任务的转为报错。"""
    job_queue._ensure_runtime_initialized()
    referenced = set()
    running_log_ids = set()
    for task in state_store.list_tasks():
        for log in task.get("executionLogs") or []:
            if isinstance(log, dict) and log.get("status") == "running":
                if log.get("jobId"):
                    referenced.add(log["jobId"])
                elif log.get("id"):
                    running_log_ids.add(log["id"])
    with runtime.RUNTIME_LOCK:
        mine = [j for j in runtime._jobs_store.values() if runtime._job_is_mine(j)]
        # 首次结算失败时卡片还没记上后台任务 ID，按执行记录 ID 找回对应的后台任务
        referenced.update(j["jobId"] for j in mine if j.get("logId") in running_log_ids)
        stale = [jid for jid in referenced
                 if jid in runtime._jobs_store and runtime._jobs_store[jid].get("status") not in ("running", "cancelling")]
        job_ids = [j["jobId"] for j in mine]
        job_log_ids = [j.get("logId") for j in mine if j.get("logId")]
    if stale:
        reconcile_jobs_once(include_ids=stale)
    store_ops.run("reportOrphanLogs", {"jobIds": job_ids, "jobLogIds": job_log_ids, "now": runtime._now_ms()})
