"""Pure deliverable archiving & directory scanning tests for project_library."""

import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import project_library
import store_ops


DATE = "2026-12-08"


class ProjectLibraryTests(unittest.TestCase):
    def setUp(self):
        self.temp = self.enterContext(tempfile.TemporaryDirectory())
        self.root = Path(self.temp)
        self.workspace = self.root / "workspaces"
        self.session = project_library.Session()
        self.project = self.session.open("izumi", str(self.root), self.root / "app", "每日新闻")
        self.project_path = Path(self.project["path"])
        self.library = self.session.get("izumi", self.project["handle"])
        self.task = {
            "id": "news", "isGroup": True, "groupTitle": "每日新闻", "status": "done",
            "taskCode": "001_G0", "groupRunId": "round1", "completedAt": 5,
            "groupItems": [], "executionLogs": [],
        }
        self.add_stage("稿件", "稿件.md", b"news")
        self.add_stage("成片", "成片.mp4", b"video")

    def add_stage(self, title, name, content):
        step = "t" + str(len(self.task["groupItems"]) + 1)
        home = self.workspace / "worker" / "outputs" / step
        path = home / "结果展示" / name
        path.parent.mkdir(parents=True)
        path.write_bytes(content)
        relative = path.relative_to(home).as_posix()
        delivery = {"workspaceDir": "worker", "folderName": step, "files": [relative]}
        self.task["groupItems"].append({
            "id": step, "title": title, "status": "done", "logId": "log-" + step, "delivery": delivery,
        })
        self.task["executionLogs"].insert(0, {
            **delivery, "id": "log-" + step, "groupStepId": step,
            "groupRunId": self.task["groupRunId"], "status": "completed", "endedAt": 4,
            "files": [relative, "过程资料/内部文件.json"],
        })
        return path

    def export(self, scope):
        with patch("state_store.get_task", return_value=(self.task, 1)), \
                patch("state_store.get_collection", return_value={}):
            return store_ops.project_delivery(self.task["id"], scope)

    def arguments(self, scope, date=DATE):
        return self.export(scope), self.workspace, scope, date

    def sync(self, scope, date=DATE):
        args = self.arguments(scope, date)
        preview = self.library.preview(*args)
        return preview, self.library.sync(*args, preview["token"])

    def test_create_and_sync_only_writes_deliverables_no_metadata(self):
        # Creating a project makes an empty folder with zero extra json/readme files.
        self.assertEqual(list(self.project_path.rglob("*")), [])

        preview, result = self.sync("final")
        self.assertEqual([f["targetPath"] for f in preview["files"]], [f"{DATE}/成片/成片.mp4"])
        self.assertEqual((preview["addedCount"], preview["addedBytes"]), (1, 5))
        self.assertEqual(result, {"added": 1, "skipped": 0, "date": DATE})

        # Task group deliverables are placed under <date>/<step_title>/<filename>; original stays in workspace.
        all_files = sorted(p.relative_to(self.project_path).as_posix()
                           for p in self.project_path.rglob("*") if p.is_file())
        self.assertEqual(all_files, [f"{DATE}/成片/成片.mp4"])
        self.assertTrue((self.workspace / "worker/outputs/t2/结果展示/成片.mp4").is_file())
        self.assertFalse((self.project_path / "项目.json").exists())

        # Repeating same sync skips identical file without duplicating.
        preview2, result2 = self.sync("final")
        self.assertEqual((preview2["addedCount"], preview2["skippedCount"]), (0, 1))
        self.assertEqual(result2, {"added": 0, "skipped": 1, "date": DATE})

        # Extending to all stages copies missing deliverable into its step subfolder and skips existing.
        preview3, result3 = self.sync("all")
        self.assertEqual((preview3["addedCount"], preview3["skippedCount"], preview3["addedBytes"]), (1, 1, 4))
        self.assertEqual(result3, {"added": 1, "skipped": 1, "date": DATE})
        all_files = sorted(p.relative_to(self.project_path).as_posix()
                           for p in self.project_path.rglob("*") if p.is_file())
        self.assertEqual(all_files, [f"{DATE}/成片/成片.mp4", f"{DATE}/稿件/稿件.md"])

    def test_same_name_different_content_auto_numbers_without_overwriting(self):
        self.sync("final")
        source = self.workspace / "worker/outputs/t2/结果展示/成片.mp4"
        source.write_bytes(b"updated video content")

        preview, result = self.sync("final")
        self.assertEqual([f["targetPath"] for f in preview["files"]], [f"{DATE}/成片/成片 (2).mp4"])
        self.assertEqual(result["added"], 1)
        self.assertEqual((self.project_path / DATE / "成片" / "成片.mp4").read_bytes(), b"video")
        self.assertEqual((self.project_path / DATE / "成片" / "成片 (2).mp4").read_bytes(), b"updated video content")

    def test_interrupted_sync_leaves_no_temp_files_and_retry_works(self):
        args = self.arguments("final")
        plan = self.library.preview(*args)
        with patch("project_library._copy_verified", side_effect=OSError("disk full")):
            with self.assertRaisesRegex(OSError, "disk full"):
                self.library.sync(*args, plan["token"])
        # No leftover temp files or empty date folder after failure.
        self.assertEqual(list(self.project_path.rglob("*")), [])
        # Retry with same plan succeeds cleanly.
        self.assertEqual(self.library.sync(*args, plan["token"])["added"], 1)
        # Re-using stale token after sync fails with PlanChanged.
        with self.assertRaises(project_library.PlanChanged):
            self.library.sync(*args, plan["token"])

    def test_open_any_existing_folder_and_scan_files(self):
        existing = self.root / "已有文件夹"
        (existing / "2026-12-07").mkdir(parents=True)
        (existing / "2026-12-07" / "剪辑.mp4").write_bytes(b"mp4data")
        (existing / "2026-12-08").mkdir(parents=True)
        (existing / "2026-12-08" / "配音.wav").write_bytes(b"wav")
        (existing / "说明.txt").write_text("hello", encoding="utf-8")

        opened = self.session.open("izumi", str(existing), self.root / "app")
        self.assertEqual(opened["name"], "已有文件夹")
        self.assertEqual(opened["fileCount"], 3)
        self.assertEqual(opened["folderCount"], 2)
        self.assertFalse((existing / "项目.json").exists())

        lib = self.session.get("izumi", opened["handle"])
        scanned = lib.scan()
        self.assertEqual([f["name"] for f in scanned["folders"]], ["2026-12-08", "2026-12-07", ""])
        self.assertEqual(scanned["categories"]["video"], 1)
        self.assertEqual(scanned["categories"]["audio"], 1)
        self.assertEqual(scanned["categories"]["doc"], 1)
        self.assertEqual(lib.file("2026-12-07/剪辑.mp4").read_bytes(), b"mp4data")
        self.assertEqual(lib.folder("2026-12-07/剪辑.mp4"), existing / "2026-12-07")
        self.assertRaises(project_library.LibraryError, self.session.get, "other", opened["handle"])

        # Inspect batch reports stats and missing folders gracefully.
        inspected = self.session.inspect_paths("izumi", [
            {"id": "p1", "path": str(existing)},
            {"id": "p2", "path": str(self.root / "不存在的目录")},
        ], self.root / "app")
        self.assertTrue(inspected[0]["exists"])
        self.assertEqual(inspected[0]["fileCount"], 3)
        self.assertFalse(inspected[1]["exists"])

    def test_only_accepted_history_can_be_archived_and_text_delivery_is_exported(self):
        self.task["status"] = "awaiting_review"
        self.assertIsNone(self.export("all"))
        self.task.update(status="archived", archivedFromStatus="todo")
        self.assertIsNone(self.export("all"))
        self.task.update(status="archived", archivedFromStatus="done", isGroup=False, title="每日新闻")
        self.task["executionLogs"][0].update(workspaceDir="", folderName="", files=[], output="文字交付")
        self.sync("final")
        target = self.project_path / DATE / "每日新闻.md"
        self.assertTrue(target.is_file())
        self.assertEqual(target.read_text(encoding="utf-8"), "文字交付")
