"""阿里云百炼生图（Qwen-Image 3.0）工具、单任务 15 张审批上限、缓存复用与原生生图员工模式测试。"""

import json
import os
import struct
import tempfile
import unittest
import zlib
from pathlib import Path
from unittest import mock

import agent_runtime as ar
import dashscope_image
import fal_image
from agent.tools_image import MAX_IMAGES_PER_TASK_DEFAULT, _image_tools, clean_image_gen_settings, tool_generate_images


def _make_valid_png(width=64, height=64):
    def _chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    rows = []
    for y in range(height):
        row = bytearray([0])
        for x in range(width):
            row.extend(((x * 7 + y * 3) % 256, (x * 5 + y * 11) % 256, (x * 13 + y * 17) % 256))
        rows.append(bytes(row))
    return b"\x89PNG\r\n\x1a\n" + _chunk(b"IHDR", ihdr) + _chunk(b"IDAT", zlib.compress(b"".join(rows))) + _chunk(b"IEND", b"")


FAKE_PNG = _make_valid_png()


class DashscopeImageModuleTests(unittest.TestCase):
    def test_normalize_size_and_origin(self):
        self.assertEqual(dashscope_image.normalize_size("1280x720"), "1280*720")
        self.assertEqual(dashscope_image.normalize_size("1024*1024"), "1024*1024")
        self.assertEqual(dashscope_image.normalize_size(""), "")
        with self.assertRaises(ValueError):
            dashscope_image.normalize_size("200*200")
        with self.assertRaises(ValueError):
            dashscope_image.normalize_size("bad-size")
        self.assertEqual(
            dashscope_image.normalize_origin("https://dashscope.aliyuncs.com/compatible-mode/v1"),
            "https://dashscope.aliyuncs.com",
        )

    def test_generate_calls_multimodal_endpoint_and_saves_file(self):
        captured = {}

        def fake_post(endpoint, api_key, payload, timeout):
            captured["endpoint"] = endpoint
            captured["api_key"] = api_key
            captured["payload"] = payload
            return {
                "output": {
                    "choices": [{
                        "message": {
                            "content": [
                                {"image": "https://img.example.invalid/out.png"},
                                {"text": "科技感横屏配图"},
                            ]
                        }
                    }]
                }
            }

        with tempfile.TemporaryDirectory() as root:
            target = os.path.join(root, "cover.png")
            with mock.patch.object(dashscope_image, "_post", fake_post), \
                    mock.patch.object(dashscope_image, "_download_bytes", lambda url, timeout: (FAKE_PNG, "image/png")):
                info = dashscope_image.generate(
                    prompt="科技新闻封面",
                    output_path=target,
                    api_key="sk-secret-key",
                    base_url="https://dashscope.aliyuncs.com/compatible-mode/v1",
                    model="qwen-image-3.0",
                    size="1280x720",
                )
            self.assertEqual(
                captured["endpoint"],
                "https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation",
            )
            self.assertEqual(captured["payload"]["model"], "qwen-image-3.0")
            self.assertEqual(captured["payload"]["parameters"]["size"], "1280*720")
            self.assertFalse(captured["payload"]["parameters"]["watermark"])
            self.assertEqual(info["bytes"], len(FAKE_PNG))
            self.assertTrue(os.path.isfile(target))


