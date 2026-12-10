import unittest

from agent.sandbox import scan_python_code_safety
from agent.tool_registry import TOOL_SPECS


class SandboxSafetyTests(unittest.TestCase):
    def test_allows_file_anchored_in_sandbox_path_from_code_dir(self):
        code = 'import os\np = os.path.join(os.path.dirname(__file__), "../../结果展示/news.md")\n'
        ok, reason = scan_python_code_safety(code, script_rel="过程资料/code/fetch_sina.py")
        self.assertTrue(ok, reason)

        code_root = 'import os\nroot = os.path.normpath(os.path.join(os.path.dirname(__file__), "../.."))\n'
        ok2, reason2 = scan_python_code_safety(code_root, script_rel="过程资料/code/fetch_sina.py")
        self.assertTrue(ok2, reason2)

    def test_still_blocks_real_sandbox_escapes(self):
        # 1. 不以 __file__ 为锚点的裸 ../../ 会从 cwd(=沙盒根) 越出沙盒，必须拦截
        ok1, _ = scan_python_code_safety('open("../../escape.txt", "w")', script_rel="过程资料/code/a.py")
        self.assertFalse(ok1)

        # 2. 即使带 __file__，跳 3 级也会越出 过程资料/code/，必须拦截
        ok2, _ = scan_python_code_safety(
            'os.path.join(os.path.dirname(__file__), "../../../escape.txt")',
            script_rel="过程资料/code/a.py",
        )
        self.assertFalse(ok2)

        # 3. 脚本深度不足 2 层（如 过程资料/a.py），../../ 会越出沙盒，必须拦截
        ok3, _ = scan_python_code_safety(
            'os.path.join(os.path.dirname(__file__), "../../结果展示/x.md")',
            script_rel="过程资料/a.py",
        )
        self.assertFalse(ok3)

        # 4. 系统敏感目录红线仍拦截
        ok4, _ = scan_python_code_safety('open("C:/Windows/win.ini")', script_rel="过程资料/code/a.py")
        self.assertFalse(ok4)

    def test_run_python_tool_spec_mentions_cwd_is_sandbox_root(self):
        spec = next(s for s in TOOL_SPECS if s["name"] == "run_python")
        self.assertIn("cwd", spec["description"])
        self.assertIn("不要使用 ../", spec["description"])


if __name__ == "__main__":
    unittest.main()
