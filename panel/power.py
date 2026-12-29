"""Windows power plans, and sleep / restart / shut down, now or on a timer."""

import ctypes
import subprocess
import threading
import time

from panel.config import CFG, NO_WINDOW, Cached, log


class _GUID(ctypes.Structure):
    _fields_ = [
        ("d1", ctypes.c_ulong),
        ("d2", ctypes.c_ushort),
        ("d3", ctypes.c_ushort),
        ("d4", ctypes.c_ubyte * 8),
    ]

    def __str__(self):
        d4 = bytes(self.d4).hex()
        return f"{self.d1:08x}-{self.d2:04x}-{self.d3:04x}-{d4[:4]}-{d4[4:]}"


def _active_plan():
    """Active power plan straight from powrprof (no powercfg process every few seconds)."""
    ptr = ctypes.POINTER(_GUID)()
    if ctypes.windll.powrprof.PowerGetActiveScheme(None, ctypes.byref(ptr)) != 0:
        return None
    try:
        guid = str(ptr.contents)
    finally:
        ctypes.windll.kernel32.LocalFree(ptr)
    for key, p in CFG["power_plans"].items():
        if p["guid"].lower() == guid:
            return key
    return None


PLAN = Cached(_active_plan, 5)


def set_plan(key):
    p = CFG["power_plans"][key]
    subprocess.run(
        ["powercfg", "/setactive", p["guid"]], check=True, creationflags=NO_WINDOW, capture_output=True
    )
    PLAN.value = key
    PLAN.invalidate()


def run(args):
    subprocess.Popen(args, creationflags=NO_WINDOW, close_fds=True)


def later(fn, delay=0.8):
    threading.Timer(delay, fn).start()


# Shutdown / restart timers are Windows' own (`shutdown /t`): they still happen if this server stops.
# Sleep has no such switch, so it's a timer here.
POWER = {"kind": None, "at": 0.0, "timer": None}


def sleep_now():
    POWER.update(kind=None, at=0.0, timer=None)
    run(["rundll32.exe", "powrprof.dll,SetSuspendState", "0,1,0"])


def power_cancel():
    if POWER["kind"] in ("shutdown", "restart"):
        subprocess.run(["shutdown", "/a"], creationflags=NO_WINDOW, capture_output=True)
    if POWER["timer"]:
        POWER["timer"].cancel()
    POWER.update(kind=None, at=0.0, timer=None)


def power_schedule(kind, minutes):
    if kind not in ("shutdown", "restart", "sleep"):
        raise ValueError(f"unknown power action {kind}")
    power_cancel()
    secs = max(0, min(24 * 3600, int(minutes * 60)))
    log.info("power %s in %d s", kind, secs)
    if kind == "sleep":
        if secs < 2:
            return later(sleep_now)
        POWER.update(kind=kind, at=time.time() + secs, timer=threading.Timer(secs, sleep_now))
        POWER["timer"].daemon = True
        POWER["timer"].start()
        return
    flag = "/s" if kind == "shutdown" else "/r"
    subprocess.run(
        ["shutdown", flag, "/t", str(max(secs, 1)), "/c", f"Desk panel: {kind}"],
        creationflags=NO_WINDOW,
        capture_output=True,
        check=True,
    )
    POWER.update(kind=kind, at=time.time() + secs)
