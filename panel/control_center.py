"""The four power modes of Control Center, the program on laptops built by Clevo (sold under many names).

The panel never touches the hardware. A tap in Control Center writes one line to the Windows event log "OutLog",
and its background program (FnKey.exe) reads that line and does the work: fans, power limits, screen refresh rate.
This module writes the same line, which needs no admin rights. Its driver keeps the current mode in the registry,
so a change made in Control Center shows up here too.

Power saving is special: Control Center switches, then asks on the laptop's screen whether it may close the apps
that use the NVIDIA GPU. "No" brings back the mode from before. The panel says that the question is there, and
never answers it.

On a PC without Control Center, state() is None and the page shows the Windows power plans instead.
Seen working with Control Center 3.0.
"""

import ctypes
import time
import winreg
from ctypes import wintypes

from panel import procmem

MODES = {  # id -> (name, Control Center's number)
    "performance": ("Performance", 2),
    "entertainment": ("Entertainment", 3),
    "saving": ("Power saving", 1),
    "quiet": ("Quiet", 0),
}
_BY_NUMBER = {number: mode for mode, (_, number) in MODES.items()}

# where the driver keeps its settings, and the two bytes of them that matter here
_SETTINGS_KEY, _SETTINGS = r"SYSTEM\CurrentControlSet\Services\AcpiBridge\Parameters", "AppSettings"
_MODE_AT, _ASKING_AT = 0x101, 0x123

_LOG, _SOURCE = "OutLog", "PowerBIOSServer_Out"
_SOURCE_KEY = rf"SYSTEM\CurrentControlSet\Services\EventLog\{_LOG}\{_SOURCE}"
_INFORMATION = 4  # the kind of log entry

_advapi = ctypes.WinDLL("advapi32", use_last_error=True)
_advapi.RegisterEventSourceW.restype = wintypes.HANDLE
_advapi.RegisterEventSourceW.argtypes = [wintypes.LPCWSTR, wintypes.LPCWSTR]
_advapi.DeregisterEventSource.argtypes = [wintypes.HANDLE]
_advapi.ReportEventW.restype = wintypes.BOOL
_advapi.ReportEventW.argtypes = [
    wintypes.HANDLE,
    wintypes.WORD,
    wintypes.WORD,
    wintypes.DWORD,
    ctypes.c_void_p,
    wintypes.WORD,
    wintypes.DWORD,
    ctypes.POINTER(wintypes.LPCWSTR),
    ctypes.c_void_p,
]

_helper = {"at": 0.0, "running": False}


def _read():
    """(mode, is its question on the laptop's screen?), or (None, False) without Control Center."""
    try:
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, _SETTINGS_KEY) as k:
            settings = winreg.QueryValueEx(k, _SETTINGS)[0]
        mode = _BY_NUMBER.get(settings[_MODE_AT])
        return mode, mode == "saving" and settings[_ASKING_AT] == 1
    except (OSError, IndexError, TypeError):
        return None, False


def _helper_running():
    """Without FnKey.exe a request would go nowhere. Looked up at most every 10 s."""
    if time.time() - _helper["at"] > 10:
        _helper["running"] = any(name.lower() == "fnkey.exe" for _pid, name, _mem in procmem.snapshot())
        _helper["at"] = time.time()
    return _helper["running"]


def _log_exists():
    try:  # with an unknown source, Windows would put the line in the Application log
        winreg.CloseKey(winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, _SOURCE_KEY))
        return True
    except OSError:
        return False


def _write_log(text):
    source = _advapi.RegisterEventSourceW(None, _SOURCE)
    if not source:
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        lines = (wintypes.LPCWSTR * 1)(text)
        if not _advapi.ReportEventW(source, _INFORMATION, 0, 0, None, 1, 0, lines, None):
            raise ctypes.WinError(ctypes.get_last_error())
    finally:
        _advapi.DeregisterEventSource(source)


def set_mode(mode, wait=9.0):
    """Asks Control Center for a mode and waits until it says so itself."""
    if mode not in MODES:
        raise ValueError(f"unknown power mode {mode}")
    now = _read()[0]
    if now is None or not _log_exists():
        raise RuntimeError("Control Center isn't installed on this PC")
    if now == mode:
        return
    if not _helper_running():
        raise RuntimeError("Control Center's background program isn't running: open Control Center once")
    _write_log(f"clevocc30^101^{MODES[mode][1]}")
    end = time.time() + wait  # usually a few ms, but Windows may hold a log notice back for up to 6 s
    while time.time() < end:
        if _read()[0] == mode:
            return
        time.sleep(0.1)
    raise RuntimeError("Control Center did not switch")


def state():
    mode, asking = _read()
    if mode is None:
        return None
    return {
        "mode": mode,
        "asking": asking,
        "ready": _helper_running(),
        "modes": [{"id": k, "label": label} for k, (label, _) in MODES.items()],
    }
