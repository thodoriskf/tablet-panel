"""Keyboard shortcuts, starting apps, app icons and the panel's shortcut buttons."""

import ctypes
import hashlib
import os
import re
import subprocess
import threading

from panel.audio import MIX_EXE
from panel.config import BASE, CFG, NO_WINDOW, log, save_config


KEYUP, EXTENDED = 0x2, 0x1
VK = {
    "ctrl": 0x11,
    "control": 0x11,
    "shift": 0x10,
    "alt": 0x12,
    "win": 0x5B,
    "esc": 0x1B,
    "escape": 0x1B,
    "tab": 0x09,
    "enter": 0x0D,
    "space": 0x20,
    "backspace": 0x08,
    "delete": 0x2E,
    "del": 0x2E,
    "insert": 0x2D,
    "home": 0x24,
    "end": 0x23,
    "pageup": 0x21,
    "pagedown": 0x22,
    "up": 0x26,
    "down": 0x28,
    "left": 0x25,
    "right": 0x27,
    "printscreen": 0x2C,
    "prtsc": 0x2C,
    "pause": 0x13,
    "capslock": 0x14,
    "playpause": 0xB3,
    "next": 0xB0,
    "prev": 0xB1,
    "volup": 0xAF,
    "voldown": 0xAE,
    "volmute": 0xAD,
    ";": 0xBA,
    "=": 0xBB,
    ",": 0xBC,
    "-": 0xBD,
    ".": 0xBE,
    "/": 0xBF,
    "`": 0xC0,
    "[": 0xDB,
    "\\": 0xDC,
    "]": 0xDD,
    "'": 0xDE,
}
VK.update({f"f{i}": 0x6F + i for i in range(1, 25)})
EXT_KEYS = {0x2E, 0x2D, 0x24, 0x23, 0x21, 0x22, 0x26, 0x28, 0x25, 0x27, 0x5B}


def _vk(name):
    name = name.strip().lower()
    if name in VK:
        return VK[name]
    if len(name) == 1 and name.isalnum():
        return ord(name.upper())
    raise ValueError(f"unknown key '{name}'")


def press_combo(combo):
    keys = [_vk(k) for k in combo.split("+")]
    u = ctypes.windll.user32
    for k in keys:
        u.keybd_event(k, 0, EXTENDED if k in EXT_KEYS else 0, 0)
    for k in reversed(keys):
        u.keybd_event(k, 0, KEYUP | (EXTENDED if k in EXT_KEYS else 0), 0)


def press(vk):
    u = ctypes.windll.user32
    u.keybd_event(vk, 0, 0, 0)
    u.keybd_event(vk, 0, 2, 0)


def launch(app_id):
    app = CFG["apps"].get(app_id)
    if not app:
        raise ValueError(f"unknown app {app_id}")
    if "aumid" in app:
        subprocess.Popen(["explorer.exe", f"shell:AppsFolder\\{app['aumid']}"], close_fds=True)
    else:
        subprocess.Popen(app["cmd"], close_fds=True)


ICON_DIR = BASE / "icons"
_icon_lock, _icon_failed = threading.Lock(), set()


def app_icon(app_id):
    """The app's real 256px icon (as Explorer shows it), as PNG bytes; made once by appicon.ps1, then
    cached.
    """
    app = CFG["apps"].get(app_id)
    if not app:
        return None
    target = f"shell:AppsFolder\\{app['aumid']}" if "aumid" in app else (app.get("cmd") or [""])[0]
    return _icon_png(app_id, target)


def mix_icon(key):
    """Icon of an app in the volume mixer (from its running .exe)."""
    exe = MIX_EXE.get(key)
    return _icon_png("mix-" + key, exe) if exe else None


def _icon_png(name, target):
    out = (
        ICON_DIR
        / f"{re.sub(r'[^A-Za-z0-9_-]', '', name)}-{hashlib.md5(target.encode()).hexdigest()[:10]}.png"
    )
    if not out.exists() and target and target not in _icon_failed:
        with _icon_lock:
            if not out.exists():
                ICON_DIR.mkdir(exist_ok=True)
                try:  # Windows PowerShell 5.1: its .NET has System.Drawing built in
                    subprocess.run(
                        [
                            "powershell.exe",
                            "-NoProfile",
                            "-ExecutionPolicy",
                            "Bypass",
                            "-File",
                            str(BASE / "appicon.ps1"),
                            "-Target",
                            target,
                            "-Out",
                            str(out),
                        ],
                        creationflags=NO_WINDOW,
                        capture_output=True,
                        timeout=30,
                    )
                except subprocess.TimeoutExpired:
                    pass
                if not out.exists():
                    _icon_failed.add(target)
                    log.warning("no icon for %s (%s)", name, target)
    return out.read_bytes() if out.exists() else None


def custom_button(i):
    b = CFG["buttons"][int(i)]
    if "keys" in b:
        press_combo(b["keys"])
    elif "run" in b:
        cmd = b["run"]
        subprocess.Popen(cmd, close_fds=True, shell=isinstance(cmd, str))
    elif "open" in b:
        os.startfile(b["open"])
    else:
        raise ValueError("button has no keys/run/open")


def button_kind(b):
    return "keys" if "keys" in b else "open" if "open" in b else "run" if "run" in b else "?"


def set_buttons(body):
    """Replace the shortcut buttons from the panel's editor.

    Each item is {"label", "from": i} to keep button i's action (renamed/reordered),
    or a new {"label", "keys": "ctrl+shift+m"} / {"label", "open": "https://... or an existing folder"}.
    New "run" commands can only be added in config.json: the panel must not become a remote shell.
    """
    items = body.get("buttons")
    if not isinstance(items, list) or len(items) > 12:
        raise ValueError("1-12 buttons")
    old, new = CFG["buttons"], []
    for it in items:
        label = str(it.get("label", "")).strip()[:24]
        if not label:
            raise ValueError("every button needs a name")
        if "from" in it:
            src = dict(old[int(it["from"])])
            src["label"] = label
            new.append(src)
        elif it.get("keys"):
            combo = str(it["keys"]).strip().lower().replace(" ", "")
            for k in combo.split("+"):
                _vk(k)  # raises on an unknown key name
            new.append({"label": label, "keys": combo})
        elif it.get("open"):
            target = str(it["open"]).strip()
            if target.startswith(
                ("\\\\", "//")
            ):  # network paths would make Windows connect (and log in) to that host
                raise ValueError("only web links or folders on this PC")
            if not (re.match(r"^https?://\S+$", target, re.I) or os.path.isdir(target)):
                raise ValueError(f"'{target}' is not a web link or an existing folder")
            new.append({"label": label, "open": target})
        else:
            raise ValueError(f"'{label}' needs a key combo or something to open")
    CFG["buttons"] = new
    save_config()
    log.info("buttons saved: %s", [b["label"] for b in new])


def game_mode():
    for exe in CFG["game_mode"]["close"]:  # polite close (no /F): apps can save / restore tabs
        subprocess.run(["taskkill", "/IM", exe], creationflags=NO_WINDOW, capture_output=True)
    if CFG["game_mode"].get("launch"):
        launch(CFG["game_mode"]["launch"])
