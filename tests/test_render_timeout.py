import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from agent import tools_video  # noqa: E402


class RenderTimeoutTest(unittest.TestCase):
    def test_short_or_unknown_audio_keeps_floor(self):
        self.assertEqual(tools_video.remotion_render_timeout(0), tools_video.REMOTION_RENDER_TIMEOUT)
        self.assertEqual(tools_video.remotion_render_timeout(None), tools_video.REMOTION_RENDER_TIMEOUT)
        self.assertEqual(tools_video.remotion_render_timeout("bad"), tools_video.REMOTION_RENDER_TIMEOUT)
        self.assertEqual(tools_video.remotion_render_timeout(60), tools_video.REMOTION_RENDER_TIMEOUT)

    def test_long_narration_gets_more_time(self):
        # 约 11 分钟的配音：本机渲染约 9 分钟，固定 480 秒会超时
        self.assertGreaterEqual(tools_video.remotion_render_timeout(655), 655 * 2)
        self.assertGreater(tools_video.remotion_render_timeout(900), tools_video.remotion_render_timeout(655))


if __name__ == "__main__":
    unittest.main()
