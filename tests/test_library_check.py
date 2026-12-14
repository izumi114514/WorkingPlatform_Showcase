"""往期查重：步骤绑定项目库后，AI 用 check_library_duplicates 对比今天之前最近几天的稿件。用临时目录和模拟模型，不联网。"""
import datetime
import json
import os
import tempfile
import unittest
import zipfile
from unittest import mock

import agent_runtime as ar
import agent.model_loop as ar_model_loop
from agent import tools_library as tl
from agent.execution import _execution
from agent.tool_registry import visible_tool_names

TODAY = datetime.date(2026, 12, 12)

DRAFT_1211 = """# 速览泉球｜2026年12月11日

> 今日十条。

### 01｜美联储再加息并放鹰，全球科技股遭"利率+AI"双杀

美联储当地时间12月9日宣布加息25个基点，点阵图把2027年利率中值上调至4.6%。美股10日大跌约3%。

### 02｜DeepSeek拟以2500亿美元估值明年初冲刺IPO

多家媒体报道，DeepSeek正筹备明年初启动IPO，目标估值约2500亿美元。

### 03｜中国首次实现全连接量子网络

北京量子院在实地光纤网络中建成长距离全连接相干量子通信网络。

## 新闻事件时间与信源说明

1. 美联储：来源 Bloomberg（https://www.bloomberg.com/news/videos/2026-12-11/ai-selloff ）
2. DeepSeek：来源 东方财富（https://finance.eastmoney.com/a/202612113953387032.html ）
3. 量子网络：来源 IT之家（https://www.ithome.com/1/040/440.htm ）
"""

DRAFT_1210_SPOKEN = """观众老爷们好。

一、博通第四财季营收增长97%。博通公布财报，AI半导体业务大增，下季指引260亿美元。

二、小米公开循环语言模型MiMiMo。小米发布7000亿参数的MiMiMo模型，Token用量省三成。
"""


