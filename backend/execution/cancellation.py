"""切断任务、拒绝追加轮次及结束后的结算。"""

import os

import agent_runtime
import store_ops
from backend import runtime
from backend.execution import job_queue
from backend.scheduler import reconcile


def cancel_agent_jobs(task_id, runs, reason="", move_to=""):
    """切断或取消执行。卡片由这里统一登记，页面只负责显示。

    每条执行的结果：
      cancelling  后台还没停，卡片记「切断中」；后台确认停下后由统一结算改成已切断，需要移动的这时才移动
      cancelled   没有在跑（含还没启动），卡片已记为取消
      finished    要切断时其实已经做完（unsettled），立即按正常流程结算，不算切断，也不移动任务
      kept        此前已结算并做出了成品，只取消卡片，不删文件

    全程持有 JOB_START_LOCK：正在启动的执行要么已经登记、这里一定找得到，要么随后的最后确认会发现已被切断。
    """
    job_queue._ensure_runtime_initialized()
    if not task_id or not isinstance(runs, list) or len(runs) > 100:
        raise ValueError("需要指定任务和要取消的执行记录。")
    is_manual_stop = str(reason or "").strip() == "manual_stop"
    with runtime.JOB_START_LOCK:
        with runtime.RUNTIME_LOCK:
            selected, unsettled, idle_logs = _select_jobs(task_id, runs, is_manual_stop)
            live = {job_id for job_id, job in selected.items() if _is_live(job)}
            finished = {job_id for job_id, job in selected.items() if job["status"] in ("completed", "failed") and job_id in unsettled}
            kept = {job_id for job_id, job in selected.items() if job_id not in finished and _has_delivery(job)}
            log_ids = {job_id: job.get("logId") or unsettled.get(job_id) or "" for job_id, job in selected.items()}
        _stop_on_card(task_id, "manual_stop" if is_manual_stop else "", move_to,
                      stopping=[log_ids[j] for j in live],
                      cancel=idle_logs + [log_ids[j] for j in selected if j not in live | finished],
                      keep_output=[log_ids[j] for j in kept])
        outcomes, events = [], []
        with runtime.RUNTIME_LOCK:
            for job_id, job in selected.items():
                # 登记卡片的这一小段时间里刚好做完：按正常流程结算
                if job_id in live and not _is_live(job) and job["status"] != "cancelled":
                    finished.add(job_id)
                if job_id in finished or job_id in kept:
                    outcomes.append({"jobId": job_id, "logId": log_ids[job_id], "status": "finished" if job_id in finished else "kept"})
                    continue
                if job["status"] != "cancelled" or job.get("cleanupError"):
                    if is_manual_stop:
                        job.update(cancelReason="manual_stop", cancelSummary="负责人手动切断本轮执行")
                    event = runtime._job_cancel_events.get(job_id)
                    if event is not None:
                        job.update(status="cancelling", liveStage="正在切断执行并清理本轮产出…", updatedAt=runtime._now_ms())
                        event.set()
                        events.append(event)
                    else:
                        job_queue._settle_cancelled_job(job)
                outcomes.append({"jobId": job_id, "logId": log_ids[job_id], "status": job["status"],
                                 "cleanupError": job.get("cleanupError", "")})
            job_queue._save_jobs_locked()
    outcomes += [{"jobId": "", "logId": log_id, "status": "cancelled", "cleanupError": ""} for log_id in idle_logs]
    for event in events:
        agent_runtime.trigger_execution_cancel(event)
    if finished:
        try:
            reconcile.reconcile_jobs_once(include_ids=finished)
        except Exception as exc:
            print(f"[结算失败] 任务 {task_id}：{exc}，稍后由定时巡检重试")
    return outcomes


def _is_live(job):
    return job["status"] in ("running", "cancelling") and job["jobId"] in runtime._job_cancel_events


def _has_delivery(job):
    result = job.get("result") or {}
    return job["status"] == "completed" and bool(result.get("showcaseFiles") or not result.get("approvalRequest"))


def _select_jobs(task_id, runs, is_manual_stop):
    """找出要切断的后台任务：页面点名的，加上这个任务其余还在跑的。没有后台任务的执行记录单独列出。"""
    selected, unsettled, idle_logs = {}, {}, []
    for ref in runs:
        if not isinstance(ref, dict):
            raise ValueError("无效的执行记录。")
        job_id = str(ref.get("jobId") or "")
        log_id = str(ref.get("logId") or "")
        job = runtime._jobs_store.get(job_id) if job_id else next((
            j for j in runtime._jobs_store.values() if log_id and j.get("logId") == log_id
            and j.get("taskId") == task_id and runtime._job_is_mine(j)
        ), None)
        if job is not None and not runtime._job_is_mine(job):
            job = None
        if not job:
            if job_id:
                raise ValueError("找不到要取消的后台执行，任务状态尚未变更。" if is_manual_stop else "找不到要取消的后台执行，任务尚未移动。")
            if log_id:
                idle_logs.append(log_id)
            continue
        if job.get("taskId") != task_id:
            raise ValueError("执行记录不属于此任务。")
        selected[job["jobId"]] = job
        if is_manual_stop or ref.get("unsettled"):
            unsettled[job["jobId"]] = log_id
    for job_id, job in runtime._jobs_store.items():
        if job.get("taskId") == task_id and job.get("status") in ("running", "cancelling") and runtime._job_is_mine(job):
            selected[job_id] = job
    return selected, unsettled, idle_logs


def _stop_on_card(task_id, mode, move_to, stopping, cancel, keep_output):
    try:
        store_ops.run("requestRunStop", {
            "taskId": task_id, "mode": mode, "moveTo": str(move_to or ""),
            "stoppingIds": stopping, "cancelIds": cancel, "keepOutputIds": keep_output,
        })
    except store_ops.StoreOpError as exc:
        raise ValueError(f"切断没有登记成功，后台仍在执行，请重试：{exc}") from exc


def reject_round_extension(task_id, job_id, note=""):
    job_queue._ensure_runtime_initialized()
    with runtime.RUNTIME_LOCK:
        job = runtime._jobs_store.get(job_id)
        if not job or job["taskId"] != task_id or not runtime._job_is_mine(job):
            raise ValueError("找不到本任务的追加轮次审批。")
        if job.get("roundExtensionRejected"):
            return
        if not job_queue._pending_rounds(job):
            raise ValueError("该追加轮次申请已处理。")
        output = job_queue._round_output_dir(job)
        for entry in agent_runtime.list_sandbox_files(os.path.join(output, agent_runtime.SHOWCASE_DIR)):
            agent_runtime.retain_unfinished_file(output, entry["path"])
        end = runtime._now_ms()
        job.update(status="failed", endedAt=end, updatedAt=end, liveStage="追加轮次已驳回",
                   error="负责人已驳回追加轮次申请。", roundExtensionRejected=True, roundDecisionNote=note[:1500])
        job["result"].update(approvalRequest=None, roundExtensionRounds=0,
                             errorReport=agent_runtime.delivery_error(job["error"]))
        job_queue._save_jobs_locked()
        job_queue._remove_round_checkpoint(job_id)
