import http.client
import json
import os
import threading
import unittest

import app_lifecycle
import server
from backend import runtime as service_runtime
from test_accounts import AccountTestBase


class FakeClock:
    def __init__(self):
        self.now = 1000.0

    def __call__(self):
        return self.now


class PresenceTest(unittest.TestCase):
    def setUp(self):
        self.clock = FakeClock()
        self.p = app_lifecycle.Presence(clock=self.clock)

    def tick(self, seconds):
        self.clock.now += seconds
        return self.p.should_exit()

    def test_waits_for_window_after_start(self):
        self.assertFalse(self.tick(60))
        self.assertFalse(self.tick(35))  # 启动 95 秒，刚开始空闲
        self.assertTrue(self.tick(app_lifecycle.EMPTY_GRACE_SEC))

    def test_open_window_keeps_running_and_close_stops(self):
        self.assertTrue(self.p.ping("w1"))
        for _ in range(10):
            self.assertFalse(self.tick(20))
            self.p.ping("w1")
        self.p.bye("w1")
        self.assertFalse(self.tick(3))
        self.assertTrue(self.tick(app_lifecycle.EMPTY_GRACE_SEC))

    def test_reload_does_not_stop(self):
        self.p.ping("old")
        self.tick(app_lifecycle.STARTUP_GRACE_SEC + 1)
        self.p.bye("old")
        self.assertFalse(self.tick(2))
        self.p.ping("new")
        self.assertFalse(self.tick(app_lifecycle.EMPTY_GRACE_SEC + 5))

    def test_close_right_after_open_stops_quickly(self):
        self.tick(5)
        self.p.ping("w")
        self.tick(5)
        self.p.bye("w")
        self.assertFalse(self.tick(1))
        self.assertTrue(self.tick(app_lifecycle.EMPTY_GRACE_SEC))  # 不用等满启动的 90 秒

    def test_second_window_keeps_running(self):
        self.p.ping("a")
        self.p.ping("b")
        self.tick(app_lifecycle.STARTUP_GRACE_SEC + 1)
        self.p.bye("a")
        self.assertFalse(self.tick(app_lifecycle.EMPTY_GRACE_SEC + 1))

    def test_silent_window_times_out(self):
        self.p.ping("w")
        self.assertFalse(self.tick(app_lifecycle.CLIENT_TIMEOUT_SEC - 1))
        self.assertFalse(self.tick(2))  # 刚超时，开始计空闲
        self.assertTrue(self.tick(app_lifecycle.EMPTY_GRACE_SEC))

    def test_rejects_bad_client_id(self):
        self.assertFalse(self.p.ping(""))
        self.assertFalse(self.p.ping("../x"))
        self.assertFalse(self.p.ping("x" * 65))
        self.assertEqual(self.p.open_count(), 0)

    def test_watch_calls_stop(self):
        stopped = threading.Event()

        class Ready:
            def should_exit(self):
                return True

        app_lifecycle.watch(Ready(), stopped.set, interval=0.01)
        self.assertTrue(stopped.wait(2))

    def test_enabled_only_with_flag(self):
        old = os.environ.pop(app_lifecycle.ENV_FLAG, None)
        try:
            self.assertFalse(app_lifecycle.enabled())
            os.environ[app_lifecycle.ENV_FLAG] = "1"
            self.assertTrue(app_lifecycle.enabled())
        finally:
            os.environ.pop(app_lifecycle.ENV_FLAG, None)
            if old is not None:
                os.environ[app_lifecycle.ENV_FLAG] = old


class PresenceHttpTest(AccountTestBase):
    def setUp(self):
        super().setUp()
        self.httpd = server.WorkbenchServer(("127.0.0.1", 0), server.WorkbenchHandler)
        self.port = self.httpd.server_address[1]
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.addCleanup(self.httpd.server_close)
        self.addCleanup(self.httpd.shutdown)
        old = service_runtime.APP_PRESENCE
        service_runtime.APP_PRESENCE = app_lifecycle.Presence()
        self.addCleanup(setattr, service_runtime, "APP_PRESENCE", old)

    def post(self, path):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        conn.request("POST", path)  # sendBeacon 不带请求体，也不带账号
        resp = conn.getresponse()
        data = json.loads(resp.read().decode("utf-8"))
        conn.close()
        return resp.status, data

    def health(self):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        conn.request("GET", "/api/health")
        data = json.loads(conn.getresponse().read().decode("utf-8"))
        conn.close()
        return data

    def test_ping_and_bye_without_login(self):
        status, data = self.post("/api/client/ping?id=w1")
        self.assertEqual(status, 200)
        self.assertEqual(data["activeJobs"], 0)  # 页面据此决定关窗口前要不要提示
        self.assertIn("exitWithApp", data)
        self.assertEqual(self.post("/api/client/ping?id=w2")[0], 200)
        self.assertEqual(self.health()["openWindows"], 2)
        self.assertEqual(self.post("/api/client/bye?id=w1")[0], 200)
        data = self.health()
        self.assertEqual(data["openWindows"], 1)
        self.assertIn("exitWithApp", data)
        self.assertIn("activeJobs", data)


if __name__ == "__main__":
    unittest.main()
