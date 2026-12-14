"""运行环境设置：数据放哪、默认账号叫什么、缺组件能不能启动等，只在这里读环境变量。

直接用 start.bat 启动时什么都不用设，数据和以前一样放在项目文件夹里。
软件版（Electron）启动本地服务时传入下面这些变量，源码不用另外改。
"""

import os
from pathlib import Path

APP_DIR = os.path.dirname(os.path.abspath(__file__))


def _path(name, default):
    return os.path.abspath(os.environ.get(name) or default)


def _flag(name):
    return os.environ.get(name) == "1"


# 用户数据的根目录：workspaces/、accounts/、fonts/ 和 .env 都在这里
DATA_DIR = _path("WORKBENCH_DATA_DIR", APP_DIR)
FONTS_DIR = os.path.join(DATA_DIR, "fonts")
ENV_FILE = os.path.join(DATA_DIR, ".env")
# 管理员账号名。已有数据后不要再改：原有数据归这个账号
ADMIN_NAME = os.environ.get("WORKBENCH_ADMIN_NAME") or "izumi"
# 全新账号的初始内容（templates.json 和 提示词库/）；不设就是空白账号
SEED_DIR = os.environ.get("WORKBENCH_SEED_DIR") or ""
# 缺任何一个内置组件都不启动，而不是只提示功能受限
REQUIRE_ALL_COMPONENTS = _flag("WORKBENCH_REQUIRE_ALL_COMPONENTS")
# 启动检查没通过时，把缺少的组件写到这个 JSON 文件，由启动程序显示
STARTUP_REPORT = os.environ.get("WORKBENCH_STARTUP_REPORT") or ""
# 由桌面软件启动：提示语说「重新打开工作台」，不提 start.bat
DESKTOP = _flag("WORKBENCH_DESKTOP")
# 启动程序关掉标准输入（包括它自己意外退出）时，本地服务跟着停
STOP_WITH_PARENT = _flag("WORKBENCH_STOP_WITH_PARENT")


def data_path_for_url(path):
    """网页地址里的 /workspaces、/accounts 对应数据目录；不是这两类时返回 None。"""
    if not os.path.normcase(path).startswith(os.path.normcase(APP_DIR) + os.sep):
        return None
    relative = os.path.relpath(path, APP_DIR)
    first, _, rest = relative.partition(os.sep)
    if first.casefold() not in ("workspaces", "accounts"):
        return None
    return os.path.join(DATA_DIR, first.casefold(), rest) if rest else os.path.join(DATA_DIR, first.casefold())


def protected_dirs():
    """用户不能把这些位置登记成自己的项目。"""
    return [Path(APP_DIR).resolve(), Path(DATA_DIR).resolve()]
