"""多账号：各账号的数据、员工目录、后台任务和结算互相隔离，原有数据归管理员账号 izumi。

运行：python -m unittest tests.test_accounts
全部使用临时目录，不会碰到真实的 workspaces/ 和数据库；后台线程不启动模型。
"""

import datetime
import http.client
import json
import os
import tempfile
import threading
import unittest
import urllib.parse
from contextlib import ExitStack
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

import accounts
import data_backup
import server
from backend import provider_config
from backend import runtime as service_runtime
from backend.execution import cancellation
from backend.execution import job_queue
from backend.execution import worker
from backend.scheduler import dispatch
from backend.scheduler import scheduling
from backend.workspace import directories
from backend.workspace import profiles
import agent_runtime
import state_store

AI_MEMBER = {"id": "local", "name": "本地配音", "type": "ai", "modelMode": "local_tts",
             "permissionLevel": "full_in_sandbox", "workspaceDir": "local_voice"}


class AccountTestBase(unittest.TestCase):
    def setUp(self):
        patches = ExitStack()
        self.addCleanup(patches.close)
        self.temp = Path(patches.enter_context(tempfile.TemporaryDirectory()))
        self.legacy_root = self.temp / "workspaces"
        runtime = self.legacy_root / ".runtime"
        patches.enter_context(patch.multiple(
            service_runtime, WORKSPACES_ROOT=str(self.legacy_root), RUNTIME_DIR=str(runtime),
            JOBS_FILE=str(runtime / "jobs.json"), MEMBER_ID_REGISTRY_FILE=str(runtime / "member_id_registry.json"),
            STATE_DB_FILE=str(runtime / "workbench.db"), BACKUP_DIR=str(runtime / "backups"),
            ACCOUNTS_ROOT=str(self.temp / "accounts"),
            _jobs_store={}, _job_cancel_events={}, _runtime_initialized=True,
        ))
        patches.enter_context(patch.object(service_runtime, "load_dotenv", return_value={}))
        self.thread = Mock()
        patches.enter_context(patch.object(worker, "threading", SimpleNamespace(
            Thread=self.thread, Event=threading.Event, get_ident=threading.get_ident)))
        state_store.init(str(runtime / "workbench.db"))
        self.addCleanup(self._close_dbs)
        accounts.init(str(self.legacy_root), str(self.temp / "accounts"))
        self.addCleanup(self._reset_accounts)
        self.izumi = accounts.get("izumi")
        self.now = datetime.datetime.now()

    @staticmethod
    def _close_dbs():
        for conn in list(state_store._conns.values()):
            conn.close()
        state_store._conns.clear()

    @staticmethod
    def _reset_accounts():
        accounts._records = []

    def install_schedule(self, title):
        task = {"id": "scheduled", "title": title, "status": "todo", "assigneeId": "local",
                "schedule": {"type": "once", "runAt": int(self.now.timestamp() * 1000) - 1000},
                "executionLogs": [], "createdAt": 1, "numberingRule": "delivery"}
        state_store.commit(
            collections=[{"key": provider_config.MEMBERS_KEY, "value": json.dumps([AI_MEMBER]), "baseVersion": 0},
                         {"key": "workbench_error_test_injected_v1", "value": "1", "baseVersion": 0}],
            tasks=[{"id": "scheduled", "data": task, "baseVersion": 0}],
        )

    def finish_job(self, job_id):
        with service_runtime.RUNTIME_LOCK:
            job = service_runtime._jobs_store[job_id]
            job.update(status="completed", endedAt=service_runtime._now_ms() + 1, updatedAt=service_runtime._now_ms() + 1,
                       result={"ok": True, "text": "成品", "files": ["结果展示/a.wav"], "toolSteps": [],
                               "agentUsed": True, "workspaceDir": job["workspaceDir"],
                               "folderName": job["folderName"]})


class AccountRegistryTests(AccountTestBase):
    def test_admin_keeps_the_original_locations(self):
        self.assertTrue(self.izumi.is_admin)
        self.assertEqual(self.izumi.workspaces_root, str(self.legacy_root))
        self.assertEqual(self.izumi.db_file, service_runtime.STATE_DB_FILE)
        registry = json.loads((self.legacy_root / ".runtime" / "accounts.json").read_text(encoding="utf-8"))
        self.assertEqual([a["name"] for a in registry["accounts"]], ["izumi"])

    def test_new_account_gets_its_own_folder_and_names_are_checked(self):
        bob = accounts.create("Bob")
        self.assertEqual(Path(bob.workspaces_root), self.temp / "accounts" / "Bob" / "workspaces")
        self.assertFalse(bob.is_admin)
        self.assertEqual(accounts.get("bob").name, "Bob")
        for bad in ("bob", "IZUMI", "", "a/b", "..", "con", "x" * 25):
            with self.assertRaises(ValueError):
                accounts.create(bad)
        self.assertEqual(accounts.create("小明").name, "小明")
        # 重启后名单还在
        accounts.init(str(self.legacy_root), str(self.temp / "accounts"))
        self.assertEqual([a["name"] for a in accounts.list_public()][0], "izumi")
        self.assertEqual({a.name for a in accounts.all_accounts()}, {"izumi", "Bob", "小明"})

    def test_unreadable_registry_is_kept_aside(self):
        registry = self.legacy_root / ".runtime" / "accounts.json"
        registry.write_text("{broken", encoding="utf-8")
        accounts.init(str(self.legacy_root), str(self.temp / "accounts"))
        self.assertEqual([a.name for a in accounts.all_accounts()], ["izumi"])
        self.assertEqual(len(list(registry.parent.glob("accounts.json.corrupt-*"))), 1)


