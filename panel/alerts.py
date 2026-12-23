"""Alerts: rain, battery, temperatures, disk space, finished downloads, breaks."""

import ctypes
import time
from ctypes import wintypes
from pathlib import Path

from panel.config import CFG


class LASTINPUTINFO(ctypes.Structure):
    _fields_ = [("cbSize", wintypes.UINT), ("dwTime", wintypes.DWORD)]


def idle_seconds():
    li = LASTINPUTINFO(ctypes.sizeof(LASTINPUTINFO))
    ctypes.windll.user32.GetLastInputInfo(ctypes.byref(li))
    return (ctypes.windll.kernel32.GetTickCount() - li.dwTime) / 1000.0


class Alerts:
    """Each alert: {"id", "icon", "text", "level": "info"|"warn"}. The id stays the same while it's the same
    situation, so the tablet pops a toast only once per alert."""

    PARTIAL = (".crdownload", ".part", ".tmp", ".partial", ".download")

    def __init__(self):
        self.active_since = time.time()  # start of the current stretch at the PC without a 5-minute pause
        self.dl_seen, self.dl_at = None, 0.0
        self.recent_dl = []  # (time, name)

    def _downloads(self):
        if time.time() - self.dl_at < 10:
            return
        self.dl_at = time.time()
        folder = Path.home() / "Downloads"
        try:
            now = {p.name: p.stat().st_mtime for p in folder.iterdir() if p.is_file()}
        except OSError:
            return
        if self.dl_seen is not None:
            for name, mt in now.items():
                if (
                    name not in self.dl_seen
                    and not name.lower().endswith(self.PARTIAL)
                    and not name.startswith("~")
                ):
                    self.recent_dl.append((time.time(), name))
        self.dl_seen = now
        self.recent_dl = [(t, n) for t, n in self.recent_dl if time.time() - t < 600][-3:]

    def compute(self, d):
        cfg, out = CFG.get("alerts", {}), []
        now = time.time()
        # weather: rain coming in the next 6 hours while it's dry now
        w = d.get("weather") or {}
        hrs = w.get("hours") or []
        if cfg.get("rain") and hrs and (hrs[0].get("rain") or 0) < 50:
            nxt = next((h for h in hrs[1:7] if (h.get("rain") or 0) >= 50), None)
            if nxt:
                out.append(
                    {
                        "id": "rain-" + nxt["time"],
                        "icon": "🌧️",
                        "level": "info",
                        "text": f"Rain likely around {nxt['time'][11:16]} ({nxt['rain']}%)",
                    }
                )
        # laptop battery
        b = d.get("battery")
        if cfg.get("battery_pct") and b and not b["plugged"] and b["percent"] <= cfg["battery_pct"]:
            out.append(
                {
                    "id": f"bat-{int(b['percent'] // 5)}",
                    "icon": "🔋",
                    "level": "warn",
                    "text": f"Laptop battery {round(b['percent'])}%, plug it in",
                }
            )
        # temperatures
        cpu_t = (d.get("sensors") or {}).get("cpu_temp")
        if cfg.get("cpu_temp") and cpu_t and cpu_t >= cfg["cpu_temp"]:
            out.append(
                {"id": "cpuhot", "icon": "🔥", "level": "warn", "text": f"CPU running hot: {round(cpu_t)}°C"}
            )
        gpu_t = (d.get("gpu") or {}).get("temp")
        if cfg.get("gpu_temp") and gpu_t and gpu_t >= cfg["gpu_temp"]:
            out.append({"id": "gpuhot", "icon": "🔥", "level": "warn", "text": f"GPU running hot: {gpu_t}°C"})
        # disk
        free_gb = d["disk"]["free"] / 2**30
        if cfg.get("disk_free_gb") and free_gb < cfg["disk_free_gb"]:
            out.append(
                {"id": "disk", "icon": "💾", "level": "warn", "text": f"Only {free_gb:.1f} GB free on C:"}
            )
        # finished downloads (last 10 minutes)
        if cfg.get("downloads"):
            self._downloads()
            for t, name in self.recent_dl:
                out.append(
                    {"id": f"dl-{name}-{int(t)}", "icon": "⬇️", "level": "info", "text": f"Downloaded {name}"}
                )
        # break reminder: continuous use without a 5-minute pause
        try:
            idle = idle_seconds()
        except Exception:
            idle = 0
        if idle > 300:
            self.active_since = now
        mins = (now - self.active_since) / 60
        if cfg.get("break_after_min") and mins >= cfg["break_after_min"] and idle < 60:
            hours = int(mins // 60)
            out.append(
                {
                    "id": f"break-{int(self.active_since)}-{int(mins // 30)}",
                    "icon": "🧍",
                    "level": "info",
                    "text": f"{hours}h {int(mins % 60)}m at the PC without a break: stretch for a minute?",
                }
            )
        return out


ALERTS = Alerts()
