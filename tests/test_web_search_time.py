"""北京时间（UTC+8）严格自然日口径与 web_search 时效过滤测试。"""

import datetime
import json
import os
import tempfile
import unittest
from types import SimpleNamespace
from unittest import mock

import agent_runtime as ar
import agent.channel_agy as ar_agy
import agent.execution as ar_exec
import agent.tools_basic as ar_basic


FIXED_BJ_NOW = datetime.datetime(2026, 12, 9, 10, 30, 0, tzinfo=ar_exec.BEIJING_TZ)

MIXED_NEWS_RSS = """<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:News="http://www.bing.com:80/news/search">
  <channel>
    <item>
      <title>今日早间重磅：A 股科技板块拉升</title>
      <link>https://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;url=https%3A%2F%2Fnews.example.com%2Ftoday-1</link>
      <description>北京时间 12 月 9 日早间发布。</description>
      <pubDate>Wed, 09 Dec 2026 01:15:00 GMT</pubDate>
      <News:Source>财联社</News:Source>
    </item>
    <item>
      <title>隔夜海外动态（换算为北京时间今日 00:30）</title>
      <link>https://news.example.com/today-2</link>
      <description>UTC 12 月 8 日 16:30 即北京时间 12 月 9 日 00:30。</description>
      <pubDate>Tue, 08 Dec 2026 16:30:00 GMT</pubDate>
      <News:Source>路透社</News:Source>
    </item>
    <item>
      <title>昨日晚间新闻（北京时间昨日 23:59）</title>
      <link>https://news.example.com/yesterday-1</link>
      <description>UTC 12 月 8 日 15:59 即北京时间 12 月 8 日 23:59，应被过滤。</description>
      <pubDate>Tue, 08 Dec 2026 15:59:00 GMT</pubDate>
      <News:Source>某财经网</News:Source>
    </item>
    <item>
      <title>东京凌晨新闻（东九区 12 月 9 日 00:30 = 北京时间昨日 23:30）</title>
      <link>https://news.example.com/yesterday-tokyo</link>
      <description>跨时区边界测试：锁定北京时间后属于昨日，必须过滤。</description>
      <pubDate>Wed, 09 Dec 2026 00:30:00 +0900</pubDate>
      <News:Source>日经中文</News:Source>
    </item>
  </channel>
</rss>
"""

ALL_YESTERDAY_RSS = """<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0">
  <channel>
    <item>
      <title>昨日旧闻 1</title>
      <link>https://news.example.com/old-1</link>
      <description>昨日发布</description>
      <pubDate>Tue, 08 Dec 2026 10:00:00 GMT</pubDate>
    </item>
    <item>
      <title>前日旧闻 2</title>
      <link>https://news.example.com/old-2</link>
      <description>前日发布</description>
      <pubDate>Mon, 07 Dec 2026 08:00:00 GMT</pubDate>
    </item>
  </channel>
</rss>
"""


class BeijingTimeContextTests(unittest.TestCase):
    def test_locks_to_beijing_timezone_even_when_input_is_tokyo_next_day(self):
        tokyo_tz = datetime.timezone(datetime.timedelta(hours=9))
        tokyo_early_morning = datetime.datetime(2026, 12, 9, 0, 30, 0, tzinfo=tokyo_tz)
        ctx = ar_exec.beijing_time_context(tokyo_early_morning)
        self.assertEqual(ctx["today"], "2026-12-08")
        self.assertEqual(ctx["yesterday"], "2026-12-07")
        self.assertEqual(ctx["nowStr"], "2026-12-08 23:30:00")

    def test_guide_explicitly_defines_strict_beijing_natural_day(self):
        guide = ar_exec.format_info_research_time_guide(FIXED_BJ_NOW)
        self.assertIn("信息搜集与调研", guide)
        self.assertIn("2026-12-09 10:30:00", guide)
        self.assertIn("UTC+8", guide)
        self.assertIn("2026-12-09 00:00:00", guide)
        self.assertIn("严禁将 2026-12-08 及更早发布的旧报道充当今日新闻凑数", guide)

    def test_is_info_research_category_matches_builtin_id_and_existing_name(self):
        cats = [
            {"id": "cat_daily", "name": "日常事务"},
            {"id": "cat_8507c610-custom", "name": "信息搜集与调研"},
        ]
        self.assertTrue(ar_exec.is_info_research_category({"categoryId": "cat_info_research"}, cats))
        self.assertTrue(ar_exec.is_info_research_category({"categoryId": "cat_8507c610-custom"}, cats))
        self.assertFalse(ar_exec.is_info_research_category({"categoryId": "cat_daily"}, cats))
        self.assertFalse(ar_exec.is_info_research_category({"categoryId": "cat_remotion"}, cats))


