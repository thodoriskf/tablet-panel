"""Settings (config.json), shared paths, the log, and a small background cache."""

import json
import logging
import secrets
import threading
import time
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent
CFG_PATH = BASE / "config.json"
NO_WINDOW = 0x08000000  # CREATE_NO_WINDOW

logging.basicConfig(
    filename=BASE / "panel.log",
    encoding="utf-8",  # Windows' own messages are in the language of the PC
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(message)s",
)
log = logging.getLogger("panel")


def load_config():
    """Read config.json, fill in what is missing, and write it back so every setting can be found there."""
    cfg = json.loads(CFG_PATH.read_text(encoding="utf-8")) if CFG_PATH.exists() else {}
    cfg.setdefault("port", 8765)
    cfg.setdefault("token", secrets.token_urlsafe(18))
    cfg.setdefault(
        "apps",
        {
            "steam": {"label": "Steam", "cmd": [r"C:\Program Files (x86)\Steam\steam.exe"]},
            "discord": {"label": "Discord", "aumid": "com.squirrel.Discord.Discord"},
            "spotify": {"label": "Spotify", "aumid": "SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify"},
            "code": {
                "label": "VS Code",
                "cmd": [str(Path.home() / r"AppData\Local\Programs\Microsoft VS Code\Code.exe")],
            },
            "chrome": {"label": "Chrome", "cmd": [r"C:\Program Files\Google\Chrome\Application\chrome.exe"]},
            "riot": {"label": "Riot", "cmd": [r"C:\Riot Games\Riot Client\RiotClientServices.exe"]},
        },
    )
    cfg.setdefault("game_mode", {"close": ["chrome.exe", "Code.exe"], "launch": "steam"})
    cfg.setdefault(
        "power_plans",
        {
            "performance": {"label": "Performance", "guid": "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c"},
            "quiet": {"label": "Quiet", "guid": "381b4222-f694-41f0-9685-ff5bb260df2e"},
        },
    )
    cfg.setdefault("audio_hide", ["Steam Streaming", "Oculus"])
    cfg.setdefault("weather", {"name": "London", "lat": 51.51, "lon": -0.13})
    cfg.setdefault("calendar_ics", [])
    # standby photo frame: every image under these folders, shuffled; "every" = seconds per photo
    cfg.setdefault("photos", {"folders": [str(Path.home() / "Pictures")], "every": 60})
    # false or 0 turns an alert off
    cfg.setdefault(
        "alerts",
        {
            "rain": True,
            "battery_pct": 20,
            "cpu_temp": 95,
            "gpu_temp": 87,
            "downloads": True,
            "break_after_min": 120,
            "disk_free_gb": 10,
        },
    )
    # Custom buttons: "keys" presses a shortcut, "run" starts a program, "open" opens a file/folder/URL.
    cfg.setdefault(
        "buttons",
        [
            {"label": "Snip", "keys": "win+shift+s"},
            {"label": "Task Manager", "keys": "ctrl+shift+esc"},
            {"label": "Downloads", "open": str(Path.home() / "Downloads")},
            {"label": "Show desktop", "keys": "win+d"},
            {"label": "Discord mute", "keys": "ctrl+shift+m"},
            {"label": "Panel folder", "open": str(BASE)},
        ],
    )
    CFG_PATH.write_text(json.dumps(cfg, indent=2, ensure_ascii=False), encoding="utf-8")
    return cfg


CFG = load_config()


def save_config():
    CFG_PATH.write_text(json.dumps(CFG, indent=2, ensure_ascii=False), encoding="utf-8")


class Cached:
    """Value refreshed in the background at most every `ttl` seconds; reads never block."""

    def __init__(self, fn, ttl, default=None):
        self.fn, self.ttl, self.value, self.at, self.busy = fn, ttl, default, 0.0, False
        self.lock = threading.Lock()

    def _refresh(self):
        try:
            self.value = self.fn()
        except Exception:
            log.exception("refresh %s failed", getattr(self.fn, "__name__", self.fn))
        finally:
            self.at, self.busy = time.time(), False

    def get(self):
        with self.lock:
            if not self.busy and time.time() - self.at > self.ttl:
                self.busy = True
                threading.Thread(target=self._refresh, daemon=True).start()
        return self.value

    def invalidate(self):
        self.at = 0.0
