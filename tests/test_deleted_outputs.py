"""Clear only the confirmed tasks' outputs, using a temporary account and workspace."""

import json
import os
import unittest
from unittest.mock import patch

from backend import runtime as service_runtime
from backend.workspace import output_files
from backend.workspace import paths
import state_store
import task_storage
from tests.test_accounts import AccountTestBase


class DeletedOutputTests(AccountTestBase):
    def _task(self, task_id, status="deleted", days=0):
        when = service_runtime._now_ms() - days * 86_400_000
        return {
            "id": task_id, "title": task_id, "status": status, "previousStatus": "done",
            "note": "保留任务正文", "createdAt": when, "updatedAt": when,
            "deletedAt": when if status == "deleted" else None, "executionLogs": [],
        }

    def _run(self, task, folder, *, recorded=True):
        target = self.legacy_root / "worker" / "outputs" / folder
        (target / "结果展示").mkdir(parents=True, exist_ok=True)
        (target / "过程资料").mkdir(exist_ok=True)
        (target / "结果展示" / "稿件.md").write_text("模拟交付", encoding="utf-8")
        (target / "过程资料" / "meta.json").write_text(json.dumps({"taskId": task["id"]}), encoding="utf-8")
        if recorded:
            task["executionLogs"].append({
                "id": folder, "status": "completed", "workspaceDir": "worker", "folderName": folder,
                "files": ["结果展示/稿件.md"], "output": "模拟交付",
            })
        return target

    def _save(self, *tasks):
        state_store.commit(tasks=[{"id": task["id"], "data": task, "baseVersion": 0} for task in tasks])

    def _selection(self, *tasks):
        return [{"id": task["id"], "deletedAt": task["deletedAt"] or task["updatedAt"]} for task in tasks]

    def test_clears_only_the_board_scope_and_keeps_cards(self):
        deleted = self._task("deleted")
        done = self._task("done", "done")
        expired = self._task("expired", days=31)
        new_deleted = self._task("deleted-later")
        old_dir = self._run(deleted, "recorded")
        orphan_dir = self._run(deleted, "no-longer-in-history", recorded=False)
        done_dir = self._run(done, "done")
        expired_dir = self._run(expired, "expired")
        new_dir = self._run(new_deleted, "new")
        deleted["isGroup"] = True
        deleted["groupItems"] = [{"id": "step", "title": "稿件", "status": "done", "delivery": {
            "workspaceDir": "worker", "folderName": "recorded", "files": ["结果展示/稿件.md"],
        }}]
        deleted["aiResult"] = {"workspaceDir": "worker", "folderName": "recorded", "text": "交付说明"}
        self._save(deleted, done, expired, new_deleted)

        output_key = "workbench_member_outputs_v1"
        state_store.commit(collections=[{"key": output_key, "baseVersion": 0, "value": json.dumps({
            "worker": [{"taskId": "deleted", "folderName": "recorded", "savedToDisk": True},
                       {"taskId": "done", "folderName": "done", "savedToDisk": True}]
        })}])
        result = output_files.clear_deleted_task_outputs(self._selection(deleted, expired, done))
        self.assertEqual((result["clearedTasks"], result["foldersRemoved"], result["skipped"]), (1, 2, 2))
        self.assertFalse(old_dir.exists() or orphan_dir.exists())
        self.assertTrue(done_dir.exists() and expired_dir.exists() and new_dir.exists())
        self.assertEqual(len(state_store.list_tasks()), 4)
        task, _ = state_store.get_task("deleted")
        self.assertEqual((task["status"], task["note"], task["deletedAt"]),
                         ("deleted", deleted["note"], deleted["deletedAt"]))
        self.assertIsNone(task["aiResult"])
        self.assertIsNone(task["groupItems"][0]["delivery"])
        self.assertEqual((task["executionLogs"][0]["status"], task["executionLogs"][0]["output"]), ("completed", ""))
        self.assertEqual([item["taskId"] for item in state_store.get_collection(output_key)["worker"]], ["done"])
        self.assertEqual(output_files.clear_deleted_task_outputs(self._selection(deleted))["foldersRemoved"], 0)

    def test_failed_folder_remains_available_for_a_retry(self):
        task = self._task("deleted")
        first = self._run(task, "first")
        second = self._run(task, "locked")
        self._save(task)
        delete_run = paths._delete_run_output

        def simulate_open_file(workspaces, workspace, folder):
            if folder == "locked":
                raise PermissionError("文件被占用")
            return delete_run(workspaces, workspace, folder)

        with patch("backend.workspace.paths._delete_run_output", side_effect=simulate_open_file):
            result = output_files.clear_deleted_task_outputs(self._selection(task))
        self.assertEqual((result["clearedTasks"], result["foldersRemoved"]), (0, 1))
        self.assertEqual(result["failures"][0]["message"], "文件被占用")
        self.assertFalse(first.exists())
        self.assertTrue(second.exists())
        saved, _ = state_store.get_task("deleted")
        self.assertEqual([run["folderName"] for run in saved["executionLogs"]], ["", "locked"])
        self.assertEqual(output_files.clear_deleted_task_outputs(self._selection(task))["foldersRemoved"], 1)
        self.assertFalse(second.exists())

    def test_checks_deletion_timestamp_and_folder_ownership(self):
        task = self._task("deleted")
        other = self._task("active", "done")
        protected = self._run(other, "other-task")
        task["executionLogs"] = [other["executionLogs"][0].copy()]
        self._save(task, other)

        stale = [{"id": task["id"], "deletedAt": task["deletedAt"] - 1}]
        self.assertEqual(output_files.clear_deleted_task_outputs(stale)["skipped"], 1)
        self.assertEqual(output_files.clear_deleted_task_outputs(self._selection(task))["foldersRemoved"], 0)
        self.assertTrue(protected.exists())

    def test_space_usage_uses_section_dates_and_all_owned_runs(self):
        done = self._task("done", "done")
        done.update(isGroup=True, groupTitle="新闻任务组", completedAt=done["updatedAt"] - 2000, priority="urgent")
        deleted = self._task("deleted")
        expired = self._task("expired", days=31)
        first = self._run(done, "first")
        older = self._run(done, "older", recorded=False)
        removed = self._run(deleted, "removed")
        self._run(expired, "expired")
        self._save(done, deleted, expired)

        completed_row, = output_files.task_space_usage("done")
        deleted_row, = output_files.task_space_usage("deleted")
        self.assertEqual(completed_row["title"], "新闻任务组")
        self.assertEqual(completed_row["priority"], "urgent")
        self.assertEqual(completed_row["timestamp"], done["completedAt"])
        self.assertEqual(completed_row["bytes"], task_storage.measure_folders([str(first), str(older)])["bytes"])
        self.assertGreater(completed_row["bytes"], 0)
        self.assertEqual(deleted_row["timestamp"], deleted["deletedAt"])
        self.assertEqual(deleted_row["bytes"], task_storage.measure_folders([str(removed)])["bytes"])
        output_files.clear_deleted_task_outputs(self._selection(deleted))
        self.assertEqual(output_files.task_space_usage("deleted")[0]["bytes"], 0)

    def test_archived_section_space_usage_and_output_clear(self):
        archived = self._task("archived", "archived")
        archived["archivedAt"] = archived["updatedAt"] - 5000
        done = self._task("done", "done")
        arch_folder = self._run(archived, "arch-run")
        done_folder = self._run(done, "done-run")
        self._save(archived, done)

        archived_row, = output_files.task_space_usage("archived")
        self.assertEqual(archived_row["timestamp"], archived["archivedAt"])
        self.assertGreater(archived_row["bytes"], 0)
        self.assertEqual(archived_row["bytes"], task_storage.measure_folders([str(arch_folder)])["bytes"])

        selection = [{"id": archived["id"], "deletedAt": archived["archivedAt"]}]
        result = output_files.clear_deleted_task_outputs(selection, section="archived")
        self.assertEqual(result["clearedTasks"], 1)
        self.assertEqual(result["foldersRemoved"], 1)
        self.assertFalse(arch_folder.exists())
        self.assertTrue(done_folder.exists())
        self.assertEqual(output_files.task_space_usage("archived")[0]["bytes"], 0)

    def test_storage_does_not_double_count_hard_links_inside_a_task(self):
        folder = self.temp / "hard-link-fixture"
        folder.mkdir()
        source = folder / "audio.wav"
        source.write_bytes(os.urandom(48_000))
        original = task_storage.measure_folders([str(folder)])
        self.assertGreater(original["bytes"], 0)
        self.assertFalse(original["partial"] or original["approximate"])
        os.link(source, folder / "same-audio.wav")
        self.assertEqual(task_storage.measure_folders([str(folder)]), original)


if __name__ == "__main__":
    unittest.main()
