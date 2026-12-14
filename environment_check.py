"""Read-only environment probes shared by startup and the tools settings page."""

import importlib.metadata
import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

import agent_runtime
import app_config
import whisper_runtime

PYTHON_MIN = (3, 11)
# 外部程序，要用户自己安装并登录，任何时候都不算必须
EXTERNAL = {"Antigravity CLI"}


def _probe(executable, *args):
    if not executable:
        return ""
    try:
        result = subprocess.run(
            [executable, *args], capture_output=True, encoding="utf-8", errors="replace",
            timeout=6, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    except (OSError, subprocess.SubprocessError):
        return ""
    return result.stdout if result.returncode == 0 else ""


def _item(name, status, detail, hint):
    return {"name": name, "status": status, "detail": detail, "hint": hint}


def _python():
    version = ".".join(str(part) for part in sys.version_info[:3])
    return _item(
        "Python", "ready" if sys.version_info >= PYTHON_MIN else "unavailable", version,
        "从 python.org 安装 Python 3.11 或更新版本，然后重新启动工作台。",
    )


def _node():
    node, _ = agent_runtime._resolve_node_executable()
    version = _probe(node, "--version").strip()
    match = re.fullmatch(r"v(\d+)\.(\d+)\.(\d+)", version)
    number = tuple(map(int, match.groups())) if match else (0, 0, 0)
    # Showcase 版：工作台核心业务规则在 Node.js 18+ 即可运行；如需 Remotion 视频渲染推荐 20.19+ / 22.12+。
    supported = number >= (18, 0, 0)
    bundled = bool(node) and Path(node).parent == Path(agent_runtime.PORTABLE_NODE_DIR)
    state = "ready" if supported else ("unavailable" if node else "missing")
    detail = (version + ("（项目内置）" if bundled else "（系统 PATH）")) if version else "无法执行 Node.js" if node else ""
    hint = ("将 runtime/node 中的 Node.js 替换为 18 或更新版本（如需 Remotion 推荐 22.12+）。" if bundled else
            "安装 Node.js 18 及以上版本并加入 PATH（如需启用 Remotion 动效视频推荐 22.12+）。")
    return _item("Node.js", state, detail, hint)


def remotion_missing_message(studio=None):
    """返回缺失 Remotion 依赖时的统一中文提示；就绪时返回空字符串。"""
    target = Path(studio) if studio is not None else Path(agent_runtime.REMOTION_STUDIO_DIR)
    check = _remotion(target)
    if check["status"] == "ready":
        return ""
    return (
        "当前任务需要 Remotion 动效视频环境，但尚未安装（缺少 remotion_studio/node_modules）。"
        "请先确保 Node.js ≥ 20.19（推荐 22.12+），在项目 remotion_studio 目录执行 npm ci，"
        "并在「设置管理 → 工具设置 → 环境检测」确认就绪后再重新执行。"
    )


def _remotion(studio):
    modules = studio / "node_modules"
    cli = modules / "@remotion" / "cli"
    entry = cli / "remotion-cli.js"
    manifests = [modules / package / "package.json"
                 for package in ("remotion", "@remotion/renderer", "react", "react-dom")]
    hint = "在 remotion_studio 目录用系统 Node.js 自带的 npm 运行 npm ci。"
    if not entry.is_file() or not all(path.is_file() for path in manifests):
        return _item("Remotion", "missing", "项目依赖不完整", hint)
    try:
        version = json.loads((cli / "package.json").read_text(encoding="utf-8"))["version"]
    except (OSError, ValueError, TypeError, KeyError):
        return _item("Remotion", "unavailable", "无法读取项目内的 CLI 版本", hint)
    return _item("Remotion", "ready", "v" + str(version) + "（项目内置）", hint)


def _ffmpeg():
    ffmpeg, ffprobe = agent_runtime._resolve_ffmpeg_executables()
    tools = [("FFmpeg", ffmpeg), ("FFprobe", ffprobe)]
    available = [name for name, path in tools if _probe(path, "-version")]
    status = "ready" if len(available) == len(tools) else (
        "missing" if any(not path for _, path in tools) else "unavailable"
    )
    detail = "、".join(available) + " 可用" if available else ""
    return _item("FFmpeg / FFprobe", status, detail,
                 "安装 FFmpeg 并把 bin 目录加入 PATH，以启用视频倍速和音视频时长检查。")


def _whisper():
    model = whisper_runtime.MODEL_DIR / whisper_runtime.MODEL_NAME
    ffmpeg, ffprobe = shutil.which("ffmpeg"), shutil.which("ffprobe")
    if not model.is_file():
        return _item("本地 Whisper", "missing", "缺少语音识别模型",
                     f"将 {whisper_runtime.MODEL_NAME} 放入 runtime/whisper，以启用本地字幕识别。")
    if not ffmpeg or not ffprobe:
        return _item("本地 Whisper", "unavailable", "模型已存在，PATH 中找不到 FFmpeg 或 FFprobe",
                     "安装带 Whisper 滤镜的 FFmpeg，并把 ffmpeg 和 ffprobe 加入 PATH，以启用本地字幕识别。")
    if not re.search(r"^\s*\S+\s+whisper\s", _probe(ffmpeg, "-hide_banner", "-filters"), re.M):
        return _item("本地 Whisper", "unavailable", "模型已存在，FFmpeg 不带 Whisper 滤镜",
                     "安装带 Whisper 滤镜的 FFmpeg，并把 ffmpeg 和 ffprobe 加入 PATH，以启用本地字幕识别。")
    return _item("本地 Whisper", "ready", "模型和 Whisper 滤镜可用", "")


def _piper():
    voices = agent_runtime.piper_tts.available_voices()
    binary = Path(agent_runtime.piper_tts.PIPER_DIR) / "piper.exe"
    ready = binary.is_file() and agent_runtime.piper_tts.DEFAULT_VOICE in voices
    return _item("Piper", "ready" if ready else "missing",
                 f"本地可用音色 {len(voices)} 个" if ready else "缺少可执行文件或默认音色",
                 "恢复项目 piper 文件夹及默认音色模型，以启用离线配音。")


def _render_browser(studio):
    directory = studio / "node_modules" / ".remotion" / "chrome-headless-shell"
    binary = "chrome-headless-shell.exe" if os.name == "nt" else "chrome-headless-shell"
    ready = next(directory.rglob(binary), None) is not None
    return _item("Remotion 渲染浏览器", "ready" if ready else "missing",
                 "已缓存 Chrome Headless Shell" if ready else "",
                 "在 remotion_studio 目录执行 npm run ensure-browser，提前准备视频渲染浏览器。")


def _agy(cli_path):
    try:
        agent_runtime.resolve_agy_cli_binary(cli_path)
    except RuntimeError:
        return _item("Antigravity CLI", "missing", "",
                     "安装 Antigravity CLI 后在「配置模型」中填写 agy.exe 路径，以使用该执行渠道。")
    return _item("Antigravity CLI", "ready", "已找到 agy 可执行文件", "")


def _python_package(name, module, hint):
    if importlib.util.find_spec(module) is None:
        return _item(name, "missing", "", hint)
    try:
        version = importlib.metadata.version(name)
    except importlib.metadata.PackageNotFoundError:
        version = ""
    return _item(name, "ready", version, hint)


def inspect_environment(agy_path=""):
    studio = Path(agent_runtime.REMOTION_STUDIO_DIR)
    # Showcase 版：仅 Python 与 Node.js 为启动必须项；Remotion 降级为推荐项，仅在启动动效视频任务时校验提示。
    required = [_python(), _node()]
    optional_probes = (
        ("Remotion", lambda: _remotion(studio)),
        ("FFmpeg / FFprobe", _ffmpeg),
        ("Remotion 渲染浏览器", lambda: _render_browser(studio)),
        ("本地 Whisper", _whisper), ("Piper", _piper), ("Antigravity CLI", lambda: _agy(agy_path)),
        ("Pillow", lambda: _python_package("Pillow", "PIL", "执行 python -m pip install Pillow，以启用更完整的图片解码校验。")),
        ("pypdf", lambda: _python_package("pypdf", "pypdf", "执行 python -m pip install pypdf，以启用 PDF 页数与打开检查。")),
    )
    recommended = []
    for name, probe in optional_probes:
        try:
            recommended.append(probe())
        except (OSError, ImportError):
            recommended.append(_item(name, "unavailable", "无法读取组件", "检查该组件的安装目录和访问权限，然后重新检测。"))
    if app_config.REQUIRE_ALL_COMPONENTS:
        required += [item for item in recommended if item["name"] not in EXTERNAL]
        recommended = [item for item in recommended if item["name"] in EXTERNAL]
    return {"ready": all(item["status"] == "ready" for item in required),
            "required": required, "recommended": recommended}


def print_environment(report):
    labels = {"ready": "已安装", "missing": "缺失", "unavailable": "不可用"}
    for title, items in (("必须项", report["required"]), ("推荐项", report["recommended"])):
        print(f"\n启动环境自检 · {title}")
        for item in items:
            detail = f" · {item['detail']}" if item["detail"] else ""
            print(f"  [{labels[item['status']]}] {item['name']}{detail}")
            if item["status"] != "ready":
                print("    " + item["hint"])
    if not report["ready"]:
        print("\n必须项有缺失或不可用，补齐后重新启动。")
    elif any(item["status"] != "ready" for item in report["recommended"]):
        print("\n推荐项有缺失或不可用，部分功能可能受限。")
