r"""Elevated sensor helper for the tablet panel.

Started by the scheduled task "TabletPanel Sensors" (runs with highest privileges, no window)
whenever the panel server sees a tablet watching. Writes sensors.json once a second:
  - CPU package temperature / power and any fans, via LibreHardwareMonitorLib (needs admin + PawnIO)
  - FPS of the foreground game, via Intel PresentMon (needs admin), only while the Gaming page is open
    or Steam says that a game is running
Exits by itself 20 s after the panel stops sending heartbeats, so it costs nothing when unused.
"""

import ctypes
import json
import logging
import os
import subprocess
import sys
import threading
import time
from collections import deque
from pathlib import Path

import psutil

BASE = Path(__file__).resolve().parent
HEARTBEAT, OUT = BASE / "heartbeat.json", BASE / "sensors.json"
PKG = Path(os.environ["LOCALAPPDATA"]) / "Microsoft" / "WinGet" / "Packages"
LHM_DIR = PKG / "LibreHardwareMonitor.LibreHardwareMonitor_Microsoft.Winget.Source_8wekyb3d8bbwe"
PRESENTMON = PKG / "Intel.PresentMon.Console_Microsoft.Winget.Source_8wekyb3d8bbwe" / "presentmon.exe"
NO_WINDOW = 0x08000000
IGNORE = {
    "dwm.exe",
    "explorer.exe",
    "searchhost.exe",
    "startmenuexperiencehost.exe",
    "shellexperiencehost.exe",
    "textinputhost.exe",
    "applicationframehost.exe",
    "nvidia overlay.exe",
    "pythonw.exe",
    "python.exe",
    # these draw frames too, but they aren't games
    "brave.exe",
    "chrome.exe",
    "code.exe",
    "discord.exe",
    "firefox.exe",
    "gameoverlayui.exe",
    "gameoverlayui64.exe",
    "leagueclientux.exe",
    "leagueclientuxrender.exe",
    "lockapp.exe",
    "msedge.exe",
    "msedgewebview2.exe",
    "obs64.exe",
    "opera.exe",
    "phoneexperiencehost.exe",
    "riot client.exe",
    "riotclientux.exe",
    "shellhost.exe",
    "spotify.exe",
    "steam.exe",
    "steamwebhelper.exe",
    "systemsettings.exe",
    "wallpaper32.exe",
    "wallpaper64.exe",
    "windowsterminal.exe",
}

logging.basicConfig(
    filename=BASE / "sensors.log", level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s"
)
log = logging.getLogger("sensors")


# --- LibreHardwareMonitor
class Hardware:
    def __init__(self):
        self.cpu = None
        self.boards = []
        try:
            import clr

            sys.path.append(str(LHM_DIR))
            clr.AddReference("LibreHardwareMonitorLib")
            from LibreHardwareMonitor.Hardware import Computer

            self.c = Computer()
            self.c.IsCpuEnabled = True
            self.c.IsMotherboardEnabled = True
            self.c.Open()
            for h in self.c.Hardware:
                t = h.HardwareType.ToString()
                if t == "Cpu":
                    self.cpu = h
                elif t == "Motherboard":
                    self.boards.append(h)
        except Exception:
            log.exception("LHM init failed")

    @staticmethod
    def _sensors(h):
        h.Update()
        yield from h.Sensors
        for sub in h.SubHardware:
            sub.Update()
            yield from sub.Sensors

    def read(self):
        out = {"cpu_temp": None, "cpu_power": None, "fans": []}
        if self.cpu:
            temps = {}
            for s in self._sensors(self.cpu):
                kind, v = s.SensorType.ToString(), s.Value
                if v is None:
                    continue
                if kind == "Temperature":
                    temps[s.Name] = float(v)
                elif kind == "Power" and s.Name == "CPU Package":
                    out["cpu_power"] = round(float(v), 1)
            for name in ("CPU Package", "Core Max", "Core Average"):
                if name in temps:
                    out["cpu_temp"] = round(temps[name], 1)
                    break
        for b in self.boards:
            for s in self._sensors(b):
                if s.SensorType.ToString() == "Fan" and s.Value and float(s.Value) > 0:
                    out["fans"].append({"name": s.Name, "rpm": float(s.Value)})
        return out


# --- PresentMon
def foreground_pid():
    u = ctypes.windll.user32
    pid = ctypes.c_ulong()
    u.GetWindowThreadProcessId(u.GetForegroundWindow(), ctypes.byref(pid))
    return pid.value


