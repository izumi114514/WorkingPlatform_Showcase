import datetime
import json
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from backend import provider_config
from backend import runtime as service_runtime
from backend.execution import cancellation
from backend.execution import job_queue
from backend.execution import worker
from backend.scheduler import dispatch
from backend.scheduler import reconcile
from backend.workspace import media_assets
import store_ops
import state_store
from agent_runtime import review_with_agy_cli

AI_MEMBER = {"id": "local", "name": "本地配音", "type": "ai", "modelMode": "local_tts",
             "permissionLevel": "full_in_sandbox", "workspaceDir": "local_voice"}


class DispatchTests(unittest.TestCase):
    def setUp(self):
        patches = ExitStack()
        self.addCleanup(patches.close)
        temp = patches.enter_context(tempfile.TemporaryDirectory())
        root = Path(temp) / "workspaces"
        runtime = root / ".runtime"
        self.runtime = runtime
        self.jobs_file = runtime / "jobs.json"
        patches.enter_context(patch.multiple(
            service_runtime, WORKSPACES_ROOT=str(root), RUNTIME_DIR=str(runtime), JOBS_FILE=str(self.jobs_file),
            _jobs_store={}, _job_cancel_events={}, _runtime_initialized=True,
        ))
        patches.enter_context(patch.object(service_runtime, "load_dotenv", return_value={}))
        state_store.init(str(runtime / "workbench.db"))
        self.addCleanup(lambda: state_store._conn.close())
        # 后台线程不真正启动模型
        self.thread = Mock()
        patches.enter_context(patch.object(worker, "threading", SimpleNamespace(
            Thread=self.thread, Event=threading.Event, get_ident=threading.get_ident)))
        self.now = datetime.datetime.now()

    def install_schedule(self, member=None, *, recurring=False, **fields):
        schedule = (
            {"type": "recurring", "frequency": "daily", "hour": 0, "minute": 0}
            if recurring else {"type": "once", "runAt": int(self.now.timestamp() * 1000) - 1000}
        )
        task = {"id": "scheduled", "title": "调度样例", "status": "todo", "schedule": schedule,
                "assigneeId": (member or {}).get("id"), "executionLogs": [], "createdAt": 1,
                "numberingRule": "delivery", **fields}
        state_store.commit(
            collections=[{"key": provider_config.MEMBERS_KEY, "value": json.dumps([member] if member else []),
                          "baseVersion": 0},
                         {"key": "workbench_error_test_injected_v1", "value": "1", "baseVersion": 0}],
            tasks=[{"id": "scheduled", "data": task, "baseVersion": 0}],
        )

    def card(self, task_id="scheduled"):
        return state_store.get_task(task_id)[0]

    def finish_job(self, job_id, **result):
        with service_runtime.RUNTIME_LOCK:
            job = service_runtime._jobs_store[job_id]
            job.update(status="completed", endedAt=service_runtime._now_ms() + 1, updatedAt=service_runtime._now_ms() + 1,
                       result={"ok": True, "text": "成品", "files": ["结果展示/a.wav"], "toolSteps": [],
                               "agentUsed": True, "workspaceDir": "local_voice", "folderName": job["folderName"],
                               **result})

    def test_manual_replay_reuses_job_and_approval_is_a_distinct_request(self):
        request = {
            "task": {"id": "task", "title": "fixture"}, "logId": "log",
            "member": {"id": "local", "modelMode": "local_tts"},
        }
        state_store.commit(tasks=[{"id": "task", "baseVersion": 0, "data": {
            "id": "task", "title": "fixture", "status": "in_progress", "executionLogs": [{"id": "log", "status": "running"}]}}])
        gate = threading.Barrier(2)

        def submit():
            gate.wait(timeout=5)
            return worker.launch_background_agent_job(request, {})

        with ThreadPoolExecutor(max_workers=2) as pool:
            submissions = [pool.submit(submit), pool.submit(submit)]
            first, replay = [submission.result(timeout=5) for submission in submissions]
        approval_request = {**request, "approvalGranted": True, "approvalRequestId": "review-1"}
        approved = worker.launch_background_agent_job(approval_request, {})
        approval_replay = worker.launch_background_agent_job(approval_request, {})

        self.assertEqual(replay["jobId"], first["jobId"])
        self.assertNotEqual(approved["jobId"], first["jobId"])
        self.assertEqual(approval_replay["jobId"], approved["jobId"])
        self.assertEqual(self.thread.call_count, 2)
        job_queue.init_runtime_state(mark_stale_running=True)
        self.assertEqual(worker.launch_background_agent_job(approval_request, {})["jobId"], approved["jobId"])

    def test_scheduled_run_is_logged_on_the_card_and_never_dispatched_twice(self):
        self.install_schedule(AI_MEMBER)
        job, = dispatch.check_due_scheduled_tasks_once(self.now)
        log = self.card()["executionLogs"][0]
        self.assertEqual((log["id"], log["status"]), (job["logId"], "running"))
        self.assertEqual((job["roundNumber"], job["stepNumber"]), (log["roundNumber"], log["stepNumber"]))
        self.assertTrue(self.card()["schedule"]["lastTriggeredAt"])
        self.assertEqual(log["scheduledSlot"], job["scheduledSlot"])
        job_queue.init_runtime_state()
        self.assertEqual(dispatch.check_due_scheduled_tasks_once(self.now), [])

    def stop_after_finish(self, reason="manual_stop", unsettled=True, status="completed", plan=None, member=AI_MEMBER, **result):
        """后台已执行完、卡片还显示执行中时切断或移动任务。"""
        self.install_schedule(member)
        job, = dispatch.check_due_scheduled_tasks_once(self.now)
        if plan:
            card, version = state_store.get_task("scheduled")
            card["executionLogs"][0]["qualityPlan"] = plan
            state_store.commit(tasks=[{"id": "scheduled", "data": card, "baseVersion": version}])
        self.finish_job(job["jobId"], **result)
        service_runtime._jobs_store[job["jobId"]]["status"] = status
        outcome, = cancellation.cancel_agent_jobs(
            "scheduled", [{"jobId": job["jobId"], "logId": job["logId"], "unsettled": unsettled}], reason)
        return outcome, self.card()

    def test_stop_after_finish_follows_the_normal_settlement(self):
        outcome, card = self.stop_after_finish()
        self.assertEqual((outcome["status"], card["status"]), ("finished", "awaiting_review"))
        self.assertEqual(card["executionLogs"][0]["status"], "completed")

    def test_moving_after_finish_also_settles_first(self):
        outcome, card = self.stop_after_finish(reason="")
        self.assertEqual((outcome["status"], card["status"]), ("finished", "awaiting_review"))

    def test_stop_after_finish_keeps_a_failed_quality_check(self):
        _, card = self.stop_after_finish(plan={"memberId": "c", "onFail": "report"},
                                         qualityCheck={"status": "failed", "summary": "字数不足"})
        self.assertEqual((card["status"], card["errorReport"]["source"]), ("in_progress", "quality"))

    def test_stop_after_finish_without_a_verdict_is_not_a_delivery(self):
        _, card = self.stop_after_finish(plan={"memberId": "c", "onFail": "report"})
        self.assertEqual((card["status"], card["errorReport"]["status"]), ("in_progress", "open"))

    def test_stop_after_finish_keeps_the_approval_request(self):
        _, card = self.stop_after_finish(approvalRequest={"title": "要覆盖文件", "reason": "已有同名文件"})
        self.assertEqual((card["status"], card["approval"]["status"]), ("in_progress", "pending"))

    def test_stop_after_finish_keeps_the_error_report(self):
        outcome, card = self.stop_after_finish(status="failed", errorReport={"title": "缺资料", "reason": "没有原稿"})
        self.assertEqual((outcome["status"], card["errorReport"]["title"]), ("finished", "缺资料"))

    def test_stop_after_finish_keeps_published_subtasks(self):
        manager = {**AI_MEMBER, "rank": "manager", "publishPermission": "auto_create"}
        _, card = self.stop_after_finish(member=manager, publishedTasks=[{"title": "写配音稿"}])
        subs = [task["title"] for task in state_store.list_tasks() if task.get("parentTaskId") == "scheduled"]
        self.assertEqual((card["status"], card["awaitingSubtasks"], subs), ("in_progress", True, ["写配音稿"]))

    def test_moving_a_settled_run_keeps_its_files(self):
        outcome, _ = self.stop_after_finish(reason="", unsettled=False)
        self.assertEqual(outcome["status"], "kept")

    def test_page_run_needs_a_saved_log(self):
        self.install_schedule(AI_MEMBER, executionLogs=[{"id": "saved", "status": "running", "executorType": "ai", "backendSubmissionAt": 1}])
        request = {"task": {"id": "scheduled"}, "logId": "saved", "member": AI_MEMBER}
        for bad in ({**request, "logId": "lost"}, {**request, "logId": ""}, {**request, "task": {"id": "gone"}}):
            with self.assertRaises(worker.LaunchRefused):
                worker.launch_background_agent_job(bad, {}, from_page=True)
        self.thread.assert_not_called()
        self.assertEqual(worker.launch_background_agent_job(request, {}, from_page=True)["status"], "running")

    def assert_stale_scan_is_ignored(self, member, **change):
        """扫描到期之后、派发之前卡片有了变化：不启动、不记录，也不移动卡片。"""
        self.install_schedule(member)
        entry, = dispatch.check_due_scheduled_tasks_once(self.now, dry_run=True)
        card, version = state_store.get_task("scheduled")
        card.update(change)
        state_store.commit(tasks=[{"id": "scheduled", "data": card, "baseVersion": version}])
        self.assertIsNone(dispatch._dispatch("schedule", entry, {}, provider_config.store_providers()))
        reconcile.reconcile_jobs_once()
        self.assertEqual(self.card()["status"], card["status"])
        self.assertEqual(len(self.card()["executionLogs"]), len(card["executionLogs"]))
        self.assertEqual(service_runtime._jobs_store, {})
        self.thread.assert_not_called()

    def test_manual_start_after_the_scan_wins(self):
        self.assert_stale_scan_is_ignored(AI_MEMBER, status="in_progress", executionLogs=[
            {"id": "manual", "status": "running", "executorType": "ai", "startedAt": service_runtime._now_ms()}])

    def test_cancelled_plan_is_not_dispatched(self):
        self.assert_stale_scan_is_ignored(AI_MEMBER, schedule=None)

    def test_cancelled_plan_does_not_request_approval(self):
        self.assert_stale_scan_is_ignored({**AI_MEMBER, "permissionLevel": "ask_all"}, schedule=None)

    def test_cancelled_plan_does_not_remind_people(self):
        self.assert_stale_scan_is_ignored(None, schedule=None)

    def test_reassigned_task_runs_with_the_new_member(self):
        other = {**AI_MEMBER, "id": "other", "name": "另一位"}
        self.install_schedule(AI_MEMBER)
        entry, = dispatch.check_due_scheduled_tasks_once(self.now, dry_run=True)
        members = state_store.snapshot()["collections"][provider_config.MEMBERS_KEY]
        card, version = state_store.get_task("scheduled")
        state_store.commit(
            collections=[{"key": provider_config.MEMBERS_KEY, "value": json.dumps([AI_MEMBER, other]), "baseVersion": members["version"]}],
            tasks=[{"id": "scheduled", "data": {**card, "assigneeId": "other"}, "baseVersion": version}])
        job = dispatch._dispatch("schedule", entry, {}, provider_config.store_providers())
        self.assertEqual(job["memberId"], "other")
        self.assertEqual(self.card()["executionLogs"][0]["executorName"], "另一位")

    def set_members(self, *members):
        version = state_store.snapshot()["collections"][provider_config.MEMBERS_KEY]["version"]
        state_store.commit(collections=[{"key": provider_config.MEMBERS_KEY, "value": json.dumps(members), "baseVersion": version}])

    def edit_card(self, **fields):
        card, version = state_store.get_task("scheduled")
        state_store.commit(tasks=[{"id": "scheduled", "data": {**card, **fields}, "baseVersion": version}])

    def test_permission_changed_before_opening_asks_for_approval(self):
        self.install_schedule(AI_MEMBER)
        real = store_ops.run

        def run(op, args=None, **kwargs):
            if op == "openRun":
                self.set_members({**AI_MEMBER, "permissionLevel": "ask_all"})
            return real(op, args, **kwargs)

        with patch.object(store_ops, "run", side_effect=run):
            opened, = dispatch.check_due_scheduled_tasks_once(self.now)
        self.thread.assert_not_called()
        card = self.card()
        self.assertEqual((opened["action"], card["approval"]["status"], card["executionLogs"][0]["status"]),
                         ("approval", "pending", "awaiting_approval"))
        self.assertTrue(card["schedule"]["lastTriggeredAt"])

    def test_person_is_reminded_in_one_write_and_reassigning_first_runs_the_ai(self):
        person = {"id": "me", "name": "真人", "type": "human"}
        self.install_schedule(person)
        self.set_members(person, AI_MEMBER)
        entry, = dispatch.check_due_scheduled_tasks_once(self.now, dry_run=True)
        self.edit_card(assigneeId="local")  # 扫描之后、处理之前换成 AI
        job = dispatch._dispatch("schedule", entry, {}, {})
        self.assertEqual((job["memberId"], self.card()["executionLogs"][0]["executorName"]), ("local", "本地配音"))

        self.edit_card(assigneeId="me", status="todo", executionLogs=[],
                       schedule={"type": "once", "runAt": int(self.now.timestamp() * 1000) - 900})
        service_runtime._jobs_store.clear()
        opened, = dispatch.check_due_scheduled_tasks_once(self.now)
        card = self.card()
        self.assertEqual((opened["action"], card["status"], card["executionLogs"][0]["executorType"]), ("remind", "in_progress", "human"))
        self.assertEqual(service_runtime._jobs_store, {})  # 名额和提醒一次写完，不再留一条待落卡的后台记录

    def test_old_reminder_is_dropped_when_the_member_changed(self):
        """升级前留下的「提醒真人」记录，落卡前换成了 AI：作废，当天名额还在。"""
        self.install_schedule(AI_MEMBER)
        now = service_runtime._now_ms()
        slot = str(self.card()["schedule"]["runAt"])
        service_runtime._jobs_store["old"] = {
            "jobId": "old", "taskId": "scheduled", "logId": "", "status": "completed", "triggerSource": "schedule", "scheduledSlot": slot,
            "startedAt": now, "endedAt": now, "updatedAt": now, "reconciledAt": 0, "memberId": "me", "result": {"humanNotice": True}}
        reconcile.reconcile_jobs_once()
        self.assertEqual((self.card()["status"], self.card()["executionLogs"]), ("todo", []))

    def test_stop_before_the_job_is_registered_prevents_the_launch(self):
        self.install_schedule(AI_MEMBER)
        real = worker.launch_background_agent_job

        def stop_first(request, *args, **kwargs):
            outcome, = cancellation.cancel_agent_jobs("scheduled", [{"jobId": "", "logId": request["logId"], "unsettled": True}], "manual_stop")
            self.assertEqual(outcome["status"], "cancelled")
            return real(request, *args, **kwargs)

        with patch.object(worker, "launch_background_agent_job", side_effect=stop_first):
            self.assertEqual(dispatch.check_due_scheduled_tasks_once(self.now), [])
        self.thread.assert_not_called()
        log = self.card()["executionLogs"][0]
        self.assertEqual((log["status"], log["cancelledBy"], service_runtime._jobs_store), ("cancelled", "manual_stop", {}))

    def test_stop_and_launch_at_the_same_moment_never_leave_a_hidden_run(self):
        self.install_schedule(AI_MEMBER, status="in_progress", executionLogs=[
            {"id": "log", "status": "running", "executorType": "ai", "backendSubmissionAt": 1}])
        request = {"task": {"id": "scheduled", "title": "x"}, "logId": "log", "member": AI_MEMBER}

        def launch():
            try:
                return worker.launch_background_agent_job(request, {}, from_page=True)
            except worker.LaunchRefused:
                return None

        with ThreadPoolExecutor(max_workers=2) as pool:
            started = pool.submit(launch)
            stopped = pool.submit(cancellation.cancel_agent_jobs, "scheduled", [{"jobId": "", "logId": "log"}], "manual_stop")
            job, (outcome,) = started.result(timeout=20), stopped.result(timeout=20)
        log = self.card()["executionLogs"][0]
        if job:  # 启动在先：后台任务一定被找到，卡片显示切断中
            self.assertEqual((outcome["status"], log["status"], log["stopRequest"]["mode"]), ("cancelling", "running", "manual_stop"))
        else:
            self.assertEqual((outcome["status"], log["status"]), ("cancelled", "cancelled"))

    def test_moving_a_running_task_waits_for_the_job_to_stop(self):
        self.install_schedule(AI_MEMBER)
        job, = dispatch.check_due_scheduled_tasks_once(self.now)
        ref = {"jobId": job["jobId"], "logId": job["logId"], "unsettled": True}
        outcome, = cancellation.cancel_agent_jobs("scheduled", [ref], move_to="archived")
        self.assertEqual((outcome["status"], self.card()["status"]), ("cancelling", "in_progress"))
        self.thread.call_args.kwargs["target"]()  # 后台线程发现已被切断，自行收尾
        reconcile.reconcile_jobs_once()
        card = self.card()
        self.assertEqual((card["status"], card["executionLogs"][0]["status"]), ("archived", "cancelled"))
        self.assertNotIn("stopRequest", card["executionLogs"][0])

    def test_page_launch_rechecks_member_and_permission(self):
        logs = [{"id": "log", "status": "running", "executorType": "ai", "model": "local_piper", "backendSubmissionAt": 1}]
        request = {"task": {"id": "scheduled"}, "logId": "log", "member": AI_MEMBER}
        self.install_schedule(AI_MEMBER, status="in_progress", executionLogs=logs)
        self.set_members({**AI_MEMBER, "permissionLevel": "ask_all"}, {**AI_MEMBER, "id": "other"})
        with self.assertRaisesRegex(worker.LaunchRefused, "等待审批"):
            worker.launch_background_agent_job(request, {}, from_page=True)
        self.assertEqual(self.card()["approval"]["status"], "pending")
        approved = {**request, "approvalGranted": True, "approvalRequestId": "a"}
        self.edit_card(executionLogs=logs, approval=None, assigneeId="other")
        with self.assertRaisesRegex(worker.LaunchRefused, "执行人已更换"):
            worker.launch_background_agent_job(approved, {}, from_page=True)
        self.assertEqual(self.card()["executionLogs"][0]["status"], "cancelled")
        self.edit_card(executionLogs=logs, assigneeId="local")
        self.assertEqual(worker.launch_background_agent_job(approved, {}, from_page=True)["status"], "running")

    def test_scheduled_request_uses_the_manual_builder(self):
        writer = {"id": "writer", "name": "剪辑", "type": "ai", "modelMode": "text", "defaultModel": "deepseek-chat",
                  "permissionLevel": "full_project", "workspaceDir": "writer"}
        assets = [{"name": "clip_01.txt", "content": "第一段画面"}]
        self.install_schedule(writer, title="每日新闻简报", note="按新闻简报出片。", remotionMode="briefing", categoryId="cat_remotion",
                              videoPromptAssets=assets,
                              deliveryContract={"format": "video", "minDurationSec": 60, "requireWebSearch": True})
        state_store.commit(collections=[{"key": provider_config.PROVIDER_CONFIG_KEYS["deepseek"], "baseVersion": 0,
                                         "value": json.dumps({"apiKey": "test-key", "enabledModels": ["deepseek-chat"]})}])
        with patch.object(worker, "launch_background_agent_job", return_value={"jobId": "j"}) as launch:
            dispatch.check_due_scheduled_tasks_once(self.now)
        request = launch.call_args.args[0]
        log = self.card()["executionLogs"][0]
        self.assertEqual(request["logId"], log["id"])
        self.assertEqual(request["triggerType"], "schedule")
        self.assertEqual((request["model"], request["provider"]), ("deepseek-chat", "deepseek"))
        self.assertEqual([(a["name"], a["content"]) for a in request["videoPromptAssets"]], [("clip_01.txt", "第一段画面")])
        self.assertEqual(request["task"]["remotionMode"], "briefing")
        self.assertIn("【指派任务】", request["prompt"])
        self.assertIn("template='NewsBriefing'", request["prompt"])
        self.assertIn("```approval_request", request["systemInstruction"])
        self.assertEqual(media_assets.load_video_prompt_items(request)[0]["prompt"], "第一段画面")
        # 交付要求随请求带上扩展名，并写进提示词
        contract = request["task"]["deliveryContract"]
        self.assertEqual((contract["format"], contract["minCount"], contract["minDurationSec"]), ("video", 1, 60))
        self.assertIn(".mp4", contract["exts"])
        self.assertIn("交付要求（系统交付时逐项检查", request["prompt"])
        self.assertIn("时长不少于 60 秒", request["prompt"])
        self.assertIn("web_search", request["prompt"])

    def test_model_missing_from_the_pool_is_reported_like_a_manual_run(self):
        writer = {"id": "writer", "name": "剪辑", "type": "ai", "modelMode": "text", "defaultModel": "deepseek-chat",
                  "permissionLevel": "full_project", "workspaceDir": "writer"}
        self.install_schedule(writer)
        with patch.object(worker, "launch_background_agent_job") as launch:
            job, = dispatch.check_due_scheduled_tasks_once(self.now)
        launch.assert_not_called()
        self.assertEqual(job["action"], "error")
        self.assertIn("请先在「人员」中为「剪辑」绑定模型", self.card()["errorReport"]["reason"])

    def test_failed_launch_keeps_the_slot_and_reports_the_run(self):
        self.install_schedule(AI_MEMBER)
        with patch.object(job_queue, "_save_jobs_locked", side_effect=OSError("fixture write failure")):
            self.assertEqual(dispatch.check_due_scheduled_tasks_once(self.now), [])
        self.assertFalse(job_queue.list_recent_jobs())
        self.assertEqual(dispatch.check_due_scheduled_tasks_once(self.now), [])
        with patch.object(service_runtime, "_now_ms", return_value=service_runtime._now_ms() + 120000):
            reconcile.sweep_running_logs()
        card = self.card()
        self.assertEqual(card["errorReport"]["title"], "后台任务记录已丢失")
        self.assertEqual(card["executionLogs"][0]["status"], "failed")

    def test_legacy_schedule_opens_next_cycle_only_when_due_while_browser_is_closed(self):
        self.install_schedule(AI_MEMBER, recurring=True)
        job, = dispatch.check_due_scheduled_tasks_once(self.now)
        reconcile.reconcile_jobs_once()
        self.assertEqual(self.card()["executionLogs"][0]["jobId"], job["jobId"])
        self.finish_job(job["jobId"])
        reconcile.reconcile_jobs_once()
        card = self.card()
        self.assertEqual(card["status"], "awaiting_review")
        self.assertEqual(card["executionLogs"][0]["status"], "completed")
        self.assertEqual(len(state_store.list_tasks()), 1)
        self.assertIsNone(card["schedule"])
        self.assertEqual(dispatch.check_due_scheduled_tasks_once(self.now), [])
        tomorrow = self.now + datetime.timedelta(days=1)
        next_job, = dispatch.check_due_scheduled_tasks_once(tomorrow)
        nxt = self.card(next_job["taskId"])
        self.assertEqual(nxt["cycleIndex"], 2)
        self.assertEqual(nxt["sourceTemplateId"], card["sourceTemplateId"])
        self.assertIsNone(nxt["schedule"])
        self.assertEqual(dispatch.check_due_scheduled_tasks_once(tomorrow), [])
        # 结算可重复执行，不会重复交付
        reconcile.reconcile_jobs_once(include_ids=[job["jobId"]])
        self.assertEqual(len(state_store.list_tasks()), 2)

    def test_failed_settlement_is_not_marked_settled_and_retries_after_backoff(self):
        self.install_schedule(AI_MEMBER)
        job, = dispatch.check_due_scheduled_tasks_once(self.now)
        reconcile.reconcile_jobs_once()
        self.finish_job(job["jobId"])
        real_run = store_ops.run

        def failing_run(op, args=None, **kwargs):
            if op == "reconcileJobs":
                return [{"jobId": j["jobId"], "outcome": "error", "error": "fixture boom"} for j in args["jobs"]]
            return real_run(op, args, **kwargs)

        with patch.object(store_ops, "run", side_effect=failing_run):
            reconcile.reconcile_jobs_once()
        stored = service_runtime._jobs_store[job["jobId"]]
        self.assertTrue(job_queue._job_needs_reconcile(stored))
        self.assertEqual(stored["reconcileFailures"], 1)
        self.assertEqual(self.card()["executionLogs"][0]["status"], "running")

        # 退避时间没到：常规巡检先不重试
        reconcile.reconcile_jobs_once()
        self.assertEqual(self.card()["executionLogs"][0]["status"], "running")

        # 时间到了再结算一次，交付写回卡片，失败计数清掉
        with patch.object(service_runtime, "_now_ms", return_value=stored["reconcileRetryAt"] + 1):
            reconcile.reconcile_jobs_once()
        card = self.card()
        self.assertEqual(card["status"], "awaiting_review")
        self.assertEqual(card["executionLogs"][0]["status"], "completed")
        stored = service_runtime._jobs_store[job["jobId"]]
        self.assertFalse(job_queue._job_needs_reconcile(stored))
        self.assertNotIn("reconcileFailures", stored)

    def test_failed_first_settlement_survives_a_restart(self):
        self.install_schedule(AI_MEMBER)
        job, = dispatch.check_due_scheduled_tasks_once(self.now)
        self.finish_job(job["jobId"])
        self.assertFalse(self.card()["executionLogs"][0].get("jobId"))  # 卡片还没关联后台任务
        real_run = store_ops.run
        with patch.object(store_ops, "run", side_effect=lambda op, args=None, **kw: (
                [{"jobId": j["jobId"], "outcome": "error", "error": "fixture boom"} for j in args["jobs"]]
                if op == "reconcileJobs" else real_run(op, args, **kw))):
            reconcile.reconcile_jobs_once()

        # 新记录带着「未结算」记号，重启后仍待结算
        job_queue.init_runtime_state(mark_stale_running=True)
        self.assertTrue(job_queue._job_needs_reconcile(service_runtime._jobs_store[job["jobId"]]))

        # 最坏情况：旧格式记录什么记号都没有，重启时被当成升级前的记录跳过；巡检按执行记录 ID 找回并补结算
        with service_runtime.RUNTIME_LOCK:
            stored = service_runtime._jobs_store[job["jobId"]]
            for key in ("reconciledAt", "reconcileFailures", "reconcileRetryAt"):
                stored.pop(key, None)
            stored["triggerSource"] = "manual"
            job_queue._save_jobs_locked()
        job_queue.init_runtime_state(mark_stale_running=True)
        self.assertFalse(job_queue._job_needs_reconcile(service_runtime._jobs_store[job["jobId"]]))
        reconcile.sweep_running_logs()
        card = self.card()
        self.assertEqual(card["executionLogs"][0]["status"], "completed")
        self.assertEqual(card["status"], "awaiting_review")

    def test_missing_settlement_result_counts_as_failure(self):
        self.install_schedule(AI_MEMBER)
        job, = dispatch.check_due_scheduled_tasks_once(self.now)
        reconcile.reconcile_jobs_once()
        self.finish_job(job["jobId"])
        real_run = store_ops.run
        with patch.object(store_ops, "run",
                          side_effect=lambda op, args=None, **kw: [] if op == "reconcileJobs" else real_run(op, args, **kw)):
            reconcile.reconcile_jobs_once()
        self.assertTrue(job_queue._job_needs_reconcile(service_runtime._jobs_store[job["jobId"]]))

    def install_cycle_template(self):
        self.install_schedule(AI_MEMBER, schedule=None)
        at = int(self.now.timestamp() * 1000)
        tpl = {"id": "tpl1", "title": "每日检查", "assigneeId": AI_MEMBER["id"],
               "schedule": {"type": "recurring", "frequency": "daily", "hour": 0, "minute": 0},
               "autoRunEnabled": True, "lastCycleIndex": 11, "nextRunAt": at, "createdAt": 1}
        state_store.commit(collections=[{"key": "workbench_task_templates_v1", "value": json.dumps([tpl]),
                                         "baseVersion": 0}], tasks=[])
        return at

    def test_cycle_commit_before_dispatch_restart_and_queue_release(self):
        at = self.install_cycle_template()
        version = state_store.revision()
        self.assertEqual(len(dispatch.check_due_scheduled_tasks_once(self.now, dry_run=True)), 1)
        self.assertEqual(state_store.revision(), version)
        entry, = store_ops.run("prepareCycles", {"now": at})
        task = self.card(entry["taskId"])
        self.assertTrue(task["cyclePending"])
        self.assertEqual(task["cycleIndex"], 12)
        self.assertEqual(task["plannedAt"], at)
        # 已生成卡片，尚未登记执行日志时中断。重启后复用原卡。
        job_queue.init_runtime_state()
        job, = dispatch.check_due_scheduled_tasks_once(self.now)
        self.assertEqual(job["taskId"], task["id"])
        self.assertFalse(self.card(task["id"])["cyclePending"])
        tomorrow = self.now + datetime.timedelta(days=1)
        self.assertEqual(dispatch.check_due_scheduled_tasks_once(tomorrow), [])
        queued, = [t for t in state_store.list_tasks() if t.get("cyclePending")]
        self.assertEqual(queued["cycleIndex"], 13)
        self.finish_job(job["jobId"])
        reconcile.reconcile_jobs_once()
        later, = dispatch.check_due_scheduled_tasks_once(tomorrow)
        self.assertEqual(later["taskId"], queued["id"])
        self.assertEqual(dispatch.check_due_scheduled_tasks_once(tomorrow), [])
        self.assertEqual(len([t for t in state_store.list_tasks() if t.get("sourceTemplateId")]), 2)

    def test_concurrent_template_scans_create_and_launch_only_once(self):
        self.install_cycle_template()
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(lambda _: dispatch.check_due_scheduled_tasks_once(self.now), range(2)))
        self.assertEqual(sum(map(len, results)), 1)
        tasks = [t for t in state_store.list_tasks() if t.get("sourceTemplateId")]
        self.assertEqual(len(tasks), 1)
        self.assertEqual(len(tasks[0]["executionLogs"]), 1)
        self.assertEqual(state_store.get_collection("workbench_task_templates_v1")[0]["lastCycleIndex"], 12)

    def test_recurring_approval_waits_across_a_later_slot(self):
        self.install_schedule({**AI_MEMBER, "permissionLevel": "ask_all"}, recurring=True)
        accepted, = dispatch.check_due_scheduled_tasks_once(self.now)
        self.assertEqual(accepted["action"], "approval")
        self.assertEqual(self.card()["approval"]["status"], "pending")
        job_queue.init_runtime_state()
        self.assertEqual(dispatch.check_due_scheduled_tasks_once(self.now + datetime.timedelta(days=1)), [])
        queued, = [t for t in state_store.list_tasks() if t.get("cyclePending")]
        self.assertEqual(queued["cycleIndex"], 2)
        self.assertEqual(self.card()["approval"]["status"], "pending")

    def test_unreadable_jobs_file_is_kept_aside(self):
        self.runtime.mkdir(parents=True, exist_ok=True)
        self.jobs_file.write_text("{broken", encoding="utf-8")
        job_queue.init_runtime_state()
        backups = list(self.runtime.glob("jobs.json.corrupt-*"))
        self.assertEqual(len(backups), 1)
        self.assertEqual(backups[0].read_text(encoding="utf-8"), "{broken")

    def test_agy_supervisor_review_uses_isolated_plan_mode(self):
        reply = '{"decision":"approve","note":"项目内说明完整"}'
        with patch("agent.channel_agy.resolve_agy_cli_binary", return_value="agy-fixture.exe"), patch(
            "agent.channel_agy._run_agy_subprocess",
            return_value=SimpleNamespace(returncode=0, stdout=json.dumps({"response": reply})),
        ) as run:
            self.assertEqual(review_with_agy_cli("agy:gemini-fixture", "", "评议审批"), reply)
            args, kwargs = run.call_args
            command = args[0]
            self.assertEqual(command[command.index("--mode") + 1], "plan")
            self.assertIn("--sandbox", command)
            self.assertNotEqual(Path(kwargs["cwd"]).resolve(), Path.cwd().resolve())


class StateStoreTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        state_store.init(str(Path(temp.name) / "workbench.db"))
        self.addCleanup(lambda: state_store._conn.close())

    def test_stale_version_is_rejected_and_changes_feed_reports_writes(self):
        first = state_store.commit(tasks=[{"id": "a", "data": {"id": "a", "title": "一"}, "baseVersion": 0}])
        rev = first["revision"]
        state_store.commit(tasks=[{"id": "a", "data": {"id": "a", "title": "二"}, "baseVersion": 1}])
        with self.assertRaises(state_store.Conflict) as ctx:
            state_store.commit(tasks=[{"id": "a", "data": {"id": "a", "title": "旧页面"}, "baseVersion": 1}])
        self.assertEqual(ctx.exception.conflicts[0]["data"]["title"], "二")
        changes = state_store.changes_since(rev)
        self.assertEqual([t["data"]["title"] for t in changes["tasks"]], ["二"])
        state_store.commit(tasks=[{"id": "a", "data": None, "baseVersion": 2}])
        self.assertEqual(state_store.changes_since(rev)["removedTasks"][0]["id"], "a")
        self.assertEqual(state_store.snapshot()["tasks"], [])

    def test_first_browser_with_tasks_is_imported_even_after_an_empty_one(self):
        # 空浏览器先连上：只初始化，不占用导入名额
        state_store.import_legacy({}, [])
        state_store.commit(
            collections=[{"key": "workbench_members_v1", "value": "[\"seed\"]", "baseVersion": 0}],
            tasks=[{"id": "test-card", "data": {"id": "test-card"}, "baseVersion": 0}],
        )
        self.assertIsNotNone(state_store.import_legacy(
            {"workbench_members_v1": "[\"real\"]"}, [{"id": "t", "title": "旧"}]))
        self.assertIsNone(state_store.import_legacy({}, [{"id": "x"}]))
        snap = state_store.snapshot()
        self.assertEqual([t["data"]["id"] for t in snap["tasks"]], ["t", "test-card"])
        self.assertEqual(snap["collections"]["workbench_members_v1"]["value"], "[\"real\"]")


if __name__ == "__main__":
    unittest.main()
