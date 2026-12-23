"""On air: the mic or camera is in use, so the panel shows a badge and a light turns red."""

import time
import winreg
from pathlib import Path

import psutil

from panel.audio import MIX_NAMES, audio, capture_apps
from panel.config import CFG, log, save_config
from panel.lights import LIGHTS
from yeelight import PROPS


class OnAir:
    """Windows records each app's mic/camera use (Settings > Privacy shows the same thing): an entry whose
    LastUsedTimeStop is 0 is in use right now. Entries a crash left behind are skipped: they must date from
    this boot, and the app (if it's a normal .exe) must still be running."""

    CAPS = {"mic": "microphone", "cam": "webcam"}
    RED = 0xFF2A1A  # a warm studio red, easier on the eyes than pure 0xFF0000
    NAMES = {
        "windowscamera": "Camera",
        "msedge": "Edge",
        "ms-teams": "Teams",
        "msteams": "Teams",
        "atmgr": "Webex",
        "qtwebengineprocess": "Viber",
        "obs64": "OBS",
        "zoom": "Zoom",
        "discord": "Discord",
        "chrome": "Chrome",
        "firefox": "Firefox",
        "soundrecorder": "Sound Recorder",
        "whatsapp": "WhatsApp",
        "telegram": "Telegram",
    }

    def __init__(self):
        self.on, self.since, self.now = False, 0.0, {"mic": [], "cam": []}
        self.lit, self.saved, self.test_until = False, {}, 0.0
        self._exes = (0.0, set())
        self.boot = (
            psutil.boot_time()
        )  # the watcher thread starts in main(): only the real server drives lights

    @staticmethod
    def cfg():
        c = CFG.setdefault("onair", {})
        for k, v in {"light": True, "bulb": "all", "mic": True, "cam": True, "ignore": []}.items():
            c.setdefault(k, v)
        return c

    def _running(self):
        t, s = self._exes
        if time.time() - t > 5:
            s = {(p.info.get("exe") or "").lower() for p in psutil.process_iter(["exe"])}
            self._exes = (time.time(), s)
        return s

    def _scan(self, cap):
        out = set()

        def walk(path, nonpackaged):
            try:
                key = winreg.OpenKey(winreg.HKEY_CURRENT_USER, path)
            except OSError:
                return
            with key:
                i = 0
                while True:
                    try:
                        name = winreg.EnumKey(key, i)
                    except OSError:
                        break
                    i += 1
                    if name == "NonPackaged":
                        walk(path + "\\NonPackaged", True)
                        continue
                    try:
                        with winreg.OpenKey(key, name) as sk:
                            stop = winreg.QueryValueEx(sk, "LastUsedTimeStop")[0]
                            start = winreg.QueryValueEx(sk, "LastUsedTimeStart")[0]
                    except OSError:
                        continue
                    if stop or not start or start / 1e7 - 11644473600 < self.boot:  # FILETIME -> unix
                        continue
                    if nonpackaged:
                        exe = name.replace("#", "\\")
                        if exe.lower() not in self._running():
                            continue
                        label = Path(exe).stem
                    else:
                        label = name.split("_")[0].split(".")[-1]
                    out.add(self.NAMES.get(label.lower(), label))

        walk(rf"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\{cap}", False)
        return sorted(out)

    def _targets(self, c):
        return list(LIGHTS.devs) if c["bulb"] not in LIGHTS.devs else [c["bulb"]]

    def _light_on(self, c):
        self.lit = True
        for ip in self._targets(c):
            try:
                dev = LIGHTS.devs[ip]
                p = dict(zip(PROPS, dev.call("get_prop", PROPS)))
                if p.get("power") != "on":
                    continue  # a light that's off stays off (no red surprise at night)
                self.saved[ip] = p
                dev.call("set_rgb", [self.RED, "smooth", 600])
            except Exception as e:
                log.warning("on-air light %s failed: %r", ip, e)
        LIGHTS.state_at = 0

    def _light_off(self):
        for ip, p in list(self.saved.items()):
            try:
                dev = LIGHTS.devs[ip]
                cur = dict(zip(PROPS, dev.call("get_prop", PROPS)))
                if (
                    cur.get("power") != "on"
                    or cur.get("color_mode") != "1"
                    or int(cur.get("rgb") or 0) != self.RED
                ):
                    continue  # changed by hand during the call: leave it as it is now
                if p.get("color_mode") == "1":
                    dev.call("set_rgb", [int(p["rgb"]), "smooth", 800])
                else:
                    dev.call("set_ct_abx", [int(p.get("ct") or 2700), "smooth", 800])
            except Exception as e:
                log.warning("on-air restore %s failed: %r", ip, e)
        self.saved.clear()
        self.lit = False
        LIGHTS.state_at = 0

    def loop(self):
        while True:
            try:
                c = self.cfg()
                ign = {x.lower() for x in c["ignore"]}
                try:
                    mic = {
                        self.NAMES.get(k, MIX_NAMES.get(k, k[:1].upper() + k[1:]))
                        for k in audio(capture_apps)
                    }
                except Exception:
                    mic = set()
                mic |= set(self._scan("microphone"))
                now = {
                    "mic": sorted(a for a in mic if a.lower() not in ign),
                    "cam": [a for a in self._scan("webcam") if a.lower() not in ign],
                }
                on = bool((c["mic"] and now["mic"]) or (c["cam"] and now["cam"]))
                if on != self.on:
                    log.info("on air: %s", now if on else "off")
                    self.since = time.time() if on else 0.0
                self.on, self.now = on, now
                want = (on or time.time() < self.test_until) and c["light"] and not LIGHTS._syncing()
                if want and not self.lit:
                    self._light_on(c)
                elif not want and self.lit:
                    self._light_off()
            except Exception:
                log.exception("on-air check failed")
            time.sleep(1.0)

    def set(self, b):
        c = self.cfg()
        if b.get("test"):
            self.test_until = time.time() + 5
            return
        relight = self.lit and ("bulb" in b or b.get("light") is False)
        for k in ("light", "mic", "cam"):
            if k in b:
                c[k] = bool(b[k])
        if "bulb" in b:
            c["bulb"] = b["bulb"] if b["bulb"] in LIGHTS.devs else "all"
        if "ignore" in b:
            c["ignore"] = [str(x)[:60] for x in b["ignore"]][:30]
        save_config()
        if relight:
            self._light_off()  # the loop lights the new choice within a second

    def state(self):
        return {
            "on": self.on,
            "mic": self.now["mic"],
            "cam": self.now["cam"],
            "secs": int(time.time() - self.since) if self.on else 0,
        }


ONAIR = OnAir()
