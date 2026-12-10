"""Startup requires the core tools and tolerates unavailable optional components."""

import contextlib
import io
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import environment_check
import server


class EnvironmentCheckTests(unittest.TestCase):
    def test_missing_required_exits_before_initializing_the_database(self):
        required = {"name": "Node.js", "status": "missing", "detail": "", "hint": "恢复内置 Node.js。"}
        report = {"ready": False, "required": [required], "recommended": []}
        with patch.object(server, "STARTUP_ENVIRONMENT", None), \
                patch.object(environment_check, "inspect_environment", return_value=report), \
                patch("server.state_store.init") as database, \
                contextlib.redirect_stdout(io.StringIO()) as output:
            with self.assertRaises(SystemExit) as error:
                server.main()
        self.assertEqual(error.exception.code, 2)
        database.assert_not_called()
        self.assertIn("恢复内置 Node.js。", output.getvalue())

    def test_optional_missing_or_unreadable_does_not_block_startup_report(self):
        ready = environment_check._item("test", "ready", "", "")
        missing_remotion = environment_check._item("Remotion", "missing", "项目依赖不完整", "在 remotion_studio 目录运行 npm ci。")
        with patch.object(environment_check, "_python", return_value=ready), \
                patch.object(environment_check, "_node", return_value=ready), \
                patch.object(environment_check, "_remotion", return_value=missing_remotion), \
                patch.object(environment_check, "_ffmpeg", side_effect=PermissionError), \
                patch("environment_check.importlib.util.find_spec", return_value=None):
            report = environment_check.inspect_environment()
        self.assertTrue(report["ready"])
        statuses = {item["name"]: item for item in report["recommended"]}
        self.assertEqual(statuses["Remotion"]["status"], "missing")
        self.assertEqual(statuses["FFmpeg / FFprobe"]["status"], "unavailable")
        self.assertEqual(statuses["pypdf"]["status"], "missing")
        self.assertIn("pip install pypdf", statuses["pypdf"]["hint"])

    def test_incomplete_remotion_install_is_missing(self):
        with tempfile.TemporaryDirectory() as temporary:
            studio = Path(temporary)
            cli = studio / "node_modules" / "@remotion" / "cli"
            cli.mkdir(parents=True)
            (cli / "remotion-cli.js").touch()
            check = environment_check._remotion(studio)
        self.assertEqual(check["status"], "missing")
        self.assertIn("npm ci", check["hint"])


if __name__ == "__main__":
    unittest.main()
