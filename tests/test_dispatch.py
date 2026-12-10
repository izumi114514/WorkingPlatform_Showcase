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

import server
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
            server, WORKSPACES_ROOT=str(root), RUNTIME_DIR=str(runtime), JOBS_FILE=str(self.jobs_file),
            _jobs_store={}, _job_cancel_events={}, _runtime_initialized=True,
        ))
        patches.enter_context(patch.object(server, "load_dotenv", return_value={}))
        state_store.init(str(runtime / "workbench.db"))
        self.addCleanup(lambda: state_store._conn.close())
        # 后台线程不真正启动模型
        self.thread = Mock()
        patches.enter_context(patch.object(server, "threading", SimpleNamespace(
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
            collections=[{"key": server.MEMBERS_KEY, "value": json.dumps([member] if member else []),
                          "baseVersion": 0},
                         {"key": "workbench_error_test_injected_v1", "value": "1", "baseVersion": 0}],
            tasks=[{"id": "scheduled", "data": task, "baseVersion": 0}],
        )

    def card(self, task_id="scheduled"):
        return state_store.get_task(task_id)[0]

    def finish_job(self, job_id, **result):
        with server.RUNTIME_LOCK:
            job = server._jobs_store[job_id]
            job.update(status="completed", endedAt=server._now_ms() + 1, updatedAt=server._now_ms() + 1,
                       result={"ok": True, "text": "成品", "files": ["结果展示/a.wav"], "toolSteps": [],
                               "agentUsed": True, "workspaceDir": "local_voice", "folderName": job["folderName"],
                               **result})

    def test_manual_replay_reuses_job_and_approval_is_a_distinct_request(self):
        request = {
            "task": {"id": "task", "title": "fixture"}, "logId": "log",
            "member": {"id": "local", "modelMode": "local_tts"},
        }
        gate = threading.Barrier(2)

        def submit():
            gate.wait(timeout=5)
            return server.launch_background_agent_job(request, {})

        with ThreadPoolExecutor(max_workers=2) as pool:
            submissions = [pool.submit(submit), pool.submit(submit)]
            first, replay = [submission.result(timeout=5) for submission in submissions]
        approval_request = {**request, "approvalGranted": True, "approvalRequestId": "review-1"}
        approved = server.launch_background_agent_job(approval_request, {})
        approval_replay = server.launch_background_agent_job(approval_request, {})

        self.assertEqual(replay["jobId"], first["jobId"])
        self.assertNotEqual(approved["jobId"], first["jobId"])
        self.assertEqual(approval_replay["jobId"], approved["jobId"])
        self.assertEqual(self.thread.call_count, 2)
        server.init_runtime_state(mark_stale_running=True)
        self.assertEqual(server.launch_background_agent_job(approval_request, {})["jobId"], approved["jobId"])

    def test_scheduled_run_is_logged_on_the_card_and_never_dispatched_twice(self):
        self.install_schedule(AI_MEMBER)
        job, = server.check_due_scheduled_tasks_once(self.now)
        log = self.card()["executionLogs"][0]
        self.assertEqual((log["id"], log["status"]), (job["logId"], "running"))
        self.assertEqual((job["roundNumber"], job["stepNumber"]), (log["roundNumber"], log["stepNumber"]))
        self.assertTrue(self.card()["schedule"]["lastTriggeredAt"])
        self.assertEqual(log["scheduledSlot"], job["scheduledSlot"])
        server.init_runtime_state()
        self.assertEqual(server.check_due_scheduled_tasks_once(self.now), [])

    def test_scheduled_request_uses_the_manual_builder(self):
        writer = {"id": "writer", "name": "剪辑", "type": "ai", "modelMode": "text", "defaultModel": "deepseek-chat",
                  "permissionLevel": "full_project", "workspaceDir": "writer"}
        assets = [{"name": "clip_01.txt", "content": "第一段画面"}]
        self.install_schedule(writer, title="每日新闻简报", note="按新闻简报出片。", remotionMode="briefing", categoryId="cat_remotion",
                              videoPromptAssets=assets,
                              deliveryContract={"format": "video", "minDurationSec": 60, "requireWebSearch": True})
        state_store.commit(collections=[{"key": server.PROVIDER_CONFIG_KEYS["deepseek"], "baseVersion": 0,
                                         "value": json.dumps({"apiKey": "test-key", "enabledModels": ["deepseek-chat"]})}])
        with patch.object(server, "launch_background_agent_job", return_value={"jobId": "j"}) as launch:
            server.check_due_scheduled_tasks_once(self.now)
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
        self.assertEqual(server.load_video_prompt_items(request)[0]["prompt"], "第一段画面")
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
        with patch.object(server, "launch_background_agent_job") as launch:
            job, = server.check_due_scheduled_tasks_once(self.now)
        launch.assert_not_called()
        self.assertEqual(job["status"], "failed")
        self.assertIn("请先在「人员」中为该员工绑定模型", job["error"])

    def test_failed_launch_keeps_the_slot_and_reports_the_run(self):
        self.install_schedule(AI_MEMBER)
        with patch.object(server, "_save_jobs_locked", side_effect=OSError("fixture write failure")):
            with self.assertRaises(OSError):
                server.check_due_scheduled_tasks_once(self.now)
        self.assertFalse(server.list_recent_jobs())
        self.assertEqual(server.check_due_scheduled_tasks_once(self.now), [])
        with patch.object(server, "_now_ms", return_value=server._now_ms() + 120000):
            server.sweep_running_logs()
        card = self.card()
        self.assertEqual(card["errorReport"]["title"], "后台任务记录已丢失")
        self.assertEqual(card["executionLogs"][0]["status"], "failed")

    def test_delivery_moves_card_to_review_and_opens_next_cycle_while_browser_is_closed(self):
        self.install_schedule(AI_MEMBER, recurring=True)
        job, = server.check_due_scheduled_tasks_once(self.now)
        server.reconcile_jobs_once()
        self.assertEqual(self.card()["executionLogs"][0]["jobId"], job["jobId"])
        self.finish_job(job["jobId"])
        server.reconcile_jobs_once()
        card = self.card()
        self.assertEqual(card["status"], "awaiting_review")
        self.assertEqual(card["executionLogs"][0]["status"], "completed")
        nxt = [t for t in state_store.list_tasks() if t["id"] != "scheduled"]
        self.assertEqual(len(nxt), 1)
        self.assertEqual(nxt[0]["status"], "todo")
        self.assertEqual(nxt[0]["schedule"]["lastTriggeredSlot"], job["scheduledSlot"])
        # 同一天不会因为新一期卡片再触发
        self.assertEqual(server.check_due_scheduled_tasks_once(self.now), [])
        # 结算可重复执行，不会重复交付
        server.reconcile_jobs_once(include_ids=[job["jobId"]])
        self.assertEqual(len(state_store.list_tasks()), 2)

    def test_failed_settlement_is_not_marked_settled_and_retries_after_backoff(self):
        self.install_schedule(AI_MEMBER)
        job, = server.check_due_scheduled_tasks_once(self.now)
        server.reconcile_jobs_once()
        self.finish_job(job["jobId"])
        real_run = server.store_ops.run

        def failing_run(op, args=None, **kwargs):
            if op == "reconcileJobs":
                return [{"jobId": j["jobId"], "outcome": "error", "error": "fixture boom"} for j in args["jobs"]]
            return real_run(op, args, **kwargs)

        with patch.object(server.store_ops, "run", side_effect=failing_run):
            server.reconcile_jobs_once()
        stored = server._jobs_store[job["jobId"]]
        self.assertTrue(server._job_needs_reconcile(stored))
        self.assertEqual(stored["reconcileFailures"], 1)
        self.assertEqual(self.card()["executionLogs"][0]["status"], "running")

        # 退避时间没到：常规巡检先不重试
        server.reconcile_jobs_once()
        self.assertEqual(self.card()["executionLogs"][0]["status"], "running")

        # 时间到了再结算一次，交付写回卡片，失败计数清掉
        with patch.object(server, "_now_ms", return_value=stored["reconcileRetryAt"] + 1):
            server.reconcile_jobs_once()
        card = self.card()
        self.assertEqual(card["status"], "awaiting_review")
        self.assertEqual(card["executionLogs"][0]["status"], "completed")
        stored = server._jobs_store[job["jobId"]]
        self.assertFalse(server._job_needs_reconcile(stored))
        self.assertNotIn("reconcileFailures", stored)

    def test_failed_first_settlement_survives_a_restart(self):
        self.install_schedule(AI_MEMBER)
        job, = server.check_due_scheduled_tasks_once(self.now)
        self.finish_job(job["jobId"])
        self.assertFalse(self.card()["executionLogs"][0].get("jobId"))  # 卡片还没关联后台任务
        real_run = server.store_ops.run
        with patch.object(server.store_ops, "run", side_effect=lambda op, args=None, **kw: (
                [{"jobId": j["jobId"], "outcome": "error", "error": "fixture boom"} for j in args["jobs"]]
                if op == "reconcileJobs" else real_run(op, args, **kw))):
            server.reconcile_jobs_once()

        # 新记录带着「未结算」记号，重启后仍待结算
        server.init_runtime_state(mark_stale_running=True)
        self.assertTrue(server._job_needs_reconcile(server._jobs_store[job["jobId"]]))

        # 最坏情况：旧格式记录什么记号都没有，重启时被当成升级前的记录跳过；巡检按执行记录 ID 找回并补结算
        with server.RUNTIME_LOCK:
            stored = server._jobs_store[job["jobId"]]
            for key in ("reconciledAt", "reconcileFailures", "reconcileRetryAt"):
                stored.pop(key, None)
            stored["triggerSource"] = "manual"
            server._save_jobs_locked()
        server.init_runtime_state(mark_stale_running=True)
        self.assertFalse(server._job_needs_reconcile(server._jobs_store[job["jobId"]]))
        server.sweep_running_logs()
        card = self.card()
        self.assertEqual(card["executionLogs"][0]["status"], "completed")
        self.assertEqual(card["status"], "awaiting_review")

    def test_missing_settlement_result_counts_as_failure(self):
        self.install_schedule(AI_MEMBER)
        job, = server.check_due_scheduled_tasks_once(self.now)
        server.reconcile_jobs_once()
        self.finish_job(job["jobId"])
        real_run = server.store_ops.run
        with patch.object(server.store_ops, "run",
                          side_effect=lambda op, args=None, **kw: [] if op == "reconcileJobs" else real_run(op, args, **kw)):
            server.reconcile_jobs_once()
        self.assertTrue(server._job_needs_reconcile(server._jobs_store[job["jobId"]]))

    def test_recurring_approval_waits_across_a_later_slot(self):
        self.install_schedule({**AI_MEMBER, "permissionLevel": "ask_all"}, recurring=True)
        accepted, = server.check_due_scheduled_tasks_once(self.now)
        self.assertTrue(accepted["result"]["approvalRequest"])
        server.reconcile_jobs_once()
        self.assertEqual(self.card()["approval"]["status"], "pending")
        server.init_runtime_state()
        self.assertEqual(server.check_due_scheduled_tasks_once(self.now + datetime.timedelta(days=1)), [])

    def test_unreadable_jobs_file_is_kept_aside(self):
        self.runtime.mkdir(parents=True, exist_ok=True)
        self.jobs_file.write_text("{broken", encoding="utf-8")
        server.init_runtime_state()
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
