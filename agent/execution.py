#!/usr/bin/env python3
"""执行控制：取消任务、超时、启动和终止外部程序。

从 agent_runtime.py 拆出，逻辑未改。
"""

import datetime
import os
import signal
import subprocess
import threading
import time
from contextlib import contextmanager


PROJECT_ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORTABLE_NODE_DIR = os.path.join(PROJECT_ROOT_DIR, "runtime", "node")
REMOTION_STUDIO_DIR = os.path.join(PROJECT_ROOT_DIR, "remotion_studio")
BEIJING_TZ = datetime.timezone(datetime.timedelta(hours=8), name="CST")
INFO_RESEARCH_CATEGORY_ID = "cat_info_research"
INFO_RESEARCH_CATEGORY_NAME = "信息搜集与调研"
_execution = threading.local()
_cancel_closers_lock = threading.Lock()
_cancel_closers = {}  # id(event) -> list[callable]


def beijing_now():
    """返回当前北京时间（严格锁定 UTC+8，不受本机操作系统时区影响）。"""
    return datetime.datetime.now(BEIJING_TZ)


def beijing_time_context(now=None):
    """返回统一的北京时间（UTC+8）与严格自然日基准。"""
    if isinstance(now, datetime.datetime):
        current = now.astimezone(BEIJING_TZ) if now.tzinfo else now.replace(tzinfo=BEIJING_TZ)
    else:
        current = beijing_now()
    today = current.strftime("%Y-%m-%d")
    yesterday = (current - datetime.timedelta(days=1)).strftime("%Y-%m-%d")
    now_str = current.strftime("%Y-%m-%d %H:%M:%S")
    return {
        "now": current,
        "nowStr": now_str,
        "today": today,
        "yesterday": yesterday,
        "windowStart": f"{today} 00:00:00",
        "windowEnd": now_str,
        "timezone": "Asia/Shanghai (UTC+8)",
    }


def is_info_research_category(task, categories=None):
    """判定任务是否属于内置「信息搜集与调研」类别（同时兼容内置 ID 与用户先创建的同名类别）。"""
    if not isinstance(task, dict):
        return False
    cat_id = str(task.get("categoryId") or "").strip()
    if cat_id == INFO_RESEARCH_CATEGORY_ID:
        return True
    if str(task.get("categoryName") or "").strip() == INFO_RESEARCH_CATEGORY_NAME:
        return True
    if cat_id and isinstance(categories, (list, tuple)):
        for cat in categories:
            if isinstance(cat, dict) and str(cat.get("id") or "").strip() == cat_id:
                if str(cat.get("name") or "").strip() == INFO_RESEARCH_CATEGORY_NAME:
                    return True
    return False


def format_info_research_time_guide(now=None):
    """生成挂载于内置「信息搜集与调研」类别的时间口径与联网检索规范（锁定北京时间 UTC+8 + 严格自然日）。"""
    ctx = beijing_time_context(now)
    return (
        f"【信息搜集与调研 · 时间口径与检索规范（锁定北京时间 UTC+8）】\n"
        f"- 严格锁定北京时间（UTC+8，不以本机其他时区为准）：当前北京时间 {ctx['nowStr']}；"
        f"「今日」严格定义为自然日 {ctx['today']} 00:00:00 至 {ctx['windowEnd']}，昨日为 {ctx['yesterday']}。\n"
        f"- 联网检索时效过滤：凡任务涉及「今日/当天/本日/最新」新闻、资讯或行情，"
        f"必须优先调用 `web_search`（传 `freshness=\"today\"` 与 `news=true`），"
        f"系统将优先检索新闻源并自动剔除北京时间非当日（{ctx['yesterday']} 及更早）的旧报道。\n"
        f"- 发布时间核验：必须核对每条结果的北京时间发布日期（`publishedDate` / `publishedAt`），"
        f"海外报道亦须换算为北京时间 UTC+8 后落在 {ctx['today']} 当日；"
        f"若搜索结果未返回发布时间（`dateVerified=false`），采用前必须通过 `fetch_url` 打开原文核实发布日期。\n"
        f"- 条数不足处理：严禁将 {ctx['yesterday']} 及更早发布的旧报道充当今日新闻凑数；"
        f"若核实后北京时间今日有效条目仍不足任务要求条数，请如实说明实际条数或按报错/审批协议上报。"
    )


def format_beijing_time_guide(now=None):
    """兼容别名：返回「信息搜集与调研」类别的时间口径规范。"""
    return format_info_research_time_guide(now)


