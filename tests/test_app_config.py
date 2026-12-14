"""运行环境设置：默认和以前一样；软件版可以换数据位置、账号名、初始模板，并跟随启动程序退出。

每项都在独立进程里带着环境变量启动，和软件版的用法一致；数据放临时目录。
"""

import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

# 组件检查换成固定结果：这里只验证服务怎么用检查结果，不要求测试机装齐组件
SERVER = """
import environment_check, server
ready = {ready}
environment_check.inspect_environment = lambda *a: {{"ready": ready, "recommended": [], "required": [
    {{"name": "FFmpeg", "status": "ready" if ready else "missing", "detail": "", "hint": ""}}]}}
server.main()
"""


def run_python(code, **env):
    result = subprocess.run([sys.executable, "-B", "-c", code], cwd=ROOT, env={**os.environ, **env},
                            capture_output=True, encoding="utf-8", errors="replace", timeout=60)
    if result.returncode:
        raise AssertionError(result.stderr)
    return json.loads(result.stdout.strip().splitlines()[-1])


class AppConfigTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.temp = Path(temp.name)
        self.data = self.temp / "数据 目录"
        seed = self.temp / "seed"
        (seed / "提示词库" / "新闻").mkdir(parents=True)
        (seed / "提示词库" / "新闻" / "稿.txt").write_text("提示词", encoding="utf-8")
        (seed / "templates.json").write_text(
            json.dumps({"workbench_task_templates_v1": [{"id": "t", "name": "内置"}]}, ensure_ascii=False), encoding="utf-8")
        self.env = {"WORKBENCH_DATA_DIR": str(self.data), "WORKBENCH_ADMIN_NAME": "管理员",
                    "WORKBENCH_SEED_DIR": str(seed), "WORKBENCH_DESKTOP": "1", "PYTHONIOENCODING": "utf-8"}

    def test_defaults_keep_original_locations(self):
        code = ("import json, accounts, app_config; from backend import runtime; from agent import tools_fonts\n"
                "print(json.dumps([accounts.ADMIN, runtime.WORKSPACES_ROOT, runtime.ACCOUNTS_ROOT, tools_fonts.FONTS_DIR,"
                "app_config.ENV_FILE, app_config.REQUIRE_ALL_COMPONENTS]))")
        blank = {key: "" for key in self.env if key != "PYTHONIOENCODING"}
        self.assertEqual(run_python(code, **blank), [
            "izumi", str(ROOT / "workspaces"), str(ROOT / "accounts"), str(ROOT / "fonts"), str(ROOT / ".env"), False])

    def test_all_components_required_except_external(self):
        code = ("import json, environment_check as e\n"
                "for name in ('_python','_node','_whisper','_piper'): setattr(e, name, lambda: e._item('甲','ready','',''))\n"
                "e._remotion = e._render_browser = lambda studio: e._item('乙','ready','','')\n"
                "e._ffmpeg = lambda: e._item('FFmpeg / FFprobe','missing','','')\n"
                "e._agy = lambda path: e._item('Antigravity CLI','missing','','')\n"
                "r = e.inspect_environment(); print(json.dumps([r['ready'], [i['name'] for i in r['recommended']]]))")
        ready, recommended = run_python(code, WORKBENCH_REQUIRE_ALL_COMPONENTS="1", PYTHONIOENCODING="utf-8")
        self.assertEqual((ready, recommended), (False, ["Antigravity CLI"]))
        self.assertTrue(run_python(code, WORKBENCH_REQUIRE_ALL_COMPONENTS="", PYTHONIOENCODING="utf-8")[0])

    def start(self, ready=True, **env):
        port = "18931"
        proc = subprocess.Popen([sys.executable, "-B", "-u", "-c", SERVER.format(ready=ready)], cwd=ROOT,
                                env={**os.environ, **self.env, "WORKBENCH_PORT": port, **env},
                                stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        self.addCleanup(proc.wait)
        self.addCleanup(proc.kill)
        self.addCleanup(proc.stdin.close)
        return proc, f"http://127.0.0.1:{port}"

    def test_server_uses_data_dir_seeds_templates_and_stops_with_parent(self):
        proc, url = self.start(WORKBENCH_STOP_WITH_PARENT="1")
        for _ in range(100):
            try:
                urllib.request.urlopen(url + "/api/health", timeout=1).close()
                break
            except OSError:
                time.sleep(0.1)

        def call(path, account="", body=None):
            headers = {"X-Workbench-Account": urllib.request.quote(account)} if account else {}
            if account:
                headers["Cookie"] = "wb_account=" + urllib.request.quote(account)
            data = json.dumps(body).encode() if body is not None else None
            with urllib.request.urlopen(urllib.request.Request(url + path, data, headers), timeout=10) as resp:
                return resp.read().decode("utf-8")

        call("/api/accounts/login", body={"name": "新同事", "create": True})
        for name in ("管理员", "新同事"):
            state = json.loads(call("/api/state", name))
            self.assertIn("内置", state["collections"]["workbench_task_templates_v1"]["value"])
        self.assertTrue((self.data / "workspaces" / "提示词库" / "新闻" / "稿.txt").is_file())
        self.assertTrue((self.data / "accounts" / "新同事" / "workspaces" / "提示词库").is_dir())

        # 产出文件从数据目录读，各账号只看到自己的；数据库读不到
        (self.data / "workspaces" / "a.txt").write_text("管理员的", encoding="utf-8")
        self.assertEqual(call("/workspaces/a.txt", "管理员"), "管理员的")
        for path, name in (("/workspaces/a.txt", ""), ("/workspaces/a.txt", "新同事"),
                           ("/workspaces/.runtime/workbench.db", "管理员"),
                           ("/accounts/%E6%96%B0%E5%90%8C%E4%BA%8B/workspaces/.runtime/workbench.db", "管理员")):
            with self.assertRaises(urllib.error.HTTPError, msg=path):
                call(path, name)

        proc.stdin.close()  # 启动程序退出
        self.assertEqual(proc.wait(timeout=20), 0)

    def test_missing_component_is_reported_to_launcher(self):
        report = self.temp / "report.json"
        proc, _ = self.start(ready=False, WORKBENCH_STARTUP_REPORT=str(report))
        self.assertEqual(proc.wait(timeout=20), 2)
        self.assertEqual(json.loads(report.read_text(encoding="utf-8"))["missing"][0]["name"], "FFmpeg")


if __name__ == "__main__":
    unittest.main()
