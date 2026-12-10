"""推理强度：各家原生档位原样放进对应请求字段，模型不认时去掉参数重试并在任务历程里留提示。不调用真实模型。"""
import json
import tempfile
import unittest
from unittest import mock

import agent_runtime as ar
import agent.model_loop as ar_model_loop

REPLY = "今天的科技新闻主要有三条：一是某公司发布新芯片；二是某应用更新隐私条款；三是某机构公布行业报告。"


def text_reply(text=REPLY):
    return 200, {"choices": [{"message": {"content": text}, "finish_reason": "stop"}]}


def gemini_reply(text=REPLY):
    return 200, {"candidates": [{"content": {"parts": [{"text": text}]}, "finishReason": "STOP"}]}


def run_text_task(provider, model, effort, fake_post):
    sent = []

    def post(url, payload, headers=None, **kwargs):
        sent.append(dict(json.loads(json.dumps(payload)), _url=url))
        return fake_post(payload)

    task = {"id": "t1", "title": "新闻", "note": "用三句话总结今天的科技新闻。"}
    with tempfile.TemporaryDirectory() as root, mock.patch.object(ar_model_loop, "_post_json", post):
        result = ar.run_agent_task(
            provider=provider, api_key="test-key", base_url="https://example.invalid", model=model,
            system_instruction="", user_prompt=task["note"], sandbox_root=root, workspace_dir="0001_test",
            folder_name="20261208_000000_test_round1_step1", member={"id": "m1", "name": "写手", "modelMode": "text"},
            task=task, model_mode="text", reasoning_effort=effort,
        )
    return result, sent


class ReasoningFieldsTests(unittest.TestCase):
    def fields(self, provider, level, model="m"):
        with ar_model_loop._reasoning_effort(provider, level):
            return ar_model_loop._reasoning_fields(model)

    def test_native_values_go_into_each_vendors_field(self):
        self.assertEqual(self.fields("deepseek", "max"), {"reasoning_effort": "max", "thinking": {"type": "enabled"}})
        self.assertEqual(self.fields("deepseek", "none"), {"thinking": {"type": "disabled"}})
        self.assertEqual(self.fields("openai", "minimal"), {"reasoning_effort": "minimal"})
        self.assertEqual(self.fields("aliyun", "on"), {"enable_thinking": True})
        self.assertEqual(self.fields("aliyun", "off"), {"enable_thinking": False})
        self.assertEqual(self.fields("gemini", "budget:0", "gemini-2.5-flash"),
                         {"generationConfig": {"thinkingConfig": {"thinkingBudget": 0}}})
        self.assertEqual(self.fields("gemini", "budget:-1", "gemini-2.5-pro"),
                         {"generationConfig": {"thinkingConfig": {"thinkingBudget": -1}}})
        self.assertEqual(self.fields("gemini", "xhigh", "gemini-4-neon"),
                         {"generationConfig": {"thinkingConfig": {"thinkingLevel": "xhigh"}}})

    def test_default_or_unknown_level_sends_nothing(self):
        self.assertEqual(self.fields("deepseek", ""), {})
        self.assertEqual(self.fields("deepseek", "extreme"), {})
        self.assertEqual(self.fields("aliyun", "high"), {})
        self.assertEqual(ar_model_loop._reasoning_fields("m"), {})


class ReasoningRequestTests(unittest.TestCase):
    def test_deepseek_request_carries_the_chosen_effort(self):
        result, sent = run_text_task("deepseek", "deepseek-v4", "low", lambda p: text_reply())
        self.assertEqual(sent[0]["reasoning_effort"], "low")
        self.assertEqual(sent[0]["thinking"], {"type": "enabled"})
        self.assertNotIn("reasoning_effort", [s["tool"] for s in result["toolSteps"]])

    def test_openai_goes_to_chat_completions_not_gemini(self):
        result, sent = run_text_task("openai", "gpt-5", "xhigh", lambda p: text_reply())
        self.assertEqual(sent[0]["_url"], "https://example.invalid/chat/completions")
        self.assertEqual(sent[0]["reasoning_effort"], "xhigh")
        self.assertFalse(result["errorReport"])

    def test_gemini_request_merges_thinking_config(self):
        result, sent = run_text_task("gemini", "gemini-2.5-pro", "budget:8192", lambda p: gemini_reply())
        self.assertEqual(sent[0]["generationConfig"], {"thinkingConfig": {"thinkingBudget": 8192}})

    def test_no_effort_keeps_the_request_unchanged(self):
        _, sent = run_text_task("deepseek", "deepseek-v4", "", lambda p: text_reply())
        self.assertNotIn("reasoning_effort", sent[0])
        self.assertNotIn("thinking", sent[0])

    def test_rejected_effort_falls_back_once_and_leaves_a_visible_step(self):
        def fake(payload):
            if "enable_thinking" in payload:
                return 400, {"error": {"message": "parameter.enable_thinking must be set to false for non-streaming calls"}}
            return text_reply()

        result, sent = run_text_task("aliyun", "qwen-plus", "on", fake)
        self.assertTrue(sent[0]["enable_thinking"])
        self.assertNotIn("enable_thinking", sent[1])
        # 确认不支持后，后续请求不再带推理参数
        self.assertFalse(any("enable_thinking" in s for s in sent[1:]))
        notes = [s for s in result["toolSteps"] if s["tool"] == ar.REASONING_UNSUPPORTED_TOOL]
        self.assertEqual(len(notes), 1)
        self.assertFalse(notes[0]["ok"])
        self.assertEqual(notes[0]["summary"], ar.REASONING_UNSUPPORTED_SUMMARY)

    def test_unrelated_400_is_not_blamed_on_the_effort(self):
        result, sent = run_text_task("deepseek", "deepseek-v4", "high",
                                     lambda p: (400, {"error": {"message": "context too long"}}))
        self.assertEqual(len(sent), 2)
        self.assertNotIn(ar.REASONING_UNSUPPORTED_TOOL, [s["tool"] for s in result["toolSteps"]])
        self.assertTrue(result["errorReport"])


if __name__ == "__main__":
    unittest.main()
