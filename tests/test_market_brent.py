"""数据表盘：布伦特原油 1 天 / 7 天 / 30 天的涨跌和折线数据（模拟行情，不联网）。"""

import unittest
from unittest.mock import patch

import market_data

DAY = 86400
NOW = 1_800_000_000  # 当前交易时段开始后的某个时刻
SESSION_START = NOW - 6 * 3600


def spark_item(points, **meta):
    base_meta = {
        "regularMarketPrice": 80.0, "previousClose": 84.0, "regularMarketTime": NOW, "currency": "USD",
        "currentTradingPeriod": {"regular": {"start": SESSION_START, "end": NOW + 3600}},
    }
    base_meta.update(meta)
    return {"meta": base_meta, "points": points}


def fake_series():
    # 1 天：前一个时段的点 + 当前时段每 5 分钟
    intraday = [(SESSION_START - 600, 84.5)] + [(SESSION_START + i * 300, 83.0 - i * 0.05) for i in range(60)]
    # 7 天：每小时，从 10 天前到现在
    hourly = [(NOW - 10 * DAY + i * 3600, 90.0 - i * 0.04) for i in range(240)]
    # 30 天：每天，从 60 天前到现在
    daily = [(NOW - 60 * DAY + i * DAY, 100.0 - i * 0.3) for i in range(60)]
    return {"1d": intraday, "1mo": hourly, "3mo": daily}


class BrentTests(unittest.TestCase):
    def fake_spark(self, symbols, range_str, interval):
        self.assertEqual(symbols, ["BZ=F"])
        return {"BZ=F": spark_item(fake_series()[range_str])}

    def test_three_periods_with_chart_points(self):
        with patch.object(market_data, "_fetch_yahoo_spark", side_effect=self.fake_spark):
            data = market_data.fetch_brent_data()
        self.assertTrue(data["ok"])
        self.assertEqual((data["price"], data["prevClose"], data["unit"]), (80.0, 84.0, "USD / 桶"))
        self.assertEqual(set(data["periods"]), {"1d", "7d", "30d"})

        day = data["periods"]["1d"]
        self.assertEqual((day["base"], day["change"]), (84.0, -4.0))  # 和上一交易日收盘比
        self.assertGreaterEqual(day["points"][0][0], SESSION_START)  # 只画当前时段
        self.assertEqual(day["points"][-1], [NOW, 80.0])  # 最后一点是最新价

        week = data["periods"]["7d"]
        self.assertLessEqual(week["points"][0][0], NOW - 7 * DAY)
        self.assertGreater(week["points"][0][0], NOW - 7 * DAY - 3600)
        self.assertEqual(week["base"], week["points"][0][1])
        self.assertLessEqual(len(week["points"]), market_data.BRENT_CHART_MAX_POINTS)  # 小时线抽样到上限以内

        month = data["periods"]["30d"]
        self.assertAlmostEqual(month["changePct"], (80.0 - month["base"]) / month["base"] * 100, places=3)
        self.assertGreaterEqual(month["high"], month["low"])
        for period in data["periods"].values():
            self.assertEqual(period["points"][-1][1], 80.0)

    def test_falls_back_to_chart_api_when_spark_fails(self):
        def chart(symbol, range_str, interval):
            return spark_item(fake_series()[range_str])
        with patch.object(market_data, "_fetch_yahoo_spark", side_effect=OSError("spark 不通")), \
                patch.object(market_data, "_fetch_yahoo_chart_points", side_effect=chart):
            data = market_data.fetch_brent_data()
        self.assertTrue(data["ok"])
        self.assertEqual(set(data["periods"]), {"1d", "7d", "30d"})

    def test_reports_error_when_every_source_fails(self):
        with patch.object(market_data, "_fetch_yahoo_spark", side_effect=OSError("spark 不通")), \
                patch.object(market_data, "_fetch_yahoo_chart_points", side_effect=OSError("chart 不通")):
            data = market_data.fetch_brent_data()
        self.assertFalse(data["ok"])
        self.assertIn("布伦特原油行情暂时无法获取", data["error"])

    def test_old_cache_without_brent_is_refetched(self):
        snap = {"anyDataOk": True, "updatedAt": NOW * 1000, "nasdaq": {"ok": True}}
        self.assertFalse(market_data._cache_is_fresh(snap, NOW * 1000 + 1000))
        snap["brent"] = {"ok": True}
        self.assertTrue(market_data._cache_is_fresh(snap, NOW * 1000 + 1000))
        self.assertFalse(market_data._cache_is_fresh(snap, NOW * 1000 + market_data.REFRESH_INTERVAL_SECONDS * 1000))


if __name__ == "__main__":
    unittest.main()
