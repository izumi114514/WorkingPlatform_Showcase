"""POST 请求体解析及路由。"""

import json
import os
import re
import subprocess
import urllib.request

import accounts
import agent_runtime
import app_lifecycle
import data_backup
import state_store
import store_ops
from backend import provider_config
from backend import runtime
from backend.execution import cancellation
from backend.execution import job_queue
from backend.workspace import directories
from backend.workspace import member_trash
from backend.workspace import output_files


class PostRoutes:
    def _do_post(self):
        clean_path = self.path.split("?", 1)[0]
        if clean_path in ("/api/client/ping", "/api/client/bye"):
            # 页面在线上报：不带请求体（关窗口时用 sendBeacon 发），不需要登录
            length = int(self.headers.get("Content-Length") or 0)
            if length:
                self.rfile.read(min(length, 4096))
            client_id = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query).get("id", [""])[0]
            if clean_path.endswith("/bye"):
                runtime.APP_PRESENCE.bye(client_id)
            else:
                runtime.APP_PRESENCE.ping(client_id)
            # 页面据此在关闭前提示「有任务正在跑，退出会中断」
            self._send_json(200, {"ok": True, "exitWithApp": app_lifecycle.enabled(), "activeJobs": job_queue.count_active_jobs()})
            return
        allowed_paths = (
            "/api/accounts/login",
            "/api/accounts/avatar",
            "/api/gemini",
            "/api/gemini/models",
            "/api/deepseek",
            "/api/deepseek/models",
            "/api/openai",
            "/api/openai/models",
            "/api/aliyun",
            "/api/aliyun/models",
            "/api/fal/models",
            "/api/provider/balance",
            "/api/agent/execute",
            "/api/agent/start",
            "/api/agent/cancel",
            "/api/agent/resume-rounds",
            "/api/agent/reject-rounds",
            "/api/agy-cli/models",
            "/api/agy-cli/test",
            "/api/agy-cli/review",
            "/api/scheduler/sync",
            "/api/state/commit",
            "/api/state/import",
            "/api/data/backup",
            "/api/data/restore",
            "/api/data/open-backups",
            "/api/workspace/sync",
            "/api/workspace/save-output",
            "/api/workspace/open",
            "/api/workspace/delete",
            "/api/workspace/trash-member",
            "/api/workspace/restore-member",
            "/api/workspace/purge-members",
            "/api/tasks/clear-deleted-outputs",
            "/api/remotion/briefing-preview",
        )
        project_action = clean_path.removeprefix(runtime.PROJECT_API) if clean_path.startswith(runtime.PROJECT_API) else None
        prompt_action = clean_path.removeprefix(runtime.PROMPT_API) if clean_path.startswith(runtime.PROMPT_API) else None
        if (clean_path not in allowed_paths
                and project_action not in runtime.PROJECT_POST_ACTIONS
                and prompt_action not in runtime.PROMPT_POST_ACTIONS):
            self._send_json(404, {"error": {"message": f"未知接口路径: {clean_path}"}})
            return

        try:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length) if length > 0 else b"{}"
            req_data = json.loads(raw.decode("utf-8"))
        except Exception as exc:
            self._send_json(400, {"error": {"message": f"请求体解析失败: {exc}"}})
            return

        if project_action in runtime.PROJECT_POST_ACTIONS:
            self._handle_project_api(project_action, req_data)
            return

        if prompt_action in runtime.PROMPT_POST_ACTIONS:
            self._handle_prompt_api(prompt_action, req_data)
            return

        if clean_path == "/api/accounts/login":
            self._handle_account_login(req_data)
            return

        if clean_path == "/api/accounts/avatar":
            self._handle_account_avatar_save(req_data)
            return

        if clean_path == "/api/remotion/briefing-preview":
            result = agent_runtime.render_briefing_preview(
                req_data.get("motion"),
                provider_config.BRIEFING_PREVIEW_DIR,
                req_data.get("typography"),
                req_data.get("template") or "NewsBriefing",
            )
            if not result.get("ok"):
                self._send_json(409 if result.get("busy") else 500, {"ok": False, "error": {"message": result.get("error")}})
                return
            name = os.path.basename(result["path"])
            self._send_json(200, {"ok": True, "cached": result.get("cached", False),
                                  "url": "/remotion_studio/out/briefing-preview/" + urllib.parse.quote(name)})
            return

        if clean_path.startswith("/api/workspace/"):
            self._handle_workspace_api(clean_path, req_data)
            return

        if clean_path == "/api/tasks/clear-deleted-outputs":
            section = req_data.get("section", "deleted") if isinstance(req_data, dict) else "deleted"
            if section not in ("deleted", "archived"):
                self._send_json(400, {"ok": False, "error": {"message": "仅支持清理历史任务或已删除板块的产出。"}})
                return
            selection = req_data.get("tasks") if isinstance(req_data, dict) and req_data.get("confirmed") is True else None
            if not isinstance(selection, list) or not selection or any(
                not isinstance(item, dict) or not isinstance(item.get("id"), str) or not item["id"]
                or type(item.get("deletedAt")) is not int for item in selection
            ):
                self._send_json(400, {"ok": False, "error": {"message": "请重新确认要清理的任务。"}})
                return
            try:
                result = output_files.clear_deleted_task_outputs(list({item["id"]: item for item in selection}.values()), section=section)
            except (OSError, ValueError, store_ops.StoreOpError, subprocess.SubprocessError) as exc:
                self._send_json(500, {"ok": False, "error": {"message": f"产出清理未完成：{exc}"}})
            else:
                self._send_json(200, {"ok": True, **result})
            return

        if clean_path == "/api/scheduler/sync":
            self._handle_scheduler_sync(req_data)
            return

        if clean_path == "/api/state/commit":
            try:
                result = state_store.commit(
                    collections=req_data.get("collections") or [],
                    tasks=req_data.get("tasks") or [],
                    task_order=req_data.get("taskOrder"),
                )
                self._send_json(200, {"ok": True, **result})
            except state_store.Conflict as exc:
                self._send_json(409, {"ok": False, "conflicts": exc.conflicts,
                                      "error": {"message": "数据已被其他页面或后台更新"}})
            return

        if clean_path == "/api/data/backup":
            try:
                name = data_backup.create_backup("manual")
                self._send_json(200, {"ok": True, "name": name})
            except Exception as exc:
                self._send_json(500, {"ok": False, "error": {"message": f"备份失败：{exc}"}})
            return

        if clean_path == "/api/data/restore":
            try:
                result = data_backup.restore(str(req_data.get("name") or ""))
                try:
                    member_trash.sweep()  # 备份里还在名单上的员工，资料从回收站放回原处
                except Exception as exc:
                    print(f"[员工回收站] 恢复备份后没能整理，稍后自动重试：{exc}")
                self._send_json(200, {"ok": True, **result})
            except (ValueError, FileNotFoundError) as exc:
                self._send_json(400, {"ok": False, "error": {"message": str(exc)}})
            except Exception as exc:
                self._send_json(500, {"ok": False, "error": {"message": f"恢复失败：{exc}"}})
            return

        if clean_path == "/api/data/open-backups":
            backup_dir = runtime.account_paths().backup_dir
            os.makedirs(backup_dir, exist_ok=True)
            directories.open_folder_in_os(backup_dir)
            self._send_json(200, {"ok": True, "path": backup_dir})
            return

        if clean_path == "/api/state/import":
            # 浏览器里的旧数据只属于管理员账号（账号功能上线前的使用者），新账号从空工作台开始
            acct = accounts.current()
            result, already = None, False
            if acct is None or acct.is_admin:
                result = state_store.import_legacy(req_data.get("collections") or {}, req_data.get("tasks") or [])
                already = result is None
            self._send_json(200, {"ok": True, "imported": result is not None, "alreadyImported": already,
                                  **state_store.snapshot()})
            return

        if clean_path == "/api/agent/cancel":
            try:
                outcomes = cancellation.cancel_agent_jobs(
                    str(req_data.get("taskId") or ""),
                    req_data.get("runs"),
                    reason=str(req_data.get("reason") or ""),
                    move_to=str(req_data.get("moveTo") or ""),
                )
                self._send_json(200, {"ok": True, "outcomes": outcomes})
            except ValueError as exc:
                self._send_json(409, {"error": {"message": str(exc)}})
            return

        if clean_path == "/api/agent/reject-rounds":
            try:
                cancellation.reject_round_extension(str(req_data.get("taskId") or ""), str(req_data.get("jobId") or ""),
                                       str(req_data.get("note") or ""))
                self._send_json(200, {"ok": True})
            except (OSError, ValueError) as exc:
                self._send_json(409, {"error": {"message": str(exc)}})
            return

        dotenv = runtime.load_dotenv()

        if clean_path == "/api/provider/balance":
            self._handle_provider_balance(req_data, dotenv)
            return

        if clean_path in ("/api/agent/start", "/api/agent/resume-rounds"):
            if bool(req_data.get("roundResumeJobId")) != (clean_path == "/api/agent/resume-rounds"):
                self._send_json(400, {"error": {"message": "追加执行需要有效的审批记录。"}})
                return
            self._handle_agent_start(req_data, dotenv)
            return

        if clean_path == "/api/agent/execute":
            self._handle_agent_execute(req_data, dotenv)
            return

        if clean_path == "/api/agy-cli/models":
            cli_path = (
                (req_data.get("baseUrl") or "").strip()
                or os.environ.get("AGY_CLI_PATH")
                or dotenv.get("AGY_CLI_PATH")
                or ""
            )
            try:
                models, resolved_bin = agent_runtime.list_agy_cli_models(cli_path)
                self._send_json(200, {"data": models, "cliPath": resolved_bin})
            except Exception as exc:
                self._send_json(400, {"error": {"message": str(exc)}})
            return

        if clean_path == "/api/agy-cli/review":
            custom_path = str(
                req_data.get("baseUrl") or os.environ.get("AGY_CLI_PATH") or dotenv.get("AGY_CLI_PATH") or ""
            ).strip()
            model = str(req_data.get("model") or "").strip()
            prompt = str(req_data.get("prompt") or "").strip()
            if not model or not prompt or len(prompt) > 9000:
                self._send_json(400, {"error": {"message": "缺少主管模型或评议内容无效。"}})
                return
            try:
                text = agent_runtime.review_with_agy_cli(model, custom_path, prompt)
                self._send_json(200, {"ok": True, "text": text})
            except (OSError, RuntimeError, ValueError, subprocess.TimeoutExpired):
                self._send_json(502, {"error": {"message": "Antigravity CLI 未能完成主管评议。"}})
            return

        if clean_path == "/api/agy-cli/test":
            cli_path = (
                (req_data.get("baseUrl") or "").strip()
                or os.environ.get("AGY_CLI_PATH")
                or dotenv.get("AGY_CLI_PATH")
                or ""
            )
            model = (req_data.get("model") or "").strip()
            try:
                res = agent_runtime.test_agy_cli_connection(model=model, custom_path=cli_path)
                self._send_json(200, res)
            except Exception as exc:
                self._send_json(400, {"error": {"message": str(exc)}})
            return

        if clean_path.startswith("/api/deepseek"):
            api_key = (
                os.environ.get("DEEPSEEK_API_KEY")
                or dotenv.get("DEEPSEEK_API_KEY")
                or (req_data.get("apiKey") or "").strip()
            )
            if not api_key:
                self._send_json(
                    400,
                    {"error": {"message": "服务端未配置 DEEPSEEK_API_KEY（请在 .env 或前端配置中填入）"}},
                )
                return

            base_url = (
                os.environ.get("DEEPSEEK_BASE_URL")
                or dotenv.get("DEEPSEEK_BASE_URL")
                or (req_data.get("baseUrl") or provider_config.DEFAULT_DEEPSEEK_BASE_URL).strip()
            ).rstrip("/")

            if clean_path == "/api/deepseek/models":
                upstream_req = urllib.request.Request(
                    f"{base_url}/models",
                    headers={"Authorization": f"Bearer {api_key}"},
                    method="GET",
                )
            else:
                endpoint = base_url if base_url.endswith("/chat/completions") else f"{base_url}/chat/completions"
                payload = req_data.get("payload") or {}
                upstream_req = urllib.request.Request(
                    endpoint,
                    data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                    headers={
                        "Content-Type": "application/json",
                        "Authorization": f"Bearer {api_key}",
                    },
                    method="POST",
                )

            self._forward_request(upstream_req, "DeepSeek")
            return

        if clean_path.startswith("/api/openai"):
            api_key = (
                os.environ.get("OPENAI_API_KEY")
                or dotenv.get("OPENAI_API_KEY")
                or (req_data.get("apiKey") or "").strip()
            )
            if not api_key:
                self._send_json(
                    400,
                    {"error": {"message": "服务端未配置 OPENAI_API_KEY（请在 .env 或前端配置中填入）"}},
                )
                return

            base_url = (
                os.environ.get("OPENAI_BASE_URL")
                or dotenv.get("OPENAI_BASE_URL")
                or (req_data.get("baseUrl") or provider_config.DEFAULT_OPENAI_BASE_URL).strip()
            ).rstrip("/")

            if clean_path == "/api/openai/models":
                upstream_req = urllib.request.Request(
                    f"{base_url}/models",
                    headers={"Authorization": f"Bearer {api_key}"},
                    method="GET",
                )
            elif clean_path == "/api/openai/speech":
                endpoint = base_url if base_url.endswith("/audio/speech") else f"{base_url}/audio/speech"
                payload = req_data.get("payload") or {}
                upstream_req = urllib.request.Request(
                    endpoint,
                    data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                    headers={
                        "Content-Type": "application/json",
                        "Authorization": f"Bearer {api_key}",
                    },
                    method="POST",
                )
            else:
                endpoint = base_url if base_url.endswith("/chat/completions") else f"{base_url}/chat/completions"
                payload = req_data.get("payload") or {}
                upstream_req = urllib.request.Request(
                    endpoint,
                    data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                    headers={
                        "Content-Type": "application/json",
                        "Authorization": f"Bearer {api_key}",
                    },
                    method="POST",
                )

            self._forward_request(upstream_req, "OpenAI")
            return

        if clean_path == "/api/fal/models":
            dotenv = runtime.load_dotenv()
            saved_fal = provider_config.store_providers().get("fal") or {}
            fal_key = (
                (req_data.get("apiKey") or "").strip()
                or (saved_fal.get("apiKey") or "").strip()
                or os.environ.get("FAL_KEY")
                or os.environ.get("FAL_API_KEY")
                or dotenv.get("FAL_KEY")
                or dotenv.get("FAL_API_KEY")
                or ""
            )
            fal_key = re.sub(r"^(?:Key|Bearer)\s+", "", fal_key, flags=re.I).strip()
            if not fal_key:
                self._send_json(
                    400,
                    {"error": {"message": "未提供 fal.ai API Key（请在「配置模型 → fal.ai」或 .env 中填入 FAL_KEY）"}},
                )
                return
            upstream_req = urllib.request.Request(
                "https://api.fal.ai/v1/models?limit=100&status=active",
                headers={
                    "Authorization": f"Key {fal_key}",
                    "User-Agent": "Workbench-ModelFetch/1.0",
                },
                method="GET",
            )
            self._forward_request(upstream_req, "fal.ai")
            return

        if clean_path.startswith("/api/aliyun"):
            api_key = (
                os.environ.get("ALIYUN_API_KEY")
                or os.environ.get("DASHSCOPE_API_KEY")
                or dotenv.get("ALIYUN_API_KEY")
                or dotenv.get("DASHSCOPE_API_KEY")
                or (req_data.get("apiKey") or "").strip()
            )
            if not api_key:
                self._send_json(
                    400,
                    {"error": {"message": "服务端未配置 ALIYUN_API_KEY（请在 .env 或前端配置中填入）"}},
                )
                return

            raw_base = (
                os.environ.get("ALIYUN_BASE_URL")
                or os.environ.get("DASHSCOPE_BASE_URL")
                or dotenv.get("ALIYUN_BASE_URL")
                or dotenv.get("DASHSCOPE_BASE_URL")
                or (req_data.get("baseUrl") or provider_config.DEFAULT_ALIYUN_BASE_URL).strip()
            ).rstrip("/")
            openai_base = agent_runtime._normalize_dashscope_openai_base(raw_base)

            if clean_path == "/api/aliyun/models":
                upstream_req = urllib.request.Request(
                    f"{openai_base}/models",
                    headers={"Authorization": f"Bearer {api_key}"},
                    method="GET",
                )
                try:
                    with urllib.request.urlopen(upstream_req, timeout=30) as resp:
                        upstream_data = json.loads(resp.read().decode("utf-8"))
                except urllib.error.HTTPError as err:
                    err_body = err.read()
                    try:
                        err_json = json.loads(err_body.decode("utf-8", errors="replace"))
                    except Exception:
                        err_json = {"error": {"message": f"阿里云百炼接口返回 HTTP {err.code}"}}
                    self._send_json(err.code, err_json)
                    return
                except Exception as exc:
                    self._send_json(502, {"error": {"message": f"连接阿里云百炼接口失败: {exc}"}})
                    return

                remote_items = upstream_data.get("data") if isinstance(upstream_data, dict) else []
                merged = []
                seen_ids = set()
                for preset in provider_config.ALIYUN_PRESET_VIDEO_MODELS:
                    seen_ids.add(preset["id"])
                    merged.append({"id": preset["id"], "label": preset["label"]})
                if isinstance(remote_items, list):
                    for item in remote_items:
                        if isinstance(item, dict) and isinstance(item.get("id"), str):
                            mid = item["id"].strip()
                            if mid and mid not in seen_ids:
                                seen_ids.add(mid)
                                merged.append({"id": mid, "label": mid})
                self._send_json(200, {"data": merged})
                return

            endpoint = openai_base if openai_base.endswith("/chat/completions") else f"{openai_base}/chat/completions"
            payload = req_data.get("payload") or {}
            upstream_req = urllib.request.Request(
                endpoint,
                data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                headers={
                    "Content-Type": "application/json",
                    "Authorization": f"Bearer {api_key}",
                },
                method="POST",
            )
            self._forward_request(upstream_req, "阿里云百炼")
            return

        # Gemini 代理分支
        api_key = (
            os.environ.get("GEMINI_API_KEY")
            or dotenv.get("GEMINI_API_KEY")
            or (req_data.get("apiKey") or "").strip()
        )
        if not api_key:
            self._send_json(
                400,
                {"error": {"message": "服务端未配置 GEMINI_API_KEY（请在 .env 或前端配置中填入）"}},
            )
            return

        base_url = (
            os.environ.get("GEMINI_BASE_URL")
            or dotenv.get("GEMINI_BASE_URL")
            or (req_data.get("baseUrl") or provider_config.DEFAULT_GEMINI_BASE_URL).strip()
        ).rstrip("/")

        if clean_path == "/api/gemini/models":
            endpoint = f"{base_url}/models?key={urllib.parse.quote(api_key, safe='')}"
            upstream_req = urllib.request.Request(endpoint, method="GET")
        else:
            model = (req_data.get("model") or "").strip()
            if not model:
                self._send_json(400, {"error": {"message": "未指定 Gemini 模型 ID，请先在「配置模型」拉取并添加"}})
                return
            payload = req_data.get("payload") or {}
            endpoint = (
                f"{base_url}/models/{urllib.parse.quote(model, safe='')}:generateContent"
                f"?key={urllib.parse.quote(api_key, safe='')}"
            )
            upstream_req = urllib.request.Request(
                endpoint,
                data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )

        self._forward_request(upstream_req, "Gemini")