class GenerateImagesToolAndApprovalTests(unittest.TestCase):
    def _fake_generate(self, calls):
        def _gen(prompt, output_path, api_key, base_url="", model="", size="", **kwargs):
            calls.append({"prompt": prompt, "model": model, "size": size, "path": output_path})
            os.makedirs(os.path.dirname(output_path), exist_ok=True)
            with open(output_path, "wb") as fh:
                fh.write(FAKE_PNG)
            return {"path": output_path, "bytes": len(FAKE_PNG), "ext": ".png", "model": model, "size": size, "caption": ""}
        return _gen

    def test_fifteen_images_allowed_sixteen_requires_approval(self):
        with tempfile.TemporaryDirectory() as root:
            items_15 = [{"filename": f"img_{i:02d}.png", "prompt": f"新闻配图 {i}"} for i in range(1, 16)]
            items_16 = [{"filename": f"img_{i:02d}.png", "prompt": f"新闻配图 {i}"} for i in range(1, 17)]

            req_15 = ar.check_tool_approval_needed(
                "generate_images", {"items": items_15}, root, "0001_大肥鱼", "run1", "ask_important", False
            )
            self.assertIsNone(req_15)

            req_16 = ar.check_tool_approval_needed(
                "generate_images", {"items": items_16}, root, "0001_大肥鱼", "run1", "full_in_sandbox", False
            )
            self.assertIsNotNone(req_16)
            self.assertFalse(req_16["outsideSandbox"])
            self.assertIn("16", req_16["title"])
            self.assertIn(str(MAX_IMAGES_PER_TASK_DEFAULT), req_16["title"])

            req_16_approved = ar.check_tool_approval_needed(
                "generate_images", {"items": items_16}, root, "0001_大肥鱼", "run1", "ask_important", True
            )
            self.assertIsNone(req_16_approved)

    def test_cumulative_limit_across_multiple_calls_and_cache_reuse(self):
        calls = []
        creds = lambda engine: ("sk-test", "https://dashscope.aliyuncs.com")
        with tempfile.TemporaryDirectory() as root:
            batch1 = [{"filename": f"news{i:02d}.png", "prompt": f"科技新闻 {i}"} for i in range(1, 11)]
            with mock.patch.object(dashscope_image, "generate", self._fake_generate(calls)), \
                    _image_tools(creds, lambda _s: None, "", ["qwen-image-3.0"]):
                res1 = tool_generate_images({"items": batch1, "size": "1280*720"}, root)
                self.assertTrue(res1["ok"], res1)
                self.assertEqual(res1["generated"], 10)
                self.assertEqual(res1["reused"], 0)
                self.assertEqual(res1["totalBilledInTask"], 10)

                # 重复同一批：全部命中缓存，不触发 15 张上限审批，也不重复调接口
                req_cached = ar.check_tool_approval_needed(
                    "generate_images", {"items": batch1, "size": "1280*720"}, root, "0001_大肥鱼", "run1", "ask_important", False
                )
                self.assertIsNone(req_cached)
                res_cached = tool_generate_images({"items": batch1, "size": "1280*720"}, root)
                self.assertTrue(res_cached["ok"], res_cached)
                self.assertEqual(res_cached["generated"], 0)
                self.assertEqual(res_cached["reused"], 10)
                self.assertEqual(len(calls), 10)

                # 再追加 6 张新图（累计 10 + 6 = 16 > 15）：触发超额审批
                batch2 = [{"filename": f"extra{i:02d}.png", "prompt": f"追加配图 {i}"} for i in range(1, 7)]
                req_over = ar.check_tool_approval_needed(
                    "generate_images", {"items": batch2, "size": "1280*720"}, root, "0001_大肥鱼", "run1", "full_in_sandbox", False
                )
                self.assertIsNotNone(req_over)
                self.assertIn("16", req_over["title"])

    def test_plan_file_and_previous_folder_reuse(self):
        calls = []
        creds = lambda engine: ("sk-test", "https://dashscope.aliyuncs.com")
        with tempfile.TemporaryDirectory() as prev_root, tempfile.TemporaryDirectory() as cur_root:
            plan = {"items": [{"scene_id": "cover", "prompt": "金融科技新闻封面"}, {"scene_id": "news01", "prompt": "芯片工厂洁净室"}]}
            plan_path = Path(prev_root, "过程资料", "配图计划.json")
            plan_path.parent.mkdir(parents=True, exist_ok=True)
            plan_path.write_text(json.dumps(plan, ensure_ascii=False), encoding="utf-8")

            with mock.patch.object(dashscope_image, "generate", self._fake_generate(calls)), \
                    _image_tools(creds, lambda _s: None, "", ["z-image-turbo", "qwen-image-3.0"]):
                res1 = tool_generate_images({"plan_file": "过程资料/配图计划.json"}, prev_root)
                self.assertTrue(res1["ok"], res1)
                self.assertEqual(res1["model"], "qwen-image-3.0")
                self.assertEqual(res1["generated"], 2)

            # 第二次执行（重试/续跑）挂载 prev_root 作为 previous_dir：复用前 2 张，仅新生成第 3 张
            plan2 = {"items": plan["items"] + [{"scene_id": "news02", "prompt": "火箭发射升空"}]}
            plan2_path = Path(cur_root, "过程资料", "配图计划.json")
            plan2_path.parent.mkdir(parents=True, exist_ok=True)
            plan2_path.write_text(json.dumps(plan2, ensure_ascii=False), encoding="utf-8")

            with mock.patch.object(dashscope_image, "generate", self._fake_generate(calls)), \
                    _image_tools(creds, lambda _s: None, prev_root, ["qwen-image-3.0"]):
                res2 = tool_generate_images({"plan_file": "过程资料/配图计划.json"}, cur_root)
                self.assertTrue(res2["ok"], res2)
                self.assertEqual(res2["generated"], 1)
                self.assertEqual(res2["reused"], 2)
                self.assertEqual(len(calls), 3)
                self.assertTrue(Path(cur_root, "结果展示", "cover.png").is_file())
                self.assertTrue(Path(cur_root, "结果展示", "news02.png").is_file())

    def test_sandbox_escape_rejected(self):
        with tempfile.TemporaryDirectory() as root:
            req = ar.check_tool_approval_needed(
                "generate_images",
                {"items": [{"filename": "../outside.png", "prompt": "越界测试"}]},
                root, "0001_大肥鱼", "run1", "full_in_sandbox", True,
            )
            self.assertIsNotNone(req)
            self.assertTrue(req["outsideSandbox"])

    def test_aliyun_native_image_member_mode_and_rework_reference(self):
        captured = {}

        def fake_gen(prompt, output_path, api_key, base_url="", model="", ref_images=None, **kwargs):
            captured["model"] = model
            captured["base_url"] = base_url
            captured["ref_images"] = list(ref_images or [])
            os.makedirs(os.path.dirname(output_path), exist_ok=True)
            with open(output_path, "wb") as fh:
                fh.write(FAKE_PNG)
            return {"path": output_path, "bytes": len(FAKE_PNG), "ext": ".png", "model": model, "size": "", "caption": "已绘制完成"}

        with tempfile.TemporaryDirectory() as outputs_root:
            prev_folder = "20261208_000000_封面_round1_step1"
            prev_showcase = Path(outputs_root, prev_folder, "结果展示")
            prev_showcase.mkdir(parents=True, exist_ok=True)
            (prev_showcase / "封面.png").write_bytes(FAKE_PNG)

            cur_folder = "20261208_000100_封面_round2_step1"
            cur_root = str(Path(outputs_root, cur_folder))
            with mock.patch.object(dashscope_image, "generate", fake_gen):
                result = ar.run_agent_task(
                    provider="aliyun",
                    api_key="sk-aliyun",
                    base_url="https://dashscope.aliyuncs.com/compatible-mode/v1",
                    native_base_url="https://dashscope.aliyuncs.com",
                    model="qwen-image-3.0",
                    system_instruction="",
                    user_prompt="请把背景调成深蓝色科技风",
                    sandbox_root=cur_root,
                    workspace_dir="0012_千问美工",
                    folder_name=cur_folder,
                    member={"id": "m_img", "name": "千问美工", "modelMode": "image", "isImageModel": True},
                    task={"id": "t_img", "title": "今日科技封面", "note": "请把背景调成深蓝色科技风"},
                    model_mode="image",
                    is_image_model=True,
                    member_outputs_dir=outputs_root,
                    previous_folder_name=prev_folder,
                )
            self.assertTrue(result["ok"], result)
            self.assertIsNone(result.get("errorReport"), result)
            self.assertEqual(captured["model"], "qwen-image-3.0")
            self.assertEqual(captured["base_url"], "https://dashscope.aliyuncs.com")
            self.assertEqual(len(captured["ref_images"]), 1)
            self.assertTrue(captured["ref_images"][0].startswith("data:image/png;base64,"))
            self.assertTrue(Path(cur_root, "结果展示", "今日科技封面.png").is_file())

    def test_tool_catalog_and_gemini_schema(self):
        catalog = ar.get_callable_tools_catalog()
        entry = next((item for item in catalog if item["functionName"] == "generate_images"), None)
        self.assertIsNotNone(entry)
        self.assertEqual(entry["scope"], "all")

        decls = ar.GEMINI_TOOLS[0]["functionDeclarations"]
        gen_decl = next((d for d in decls if d["name"] == "generate_images"), None)
        self.assertIsNotNone(gen_decl)
        items_schema = gen_decl["parameters"]["properties"]["items"]
        self.assertEqual(items_schema["type"], "ARRAY")
        self.assertEqual(items_schema["items"]["type"], "OBJECT")
        self.assertEqual(items_schema["items"]["properties"]["prompt"]["type"], "STRING")

    def test_partial_batch_failure_continues_and_reuses_same_filename_on_retry(self):
        calls = []
        creds = lambda engine: ("sk-test", "https://dashscope.aliyuncs.com")

        def flaky_generate(prompt, output_path, api_key, base_url="", model="", prompt_extend=True, **kwargs):
            calls.append((os.path.basename(output_path), model, prompt_extend, prompt))
            if "敏感词" in prompt:
                raise ValueError("生图接口返回 400：提示词或生成画面未通过内容安全审核，请调整画面描述后重试。")
            os.makedirs(os.path.dirname(output_path), exist_ok=True)
            with open(output_path, "wb") as fh:
                fh.write(FAKE_PNG)
            return {"path": output_path, "bytes": len(FAKE_PNG), "ext": ".png", "model": model, "size": "", "caption": ""}

        with tempfile.TemporaryDirectory() as root:
            batch = [
                {"filename": "news01.png", "prompt": "科技新闻 1"},
                {"filename": "news02.png", "prompt": "包含敏感词的画面"},
                {"filename": "news03.png", "prompt": "科技新闻 3"},
            ]
            with mock.patch.object(dashscope_image, "generate", flaky_generate), \
                    _image_tools(creds, lambda _s: None, "", ["z-image-turbo"]):
                # 1. 第 2 张审核失败，但第 1、3 张照常画完，且 z-image-turbo 默认关闭 prompt_extend
                res1 = tool_generate_images({"items": batch, "model": "z-image-turbo"}, root)
                self.assertFalse(res1["ok"])
                self.assertTrue(res1["partial"])
                self.assertEqual(res1["generated"], 2)
                self.assertEqual(res1["failedCount"], 1)
                self.assertEqual(res1["failedItems"][0]["index"], 2)
                self.assertEqual(res1["files"], ["结果展示/news01.png", "结果展示/news03.png"])
                self.assertIn("切勿重复生成", res1["error"])
                self.assertTrue(all(pe is False for _, _, pe, _ in calls))

                # 2. 相同提示词与参数重试时直接复用已落盘文件，只补画第 2 张
                batch_retry_same = [
                    {"filename": "news01.png", "prompt": "科技新闻 1"},
                    {"filename": "news02.png", "prompt": "调整后的合规画面 2"},
                    {"filename": "news03.png", "prompt": "科技新闻 3"},
                ]
                res2 = tool_generate_images({"items": batch_retry_same, "model": "z-image-turbo"}, root)
                self.assertTrue(res2["ok"], res2)
                self.assertEqual(res2["generated"], 1)
                self.assertEqual(res2["reused"], 2)
                self.assertEqual(res2["totalBilledInTask"], 3)
                self.assertEqual(len(calls), 4)

                # 3. 同模型同文件名但修改了 Prompt，不得误复用旧图，应重新生成
                res_mod = tool_generate_images(
                    {"prompt": "完全改写后的科技新闻 1", "filename": "news01.png", "model": "z-image-turbo"}, root
                )
                self.assertTrue(res_mod["ok"], res_mod)
                self.assertEqual(res_mod["generated"], 1)
                self.assertEqual(res_mod["reused"], 0)
                self.assertEqual(res_mod["totalBilledInTask"], 4)
                self.assertEqual(len(calls), 5)

                # 4. 切换模型（qwen-image-3.0）不会误复用旧模型的同名图，且默认开启 prompt_extend
                res3 = tool_generate_images({"prompt": "科技新闻 1", "filename": "news01.png", "model": "qwen-image-3.0"}, root)
                self.assertTrue(res3["ok"], res3)
                self.assertEqual(res3["generated"], 1)
                self.assertEqual(calls[-1][1], "qwen-image-3.0")
                self.assertTrue(calls[-1][2])

    def test_fatal_account_error_stops_batch_immediately(self):
        calls = []
        creds = lambda engine: ("sk-test", "https://dashscope.aliyuncs.com")

        def arrearage_generate(prompt, output_path, api_key, **kwargs):
            calls.append(prompt)
            raise ValueError('生图接口返回 400：{"code":"Arrearage","message":"Access denied"}')

        with tempfile.TemporaryDirectory() as root:
            batch = [{"filename": f"n{i}.png", "prompt": f"图 {i}"} for i in range(1, 6)]
            with mock.patch.object(dashscope_image, "generate", arrearage_generate), \
                    _image_tools(creds, lambda _s: None, "", ["z-image-turbo"]):
                res = tool_generate_images({"items": batch, "model": "z-image-turbo"}, root)
                self.assertFalse(res["ok"])
                self.assertFalse(res["partial"])
                self.assertEqual(len(calls), 1)

    def test_primary_and_secondary_model_priority_and_automatic_fallback(self):
        calls = []
        creds = lambda engine: ("sk-test", "https://dashscope.aliyuncs.com")

        def primary_fails_secondary_ok(prompt, output_path, api_key, base_url="", model="", prompt_extend=True, **kwargs):
            calls.append((model, prompt_extend))
            if model == "z-image-turbo":
                raise ValueError('生图接口返回 400：{"code":"Arrearage","message":"Access denied"}')
            os.makedirs(os.path.dirname(output_path), exist_ok=True)
            with open(output_path, "wb") as fh:
                fh.write(FAKE_PNG)
            return {"path": output_path, "bytes": len(FAKE_PNG), "ext": ".png", "model": model, "size": "", "caption": ""}

        # 优先/次优先解析：主模型被停用时自动落到次优先
        self.assertEqual(
            ar.resolve_image_model_chain("", ["qwen-image-3.0", "z-image-turbo"],
                                         {"primaryModel": "z-image-turbo", "secondaryModel": "qwen-image-3.0"}),
            ("z-image-turbo", "qwen-image-3.0"),
        )
        self.assertEqual(
            ar.resolve_image_model_chain("", ["qwen-image-3.0"],
                                         {"primaryModel": "z-image-turbo", "secondaryModel": "qwen-image-3.0"}),
            ("qwen-image-3.0", ""),
        )

        # 优先模型失败时自动改用次优先模型兜底，并按次优先模型的 prompt_extend 默认值执行
        with tempfile.TemporaryDirectory() as root:
            settings = {"primaryModel": "z-image-turbo", "secondaryModel": "qwen-image-3.0"}
            with mock.patch.object(dashscope_image, "generate", primary_fails_secondary_ok), \
                    _image_tools(creds, lambda _s: None, "", ["qwen-image-3.0", "z-image-turbo"], settings):
                res = tool_generate_images({"prompt": "科技新闻配图", "filename": "news01.png"}, root)
                self.assertTrue(res["ok"], res)
                self.assertEqual(res["model"], "z-image-turbo")
                self.assertEqual(res["fallbackModel"], "qwen-image-3.0")
                self.assertEqual(res["fallbackCount"], 1)
                self.assertEqual(res["items"][0]["model"], "qwen-image-3.0")
                self.assertEqual(res["items"][0]["fallbackFrom"], "z-image-turbo")
                self.assertEqual(calls, [("z-image-turbo", False), ("qwen-image-3.0", True)])

                # 再次请求相同提示词与参数直接复用已兜底落盘的成图，不再调用接口
                res2 = tool_generate_images({"prompt": "科技新闻配图", "filename": "news01.png"}, root)
                self.assertTrue(res2["ok"], res2)
                self.assertEqual(res2["generated"], 0)
                self.assertEqual(res2["reused"], 1)
                self.assertEqual(len(calls), 2)

                # 修改提示词后即使同模型同文件名也不会误复用旧图
                res3 = tool_generate_images({"prompt": "改写后的科技新闻配图", "filename": "news01.png"}, root)
                self.assertTrue(res3["ok"], res3)
                self.assertEqual(res3["generated"], 1)
                self.assertEqual(res3["reused"], 0)
                self.assertEqual(len(calls), 4)

    def test_billed_download_failure_recorded_in_ledger_without_double_fallback(self):
        post_calls = []
        creds = lambda engine: ("sk-test", "https://dashscope.aliyuncs.com")

        def fake_post(endpoint, api_key, payload, timeout):
            post_calls.append(payload["model"])
            return {
                "request_id": f"req-{len(post_calls)}",
                "output": {
                    "choices": [{
                        "message": {
                            "content": [{"image": "https://img.example.invalid/billed.png"}]
                        }
                    }]
                },
            }

        def fail_download(url, timeout):
            raise ValueError("下载生成图片失败（HTTP 502）。")

        with tempfile.TemporaryDirectory() as root:
            # 1. dashscope_image.generate 抛出带 billed=True 的 ImageDownloadError
            with mock.patch.object(dashscope_image, "_post", fake_post), \
                    mock.patch.object(dashscope_image, "_download_bytes", fail_download):
                with self.assertRaises(dashscope_image.ImageDownloadError) as ctx:
                    dashscope_image.generate(
                        prompt="测试下载失败",
                        output_path=os.path.join(root, "x.png"),
                        api_key="sk-test",
                        model="z-image-turbo",
                    )
                self.assertTrue(ctx.exception.billed)
                self.assertEqual(ctx.exception.request_id, "req-1")

                # 2. tool_generate_images 配置了次优先兜底模型：主模型已扣费但下载失败时，
                #    必须将支出写入本地账本，且不再自动调用次优先模型二次扣费
                settings = {"primaryModel": "z-image-turbo", "secondaryModel": "qwen-image-3.0"}
                with _image_tools(creds, lambda _s: None, "", ["qwen-image-3.0", "z-image-turbo"], settings):
                    res = tool_generate_images({"prompt": "科技封面", "filename": "cover.png"}, root)
                self.assertFalse(res["ok"])
                self.assertEqual(res["generated"], 0)
                self.assertEqual(res["billedFailedCount"], 1)
                self.assertEqual(res["totalBilledInTask"], 1)
                self.assertEqual(res["totalBilledFailedInTask"], 1)
                self.assertTrue(res["failedItems"][0].get("billed"))
                # 只多了 1 次 _post（没有误切到 qwen-image-3.0 再扣一次费）
                self.assertEqual(post_calls, ["z-image-turbo", "z-image-turbo"])

                ledger_path = Path(root, "过程资料", "image_gen_ledger.json")
                self.assertTrue(ledger_path.is_file())
                ledger = json.loads(ledger_path.read_text(encoding="utf-8"))
                self.assertEqual(ledger["billedCount"], 1)
                self.assertEqual(ledger["billedFailedCount"], 1)
                self.assertEqual(ledger["entries"][0]["status"], "download_failed")
                self.assertFalse(ledger["entries"][0]["saved"])

                # 3. 计费失败记录同样计入单任务 15 张配额上限（已扣费 1 + 新需 15 = 16 -> 触发审批）
                items_15 = [{"filename": f"extra_{i:02d}.png", "prompt": f"新图 {i}"} for i in range(1, 16)]
                req = ar.check_tool_approval_needed(
                    "generate_images", {"items": items_15}, root, "0001_大肥鱼", "run1", "full_in_sandbox", False
                )
                self.assertIsNotNone(req)
                self.assertIn("16", req["title"])

        # 4. 原生生图渠道遇到已扣费但下载失败时同样记账
        with tempfile.TemporaryDirectory() as root:
            with mock.patch.object(dashscope_image, "_post", fake_post), \
                    mock.patch.object(dashscope_image, "_download_bytes", fail_download):
                res_native = ar.run_agent_task(
                    provider="aliyun",
                    api_key="sk-aliyun",
                    base_url="https://dashscope.aliyuncs.com/compatible-mode/v1",
                    native_base_url="https://dashscope.aliyuncs.com",
                    model="qwen-image-3.0",
                    system_instruction="",
                    user_prompt="画一张海报",
                    sandbox_root=root,
                    workspace_dir="0012_千问美工",
                    folder_name="20261209_000100_海报_round1_step1",
                    member={"id": "m_img", "name": "千问美工", "modelMode": "image", "isImageModel": True},
                    task={"id": "t_img", "title": "海报", "note": "画一张海报"},
                    model_mode="image",
                    is_image_model=True,
                )
                self.assertIsNotNone(res_native.get("errorReport"))
                native_ledger = json.loads(Path(root, "过程资料", "image_gen_ledger.json").read_text(encoding="utf-8"))
                self.assertEqual(native_ledger["billedCount"], 1)
                self.assertEqual(native_ledger["billedFailedCount"], 1)
                self.assertEqual(native_ledger["entries"][0]["status"], "download_failed")