def write(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(text)


def write_docx(path, paragraphs):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    body = "".join(f"<w:p><w:r><w:t>{p}</w:t></w:r></w:p>" for p in paragraphs)
    xml = ('<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/'
           f'wordprocessingml/2006/main"><w:body>{body}</w:body></w:document>')
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("word/document.xml", xml)


class LibraryFixture(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.project = os.path.join(self.tmp.name, "速览泉球")
        self.app_root = os.path.join(self.tmp.name, "app")
        self.sandbox = os.path.join(self.tmp.name, "sandbox")
        os.makedirs(self.app_root)
        os.makedirs(self.sandbox)
        write(os.path.join(self.project, "2026-12-12", "搜寻新闻", "today.md"), DRAFT_1211)  # 今天的不算往期
        write(os.path.join(self.project, "2026-12-11", "搜寻新闻", "速览20261211.md"), DRAFT_1211)
        write(os.path.join(self.project, "2026-12-11", "改口播稿", "口播.md"), DRAFT_1210_SPOKEN)
        write(os.path.join(self.project, "2026-12-09", "搜寻新闻", "旧版.txt"), DRAFT_1210_SPOKEN)
        write_docx(os.path.join(self.project, "2026-12-09", "搜寻新闻", "汇总.docx"),
                   ["01｜宁德时代钠电储能系统批量下线", "宁德时代宣布钠离子电池储能系统实现批量下线。"])
        write(os.path.join(self.project, "2026-12-09", "搜寻新闻", "老格式.doc"), "binary")
        write(os.path.join(self.project, "2026-12-01", "搜寻新闻", "太早.md"), DRAFT_1211)
        self.projects = [{"id": "proj_1", "name": "速览泉球", "path": self.project}]

    def ctx(self, **binding):
        task = {"runTitle": "搜寻新闻", "libraryCheck": {"projectId": "proj_1", "days": 2, **binding}}
        return tl.resolve_library_check(task, self.projects, self.app_root)

    def check(self, args, ctx=None):
        with tl._library_check(ctx or self.ctx()):
            return tl.tool_check_library_duplicates(args, self.sandbox, now=TODAY)


class ParseTests(unittest.TestCase):
    def test_markdown_items_get_urls_from_source_section(self):
        items = tl.parse_news_items(DRAFT_1211)
        self.assertEqual([it["no"] for it in items], [1, 2, 3])
        self.assertTrue(items[0]["title"].startswith("美联储再加息并放鹰"))
        self.assertEqual(items[1]["urls"], ["https://finance.eastmoney.com/a/202612113953387032.html"])
        self.assertNotIn("信源", " ".join(it["title"] for it in items))

    def test_spoken_script_uses_first_sentence_as_title(self):
        items = tl.parse_news_items(DRAFT_1210_SPOKEN)
        self.assertEqual([it["title"] for it in items], ["博通第四财季营收增长97%", "小米公开循环语言模型MiMiMo"])
        self.assertIn("下季指引", items[0]["summary"])

    def test_generic_section_links_are_ignored(self):
        self.assertEqual(tl.normalize_url("https://www.ft.com/global-economy"), "")
        self.assertEqual(tl.normalize_url("https://www.ithome.com/1/040/418.htm/?utm_source=x"), "ithome.com/1/040/418.htm")


class CollectTests(LibraryFixture):
    def test_picks_latest_days_before_today_inside_the_step_folder(self):
        picked, skipped = tl.collect_past_drafts(self.project, "搜寻新闻", 2, TODAY)
        self.assertEqual([day for day, _ in picked], ["2026-12-11", "2026-12-09"])
        self.assertEqual([p.name for p in picked[0][1]], ["速览20261211.md"])  # 没扫到别的步骤文件夹
        self.assertEqual(sorted(p.name for p in picked[1][1]), ["旧版.txt", "汇总.docx"])
        self.assertTrue(any("老格式.doc" in s for s in skipped))

    def test_one_day_and_whole_date_folder(self):
        picked, _ = tl.collect_past_drafts(self.project, "", 1, TODAY)
        self.assertEqual([day for day, _ in picked], ["2026-12-11"])
        self.assertEqual(sorted(p.name for p in picked[0][1]), ["口播.md", "速览20261211.md"])

    def test_old_dates_outside_lookback_are_not_used(self):
        picked, _ = tl.collect_past_drafts(self.project, "搜寻新闻", 5, TODAY)
        self.assertNotIn("2026-12-01", [day for day, _ in picked])


class ResolveTests(LibraryFixture):
    def test_folder_defaults_to_step_title(self):
        ctx = self.ctx()
        self.assertEqual((ctx["folder"], ctx["days"], ctx["error"]), ("搜寻新闻", 2, ""))
        self.assertEqual(ctx["root"], os.path.realpath(self.project))

    def test_unbound_or_broken_bindings(self):
        self.assertIsNone(tl.resolve_library_check({"title": "x"}, self.projects, self.app_root))
        gone = tl.resolve_library_check({"libraryCheck": {"projectId": "nope"}}, self.projects, self.app_root)
        self.assertIn("已不存在", gone["error"])
        inside = [{"id": "proj_1", "name": "内", "path": self.app_root}]
        bad = tl.resolve_library_check({"libraryCheck": {"projectId": "proj_1"}}, inside, self.app_root)
        self.assertIn("安装目录", bad["error"])
        escape = self.ctx(folder="../别的项目")
        self.assertIn("子文件夹", escape["error"])


class ToolTests(LibraryFixture):
    def test_flags_same_link_and_similar_story(self):
        res = self.check({"items": [
            {"title": "全新标题完全不同", "urls": ["https://www.ithome.com/1/040/440.htm?spm=abc"]},
            {"title": "DeepSeek筹备IPO，估值或达2500亿美元"},
            {"title": "苹果发布新款Vision头显"},
        ]})
        self.assertTrue(res["ok"], res)
        self.assertEqual([r["verdict"] for r in res["results"]], ["duplicate", "suspect", "new"])
        self.assertEqual(res["results"][0]["matches"][0]["date"], "2026-12-11")
        self.assertIn("同一篇报道", res["results"][0]["matches"][0]["reason"])
        self.assertEqual(res["results"][1]["matches"][0]["title"][:8], "DeepSeek")
        self.assertEqual([c["date"] for c in res["compared"]], ["2026-12-11", "2026-12-09"])
        self.assertTrue(any(t["title"].startswith("宁德时代") for t in res["pastTitles"]))  # docx 读到了

    def test_draft_file_recheck(self):
        write(os.path.join(self.sandbox, "结果展示", "速览20261212.md"), "### 01｜小米发布MiMiMo循环语言模型\n\n小米发布新模型。\n")
        res = self.check({"draft_file": "结果展示/速览20261212.md"})
        self.assertTrue(res["ok"], res)
        self.assertEqual(res["draftFile"], "结果展示/速览20261212.md")
        self.assertEqual(res["results"][0]["verdict"], "suspect")
        self.assertEqual(res["results"][0]["matches"][0]["date"], "2026-12-09")

    def test_no_past_drafts_is_not_an_error(self):
        empty = os.path.join(self.tmp.name, "空项目")
        os.makedirs(empty)
        self.projects.append({"id": "proj_2", "name": "空项目", "path": empty})
        ctx = tl.resolve_library_check({"runTitle": "搜寻新闻", "libraryCheck": {"projectId": "proj_2"}},
                                       self.projects, self.app_root)
        res = self.check({"items": [{"title": "任意新闻标题"}]}, ctx)
        self.assertTrue(res["ok"])
        self.assertEqual(res["results"][0]["verdict"], "new")
        self.assertIn("没找到", res["note"])

    def test_errors(self):
        self.assertFalse(tl.tool_check_library_duplicates({"items": [{"title": "x"}]}, self.sandbox)["ok"])
        res = self.check({}, self.ctx())
        self.assertIn("items", res["error"])
        broken = tl.resolve_library_check({"libraryCheck": {"projectId": "nope"}}, self.projects, self.app_root)
        self.assertIn("已不存在", self.check({"items": [{"title": "x"}]}, broken)["error"])
        self.assertFalse(self.check({"draft_file": "../外面.md"})["ok"])

    def test_tool_only_offered_when_bound(self):
        self.assertNotIn("check_library_duplicates", visible_tool_names())
        with tl._library_check(self.ctx()):
            self.assertIn("check_library_duplicates", visible_tool_names())
        self.assertIsNone(getattr(_execution, "library_check", None))


class RunTests(LibraryFixture):
    def run_task(self, library_check):
        sent = []
        replies = [
            {"tool_calls": [{"id": "c1", "type": "function", "function": {
                "name": "check_library_duplicates",
                "arguments": json.dumps({"items": [{"title": "DeepSeek筹备IPO，估值或达2500亿美元"}]}, ensure_ascii=False),
            }}]},
            {"content": "今天的新闻：苹果发布新款头显；某机构公布行业报告。已剔除与 12-11 重复的 DeepSeek 一条。"},
        ]

        def post(url, payload, headers=None, **kwargs):
            sent.append(json.loads(json.dumps(payload)))
            msg = replies[min(len(sent) - 1, len(replies) - 1)]
            return 200, {"choices": [{"message": {"role": "assistant", **msg}, "finish_reason": "stop"}]}

        task = {"id": "t1", "title": "每日新闻", "runTitle": "搜寻新闻", "note": "整理今天的新闻。"}
        with mock.patch.object(ar_model_loop, "_post_json", post), \
                mock.patch.object(tl, "beijing_now", lambda: datetime.datetime(2026, 12, 12, 9, 0)):
            result = ar.run_agent_task(
                provider="deepseek", api_key="test-key", base_url="https://example.invalid", model="m",
                system_instruction="", user_prompt=task["note"], sandbox_root=self.sandbox, workspace_dir="0001_test",
                folder_name="20261212_090000_test_round1_step1", member={"id": "m1", "name": "写手", "modelMode": "text"},
                task=task, model_mode="text", library_check=library_check,
            )
        return result, sent

    def test_bound_step_gets_guide_tool_and_result(self):
        result, sent = self.run_task(self.ctx())
        first = sent[0]
        names = [t["function"]["name"] for t in first["tools"]]
        self.assertIn("check_library_duplicates", names)
        system = "\n".join(m["content"] for m in first["messages"] if m["role"] == "system")
        self.assertIn("往期查重", system)
        self.assertIn("「速览泉球」 / 搜寻新闻", system)
        tool_msg = next(m for m in sent[1]["messages"] if m["role"] == "tool")
        payload = json.loads(tool_msg["content"])
        self.assertEqual(payload["results"][0]["verdict"], "suspect")
        steps = result.get("toolSteps") or result.get("steps") or []
        self.assertTrue(any(s.get("tool") == "check_library_duplicates" for s in steps), result.keys())
        self.assertIsNone(getattr(_execution, "library_check", None))

    def test_unbound_step_has_no_tool(self):
        _, sent = self.run_task(None)
        names = [t["function"]["name"] for t in sent[0]["tools"]]
        self.assertNotIn("check_library_duplicates", names)


if __name__ == "__main__":
    unittest.main()