class WebSearchBeijingDateFilterTests(unittest.TestCase):
    def test_today_freshness_filters_yesterday_and_converts_pubdate_to_beijing(self):
        requested_urls = []

        def fake_get(url, timeout=18, max_bytes=250_000):
            requested_urls.append(url)
            return MIXED_NEWS_RSS, "application/rss+xml", 200

        with mock.patch.object(ar_exec, "beijing_now", return_value=FIXED_BJ_NOW), \
                mock.patch.object(ar_basic, "_http_get_text", fake_get):
            res = ar_basic.tool_web_search({"query": "科技新闻", "freshness": "today", "max_results": 6})

        self.assertTrue(res["ok"], res)
        self.assertEqual(res["engine"], "bing_news_rss")
        self.assertIn("cn.bing.com/news/search", requested_urls[0])
        self.assertEqual(res["beijingToday"], "2026-12-09")
        self.assertEqual(res["timezone"], "UTC+8")
        self.assertEqual(res["count"], 2)
        self.assertEqual(res["filteredOutCount"], 2)
        self.assertEqual([r["url"] for r in res["results"]], [
            "https://news.example.com/today-1",
            "https://news.example.com/today-2",
        ])
        self.assertEqual(res["results"][0]["source"], "财联社")
        self.assertEqual(res["results"][0]["publishedAt"], "2026-12-09 09:15:00 +08:00")
        self.assertEqual(res["results"][1]["publishedAt"], "2026-12-09 00:30:00 +08:00")
        self.assertTrue(all(r["isTodayBeijing"] and r["dateVerified"] for r in res["results"]))

    def test_query_containing_jinri_auto_enables_strict_today_filter(self):
        with mock.patch.object(ar_exec, "beijing_now", return_value=FIXED_BJ_NOW), \
                mock.patch.object(ar_basic, "_http_get_text", lambda url, **k: (MIXED_NEWS_RSS, "application/rss+xml", 200)):
            res = ar_basic.tool_web_search({"query": "今日经济新闻"})

        self.assertTrue(res["ok"], res)
        self.assertEqual(res["freshness"], "today")
        self.assertEqual(res["count"], 2)
        self.assertEqual(res["filteredOutCount"], 2)

    def test_all_yesterday_results_return_empty_with_note_instead_of_leaking_old_news(self):
        with mock.patch.object(ar_exec, "beijing_now", return_value=FIXED_BJ_NOW), \
                mock.patch.object(ar_basic, "_http_get_text", lambda url, **k: (ALL_YESTERDAY_RSS, "application/rss+xml", 200)):
            res = ar_basic.tool_web_search({"query": "今日科技新闻", "freshness": "today"})

        self.assertTrue(res["ok"], res)
        self.assertEqual(res["count"], 0)
        self.assertEqual(res["results"], [])
        self.assertEqual(res["filteredOutCount"], 2)
        self.assertIn("2026-12-09", res.get("note", ""))

    def test_any_freshness_keeps_historical_results_with_beijing_dates(self):
        with mock.patch.object(ar_exec, "beijing_now", return_value=FIXED_BJ_NOW), \
                mock.patch.object(ar_basic, "_http_get_text", lambda url, **k: (MIXED_NEWS_RSS, "application/rss+xml", 200)):
            res = ar_basic.tool_web_search({"query": "英伟达历史财报", "max_results": 6})

        self.assertTrue(res["ok"], res)
        self.assertEqual(res["freshness"], "any")
        self.assertEqual(res["count"], 4)
        self.assertEqual(res["filteredOutCount"], 0)
        self.assertEqual([r["isTodayBeijing"] for r in res["results"]], [True, True, False, False])

    def test_undated_fallback_results_are_marked_unverified_under_today_mode(self):
        ddg_html = (
            '<a class="result__a" href="https://example.com/a">新闻条目 A</a>'
            '<div class="result__snippet">一段摘要</div>'
        )

        def fake_get(url, **k):
            if "bing.com" in url:
                raise OSError("bing unavailable")
            return ddg_html, "text/html", 200

        with mock.patch.object(ar_exec, "beijing_now", return_value=FIXED_BJ_NOW), \
                mock.patch.object(ar_basic, "_http_get_text", fake_get):
            res = ar_basic.tool_web_search({"query": "今日新闻", "freshness": "today"})

        self.assertTrue(res["ok"], res)
        self.assertEqual(res["engine"], "duckduckgo")
        self.assertEqual(res["count"], 1)
        self.assertFalse(res["results"][0]["dateVerified"])
        self.assertIsNone(res["results"][0]["isTodayBeijing"])
        self.assertIn("fetch_url", res["results"][0].get("dateNote", ""))


