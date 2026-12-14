#!/usr/bin/env python3
"""
工作台本地服务与多模型 API 安全代理（支持 Gemini / DeepSeek / 阿里云百炼，零第三方依赖）

用法：
  1. 可在同目录创建 .env 文件写入 GEMINI_API_KEY / DEEPSEEK_API_KEY / ALIYUN_API_KEY
  2. 运行 python server.py（或双击 start.bat）
  3. 浏览器访问 http://127.0.0.1:8765
"""

from http.server import ThreadingHTTPServer
import json
import os
import sys
import threading
import urllib.request
import webbrowser

import accounts
import app_config
import app_lifecycle
import data_backup
import environment_check
import market_data
import state_store
from backend import runtime
from backend.api.handler import WorkbenchHandler
from backend.execution import job_queue
from backend.scheduler import scheduling


HOST = "127.0.0.1"
PORT = int(os.environ.get("WORKBENCH_PORT", "8765"))


class WorkbenchServer(ThreadingHTTPServer):
    allow_reuse_address = False


def main(open_browser=False):
    root = os.path.dirname(os.path.abspath(__file__))
    os.chdir(root)
    runtime.STARTUP_ENVIRONMENT = environment_check.inspect_environment(runtime.load_dotenv().get("AGY_CLI_PATH", ""))
    environment_check.print_environment(runtime.STARTUP_ENVIRONMENT)
    if not runtime.STARTUP_ENVIRONMENT["ready"]:
        if app_config.STARTUP_REPORT:
            missing = [item for item in runtime.STARTUP_ENVIRONMENT["required"] if item["status"] != "ready"]
            with open(app_config.STARTUP_REPORT, "w", encoding="utf-8") as fh:
                json.dump({"missing": missing}, fh, ensure_ascii=False)
        sys.exit(2)
    url = f"http://{HOST}:{PORT}/"
    try:
        server = WorkbenchServer((HOST, PORT), WorkbenchHandler)
    except OSError as exc:
        if open_browser:
            try:
                with urllib.request.urlopen(url + "api/health", timeout=2) as response:
                    running = json.load(response).get("service") == "workbench-server"
            except (OSError, ValueError, AttributeError):
                running = False
            if running:
                webbrowser.open(url)
                return
        print(f"\n[启动失败] 端口 {PORT} 已被占用: {exc}")
        print("请先关闭之前打开的旧命令行窗口（例如旧版 http.server），然后再重新运行 start.bat。")
        sys.exit(1)

    try:
        state_store.init(runtime.STATE_DB_FILE)
        accounts.init(runtime.WORKSPACES_ROOT, runtime.ACCOUNTS_ROOT)
        data_backup.init(lambda: runtime.account_paths().backup_dir, accounts=accounts)
        job_queue.init_runtime_state(mark_stale_running=True)
        market_data.init_market_cache(runtime.MARKET_CACHE_FILE)
    except Exception:
        server.server_close()
        raise

    scheduler_thread = threading.Thread(target=scheduling.scheduler_daemon_loop, name="workbench-scheduler", daemon=True)
    scheduler_thread.start()
    market_thread = threading.Thread(target=market_data.market_daemon_loop, name="workbench-market", daemon=True)
    market_thread.start()
    backup_thread = threading.Thread(target=data_backup.daemon_loop, name="workbench-backup", daemon=True)
    backup_thread.start()
    lifecycle_stop = threading.Event()

    def stop_with_app():
        lifecycle_stop.set()
        server.shutdown()

    if app_config.STOP_WITH_PARENT:
        app_lifecycle.watch_parent(stop_with_app)
    if app_lifecycle.enabled():
        app_lifecycle.watch(runtime.APP_PRESENCE, stop_with_app)
        print("随窗口开关：工作台窗口都关闭后，本地服务会自动停止（正在执行的任务会中断）")

    print(f"工作台本地服务（server.py）已启动: http://{HOST}:{PORT}")
    print("✓ 后台任务队列、定时/周期任务调度器、数据表盘 5 分钟自动抓取与每日自动备份线程已启动")
    print("支持接口: /api/agent/start, /api/agent/jobs, /api/scheduler/sync, /api/market/dashboard, /api/workspace/*")
    print(f"账号：{'、'.join(a.name for a in accounts.all_accounts())}（管理员 {accounts.ADMIN}，打开页面先选账号登录）")
    print("按 Ctrl+C 停止服务")
    if open_browser:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n服务已停止")
    finally:
        server.server_close()
        if lifecycle_stop.is_set():
            app_lifecycle.kill_own_children()


if __name__ == "__main__":
    main(open_browser="--open-browser" in sys.argv[1:])
