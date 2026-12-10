"""新闻简报「动画与音效」：设置只留认识的几项；执行时带给渲染；试看按设置渲染、同样设置复用、同时只渲染一段。不真正渲染视频。"""
import json
import os
import tempfile
import unittest
from unittest import mock

import agent_runtime as ar
import agent.tools_video as ar_video

REAL_ISFILE = os.path.isfile


class BriefingMotionTests(unittest.TestCase):
    def test_clean_keeps_only_known_keys_with_right_types(self):
        raw = {"pace": 2, "exitSec": 0.5, "sfx": False, "sfxVolume": "50", "openingMinSec": True, "evil": 1}
        self.assertEqual(ar.clean_briefing_motion(raw), {"pace": 2, "exitSec": 0.5, "sfx": False})
        self.assertEqual(ar.clean_briefing_motion(None), {})

    def test_run_agent_task_exposes_motion_to_tools(self):
        seen = {}

        def fake_loop(*args, **kwargs):
            seen["motion"] = getattr(ar._execution, "briefing_motion", None)
            return "已完成。", [], None, ""

        with tempfile.TemporaryDirectory() as root, mock.patch.object(ar, "_run_deepseek_loop", fake_loop):
            ar.run_agent_task(
                provider="deepseek", api_key="k", base_url="https://example.invalid", model="deepseek-flash",
                system_instruction="", user_prompt="做视频", sandbox_root=root, workspace_dir="0001_t",
                folder_name="20261208_000000_t_round1_step1", member={"id": "m", "name": "m", "modelMode": "text"},
                task={"id": "t", "title": "t", "note": "做视频"}, model_mode="text",
                briefing_motion={"pace": 2.0, "sfx": False},
            )
        self.assertEqual(seen["motion"], {"pace": 2.0, "sfx": False})
        self.assertIsNone(getattr(ar._execution, "briefing_motion", None))

    def fake_render(self, calls):
        def run(cmd, **kwargs):
            props_path = cmd[cmd.index("--props") + 1]
            with open(props_path, encoding="utf-8") as fh:
                calls.append(json.load(fh))
            with open(cmd[5], "wb") as fh:
                fh.write(b"\0" * 2048)
            return mock.Mock(returncode=0, stdout="", stderr="")
        return run

    def test_preview_renders_with_settings_and_reuses_same_settings(self):
        calls = []
        with tempfile.TemporaryDirectory() as out, \
                mock.patch.object(ar_video, "_resolve_node_executable", lambda: ("node", "")), \
                mock.patch.object(ar.os.path, "isfile") as isfile, \
                mock.patch.object(ar.subprocess, "run", self.fake_render(calls)):
            isfile.side_effect = lambda p: True if p.endswith("remotion-cli.js") else REAL_ISFILE(p)
            first = ar.render_briefing_preview({"pace": 2.2, "sfxVolume": 60}, out)
            again = ar.render_briefing_preview({"sfxVolume": 60, "pace": 2.2}, out)
            other = ar.render_briefing_preview({"pace": 1.0}, out)
        self.assertTrue(first["ok"] and not first["cached"], first)
        self.assertTrue(again["cached"])
        self.assertEqual(first["path"], again["path"])
        self.assertNotEqual(first["path"], other["path"])
        self.assertEqual(len(calls), 2)
        self.assertEqual(calls[0]["motion"], {"pace": 2.2, "sfxVolume": 60})
        self.assertEqual(len(calls[0]["stories"]), 3)
        self.assertTrue(all(s["durationSec"] == 6 for s in calls[0]["stories"]))

    def test_preview_refuses_while_another_is_rendering(self):
        with tempfile.TemporaryDirectory() as out, \
                mock.patch.object(ar_video, "_resolve_node_executable", lambda: ("node", "")), \
                mock.patch.object(ar.os.path, "isfile") as isfile:
            isfile.side_effect = lambda p: True if p.endswith("remotion-cli.js") else REAL_ISFILE(p)
            ar._briefing_preview_lock.acquire()
            try:
                result = ar.render_briefing_preview({"pace": 1.2}, out)
            finally:
                ar._briefing_preview_lock.release()
        self.assertFalse(result["ok"])
        self.assertTrue(result["busy"])


    def test_saved_settings_keep_narration_pause_but_render_props_do_not(self):
        raw = {"pace": 2, "narrationPauseSec": 0.5}
        self.assertEqual(ar.clean_briefing_settings(raw), {"pace": 2, "narrationPauseSec": 0.5})
        self.assertEqual(ar.clean_briefing_motion(raw), {"pace": 2})
        self.assertEqual(ar.clean_briefing_settings({"narrationPauseSec": 9}), {})
        self.assertEqual(ar.clean_briefing_settings({"narrationPauseSec": True}), {})

    def test_typography_keeps_known_numbers_and_rides_along_with_motion(self):
        raw = {"caption": 40, "captionOffsetY": -12, "headline": "60", "point": True, "chartScale": 120, "evil": 1}
        self.assertEqual(ar.clean_briefing_typography(raw), {"caption": 40, "captionOffsetY": -12, "chartScale": 120})
        self.assertEqual(ar.clean_briefing_typography({"captionOffsetY": 0}), {"captionOffsetY": 0})
        self.assertEqual(ar.clean_briefing_typography(None), {})
        self.assertEqual(ar.clean_briefing_settings({"pace": 2}, {"caption": 40, "captionOffsetY": 48}),
                         {"pace": 2, "typography": {"caption": 40, "captionOffsetY": 48}})
        self.assertEqual(ar.clean_briefing_settings({"pace": 2}, {"evil": 1}), {"pace": 2})
        # 渲染参数只取动画项，字号另放在 props.typography
        self.assertEqual(ar.clean_briefing_motion({"pace": 2, "typography": {"caption": 40, "captionOffsetY": 48}}), {"pace": 2})

    def test_preview_passes_typography_and_caches_per_font_settings(self):
        calls = []
        with tempfile.TemporaryDirectory() as out,                 mock.patch.object(ar_video, "_resolve_node_executable", lambda: ("node", "")),                 mock.patch.object(ar.os.path, "isfile") as isfile,                 mock.patch.object(ar.subprocess, "run", self.fake_render(calls)):
            isfile.side_effect = lambda p: True if p.endswith("remotion-cli.js") else REAL_ISFILE(p)
            plain = ar.render_briefing_preview({"pace": 1.5}, out)
            bigger = ar.render_briefing_preview({"pace": 1.5}, out, {"caption": 44, "captionOffsetY": 60})
            again = ar.render_briefing_preview({"pace": 1.5}, out, {"caption": 44, "captionOffsetY": 60, "bad": "x"})
            moved = ar.render_briefing_preview({"pace": 1.5}, out, {"caption": 44, "captionOffsetY": -10})
        self.assertNotEqual(plain["path"], bigger["path"])
        self.assertNotEqual(bigger["path"], moved["path"])
        self.assertTrue(again["cached"])
        self.assertEqual(len(calls), 3)
        self.assertNotIn("typography", calls[0])
        self.assertEqual(calls[1]["typography"], {"caption": 44, "captionOffsetY": 60})
        self.assertEqual(calls[2]["typography"], {"caption": 44, "captionOffsetY": -10})

    def test_interstitial_settings_pass_through_with_right_types(self):
        raw = {"interstitial": False, "interstitialImage": "yes", "interstitialMaxSec": 4, "interstitialAiLabel": True}
        self.assertEqual(ar.clean_briefing_motion(raw),
                         {"interstitial": False, "interstitialMaxSec": 4, "interstitialAiLabel": True})

    def _mount_images(self, root, names):
        inputs = os.path.join(root, "过程资料", "inputs")
        os.makedirs(inputs, exist_ok=True)
        entries = []
        for name in names:
            with open(os.path.join(inputs, name), "wb") as fh:
                fh.write(b"\x89PNG\r\n\x1a\n" + b"\0" * 64)
            entries.append({"path": f"过程资料/inputs/{name}", "name": name, "type": "image", "group": ""})
        with open(os.path.join(inputs, "输入清单.json"), "w", encoding="utf-8") as fh:
            json.dump({"resolvedInputs": entries}, fh, ensure_ascii=False)

    def test_story_images_resolve_from_mounted_inputs_by_name(self):
        with tempfile.TemporaryDirectory() as root:
            self._mount_images(root, ["news01.png", "news02.png"])
            props = {"stories": [{"image": "news01.png"}, {"image": "过程资料/inputs/news02.png"}, {}]}
            found, problems = ar_video._collect_briefing_images(props, root)
            self.assertEqual(problems, [])
            self.assertEqual(sorted(found), [0, 1])
            self.assertTrue(found[0].endswith("news01.png"))

            missing, problems = ar_video._collect_briefing_images({"stories": [{"image": "news09.png"}]}, root)
            self.assertEqual(missing, {})
            self.assertIn("news09.png", problems[0])
            self.assertIn("news01.png", problems[0])  # 报错里列出可用的图片，方便模型改

    def test_images_dropped_when_interstitial_or_image_is_off(self):
        with tempfile.TemporaryDirectory() as root:
            for motion in ({"interstitialImage": False}, {"interstitial": False}):
                props = {"stories": [{"image": "news01.png"}]}
                found, problems = ar_video._collect_briefing_images(props, root, motion=motion)
                self.assertEqual((found, problems), ({}, []))
                self.assertNotIn("image", props["stories"][0])

    def test_narration_timeline_uses_saved_pause_unless_ai_passes_one(self):
        seen = []

        def fake_build(manifest, resolve, **kwargs):
            seen.append(kwargs["pause_ms"])
            return {"ok": True}

        manifest = ar.narration_workflow.CLIPS_DIR + "/配音片段-0123456789abcdef.json"
        with tempfile.TemporaryDirectory() as root, \
                mock.patch.object(ar.narration_workflow, "build_timeline", fake_build):
            ar.tool_build_narration_timeline({"manifest_file": manifest}, root)
            with ar._briefing_motion({"narrationPauseSec": 0.6}):
                ar.tool_build_narration_timeline({"manifest_file": manifest}, root)
                ar.tool_build_narration_timeline({"manifest_file": manifest, "pause_ms": 100}, root)
            with ar._briefing_motion({"narrationPauseSec": 0}):
                ar.tool_build_narration_timeline({"manifest_file": manifest}, root)
        self.assertEqual(seen, [250, 600, 100, 0])

    def test_playback_speed_cleaning_resolution_and_atempo_chain(self):
        self.assertEqual(ar.clean_briefing_settings({"pace": 1.6, "playbackSpeed": 1.25}),
                         {"pace": 1.6, "playbackSpeed": 1.25})
        self.assertEqual(ar.clean_briefing_motion({"pace": 1.6, "playbackSpeed": 1.25}), {"pace": 1.6})
        self.assertEqual(ar.clean_briefing_settings({"playbackSpeed": 5}), {})
        self.assertEqual(ar.clean_briefing_settings({"playbackSpeed": True}), {})

        # 优先级：工具显式传 speed > 账号设置 playbackSpeed > 默认 1.25
        self.assertEqual(ar.resolve_render_speed({}, None), 1.25)
        self.assertEqual(ar.resolve_render_speed({}, {"playbackSpeed": 1.5}), 1.5)
        self.assertEqual(ar.resolve_render_speed({"speed": 1.0}, {"playbackSpeed": 1.5}), 1.0)
        self.assertEqual(ar.resolve_render_speed({"speed": 9.0}, {"playbackSpeed": 1.5}), 2.5)
        self.assertEqual(ar.resolve_render_speed({"speed": True}, {"playbackSpeed": 1.4}), 1.4)

        self.assertEqual(ar._build_atempo_filter(1.25), "atempo=1.25")
        self.assertEqual(ar._build_atempo_filter(2.5), "atempo=2.0,atempo=1.25")
        self.assertEqual(ar._build_atempo_filter(0.5), "atempo=0.5")

    def test_preview_applies_and_caches_playback_speed(self):
        calls = []
        speed_calls = []

        def fake_speed(path, speed, use_execution=True):
            speed_calls.append((speed, use_execution))
            return True, ""

        with tempfile.TemporaryDirectory() as out, \
                mock.patch.object(ar_video, "_resolve_node_executable", lambda: ("node", "")), \
                mock.patch.object(ar_video, "_apply_video_speed", fake_speed), \
                mock.patch.object(ar.os.path, "isfile") as isfile, \
                mock.patch.object(ar.subprocess, "run", self.fake_render(calls)):
            isfile.side_effect = lambda p: True if p.endswith("remotion-cli.js") else REAL_ISFILE(p)
            normal = ar.render_briefing_preview({"pace": 1.6, "playbackSpeed": 1.0}, out)
            fast = ar.render_briefing_preview({"pace": 1.6, "playbackSpeed": 1.25}, out)
            cached = ar.render_briefing_preview({"pace": 1.6, "playbackSpeed": 1.25}, out)
        self.assertNotEqual(normal["path"], fast["path"])
        self.assertTrue(cached["cached"])
        # 试看预览采用倍速前置，不再调用全片后置重编码 _apply_video_speed
        self.assertEqual(speed_calls, [])
        self.assertEqual(len(calls), 2)
        self.assertEqual(calls[0]["stories"][0]["durationSec"], 6)
        self.assertAlmostEqual(calls[1]["stories"][0]["durationSec"], 4.8, places=2)
        self.assertAlmostEqual(calls[1]["motion"]["pace"], 1.28, places=2)

    def test_prescaled_template_props_and_concurrency(self):
        # 1. NewsBriefing 时间轴、字幕、总时长与 motion 缩放
        props = {
            "narrationTiming": {"itemStarts": [60, 300, 301], "outroStart": 600, "totalFrames": 750},
            "captions": [{"from": 60, "to": 120, "text": "第一句"}, {"from": 125, "to": 126, "text": "短"}],
            "totalDurationSec": 25.0,
            "stories": [{"headline": "A", "durationSec": 6.0}, {"headline": "B", "durationSec": 1.2}],
            "motion": {"pace": 1.6, "exitSec": 0.4, "openingMinSec": 2.6, "closingMinSec": 4.5, "interstitialMaxSec": 3.5},
        }
        ar_video._scale_template_props_for_speed(props, "NewsBriefing", 1.25)
        self.assertEqual(props["narrationTiming"]["itemStarts"], [48, 240, 241])
        self.assertEqual(props["narrationTiming"]["outroStart"], 480)
        self.assertEqual(props["narrationTiming"]["totalFrames"], 600)
        self.assertEqual(props["captions"][0], {"from": 48, "to": 96, "text": "第一句"})
        self.assertGreater(props["captions"][1]["to"], props["captions"][1]["from"])
        self.assertAlmostEqual(props["totalDurationSec"], 20.0, places=2)
        self.assertAlmostEqual(props["stories"][0]["durationSec"], 4.8, places=2)
        self.assertGreater(props["stories"][1]["durationSec"], 1.0)
        self.assertAlmostEqual(props["motion"]["pace"], 1.28, places=2)
        self.assertAlmostEqual(props["motion"]["exitSec"], 0.32, places=2)
        self.assertAlmostEqual(props["motion"]["openingMinSec"], 2.08, places=2)
        self.assertAlmostEqual(props["motion"]["closingMinSec"], 3.6, places=2)
        self.assertAlmostEqual(props["motion"]["interstitialMaxSec"], 2.8, places=2)

        # 2. NewsFlash 分段与开片尾缩放
        nf = {"items": [{"headline": "H", "summary": "S", "durationSec": 5.0}], "introDurationSec": 2.2, "outroDurationSec": 1.8}
        ar_video._scale_template_props_for_speed(nf, "NewsFlash", 1.25)
        self.assertAlmostEqual(nf["items"][0]["durationSec"], 4.0, places=2)
        self.assertAlmostEqual(nf["introDurationSec"], 1.76, places=2)
        self.assertAlmostEqual(nf["outroDurationSec"], 1.44, places=2)

        # 3. 并发度解析与命令透传
        with mock.patch.dict(os.environ, {"WORKBENCH_REMOTION_CONCURRENCY": "10"}, clear=False):
            self.assertEqual(ar_video._resolve_remotion_concurrency(), 10)
            cmd, _ = ar_video._build_remotion_render_cmd(
                "node", "remotion-cli.js", "NewsBriefing", "out.mp4", "props.json",
                crf=16, use_gpu=False,
            )
            self.assertIn("--concurrency=10", cmd)
        with mock.patch.dict(os.environ, {"WORKBENCH_REMOTION_CONCURRENCY": ""}, clear=False), \
                mock.patch.object(ar_video.os, "cpu_count", lambda: 12):
            self.assertEqual(ar_video._resolve_remotion_concurrency(), 9)

    def test_real_audio_prespeed_and_template_tool_skips_video_respeed(self):
        ffmpeg_exe, _ = ar_video._resolve_ffmpeg_executables()
        if not ffmpeg_exe:
            self.skipTest("缺少 ffmpeg")
        import shutil
        import subprocess
        with tempfile.TemporaryDirectory() as tmp:
            src_wav = os.path.join(tmp, "voice.wav")
            dst_wav = os.path.join(tmp, "voice_fast.wav")
            subprocess.run([
                ffmpeg_exe, "-y", "-v", "error",
                "-f", "lavfi", "-i", "sine=frequency=440:duration=2.5",
                "-c:a", "pcm_s16le", src_wav,
            ], check=True, timeout=30)
            ok, err = ar_video._apply_audio_speed(src_wav, dst_wav, 1.25, use_execution=False)
            self.assertTrue(ok, err)
            dur = ar_video._measure_wav_duration(dst_wav)
            self.assertAlmostEqual(dur, 2.0, delta=0.15)

            # 模板模式启用倍速前置：调用 _apply_audio_speed，跳过 _apply_video_speed
            audio_speed_calls = []
            video_speed_calls = []
            captured_props = []

            def fake_audio_speed(src, dst, spd, use_execution=True):
                audio_speed_calls.append(spd)
                shutil.copy2(dst_wav, dst)
                return True, ""

            def fake_video_speed(*a, **k):
                video_speed_calls.append((a, k))
                return True, ""

            def fake_exec(cmd, **kwargs):
                with open(cmd[cmd.index("--props") + 1], encoding="utf-8") as fh:
                    captured_props.append(json.load(fh))
                with open(cmd[5], "wb") as fh:
                    fh.write(b"\0" * 2048)
                return mock.Mock(returncode=0, stdout="", stderr="")

            sandbox = os.path.join(tmp, "sb")
            os.makedirs(sandbox, exist_ok=True)
            shutil.copy2(src_wav, os.path.join(sandbox, "voice.wav"))
            with mock.patch.object(ar_video, "_resolve_node_executable", lambda: ("node", "")), \
                    mock.patch.object(ar_video, "_detect_gpu_encoder", lambda _ff=None: ""), \
                    mock.patch.object(ar_video, "_apply_audio_speed", fake_audio_speed), \
                    mock.patch.object(ar_video, "_apply_video_speed", fake_video_speed), \
                    mock.patch.object(ar_video, "_run_execution_process", fake_exec), \
                    mock.patch.object(ar_video.os.path, "isfile") as isfile:
                isfile.side_effect = lambda p: True if p.endswith("remotion-cli.js") else REAL_ISFILE(p)
                res = ar_video.tool_render_remotion_video({
                    "mode": "template",
                    "template": "NewsBriefing",
                    "filename": "out.mp4",
                    "audio_file": "voice.wav",
                    "speed": 1.25,
                    "props": {
                        "programName": "科技简报",
                        "date": "2026-12-09",
                        "stories": [{"tag": "AI", "headline": "标题", "keyData": {"value": "99%", "label": "占比"}, "durationSec": 5.0}],
                    },
                }, sandbox)
            self.assertTrue(res["ok"], res)
            self.assertEqual(audio_speed_calls, [1.25])
            self.assertEqual(video_speed_calls, [])
            self.assertAlmostEqual(captured_props[0]["stories"][0]["durationSec"], 4.0, places=2)
            self.assertAlmostEqual(captured_props[0]["motion"]["pace"], 1.28, places=2)
            self.assertAlmostEqual(captured_props[0]["totalDurationSec"], 2.64, delta=0.2)

    def test_gpu_render_command_uses_bitrate_without_crf_and_falls_back_to_cpu(self):
        # 1. NVENC 模式下不得带 --crf（Remotion 遇到 --crf 会静默关闭硬件编码），应启用 --hardware-acceleration 和 --video-bitrate
        gpu_cmd, mode = ar_video._build_remotion_render_cmd(
            "node", "remotion-cli.js", "NewsBriefing", "out.mp4", "props.json",
            crf=16, hw_bitrate="12M", use_gpu=True, hw_encoder="h264_nvenc",
        )
        self.assertEqual(mode, "h264_nvenc")
        self.assertIn("--hardware-acceleration=if-possible", gpu_cmd)
        self.assertIn("--video-bitrate=12M", gpu_cmd)
        self.assertFalse(any(arg.startswith("--crf") for arg in gpu_cmd))
        if os.name == "nt":
            self.assertIn("--gl=angle", gpu_cmd)

        # 2. CPU 模式使用 --crf，不带硬件加速参数
        cpu_cmd, cpu_mode = ar_video._build_remotion_render_cmd(
            "node", "remotion-cli.js", "NewsBriefing", "out.mp4", "props.json",
            crf=16, use_gpu=False,
        )
        self.assertEqual(cpu_mode, "cpu")
        self.assertIn("--crf=16", cpu_cmd)
        self.assertNotIn("--hardware-acceleration=if-possible", cpu_cmd)

        # 3. ffmpeg 倍速命令优先使用 h264_nvenc，未传编码器时用 libx264
        nv_speed_cmd = ar_video._build_speed_ffmpeg_cmd("ffmpeg", "in.mp4", "out.mp4", 1.25, True, hw_encoder="h264_nvenc")
        self.assertIn("h264_nvenc", nv_speed_cmd)
        self.assertNotIn("libx264", nv_speed_cmd)
        cpu_speed_cmd = ar_video._build_speed_ffmpeg_cmd("ffmpeg", "in.mp4", "out.mp4", 1.25, True, hw_encoder="")
        self.assertIn("libx264", cpu_speed_cmd)

        # 4. GPU 渲染失败时自动回退 CPU 重试并成功出片
        seen_cmds = []

        def gpu_fail_then_cpu_ok(cmd, **kwargs):
            seen_cmds.append(list(cmd))
            if "--hardware-acceleration=if-possible" in cmd:
                return mock.Mock(returncode=1, stdout="", stderr="nvenc session failed")
            with open(cmd[5], "wb") as fh:
                fh.write(b"\0" * 2048)
            return mock.Mock(returncode=0, stdout="", stderr="")

        with tempfile.TemporaryDirectory() as out, \
                mock.patch.object(ar_video, "_resolve_node_executable", lambda: ("node", "")), \
                mock.patch.object(ar_video, "_detect_gpu_encoder", lambda _ff=None: "h264_nvenc"), \
                mock.patch.object(ar_video, "_apply_video_speed", lambda *a, **k: (True, "")), \
                mock.patch.object(ar.os.path, "isfile") as isfile, \
                mock.patch.object(ar.subprocess, "run", gpu_fail_then_cpu_ok):
            isfile.side_effect = lambda p: True if p.endswith("remotion-cli.js") else REAL_ISFILE(p)
            res = ar.render_briefing_preview({"pace": 1.6, "playbackSpeed": 1.0}, out)
        self.assertTrue(res["ok"], res)
        self.assertEqual(len(seen_cmds), 2)
        self.assertIn("--hardware-acceleration=if-possible", seen_cmds[0])
        self.assertIn("--crf=23", seen_cmds[1])

    def test_speed_postprocess_falls_back_to_cpu_when_gpu_fails(self):
        seen_encoders = []

        def fake_run(cmd, **kwargs):
            enc = cmd[cmd.index("-c:v") + 1]
            seen_encoders.append(enc)
            if enc == "h264_nvenc":
                return mock.Mock(returncode=1, stdout="", stderr="nvenc error")
            with open(cmd[-1], "wb") as fh:
                fh.write(b"\0" * 2048)
            return mock.Mock(returncode=0, stdout="", stderr="")

        with tempfile.TemporaryDirectory() as tmp:
            mp4 = os.path.join(tmp, "demo.mp4")
            with open(mp4, "wb") as fh:
                fh.write(b"\0" * 2048)
            with mock.patch.object(ar_video, "_resolve_ffmpeg_executables", lambda: ("ffmpeg", "ffprobe")), \
                    mock.patch.object(ar_video, "_mp4_has_audio", lambda *a: False), \
                    mock.patch.object(ar_video, "_detect_gpu_encoder", lambda _ff=None: "h264_nvenc"), \
                    mock.patch.object(ar_video.subprocess, "run", fake_run):
                ok, err = ar_video._apply_video_speed(mp4, 1.25, use_execution=False)
        self.assertTrue(ok, err)
        self.assertEqual(seen_encoders, ["h264_nvenc", "libx264"])

    def test_real_ffmpeg_speed_preserves_streams_and_scales_duration(self):
        ffmpeg_exe, ffprobe_exe = ar_video._resolve_ffmpeg_executables()
        if not ffmpeg_exe or not ffprobe_exe:
            self.skipTest("缺少 ffmpeg/ffprobe")
        import shutil
        import subprocess
        with tempfile.TemporaryDirectory() as tmp:
            # 1) 音画双轨 2 秒测试视频 -> 1.25x 约 1.6 秒
            av_mp4 = os.path.join(tmp, "av.mp4")
            subprocess.run([
                ffmpeg_exe, "-y", "-v", "error",
                "-f", "lavfi", "-i", "color=c=blue:s=160x90:d=2:r=25",
                "-f", "lavfi", "-i", "sine=frequency=440:duration=2",
                "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", av_mp4,
            ], check=True, timeout=60)
            ok, err = ar_video._apply_video_speed(av_mp4, 1.25, use_execution=False)
            self.assertTrue(ok, err)
            probe = json.loads(subprocess.check_output([
                ffprobe_exe, "-v", "error", "-show_entries", "stream=codec_type:format=duration",
                "-of", "json", av_mp4,
            ], text=True, timeout=30))
            types = {s["codec_type"] for s in probe.get("streams") or []}
            dur = float(probe["format"]["duration"])
            self.assertEqual(types, {"video", "audio"})
            self.assertAlmostEqual(dur, 1.6, delta=0.25)

            # 2) 无音轨 2 秒测试视频 -> 2.5x 约 0.8 秒（覆盖高倍速 + 无音频轨分支）
            silent_mp4 = os.path.join(tmp, "silent.mp4")
            subprocess.run([
                ffmpeg_exe, "-y", "-v", "error",
                "-f", "lavfi", "-i", "color=c=green:s=160x90:d=2:r=25",
                "-c:v", "libx264", "-pix_fmt", "yuv420p", "-an", silent_mp4,
            ], check=True, timeout=60)
            ok2, err2 = ar_video._apply_video_speed(silent_mp4, 2.5, use_execution=False)
            self.assertTrue(ok2, err2)
            probe2 = json.loads(subprocess.check_output([
                ffprobe_exe, "-v", "error", "-show_entries", "stream=codec_type:format=duration",
                "-of", "json", silent_mp4,
            ], text=True, timeout=30))
            types2 = {s["codec_type"] for s in probe2.get("streams") or []}
            dur2 = float(probe2["format"]["duration"])
            self.assertEqual(types2, {"video"})
            self.assertAlmostEqual(dur2, 0.8, delta=0.25)

if __name__ == "__main__":
    unittest.main()
