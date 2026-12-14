"""本地服务随工作台窗口开关。

用桌面「工作台」快捷方式打开时，启动脚本带上环境变量 WORKBENCH_EXIT_WITH_APP=1 启动 server.py：
- 每个打开的页面（窗口或标签页）每 20 秒报一次在线（/api/client/ping），关闭时报离开（/api/client/bye）；
- 所有页面都离开（或 3 分钟没报在线，比如浏览器崩了）后，服务自动退出，正在执行的任务会被中断
  （页面关闭前会先提示；下次启动时这些任务标成「服务重启中断」，可以重试）；
- 刚启动、还没有窗口连上来的 90 秒内不退，给窗口留打开的时间。

用 start.bat 或开机自启（/server）启动时不带这个变量，服务一直运行，和以前一样。
"""
import os
import re
import subprocess
import threading
import time

ENV_FLAG = "WORKBENCH_EXIT_WITH_APP"
CLIENT_TIMEOUT_SEC = 180   # 窗口最小化时浏览器会把定时器压到约每分钟一次，留足余量
EMPTY_GRACE_SEC = 10       # 最后一个窗口关掉后再等一会儿：刷新页面会先离开再回来
STARTUP_GRACE_SEC = 90     # 服务刚启动、还没有窗口连上来
_CLIENT_ID = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


def enabled():
    return os.environ.get(ENV_FLAG) == "1"


class Presence:
    """记录哪些页面还开着，并判断服务该不该退出。"""

    def __init__(self, clock=time.monotonic):
        self._clock = clock
        self._lock = threading.Lock()
        self._clients = {}
        self._started = clock()
        self._empty_since = None
        self._seen_any = False

    def ping(self, client_id):
        if not _CLIENT_ID.match(str(client_id or "")):
            return False
        with self._lock:
            self._clients[client_id] = self._clock()
            self._seen_any = True
        return True

    def bye(self, client_id):
        with self._lock:
            self._clients.pop(str(client_id or ""), None)

    def open_count(self):
        now = self._clock()
        with self._lock:
            for cid, seen in list(self._clients.items()):
                if now - seen > CLIENT_TIMEOUT_SEC:
                    del self._clients[cid]
            return len(self._clients)

    def should_exit(self):
        """每隔几秒调用一次；返回 True 表示可以退出了。"""
        now = self._clock()
        waiting_first = not self._seen_any and now - self._started < STARTUP_GRACE_SEC
        if self.open_count() or waiting_first:
            self._empty_since = None
            return False
        if self._empty_since is None:
            self._empty_since = now
        return now - self._empty_since >= EMPTY_GRACE_SEC


def watch(presence, stop, interval=3.0):
    """后台线程：所有窗口都关了，就调用 stop() 停止服务。"""
    def loop():
        while True:
            time.sleep(interval)
            if presence.should_exit():
                print("工作台窗口都已关闭，本地服务自动停止。", flush=True)
                stop()
                return

    thread = threading.Thread(target=loop, name="workbench-app-lifecycle", daemon=True)
    thread.start()
    return thread


def watch_parent(stop):
    """启动程序通过标准输入保持联系：它关掉输入或意外退出，就调用 stop() 停止服务。"""
    channel = os.dup(0)
    # 子进程默认会继承标准输入，换成空设备，免得它们抢着读
    blank = os.open(os.devnull, os.O_RDONLY)
    os.dup2(blank, 0)
    os.close(blank)

    def loop():
        while os.read(channel, 1024):
            pass
        print("启动程序已退出，本地服务停止。", flush=True)
        stop()

    thread = threading.Thread(target=loop, name="workbench-parent-watch", daemon=True)
    thread.start()
    return thread


def kill_own_children():
    """服务退出前结束自己启动的子进程（比如还在渲染的 Remotion、生图脚本），免得窗口关了它们还在后台占 CPU。"""
    if os.name != "nt":
        return
    try:
        out = subprocess.run(
            ["powershell", "-NoProfile", "-Command",
             f"(Get-CimInstance Win32_Process -Filter 'ParentProcessId={os.getpid()}').ProcessId"],
            capture_output=True, text=True, timeout=10, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        ).stdout
    except Exception:
        out = ""
    for pid in re.findall(r"\d+", out or ""):
        subprocess.run(["taskkill", "/F", "/T", "/PID", pid], capture_output=True,
                       creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
