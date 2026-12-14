"""模型渠道余额接口。"""

import datetime
import json
import os
import re
import urllib.request

import agent_runtime
from backend import provider_config


class ProviderAPI:
    def _http_get_json_safe(self, url, headers=None, timeout=15):
        req = urllib.request.Request(url, headers=headers or {}, method="GET")
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return resp.status, json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as err:
            err_text = err.read().decode("utf-8", errors="replace")
            try:
                return err.code, json.loads(err_text)
            except Exception:
                return err.code, {"error": {"message": err_text or str(err)}}
        except Exception as exc:
            return 0, {"error": {"message": str(exc)}}

    def _query_openai_relay_balance(self, base_url, api_key):
        """
        依次尝试查询余额：
        1. DeepSeek 官方 & 兼容接口：GET {root}/user/balance
        2. OneAPI / NewAPI 等常见中转站：GET {root}/v1/dashboard/billing/subscription + usage
        """
        headers = {"Authorization": f"Bearer {api_key}"}
        clean_base = base_url.rstrip("/")
        root_base = re.sub(r"/v1$", "", clean_base)

        # 1. 尝试 /user/balance（DeepSeek 官方接口）
        tried = []
        for candidate in (f"{root_base}/user/balance", f"{clean_base}/user/balance"):
            if candidate in tried:
                continue
            tried.append(candidate)
            code, data = self._http_get_json_safe(candidate, headers=headers)
            if code == 200 and isinstance(data, dict) and isinstance(data.get("balance_infos"), list):
                infos = data["balance_infos"]
                if infos:
                    primary = infos[0]
                    currency = str(primary.get("currency") or "CNY").upper()
                    symbol = "¥" if currency == "CNY" else ("$" if currency == "USD" else currency + " ")
                    total_str = str(primary.get("total_balance") or "0.00")
                    granted_str = str(primary.get("granted_balance") or "0.00")
                    topped_str = str(primary.get("topped_up_balance") or "0.00")
                    try:
                        total_num = float(total_str)
                    except ValueError:
                        total_num = 0.0
                    return {
                        "ok": True,
                        "supported": True,
                        "currency": currency,
                        "totalBalance": total_num,
                        "display": f"{symbol}{total_str}",
                        "detail": f"充值 {symbol}{topped_str} · 赠送 {symbol}{granted_str}",
                        "isAvailable": bool(data.get("is_available", True)),
                    }
            if code in (401, 403):
                return {"ok": True, "supported": False, "reason": "API Key 无效或无查询权限"}

        # 2. 尝试 OneAPI / OpenAI Billing 接口（常见中转站）
        sub_url = f"{root_base}/v1/dashboard/billing/subscription"
        code, sub_data = self._http_get_json_safe(sub_url, headers=headers)
        if code == 200 and isinstance(sub_data, dict) and "hard_limit_usd" in sub_data:
            hard_limit = float(sub_data.get("hard_limit_usd") or 0)
            now = datetime.date.today()
            start_str = f"{now.year}-{now.month:02d}-01"
            end_str = (now + datetime.timedelta(days=1)).isoformat()
            usage_url = f"{root_base}/v1/dashboard/billing/usage?start_date={start_str}&end_date={end_str}"
            u_code, u_data = self._http_get_json_safe(usage_url, headers=headers)
            used_usd = 0.0
            if u_code == 200 and isinstance(u_data, dict) and "total_usage" in u_data:
                used_usd = float(u_data.get("total_usage") or 0) / 100.0
            remain = max(0.0, hard_limit - used_usd)
            return {
                "ok": True,
                "supported": True,
                "currency": "USD",
                "totalBalance": remain,
                "display": f"${remain:.2f}",
                "detail": f"总额度 ${hard_limit:.2f} · 已用 ${used_usd:.2f}",
                "isAvailable": remain > 0,
            }

        return {"ok": True, "supported": False, "reason": "当前接口暂不支持 API 查询余额"}

    def _handle_provider_balance(self, req_data, dotenv):
        provider = provider_config.normalize_provider(req_data.get("provider"))
        if provider == "deepseek":
            api_key = (
                (req_data.get("apiKey") or "").strip()
                or os.environ.get("DEEPSEEK_API_KEY")
                or dotenv.get("DEEPSEEK_API_KEY")
                or ""
            )
            base_url = (
                (req_data.get("baseUrl") or "").strip()
                or os.environ.get("DEEPSEEK_BASE_URL")
                or dotenv.get("DEEPSEEK_BASE_URL")
                or provider_config.DEFAULT_DEEPSEEK_BASE_URL
            ).rstrip("/")
            if not api_key:
                self._send_json(200, {"ok": True, "supported": False, "reason": "未配置 API Key"})
                return
            self._send_json(200, self._query_openai_relay_balance(base_url, api_key))
            return

        if provider == "agy_cli":
            cli_path = (
                (req_data.get("baseUrl") or "").strip()
                or os.environ.get("AGY_CLI_PATH")
                or dotenv.get("AGY_CLI_PATH")
                or ""
            )
            self._send_json(200, agent_runtime.fetch_agy_cli_usage(cli_path))
            return

        if provider == "fal":
            self._send_json(200, {"ok": True, "supported": False, "reason": "请在 fal.ai 控制台查看账户余额"})
            return

        if provider == "aliyun":
            api_key = (
                (req_data.get("apiKey") or "").strip()
                or os.environ.get("ALIYUN_API_KEY")
                or os.environ.get("DASHSCOPE_API_KEY")
                or dotenv.get("ALIYUN_API_KEY")
                or dotenv.get("DASHSCOPE_API_KEY")
                or ""
            )
            base_url = (
                (req_data.get("baseUrl") or "").strip()
                or os.environ.get("ALIYUN_BASE_URL")
                or os.environ.get("DASHSCOPE_BASE_URL")
                or dotenv.get("ALIYUN_BASE_URL")
                or dotenv.get("DASHSCOPE_BASE_URL")
                or provider_config.DEFAULT_ALIYUN_BASE_URL
            ).rstrip("/")
            if not api_key:
                self._send_json(200, {"ok": True, "supported": False, "reason": "未配置 API Key"})
                return
            if "aliyuncs.com" in base_url.lower():
                self._send_json(200, {
                    "ok": True,
                    "supported": False,
                    "reason": "阿里云百炼官方暂不支持通过 API Key 查余额（请到百炼控制台账单查看）",
                })
                return
            self._send_json(200, self._query_openai_relay_balance(base_url, api_key))
            return

        # Gemini 分支
        api_key = (
            (req_data.get("apiKey") or "").strip()
            or os.environ.get("GEMINI_API_KEY")
            or dotenv.get("GEMINI_API_KEY")
            or ""
        )
        base_url = (
            (req_data.get("baseUrl") or "").strip()
            or os.environ.get("GEMINI_BASE_URL")
            or dotenv.get("GEMINI_BASE_URL")
            or provider_config.DEFAULT_GEMINI_BASE_URL
        ).rstrip("/")
        if not api_key:
            self._send_json(200, {"ok": True, "supported": False, "reason": "未配置 API Key"})
            return
        if "generativelanguage.googleapis.com" in base_url.lower():
            self._send_json(200, {
                "ok": True,
                "supported": False,
                "reason": "Google 官方不支持通过 API Key 查余额（请到 AI Studio / Cloud 账单查看）",
            })
            return
        self._send_json(200, self._query_openai_relay_balance(base_url, api_key))
