"""任务组自动工作流：一步完成后由本地服务自动执行下一步，出错、审批或下一步需要人处理时停下。"""

import datetime
import json
import tempfile
import threading
import unittest
from contextlib import ExitStack
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from backend import provider_config
from backend import runtime as service_runtime
from backend.execution import worker
from backend.scheduler import dispatch
from backend.scheduler import reconcile
import state_store

AI_MEMBER = {"id": "local", "name": "本地配音", "type": "ai", "modelMode": "local_tts",
             "permissionLevel": "full_in_sandbox", "workspaceDir": "local_voice"}
ASK_MEMBER = dict(AI_MEMBER, id="careful", name="谨慎员工", permissionLevel="ask_all")
HUMAN = {"id": "me", "name": "我", "type": "human"}


class AutoWorkflowTests(unittest.TestCase):
    def setUp(self):
        patches = ExitStack()
        self.addCleanup(patches.close)
        temp = patches.enter_context(tempfile.TemporaryDirectory())
        runtime = Path(temp) / "workspaces" / ".runtime"
        patches.enter_context(patch.multiple(
            service_runtime, WORKSPACES_ROOT=str(Path(temp) / "workspaces"), RUNTIME_DIR=str(runtime),
            JOBS_FILE=str(runtime / "jobs.json"), _jobs_store={}, _job_cancel_events={}, _runtime_initialized=True,
        ))
        patches.enter_context(patch.object(service_runtime, "load_dotenv", return_value={}))
        state_store.init(str(runtime / "workbench.db"))
        self.addCleanup(lambda: state_store._conn.close())
        # 后台线程不真正启动模型
        patches.enter_context(patch.object(worker, "threading", SimpleNamespace(
            Thread=Mock(), Event=threading.Event, get_ident=threading.get_ident)))
        self.now = datetime.datetime.now()

    def install_group(self, assignees, auto=True):
        items = [{"id": f"step{i + 1}", "title": f"第{i + 1}步", "assigneeId": member["id"], "groupRefMode": "none"}
                 for i, member in enumerate(assignees)]
        task = {"id": "grp", "title": "自动出片", "status": "todo", "isGroup": True, "taskLevel": "group",
                "groupItems": items, "autoWorkflow": auto, "assigneeId": assignees[0]["id"],
                "schedule": {"type": "once", "runAt": int(self.now.timestamp() * 1000) - 1000},
                "executionLogs": [], "createdAt": 1, "numberingRule": "delivery"}
        members = list({m["id"]: m for m in assignees}.values())
        state_store.commit(
            collections=[{"key": provider_config.MEMBERS_KEY, "value": json.dumps(members), "baseVersion": 0}],
            tasks=[{"id": "grp", "data": task, "baseVersion": 0}],
        )

    def card(self):
        return state_store.get_task("grp")[0]

    def finish(self, job, status="completed"):
        with service_runtime.RUNTIME_LOCK:
            stored = service_runtime._jobs_store[job["jobId"]]
            stored.update(status=status, endedAt=service_runtime._now_ms() + 1, updatedAt=service_runtime._now_ms() + 1,
                          error="模拟失败" if status == "failed" else "",
                          result=None if status == "failed" else {
                              "ok": True, "text": "成品", "files": ["结果展示/a.wav"], "toolSteps": [],
                              "agentUsed": True, "workspaceDir": "local_voice", "folderName": stored["folderName"]})
        reconcile.reconcile_jobs_once()

    def run_first_step(self):
        first, = dispatch.check_due_scheduled_tasks_once(self.now)
        reconcile.reconcile_jobs_once()
        self.finish(first)
        return first

    def test_next_step_starts_by_itself_and_only_once(self):
        self.install_group([AI_MEMBER, AI_MEMBER, AI_MEMBER])
        self.run_first_step()
        card = self.card()
        self.assertTrue(card["awaitingNextStep"])
        job, = dispatch.check_auto_workflow_once()
        log = self.card()["executionLogs"][0]
        self.assertEqual((log["id"], log["groupStepId"], log["triggerType"]), (job["logId"], "step2", "auto_workflow"))
        self.assertEqual(job["groupStepId"], "step2")
        self.assertEqual(dispatch.check_auto_workflow_once(), [])  # 正在跑，不重复派发
        self.finish(job)
        job3, = dispatch.check_auto_workflow_once()
        self.assertEqual(job3["groupStepId"], "step3")
        self.finish(job3)
        self.assertEqual(self.card()["status"], "awaiting_review")  # 最后一步完成照常进待验收
        self.assertEqual(dispatch.check_auto_workflow_once(), [])

    def test_failed_step_stops_the_workflow(self):
        self.install_group([AI_MEMBER, AI_MEMBER, AI_MEMBER])
        self.run_first_step()
        job, = dispatch.check_auto_workflow_once()
        self.finish(job, status="failed")
        self.assertEqual(self.card()["errorReport"]["status"], "open")
        self.assertEqual(dispatch.check_auto_workflow_once(), [])

    def test_manual_mode_waits_for_a_click(self):
        self.install_group([AI_MEMBER, AI_MEMBER], auto=False)
        self.run_first_step()
        self.assertTrue(self.card()["awaitingNextStep"])
        self.assertEqual(dispatch.check_auto_workflow_once(), [])

    def test_human_next_step_waits_for_a_person(self):
        self.install_group([AI_MEMBER, HUMAN])
        self.run_first_step()
        self.assertEqual(dispatch.check_auto_workflow_once(), [])
        self.assertTrue(self.card()["awaitingNextStep"])

    def test_ask_all_member_next_step_waits_for_a_person(self):
        self.install_group([AI_MEMBER, ASK_MEMBER])
        self.run_first_step()
        self.assertEqual(dispatch.check_auto_workflow_once(), [])
        self.assertTrue(self.card()["awaitingNextStep"])

    def test_kept_step_is_skipped_after_partial_rerun(self):
        """从断点重新执行勾了第 1、3 步、保留第 2 步：手动跑完第 1 步后，自动工作流跳过第 2 步直接跑第 3 步。"""
        self.install_group([AI_MEMBER, AI_MEMBER, AI_MEMBER])
        self.run_first_step()
        for _ in range(2):
            self.finish(dispatch.check_auto_workflow_once()[0])
        card, version = state_store.get_task("grp")
        self.assertEqual(card["status"], "awaiting_review")
        kept_folder = card["groupItems"][1]["delivery"]["folderName"]
        latest = card["executionLogs"][0]
        # 与 store.js rewindTaskGroup(['step1', 'step3']) 之后、手动点「继续下一步」跑完第 1 步的结果一致
        card["groupItems"][2].update(status="pending", logId=None, delivery=None, kept=None)
        card["groupItems"][1]["kept"] = {"at": 1, "staleFrom": []}
        manual = dict(latest, id="run_manual_step1", groupStepId="step1", triggerType="manual_rerun",
                      stepNumber=latest["stepNumber"] + 1, folderName="manual_step1")
        card["executionLogs"].insert(0, manual)
        card["groupItems"][0].update(status="done", logId=manual["id"], kept=None, delivery={
            "workspaceDir": "local_voice", "folderName": "manual_step1", "files": ["结果展示/a.wav"], "fileGroups": {}})
        card.update(status="in_progress", awaitingNextStep=True, autoWorkflowHold=False, completedAt=None)
        state_store.commit(tasks=[{"id": "grp", "data": card, "baseVersion": version}])

        job3, = dispatch.check_auto_workflow_once()
        self.assertEqual(job3["groupStepId"], "step3")  # 跳过保留的第 2 步
        self.finish(job3)
        card = self.card()
        self.assertEqual(card["status"], "awaiting_review")
        self.assertEqual(card["groupItems"][1]["delivery"]["folderName"], kept_folder)
        self.assertTrue(card["groupItems"][1]["kept"])
        self.assertEqual(dispatch.check_auto_workflow_once(), [])


if __name__ == "__main__":
    unittest.main()
