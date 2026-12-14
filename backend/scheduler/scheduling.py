"""各账号的调度循环。"""

import time

import accounts
import state_store
from backend import runtime
from backend.scheduler import dispatch
from backend.scheduler import reconcile
from backend.workspace import member_trash

MEMBER_TRASH_SWEEP_INTERVAL_S = 3600


def scheduler_tick(sweep=False, sweep_trash=False):
    """为每个账号巡检一次定时任务并结算后台任务；各账号只读写自己的数据库。"""
    for acct in accounts.all_accounts():
        try:
            with accounts.use(acct):
                if not state_store.is_initialized():
                    continue
                dispatch.check_due_scheduled_tasks_once()
                reconcile.reconcile_jobs_once()
                dispatch.check_quality_follow_ups_once()
                dispatch.check_auto_workflow_once()
                if sweep:
                    reconcile.sweep_running_logs()
                if sweep_trash:
                    member_trash.sweep()
        except Exception as exc:
            print(f"[定时调度器异常] 账号 {acct.name}：{exc}")


def scheduler_daemon_loop():
    """后台守护线程：只要 server.py 窗口开着，每 2 秒巡检定时任务并结算后台任务。"""
    last_sweep = 0.0
    last_trash_sweep = 0.0
    while True:
        sweep = time.time() - last_sweep >= reconcile.ORPHAN_SWEEP_INTERVAL_S
        if sweep:
            last_sweep = time.time()
        sweep_trash = time.time() - last_trash_sweep >= MEMBER_TRASH_SWEEP_INTERVAL_S
        if sweep_trash:
            last_trash_sweep = time.time()
        scheduler_tick(sweep=sweep, sweep_trash=sweep_trash)
        runtime._reconcile_wakeup.wait(2)
        runtime._reconcile_wakeup.clear()
