"""Call the Windows Common Item Dialog in folder-selection mode."""

import ctypes
import os
import threading
import uuid
from ctypes import wintypes

CLSID_FILE_OPEN_DIALOG = "dc1c5a9c-e88a-4dde-a5a1-60f82a20aef7"
IID_FILE_OPEN_DIALOG = "d57c7288-d4ad-4768-be02-9d969532d960"
IID_SHELL_ITEM = "43826d1e-e718-42ee-bc55-a1e261c37bfe"
FOS_NOCHANGEDIR = 0x00000008
FOS_PICKFOLDERS = 0x00000020
FOS_FORCEFILESYSTEM = 0x00000040
FOS_DONTADDTORECENT = 0x02000000
SIGDN_FILESYSPATH = 0x80058000
CANCELLED = 0x800704C7

HRESULT = ctypes.c_long
POINTER = ctypes.c_void_p
_picker_lock = threading.Lock()


def _guid(value):
    return (ctypes.c_ubyte * 16).from_buffer_copy(uuid.UUID(value).bytes_le)


def _call(instance, slot, result, arguments, *values):
    vtable = ctypes.cast(instance, ctypes.POINTER(ctypes.POINTER(POINTER))).contents
    method = ctypes.WINFUNCTYPE(result, POINTER, *arguments)(vtable[slot])
    return method(instance, *values)


def _check(result):
    if result < 0:
        raise OSError(f"Windows 文件夹选择器出错（0x{result & 0xFFFFFFFF:08X}），可以直接填写目录路径。")


def pick_folder(initial_path=""):
    if os.name != "nt":
        raise OSError("当前系统无法打开 Windows 目录选择器，请直接填写目录路径。")
    if not _picker_lock.acquire(blocking=False):
        raise OSError("请先关闭已经打开的文件夹选择窗口。")
    try:
        return _show_folder_dialog(initial_path)
    finally:
        _picker_lock.release()


def _show_folder_dialog(initial_path):
    ole32 = ctypes.WinDLL("ole32")
    ole32.CoInitializeEx.argtypes = (POINTER, wintypes.DWORD)
    ole32.CoInitializeEx.restype = HRESULT
    ole32.CoUninitialize.restype = None
    ole32.CoCreateInstance.argtypes = (POINTER, POINTER, wintypes.DWORD, POINTER, ctypes.POINTER(POINTER))
    ole32.CoCreateInstance.restype = HRESULT
    ole32.CoTaskMemFree.argtypes = (POINTER,)
    ole32.CoTaskMemFree.restype = None
    get_foreground = ctypes.WinDLL("user32").GetForegroundWindow
    get_foreground.restype = wintypes.HWND

    # Each request runs on its own thread. COM's native dialog needs an STA.
    _check(ole32.CoInitializeEx(None, 0x2))
    dialog = POINTER()
    item = POINTER()
    display_path = POINTER()
    try:
        _check(ole32.CoCreateInstance(
            _guid(CLSID_FILE_OPEN_DIALOG), None, 0x1, _guid(IID_FILE_OPEN_DIALOG), ctypes.byref(dialog),
        ))
        flags = wintypes.DWORD()
        _check(_call(dialog, 10, HRESULT, (ctypes.POINTER(wintypes.DWORD),), ctypes.byref(flags)))  # GetOptions
        options = flags.value | FOS_NOCHANGEDIR | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_DONTADDTORECENT
        _check(_call(dialog, 9, HRESULT, (wintypes.DWORD,), options))  # SetOptions
        _check(_call(dialog, 17, HRESULT, (wintypes.LPCWSTR,), "选择项目库文件夹"))  # SetTitle
        if initial_path and os.path.isabs(initial_path):
            _set_initial_folder(dialog, initial_path)
        result = _call(dialog, 3, HRESULT, (wintypes.HWND,), get_foreground())  # Show
        if result & 0xFFFFFFFF == CANCELLED:
            return ""
        _check(result)
        _check(_call(dialog, 20, HRESULT, (ctypes.POINTER(POINTER),), ctypes.byref(item)))  # GetResult
        _check(_call(item, 5, HRESULT, (wintypes.DWORD, ctypes.POINTER(POINTER)),
                     SIGDN_FILESYSPATH, ctypes.byref(display_path)))  # GetDisplayName
        return ctypes.wstring_at(display_path)
    finally:
        if display_path:
            ole32.CoTaskMemFree(display_path)
        if item:
            _call(item, 2, wintypes.ULONG, ())  # Release
        if dialog:
            _call(dialog, 2, wintypes.ULONG, ())  # Release
        ole32.CoUninitialize()


def _set_initial_folder(dialog, path):
    create_item = ctypes.WinDLL("shell32").SHCreateItemFromParsingName
    create_item.argtypes = (wintypes.LPCWSTR, POINTER, POINTER, ctypes.POINTER(POINTER))
    create_item.restype = HRESULT
    item = POINTER()
    if create_item(path, None, _guid(IID_SHELL_ITEM), ctypes.byref(item)) >= 0:
        try:
            _call(dialog, 12, HRESULT, (POINTER,), item)  # SetFolder ignores stale or invalid initial paths.
        finally:
            _call(item, 2, wintypes.ULONG, ())  # Release
