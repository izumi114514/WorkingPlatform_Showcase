"""手动切断执行中的任务：立即中断慢速网络调用/子进程、清理本轮产出、保留已交付竞态与后端结算。"""

import json
import os
import sys
import tempfile
import threading
import time
import unittest
from contextlib import ExitStack
from pathlib import Path
from unittest.mock import patch

import agent.execution as execution
import agent.net as agent_net
import agent_runtime
from backend import provider_config
from backend import runtime as service_runtime
from backend.execution import cancellation
from backend.execution import job_queue
from backend.scheduler import reconcile
import state_store


class ManualStopTests(unittest.TestCase):
    def setUp(self):
        patches = ExitStack()
        self.addCleanup(patches.close)
        temp = patches.enter_context(tempfile.TemporaryDirectory())
        self.temp_dir = Path(temp)
        self.workspaces = self.temp_dir / "workspaces"
        self.runtime = self.workspaces / ".runtime"
        self.runtime.mkdir(parents=True, exist_ok=True)
        patches.enter_context(patch.multiple(
            service_runtime,
            WORKSPACES_ROOT=str(self.workspaces),
            RUNTIME_DIR=str(self.runtime),
            JOBS_FILE=str(self.runtime / "jobs.json"),
            _jobs_store={},
            _job_cancel_events={},
            _runtime_initialized=True,
        ))
        patches.enter_context(patch.object(service_runtime, "load_dotenv", return_value={}))
        state_store.init(str(self.runtime / "workbench.db"))
        self.addCleanup(lambda: state_store._conn.close())

    def test_post_json_aborts_immediately_and_closes_response_on_cancel(self):
        """等待慢速模型 HTTP 响应时触发手动切断，应在极短时间内抛 AgentCancelled 并关闭连接。"""
        cancel_event = threading.Event()
        entered = threading.Event()
        closed = threading.Event()
        release_io = threading.Event()

        class FakeSlowResp:
            status = 200

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def close(self):
                closed.set()
                release_io.set()

            def read(self):
                entered.set()
                release_io.wait(timeout=10)
                return b"{}"

        def fake_urlopen(req, timeout=None):
            return FakeSlowResp()

        result_box = {}

        def worker():
            execution.set_execution_cancel_event(cancel_event)
            try:
                agent_net._post_json("http://127.0.0.1:9999/mock", {"x": 1}, timeout=60)
            except execution.AgentCancelled:
                result_box["cancelled"] = True
            except BaseException as exc:
                result_box["other"] = repr(exc)
            finally:
                execution.set_execution_cancel_event(None)

        with patch("urllib.request.urlopen", side_effect=fake_urlopen):
            t = threading.Thread(target=worker, daemon=True)
            t.start()
            self.assertTrue(entered.wait(timeout=2.0), "mock HTTP call did not start")
            t0 = time.monotonic()
            execution.trigger_execution_cancel(cancel_event)
            t.join(timeout=2.0)
            elapsed = time.monotonic() - t0

        self.assertFalse(t.is_alive())
        self.assertTrue(result_box.get("cancelled"), f"unexpected worker result: {result_box}")
        self.assertTrue(closed.is_set(), "response closer was not called")
        self.assertLess(elapsed, 1.0, f"cancel took too long: {elapsed:.2f}s")

    def test_subprocess_aborts_immediately_on_manual_stop(self):
        """子进程运行期间触发手动切断，应立即强杀子进程并抛出 AgentCancelled。"""
        cancel_event = threading.Event()
        result_box = {}

        def worker():
            execution.set_execution_cancel_event(cancel_event)
            try:
                execution._run_execution_process(
                    [sys.executable, "-c", "import time; time.sleep(30)"],
                    timeout=30,
                    capture_output=True,
                )
            except execution.AgentCancelled:
                result_box["cancelled"] = True
            finally:
                execution.set_execution_cancel_event(None)

        t = threading.Thread(target=worker, daemon=True)
        t.start()
        time.sleep(0.25)
        t0 = time.monotonic()
        execution.trigger_execution_cancel(cancel_event)
        t.join(timeout=3.0)
        elapsed = time.monotonic() - t0

        self.assertFalse(t.is_alive())
        self.assertTrue(result_box.get("cancelled"))
        self.assertLess(elapsed, 2.0)

    def test_manual_stop_job_cleans_partial_output_and_reconciles_to_card(self):
        """调用 cancel_agent_jobs(reason='manual_stop') 切断运行中的后台任务，清理产出并结算为已手动切断。"""
        member = {
            "id": "m_ai",
            "name": "测试员工",
            "type": "ai",
            "modelMode": "text",
            "permissionLevel": "full_in_sandbox",
            "workspaceDir": "0001_test_ai",
        }
        task = {
            "id": "task_stop_1",
            "title": "长耗时任务",
            "status": "in_progress",
            "assigneeId": "m_ai",
            "executionLogs": [{
                "id": "log_stop_1",
                "status": "running",
                "executorType": "ai",
                "executorName": "测试员工",
                "jobId": "job_manualstop01",
                "startedAt": service_runtime._now_ms() - 5000,
                "roundNumber": 1,
                "stepNumber": 1,
            }],
            "createdAt": 1,
        }
        state_store.commit(
            collections=[{"key": provider_config.MEMBERS_KEY, "value": json.dumps([member]), "baseVersion": 0}],
            tasks=[{"id": "task_stop_1", "data": task, "baseVersion": 0}],
        )

        # 模拟本轮已写出部分未完成文件
        folder_name = "20261210_135700_长耗时任务_round1_step1"
        out_dir = self.workspaces / "0001_test_ai" / "outputs" / folder_name / "过程资料"
        out_dir.mkdir(parents=True, exist_ok=True)
        (out_dir / "partial.txt").write_text("unfinished", encoding="utf-8")

        ev = threading.Event()
        with service_runtime.RUNTIME_LOCK:
            service_runtime._jobs_store["job_manualstop01"] = {
                "jobId": "job_manualstop01",
                "taskId": "task_stop_1",
                "taskTitle": "长耗时任务",
                "logId": "log_stop_1",
                "status": "running",
                "liveStage": "正在生成稿件…",
                "workspaceDir": "0001_test_ai",
                "folderName": folder_name,
                "memberName": "测试员工",
                "model": "mock-model",
                "startedAt": service_runtime._now_ms() - 5000,
                "updatedAt": service_runtime._now_ms(),
                "reconciledAt": 0,
            }
            service_runtime._job_cancel_events["job_manualstop01"] = ev

        outcomes = cancellation.cancel_agent_jobs(
            "task_stop_1",
            [{"jobId": "job_manualstop01", "logId": "log_stop_1"}],
            reason="manual_stop",
        )
        self.assertEqual(len(outcomes), 1)
        self.assertEqual(outcomes[0]["status"], "cancelling")
        self.assertTrue(ev.is_set())
        with service_runtime.RUNTIME_LOCK:
            cur = service_runtime._jobs_store["job_manualstop01"]
            self.assertEqual(cur["cancelReason"], "manual_stop")
            self.assertIn("切断", cur["liveStage"])
            # 模拟后台线程捕获 AgentCancelled 后进入 finally 结算
            job_queue._settle_cancelled_job(cur)
            service_runtime._job_cancel_events.pop("job_manualstop01", None)
            self.assertEqual(cur["status"], "cancelled")
            self.assertEqual(cur["liveStage"], "已手动切断")

        # 未完成产出目录已被清理
        self.assertFalse((self.workspaces / "0001_test_ai" / "outputs" / folder_name).exists())

        # 后端自动结算到卡片：任务留在 in_progress，日志记为 manual_stop
        reconcile.reconcile_jobs_once()
        updated_task, _ = state_store.get_task("task_stop_1")
        self.assertEqual(updated_task["status"], "in_progress")
        log = updated_task["executionLogs"][0]
        self.assertEqual(log["status"], "cancelled")
        self.assertEqual(log.get("cancelledBy"), "manual_stop")
        self.assertEqual(log.get("summary"), "负责人手动切断本轮执行")

    def test_manual_stop_preserves_delivery_if_completed_just_before_cancel(self):
        """竞态保护：切断请求到达前后台已执行完，只回 finished，成果交给统一结算。"""
        with service_runtime.RUNTIME_LOCK:
            service_runtime._jobs_store["job_done_race"] = {
                "jobId": "job_done_race",
                "taskId": "task_race",
                "taskTitle": "竞态任务",
                "logId": "log_race",
                "status": "completed",
                "workspaceDir": "0001_test_ai",
                "folderName": "20261210_135700_race_round1_step1",
                "memberName": "测试员工",
                "model": "mock-model",
                "endedAt": service_runtime._now_ms(),
                "result": {
                    "text": "最终交付",
                    "showcaseFiles": ["结果展示/report.md"],
                    "files": ["结果展示/report.md"],
                    "fileGroups": {},
                    "toolSteps": [],
                },
            }

        outcomes = cancellation.cancel_agent_jobs(
            "task_race",
            [{"jobId": "job_done_race", "logId": "log_race"}],
            reason="manual_stop",
        )
        self.assertEqual(len(outcomes), 1)
        self.assertEqual(outcomes[0]["status"], "finished")
        self.assertEqual(service_runtime._jobs_store["job_done_race"]["status"], "completed")


if __name__ == "__main__":
    unittest.main()
