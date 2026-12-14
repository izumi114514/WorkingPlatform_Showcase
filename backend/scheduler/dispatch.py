"""定时、自动工作流、质检的候选扫描与派发。

扫描只挑出「可能该启动」的任务；是否启动、转审批还是提醒真人，统一由启动关口
（launch-gate.js openRun）按最新数据决定，并在同一次保存里写到卡片上。
"""

import datetime

import state_store
import store_ops
from backend import provider_config
from backend import runtime
from backend.execution import job_queue
from backend.execution import worker


# 等待上期结束时，数据库和后台忙碌列表都没变化就不用每两秒再启动一次 Node。
_blocked_cycles = {}


def _scheduled_slot_logged(task, slot):
    return any(isinstance(log, dict) and log.get("scheduledSlot") == slot for log in (task.get("executionLogs") or []))


def _busy_task_ids_locked():
    """后台还在执行，或在等负责人决定是否追加轮次的任务。"""
    return {j.get("taskId") for j in runtime._jobs_store.values() if j.get("taskId") and runtime._job_is_mine(j)
            and (j.get("status") in ("running", "cancelling") or job_queue._pending_rounds(j))}


def check_due_scheduled_tasks_once(now=None, dry_run=False):
    """检查到点的单次/周期任务并派发。任务数据直接读取本地数据库里的正本。"""
    job_queue._ensure_runtime_initialized()
    dt = now if isinstance(now, datetime.datetime) else datetime.datetime.now()
    now_ms = int(dt.timestamp() * 1000)
    revision = state_store.revision()
    tasks = state_store.list_tasks()
    templates = state_store.get_collection("workbench_task_templates_v1", []) or []
    # 这里只按持久化的唤醒时间筛候选。日历、期号、旧卡接续和排队均由共享业务层计算。
    wake = any(isinstance(t, dict) and (t.get("runRequestedAt") or
               (t.get("autoRunEnabled") and (t.get("nextRunAt") or 0) <= now_ms)) for t in templates)
    wake = wake or any((
        (t.get("schedule") or {}).get("type") == "recurring" and not t.get("cycleClosed")
        and not t.get("isGroup") and t.get("status") not in ("archived", "deleted")) for t in tasks)
    with runtime.RUNTIME_LOCK:
        busy = _busy_task_ids_locked()
    due_entries = []
    key = state_store.db_path()
    signature = (revision, frozenset(busy))
    pending = any(t.get("cyclePending") for t in tasks)
    if wake or (pending and (dry_run or _blocked_cycles.get(key) != signature)):
        due_entries = store_ops.run("prepareCycles", {
            "now": now_ms, "busyIds": list(busy), "dryRun": dry_run,
        }) or []
        if not dry_run:
            if not due_entries and pending:
                _blocked_cycles[key] = signature
            else:
                _blocked_cycles.pop(key, None)
    with runtime.RUNTIME_LOCK:
        for task in tasks:
            sched = task.get("schedule") or {}
            tid = task.get("id")
            if sched.get("type") != "once" or not tid or tid in busy or task.get("cycleClosed"):
                continue
            if task.get("status") != "todo" or (task.get("approval") or {}).get("status") == "pending":
                continue
            run_at = int(sched.get("runAt") or 0)
            if sched.get("lastTriggeredAt") or not 0 < run_at <= now_ms:
                continue
            slot = str(run_at)
            if not _scheduled_slot_logged(task, slot) and not job_queue._existing_job_locked(tid, scheduled_slot=slot):
                due_entries.append({"taskId": tid, "slot": slot})

    if dry_run or not due_entries:
        return due_entries

    return _dispatch_all("schedule", due_entries)


def check_auto_workflow_once():
    """自动工作流：任务组上一步完成后，由本地服务接着执行下一步。
    出错、等待审批、下一步需要人处理时不派发，留在「待继续」等人。"""
    job_queue._ensure_runtime_initialized()
    candidates = [t for t in state_store.list_tasks()
                  if isinstance(t, dict) and t.get("isGroup") and t.get("autoWorkflow")
                  and t.get("awaitingNextStep") and t.get("status") == "in_progress"]
    if not candidates:
        return []
    return _dispatch_all("auto_workflow", store_ops.run("listAutoWorkflowDue") or [])


def check_quality_follow_ups_once():
    """AI 质检的后续：质检没通过时带着意见自动重做，或按负责人要求只重新质检。"""
    job_queue._ensure_runtime_initialized()
    if not any(isinstance(t, dict) and t.get("qualityFollowUp") for t in state_store.list_tasks()):
        return []
    return _dispatch_all("quality", store_ops.run("listQualityFollowUps") or [])


def _dispatch_all(kind, entries):
    """逐个送进启动关口。返回启动了的后台任务，以及转审批、提醒真人或没起来的处理结果。"""
    if not entries:
        return []
    dotenv = runtime.load_dotenv()
    providers_snap = provider_config.store_providers()
    handled = []
    for entry in entries:
        try:
            handled.append(_dispatch(kind, entry, dotenv, providers_snap))
        except Exception as exc:  # 一个任务出问题不影响其余任务
            print(f"[自动派发失败] 任务 {entry.get('taskId')}：{exc}")
    runtime.request_reconcile()
    return [item for item in handled if item]


def _dispatch(kind, entry, dotenv, providers_snap):
    with runtime.RUNTIME_LOCK:
        if entry["taskId"] in _busy_task_ids_locked():
            return None
    opened = store_ops.run("openRun", {**entry, "kind": kind})
    action = opened.get("action")
    if action == "skip":
        return None
    name = f"「{opened.get('title')}」"
    if action != "run":
        notes = {"remind": "需要真人处理，已更新到卡片", "approval": "执行人权限为「向我申请」，已转为等待审批",
                 "error": f"没有启动：{opened.get('error')}"}
        print(f"[{opened['label']}] {name}{notes[action]}")
        return opened
    request = opened["request"]
    if not request.get("dashscopeUrl"):
        request["dashscopeUrl"] = (providers_snap.get(request.get("provider")) or {}).get("dashscopeUrl") or ""
    slot = entry.get("slot", "")
    try:
        print(f"[{opened['label']}] {name}")
        return worker.launch_background_agent_job(request, dotenv, trigger_source=kind, scheduled_slot=slot,
                                                  fallback_providers=providers_snap)
    except worker.LaunchRefused as exc:
        print(f"[{opened['label']}] {name}{exc}")
        return None
    except Exception as exc:
        error = f"{opened['label']}失败：{exc}"
        print(f"[{opened['label']}] {name}{error}")
        return job_queue.record_failed_launch(
            {"id": entry["taskId"], "title": opened.get("title")}, opened["member"], trigger_source=kind, scheduled_slot=slot,
            model=opened["model"], provider=request.get("provider") or "", error_msg=error, log_id=opened["logId"])
