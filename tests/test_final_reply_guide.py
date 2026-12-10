"""常规工具员工的系统提示词：交了成品文件时，最后的回复只写执行汇报，不再把正文贴一遍。不调用真实模型。"""
import json
import os
import tempfile
import unittest
from unittest import mock

import agent_runtime as ar
from agent import model_loop


class FinalReplyGuideTests(unittest.TestCase):
    def test_text_member_is_told_to_keep_the_final_reply_a_short_report(self):
        captured = {}

        def fake_loop(api_key, base_url, model, system_instruction, *args, **kwargs):
            captured["system"] = system_instruction
            return "今日新闻已整理完成。", [], None, ""

        with tempfile.TemporaryDirectory() as root, \
                mock.patch.object(ar, "_run_deepseek_loop", fake_loop):
            result = ar.run_agent_task(
                provider="deepseek",
                api_key="test-key",
                base_url="https://example.invalid",
                model="deepseek-flash",
                system_instruction="",
                user_prompt="整理今天的新闻。",
                sandbox_root=root,
                workspace_dir="0001_test",
                folder_name="20261208_000000_test_round1_step1",
                member={"id": "m1", "name": "写手", "modelMode": "text"},
                task={"id": "t1", "title": "新闻", "note": "整理今天的新闻。"},
                model_mode="text",
            )
        self.assertTrue(result.get("ok"), result)
        system = captured["system"]
        self.assertIn("最终回复只写一份简短的执行汇报", system)
        self.assertIn("不要把文件里的正文再完整贴一遍", system)
        self.assertIn("最终回复就是交付正文本身", system)


class DsmlToolCallRecoveryTests(unittest.TestCase):
    def test_extract_dsml_tool_calls_from_deepseek_markup(self):
        sample = (
            "<｜｜DSML｜｜ calls>\n"
            '<｜｜DSML｜｜ invoke name="run_python">\n'
            '<｜｜DSML｜｜ parameter name="code" string="true">print(123)\nprint(456)</｜｜DSML｜｜ parameter>\n'
            '<｜｜DSML｜｜ parameter name="script_name" string="true">过程资料/code/fix_len2.py</｜｜DSML｜｜ parameter>\n'
            "</｜｜DSML｜｜ invoke>\n"
            "</｜｜DSML｜｜ calls>"
        )
        calls = model_loop._extract_dsml_tool_calls(sample, {"run_python", "write_file"}, step_idx=5)
        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0]["function"]["name"], "run_python")
        args = json.loads(calls[0]["function"]["arguments"])
        self.assertEqual(args["script_name"], "过程资料/code/fix_len2.py")
        self.assertIn("print(456)", args["code"])
        self.assertEqual(model_loop._strip_dsml_blocks(sample), "")
        # 不在白名单的工具会被过滤
        self.assertEqual(model_loop._extract_dsml_tool_calls(sample, {"write_file"}), [])

    def test_mid_round_dsml_tool_call_is_executed_and_completes(self):
        dsml_reply = (
            "<｜｜DSML｜｜ calls>\n"
            '<｜｜DSML｜｜ invoke name="write_file">\n'
            '<｜｜DSML｜｜ parameter name="path" string="true">结果展示/news.md</｜｜DSML｜｜ parameter>\n'
            '<｜｜DSML｜｜ parameter name="content" string="true"># 今日产经新闻\n正文内容</｜｜DSML｜｜ parameter>\n'
            "</｜｜DSML｜｜ invoke>\n"
            "</｜｜DSML｜｜ calls>"
        )
        responses = [
            (200, {"choices": [{"finish_reason": "stop", "message": {"role": "assistant", "content": dsml_reply}}]}),
            (200, {"choices": [{"finish_reason": "stop", "message": {"role": "assistant", "content": "已生成 结果展示/news.md，完成交付。"}}]}),
        ]

        def fake_post_model(endpoint, payload, model, **kwargs):
            return responses.pop(0)

        with tempfile.TemporaryDirectory() as root, \
                mock.patch.object(model_loop, "_post_model", fake_post_model):
            text, steps, approval, error = model_loop._run_deepseek_loop(
                api_key="k",
                base_url="https://example.invalid",
                model="deepseek-flash",
                system_instruction="",
                user_prompt="写新闻",
                sandbox_root=root,
                workspace_dir="0001_test",
                folder_name="run1",
                permission_level="full_in_sandbox",
                approval_granted=False,
            )
            self.assertEqual(error, "")
            self.assertIsNone(approval)
            self.assertIn("完成交付", text)
            self.assertEqual(len(steps), 1)
            self.assertEqual(steps[0]["tool"], "write_file")
            self.assertTrue(os.path.isfile(os.path.join(root, "结果展示", "news.md")))

    def test_final_round_dsml_gets_one_clean_wrapup_retry(self):
        dsml_final = (
            "<｜｜DSML｜｜ calls>\n"
            '<｜｜DSML｜｜ invoke name="run_python">\n'
            '<｜｜DSML｜｜ parameter name="code" string="true">print(1)</｜｜DSML｜｜ parameter>\n'
            "</｜｜DSML｜｜ invoke>\n"
            "</｜｜DSML｜｜ calls>"
        )
        responses = [
            (200, {"choices": [{"finish_reason": "stop", "message": {"role": "assistant", "content": dsml_final}}]}),
            (200, {"choices": [{"finish_reason": "stop", "message": {"role": "assistant", "content": "已完成速览稿并写入结果展示目录。"}}]}),
        ]

        def fake_post_model(endpoint, payload, model, **kwargs):
            return responses.pop(0)

        checkpoint = {
            "dialogue": [{"role": "user", "content": "搜寻新闻"}],
            "toolSteps": [],
            "usedRounds": 20,
            "extraRounds": 0,
        }
        with tempfile.TemporaryDirectory() as root, \
                mock.patch.object(model_loop, "_post_model", fake_post_model):
            text, steps, approval, error = model_loop._run_deepseek_loop(
                api_key="k",
                base_url="https://example.invalid",
                model="deepseek-flash",
                system_instruction="",
                user_prompt="搜寻新闻",
                sandbox_root=root,
                workspace_dir="0001_test",
                folder_name="run1",
                permission_level="full_in_sandbox",
                approval_granted=False,
                round_checkpoint=checkpoint,
            )
            self.assertEqual(error, "")
            self.assertIsNone(approval)
            self.assertIn("已完成速览稿", text)


if __name__ == "__main__":
    unittest.main()
