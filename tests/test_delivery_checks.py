"""交付检查：模型不支持工具调用时不静默降级；成品文件能打开、数量和格式符合任务要求。不调用真实模型。"""
import io
import json
import os
import shutil
import subprocess
import tempfile
import unittest
import wave
import zipfile
from types import SimpleNamespace
from unittest import mock

from PIL import Image

import agent_runtime as ar
import agent.channel_agy as ar_agy
import agent.delivery as ar_delivery
import agent.model_loop as ar_model_loop


def run_text_task(task, responses):
    calls = iter(responses)
    with tempfile.TemporaryDirectory() as root, \
            mock.patch.object(ar_model_loop, "_post_json", lambda *a, **k: next(calls)):
        return ar.run_agent_task(
            provider="deepseek",
            api_key="test-key",
            base_url="https://example.invalid",
            model="no-tools-model",
            system_instruction="",
            user_prompt=task["note"],
            sandbox_root=root,
            workspace_dir="0001_test",
            folder_name="20261208_000000_test_round1_step1",
            member={"id": "m1", "name": "写手", "modelMode": "text"},
            task=task,
            model_mode="text",
        )


TOOLS_REJECTED = (400, {"error": {"message": "This model does not support tools / function calling"}})


def text_reply(text):
    return 200, {"choices": [{"message": {"content": text}, "finish_reason": "stop"}]}


class ToolsUnsupportedTests(unittest.TestCase):
    def test_text_delivery_keeps_a_visible_failed_step(self):
        result = run_text_task(
            {"id": "t1", "title": "新闻", "note": "用三句话总结今天的科技新闻。"},
            [TOOLS_REJECTED, text_reply("今天的科技新闻主要有三条：一是某公司发布新芯片；二是某应用更新隐私条款；三是某机构公布行业报告。")],
        )
        self.assertTrue(result["ok"], result)
        self.assertIsNone(result["errorReport"])
        step = result["toolSteps"][0]
        self.assertEqual(step["tool"], ar.TOOLS_UNSUPPORTED_TOOL)
        self.assertFalse(step["ok"])
        self.assertIn("不支持工具调用", step["summary"])

    def test_file_delivery_names_the_model_as_the_cause(self):
        result = run_text_task(
            {"id": "t2", "title": "周报", "note": "整理本周新闻，导出 Word 文档。"},
            [TOOLS_REJECTED, text_reply("本周新闻要点如下：一、芯片发布；二、隐私条款更新；三、行业报告出炉。")],
        )
        report = result["errorReport"]
        self.assertIsNotNone(report, result)
        self.assertTrue(report["reason"].startswith(ar.TOOLS_UNSUPPORTED_SUMMARY), report)
        self.assertIn("换一个支持工具调用的模型", report["humanAction"])


def png_bytes(fmt="PNG"):
    buf = io.BytesIO()
    Image.new("RGB", (8, 8), "red").save(buf, fmt)
    return buf.getvalue()


def wav_bytes(frames):
    buf = io.BytesIO()
    with wave.open(buf, "wb") as clip:
        clip.setnchannels(1)
        clip.setsampwidth(2)
        clip.setframerate(8000)
        clip.writeframes(b"\0\0" * frames)
    return buf.getvalue()


# 一页空白的最小合法 PDF
MINIMAL_PDF = (
    b'%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 '
    b'0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 72 72]>>endob'
    b'j\nxref\n0 4\n0000000000 65535 f \n0000000009 00000 n \n0000000052 00000 n \n000000010'
    b'1 00000 n \ntrailer<</Size 4/Root 1 0 R>>\nstartxref\n162\n%%EOF\n'
)


