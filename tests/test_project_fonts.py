"""项目内置字体库工具测试：扫描、别名匹配、复制到沙盒与防越界。"""

from unittest.mock import patch
import tempfile
import unittest
from pathlib import Path

import agent_runtime
from agent import tool_registry, tools_fonts


class ProjectFontsTests(unittest.TestCase):
    def setUp(self):
        self.temp = self.enterContext(tempfile.TemporaryDirectory())
        self.root = Path(self.temp)
        self.fonts_dir = self.root / "fonts"
        self.sandbox = self.root / "sandbox"
        self.fonts_dir.mkdir()
        self.sandbox.mkdir()

        (self.fonts_dir / "simhei.ttf").write_bytes(b"SIMHEI-DATA")
        (self.fonts_dir / "msyhbd.ttc").write_bytes(b"MSYHBD-DATA-1234")
        (self.fonts_dir / "MyPosterFont.otf").write_bytes(b"CUSTOM-OTF")
        (self.fonts_dir / "README.md").write_text("ignored", encoding="utf-8")

    def test_list_project_fonts_includes_builtin_and_custom(self):
        items = tools_fonts.list_project_fonts(str(self.fonts_dir))
        names = [item["fileName"] for item in items]
        self.assertEqual(names, ["msyhbd.ttc", "simhei.ttf", "MyPosterFont.otf"])
        self.assertFalse(items[0]["isCustom"])
        self.assertEqual(items[0]["displayName"], "微软雅黑（粗体）")
        self.assertTrue(items[2]["isCustom"])
        self.assertEqual(items[2]["displayName"], "MyPosterFont")

    def test_tool_list_mode_and_copy_by_alias_and_reuse(self):
        listed = tools_fonts.tool_get_project_fonts({}, str(self.sandbox), fonts_dir=str(self.fonts_dir))
        self.assertTrue(listed["ok"])
        self.assertEqual(listed["mode"], "list")
        self.assertEqual(listed["count"], 3)

        copied = tools_fonts.tool_get_project_fonts(
            {"fonts": ["黑体", "msyhbd.ttc", "MyPosterFont"]},
            str(self.sandbox),
            fonts_dir=str(self.fonts_dir),
        )
        self.assertTrue(copied["ok"])
        self.assertEqual(copied["mode"], "copy")
        self.assertEqual(copied["count"], 3)
        paths = [f["sandboxPath"] for f in copied["fonts"]]
        self.assertEqual(paths, [
            "过程资料/fonts/simhei.ttf",
            "过程资料/fonts/msyhbd.ttc",
            "过程资料/fonts/MyPosterFont.otf",
        ])
        self.assertEqual((self.sandbox / "过程资料/fonts/simhei.ttf").read_bytes(), b"SIMHEI-DATA")
        self.assertFalse(copied["fonts"][0]["reused"])

        # 第二次复制同一字体自动复用，不重复写盘
        copied2 = tools_fonts.tool_get_project_fonts(
            {"fonts": ["黑体"]},
            str(self.sandbox),
            fonts_dir=str(self.fonts_dir),
        )
        self.assertTrue(copied2["ok"])
        self.assertTrue(copied2["fonts"][0]["reused"])

    def test_copy_all_and_reject_traversal(self):
        bad = tools_fonts.tool_get_project_fonts(
            {"fonts": ["../Windows/Fonts/simhei.ttf"]},
            str(self.sandbox),
            fonts_dir=str(self.fonts_dir),
        )
        self.assertFalse(bad["ok"])
        self.assertIn("../Windows/Fonts/simhei.ttf", bad["notFound"])

        all_res = tools_fonts.tool_get_project_fonts(
            {"fonts": ["all"]},
            str(self.sandbox),
            fonts_dir=str(self.fonts_dir),
        )
        self.assertTrue(all_res["ok"])
        self.assertEqual(all_res["count"], 3)

    def test_registry_and_project_fonts_dir(self):
        # 展示仓库不分发字体。通过真实工具注册表测试临时目录中的字体及复制内容。
        self.enterContext(patch.object(tools_fonts, "FONTS_DIR", str(self.fonts_dir)))
        catalog = agent_runtime.get_callable_tools_catalog()
        font_entry = next((item for item in catalog if item["functionName"] == "get_project_fonts"), None)
        self.assertIsNotNone(font_entry)
        self.assertEqual(font_entry["name"], "项目内置字体库")
        self.assertEqual(font_entry["scope"], "all")

        res = tool_registry.execute_tool("get_project_fonts", {}, str(self.sandbox))
        self.assertTrue(res["ok"])
        self.assertEqual(res["count"], 3)
        self.assertEqual(tool_registry.summarize_tool_args("get_project_fonts", {}), "查看可用字体列表")
        self.assertIn("可用字体", tool_registry.summarize_tool_result("get_project_fonts", res))

        # 验证从测试字体目录复制黑体到临时沙盒
        copy_res = tool_registry.execute_tool("get_project_fonts", {"fonts": ["黑体"]}, str(self.sandbox))
        self.assertTrue(copy_res["ok"])
        target = self.sandbox / copy_res["fonts"][0]["sandboxPath"]
        self.assertTrue(target.is_file())
        self.assertEqual(target.read_bytes(), (self.fonts_dir / "simhei.ttf").read_bytes())


if __name__ == "__main__":
    unittest.main()
