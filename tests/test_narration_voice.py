"""分段配音的音色选择：工作台里选定的音色优先，任务正文写明的音色例外，没选用默认。不真正合成音频。"""
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import agent_runtime as ar


class NarrationVoiceTests(unittest.TestCase):
    def run_tool(self, args, voices, task_text=""):
        captured = {}

        def fake_segments(storyboard, clips, settings, *rest, **kwargs):
            captured.update(settings)
            return {"ok": True}

        with tempfile.TemporaryDirectory() as root:
            Path(root, "分镜.json").write_text('{"scenes": []}', encoding="utf-8")
            credentials = lambda engine: ("key", "https://example.invalid")
            with mock.patch.object(ar.narration_workflow, "synthesize_segments", fake_segments), \
                    ar._narration_tools(credentials, lambda stage: None, None, voices, task_text):
                result = ar.tool_synthesize_narration_segments(dict({"storyboard_file": "分镜.json"}, **args), root)
        self.assertTrue(result.get("ok"), result)
        return captured["voice"]

    def test_selected_voice_is_used_and_default_when_none(self):
        self.assertEqual(self.run_tool({"engine": "qwen"}, {"qwen": "Serena"}), "Serena")
        self.assertEqual(self.run_tool({"engine": "gemini"}, {"qwen": "Serena"}), "Kore")
        self.assertEqual(self.run_tool({"engine": "qwen"}, {}), ar.dashscope_tts.DEFAULT_VOICE)

    def test_selected_voice_wins_over_a_voice_the_model_picked(self):
        self.assertEqual(self.run_tool({"engine": "gemini", "voice": "Puck"}, {"gemini": "Leda"}), "Leda")

    def test_voice_named_in_the_task_text_wins(self):
        voice = self.run_tool({"engine": "gemini", "voice": "Puck"}, {"gemini": "Leda"}, "配音请用 Puck 音色")
        self.assertEqual(voice, "Puck")

    def test_choose_rule(self):
        self.assertEqual(ar.choose_narration_voice("qwen", "", "", "", "Cherry"), "Cherry")
        self.assertEqual(ar.choose_narration_voice("qwen", "Ethan", "", "", "Cherry"), "Ethan")

    def run_dedicated_tts(self, mode, voices, available_piper=None):
        captured = {}

        def fake_qwen(text, output_path, api_key, base_url, model=None, voice=None, **kwargs):
            captured["voice"] = voice
            Path(output_path).write_bytes(b"RIFF" + b"\x00" * 2048)
            return 1.5

        def fake_piper(text, output_path, voice=None, **kwargs):
            captured["voice"] = voice
            Path(output_path).write_bytes(b"RIFF" + b"\x00" * 2048)
            return 1.5

        with tempfile.TemporaryDirectory() as root:
            patches = [
                mock.patch.object(ar.dashscope_tts, "synthesize", fake_qwen),
                mock.patch.object(ar.piper_tts, "synthesize", fake_piper),
            ]
            if available_piper is not None:
                patches.append(mock.patch.object(ar.piper_tts, "available_voices", lambda: available_piper))
            with patches[0], patches[1]:
                ctx = patches[2] if len(patches) > 2 else mock.MagicMock()
                with ctx:
                    result = ar.run_agent_task(
                        provider="aliyun" if mode == "cloud_tts" else "local",
                        api_key="test-key",
                        base_url="https://example.invalid",
                        model="qwen3-tts-flash" if mode == "cloud_tts" else "local_piper",
                        system_instruction="",
                        user_prompt="这是一段测试配音稿件。",
                        sandbox_root=root,
                        workspace_dir="0011_test",
                        folder_name="20261207_000000_test_round1_step1",
                        member={"id": "m1", "name": "配音员", "modelMode": mode, "ttsVoice": "Kore"},
                        task={"id": "t1", "title": "配音测试", "note": "这是一段测试配音稿件。"},
                        model_mode=mode,
                        tts_voice="Kore",
                        tts_script="这是一段测试配音稿件。",
                        narration_voices=voices,
                    )
        self.assertTrue(result.get("ok"), result)
        return captured["voice"]

    def test_cloud_tts_member_uses_selected_qwen_voice_or_default(self):
        self.assertEqual(self.run_dedicated_tts("cloud_tts", {"qwen": "Neil"}), "Neil")
        self.assertEqual(self.run_dedicated_tts("cloud_tts", {}), ar.dashscope_tts.DEFAULT_VOICE)

    def test_local_tts_member_uses_selected_piper_voice_or_default(self):
        voices = [ar.piper_tts.DEFAULT_VOICE, "zh_CN-chaowen-medium"]
        self.assertEqual(
            self.run_dedicated_tts("local_tts", {"piper": "zh_CN-chaowen-medium"}, available_piper=voices),
            "zh_CN-chaowen-medium",
        )
        self.assertEqual(
            self.run_dedicated_tts("local_tts", {"piper": "deleted-voice"}, available_piper=voices),
            ar.piper_tts.DEFAULT_VOICE,
        )


if __name__ == "__main__":
    unittest.main()