class AccountIsolationTests(AccountTestBase):
    def test_existing_data_belongs_to_izumi_and_new_account_starts_empty(self):
        state_store.commit(tasks=[{"id": "old", "data": {"id": "old", "title": "原有任务"}, "baseVersion": 0}])
        bob = accounts.create("bob")
        with accounts.use(self.izumi):
            self.assertEqual([t["id"] for t in state_store.list_tasks()], ["old"])
        with accounts.use(bob):
            snap = state_store.snapshot()
            self.assertEqual((snap["tasks"], snap["initialized"]), ([], False))
            state_store.commit(tasks=[{"id": "b1", "data": {"id": "b1"}, "baseVersion": 0}])
            # 新账号导入不了浏览器旧数据（那是管理员账号的）——由接口控制，见 HttpTests
        with accounts.use(self.izumi):
            self.assertEqual([t["id"] for t in state_store.list_tasks()], ["old"])
        self.assertTrue((Path(bob.db_file)).is_file())

    def test_background_job_settles_into_the_account_that_started_it(self):
        bob = accounts.create("bob")
        with accounts.use(self.izumi):
            self.install_schedule("izumi 的任务")
        with accounts.use(bob):
            self.install_schedule("bob 的任务")
            job, = dispatch.check_due_scheduled_tasks_once(self.now)
            self.assertEqual(job["account"], "bob")
            self.assertTrue(job["folderName"])
            self.assertTrue((Path(bob.workspaces_root) / "local_voice" / "outputs" / job["folderName"]).is_dir())
            self.assertFalse((self.legacy_root / "local_voice").exists())
        # izumi 看不到 bob 的后台任务
        with accounts.use(self.izumi):
            self.assertEqual(job_queue.list_recent_jobs(), [])
            self.assertIsNone(job_queue.get_job_by_id(job["jobId"]))
        self.finish_job(job["jobId"])
        scheduling.scheduler_tick(sweep=True)
        with accounts.use(bob):
            card = state_store.get_task("scheduled")[0]
            self.assertEqual(card["status"], "awaiting_review")
            self.assertEqual(card["executionLogs"][0]["jobId"], job["jobId"])
        with accounts.use(self.izumi):
            # 同一个任务 ID 在 izumi 里是另一张卡：按它自己的计划派发，没有被 bob 的结算改动
            card = state_store.get_task("scheduled")[0]
            self.assertEqual(card["title"], "izumi 的任务")
            self.assertTrue(card["executionLogs"])
            izumi_jobs = job_queue.list_recent_jobs()
            self.assertEqual([j["account"] for j in izumi_jobs], ["izumi"])
            self.assertNotEqual(card["executionLogs"][0]["jobId"], job["jobId"])

    def test_worker_thread_runs_in_the_account_of_the_request(self):
        bob = accounts.create("bob")
        seen = {}

        def fake_run(**kwargs):
            seen["members"] = [m["id"] for m in provider_config.store_members()]
            seen["account"] = accounts.current().name
            seen["root"] = kwargs["input_workspaces_root"]
            return {"ok": True, "text": "完成", "files": [], "toolSteps": []}

        with accounts.use(bob):
            state_store.commit(collections=[{"key": provider_config.MEMBERS_KEY, "value": json.dumps([AI_MEMBER]),
                                             "baseVersion": 0}],
                               tasks=[{"id": "t", "baseVersion": 0, "data": {
                                   "id": "t", "title": "后台", "status": "in_progress", "executionLogs": [{"id": "log", "status": "running"}]}}])
            worker.launch_background_agent_job(
                {"task": {"id": "t", "title": "后台"}, "logId": "log", "member": AI_MEMBER}, {})
        run_worker = self.thread.call_args.kwargs["target"]
        with patch.object(agent_runtime, "run_agent_task", side_effect=fake_run):
            run_worker()  # 在没有设定账号的线程里运行，和真实的后台线程一样
        self.assertEqual(seen, {"members": [AI_MEMBER["id"]], "account": "bob", "root": bob.workspaces_root})

    def test_legacy_jobs_without_account_belong_to_izumi(self):
        bob = accounts.create("bob")
        service_runtime._jobs_store["job_aaaaaaaaaaaa"] = {"jobId": "job_aaaaaaaaaaaa", "taskId": "t", "status": "completed",
                                                  "startedAt": 1, "updatedAt": 1, "reconciledAt": 1}
        with accounts.use(self.izumi):
            self.assertEqual(len(job_queue.list_recent_jobs()), 1)
        with accounts.use(bob):
            self.assertEqual(job_queue.list_recent_jobs(), [])
            with self.assertRaises(ValueError):
                cancellation.cancel_agent_jobs("t", [{"jobId": "job_aaaaaaaaaaaa"}])

    def test_member_workspaces_and_id_registry_are_per_account(self):
        bob = accounts.create("bob")
        with accounts.use(bob):
            _, target = directories.resolve_member_workspace("me")
            profiles.upsert_member_id_registry({"employeeId": "7", "name": "鲍勃", "workspaceDir": "me"})
            self.assertEqual(list(profiles.load_member_id_registry()["records"]), ["0007"])
        self.assertTrue(target.startswith(os.path.realpath(bob.workspaces_root)))
        with accounts.use(self.izumi):
            self.assertEqual(profiles.load_member_id_registry()["records"], {})
            _, target = directories.resolve_member_workspace("me")
            self.assertTrue(target.startswith(os.path.realpath(str(self.legacy_root))))

    def test_daily_backup_runs_for_every_account(self):
        bob = accounts.create("bob")
        for acct in (self.izumi, bob):
            with accounts.use(acct):
                state_store.commit(tasks=[{"id": "x", "data": {"id": "x"}, "baseVersion": 0}])
        data_backup.init(lambda: service_runtime.account_paths().backup_dir, accounts=accounts)
        data_backup.ensure_daily_backups()
        self.assertEqual(len(list(Path(self.izumi.backup_dir).glob("*-auto.db"))), 1)
        self.assertEqual(len(list(Path(bob.backup_dir).glob("*-auto.db"))), 1)