def is_steam_game(pid):
    try:
        return "\\steamapps\\common\\" in psutil.Process(pid).exe().lower()
    except (psutil.Error, OSError):
        return False


class Fps:
    def __init__(self):
        self.proc = None
        self.frames = {}  # pid -> deque[(t, ms, app)]
        self.steam = {}  # pid -> is it a Steam game?
        self.lock = threading.Lock()

    def start(self):
        if self.proc and self.proc.poll() is None:
            return
        if not PRESENTMON.exists():
            return
        self.proc = subprocess.Popen(
            [
                str(PRESENTMON),
                "--output_stdout",
                "--no_console_stats",
                "--v1_metrics",
                "--stop_existing_session",
                "--session_name",
                "TabletPanel",
                "--no_track_input",
                "--no_track_gpu",
            ],
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            creationflags=NO_WINDOW,
            text=True,
            errors="replace",
            bufsize=1,
        )
        threading.Thread(target=self._read, args=(self.proc,), daemon=True).start()
        log.info("presentmon started")

    def stop(self):
        if self.proc and self.proc.poll() is None:
            self.proc.terminate()
            try:
                self.proc.wait(5)
            except subprocess.TimeoutExpired:
                self.proc.kill()
            log.info("presentmon stopped")
        self.proc = None
        with self.lock:
            self.frames.clear()

    def _read(self, proc):
        cols = None
        for line in proc.stdout:
            parts = line.rstrip("\n").split(",")
            if cols is None:
                # PresentMon's versions write the names in different cases
                names = {name.strip().lower(): i for i, name in enumerate(parts)}
                if "application" in names:
                    try:
                        ia, ip, im = names["application"], names["processid"], names["msbetweenpresents"]
                    except KeyError:
                        log.error("presentmon: unknown columns: %s", line.strip())
                        return
                    cols = names
                continue
            try:
                app, pid, ms = parts[ia], int(parts[ip]), float(parts[im])
            except (ValueError, IndexError):
                continue
            if app.lower() in IGNORE or ms <= 0:
                continue
            now = time.time()
            with self.lock:
                dq = self.frames.setdefault(pid, deque())
                dq.append((now, ms, app))
                while dq and now - dq[0][0] > 10:
                    dq.popleft()

    def read(self):
        now = time.time()
        with self.lock:
            for pid in [p for p, dq in self.frames.items() if not dq or now - dq[-1][0] > 3]:
                del self.frames[pid]
                self.steam.pop(pid, None)
            if not self.frames:
                return None
            for p in self.frames:
                if p not in self.steam:
                    self.steam[p] = is_steam_game(p)
            # a Steam game wins over any other app
            pids = [p for p in self.frames if self.steam[p]] or list(self.frames)
            fg = foreground_pid()
            pid = fg if fg in pids else max(pids, key=lambda p: len(self.frames[p]))
            frames = list(self.frames[pid])
        last = [ms for t, ms, _ in frames if now - t <= 1.0]
        if not last:
            return None
        avg = sum(last) / len(last)
        all_ms = sorted(ms for _, ms, _ in frames)
        p99 = all_ms[min(len(all_ms) - 1, int(len(all_ms) * 0.99))] if len(all_ms) >= 30 else None
        app = frames[-1][2]
        return {
            "app": app[:-4] if app.lower().endswith(".exe") else app,
            "fps": round(1000 / avg, 1),
            "frametime": round(avg, 2),
            "low1": round(1000 / p99, 1) if p99 else None,
        }


def main():
    log.info("helper started (admin=%s)", bool(ctypes.windll.shell32.IsUserAnAdmin()))
    hw, fps = Hardware(), Fps()
    try:
        while True:
            try:
                hb = json.loads(HEARTBEAT.read_text())
            except Exception:
                hb = {"time": 0}
            if time.time() - hb.get("time", 0) > 20:
                break
            if hb.get("fps"):
                fps.start()
            else:
                fps.stop()
            data = {"time": time.time(), **hw.read(), "fps": fps.read() if fps.proc else None}
            tmp = OUT.with_suffix(".tmp")
            tmp.write_text(json.dumps(data))
            try:
                os.replace(tmp, OUT)
            except PermissionError:  # the server is reading it right now: the next one is a second away
                pass
            time.sleep(1)
    except Exception:
        log.exception("helper crashed")
    finally:
        fps.stop()
        log.info("helper exiting")


if __name__ == "__main__":
    main()