class ShowcaseFileTests(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.dir)

    def problem(self, name, data):
        path = os.path.join(self.dir, name)
        with open(path, "wb") as fh:
            fh.write(data)
        return ar.showcase_file_problem(path, name, len(data))

    def test_images_must_really_be_images(self):
        self.assertEqual(self.problem("ok.png", png_bytes()), "")
        self.assertEqual(self.problem("jpeg_named.png", png_bytes("JPEG")), "")
        self.assertIn("不是图片", self.problem("fake.png", "这是一段文字".encode()))
        self.assertIn("损坏", self.problem("cut.png", png_bytes()[:40]))

    def test_audio_needs_sound_data(self):
        self.assertEqual(self.problem("ok.wav", wav_bytes(800)), "")
        self.assertIn("没有声音数据", self.problem("empty.wav", wav_bytes(0)))

    def test_broken_video_is_rejected_and_missing_ffprobe_does_not_block(self):
        fake = b"not a video at all"
        if ar._ffprobe_executable():
            self.assertIn("视频文件损坏", self.problem("fake.mp4", fake))
        with mock.patch.object(ar_delivery, "_ffprobe_executable", return_value=""):
            self.assertEqual(self.problem("fake2.mp4", fake), "")

    @unittest.skipUnless(shutil.which("ffmpeg") and ar._ffprobe_executable(), "需要 ffmpeg 生成样片")
    def test_real_video_passes(self):
        path = os.path.join(self.dir, "ok.mp4")
        subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=c=black:s=64x64:d=1", path], check=True)
        self.assertEqual(ar.showcase_file_problem(path, "ok.mp4", os.path.getsize(path)), "")

    def test_office_and_pdf_files_are_checked(self):
        self.assertIn("PPT 文件损坏", self.problem("deck.pptx", b"PK not really"))
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as doc:
            doc.writestr("ppt/presentation.xml", "<p/>")
        self.assertEqual(self.problem("deck2.pptx", buf.getvalue()), "")
        self.assertIn("PDF", self.problem("a.pdf", b"hello"))
        self.assertIn("不完整", self.problem("head_only.pdf", b"%PDF-1.7\n"))
        self.assertIn("不完整", self.problem("cut.pdf", MINIMAL_PDF[:-30]))
        self.assertEqual(self.problem("ok.pdf", MINIMAL_PDF), "")


class RequirementTests(unittest.TestCase):
    def counts(self, note):
        return [(label, need) for label, _, need in ar.required_file_counts({"note": note})]

    def formats(self, note):
        return [label for label, _ in ar.required_file_formats({"note": note})]

    def test_counts_only_when_asked_to_make_several(self):
        self.assertEqual(self.counts("生成 3 张海报"), [("张图片", 3)])
        self.assertEqual(self.counts("请做两段短视频"), [("个视频", 2)])
        self.assertEqual(self.counts("画一张图"), [])
        self.assertEqual(self.counts("参考附件里的 5 张图片写文案"), [])

    def test_formats_only_when_asked_to_deliver_them(self):
        self.assertEqual(self.formats("整理后导出 PPT"), ["PPT"])
        self.assertEqual(self.formats("生成一份幻灯片"), ["PPT"])
        self.assertEqual(self.formats("输出 Excel 表格"), ["Excel"])
        self.assertEqual(self.formats("把结果做成pdf版"), ["PDF"])
        self.assertEqual(self.formats("整理成 PPT 的大纲"), [])
        self.assertEqual(self.formats("根据 PDF 写摘要"), [])
        self.assertEqual(self.formats("总结这个 PDF 文件，输出 Markdown"), [])
        self.assertEqual(self.formats("读取 PDF 格式的报告并写摘要"), [])
        self.assertEqual(self.formats("PPT 版本见附件，请写总结"), [])
        self.assertEqual(self.formats("生成 PDF 文件"), ["PDF"])


def run_with_files(note, files, contract=None, steps=()):
    def fake_loop(api_key, base_url, model, system_instruction, user_prompt, sandbox_root, *args, **kwargs):
        for name, data in files.items():
            with open(os.path.join(sandbox_root, ar.SHOWCASE_DIR, name), "wb") as fh:
                fh.write(data)
        return "已完成，成品见结果展示。", list(steps), None, ""

    with tempfile.TemporaryDirectory() as root, mock.patch.object(ar, "_run_deepseek_loop", fake_loop):
        return ar.run_agent_task(
            provider="deepseek", api_key="k", base_url="https://example.invalid", model="deepseek-chat",
            system_instruction="", user_prompt=note, sandbox_root=root, workspace_dir="0001_test",
            folder_name="20261208_000000_test_round1_step1", member={"id": "m1", "name": "美工", "modelMode": "text"},
            task={"id": "t", "title": "交付", "note": note, "deliveryContract": contract}, model_mode="text",
        )