class AgentCancelled(BaseException):
    """Unwind tool and provider handlers without converting cancellation into an error."""


def set_execution_cancel_event(event):
    _execution.cancel = event


def register_cancel_closer(close_fn, event=None):
    """登记当前执行的资源关闭回调（如关闭进行中的 HTTP 响应），取消时立即触发。"""
    ev = event if event is not None else getattr(_execution, "cancel", None)
    if ev is None or not callable(close_fn):
        return None
    key = id(ev)
    with _cancel_closers_lock:
        if ev.is_set():
            should_close = True
        else:
            should_close = False
            _cancel_closers.setdefault(key, []).append(close_fn)
    if should_close:
        try:
            close_fn()
        except Exception:
            pass
        return None
    return (key, close_fn)


def unregister_cancel_closer(token):
    if not token:
        return
    key, close_fn = token
    with _cancel_closers_lock:
        items = _cancel_closers.get(key)
        if not items:
            return
        try:
            items.remove(close_fn)
        except ValueError:
            pass
        if not items:
            _cancel_closers.pop(key, None)


def trigger_execution_cancel(event):
    """置位取消事件并立刻关闭该执行名下所有已登记的阻塞连接。"""
    if event is None:
        return
    event.set()
    with _cancel_closers_lock:
        closers = _cancel_closers.pop(id(event), [])
    for close_fn in closers:
        try:
            close_fn()
        except Exception:
            pass


def check_execution_cancelled():
    event = getattr(_execution, "cancel", None)
    if event is not None and event.is_set():
        raise AgentCancelled()


def run_cancellable_call(fn, *args, **kwargs):
    """在存在取消事件时于辅助线程中执行阻塞 I/O，取消信号到达后立即中断返回。"""
    event = getattr(_execution, "cancel", None)
    if event is None:
        return fn(*args, **kwargs)
    check_execution_cancelled()
    done = threading.Event()
    box = {}

    def _runner():
        set_execution_cancel_event(event)
        try:
            box["value"] = fn(*args, **kwargs)
        except BaseException as exc:
            box["exc"] = exc
        finally:
            set_execution_cancel_event(None)
            done.set()

    worker = threading.Thread(target=_runner, name="agent-io-call", daemon=True)
    worker.start()
    while not done.wait(timeout=0.05):
        if event.is_set():
            raise AgentCancelled()
    check_execution_cancelled()
    if "exc" in box:
        raise box["exc"]
    return box.get("value")


def _execution_sleep(seconds):
    event = getattr(_execution, "cancel", None)
    if event is None:
        time.sleep(seconds)
    elif event.wait(seconds):
        raise AgentCancelled()


@contextmanager
def _execution_lock(lock):
    if getattr(_execution, "cancel", None) is None:
        with lock:
            yield
        return
    while not lock.acquire(timeout=0.25):
        check_execution_cancelled()
    try:
        check_execution_cancelled()
        yield
    finally:
        lock.release()


def _stop_execution_process(proc):
    if proc.poll() is not None:
        return
    if os.name == "nt":
        try:
            subprocess.run(["taskkill.exe", "/PID", str(proc.pid), "/T", "/F"],
                           stdin=subprocess.DEVNULL, capture_output=True, timeout=2,
                           creationflags=subprocess.CREATE_NO_WINDOW)
        except (OSError, subprocess.TimeoutExpired):
            pass
    else:
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
    if proc.poll() is None:
        proc.kill()


def _run_execution_process(cmd, *, timeout, capture_output=False, **kwargs):
    event = getattr(_execution, "cancel", None)
    if event is None:
        return subprocess.run(cmd, timeout=timeout, capture_output=capture_output, **kwargs)
    check_execution_cancelled()
    if capture_output:
        kwargs.update(stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if os.name != "nt":
        kwargs["start_new_session"] = True
    deadline = time.monotonic() + timeout
    with subprocess.Popen(cmd, **kwargs) as proc:
        try:
            while True:
                check_execution_cancelled()
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise subprocess.TimeoutExpired(cmd, timeout)
                try:
                    stdout, stderr = proc.communicate(timeout=min(0.25, remaining))
                    check_execution_cancelled()
                    return subprocess.CompletedProcess(cmd, proc.returncode, stdout, stderr)
                except subprocess.TimeoutExpired:
                    continue
        except (AgentCancelled, subprocess.TimeoutExpired):
            _stop_execution_process(proc)
            try:
                proc.communicate(timeout=5)
            except subprocess.TimeoutExpired:
                pass
            raise
