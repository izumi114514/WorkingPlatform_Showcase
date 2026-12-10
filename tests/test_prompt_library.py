import tempfile
import unittest
from pathlib import Path

import prompt_library as pl


class PromptLibraryTests(unittest.TestCase):
    def test_save_list_rename_and_delete_txt_prompts(self):
        with tempfile.TemporaryDirectory() as root:
            # 1. 自动补 .txt 并落盘 UTF-8
            created = pl.save_prompt(root, "新闻简讯2.0提示词", "请使用 NewsBriefing2 模板出片。")
            self.assertEqual(created["name"], "新闻简讯2.0提示词.txt")
            self.assertEqual(created["title"], "新闻简讯2.0提示词")
            self.assertIn("NewsBriefing2", created["content"])
            self.assertTrue((Path(root) / pl.PROMPT_DIR_NAME / "新闻简讯2.0提示词.txt").is_file())

            # 2. 新建同名文件被拒绝
            with self.assertRaises(pl.PromptLibraryError):
                pl.save_prompt(root, "新闻简讯2.0提示词.txt", "重复内容")

            # 3. 编辑并重命名
            renamed = pl.save_prompt(
                root,
                "速览泉球出片模板",
                "新版固定提示词正文",
                original_name="新闻简讯2.0提示词.txt",
            )
            self.assertEqual(renamed["name"], "速览泉球出片模板.txt")
            self.assertFalse((Path(root) / pl.PROMPT_DIR_NAME / "新闻简讯2.0提示词.txt").exists())

            listed = pl.list_prompts(root)
            self.assertEqual([item["name"] for item in listed["items"]], ["速览泉球出片模板.txt"])

            # 4. 删除
            pl.delete_prompt(root, "速览泉球出片模板.txt")
            self.assertEqual(pl.list_prompts(root)["items"], [])

    def test_rejects_invalid_and_traversal_filenames(self):
        with tempfile.TemporaryDirectory() as root:
            for bad in ("", "   ", "../evil.txt", "a/b.txt", r"a\b.txt", "CON", "aux.txt", "bad:name"):
                with self.subTest(bad=bad):
                    with self.assertRaises(pl.PromptLibraryError):
                        pl.save_prompt(root, bad, "x")

    def test_live_bound_prompt_resolution_and_missing_fallback(self):
        with tempfile.TemporaryDirectory() as root:
            pl.save_prompt(root, "口播稿固定模板.txt", "第一版提示词")
            task = {
                "id": "t1",
                "title": "写口播稿",
                "note": "第一版提示词",
                "noteMode": "template",
                "promptTemplateFile": "口播稿固定模板.txt",
            }
            user_prompt = "【指派任务】\n标题：写口播稿\n正文说明：第一版提示词\n交付要求：md"

            # 修改提示词库源文件后，执行期自动读取最新版本并替换正文说明
            pl.save_prompt(root, "口播稿固定模板.txt", "第二版更新后的提示词", original_name="口播稿固定模板.txt")
            new_task, new_prompt, new_tts, new_video = pl.apply_bound_prompt_to_request(
                root, task, user_prompt, tts_script="第一版提示词", video_prompt="第一版提示词",
            )
            self.assertEqual(new_task["note"], "第二版更新后的提示词")
            self.assertIn("正文说明：第二版更新后的提示词", new_prompt)
            self.assertNotIn("第一版提示词", new_prompt)
            self.assertEqual(new_tts, "第二版更新后的提示词")
            self.assertEqual(new_video, "第二版更新后的提示词")

            # 手动输入模式不受影响
            manual_task = dict(task, noteMode="manual")
            m_task, m_prompt, _, _ = pl.apply_bound_prompt_to_request(root, manual_task, user_prompt)
            self.assertEqual(m_task["note"], "第一版提示词")
            self.assertEqual(m_prompt, user_prompt)

            # 源文件被删除时优雅回退到任务缓存正文，不抛异常
            pl.delete_prompt(root, "口播稿固定模板.txt")
            fb_task, fb_prompt, _, _ = pl.apply_bound_prompt_to_request(root, task, user_prompt)
            self.assertEqual(fb_task["note"], "第一版提示词")
            self.assertEqual(fb_prompt, user_prompt)

    def test_folders_create_move_rebind_and_delete(self):
        with tempfile.TemporaryDirectory() as root:
            # 1. 新建真实子文件夹与二级文件夹
            f1 = pl.create_folder(root, "新闻简讯")
            self.assertEqual(f1["folder"]["path"], "新闻简讯")
            self.assertTrue((Path(root) / pl.PROMPT_DIR_NAME / "新闻简讯").is_dir())

            f2 = pl.create_folder(root, "竖屏版", parent="新闻简讯")
            self.assertEqual(f2["folder"]["path"], "新闻简讯/竖屏版")
            self.assertTrue((Path(root) / pl.PROMPT_DIR_NAME / "新闻简讯" / "竖屏版").is_dir())

            # 2. 根目录新建提示词并拖拽移入文件夹，检查磁盘真实移动
            pl.save_prompt(root, "出片模板", "最新内容V1")
            moved = pl.move_prompt(root, "出片模板.txt", "新闻简讯/竖屏版")
            self.assertTrue(moved["moved"])
            self.assertEqual(moved["item"]["name"], "新闻简讯/竖屏版/出片模板.txt")
            self.assertEqual(moved["item"]["folder"], "新闻简讯/竖屏版")
            self.assertFalse((Path(root) / pl.PROMPT_DIR_NAME / "出片模板.txt").exists())
            self.assertTrue((Path(root) / pl.PROMPT_DIR_NAME / "新闻简讯" / "竖屏版" / "出片模板.txt").is_file())

            # 3. 列表返回正确文件夹计数（祖先目录汇总计数）
            listing = pl.list_prompts(root)
            counts = {f["path"]: f["count"] for f in listing["folders"]}
            self.assertEqual(counts["新闻简讯"], 1)
            self.assertEqual(counts["新闻简讯/竖屏版"], 1)

            # 4. 旧任务仍绑定根目录旧名时，也能唯一兜底找到移动后的文件
            old_task = {"noteMode": "template", "promptTemplateFile": "出片模板.txt", "note": "旧"}
            latest, found = pl.resolve_bound_prompt_text(root, old_task)
            self.assertTrue(found)
            self.assertEqual(latest, "最新内容V1")

            # 5. 非空文件夹禁止删除；移回根目录后可安全删除空文件夹
            with self.assertRaises(pl.PromptLibraryError):
                pl.delete_folder(root, "新闻简讯/竖屏版")
            back = pl.move_prompt(root, "新闻简讯/竖屏版/出片模板.txt", "")
            self.assertEqual(back["item"]["name"], "出片模板.txt")
            pl.delete_folder(root, "新闻简讯/竖屏版")
            pl.delete_folder(root, "新闻简讯")
            self.assertEqual(pl.list_prompts(root)["folders"], [])


if __name__ == "__main__":
    unittest.main()
