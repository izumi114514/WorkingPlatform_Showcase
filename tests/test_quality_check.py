"""AI 质检：各种成品怎么看、结论怎么解析、出错不放行，以及自动重做和重新质检的后台派发。"""

import datetime
import json
import os
import shutil
import subprocess
import tempfile
import threading
import unittest
import zipfile
from contextlib import ExitStack
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from backend import provider_config
from backend import runtime as service_runtime
from backend.execution import worker
from backend.scheduler import dispatch
from backend.scheduler import reconcile
import agent_runtime
import state_store
from agent import quality_check as qc

PNG = bytes.fromhex(
    "89504e470d0a1a0a0000000d4948445200000001000000010806000000"
    "1f15c4890000000d49444154789c6360f8cf500f0003860180dc8c5b8d0000000049454e44ae426082")
OK = json.dumps({"passed": True, "summary": "符合要求", "issues": [], "advice": "", "notes": ""})
BAD = json.dumps({"passed": False, "summary": "字数不够", "advice": "补充内容", "notes": "",
                  "issues": [{"basis": "300 字", "file": "稿.md", "problem": "只有 80 字", "suggestion": "补到 300 字"}]})
ALL_INPUTS = ["text", "image", "audio", "video", "document"]


def gemini_reply(text):
    return 200, {"candidates": [{"content": {"parts": [{"text": "想一想", "thought": True}, {"text": text}]}}]}


def openai_reply(text):
    return 200, {"choices": [{"message": {"content": text}}]}


class QualityCheckTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        (self.root / "结果展示").mkdir()
        (self.root / "过程资料").mkdir()

    def put(self, name, data):
        path = self.root / "结果展示" / name
        path.write_bytes(data if isinstance(data, bytes) else data.encode("utf-8"))
        return path

    def check(self, replies, provider="gemini", abilities=None, **config):
        config = {"memberName": "小检", "provider": provider, "model": "m", "input": abilities or ALL_INPUTS, **config}
        with patch.object(qc, "_post_model", side_effect=replies) as post:
            record = qc.run_quality_check(config, lambda name: ("k", "http://127.0.0.1:1"), str(self.root), "写 300 字", "写好了")
        self.calls = [call.args[1] for call in post.call_args_list]
        return record

    def test_text_passes_and_report_is_written(self):
        self.put("稿.md", "正文内容")
        record = self.check([gemini_reply("```json\n" + OK + "\n```")], focus="数字要对")
        self.assertEqual(record["status"], "passed")
        self.assertEqual(record["checkedFiles"], [{"name": "稿.md", "method": "直接阅读"}])
        self.assertIn("符合要求", (self.root / record["reportFile"]).read_text(encoding="utf-8"))
        sent = json.dumps(self.calls[0], ensure_ascii=False)
        for text in ("写 300 字", "正文内容", "数字要对"):
            self.assertIn(text, sent)
        # 再查一次另存一份报告，不覆盖
        self.assertNotEqual(self.check([gemini_reply(OK)])["reportFile"], record["reportFile"])

    def test_failed_keeps_issues(self):
        self.put("稿.md", "短")
        record = self.check([gemini_reply(BAD)])
        self.assertEqual(record["status"], "failed")
        self.assertEqual(record["issues"][0]["suggestion"], "补到 300 字")

    def test_retries_once_then_gives_up_without_passing(self):
        self.put("稿.md", "正文")
        self.assertEqual(self.check([gemini_reply("我觉得不错"), gemini_reply(OK)])["status"], "passed")
        for replies in ([gemini_reply("不错"), gemini_reply("很好")], [(500, {"error": {"message": "忙"}})] * 2, [OSError("断网")] * 2):
            record = self.check(replies)
            self.assertEqual(record["status"], "error")
            self.assertEqual(len(self.calls), 2)
            self.assertIn("质检没有做成", record["summary"])

    def test_verdict_parsing_rejects_contradictions(self):
        contradictory = json.dumps({"passed": True, "issues": [{"problem": "错"}]})
        for text in ("", "{", "[]", '{"passed": "true"}', '{"passed": false}', contradictory):
            self.assertIsNone(qc._parse_verdict(text), text)
        self.assertEqual(qc._parse_verdict('{"passed": false, "summary": "缺标题"}')["issues"][0]["problem"], "缺标题")

    def test_no_deliverable_or_unavailable_reviewer_is_error(self):
        self.assertEqual(self.check([])["status"], "error")
        self.put("稿.md", "正文")
        record = self.check([], issue="质检员已移除")
        self.assertEqual((record["status"], record["summary"]), ("error", "质检员已移除"))
        self.assertEqual(self.calls, [])

    def test_image_is_sent_in_each_channels_format(self):
        self.put("图.png", PNG)
        self.assertEqual(self.check([gemini_reply(OK)])["status"], "passed")
        self.assertTrue(any("inlineData" in p for p in self.calls[0]["contents"][0]["parts"]))
        self.assertEqual(self.check([openai_reply(OK)], provider="openai", abilities=["text", "image"])["status"], "passed")
        self.assertTrue(any(p["type"] == "image_url" for p in self.calls[0]["messages"][1]["content"]))

    def test_unseen_deliverable_never_passes(self):
        self.put("图.png", PNG)
        record = self.check([], provider="deepseek", abilities=["text"])
        self.assertEqual((record["status"], self.calls), ("error", []))
        self.put("稿.md", "正文")
        record = self.check([openai_reply(OK)], provider="deepseek", abilities=["text"])
        self.assertEqual(record["status"], "error")
        self.assertEqual([f["name"] for f in record["uncheckedFiles"]], ["图.png"])
        self.assertIsInstance(self.calls[0]["messages"][1]["content"], str)
        # 看到的部分已经不合格，照样算不合格
        self.assertEqual(self.check([openai_reply(BAD)], provider="deepseek", abilities=["text"])["status"], "failed")

    def test_office_text_is_extracted_and_broken_file_is_reported(self):
        ns = 'xmlns:a="urn:a"'
        with zipfile.ZipFile(self.root / "结果展示" / "片.pptx", "w") as z:
            for n in (10, 2, 1):
                z.writestr(f"ppt/slides/slide{n}.xml", f"<a:s {ns}><a:p><a:t>第{n}张</a:t></a:p></a:s>")
        with zipfile.ZipFile(self.root / "结果展示" / "表.xlsx", "w") as z:
            z.writestr("xl/sharedStrings.xml", f"<a:sst {ns}><a:si><a:t>油价</a:t></a:si></a:sst>")
            z.writestr("xl/worksheets/sheet1.xml",
                       f'<a:w {ns}><a:row><a:c r="A1" t="s"><a:v>0</a:v></a:c><a:c r="B1"><a:v>66.5</a:v></a:c></a:row></a:w>')
        self.put("坏.docx", "不是压缩包")
        record = self.check([gemini_reply(OK)])
        sent = json.dumps(self.calls[0], ensure_ascii=False)
        self.assertLess(sent.index("第2张"), sent.index("第10张"))
        self.assertIn("A1=油价 | B1=66.5", sent)
        self.assertEqual([f["name"] for f in record["uncheckedFiles"]], ["坏.docx"])

    def test_audio_falls_back_to_transcript(self):
        self.put("音.mp3", b"x" * 10)
        with patch.object(qc, "media_duration", return_value=3.0), \
                patch.object(qc, "transcribe_audio", return_value=("zh", [{"startMs": 500, "endMs": 900, "text": "大家好"}])):
            record = self.check([openai_reply(OK)], provider="openai", abilities=["text", "image"])
        self.assertIn("大家好", self.calls[0]["messages"][1]["content"])
        self.assertIn("没有听音色", record["checkedFiles"][0]["method"])
        self.assertEqual(record["status"], "passed")

    @unittest.skipUnless(shutil.which("ffmpeg"), "本机没有 FFmpeg")
    def test_video_frames_for_image_only_reviewer(self):
        subprocess.run(["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", "color=red:s=64x64:d=2", str(self.root / "结果展示" / "片.mp4")],
                       check=True, timeout=60)
        record = self.check([openai_reply(OK)], provider="openai", abilities=["text", "image"])
        images = [p for p in self.calls[0]["messages"][1]["content"] if p["type"] == "image_url"]
        self.assertEqual(len(images), 3)
        self.assertEqual(record["status"], "passed")
        self.check([gemini_reply(OK)])
        self.assertTrue(any(p.get("inlineData", {}).get("mimeType") == "video/mp4" for p in self.calls[0]["contents"][0]["parts"]))

    def test_long_text_is_marked_as_partly_unchecked(self):
        self.put("长.md", "字" * 50)
        with patch.object(qc, "TEXT_LIMIT", 20):
            record = self.check([gemini_reply(OK)])
        self.assertEqual(record["status"], "error")
        self.assertIn("后半部分", record["uncheckedFiles"][0]["name"])

    def test_previous_version_text(self):
        self.put("稿.md", "上一版")
        self.put("图.png", PNG)
        self.assertIn("上一版", qc.previous_version_text(str(self.root)))
        self.assertNotIn("图.png", qc.previous_version_text(str(self.root)))
        self.assertEqual(qc.previous_version_text(str(self.root / "没有")), "")


