import unittest

import whisper_runtime as wr


class WhisperCaptionAlignmentTests(unittest.TestCase):
    def test_unmatched_gap_interpolates_between_nearest_anchors(self):
        # 模拟原稿中文数字、同音字与 Whisper 转写不一致导致句首落在未匹配间隙
        script = (
            "今天财政部在香港发行九十亿元国债。"
            "三年期三十亿元，利率百分之一点二零；"
            "五年期二十亿元，利率百分之一点三一；"
            "十五年期十亿元，利率百分之一点八三。"
            "业内认为，常态化在香港发行人民币国债，有助于完善离岸人民币收益率曲线，"
            "为境外投资者提供高等级人民币资产。"
        )
        segments = [
            {"startMs": 0, "endMs": 4000, "text": "今天财政部在香港发行90亿元国债"},
            {"startMs": 4000, "endMs": 8000, "text": "3年期30亿元利率1.20%"},
            {"startMs": 8000, "endMs": 12000, "text": "5年期20亿元利率1.31%"},
            {"startMs": 12000, "endMs": 16000, "text": "15年期10亿元利率1.83%"},
            {"startMs": 16000, "endMs": 21000, "text": "因为认为常态化在香港发行人民币国债有助于完善离岸人民币收益率曲线"},
            {"startMs": 21000, "endMs": 26000, "text": "伟竞外投资者提供高等级人民币资产"},
        ]
        ctx = wr.build_alignment(script, segments, lambda: None)
        ctx["duration_ms"] = 26000

        captions = wr.captions_from_alignment(ctx, [{"startMs": 0}])
        self.assertEqual(len(captions), 6)

        # 不应出现 0.4s～0.7s 闪现或十几秒超长滞留
        for cap in captions:
            dur = cap["endMs"] - cap["startMs"]
            self.assertGreaterEqual(dur, 2500, f"字幕过短（疑似漂移）: {cap}")
            self.assertLessEqual(dur, 6500, f"字幕过长（疑似漂移）: {cap}")

        # 验证句首未匹配的几条字幕起点贴合真实语音位置，不会回跳到开头
        self.assertAlmostEqual(captions[2]["startMs"], 8000, delta=1200)
        self.assertAlmostEqual(captions[3]["startMs"], 12000, delta=1200)
        self.assertAlmostEqual(captions[4]["startMs"], 16000, delta=1200)
        self.assertAlmostEqual(captions[5]["startMs"], 21000, delta=1200)

    def test_map_char_time_boundaries_before_first_and_after_last_match(self):
        ctx = {
            "expected": "abcdefghij",
            "times": [1000, 2000, 3000, 4000],
            "matches": [(2, 0, 2), (6, 2, 2), (10, 4, 0)],
            "duration_ms": 6000,
        }
        # 命中首个匹配块之前
        self.assertEqual(wr._map_char_time(ctx, 0), 1000)
        # 落在两个匹配块之间 (pos=4 在 pos=3(t=2000) 与 pos=6(t=3000) 之间)
        t_mid = wr._map_char_time(ctx, 4)
        self.assertGreater(t_mid, 2000)
        self.assertLess(t_mid, 3000)
        # 落在最后一个匹配块之后 (pos=9 在 pos=7(t=4000) 与 end=10(t=6000) 之间)
        t_tail = wr._map_char_time(ctx, 9)
        self.assertGreater(t_tail, 4000)
        self.assertLess(t_tail, 6000)

    def test_overlapping_whisper_segments_stay_monotonic(self):
        script = "第一句测试内容在这里。第二句继续往下播报。第三句收尾总结。"
        segments = [
            {"startMs": 0, "endMs": 3200, "text": "第一句测试内容在这里"},
            {"startMs": 2800, "endMs": 6000, "text": "第二句继续往下播报"},
            {"startMs": 5700, "endMs": 9000, "text": "第三句收尾总结"},
        ]
        ctx = wr.build_alignment(script, segments, lambda: None)
        ctx["duration_ms"] = 9000

        captions = wr.captions_from_alignment(ctx, [{"startMs": 0}])
        self.assertEqual(len(captions), 3)
        for prev, cur in zip(captions, captions[1:]):
            self.assertGreaterEqual(cur["startMs"], prev["endMs"] + wr.CAPTION_GAP_MS)
            self.assertGreater(cur["endMs"], cur["startMs"])


if __name__ == "__main__":
    unittest.main()
