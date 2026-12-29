"""Monitor brightness (DDC/CI), Night Light and screenshots."""

import ctypes
import io
import secrets
import time
import winreg
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path

from panel.config import Cached


DDC = ThreadPoolExecutor(max_workers=1)  # DDC/CI is slow and must not overlap


def _get_brightness():
    from monitorcontrol import get_monitors

    for m in get_monitors():
        with m:
            return m.get_luminance()
    return None


def set_brightness(level):
    from monitorcontrol import get_monitors

    for m in get_monitors():
        with m:
            m.set_luminance(int(max(0, min(100, level))))


BRIGHT = Cached(lambda: DDC.submit(_get_brightness).result(10), 20)

NL_KEY = (
    r"Software\Microsoft\Windows\CurrentVersion\CloudStore\Store\DefaultAccount\Current"
    r"\default$windows.data.bluelightreduction.bluelightreductionstate"
    r"\windows.data.bluelightreduction.bluelightreductionstate"
)


def _nl_read():
    with winreg.OpenKey(winreg.HKEY_CURRENT_USER, NL_KEY) as k:
        return bytes(winreg.QueryValueEx(k, "Data")[0])


def nightlight_on():
    try:
        return _nl_read()[18] == 0x15
    except Exception:
        return None


def _varint(n):
    out = bytearray()
    while True:
        b = n & 0x7F
        n >>= 7
        out.append(b | (0x80 if n else 0))
        if not n:
            return bytes(out)


def set_nightlight(on):
    """Flip Night Light the way Settings does: state byte, 2-byte marker, fresh timestamp."""
    d = bytearray(_nl_read())
    if (d[18] == 0x15) == on:
        return
    if on:
        d[18] = 0x15
        d[23:23] = b"\x10\x00"
    else:
        d[18] = 0x13
        if d[23:25] == b"\x10\x00":
            del d[23:25]
    ts = _varint(int(time.time()))
    if len(ts) == 5:  # timestamp lives at bytes 10-14
        d[10:15] = ts
    with winreg.OpenKey(winreg.HKEY_CURRENT_USER, NL_KEY, 0, winreg.KEY_SET_VALUE) as k:
        winreg.SetValueEx(k, "Data", 0, winreg.REG_BINARY, bytes(d))


def _pictures():
    buf = ctypes.create_unicode_buffer(260)
    ctypes.windll.shell32.SHGetFolderPathW(None, 0x27, None, 0, buf)  # CSIDL_MYPICTURES
    return Path(buf.value or Path.home() / "Pictures")


SHOT_DIR = _pictures() / "Screenshots"
SHOTS = {}  # id -> preview jpeg bytes (last few only)


def screenshot():
    from PIL import ImageGrab

    img = ImageGrab.grab(all_screens=True)
    SHOT_DIR.mkdir(parents=True, exist_ok=True)
    name = datetime.now().strftime("Panel %Y-%m-%d %H%M%S.png")
    img.save(SHOT_DIR / name)
    prev = img.convert("RGB")
    prev.thumbnail((1600, 1000))
    bio = io.BytesIO()
    prev.save(bio, "JPEG", quality=85)
    sid = secrets.token_hex(6)
    SHOTS[sid] = bio.getvalue()
    while len(SHOTS) > 5:
        SHOTS.pop(next(iter(SHOTS)))
    return {"shot": sid, "file": name}
