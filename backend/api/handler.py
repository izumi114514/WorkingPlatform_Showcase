"""HTTP 入口、身份上下文、静态文件和 GET 路由。"""

from http.server import SimpleHTTPRequestHandler
import json
import os
import subprocess
import urllib.request

import accounts
import agent_runtime
import app_config
import app_lifecycle
import data_backup
import environment_check
import market_data
import state_store
import store_ops
from backend import provider_config
from backend import runtime
from backend.api.account import AccountAPI
from backend.api.agent import AgentAPI
from backend.api.post import PostRoutes
from backend.api.project import ProjectAPI
from backend.api.provider import ProviderAPI
from backend.api.workspace import WorkspaceAPI
from backend.execution import job_queue
from backend.workspace import media_assets
from backend.workspace import output_files
from backend.workspace import profiles


class WorkbenchHandler(
    WorkspaceAPI, ProviderAPI, AgentAPI, AccountAPI, ProjectAPI, PostRoutes,
    SimpleHTTPRequestHandler,
):
    def _static_path(self, path):
        local = SimpleHTTPRequestHandler.translate_path(self, path)
        return app_config.data_path_for_url(local) or local

    def translate_path(self, path):
        """员工产出文件统一以 /workspaces/... 访问，按当前账号映射到它自己的员工目录。"""
        local = self._static_path(path)
        acct = accounts.current()
        if acct is not None and runtime._inside(local, runtime.WORKSPACES_ROOT):
            rel = os.path.relpath(os.path.realpath(local), os.path.realpath(runtime.WORKSPACES_ROOT))
            return os.path.join(acct.workspaces_root, "" if rel == "." else rel)
        return local

    def send_head(self):
        raw_path = self._static_path(self.path)
        # 其他账号的目录不能直接按路径访问；员工目录必须先登录，只能看到自己账号的
        if runtime._inside(raw_path, runtime.ACCOUNTS_ROOT) or (accounts.current() is None and runtime._inside(raw_path, runtime.WORKSPACES_ROOT)):
            self.send_error(404)
            return None
        local_path = self.translate_path(self.path)
        if runtime._inside(local_path, runtime.RUNTIME_DIR) or runtime._inside(local_path, runtime.account_paths().runtime_dir):
            self.send_error(404)
            return None
        return super().send_head()

    def _request_account(self):
        """请求属于哪个账号：接口调用看请求头（每个标签页各自的账号），图片等文件链接看 Cookie。"""
        raw = (self.headers.get(runtime.ACCOUNT_HEADER) or "").strip()
        if not raw:
            return None
        return accounts.get(urllib.parse.unquote(raw))

    def _cookie_account(self):
        for part in (self.headers.get("Cookie") or "").split(";"):
            key, _, value = part.strip().partition("=")
            if key == runtime.ACCOUNT_COOKIE and value:
                return accounts.get(urllib.parse.unquote(value))
        return None

    def _send_need_login(self):
        self._send_json(401, {"ok": False, "needLogin": True,
                              "error": {"message": "请先登录账号（账号不存在或页面需要刷新）。"}})

    def _dispatch(self, handler):
        clean_path = urllib.parse.urlparse(self.path).path
        if not clean_path.startswith("/api/"):
            with accounts.use(self._cookie_account()):
                return handler()
        if clean_path in runtime.OPEN_API_PATHS or (clean_path == "/api/accounts/avatar" and self.command in ("GET", "HEAD")):
            return handler()
        acct = self._request_account()
        if acct is None and clean_path == runtime.PROJECT_PREVIEW and self.command in ("GET", "HEAD"):
            acct = self._cookie_account()
        if acct is None:
            return self._send_need_login()
        with accounts.use(acct):
            return handler()

    def do_GET(self):
        self._dispatch(self._do_get)

    def do_HEAD(self):
        if urllib.parse.urlparse(self.path).path == runtime.PROJECT_PREVIEW:
            self._dispatch(self._send_project_file)
        else:
            self._dispatch(super().do_HEAD)

    def do_POST(self):
        self._dispatch(self._do_post)

    def end_headers(self):
        clean_path = (self.path or "").split("?", 1)[0].lower()
        if (clean_path in ("", "/", runtime.TASK_SPACE_USAGE, runtime.ENVIRONMENT_API) or clean_path.startswith(runtime.PROJECT_API)
                or clean_path.startswith(runtime.PROMPT_API)
                or clean_path.endswith((".html", ".css", ".js"))):
            self.send_header("Cache-Control", "no-cache, no-store, must-revalidate")
            self.send_header("Pragma", "no-cache")
            self.send_header("Expires", "0")
        super().end_headers()

    def _send_cors_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", f"Content-Type, Authorization, {runtime.ACCOUNT_HEADER}")

    def _send_json(self, status_code, data):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status_code)
        self._send_cors_headers()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _forward_request(self, upstream_req, provider_name):
        try:
            with urllib.request.urlopen(upstream_req, timeout=90) as resp:
                resp_body = resp.read().decode("utf-8")
                self._send_json(resp.status, json.loads(resp_body))
        except urllib.error.HTTPError as err:
            err_text = err.read().decode("utf-8", errors="replace")
            try:
                err_json = json.loads(err_text)
            except Exception:
                err_json = {"error": {"message": err_text or str(err)}}
            self._send_json(err.code, err_json)
        except Exception as exc:
            self._send_json(502, {"error": {"message": f"上游 {provider_name} 接口连接失败: {exc}"}})

    def log_message(self, format, *args):
        # 过滤高频轮询接口日志，让黑窗口保持干净，聚焦任务执行输出
        try:
            first_arg = str(args[0]) if args else ""
            if any(p in first_arg for p in ("/api/agent/jobs", "/api/agent/status", "/api/scheduler/sync", "/api/state")):
                return
        except Exception:
            pass
        super().log_message(format, *args)

    def do_OPTIONS(self):
        self.send_response(204)
        self._send_cors_headers()
        self.end_headers()

    def _do_get(self):
        if urllib.parse.urlparse(self.path).path == runtime.PROJECT_PREVIEW:
            return self._send_project_file()
        parsed = urllib.parse.urlparse(self.path)
        clean_path = parsed.path
        if clean_path == runtime.ENVIRONMENT_API:
            if runtime.STARTUP_ENVIRONMENT is not None and urllib.parse.parse_qs(parsed.query).get("startup") == ["1"]:
                report = runtime.STARTUP_ENVIRONMENT
            else:
                provider = provider_config.store_providers().get("agy_cli") or {}
                cli_path = provider.get("baseUrl") if isinstance(provider, dict) else ""
                report = environment_check.inspect_environment(cli_path or runtime.load_dotenv().get("AGY_CLI_PATH", ""))
            self._send_json(200, {"ok": True, **report})
            return
        if clean_path == runtime.TASK_SPACE_USAGE:
            section = urllib.parse.parse_qs(parsed.query).get("section", [""])[0]
            if section not in ("done", "archived", "deleted"):
                self._send_json(400, {"ok": False, "error": {"message": "请选择已完成、历史任务或已删除板块。"}})
                return
            try:
                items = output_files.task_space_usage(section)
            except (OSError, ValueError, store_ops.StoreOpError, subprocess.SubprocessError) as exc:
                self._send_json(500, {"ok": False, "error": {"message": f"无法统计产出占用：{exc}"}})
            else:
                self._send_json(200, {"ok": True, "items": items})
            return
        if clean_path == "/api/accounts":
            self._send_json(200, {"ok": True, "accounts": accounts.list_public(), "admin": accounts.ADMIN})
            return
        if clean_path == "/api/accounts/avatar":
            self._handle_account_avatar_get(parsed)
            return
        if clean_path == "/api/health":
            self._send_json(200, {
                "ok": True,
                "service": "workbench-server",
                "providers": ["gemini", "deepseek", "aliyun", "agy_cli"],
                "backgroundJobs": True,
                "backendScheduler": True,
                "managerDelegation": True,
                "activeJobs": job_queue.count_active_jobs(),
                "exitWithApp": app_lifecycle.enabled(),
                "openWindows": runtime.APP_PRESENCE.open_count(),
            })
            return
        if clean_path == "/api/agent/jobs":
            self._send_json(200, {
                "ok": True,
                "jobs": job_queue.list_recent_jobs(limit=150),
                "serverTime": runtime._now_ms(),
            })
            return
        if clean_path == "/api/agent/tools":
            tools = agent_runtime.get_callable_tools_catalog()
            self._send_json(200, {
                "ok": True,
                "count": len(tools),
                "tools": tools,
            })
            return
        if clean_path == "/api/agent/piper-voices":
            self._send_json(200, {
                "ok": True,
                "voices": agent_runtime.piper_tts.available_voices(),
                "defaultVoice": agent_runtime.piper_tts.DEFAULT_VOICE,
            })
            return
        if clean_path == "/api/agent/fonts":
            fonts = agent_runtime.list_project_fonts()
            self._send_json(200, {
                "ok": True,
                "fontsDir": agent_runtime.FONTS_DIR,
                "count": len(fonts),
                "fonts": fonts,
            })
            return
        if clean_path == "/api/agent/status":
            qs = urllib.parse.parse_qs(parsed.query)
            job_id = (qs.get("jobId") or [""])[0].strip()
            job = job_queue.get_job_by_id(job_id)
            if not job:
                self._send_json(404, {"error": {"message": f"未找到后台任务: {job_id}"}})
                return
            self._send_json(200, {"ok": True, "job": job})
            return
        if clean_path == "/api/workspace/prompt-assets":
            self._send_json(200, {
                "ok": True,
                "groups": media_assets.scan_workspace_prompt_assets(),
            })
            return
        if clean_path == "/api/workspace/member-ids":
            self._send_json(200, {
                "ok": True,
                "registry": profiles.load_member_id_registry(),
            })
            return
        if clean_path == "/api/state":
            self._send_json(200, {"ok": True, **state_store.snapshot()})
            return
        if clean_path == "/api/data/info":
            running = sum(1 for job in job_queue.list_recent_jobs() if job.get("status") == "running")
            paths = runtime.account_paths()
            self._send_json(200, {"ok": True, "runningJobs": running, "account": runtime.current_account_name(),
                                  **data_backup.info(paths.workspaces_root, paths.runtime_dir)})
            return
        if clean_path == "/api/state/changes":
            query = urllib.parse.parse_qs(parsed.query)
            try:
                since = int((query.get("since") or ["0"])[0])
            except ValueError:
                since = 0
            self._send_json(200, {"ok": True, **state_store.changes_since(since)})
            return
        if clean_path == "/api/scheduler/state":
            count = sum(1 for t in state_store.list_tasks()
                        if isinstance(t.get("schedule"), dict) and not t.get("cycleClosed")
                        and t.get("status") not in ("deleted", "archived"))
            count += sum(1 for t in state_store.get_collection("workbench_task_templates_v1", []) or []
                         if isinstance(t, dict) and t.get("autoRunEnabled"))
            self._send_json(200, {"ok": True, "scheduledCount": count, "updatedAt": state_store.revision()})
            return
        if clean_path == "/api/market/dashboard":
            qs = urllib.parse.parse_qs(parsed.query)
            force_flag = (qs.get("force") or [""])[0].strip().lower() in ("1", "true", "yes")
            try:
                data = market_data.get_market_dashboard(force=force_flag)
                self._send_json(200, data)
            except Exception as exc:
                self._send_json(502, {"ok": False, "error": {"message": f"拉取数据表盘行情失败: {exc}"}})
            return
        super().do_GET()
