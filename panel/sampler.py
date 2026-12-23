"""Collects everything the page shows, once a second, while a screen is watching."""

import json
import threading
import time

import psutil

from panel import procmem
from panel.alerts import ALERTS
from panel.audio import MIXER, OUTPUTS, audio, audio_state
from panel.config import log
from panel.display import BRIGHT, nightlight_on
from panel.events import EVENTS
from panel.hardware import SENSOR, CpuClock, Gpu
from panel.lights import LIGHTS
from panel.lyrics import LYRICS
from panel.media import NOTES, NOW
from panel.onair import ONAIR
from panel.photos import PHOTOS
from panel.power import PLAN, POWER
from panel.weather import CALENDAR, WEATHER


class Sampler:
    """Samples once a second, but only while a tablet is actually watching."""

    def __init__(self):
        self.clock = CpuClock()
        self.gpu = Gpu()
        self.last_poll = 0.0
        self.game_at = 0.0  # last time any screen showed the Gaming page
        self.seen = {}  # page -> last time any screen showed it (only gather what's being looked at)
        self.wake = threading.Event()
        self.data = {}
        self.lock = threading.Lock()
        self._prev = None
        self._top_at = 0.0
        self._top = []
        self._slow_at = 0.0
        threading.Thread(target=self._loop, daemon=True).start()

    def touch(self, page=None):
        self.last_poll = time.time()
        if page:
            if time.time() - self.seen.get(page, 0) > 8:
                self.wake.set()  # newly opened page: collect its data now, not in a second
            self.seen[page] = time.time()
        if page == "game":
            self.game_at = time.time()

    def wants(self, *pages):
        now = time.time()
        return any(now - self.seen.get(p, 0) < 8 for p in pages)

    NOT_APPS = {"Memory Compression", "System", "System Idle", "Registry", "Secure System", "Idle"}

    def _top_apps(self):
        groups = {}
        for _pid, name, mem in procmem.snapshot():  # one syscall, ~3 ms (psutil took ~400 ms)
            if name in self.NOT_APPS:
                continue
            key = name[:-4] if name.lower().endswith(".exe") else name
            groups[key] = groups.get(key, 0) + mem
        top = sorted(groups.items(), key=lambda kv: kv[1], reverse=True)[:6]
        return [{"name": n, "mb": round(b / 2**20)} for n, b in top]

    def _loop(self):
        psutil.cpu_percent(percpu=True)
        while True:
            self.wake.wait(1)
            self.wake.clear()
            if time.time() - self.last_poll > 15:
                self._prev = None  # idle: reset rate baselines
                continue
            try:
                self._sample()
            except Exception:
                log.exception("sample failed")

    def _sample(self):
        now = time.time()
        net, dio = psutil.net_io_counters(), psutil.disk_io_counters()
        rates = {"down": 0, "up": 0, "read": 0, "write": 0}
        if self._prev:
            t0, n0, d0 = self._prev
            dt = max(now - t0, 0.001)
            rates = {
                "down": (net.bytes_recv - n0.bytes_recv) / dt,
                "up": (net.bytes_sent - n0.bytes_sent) / dt,
                "read": (dio.read_bytes - d0.read_bytes) / dt,
                "write": (dio.write_bytes - d0.write_bytes) / dt,
            }
        self._prev = (now, net, dio)

        if now - self._top_at > 3 and self.wants("dash"):
            self._top, self._top_at = self._top_apps(), now

        SENSOR.heartbeat(now - self.game_at < 5)
        cores = psutil.cpu_percent(percpu=True)
        vm = psutil.virtual_memory()
        du = psutil.disk_usage("C:\\")
        bat = psutil.sensors_battery()
        data = {
            "time": now,
            "uptime": now - psutil.boot_time(),
            "cpu": {"load": round(sum(cores) / len(cores), 1), "cores": cores, "ghz": self.clock.read_ghz()},
            "ram": {"total": vm.total, "used": vm.total - vm.available, "available": vm.available},
            "gpu": self.gpu.read(),
            "net": {"down": rates["down"], "up": rates["up"]},
            "disk": {"free": du.free, "total": du.total, "read": rates["read"], "write": rates["write"]},
            "battery": {"percent": bat.percent, "plugged": bat.power_plugged} if bat else None,
            "top": self._top,
            "media": self._media(),
            "plan": PLAN.get() if self.wants("game") else self.data.get("plan"),
            "weather": WEATHER.get(),
            "calendar": CALENDAR.get(),
            "sensors": SENSOR.read() if self.wants("dash", "game") else self.data.get("sensors"),
            "lights_auto": LIGHTS.auto_state(),
            "notes": NOTES.get(),
        }
        # when nobody looks at the media page, still refresh it now and then so it is ready
        media_page = self.wants("media") or now - self._slow_at > 20
        data["outputs"] = OUTPUTS.get() if media_page else self.data.get("outputs")
        data["mixer"] = MIXER.get() if media_page else self.data.get("mixer")
        data["brightness"] = BRIGHT.get() if media_page else self.data.get("brightness")
        data["nightlight"] = nightlight_on() if media_page else self.data.get("nightlight")
        data["lights"] = LIGHTS.get() if self.wants("lights") or media_page else self.data.get("lights")
        if media_page:
            self._slow_at = now
        try:
            data["audio"] = audio(audio_state)
        except Exception:
            data["audio"] = None
        data["photos"] = PHOTOS.info()
        try:
            data["alerts"] = ALERTS.compute(data)
        except Exception:
            log.exception("alerts failed")
            data["alerts"] = []
        with self.lock:
            self.data = data
        EVENTS.update(self._signature(data))

    @staticmethod
    def _signature(data):
        """Everything worth an instant refresh of the page, as one string that can be compared."""
        media, notes, on_air = data["media"] or {}, data["notes"] or [], ONAIR.state()
        lyrics = media.get("lyrics") or {}
        parts = [
            [
                media.get("title"),
                media.get("artist"),
                media.get("playing"),
                media.get("art"),
                lyrics.get("state"),
            ],
            notes[0].get("time") if notes else None,
            [alert.get("id") for alert in data["alerts"]],
            data["audio"],
            [(app["key"], app["level"], app["muted"]) for app in data["mixer"] or []],
            data["outputs"],
            [on_air["on"], on_air["mic"], on_air["cam"]],
            POWER["kind"],
            data["nightlight"],
        ]
        return json.dumps(parts, default=str)

    @staticmethod
    def _media():
        m = NOW.read()
        if m:
            m["lyrics"] = LYRICS.for_media(m)
        return m

    def get(self, page=None):
        self.touch(page)
        with self.lock:
            return dict(self.data)


SAMPLER = Sampler()