class DeliveryRequirementTests(unittest.TestCase):
    def test_too_few_images_fails(self):
        result = run_with_files("生成 3 张海报", {"a.png": png_bytes()})
        self.assertIn("任务要求 3 张图片，实际只交付了 1 个", result["errorReport"]["reason"])

    def test_enough_images_pass(self):
        result = run_with_files("生成 3 张海报", {f"{n}.png": png_bytes() for n in "abc"})
        self.assertIsNone(result["errorReport"], result)

    def test_markdown_instead_of_ppt_fails(self):
        result = run_with_files("整理本周进展，导出 PPT", {"周报.md": "# 周报\n\n本周完成三项工作。".encode()})
        self.assertIn("任务要求交付 PPT", result["errorReport"]["reason"])

    def test_fake_image_fails(self):
        result = run_with_files("画一张海报", {"poster.png": b"<svg>not png</svg>"})
        self.assertIn("poster.png：图片文件损坏", result["errorReport"]["reason"])


# 与 store.js resolveDeliveryContract 的输出同形
def contract(fmt, **extra):
    table = {
        "pptx": ("PPT", "份", [".pptx"]), "md": ("Markdown 文档", "份", [".md"]), "docx": ("Word 文档", "份", [".docx"]),
        "pdf": ("PDF", "份", [".pdf"]), "image": ("图片", "张", [".png", ".jpg", ".jpeg", ".webp", ".gif"]),
        "video": ("视频", "个", [".mp4", ".webm", ".mov"]),
    }
    label, unit, exts = table[fmt]
    return {"format": fmt, "minCount": 1, "label": label, "unit": unit, "exts": exts, **extra}


def make_video(directory, seconds):
    path = os.path.join(directory, f"v{seconds}.mp4")
    subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", f"color=c=black:s=64x64:d={seconds}", path], check=True)
    with open(path, "rb") as fh:
        return fh.read()


MD = "# 周报\n\n本周完成三项工作。".encode()