WRITER = {"id": "w", "name": "小写", "type": "ai", "defaultModel": "gemini-4-neon", "permissionLevel": "full_in_sandbox",
          "workspaceDir": "writer"}
CHECKER = dict(WRITER, id="c", name="小检", workspaceDir="checker")


class QualityFollowUpTests(unittest.TestCase):
    def setUp(self):
        patches = ExitStack()
        self.addCleanup(patches.close)
        temp = patches.enter_context(tempfile.TemporaryDirectory())
        self.workspaces = Path(temp) / "workspaces"
        runtime = self.workspaces / ".runtime"
        patches.enter_context(patch.multiple(
            service_runtime, WORKSPACES_ROOT=str(self.workspaces), RUNTIME_DIR=str(runtime),
            JOBS_FILE=str(runtime / "jobs.json"), _jobs_store={}, _job_cancel_events={}, _runtime_initialized=True,
        ))
        patches.enter_context(patch.object(service_runtime, "load_dotenv", return_value={"GEMINI_API_KEY": "test"}))
        state_store.init(str(runtime / "workbench.db"))
        self.addCleanup(lambda: state_store._conn.close())
        # 后台线程不自动跑，由 work() 手动执行，顺序可控
        self.thread = Mock()
        patches.enter_context(patch.object(worker, "threading", SimpleNamespace(
            Thread=self.thread, Event=threading.Event, get_ident=threading.get_ident, current_thread=threading.current_thread)))
        self.runs = patches.enter_context(patch.object(agent_runtime, "run_agent_task", side_effect=self.fake_run))
        self.verdicts = []
        self.checks = patches.enter_context(patch.object(agent_runtime, "run_quality_check", side_effect=self.fake_check))

    def fake_run(self, **kwargs):
        out = Path(kwargs["sandbox_root"]) / "结果展示"
        out.mkdir(parents=True, exist_ok=True)
        (out / "稿.md").write_text(f"第 {self.runs.call_count} 版", encoding="utf-8")
        return {"ok": True, "text": "写好了", "model": kwargs["model"], "files": ["结果展示/稿.md"], "toolSteps": [],
                "agentUsed": True, "workspaceDir": kwargs["workspace_dir"], "folderName": kwargs["folder_name"]}

    def fake_check(self, config, credentials, sandbox_root, prompt, **kwargs):
        self.checked_text = (Path(sandbox_root) / "结果展示" / "稿.md").read_text(encoding="utf-8")
        status = self.verdicts.pop(0)
        return {"status": status, "summary": status, "issues": [{"problem": "只有 80 字"}] if status == "failed" else [],
                "reviewerName": config["memberName"], "model": config["model"], "reportFile": ""}

    def install(self, **check):
        task = {"id": "t", "title": "写稿", "note": "写 300 字", "status": "todo", "assigneeId": "w",
                "qualityCheck": {"memberId": "c", **check}, "executionLogs": [], "createdAt": 1, "numberingRule": "delivery",
                "schedule": {"type": "once", "runAt": int(datetime.datetime.now().timestamp() * 1000) - 1000}}
        state_store.commit(
            collections=[
                {"key": provider_config.MEMBERS_KEY, "value": json.dumps([WRITER, CHECKER]), "baseVersion": 0},
                {"key": provider_config.PROVIDER_CONFIG_KEYS["gemini"], "baseVersion": 0, "value": json.dumps(
                    {"mode": "proxy", "enabledModels": ["gemini-4-neon"]})},
            ],
            tasks=[{"id": "t", "data": task, "baseVersion": 0}])
        self.assertEqual(len(dispatch.check_due_scheduled_tasks_once(datetime.datetime.now())), 1)
        self.work()

    def work(self):
        call = self.thread.call_args
        call.kwargs["target"](*call.kwargs.get("args", ()))
        reconcile.reconcile_jobs_once()

    def card(self):
        return state_store.get_task("t")[0]

    def test_retry_is_dispatched_once_and_carries_previous_version(self):
        self.verdicts = ["failed", "passed"]
        self.install(onFail="retry")
        self.assertEqual(self.card()["status"], "in_progress")
        self.assertEqual(len(dispatch.check_quality_follow_ups_once()), 1)
        self.assertEqual(dispatch.check_quality_follow_ups_once(), [])
        self.assertEqual(self.card()["executionLogs"][0]["triggerType"], "quality_retry")
        self.work()
        prompt = self.runs.call_args.kwargs["user_prompt"]
        self.assertIn("只有 80 字", prompt)
        self.assertIn("第 1 版", prompt)
        self.assertEqual(self.checked_text, "第 2 版")
        self.assertEqual(self.card()["status"], "awaiting_review")
        self.assertEqual(dispatch.check_quality_follow_ups_once(), [])

    def test_failed_dispatch_is_recorded_on_the_card(self):
        self.verdicts = ["failed"]
        self.install(onFail="retry")
        with patch.object(worker, "launch_background_agent_job", side_effect=RuntimeError("起不来")):
            dispatch.check_quality_follow_ups_once()
        reconcile.reconcile_jobs_once()
        card = self.card()
        self.assertEqual(card["errorReport"]["status"], "open")
        self.assertIn("起不来", card["errorReport"]["reason"])
        self.assertEqual(dispatch.check_quality_follow_ups_once(), [])

    def request_recheck(self):
        card, version = state_store.get_task("t")[:2]
        card["errorReport"]["status"] = "retried"
        card["qualityFollowUp"] = {"kind": "recheck", "logId": card["executionLogs"][0]["id"], "at": 1}
        state_store.commit(tasks=[{"id": "t", "data": card, "baseVersion": version}])
        return Path(self.workspaces, "writer", "outputs", card["executionLogs"][0]["folderName"])

    def test_recheck_does_not_rerun_the_task(self):
        self.verdicts = ["failed", "passed"]
        self.install()
        folder = self.request_recheck()
        self.assertEqual(len(dispatch.check_quality_follow_ups_once()), 1)
        self.work()
        self.assertEqual(self.runs.call_count, 1)
        card = self.card()
        self.assertEqual(card["status"], "awaiting_review")
        self.assertEqual(card["executionLogs"][0]["folderName"], folder.name)

    def test_cancelling_a_recheck_keeps_the_deliverable(self):
        self.verdicts = ["failed"]
        self.install()
        folder = self.request_recheck()
        job, = dispatch.check_quality_follow_ups_once()
        self.assertEqual(job["folderName"], "")
        service_runtime._job_cancel_events[job["jobId"]].set()
        self.work()
        self.assertTrue((folder / "结果展示" / "稿.md").is_file())

    def test_recheck_reports_when_deliverable_is_gone(self):
        self.verdicts = ["failed"]
        self.install()
        shutil.rmtree(self.request_recheck())
        dispatch.check_quality_follow_ups_once()
        reconcile.reconcile_jobs_once()
        self.assertIn("已被清理", self.card()["errorReport"]["reason"])


if __name__ == "__main__":
    unittest.main()
