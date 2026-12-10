"""工具轮次预算（30 轮）与追加轮次审批规则测试。不调用真实模型。"""
import json
import os
import tempfile
import unittest
from unittest import mock

from agent import model_loop


def _make_openai_tool_reply(tool_name, args, call_id="call_1"):
    return (
        200,
        {
            "choices": [
                {
                    "finish_reason": "tool_calls",
                    "message": {
                        "role": "assistant",
                        "content": "",
                        "tool_calls": [
                            {
                                "id": call_id,
                                "type": "function",
                                "function": {
                                    "name": tool_name,
                                    "arguments": json.dumps(args, ensure_ascii=False),
                                },
                            }
                        ],
                    },
                }
            ]
        },
    )


def _make_openai_text_reply(text):
    return (
        200,
        {
            "choices": [
                {
                    "finish_reason": "stop",
                    "message": {"role": "assistant", "content": text},
                }
            ]
        },
    )


class RoundBudgetAndExtensionTests(unittest.TestCase):
    def test_total_tool_rounds_is_30_with_countdown_reminders(self):
        self.assertEqual(model_loop.MAX_AGENT_STEPS, 26)
        self.assertEqual(model_loop.DELIVERY_TOOL_ROUNDS, 4)
        self.assertEqual(model_loop.MAX_AGENT_STEPS + model_loop.DELIVERY_TOOL_ROUNDS, 30)

        captured_systems = []
        call_index = {"n": 0}

        def fake_post_model(endpoint, payload, model, **kwargs):
            call_index["n"] += 1
            sys_msg = payload["messages"][0]["content"] if payload["messages"][0]["role"] == "system" else ""
            captured_systems.append((call_index["n"], sys_msg, "tools" in payload))
            if call_index["n"] <= 30:
                return _make_openai_tool_reply("list_files", {"path": ""}, call_id=f"c_{call_index['n']}")
            return _make_openai_text_reply(
                '[[ROUND_EXTENSION]]{"rounds": 2, "nextTool": "write_file", '
                '"remaining": "将已整理的新闻写入 结果展示/速览.md 并检查交付"}[[/ROUND_EXTENSION]]'
            )

        with tempfile.TemporaryDirectory() as root, \
                mock.patch.object(model_loop, "_post_model", fake_post_model):
            data_dir = os.path.join(root, "过程资料", "data")
            os.makedirs(data_dir, exist_ok=True)
            with open(os.path.join(data_dir, "candidates.json"), "w", encoding="utf-8") as fh:
                fh.write("[]")

            round_request = {}
            text, steps, approval, error = model_loop._run_deepseek_loop(
                api_key="k",
                base_url="https://example.invalid",
                model="deepseek-flash",
                system_instruction="基础规则",
                user_prompt="搜寻今日新闻",
                sandbox_root=root,
                workspace_dir="0001_test",
                folder_name="run1",
                permission_level="full_in_sandbox",
                approval_granted=False,
                round_request=round_request,
            )

        self.assertEqual(error, "")
        self.assertIsNotNone(approval)
        self.assertEqual(approval["extraToolRounds"], 2)
        self.assertIn("已用完 30 轮工具执行", approval["reason"])
        self.assertIn("candidates.json", approval["reason"])
        self.assertEqual(round_request["usedRounds"], 30)
        self.assertEqual(round_request["extraRounds"], 2)
        self.assertEqual(len(captured_systems), 31)

        # 第 26 轮还没到收尾提示；第 27~30 轮依次提示剩余 4、3、2、1 轮；第 31 轮关闭工具并给追加提示
        self.assertNotIn("请开始收尾", captured_systems[25][1])
        self.assertTrue(captured_systems[25][2])
        for offset, expected_left in enumerate((4, 3, 2, 1), start=26):
            self.assertIn(f"当前还剩 {expected_left} 轮工具调用", captured_systems[offset][1])
            self.assertTrue(captured_systems[offset][2])
        self.assertIn("[[ROUND_EXTENSION]]", captured_systems[30][1])
        self.assertIn("严禁返回 error_report", captured_systems[30][1])
        self.assertFalse(captured_systems[30][2])

    def test_round_extension_allowed_with_research_progress_before_write_file(self):
        with tempfile.TemporaryDirectory() as root:
            ext = {}
            steps = [
                {"tool": "web_search", "args": "今日新闻", "ok": True, "summary": "检索到 10 条结果"},
                {"tool": "fetch_url", "args": "https://example.com/news", "ok": True, "summary": "HTTP 200"},
            ]
            reply = (
                '[[ROUND_EXTENSION]]{"rounds": 2, "nextTool": "write_file", '
                '"remaining": "将已核实的10条新闻写入 结果展示/速览.md"}[[/ROUND_EXTENSION]]'
            )
            req, err = model_loop._round_limit_reply(reply, steps, root, ext, None, [])
            self.assertEqual(err, "")
            self.assertIsNotNone(req)
            self.assertEqual(req["extraToolRounds"], 2)
            self.assertIn("待执行 write_file", req["reason"])
            self.assertEqual(ext["extraRounds"], 2)

    def test_round_extension_still_blocks_probe_loop_and_empty_search_continuation(self):
        with tempfile.TemporaryDirectory() as root:
            # 1) 连续 4 次环境探针脚本，拒绝追加
            probe_steps = [
                {"tool": "run_python", "args": "过程资料/code/check_env.py", "ok": True, "summary": "ok"},
                {"tool": "run_python", "args": "过程资料/code/inspect_api.py", "ok": True, "summary": "ok"},
                {"tool": "run_python", "args": "过程资料/code/test_1.py", "ok": True, "summary": "ok"},
                {"tool": "run_python", "args": "过程资料/code/check_2.py", "ok": True, "summary": "ok"},
            ]
            reply = (
                '[[ROUND_EXTENSION]]{"rounds": 2, "nextTool": "write_file", '
                '"remaining": "写入最终新闻成品并完成交付"}[[/ROUND_EXTENSION]]'
            )
            req, err = model_loop._round_limit_reply(reply, probe_steps, root, {}, None, [])
            self.assertIsNone(req)
            self.assertIn("重复环境检查", err)

            # 2) 无成品、无过程数据，且下一步仍是非交付类检索工具，拒绝追加
            search_steps = [
                {"tool": "web_search", "args": "q1", "ok": True, "summary": "ok"},
            ]
            search_reply = (
                '[[ROUND_EXTENSION]]{"rounds": 3, "nextTool": "web_search", '
                '"remaining": "继续多搜几轮新闻再整理"}[[/ROUND_EXTENSION]]'
            )
            req2, err2 = model_loop._round_limit_reply(search_reply, search_steps, root, {}, None, [])
            self.assertIsNone(req2)
            self.assertIn("尚未完成可继续交付的步骤", err2)

    def test_error_report_requesting_extra_rounds_converts_to_approval_and_resumes(self):
        err_reply = (
            "本次执行未能产出交付文件。\n"
            "```error_report\n"
            + json.dumps(
                {
                    "title": "新闻成品.md未落盘，工具轮次耗尽",
                    "reason": "已完成经济、科技各8条新闻抓取与核验，但在写入 结果展示/速览.md 之前工具调用轮次结束。",
                    "humanAction": "请为本任务追加一轮执行权限（仅需一次 write_file 即可完成落盘）。",
                },
                ensure_ascii=False,
            )
            + "\n```"
        )

        # 构造刚好跑完 30 轮工具后的最后一轮回复（直接走 DeepSeek 循环验证）
        responses = [
            _make_openai_tool_reply("web_search", {"query": "今日新闻"}, call_id=f"c_{i}")
            for i in range(30)
        ] + [_make_openai_text_reply(err_reply)]

        def fake_post_model(endpoint, payload, model, **kwargs):
            return responses.pop(0)

        def fake_execute_tool(name, args, sandbox_root, **kwargs):
            if name == "web_search":
                data_dir = os.path.join(sandbox_root, "过程资料", "data")
                os.makedirs(data_dir, exist_ok=True)
                with open(os.path.join(data_dir, "candidates.json"), "w", encoding="utf-8") as fh:
                    fh.write('[{"title":"新闻1"}]')
                return {"ok": True, "query": args.get("query", ""), "results": [{"title": "新闻1"}]}
            if name == "write_file":
                target = os.path.join(sandbox_root, args["path"])
                os.makedirs(os.path.dirname(target), exist_ok=True)
                with open(target, "w", encoding="utf-8") as fh:
                    fh.write(args["content"])
                return {"ok": True, "path": args["path"], "bytes": len(args["content"].encode("utf-8"))}
            return {"ok": True}

        with tempfile.TemporaryDirectory() as root, \
                mock.patch.object(model_loop, "_post_model", fake_post_model), \
                mock.patch.object(model_loop, "execute_tool", fake_execute_tool):
            round_request = {}
            text, steps, approval, error = model_loop._run_deepseek_loop(
                api_key="k",
                base_url="https://example.invalid",
                model="deepseek-flash",
                system_instruction="系统规范",
                user_prompt="搜寻新闻并写 md",
                sandbox_root=root,
                workspace_dir="0001_test",
                folder_name="run1",
                permission_level="full_in_sandbox",
                approval_granted=False,
                round_request=round_request,
            )
            self.assertEqual(error, "")
            self.assertIsNotNone(approval)
            self.assertEqual(approval["extraToolRounds"], 2)
            self.assertIn("write_file", approval["proposedAction"])
            self.assertEqual(round_request["usedRounds"], 30)

            # 模拟负责人批准追加后，从断点恢复并完成落盘
            resume_responses = [
                _make_openai_tool_reply(
                    "write_file",
                    {"path": "结果展示/速览.md", "content": "# 速览\n新闻1"},
                    call_id="resume_1",
                ),
                _make_openai_text_reply("已写入 结果展示/速览.md，完成交付。"),
            ]
            responses.extend(resume_responses)
            r_text, r_steps, r_approval, r_error = model_loop._run_deepseek_loop(
                api_key="k",
                base_url="https://example.invalid",
                model="deepseek-flash",
                system_instruction="系统规范",
                user_prompt="搜寻新闻并写 md",
                sandbox_root=root,
                workspace_dir="0001_test",
                folder_name="run1",
                permission_level="full_in_sandbox",
                approval_granted=False,
                round_checkpoint=round_request,
            )
            self.assertEqual(r_error, "")
            self.assertIsNone(r_approval)
            self.assertIn("完成交付", r_text)
            self.assertTrue(os.path.isfile(os.path.join(root, "结果展示", "速览.md")))

    def test_genuine_error_report_is_not_converted_to_round_approval(self):
        real_err = (
            "```error_report\n"
            + json.dumps(
                {
                    "title": "百炼账户欠费，无法生成配图",
                    "reason": "阿里云接口返回 Arrearage 错误。",
                    "humanAction": "请先充值百炼账户后再重新执行。",
                },
                ensure_ascii=False,
            )
            + "\n```"
        )
        self.assertIsNone(model_loop._extract_error_extension_plan(real_err))

        with tempfile.TemporaryDirectory() as root:
            req, err = model_loop._round_limit_reply(
                real_err,
                [{"tool": "web_search", "args": "q", "ok": True, "summary": "ok"}],
                root,
                {},
                None,
                [],
            )
            self.assertIsNone(req)
            self.assertEqual(err, "")

    def test_gemini_loop_converts_error_extension_request_to_approval(self):
        err_reply = (
            "```error_report\n"
            + json.dumps(
                {
                    "title": "工具轮次耗尽，成品未写入",
                    "reason": "素材已核验完成，但工具调用轮次结束前尚未执行 write_file。",
                    "humanAction": "请追加两轮执行权限完成 结果展示/简报.md 落盘。",
                },
                ensure_ascii=False,
            )
            + "\n```"
        )
        responses = [
            (
                200,
                {
                    "candidates": [
                        {
                            "finishReason": "STOP",
                            "content": {
                                "role": "model",
                                "parts": [{"functionCall": {"name": "web_search", "args": {"query": "今日新闻"}}}],
                            },
                        }
                    ]
                },
            )
            for _ in range(30)
        ] + [
            (
                200,
                {
                    "candidates": [
                        {
                            "finishReason": "STOP",
                            "content": {"role": "model", "parts": [{"text": err_reply}]},
                        }
                    ]
                },
            )
        ]

        def fake_post_model(endpoint, payload, model, **kwargs):
            return responses.pop(0)

        def fake_execute_tool(name, args, sandbox_root, **kwargs):
            return {"ok": True, "query": args.get("query", ""), "results": [{"title": "新闻1"}]}

        with tempfile.TemporaryDirectory() as root, \
                mock.patch.object(model_loop, "_post_model", fake_post_model), \
                mock.patch.object(model_loop, "execute_tool", fake_execute_tool):
            round_request = {}
            text, steps, approval, error = model_loop._run_gemini_loop(
                api_key="k",
                base_url="https://example.invalid",
                model="gemini-2.5-flash",
                system_instruction="系统规范",
                user_prompt="搜寻新闻并写 md",
                sandbox_root=root,
                workspace_dir="0001_test",
                folder_name="run1",
                permission_level="full_in_sandbox",
                approval_granted=False,
                round_request=round_request,
            )
        self.assertEqual(error, "")
        self.assertIsNotNone(approval)
        self.assertEqual(approval["extraToolRounds"], 2)
        self.assertIn("已用完 30 轮工具执行", approval["reason"])
        self.assertIn("write_file", approval["proposedAction"])
        self.assertEqual(round_request["usedRounds"], 30)


if __name__ == "__main__":
    unittest.main()