class DeliveryContractTests(unittest.TestCase):
    def reason(self, result):
        return (result["errorReport"] or {}).get("reason", "")

    def test_format_and_count_come_from_the_card(self):
        result = run_with_files("整理本周进展", {"周报.md": MD}, contract("pptx"))
        self.assertIn("交付要求至少 1 份PPT", self.reason(result))
        result = run_with_files("画海报", {"a.png": png_bytes(), "b.png": png_bytes()}, contract("image", minCount=3))
        self.assertIn("符合要求的只有 2 张", self.reason(result))
        result = run_with_files("画海报", {f"{n}.png": png_bytes() for n in "abc"}, contract("image", minCount=3))
        self.assertIsNone(result["errorReport"], result)

    def test_card_overrides_guessing_from_the_note(self):
        # 正文写了「导出 PDF」，但任务卡选的是 Markdown：按任务卡判断
        result = run_with_files("整理周报，导出 PDF", {"周报.md": MD}, contract("md"))
        self.assertIsNone(result["errorReport"], result)
        self.assertTrue(ar.requires_word_file({"note": "随便写写", "deliveryContract": contract("docx")}))
        self.assertFalse(ar.requires_word_file({"note": "导出 Word 文档", "deliveryContract": contract("pdf")}))
        # 只勾了联网查证、没选格式：格式仍按正文判断
        self.assertTrue(ar.requires_word_file({"note": "导出 Word 文档", "deliveryContract": {"requireWebSearch": True}}))

    def test_web_research_must_actually_succeed(self):
        need_web = {"requireWebSearch": True}
        result = run_with_files("写一段行业动态", {"动态.md": MD}, need_web)
        self.assertIn("必须联网查证", self.reason(result))
        failed = [{"step": 1, "args": "", "durationMs": 0, "tool": "web_search", "ok": False, "summary": "网络错误"}]
        self.assertIn("必须联网查证", self.reason(run_with_files("写一段行业动态", {"动态.md": MD}, need_web, failed)))
        ok = [{"step": 1, "args": "", "durationMs": 0, "tool": "fetch_url", "ok": True, "summary": "已抓取"}]
        self.assertIsNone(run_with_files("写一段行业动态", {"动态.md": MD}, need_web, ok)["errorReport"])
        # Antigravity CLI 未回报成功联网工具调用时不再跳过检查
        cli = [{"step": 1, "args": "", "durationMs": 0, "tool": "agy_cli", "ok": True, "summary": "CLI 完成"}]
        self.assertIn("Antigravity CLI 执行中未检测到成功的联网搜索或网页抓取记录", self.reason(run_with_files("写一段行业动态", {"动态.md": MD}, need_web, cli)))

    def test_agy_cli_web_research_stream_json_tracking(self):
        need_web = {"requireWebSearch": True}
        task = {"id": "t_agy", "title": "行业快讯", "note": "联网查证并总结行业动态", "deliveryContract": need_web}

        def run_cli_case(stdout_text):
            captured_cmds = []

            def fake_run(cmd, cwd=None, timeout=60):
                captured_cmds.append(list(cmd))
                os.makedirs(os.path.join(cwd, ar.SHOWCASE_DIR), exist_ok=True)
                with open(os.path.join(cwd, ar.SHOWCASE_DIR, "动态.md"), "wb") as fh:
                    fh.write(MD)
                return SimpleNamespace(returncode=0, stdout=stdout_text, stderr="")

            with tempfile.TemporaryDirectory() as root, \
                    mock.patch.object(ar_agy, "resolve_agy_cli_binary", return_value="agy-mock.exe"), \
                    mock.patch.object(ar_agy, "_run_agy_subprocess", fake_run):
                result = ar.run_agent_task(
                    provider="agy_cli", api_key="", base_url="", model="agy:gemini-test",
                    system_instruction="", user_prompt=task["note"], sandbox_root=root,
                    workspace_dir="0001_test", folder_name="20261209_000000_agy_round1_step1",
                    member={"id": "m1", "name": "调研员", "modelMode": "text"},
                    task=task, model_mode="text",
                )
            return result, captured_cmds

        # 1. stream-json 中包含成功的 search_web 调用：通过联网核验
        ok_stream = "\n".join([
            json.dumps({"type": "tool_use", "id": "c1", "name": "search_web", "input": {"query": "2026 AI news"}}),
            json.dumps({"type": "tool_result", "tool_use_id": "c1", "is_error": False, "content": "ok"}),
            json.dumps({"event": "result", "result": {"status": "SUCCESS", "response": "已完成联网查证并交付动态。"}}),
        ])
        res_ok, cmds_ok = run_cli_case(ok_stream)
        self.assertIsNone(res_ok["errorReport"], res_ok)
        self.assertIn("stream-json", cmds_ok[0])
        self.assertTrue(any(s.get("tool") == "web_search" and s.get("ok") for s in res_ok["toolSteps"]))

        # 2. stream-json 中联网调用失败：拦截
        fail_stream = "\n".join([
            json.dumps({"type": "tool_use", "id": "c2", "name": "fetch_url", "input": {"url": "https://example.invalid"}}),
            json.dumps({"type": "tool_result", "tool_use_id": "c2", "is_error": True, "error": "timeout"}),
            json.dumps({"status": "SUCCESS", "response": "已完成。"}),
        ])
        res_fail, _ = run_cli_case(fail_stream)
        self.assertIn("Antigravity CLI 执行中未检测到成功的联网搜索或网页抓取记录", self.reason(res_fail))

        # 3. 无联网工具调用轨迹：拦截
        no_web_stream = json.dumps({"status": "SUCCESS", "response": "已完成。"})
        res_none, _ = run_cli_case(no_web_stream)
        self.assertIn("Antigravity CLI 执行中未检测到成功的联网搜索或网页抓取记录", self.reason(res_none))

    def test_unreadable_media_duration_fails_min_duration_contract(self):
        # 无法读取媒体时长（如无 ffprobe）时，显式约定了 minDurationSec 的任务不应放行
        with mock.patch.object(ar_delivery, "_ffprobe_executable", return_value=""):
            res = run_with_files("剪一段视频", {"clip.mp4": b"placeholder"}, contract("video", minDurationSec=2))
            self.assertIn("无法读取时长的：clip.mp4", self.reason(res))
            # 未约定最短时长时，仍按原规则不因缺少 ffprobe 阻断
            res_no_min = run_with_files("剪一段视频", {"clip.mp4": b"placeholder"}, contract("video"))
            self.assertIsNone(res_no_min["errorReport"], res_no_min)

    @unittest.skipUnless(shutil.which("ffmpeg") and ar._ffprobe_executable(), "需要 ffmpeg 生成样片")
    def test_video_duration_is_checked(self):
        with tempfile.TemporaryDirectory() as tmp:
            short, long = make_video(tmp, 1), make_video(tmp, 3)
        result = run_with_files("剪一段视频", {"短.mp4": short}, contract("video", minDurationSec=2))
        self.assertIn("时长不够的：短.mp4（1.0 秒）", self.reason(result))
        result = run_with_files("剪一段视频", {"短.mp4": short, "长.mp4": long}, contract("video", minDurationSec=2))
        self.assertIsNone(result["errorReport"], result)


if __name__ == "__main__":
    unittest.main()
