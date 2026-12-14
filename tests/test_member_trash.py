"""员工资料回收站：要么全成功要么不动，可恢复，清空中断能接着清。"""

import json
import os
import shutil
import tempfile
import unittest
from contextlib import ExitStack
from pathlib import Path
from unittest.mock import patch

import state_store
import store_ops
from backend import runtime
from backend.workspace import member_trash

NAME = "0009_小写"
DAY = 24 * 3600 * 1000


class MemberTrashTests(unittest.TestCase):
    def setUp(self):
        patches = ExitStack()
        self.addCleanup(patches.close)
        self.workspaces = Path(patches.enter_context(tempfile.TemporaryDirectory())) / "workspaces"
        runtime_dir = self.workspaces / ".runtime"
        runtime_dir.mkdir(parents=True)
        patches.enter_context(patch.multiple(
            runtime, WORKSPACES_ROOT=str(self.workspaces), RUNTIME_DIR=str(runtime_dir),
            JOBS_FILE=str(runtime_dir / "jobs.json"), _jobs_store={}, _job_cancel_events={}, _runtime_initialized=True,
        ))
        state_store.init(str(runtime_dir / "workbench.db"))
        self.addCleanup(lambda: state_store._conn.close())
        self.doc = self.workspaces / NAME / "outputs" / "稿.md"
        self.doc.parent.mkdir(parents=True)
        self.doc.write_text("正文", encoding="utf-8")
        self.trash = self.workspaces / ".trash"
        members = [{"id": "m", "name": "小写", "type": "ai", "employeeId": "0009", "workspaceDir": NAME, "bio": "简介"}]
        tasks = [{"id": "t", "title": "写稿", "status": "todo", "assigneeId": "m", "executionLogs": []}]
        self.commit({"workbench_members_v1": members, "workbench_member_outputs_v1": {NAME: [{"id": "o", "taskId": "t"}]},
                     "workbench_seed_cleaned_v1": 1}, tasks)

    def commit(self, collections, tasks=()):
        snap = state_store.snapshot()
        versions = {key: item["version"] for key, item in snap["collections"].items()}
        task_versions = {item["data"]["id"]: item["version"] for item in snap["tasks"]}
        state_store.commit(
            collections=[{"key": key, "value": json.dumps(value, ensure_ascii=False), "baseVersion": versions.get(key, 0)}
                         for key, value in collections.items()],
            tasks=[{"id": task["id"], "data": task, "baseVersion": task_versions.get(task["id"], 0)} for task in tasks])

    def member(self):
        return next((m for m in state_store.get_collection("workbench_members_v1", []) if m["id"] == "m"), None)

    def entries(self):
        return state_store.get_collection(member_trash.TRASH_KEY, []) or []

    def test_delete_moves_whole_folder_and_restore_brings_everything_back(self):
        result = member_trash.trash_member("m")
        self.assertIsNone(self.member())
        self.assertFalse((self.workspaces / NAME).exists())
        self.assertTrue((self.trash / result["trashId"] / "outputs" / "稿.md").exists())
        self.assertIsNone(state_store.get_task("t")[0]["assigneeId"])
        entry = self.entries()[0]
        self.assertEqual(entry["expiresAt"] - entry["deletedAt"], 7 * DAY)

        self.assertTrue(member_trash.restore_member(result["trashId"])["filesRestored"])
        self.assertEqual(self.doc.read_text(encoding="utf-8"), "正文")
        self.assertEqual((self.member()["name"], self.member()["bio"]), ("小写", "简介"))
        self.assertEqual(state_store.get_task("t")[0]["assigneeId"], "m")
        self.assertEqual(state_store.get_collection("workbench_member_outputs_v1")[NAME][0]["id"], "o")
        self.assertEqual(self.entries(), [])
        with self.assertRaisesRegex(ValueError, "已经没有"):
            member_trash.restore_member(result["trashId"])

    def test_open_file_leaves_member_and_folder_untouched(self):
        with patch.object(os, "rename", side_effect=PermissionError("占用")):
            with self.assertRaisesRegex(ValueError, "正被其他程序打开"):
                member_trash.trash_member("m")
        if os.name == "nt":
            with open(self.doc, encoding="utf-8"), self.assertRaises(ValueError):
                member_trash.trash_member("m")
        self.assertTrue(self.doc.exists() and self.member())
        self.assertEqual(self.entries(), [])

    def test_folder_returns_when_member_cannot_be_removed(self):
        with patch.object(store_ops, "run", side_effect=store_ops.StoreOpError("数据持续被修改")):
            with self.assertRaises(store_ops.StoreOpError):
                member_trash.trash_member("m")
        self.assertTrue(self.doc.exists() and self.member())
        self.assertEqual(list(self.trash.iterdir()), [])

    def test_running_work_blocks_deletion(self):
        runtime._jobs_store["j"] = {"jobId": "j", "taskId": "t", "status": "running", "workspaceDir": NAME}
        with self.assertRaisesRegex(ValueError, "先切断"):
            member_trash.trash_member("m")
        runtime._jobs_store.clear()
        # 卡片上已登记、后台还没启动的也算
        task = state_store.get_task("t")[0]
        task.update(status="in_progress", executionLogs=[{"id": "l", "status": "running", "startedAt": 1, "backendSubmissionAt": 1}])
        self.commit({}, [task])
        with self.assertRaisesRegex(ValueError, "先切断"):
            member_trash.trash_member("m")
        self.assertTrue(self.doc.exists() and self.member())

    def test_restore_keeps_reassigned_tasks_and_refuses_occupied_folder(self):
        trash_id = member_trash.trash_member("m")["trashId"]
        task = state_store.get_task("t")[0]
        self.commit({}, [{**task, "assigneeId": "other"}])
        (self.workspaces / NAME).mkdir()
        with self.assertRaisesRegex(ValueError, "同名文件夹"):
            member_trash.restore_member(trash_id)
        self.assertIsNone(self.member())
        (self.workspaces / NAME).rmdir()
        member_trash.restore_member(trash_id)
        self.assertEqual(state_store.get_task("t")[0]["assigneeId"], "other")

    def test_purge_resumes_after_interruption(self):
        os.chmod(self.doc, 0o444)  # 只读文件也要能清掉
        trash_id = member_trash.trash_member("m")["trashId"]
        with patch.object(shutil, "rmtree", side_effect=OSError("断电")):
            result = member_trash.purge_members([trash_id])
        self.assertEqual((result["purged"], result["leftovers"]), (1, 1))
        self.assertEqual(self.entries(), [])
        self.assertEqual([p.name for p in self.trash.iterdir()], [".purging_" + trash_id])
        member_trash.sweep()
        self.assertEqual(list(self.trash.iterdir()), [])

    def test_sweep_clears_only_expired(self):
        trash_id = member_trash.trash_member("m")["trashId"]
        member_trash.sweep()
        self.assertTrue((self.trash / trash_id).is_dir())
        with patch.object(runtime, "_now_ms", return_value=self.entries()[0]["expiresAt"]):
            member_trash.sweep()
        self.assertEqual((self.entries(), list(self.trash.iterdir())), ([], []))

    def test_sweep_returns_folders_left_by_interrupted_deletes(self):
        # 移进回收站后服务断了，或旧版本删到一半断了：员工还在名单里，文件夹放回原处
        for left in (self.trash / f"{NAME}__123", self.workspaces / f".deleting_{NAME}_123"):
            self.trash.mkdir(exist_ok=True)
            os.rename(self.workspaces / NAME, left)
            member_trash.sweep()
            self.assertTrue(self.doc.exists(), left)
        # 找不到原员工的，刚出现时保留，过期再清
        fresh, old = f"0010_别人__{runtime._now_ms()}", "0011_别人__1"
        for name in (fresh, old):
            (self.trash / name).mkdir()
        member_trash.sweep()
        self.assertEqual([p.name for p in self.trash.iterdir()], [fresh])


if __name__ == "__main__":
    unittest.main()