class FalImageChannelTests(unittest.TestCase):
    def test_fal_helpers_and_generate(self):
        self.assertTrue(fal_image.is_fal_model("fal/z-image-turbo"))
        self.assertTrue(fal_image.is_fal_model("fal-ai/z-image/turbo"))
        self.assertTrue(fal_image.is_fal_model("fal-ai/flux/schnell"))
        self.assertFalse(fal_image.is_fal_model("z-image-turbo"))
        self.assertEqual(fal_image.resolve_model_path("fal/z-image-turbo"), "fal-ai/z-image/turbo")
        self.assertEqual(fal_image.resolve_model_path("fal-ai/flux/schnell"), "fal-ai/flux/schnell")
        self.assertEqual(fal_image.clean_api_key("Key fal-secret-123 "), "fal-secret-123")
        self.assertEqual(fal_image.normalize_origin("https://fal.run/fal-ai/z-image/turbo"), "https://fal.run")

        captured = {}

        def fake_post(endpoint, api_key, payload, timeout):
            captured["endpoint"] = endpoint
            captured["api_key"] = api_key
            captured["payload"] = payload
            return {
                "images": [{"url": "https://v3b.fal.media/files/test/out.png", "width": 1280, "height": 720}],
                "request_id": "fal-req-001",
            }

        with tempfile.TemporaryDirectory() as root:
            target = os.path.join(root, "news01.png")
            with mock.patch.object(fal_image, "_post", fake_post), \
                    mock.patch.object(dashscope_image, "_download_bytes", lambda url, timeout: (FAKE_PNG, "image/png")):
                info = fal_image.generate(
                    prompt="A cinematic tech news banner",
                    output_path=target,
                    api_key="Key fal-key-xyz",
                    base_url="https://fal.run/",
                    model="fal-ai/z-image/turbo",
                    size="1280*720",
                    seed=42,
                )
            self.assertEqual(captured["endpoint"], "https://fal.run/fal-ai/z-image/turbo")
            self.assertEqual(captured["api_key"], "fal-key-xyz")
            self.assertEqual(captured["payload"]["image_size"], {"width": 1280, "height": 720})
            self.assertEqual(captured["payload"]["seed"], 42)
            self.assertEqual(captured["payload"]["output_format"], "png")
            self.assertEqual(info["request_id"], "fal-req-001")
            self.assertEqual(info["bytes"], len(FAKE_PNG))
            self.assertTrue(os.path.isfile(target))

    def test_fal_primary_with_aliyun_fallback_and_cache(self):
        cfg = clean_image_gen_settings({
            "primaryModel": "fal-ai/z-image/turbo",
            "secondaryModel": "qwen-image-3.0",
        })
        self.assertEqual(cfg, {"primaryModel": "fal-ai/z-image/turbo", "secondaryModel": "qwen-image-3.0"})

        fal_calls = []
        aliyun_calls = []

        def fake_fal_gen(prompt, output_path, api_key, base_url="", model="", size="", **kwargs):
            fal_calls.append({"model": model, "api_key": api_key, "prompt": prompt})
            os.makedirs(os.path.dirname(output_path), exist_ok=True)
            with open(output_path, "wb") as fh:
                fh.write(FAKE_PNG)
            return {"path": output_path, "bytes": len(FAKE_PNG), "ext": ".png", "model": model, "size": size, "caption": "", "request_id": "fal-1"}

        def fake_aliyun_gen(prompt, output_path, api_key, base_url="", model="", size="", **kwargs):
            aliyun_calls.append({"model": model, "api_key": api_key, "prompt": prompt})
            os.makedirs(os.path.dirname(output_path), exist_ok=True)
            with open(output_path, "wb") as fh:
                fh.write(FAKE_PNG)
            return {"path": output_path, "bytes": len(FAKE_PNG), "ext": ".png", "model": model, "size": size, "caption": "", "request_id": "ali-1"}

        def fake_creds(provider):
            if provider == "fal":
                return ("fal-demo-key", "https://fal.run")
            if provider == "aliyun":
                return ("ali-demo-key", "https://dashscope.aliyuncs.com")
            raise AssertionError(f"unexpected provider {provider}")

        # 1. 正常主走 fal.ai，二次调用命中缓存
        with tempfile.TemporaryDirectory() as root:
            with mock.patch.object(fal_image, "generate", fake_fal_gen), \
                    mock.patch.object(dashscope_image, "generate", fake_aliyun_gen):
                with _image_tools(
                    fake_creds,
                    None,
                    enabled_models=["fal-ai/z-image/turbo", "qwen-image-3.0"],
                    image_settings=cfg,
                ):
                    res1 = tool_generate_images({"prompt": "科技芯片特写", "filename": "chip.png", "size": "1280*720"}, root)
                    self.assertTrue(res1["ok"])
                    self.assertEqual(res1["model"], "fal-ai/z-image/turbo")
                    self.assertEqual(res1["generated"], 1)
                    self.assertEqual(len(fal_calls), 1)
                    self.assertEqual(len(aliyun_calls), 0)

                    res2 = tool_generate_images({"prompt": "科技芯片特写", "filename": "chip.png", "size": "1280*720"}, root)
                    self.assertTrue(res2["ok"])
                    self.assertEqual(res2["reused"], 1)
                    self.assertEqual(len(fal_calls), 1)

        # 2. fal.ai 遇到 402/网络失败时，跨渠道自动切回阿里云百炼兜底
        def fail_fal(*args, **kwargs):
            raise ValueError("fal.ai 生图接口返回 402：fal.ai 账户余额不足")

        with tempfile.TemporaryDirectory() as root:
            with mock.patch.object(fal_image, "generate", fail_fal), \
                    mock.patch.object(dashscope_image, "generate", fake_aliyun_gen):
                with _image_tools(
                    fake_creds,
                    None,
                    enabled_models=["fal-ai/z-image/turbo", "qwen-image-3.0"],
                    image_settings=cfg,
                ):
                    res_fb = tool_generate_images({"prompt": "数据中心全景", "filename": "dc.png", "size": "1280*720"}, root)
                    self.assertTrue(res_fb["ok"])
                    self.assertEqual(res_fb["fallbackCount"], 1)
                    self.assertEqual(res_fb["items"][0]["model"], "qwen-image-3.0")
                    self.assertEqual(res_fb["items"][0]["fallbackFrom"], "fal-ai/z-image/turbo")
                    self.assertEqual(len(aliyun_calls), 1)


if __name__ == "__main__":
    unittest.main()
