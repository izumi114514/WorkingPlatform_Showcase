"""Measure file allocations in workbench output directories without reading file contents."""

import ctypes
import os
import stat


if os.name == "nt":
    from ctypes import wintypes

    class _FileStandardInfo(ctypes.Structure):
        _fields_ = [
            ("allocation_size", ctypes.c_longlong),
            ("end_of_file", ctypes.c_longlong),
            ("links", wintypes.DWORD),
            ("delete_pending", ctypes.c_ubyte),
            ("directory", ctypes.c_ubyte),
        ]

    _kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    _open_file = _kernel.CreateFileW
    _open_file.argtypes = (
        wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, ctypes.c_void_p,
        wintypes.DWORD, wintypes.DWORD, wintypes.HANDLE,
    )
    _open_file.restype = wintypes.HANDLE
    _file_info = _kernel.GetFileInformationByHandleEx
    _file_info.argtypes = (wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD)
    _file_info.restype = wintypes.BOOL
    _compressed_size = _kernel.GetCompressedFileSizeW
    _compressed_size.argtypes = (wintypes.LPCWSTR, ctypes.POINTER(wintypes.DWORD))
    _compressed_size.restype = wintypes.DWORD
    _close_file = _kernel.CloseHandle
    _close_file.argtypes = (wintypes.HANDLE,)
    _close_file.restype = wintypes.BOOL
    _INVALID_HANDLE = ctypes.c_void_p(-1).value


def _file_allocation(path, data):
    if os.name != "nt":
        blocks = getattr(data, "st_blocks", None)
        return (data.st_size if blocks is None else blocks * 512), data.st_nlink, blocks is None
    # Open the file for attributes only and allow concurrently open readers and writers.
    handle = _open_file(path, 0x80, 0x7, None, 3, 0x00200000, None)
    if handle == _INVALID_HANDLE:
        return data.st_size, os.stat(path, follow_symlinks=False).st_nlink, True
    try:
        info = _FileStandardInfo()
        if not _file_info(handle, 1, ctypes.byref(info), ctypes.sizeof(info)):  # FileStandardInfo
            return data.st_size, os.stat(path, follow_symlinks=False).st_nlink, True
        if data.st_file_attributes & (stat.FILE_ATTRIBUTE_COMPRESSED | stat.FILE_ATTRIBUTE_SPARSE_FILE):
            high = wintypes.DWORD()
            ctypes.set_last_error(0)
            low = _compressed_size(path, ctypes.byref(high))
            if low != 0xFFFFFFFF or not ctypes.get_last_error():
                return (high.value << 32) | low, info.links, False
            return info.allocation_size, info.links, True
        return info.allocation_size, info.links, False
    finally:
        _close_file(handle)


def measure_folders(paths):
    total = 0
    partial = False
    approximate = False
    linked_files = set()
    pending = list(dict.fromkeys(paths))
    while pending:
        directory = pending.pop()
        try:
            with os.scandir(directory) as entries:
                for entry in entries:
                    try:
                        data = entry.stat(follow_symlinks=False)
                        if getattr(data, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
                            continue
                        if stat.S_ISDIR(data.st_mode):
                            pending.append(entry.path)
                        elif stat.S_ISREG(data.st_mode):
                            size, links, estimated = _file_allocation(entry.path, data)
                            if links > 1:
                                info = os.stat(entry.path, follow_symlinks=False) if os.name == "nt" else data
                                identity = (info.st_dev, info.st_ino)
                                if info.st_ino:
                                    if identity in linked_files:
                                        continue
                                    linked_files.add(identity)
                            total += size
                            approximate |= estimated
                    except FileNotFoundError:
                        continue
                    except OSError:
                        partial = True
        except FileNotFoundError:
            continue
        except OSError:
            partial = True
    return {"bytes": total, "partial": partial, "approximate": approximate}
