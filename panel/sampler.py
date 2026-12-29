"""Collects everything the page shows, once a second, while a screen is watching."""

import json
import threading
import time

import psutil

from panel import control_center, procmem
from panel.alerts import ALERTS
from panel.audio import MIXER, OUTPUTS, audio, audio_state
from panel.config import log
from panel.discord import DISCORD
from panel.display import BRIGHT, nightlight_on
from panel.events import EVENTS
from panel.hardware import SENSOR, CpuClock, Gpu
from panel.lights import LIGHTS
from panel.lyrics import LYRICS
from panel.media import NOTES, NOW
from panel.onair import ONAIR
from panel.photos import PHOTOS
from panel.power import PLAN, POWER
from panel.steam import STEAM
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
        self._failing = set()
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

    def _get(self, key, source):
        """Reads one source. When it fails, its last value stays and the others go on; the log says it once."""
        try:
            value = source()
        except Exception:
            if key not in self._failing:
                self._failing.add(key)
                log.exception("sample: %s failed", key)
            return self.data.get(key)
        if key in self._failing:
            self._failing.discard(key)
            log.info("sample: %s works again", key)
        return value

    def _rates(self):
        """Bytes per second since the last sample: network and disk."""
        now, net, disk = time.time(), psutil.net_io_counters(), psutil.disk_io_counters()
        before, self._prev = self._prev, (now, net, disk)
        if not before:
            return None
        then, net0, disk0 = before
        dt = max(now - then, 0.001)
        return {
            "down": (net.bytes_recv - net0.bytes_recv) / dt,
            "up": (net.bytes_sent - net0.bytes_sent) / dt,
            "read": (disk.read_bytes - disk0.read_bytes) / dt,
            "write": (disk.write_bytes - disk0.write_bytes) / dt,
        }

    def _cpu(self):
        cores = psutil.cpu_percent(percpu=True)
        return {"load": round(sum(cores) / len(cores), 1), "cores": cores, "ghz": self.clock.read_ghz()}

    @staticmethod
    def _ram():
        vm = psutil.virtual_memory()
        return {"total": vm.total, "used": vm.total - vm.available, "available": vm.available}

    @staticmethod
    def _battery():
        bat = psutil.sensors_battery()
        return {"percent": bat.percent, "plugged": bat.power_plugged} if bat else None

    def _sample(self):
        now, get = time.time(), self._get
        rates = get("rates", self._rates) or {"down": 0, "up": 0, "read": 0, "write": 0}

        def disk():
            du = psutil.disk_usage("C:\\")
            return {"free": du.free, "total": du.total, "read": rates["read"], "write": rates["write"]}

        if now - self._top_at > 3 and self.wants("dash"):
            self._top, self._top_at = get("top", self._top_apps) or [], now
        # FPS for the Gaming page, and on any page while a Steam game runs
        get("heartbeat", lambda: SENSOR.heartbeat(now - self.game_at < 5 or bool(STEAM.running())))

        data = {
            "time": now,
            "uptime": now - psutil.boot_time(),
            "cpu": get("cpu", self._cpu),
            "ram": get("ram", self._ram),
            "gpu": get("gpu", self.gpu.read),
            "net": {"down": rates["down"], "up": rates["up"]},
            "disk": get("disk", disk),
            "battery": get("battery", self._battery),
            "top": self._top,
            "media": get("media", self._media),
            "weather": get("weather", WEATHER.get),
            "calendar": get("calendar", CALENDAR.get),
            "lights_auto": get("lights_auto", LIGHTS.auto_state),
            "notes": get("notes", NOTES.get),
            "photos": get("photos", PHOTOS.info),
            "discord": get("discord", DISCORD.summary),
            "steam": get("steam", STEAM.state),
        }
        # when nobody looks at the media page, still refresh it now and then so it is ready
        media_page = self.wants("media") or now - self._slow_at > 20
        if media_page:
            self._slow_at = now
        for key, source, wanted in (
            ("plan", PLAN.get, self.wants("game")),
            ("ccmode", control_center.state, self.wants("game")),
            ("sensors", SENSOR.read, self.wants("dash", "game")),
            ("outputs", OUTPUTS.get, media_page),
            ("mixer", MIXER.get, media_page),
            ("brightness", BRIGHT.get, media_page),
            ("nightlight", nightlight_on, media_page),
            ("lights", LIGHTS.get, media_page or self.wants("lights")),
        ):
            data[key] = get(key, source) if wanted else self.data.get(key)
        try:
            data["audio"] = audio(audio_state)
        except Exception:
            data["audio"] = None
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
        discord, mode = data["discord"] or {}, data["ccmode"] or {}
        game = (data["steam"] or {}).get("now") or {}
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
            [mode.get("mode"), mode.get("asking")],
            game.get("id"),
            [discord.get(k) for k in ("status", "call", "mute", "deaf")],
            (discord.get("msg") or {}).get("id"),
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