class HttpTests(AccountTestBase):
    def setUp(self):
        super().setUp()
        self.httpd = server.WorkbenchServer(("127.0.0.1", 0), server.WorkbenchHandler)
        self.port = self.httpd.server_address[1]
        runner = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        runner.start()
        self.addCleanup(self.httpd.server_close)
        self.addCleanup(self.httpd.shutdown)
        # 静态文件按项目目录提供：把临时目录当成项目根
        cwd = os.getcwd()
        os.chdir(self.temp)
        self.addCleanup(os.chdir, cwd)

    def call(self, method, path, body=None, account=None, cookie=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        headers = {}
        if body is not None:
            headers["Content-Type"] = "application/json"
        if account:
            headers[service_runtime.ACCOUNT_HEADER] = urllib.parse.quote(account)
        if cookie:
            headers["Cookie"] = f"{service_runtime.ACCOUNT_COOKIE}={urllib.parse.quote(cookie)}"
        conn.request(method, path, body=json.dumps(body) if body is not None else None, headers=headers)
        resp = conn.getresponse()
        data = resp.read()
        conn.close()
        try:
            return resp.status, json.loads(data.decode("utf-8"))
        except ValueError:
            return resp.status, data

    def test_login_and_data_isolation_over_http(self):
        status, data = self.call("GET", "/api/state")
        self.assertEqual((status, data["needLogin"]), (401, True))
        self.assertEqual(self.call("GET", "/api/state", account="nobody")[0], 401)
        status, data = self.call("POST", "/api/accounts/login", {"name": "新同事"})
        self.assertEqual((status, data.get("notFound")), (404, True))
        status, data = self.call("POST", "/api/accounts/login", {"name": "a/b", "create": True})
        self.assertEqual(status, 400)
        status, data = self.call("POST", "/api/accounts/login", {"name": "新同事", "create": True})
        self.assertEqual((status, data["account"]["name"], data["created"]), (200, "新同事", True))
        status, data = self.call("POST", "/api/accounts/login", {"name": "IZUMI"})
        self.assertEqual((status, data["account"]["name"]), (200, "izumi"))
        names = [a["name"] for a in self.call("GET", "/api/accounts")[1]["accounts"]]
        self.assertEqual(names[0], "izumi")
        self.assertIn("新同事", names)

        commit = {"tasks": [{"id": "a", "data": {"id": "a", "title": "izumi 的卡"}, "baseVersion": 0}]}
        self.assertEqual(self.call("POST", "/api/state/commit", commit, account="izumi")[0], 200)
        self.assertEqual(len(self.call("GET", "/api/state", account="izumi")[1]["tasks"]), 1)
        self.assertEqual(self.call("GET", "/api/state", account="新同事")[1]["tasks"], [])
        # 浏览器旧数据只导入管理员账号
        legacy = {"collections": {}, "tasks": [{"id": "legacy", "title": "旧浏览器"}]}
        status, data = self.call("POST", "/api/state/import", legacy, account="新同事")
        self.assertEqual((status, data["imported"], data["alreadyImported"], data["tasks"]), (200, False, False, []))
        # 普通账号先登录过，管理员仍能导入一次；再导入会说明已经迁移过
        for expected in ((True, False), (False, True)):
            data = self.call("POST", "/api/state/import", legacy, account="izumi")[1]
            self.assertEqual((data["imported"], data["alreadyImported"]), expected)
        status, data = self.call("GET", "/api/data/info", account="新同事")
        self.assertEqual(data["account"], "新同事")
        self.assertTrue(data["backupDir"].startswith(str(self.temp / "accounts")))

    def test_output_files_are_served_from_the_logged_in_account_only(self):
        bob = accounts.create("bob")
        izumi_file = self.legacy_root / "m" / "outputs" / "f" / "a.txt"
        bob_file = Path(bob.workspaces_root) / "m" / "outputs" / "f" / "a.txt"
        for path, text in ((izumi_file, "izumi"), (bob_file, "bob")):
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text, encoding="utf-8")
        url = "/workspaces/m/outputs/f/a.txt"
        self.assertEqual(self.call("GET", url)[0], 404)
        self.assertEqual(self.call("GET", url, cookie="izumi"), (200, b"izumi"))
        self.assertEqual(self.call("GET", url, cookie="bob"), (200, b"bob"))
        # 不能绕过登录直接按路径读其他账号的目录或账号名单
        self.assertEqual(self.call("GET", "/accounts/bob/workspaces/m/outputs/f/a.txt", cookie="izumi")[0], 404)
        self.assertEqual(self.call("GET", "/workspaces/.runtime/accounts.json", cookie="izumi")[0], 404)
        self.assertEqual(self.call("GET", "/workspaces/.runtime/workbench.db", cookie="bob")[0], 404)

    def test_account_avatar_upload_isolation_and_reset(self):
        import base64
        bob = accounts.create("bob")
        tiny_jpg = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00\xff\xd9"
        data_url = "data:image/jpeg;base64," + base64.b64encode(tiny_jpg).decode("ascii")

        # 未登录禁止修改头像
        status, data = self.call("POST", "/api/accounts/avatar", {"avatar": data_url})
        self.assertEqual((status, data.get("needLogin")), (401, True))
        # 非法内容或非图片数据被拒绝
        self.assertEqual(self.call("POST", "/api/accounts/avatar", {"avatar": "not-a-data-url"}, account="izumi")[0], 400)
        fake_b64 = "data:image/jpeg;base64," + base64.b64encode(b"plain text").decode("ascii")
        self.assertEqual(self.call("POST", "/api/accounts/avatar", {"avatar": fake_b64}, account="izumi")[0], 400)

        # 上传后仅保存在当前账号的 .runtime/ 下，且登录页无须登录即可读取图片
        status, data = self.call("POST", "/api/accounts/avatar", {"avatar": data_url}, account="izumi")
        self.assertEqual(status, 200)
        self.assertTrue(data["account"]["hasAvatar"])
        avatar_url = data["account"]["avatar"]
        self.assertIn("/api/accounts/avatar?name=izumi", avatar_url)
        self.assertTrue((self.legacy_root / ".runtime" / "avatar.jpg").is_file())
        self.assertFalse((Path(bob.runtime_dir) / "avatar.jpg").exists())

        # GET /api/accounts 与 GET /api/accounts/avatar 在未登录时可读（供登录页展示）
        listing = {a["name"]: a for a in self.call("GET", "/api/accounts")[1]["accounts"]}
        self.assertEqual(listing["izumi"]["avatar"], avatar_url)
        self.assertEqual(listing["bob"]["avatar"], "")
        self.assertEqual(self.call("GET", avatar_url), (200, tiny_jpg))
        self.assertEqual(self.call("GET", "/api/accounts/avatar?name=bob")[0], 404)

        # 恢复默认头像后删除磁盘文件且 GET 返回 404
        status, data = self.call("POST", "/api/accounts/avatar", {"avatar": ""}, account="izumi")
        self.assertEqual((status, data["account"]["hasAvatar"], data["account"]["avatar"]), (200, False, ""))
        self.assertFalse((self.legacy_root / ".runtime" / "avatar.jpg").exists())
        self.assertEqual(self.call("GET", "/api/accounts/avatar?name=izumi")[0], 404)


if __name__ == "__main__":
    unittest.main()
