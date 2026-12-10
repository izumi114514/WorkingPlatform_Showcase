"""Qwen-TTS 返回的 WAV 头里长度是占位的超大值（流式写出）。时间轴和配音保存都要按实际数据计算。"""
import struct
import tempfile
import unittest
import wave
from pathlib import Path
from unittest import mock

import dashscope_tts
import narration_workflow as nw

RATE = 24000


def write_streaming_wav(path, seconds):
    """写一个和 Qwen-TTS 一样的 WAV：数据完整，但 RIFF 和 data 的长度字段是 0x7FFFFFxx。"""
    with wave.open(str(path), "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(RATE)
        out.writeframes(b"\x01\x00" * int(RATE * seconds))
    data = bytearray(Path(path).read_bytes())
    data[4:8] = struct.pack("<I", 0x7FFFFFBF)
    data[40:44] = struct.pack("<I", 0x7FFFFF9B)
    Path(path).write_bytes(bytes(data))


class StreamingWavTests(unittest.TestCase):
    def test_header_length_is_bogus_but_real_length_is_read(self):
        with tempfile.TemporaryDirectory() as root:
            clip = Path(root, "clip.wav")
            write_streaming_wav(clip, 2.5)
            with wave.open(str(clip)) as source:
                self.assertGreater(source.getnframes() / RATE, 3600)  # 按文件头算有十几个小时
            fmt, frames = nw._wav_info(clip)
            self.assertEqual(fmt, (1, 2, RATE))
            self.assertEqual(frames, int(RATE * 2.5))

    def test_timeline_builds_from_streaming_clips(self):
        with tempfile.TemporaryDirectory() as root:
            root = Path(root)
            storyboard = root / "分镜.json"
            storyboard.write_text(
                '{"scenes": [{"scene_id": "intro", "display_text": "开场", "tts_text": "开场白"},'
                ' {"scene_id": "news01", "display_text": "一", "tts_text": "第一条新闻"}]}', encoding="utf-8")
            lengths = {"开场白": 1.0, "第一条新闻": 2.0}
            result = nw.synthesize_segments(
                storyboard, root / nw.CLIPS_DIR, {"engine": "qwen", "model": "qwen3-tts-flash", "voice": "Neil"},
                lambda text, target: write_streaming_wav(target, lengths[text]), lambda: None, lambda _: None)
            timeline = nw.build_timeline(
                root / result["manifestPath"], lambda rel: str(root / rel), fps=30, pause_ms=250,
                caption_mode="scene", language="zh", align_clip=None,
                check_cancelled=lambda: None, progress=lambda _: None)
        self.assertTrue(timeline["ok"])
        self.assertEqual(timeline["durationMs"], 1000 + 250 + 2000)

    def test_qwen_download_is_saved_with_a_correct_header(self):
        with tempfile.TemporaryDirectory() as root:
            target = Path(root, "out.wav")
            with mock.patch.object(dashscope_tts, "_post", lambda *a: {"output": {"audio": {"url": "https://x"}}}), \
                    mock.patch.object(dashscope_tts, "_download", lambda url, path, timeout: write_streaming_wav(path, 1.5)):
                seconds = dashscope_tts.synthesize("一句话。", str(target), "key", "https://example.invalid")
            self.assertEqual(seconds, 1.5)
            with wave.open(str(target)) as saved:
                self.assertEqual(saved.getnframes(), int(RATE * 1.5))


if __name__ == "__main__":
    unittest.main()