class PromptBeijingTimeInjectionTests(unittest.TestCase):
    def test_runtime_and_agy_cli_attach_time_rules_only_to_info_research_category(self):
        cats = [
            {"id": "cat_daily", "name": "日常事务"},
            {"id": "cat_8507c610-custom", "name": "信息搜集与调研"},
        ]
        captured = []

        def fake_loop(api_key, base_url, model, system_instruction, user_prompt, sandbox_root, *args, **kwargs):
            captured.append(system_instruction)
            return "已完成。", [], None, ""

        with tempfile.TemporaryDirectory() as root, \
                mock.patch.object(ar_exec, "beijing_now", return_value=FIXED_BJ_NOW), \
                mock.patch.object(ar, "_run_deepseek_loop", fake_loop):
            # 1. 「信息搜集与调研」类别：挂载完整北京时间与严格自然日规则
            ar.run_agent_task(
                provider="deepseek", api_key="k", base_url="https://example.invalid", model="deepseek-chat",
                system_instruction="", user_prompt="整理今日科技新闻", sandbox_root=root,
                workspace_dir="0001_test", folder_name="20261209_103000_news_round1_step1",
                member={"id": "m1", "name": "新闻员", "modelMode": "text"},
                task={"id": "t1", "title": "今日科技新闻", "note": "收集今日科技新闻", "categoryId": "cat_8507c610-custom"},
                categories=cats, model_mode="text",
            )
            # 2. 非调研类别（如「日常事务」）：只带北京时间基准，不挂载调研时间规则
            ar.run_agent_task(
                provider="deepseek", api_key="k", base_url="https://example.invalid", model="deepseek-chat",
                system_instruction="", user_prompt="整理会议纪要", sandbox_root=root,
                workspace_dir="0001_test", folder_name="20261209_103100_daily_round1_step1",
                member={"id": "m1", "name": "写手", "modelMode": "text"},
                task={"id": "t2", "title": "会议纪要", "note": "整理纪要", "categoryId": "cat_daily"},
                categories=cats, model_mode="text",
            )
        self.assertIn("当前北京时间：2026-12-09 10:30:00", captured[0])
        self.assertIn("【信息搜集与调研 · 时间口径与检索规范（锁定北京时间 UTC+8）】", captured[0])
        self.assertIn("严禁将 2026-12-08 及更早发布的旧报道充当今日新闻凑数", captured[0])
        self.assertIn("当前北京时间：2026-12-09 10:30:00", captured[1])
        self.assertNotIn("【信息搜集与调研 · 时间口径与检索规范", captured[1])

        cli_cmds = []

        def fake_cli(cmd, cwd=None, timeout=60):
            cli_cmds.append(list(cmd))
            return SimpleNamespace(returncode=0, stdout=json.dumps({"status": "SUCCESS", "response": "已完成。"}), stderr="")

        with tempfile.TemporaryDirectory() as root, \
                mock.patch.object(ar_exec, "beijing_now", return_value=FIXED_BJ_NOW), \
                mock.patch.object(ar_agy, "resolve_agy_cli_binary", return_value="agy-mock.exe"), \
                mock.patch.object(ar_agy, "_run_agy_subprocess", fake_cli):
            ar.run_agent_task(
                provider="agy_cli", api_key="", base_url="", model="agy:gemini-test",
                system_instruction="", user_prompt="整理今日科技新闻", sandbox_root=root,
                workspace_dir="0001_test", folder_name="20261209_103000_agy_round1_step1",
                member={"id": "m1", "name": "新闻员", "modelMode": "text"},
                task={"id": "t3", "title": "今日科技新闻", "note": "收集今日科技新闻", "categoryId": "cat_info_research"},
                categories=cats, model_mode="text",
            )
            ar.run_agent_task(
                provider="agy_cli", api_key="", base_url="", model="agy:gemini-test",
                system_instruction="", user_prompt="写口播稿", sandbox_root=root,
                workspace_dir="0001_test", folder_name="20261209_103100_agy_round1_step1",
                member={"id": "m1", "name": "写手", "modelMode": "text"},
                task={"id": "t4", "title": "口播稿", "note": "整理口播稿", "categoryId": "cat_daily"},
                categories=cats, model_mode="text",
            )
        cli_prompt_research = next(arg for arg in cli_cmds[0] if arg.startswith("--print="))
        cli_prompt_other = next(arg for arg in cli_cmds[1] if arg.startswith("--print="))
        self.assertIn("【信息搜集与调研 · 时间口径与检索规范（锁定北京时间 UTC+8）】", cli_prompt_research)
        self.assertNotIn("【信息搜集与调研 · 时间口径与检索规范", cli_prompt_other)


if __name__ == "__main__":
    unittest.main()
