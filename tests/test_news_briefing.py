"""新闻简报模板：参数检查、时间轴换算和 Skill 注入。不真正渲染视频。"""
import json
import os
import tempfile
import unittest
import wave
from pathlib import Path

import agent_runtime as ar
from agent_runtime import audio_hash

EXAMPLES = Path(ar.REMOTION_STUDIO_DIR) / "src" / "newsbrief" / "examples"


def example(name):
    return json.loads((EXAMPLES / name).read_text(encoding="utf-8"))


class NewsBriefingTests(unittest.TestCase):
    def test_bundled_examples_pass_validation(self):
        for name in ("example-economy.json", "example-tech.json"):
            with self.subTest(name=name):
                self.assertEqual(ar._validate_briefing_props(example(name)), [])
        charts = {story["chart"]["type"] for story in example("example-economy.json")["stories"]}
        self.assertEqual(charts, {"trend", "rings", "bars", "gauge", "timeline", "hub", "stats"})

    def test_validation_lists_every_problem_at_once(self):
        props = example("example-economy.json")
        props["stories"][0]["chart"] = {"type": "pie"}
        props["stories"][1]["mood"] = "happy"
        del props["stories"][2]["keyData"]
        problems = ar._validate_briefing_props(props)
        self.assertEqual(len(problems), 3)
        self.assertIn("pie", problems[0])
        self.assertIn(["props 必须有非空的 stories 列表（新闻简报用 stories，不是 NewsFlash 的 items）"],
                      [ar._validate_briefing_props({"items": [{}]})])

    def test_render_rejects_bad_props_before_touching_remotion(self):
        with tempfile.TemporaryDirectory() as root:
            result = ar.tool_render_remotion_video(
                {"mode": "template", "template": "新闻简报", "filename": "a.mp4", "props": "{\"stories\": []}"}, root)
            if "Node.js" in str(result.get("error")) or "尚未完成安装" in str(result.get("error")):
                self.skipTest("本机没有 Remotion 运行时")
            self.assertFalse(result["ok"])
            self.assertIn("stories", result["error"])

    def _timeline(self, root, starts, duration_ms):
        audio = Path(root) / "a.wav"
        with wave.open(str(audio), "wb") as fh:
            fh.setnchannels(1)
            fh.setsampwidth(2)
            fh.setframerate(8000)
            fh.writeframes(b"\0\0" * 80)
        timeline = {
            "audioSha256": audio_hash(str(audio)),
            "durationMs": duration_ms,
            "sections": [{"startMs": s, "needsReview": False} for s in starts],
            "captions": [{"startMs": 100, "endMs": 900, "text": "第一句"}],
        }
        (Path(root) / "t.json").write_text(json.dumps(timeline), encoding="utf-8")
        return str(audio)

    def test_bare_timeline_maps_each_section_to_a_story(self):
        with tempfile.TemporaryDirectory() as root:
            audio = self._timeline(root, [200, 5000, 9000], 12000)
            stories = [{}, {}, {}]
            frames = ar._read_narration_frames(root, "t.json", audio, stories, 30, allow_bare=True)
            self.assertEqual(frames["itemStarts"], [6, 150, 270])
            self.assertEqual((frames["outroStart"], frames["totalFrames"]), (360, 360))
            # 同一份时间轴给 NewsFlash 用（不允许缺开场结尾）仍然报错
            with self.assertRaises(ValueError):
                ar._read_narration_frames(root, "t.json", audio, stories, 30)

    def test_full_timeline_keeps_intro_and_outro_sections(self):
        with tempfile.TemporaryDirectory() as root:
            audio = self._timeline(root, [0, 3000, 8000, 11000], 14000)
            frames = ar._read_narration_frames(root, "t.json", audio, [{}, {}], 30, allow_bare=True)
            self.assertEqual(frames["itemStarts"], [90, 240])
            self.assertEqual((frames["outroStart"], frames["totalFrames"]), (330, 420))

    def test_skill_is_injected_and_mentions_every_chart(self):
        skill = ar.load_briefing_skill()
        self.assertIn("NewsBriefing", skill)
        for kind in ("trend", "rings", "bars", "gauge", "timeline", "hub", "stats"):
            self.assertIn(f"`{kind}`", skill)
        guide = json.loads((Path(ar.REMOTION_STUDIO_DIR) / "src" / "newsbrief" / "guide.json").read_text(encoding="utf-8"))
        for group in guide["groups"]:
            for item in group["items"]:
                self.assertTrue(os.path.isfile(Path(ar.PROJECT_ROOT_DIR) / item["path"]), item["path"])

    def test_briefing2_skill_guide_and_layout_validation(self):
        skill2 = ar.load_briefing2_skill()
        self.assertIn("NewsBriefing2", skill2)
        self.assertIn("竖屏模式", skill2)
        guide2 = json.loads((Path(ar.REMOTION_STUDIO_DIR) / "src" / "newsbrief2" / "guide.json").read_text(encoding="utf-8"))
        self.assertEqual(guide2["composition"], "NewsBriefing2")
        for group in guide2["groups"]:
            for item in group["items"]:
                self.assertTrue(os.path.isfile(Path(ar.PROJECT_ROOT_DIR) / item["path"]), item["path"])
        props = example("example-economy.json")
        props["stories"][0]["layout"] = "chart"
        props["stories"][1]["layout"] = "number"
        self.assertEqual(ar._validate_briefing_props(props), [])
        props["stories"][0]["layout"] = "unknown"
        problems = ar._validate_briefing_props(props)
        self.assertEqual(len(problems), 1)
        self.assertIn("layout", problems[0])

    def test_briefing2_portrait_toggle_preview_and_render(self):
        from unittest import mock
        import agent.tools_video as ar_video
        real_isfile = os.path.isfile

        self.assertEqual(ar.clean_briefing_motion({"portrait": True, "pace": 1.4}), {"portrait": True, "pace": 1.4})
        self.assertEqual(ar.clean_briefing_motion({"portrait": "yes"}), {})

        calls, cmds = [], []

        def fake_run(cmd, **kwargs):
            cmds.append(cmd)
            props_path = cmd[cmd.index("--props") + 1]
            with open(props_path, encoding="utf-8") as fh:
                calls.append(json.load(fh))
            with open(cmd[5], "wb") as fh:
                fh.write(b"\0" * 2048)
            return mock.Mock(returncode=0, stdout="", stderr="")

        with tempfile.TemporaryDirectory() as out, \
                mock.patch.object(ar_video, "_resolve_node_executable", lambda: ("node", "")), \
                mock.patch.object(ar_video, "_detect_gpu_encoder", lambda *a, **k: ""), \
                mock.patch.object(ar.os.path, "isfile") as isfile, \
                mock.patch.object(ar.subprocess, "run", fake_run):
            isfile.side_effect = lambda p: True if p.endswith("remotion-cli.js") else real_isfile(p)
            v1 = ar.render_briefing_preview({"pace": 1.5, "portrait": True}, out, template="NewsBriefing")
            v2_land = ar.render_briefing_preview({"pace": 1.5, "portrait": False}, out, template="NewsBriefing2")
            v2_port = ar.render_briefing_preview({"pace": 1.5, "portrait": True}, out, template="NewsBriefing2")
            v2_port_again = ar.render_briefing_preview({"pace": 1.5, "portrait": True}, out, template="NewsBriefing2")

        self.assertTrue(v1["ok"] and v2_land["ok"] and v2_port["ok"] and v2_port_again["cached"])
        self.assertEqual(len({v1["path"], v2_land["path"], v2_port["path"]}), 3)
        self.assertEqual(cmds[0][4], "NewsBriefing")
        self.assertNotIn("portrait", calls[0]["motion"])
        self.assertEqual(cmds[1][4], "NewsBriefing2")
        self.assertEqual(cmds[2][4], "NewsBriefing2")
        self.assertEqual((calls[2]["width"], calls[2]["height"]), (1080, 1920))

        render_props_seen = []

        def fake_exec(cmd, **kwargs):
            props_path = cmd[cmd.index("--props") + 1]
            with open(props_path, encoding="utf-8") as fh:
                render_props_seen.append(json.load(fh))
            with open(cmd[5], "wb") as fh:
                fh.write(b"\0" * 2048)
            return mock.Mock(returncode=0, stdout="", stderr="")

        sample_props = {
            "programName": "速览泉球",
            "date": "2026年12月9日",
            "stories": [{
                "tag": "科技", "mood": "tech", "headline": "标题一",
                "keyData": {"label": "核心", "value": "+40%"},
            }],
        }
        with tempfile.TemporaryDirectory() as root, \
                mock.patch.object(ar_video, "_resolve_node_executable", lambda: ("node", "")), \
                mock.patch.object(ar_video, "_run_execution_process", fake_exec), \
                mock.patch.object(ar_video, "_detect_gpu_encoder", lambda *a, **k: ""), \
                mock.patch.object(ar.os.path, "isfile") as isfile:
            isfile.side_effect = lambda p: True if p.endswith("remotion-cli.js") else real_isfile(p)
            with ar._briefing_motion({"portrait": True, "playbackSpeed": 1.0}):
                res2 = ar.tool_render_remotion_video(
                    {"mode": "template", "template": "新闻简讯2.0", "filename": "v2.mp4", "props": sample_props},
                    root,
                )
                res1_bad = ar.tool_render_remotion_video(
                    {"mode": "template", "template": "NewsBriefing", "filename": "v1.mp4",
                     "width": 1080, "height": 1920, "props": sample_props},
                    root,
                )
        self.assertTrue(res2["ok"], res2)
        self.assertEqual(res2["composition"], "NewsBriefing2")
        self.assertEqual(res2["resolution"], "1080x1920@30fps")
        self.assertEqual((render_props_seen[0]["width"], render_props_seen[0]["height"]), (1080, 1920))
        self.assertTrue(render_props_seen[0]["motion"]["portrait"])
        self.assertFalse(res1_bad["ok"])
        self.assertIn("只支持横屏", res1_bad["error"])

        # 2.0 关掉过场页但开着插图时，仍保留插图给正文使用
        with tempfile.TemporaryDirectory() as root:
            inputs = os.path.join(root, "过程资料", "inputs")
            os.makedirs(inputs, exist_ok=True)
            with open(os.path.join(inputs, "news01.png"), "wb") as fh:
                fh.write(b"\x89PNG\r\n\x1a\n" + b"\0" * 64)
            with open(os.path.join(inputs, "输入清单.json"), "w", encoding="utf-8") as fh:
                json.dump({"resolvedInputs": [{"path": "过程资料/inputs/news01.png", "name": "news01.png", "type": "image", "group": ""}]}, fh)
            p2 = {"stories": [{"image": "news01.png"}]}
            found2, probs2 = ar_video._collect_briefing_images(
                p2, root, motion={"interstitial": False, "interstitialImage": True}, composition_id="NewsBriefing2",
            )
            self.assertEqual(probs2, [])
            self.assertEqual(list(found2.keys()), [0])


if __name__ == "__main__":
    unittest.main()
