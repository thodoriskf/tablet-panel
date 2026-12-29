"""All processes' memory in one system call (NtQuerySystemInformation), instead of opening every
process like psutil does (~400 ms -> a few ms). Memory = private working set, the number Task Manager shows."""

import ctypes
import threading
from ctypes import wintypes

_ntdll = ctypes.WinDLL("ntdll")
_SystemProcessInformation = 5
_STATUS_INFO_LENGTH_MISMATCH = 0xC0000004

# x64 SYSTEM_PROCESS_INFORMATION offsets
_OFF_NEXT = 0x00
_OFF_WS_PRIVATE = 0x08  # WorkingSetPrivateSize (LARGE_INTEGER)
_OFF_NAME_LEN = 0x38  # ImageName.Length (USHORT, bytes)
_OFF_NAME_BUF = 0x40  # ImageName.Buffer (PWSTR)
_OFF_PID = 0x50  # UniqueProcessId

_buf = ctypes.create_string_buffer(1 << 20)
_lock = threading.Lock()  # one buffer for everybody


def snapshot():
    """[(pid, name, private_working_set_bytes), ...]"""
    with _lock:
        return _read()


def _read():
    global _buf
    size = wintypes.ULONG(0)
    while True:
        st = (
            _ntdll.NtQuerySystemInformation(_SystemProcessInformation, _buf, len(_buf), ctypes.byref(size))
            & 0xFFFFFFFF
        )
        if st == _STATUS_INFO_LENGTH_MISMATCH:
            _buf = ctypes.create_string_buffer(max(size.value, len(_buf)) * 2)
            continue
        if st != 0:
            raise OSError(f"NtQuerySystemInformation failed: {st:#x}")
        break
    base = ctypes.addressof(_buf)
    out, off = [], 0
    while True:
        p = base + off
        name_len = ctypes.c_ushort.from_address(p + _OFF_NAME_LEN).value
        name_ptr = ctypes.c_void_p.from_address(p + _OFF_NAME_BUF).value
        name = ctypes.wstring_at(name_ptr, name_len // 2) if name_ptr and name_len else "System Idle"
        pid = ctypes.c_void_p.from_address(p + _OFF_PID).value or 0
        ws_private = ctypes.c_longlong.from_address(p + _OFF_WS_PRIVATE).value
        out.append((pid, name, ws_private))
        nxt = ctypes.c_ulong.from_address(p + _OFF_NEXT).value
        if not nxt:
            return out
        off += nxt
