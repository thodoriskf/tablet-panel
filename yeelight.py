"""Local control of Xiaomi / Yeelight bulbs over the miIO protocol (UDP 54321): no cloud at runtime.

Bulbs and their tokens are listed in config.json under "xiaomi_lights":
    {"192.168.1.50": {"token": "<32 hex>", "name": "Ceiling"}, ...}
The address written there is also the bulb's name tag in the page, the zones and other settings, so it never
changes. When the router gives a bulb a new address, the bulb is found again by its token, and the new
address is kept next to the token as "addr".
Tokens come once from the Mi Home account (Xiaomi-cloud-tokens-extractor). Yeelight-made bulbs
(model yeelink.light.*) accept the Yeelight command set (get_prop, set_power, set_bright, ...) over miIO.

Automation:
  * screen sync   - lights follow the monitor; each bulb can watch its own part of the screen
  * music sync    - lights pulse with the PC's sound, coloured from the album cover
  * intensity     - Subtle / Moderate / High / Intense: how fast and how far the lights move
  * auto warmth   - colour temperature follows the sun
  * sleep fade    - fade to off over N minutes (runs on the bulbs themselves)
  * wake-up       - sunrise fade-in before an alarm time
"""

import hashlib
import json
import logging
import math
import socket
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta

from cryptography.hazmat.primitives import padding
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes

log = logging.getLogger("panel")
PORT = 54321
HELLO = bytes.fromhex("21310020" + "ff" * 28)  # every miIO device answers this, without a token
PROPS = ["power", "bright", "ct", "rgb", "color_mode"]

SCENES = {  # name -> (bright, kelvin)
    "bright": (100, 5000),
    "relax": (60, 2700),
    "movie": (15, 2200),
    "night": (1, 1700),
}

# How the lights move in sync modes. col/bri: smoothing time constants (s); dyn: how much of the brightness
# range follows the content (the rest stays steady); sat: colour strength; beats: music beats per colour
# change; fade: music colour transition (ms).
INTENSITY = {
    "subtle": {"col": 1.6, "bri": 3.5, "dyn": 0.25, "sat": 0.70, "beats": 8, "fade": 1500},
    "moderate": {"col": 0.8, "bri": 1.8, "dyn": 0.50, "sat": 0.82, "beats": 4, "fade": 600},
    "high": {"col": 0.4, "bri": 0.8, "dyn": 0.75, "sat": 0.90, "beats": 2, "fade": 250},
    "intense": {"col": 0.15, "bri": 0.3, "dyn": 0.95, "sat": 1.00, "beats": 1, "fade": 120},
}
ZONES = ("all", "left", "right", "top", "bottom")
PARTY = [0xFF3B30, 0xFF9500, 0xFFD60A, 0x30D158, 0x64D2FF, 0x0A84FF, 0xBF5AF2, 0xFF375F]


def _rgb_dist(a, b):
    return sum(abs(((a >> sh) & 255) - ((b >> sh) & 255)) for sh in (16, 8, 0))


def _md5(b):
    return hashlib.md5(b).digest()


def _alpha(tau, dt):
    """Exponential smoothing factor for a time constant, independent of the tick rate."""
    return 1.0 - math.exp(-dt / max(tau, 1e-3))


def own_address(towards):
    """The address of this device on the network that leads to another one."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
        probe.connect((towards, 1))  # UDP: nothing is sent
        return probe.getsockname()[0]


def nearby(address):
    """Addresses on the same home network where a miIO device answers a hello.

    First a broadcast. Then, only if the caller keeps asking, every address one by one, because some
    networks swallow broadcasts.
    """
    network = own_address(address).rsplit(".", 1)[0]
    seen = set()
    for targets in ([f"{network}.255"] * 3, [f"{network}.{n}" for n in range(1, 255)]):
        found = []
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
            s.settimeout(0.2)
            for i, target in enumerate(targets):
                try:
                    s.sendto(HELLO, (target, PORT))
                except OSError:
                    pass
                if i % 32 == 31:
                    time.sleep(0.05)  # not all at once
            end = time.time() + 1.5
            while time.time() < end:
                try:
                    data, sender = s.recvfrom(1024)
                except socket.timeout:
                    continue
                except OSError:  # Windows: "nobody there" from one of the addresses
                    time.sleep(0.002)
                    continue
                if data[:2] == b"\x21\x31" and sender[0] not in seen:
                    seen.add(sender[0])
                    found.append(sender[0])
        yield from found


class Miio:
    """One bulb. Thread-safe; re-handshakes when the session goes stale."""

    def __init__(self, ip, token_hex):
        self.ip = ip
        self.token = bytes.fromhex(token_hex)
        self.key = _md5(self.token)
        self.iv = _md5(self.key + self.token)
        self.did, self.stamp, self.stamp_at = None, 0, 0.0
        self.msg_id = int(time.time()) % 10000
        self.lock = threading.Lock()

    def _crypt(self, data, enc):
        c = Cipher(algorithms.AES(self.key), modes.CBC(self.iv))
        if enc:
            p = padding.PKCS7(128).padder()
            e = c.encryptor()
            return e.update(p.update(data) + p.finalize()) + e.finalize()
        d = c.decryptor()
        u = padding.PKCS7(128).unpadder()
        return u.update(d.update(data) + d.finalize()) + u.finalize()

    def _sock(self, timeout):
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.settimeout(timeout)
        return s

    def _handshake(self):
        s = self._sock(1.5)
        try:
            s.sendto(HELLO, (self.ip, PORT))
            data, _ = s.recvfrom(1024)
        finally:
            s.close()
        self.did = data[8:12]
        self.stamp = int.from_bytes(data[12:16], "big")
        self.stamp_at = time.time()

    def answers_at(self, address):
        """Is this very bulb at that address? Only the bulb with our token can give a readable answer."""
        try:
            return bool(Miio(address, self.token.hex()).call("get_prop", ["power"], timeout=1.0))
        except Exception:
            return False

    def move(self, address):
        with self.lock:
            self.ip, self.did = address, None

    def call(self, method, params=None, timeout=2.0):
        with self.lock:
            for attempt in range(2):
                if self.did is None or time.time() - self.stamp_at > 60:
                    self._handshake()
                self.msg_id = self.msg_id % 9999 + 1
                payload = json.dumps({"id": self.msg_id, "method": method, "params": params or []}).encode()
                enc = self._crypt(payload, True)
                stamp = self.stamp + int(time.time() - self.stamp_at) + 1
                header = (
                    b"\x21\x31"
                    + (32 + len(enc)).to_bytes(2, "big")
                    + b"\x00" * 4
                    + self.did
                    + stamp.to_bytes(4, "big")
                )
                packet = header + _md5(header + self.token + enc) + enc
                s = self._sock(timeout)
                try:
                    s.sendto(packet, (self.ip, PORT))
                    end = time.time() + timeout
                    while time.time() < end:
                        data, _ = s.recvfrom(4096)
                        if len(data) <= 32:
                            continue
                        try:
                            msg = json.loads(self._crypt(data[32:], False).rstrip(b"\x00"))
                        except ValueError:  # a garbled packet: the real answer may still come
                            continue
                        if msg.get("id") != self.msg_id:
                            continue
                        if "error" in msg:
                            raise RuntimeError(msg["error"].get("message", "bulb error"))
                        return msg.get("result")
                except socket.timeout:
                    self.did = None  # force a new handshake and retry once
                    if attempt:
                        raise TimeoutError(f"no reply from {self.ip}")
                finally:
                    s.close()
            raise TimeoutError(f"no reply from {self.ip}")


class Lights:
    SYNC_HZ = 12

    def __init__(self, cfg, sun=None, save=None, meter=None, palette=None):
        self.cfg, self.sun, self.save = cfg, sun or (lambda: None), save or (lambda: None)
        self.meter, self.palette = meter, palette  # PC only: sound level 0..1, album-cover colours
        a = cfg.setdefault("lights_auto", {})
        for k, v in {
            "screen_sync": False,
            "music_sync": False,
            "warmth": False,
            "day_k": 5000,
            "evening_k": 2700,
            "night_k": 2000,
            "bedtime": "23:30",
            "sync_max": 60,
            "sync_mode": "moderate",
            "zones": {},
            "wake": {"on": False, "time": "07:30", "mins": 30},
            "plan_at": 0,
            "alarm_plan": [[10, 10], [15, 50], [20, 100]],
        }.items():  # [minute, brightness %]: low, medium, high
            a.setdefault(k, v)
        a.pop("alarm_mins", None), a.pop("alarm_at", None)  # the one time it had before
        self.manual_at = {}  # ip -> time of last manual change (auto warmth backs off for 45 min)
        self.auto_set = {}  # ip -> kelvin auto warmth last set
        self.pre_sync = {}  # ip -> props before a sync mode started
        self.devs = {
            ip: Miio(v.get("addr") or ip, v["token"]) for ip, v in (cfg.get("xiaomi_lights") or {}).items()
        }
        self._search_at, self._searches, self._searching = 0.0, 0, False
        self.state = {}
        self.lock = threading.Lock()
        self.switching = threading.Lock()  # one start or stop of a sync at a time
        self.state_at = 0.0
        self.busy = False
        self.pool = ThreadPoolExecutor(max_workers=4)
        self._music = {}
        self._live, self._live_opening, self._live_at, self._live_id = {}, False, 0.0, 0
        self._live_pending, self._live_step_at = {}, 0.0
        self._slow_at = {}
        self._warmth_logged = {}  # ip -> when the log last said that auto warmth failed
        self._pending = {}
        self._pre_sleep = {}
        self._sync = {}
        self.sleep_until = 0.0
        self._wake_done = None
        threading.Thread(target=self._auto_loop, daemon=True).start()

    # --- automation settings
    def _syncing(self):
        a = self.cfg["lights_auto"]
        return a["screen_sync"] or a["music_sync"]

    def auto_state(self):
        a = self.cfg["lights_auto"]
        left = max(0, int(self.sleep_until - time.time()))
        return {
            "screen_sync": a["screen_sync"],
            "music_sync": a["music_sync"],
            "sync_mode": a["sync_mode"],
            "warmth": a["warmth"],
            "target_k": self.target_k(),
            "sync_max": int(a["sync_max"]),
            "fast": bool(self._music) and self._syncing(),
            "zones": dict(a["zones"]),
            "sleep_left": left,
            "wake": dict(a["wake"]),
            "bedtime": a.get("bedtime", "23:30"),
            "scenes": self.scenes(),
            "day_k": a["day_k"],
            "evening_k": a["evening_k"],
            "night_k": a["night_k"],
            "alarm_plan": [list(x) for x in a["alarm_plan"]],
            "plan_at": a["plan_at"],
        }

    # --- preferences (the panel's Settings sheet)
    def scenes(self):
        """name -> [brightness %, kelvin]: the defaults, or what was chosen in Settings."""
        own = self.cfg.get("scenes") or {}
        return {k: list(own.get(k, v)) for k, v in SCENES.items()}

    def set_prefs(self, b):
        a = self.cfg["lights_auto"]
        kel = lambda v: max(1700, min(6500, int(v)))
        for name, v in (b.get("scenes") or {}).items():
            if name in SCENES:
                self.cfg.setdefault("scenes", {})[name] = [max(1, min(100, int(v[0]))), kel(v[1])]
        for k in ("day_k", "evening_k", "night_k"):
            if b.get(k) is not None:
                a[k] = kel(b[k])
        if b.get("bedtime"):
            hh, mm = map(int, str(b["bedtime"]).split(":"))
            a["bedtime"] = f"{hh % 24:02d}:{mm % 60:02d}"
        if b.get("alarm_plan") is not None:
            at, plan = 0, []
            for m, level in b["alarm_plan"]:
                at = max(at, min(45, int(m)))  # in order, and done before auto warmth may take over again
                plan.append([at, max(1, min(100, int(level)))])
            if len(plan) != 3:
                raise ValueError("the alarm light has three steps")
            a["alarm_plan"] = plan
            a["plan_at"] = min(
                time.time(), float(b.get("plan_at") or time.time())
            )  # when it was chosen: PC and tablet compare
        if b.get("reset_scenes"):
            self.cfg.pop("scenes", None)
        self.save()
        if a["warmth"]:
            self._warmth_tick(force=True)  # new temperatures apply now, not in 20 s

    def set_auto(
        self,
        screen_sync=None,
        warmth=None,
        sync_max=None,
        music_sync=None,
        sync_mode=None,
        zone=None,
        wake=None,
    ):
        a = self.cfg["lights_auto"]
        if sync_max is not None:
            a["sync_max"] = max(5, min(100, int(sync_max)))
        if sync_mode in INTENSITY:
            a["sync_mode"] = sync_mode
        if zone:
            ip, z = zone
            if ip in self.devs and z in ZONES:
                a["zones"][ip] = z
        if wake:
            w = a["wake"]
            if "on" in wake:
                w["on"] = bool(wake["on"])
            if wake.get("time"):
                hh, mm = map(int, str(wake["time"]).split(":"))
                w["time"] = f"{hh % 24:02d}:{mm % 60:02d}"
            if wake.get("mins"):
                w["mins"] = max(5, min(60, int(wake["mins"])))
            self._wake_done = None
        if screen_sync is not None or music_sync is not None:
            with self.switching:  # a second "off" returns only once the first has put the lights back
                want_s = a["screen_sync"] if screen_sync is None else bool(screen_sync)
                want_m = a["music_sync"] if music_sync is None else bool(music_sync)
                if screen_sync:
                    want_m = False  # one sync mode at a time
                if music_sync:
                    want_s = False
                was, now_on = self._syncing(), want_s or want_m
                if now_on and not was:
                    self._sync_start()  # connections ready before the loop starts streaming
                elif was and not now_on:
                    a["screen_sync"] = a["music_sync"] = False  # stop the loop first, then restore the bulbs
                    time.sleep(0.25)
                    self._sync_stop()
                if (want_s, want_m) != (a["screen_sync"], a["music_sync"]):
                    self._sync = {}
                a["screen_sync"], a["music_sync"] = want_s, want_m
        if warmth is not None:
            a["warmth"] = warmth
            if warmth:
                self.manual_at.clear()
                self.auto_set.clear()
                self._warmth_tick(force=True)
        self.save()

    # --- auto warmth
    def target_k(self, now=None):
        a = self.cfg["lights_auto"]
        now = now or datetime.now()
        w = self.sun() or {}
        try:
            rise, set_ = datetime.fromisoformat(w["sunrise"]), datetime.fromisoformat(w["sunset"])
        except Exception:
            rise, set_ = now.replace(hour=7, minute=30), now.replace(hour=17, minute=30)
        rise, set_ = rise.replace(year=now.year, month=now.month, day=now.day), set_.replace(
            year=now.year, month=now.month, day=now.day
        )
        hh, mm = map(int, a["bedtime"].split(":"))
        bed = now.replace(hour=hh, minute=mm, second=0, microsecond=0)
        if bed < set_ + timedelta(hours=1):
            bed += timedelta(days=1)
        day, eve, night = a["day_k"], a["evening_k"], a["night_k"]
        h = timedelta(hours=1)

        def lerp(t0, t1, k0, k1):
            f = min(1, max(0, (now - t0) / (t1 - t0)))
            return k0 + (k1 - k0) * f

        if now < rise:
            k = night
        elif now < rise + h:
            k = lerp(rise, rise + h, night, day)
        elif now < set_ - h:
            k = day
        elif now < set_ + h:
            k = lerp(set_ - h, set_ + h, day, eve)
        elif now < bed:
            k = lerp(set_ + h, bed, eve, night)
        else:
            k = night
        return int(round(k / 50) * 50)

    def _warmth_tick(self, force=False, only=None):
        """only: the bulbs that just answered a command. Without it, a bulb known to be unreachable is skipped,
        because waiting for it holds up the others. After a minute without news, all of them are tried."""
        a = self.cfg["lights_auto"]
        if not a["warmth"] or self._syncing() or self.sleep_until > time.time():
            return
        k = self.target_k()
        if only is None:
            only = self._alive() if time.time() - self.state_at < 60 else list(self.devs)
        for ip, dev in self.devs.items():
            if ip not in only:
                continue
            if time.time() - self.manual_at.get(ip, 0) < 45 * 60:
                continue
            try:
                p = dict(zip(PROPS, dev.call("get_prop", PROPS)))
                if p["power"] != "on" or p["color_mode"] != "2":
                    continue
                cur = int(p["ct"])
                last = self.auto_set.get(ip)
                if not force and last and abs(cur - last) > 150:  # someone changed it elsewhere: back off
                    self.manual_at[ip] = time.time()
                    self.auto_set.pop(ip, None)
                    continue
                if abs(cur - k) >= 100 or force:
                    dev.call("set_ct_abx", [k, "smooth", 2000 if force else 30000])
                    self.auto_set[ip] = k
            except Exception as e:
                if time.time() - self._warmth_logged.get(ip, 0) > 3600:  # it tries again every 20 s
                    self._warmth_logged[ip] = time.time()
                    log.warning("auto warmth failed for %s: %r", ip, e)

    # --- sleep fade + wake-up (the bulbs run the fade themselves, so nothing has to stay awake)
    def sleep(self, ip, minutes):
        minutes = int(minutes)
        targets = [t for t in self._targets(ip) if t in self._alive()] or self._targets(ip)
        if minutes <= 0:
            # cancel: put each light back as it was. (stop_cf would run the flow's end action = switch OFF)
            self.sleep_until = 0
            for t in targets:
                p = self._pre_sleep.pop(t, None)
                if not p:
                    continue
                try:
                    if p.get("color_mode") == "1":
                        self.devs[t].call("set_scene", ["color", int(p["rgb"]), int(p["bright"])])
                    else:
                        self.devs[t].call("set_scene", ["ct", int(p.get("ct") or 2700), int(p["bright"])])
                except Exception as e:
                    log.warning("cancel sleep failed for %s: %r", t, e)
            self.state_at = 0
            return
        self._manual(ip)

        def fade(t):
            p = dict(zip(PROPS, self.devs[t].call("get_prop", PROPS)))
            if p["power"] != "on":
                return False
            self._pre_sleep[t] = p
            # one colour-flow step: glide to 2000 K / 1 % over the period, then switch off (action 2)
            self.devs[t].call("start_cf", [1, 2, f"{minutes * 60000},2,2000,1"])
            return True

        futs = [self.pool.submit(fade, t) for t in targets]
        errs = [e for e in (f.exception() for f in futs) if e]
        if not any(not f.exception() and f.result() for f in futs):  # nothing fades: no countdown either
            raise errs[0] if errs else RuntimeError("the lights are already off")
        self.sleep_until = time.time() + minutes * 60
        self.state_at = 0

    def _wake_tick(self):
        w = self.cfg["lights_auto"]["wake"]
        if not w.get("on") or not self.devs:
            return
        now = datetime.now()
        hh, mm = map(int, w["time"].split(":"))
        mins = int(w.get("mins", 30))
        at = now.replace(hour=hh, minute=mm, second=0, microsecond=0)
        start = at - timedelta(minutes=mins)
        if start > now:  # alarm before midnight-crossing start
            start -= timedelta(days=1)
            at -= timedelta(days=1)
        if not (start <= now < start + timedelta(minutes=3)) or self._wake_done == start:
            return
        self._wake_done = start
        if self._syncing():
            return
        log.info("wake-up light: %d min sunrise to %s", mins, w["time"])
        self.sleep_until = 0
        for ip, dev in self.devs.items():
            self.manual_at[ip] = time.time()
            try:
                dev.call("set_scene", ["ct", 1700, 1])
                dev.call("start_cf", [1, 1, f"{mins * 60000},2,4000,100"])  # sunrise, then stay on
            except Exception as e:
                log.warning("wake-up failed for %s: %r", ip, e)

    def wake_now(self, quick=False):
        """The phone's alarm is ringing: both lights rise from nothing to low, medium and high as planned, and stay on.
        The bulbs run the whole plan by themselves. quick: a preview, seconds instead of minutes.
        A light that is already on never gets dimmer. One light that doesn't answer never stops the other."""
        if self._syncing() or not self.devs:
            return
        plan = [tuple(x) for x in self.cfg["lights_auto"]["alarm_plan"]]
        log.info(
            "alarm light%s: %s",
            " (preview)" if quick else "",
            ", ".join(f"{level}% at {m} min" for m, level in plan),
        )
        self._cancel_sleep()
        self._manual("all")

        def one(ip):
            for last in (False, False, True):  # a packet can get lost, and this one matters
                try:
                    p = dict(zip(PROPS, self.devs[ip].call("get_prop", PROPS)))
                    now = int(p.get("bright") or 1) if p.get("power") == "on" else 1
                    if p.get("power") != "on":
                        self.devs[ip].call("set_scene", ["ct", 1700, 1])
                    steps, before = [], 0
                    for (m, level), k in zip(
                        plan, (2000, 2700, 4000)
                    ):  # warm and dim first, whiter as it gets brighter
                        now, ms = max(now, level), (m - before) * (1000 if quick else 60000)
                        steps.append(f"{max(500, ms)},2,{k},{now}")
                        before = m
                    self.devs[ip].call("start_cf", [len(steps), 1, ",".join(steps)])  # 1 = stay on at the end
                    return
                except Exception as e:
                    log.warning("alarm light failed for %s: %r", ip, e)
                    if last:
                        raise

        errs = [f.exception() for f in [self.pool.submit(one, ip) for ip in self.devs]]
        self.state_at = 0
        if all(errs):
            raise errs[0]

    # --- sync: shared plumbing
    # Music mode: each bulb opens a TCP connection to us and then takes commands with no rate limit,
    # so we can stream ~12 small, smooth updates a second. Falls back to 1/s over miIO if that fails.
    def _alive(self):
        """Bulbs not known to be unreachable (so one dead bulb doesn't make everything wait for timeouts)."""
        with self.lock:
            known = dict(self.state)
        return [ip for ip in self.devs if not (ip in known and known[ip] is None)]

    def _fast_connections(self, timeout, purpose):
        """Ask every reachable bulb to open a TCP connection to us: {bulb: connection}."""
        found = {}
        try:
            with socket.socket() as srv:
                srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                srv.bind(("0.0.0.0", 0))
                srv.listen(4)
                srv.settimeout(timeout)
                port = srv.getsockname()[1]
                for ip in self._alive():
                    dev = self.devs[ip]
                    try:
                        try:  # a bulb left in music mode (e.g. after a crash) refuses a new session
                            dev.call("set_music", [0])
                        except Exception:
                            pass
                        dev.call("set_music", [1, own_address(dev.ip), port])
                        conn, addr = srv.accept()
                        conn.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
                        conn.settimeout(1)
                        found[self._bulb_at(addr[0])] = conn
                    except Exception as e:
                        log.warning("%s: no fast connection to %s (%r)", purpose, ip, e)
        except Exception:
            log.exception("%s: setup failed", purpose)
        return found

    def _music_open(self):
        self._music = self._fast_connections(4, "sync")
        self._music_id = 0
        self._music_retry = time.time() + 30

    def _music_close(self):
        for ip, conn in list(self._music.items()):
            try:
                conn.close()
            except Exception:
                pass
            try:
                self.devs[ip].call("set_music", [0])
            except Exception:
                pass
        self._music = {}

    def _send(self, ip, method, params):
        """Fast path over the bulb's music connection, slow path (about 1/s per bulb) otherwise."""
        conn = self._music.get(ip)
        if conn:
            self._music_id += 1
            try:
                conn.sendall(
                    (json.dumps({"id": self._music_id, "method": method, "params": params}) + "\r\n").encode()
                )
                return True
            except OSError:
                self._music.pop(ip, None)
                log.warning("music connection to %s dropped", ip)
        now = time.time()
        pending = self._pending.get(ip)
        if pending is not None and not pending.done():
            return False  # an unreachable bulb never piles up a queue of stuck commands
        if now - self._slow_at.get(ip, 0) >= 1.0:
            self._slow_at[ip] = now
            self._pending[ip] = self.pool.submit(self.devs[ip].call, method, params)
            return True
        return False

    def _push(self, ip, rgb, bri, st, dur=None):
        """Colour + brightness in ONE smooth step (a one-step colour flow), so they never fight each other."""
        b = max(1, min(100, int(round(bri))))
        last_rgb, last_b = st.get("sent", (None, None))
        fast = ip in self._music
        if (
            last_rgb is not None
            and _rgb_dist(rgb, last_rgb) <= (8 if fast else 40)
            and abs(b - last_b) < (2 if fast else 6)
        ):
            return
        dur = dur or (int(1000 / self.SYNC_HZ * 1.8) if fast else 900)
        if self._send(ip, "start_cf", [1, 1, f"{max(50, int(dur))},1,{max(1, rgb)},{b}"]):
            st["sent"] = (rgb, b)

    def _sync_start(self):
        for ip in self._alive():
            dev = self.devs[ip]
            try:
                p = dict(zip(PROPS, dev.call("get_prop", PROPS)))
            except Exception as e:
                with self.lock:
                    p = dict(self.state.get(ip) or {})  # what it was a few seconds ago
                log.warning("reading %s before the sync failed: %r", ip, e)
            if not p:
                continue  # don't turn it on: _sync_stop wouldn't know that it was off
            self.pre_sync[ip] = p
            try:
                dev.call("set_power", ["on", "smooth", 300, 2])  # mode 2 = RGB
            except Exception as e:
                log.warning("turning on %s for the sync failed: %r", ip, e)
        self._slow_at = {}
        self._sync = {}
        self._mus = {"fast": 0.0, "slow": 0.02, "beat_at": 0.0, "beats": 0, "idx": 0, "quiet": 0.0}
        self.sleep_until = 0
        self._music_open()

    def _sync_stop(self):
        self._music_close()
        for ip, dev in self.devs.items():
            p = self.pre_sync.pop(ip, None)
            try:
                if not p:  # how it was is not known: leave it on or off, only end the sync's colour
                    if dev.call("get_prop", ["power"]) == ["on"]:
                        bright, kelvin = self.scenes()["relax"]
                        dev.call("set_scene", ["ct", kelvin, bright])
                elif p["power"] != "on":
                    dev.call("set_power", ["off", "smooth", 500])
                elif p["color_mode"] == "1":
                    dev.call("set_scene", ["color", int(p["rgb"]), int(p["bright"])])
                else:
                    dev.call("set_scene", ["ct", int(p["ct"]), int(p["bright"])])
            except Exception as e:
                log.warning("restoring %s after the sync failed: %r", ip, e)
        self.state_at = 0

    # --- screen sync
    def _grab(self):
        import numpy as np

        if not hasattr(self, "_cam"):
            try:
                import dxcam

                self._cam = dxcam.create(output_idx=0)
            except Exception:
                log.exception("dxcam unavailable, falling back to ImageGrab")
                self._cam = None
            self._frame = None
        f = (
            self._cam.grab()
            if self._cam
            else np.asarray(__import__("PIL.ImageGrab").ImageGrab.grab().convert("RGB"))
        )
        if f is None:
            f = self._frame  # dxcam returns None when nothing changed on screen
        self._frame = f
        return f

    def _screen_targets(self, zones):
        """Ambilight-style colour + light level per screen zone, in linear light, edges weighted most."""
        import numpy as np

        f = self._grab()
        if f is None:
            return None
        small = f[::12, ::12].astype(np.float32) / 255.0
        lin = small**2.2  # sRGB -> ~linear so averages look right
        h, w = lin.shape[:2]
        if getattr(self, "_wpos_shape", None) != (h, w):  # weights only depend on the frame size
            yy, xx = np.mgrid[0:h, 0:w]
            fx, fy = xx / (w - 1), yy / (h - 1)
            edge = np.maximum(np.abs(fy - 0.5), np.abs(fx - 0.5)) * 2  # 0 centre .. 1 border
            self._wpos = (0.35 + edge**2 * 1.65).astype(np.float32)  # edges count ~5x more than the centre
            soft = lambda t: np.clip((t - 0.35) / 0.3, 0, 1)  # soft zone borders, no hard seams
            self._zmask = {
                "all": np.ones((h, w), np.float32),
                "left": soft(1 - fx),
                "right": soft(fx),
                "top": soft(1 - fy),
                "bottom": soft(fy),
            }
            self._wpos_shape = (h, w)
        mx, mn = lin.max(2), lin.min(2)
        sat = np.where(mx > 1e-4, (mx - mn) / np.maximum(mx, 1e-4), 0)
        wcol = self._wpos * (0.25 + sat) * (0.05 + mx)  # favour coloured, lit areas a bit, not exclusively
        luma = lin @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)
        out = {}
        for z in zones:
            m = self._zmask.get(z, self._zmask["all"])
            wz, wl = wcol * m, self._wpos * m
            col = (lin * wz[..., None]).sum((0, 1)) / max(float(wz.sum()), 1e-6)
            out[z] = (col, float((luma * wl).sum() / max(float(wl.sum()), 1e-6)))
        return out

    @staticmethod
    def _rgb_of(col, sat_k):
        import colorsys

        r, g, b = (float(x) ** (1 / 2.2) for x in col)  # back to sRGB
        hh, ss, vv = colorsys.rgb_to_hsv(r, g, b)
        ss = min(ss, 0.92) * sat_k  # a bit softer than the screen: easier on the eyes
        if vv < 0.02:  # near-black: dim warm glow, not random hues
            hh, ss = 0.08, 0.55
        r, g, b = colorsys.hsv_to_rgb(hh, ss, 1.0)
        return (int(r * 255) << 16) | (int(g * 255) << 8) | int(b * 255)

    def _screen_tick(self, dt):
        a = self.cfg["lights_auto"]
        m = INTENSITY.get(a["sync_mode"], INTENSITY["moderate"])
        cap = int(a["sync_max"])
        # snapshot once: the UI thread may change zones mid-tick (that used to raise KeyError)
        zmap = {ip: a["zones"].get(ip, "all") for ip in list(self.devs)}
        res = self._screen_targets(set(zmap.values()))
        if res is None or not a["screen_sync"]:  # switched off while it waited for the picture
            return
        for ip, z in zmap.items():
            col, lum = res.get(z) or res[next(iter(res))]
            level = min(1.0, (lum ** (1 / 2.2)) * 1.6)
            # only part of the range follows the picture; the rest is a steady base, so it never "pumps"
            bri = max(1.0, cap * (1 - m["dyn"] + m["dyn"] * level))
            st = self._sync.get(ip)
            if st is None:
                st = self._sync[ip] = {"col": col, "bri": bri}
            cut = float(abs(col - st["col"]).sum()) > 0.3  # scene cut: catch up a bit faster
            st["col"] = st["col"] + (col - st["col"]) * _alpha(m["col"] * (0.5 if cut else 1), dt)
            st["bri"] += (bri - st["bri"]) * _alpha(m["bri"], dt)
            self._push(ip, self._rgb_of(st["col"], m["sat"]), st["bri"], st)

    # --- music sync
    def _music_tick(self, dt):
        a = self.cfg["lights_auto"]
        m = INTENSITY.get(a["sync_mode"], INTENSITY["moderate"])
        cap = int(a["sync_max"])
        try:
            p = float(self.meter()) if self.meter else 0.0
        except Exception:
            p = 0.0
        ms, now = self._mus, time.time()
        ms["fast"] += (p - ms["fast"]) * (
            0.65 if p > ms["fast"] else _alpha(0.18, dt)
        )  # fast attack, soft release
        ms["slow"] += (p - ms["slow"]) * _alpha(4.0, dt)  # running loudness
        ms["quiet"] = ms["quiet"] + dt if p < 0.01 else 0.0
        if p > max(0.05, ms["slow"] * 1.45) and now - ms["beat_at"] > 0.28:  # simple beat detector
            ms["beat_at"] = now
            ms["beats"] += 1
            if ms["beats"] % m["beats"] == 0:
                ms["idx"] += 1
        try:
            pal = (self.palette() if self.palette else None) or PARTY
        except Exception:
            pal = PARTY
        level = min(1.0, ms["fast"] / max(ms["slow"] * 1.8, 0.03))
        idle = ms["quiet"] > 2.0
        for i, ip in enumerate(self.devs):
            rgb = pal[(ms["idx"] + i * max(1, len(pal) // 2)) % len(pal)]  # bulbs take different colours
            bri = cap * 0.12 if idle else cap * (1 - m["dyn"] + m["dyn"] * level)
            st = self._sync.get(ip)
            if st is None:
                st = self._sync[ip] = {"bri": bri}
            k = 0.75 if bri > st["bri"] else _alpha(m["bri"] * 0.35, dt)
            st["bri"] += (bri - st["bri"]) * k
            self._push(
                ip, rgb, max(1.0, st["bri"]), st, dur=m["fade"] if st.get("sent", (None,))[0] != rgb else None
            )

    # --- loop
    def _auto_loop(self):
        try:  # on Windows, screen capture uses COM: join the multithreaded apartment like the audio thread
            import comtypes

            comtypes.CoInitializeEx(comtypes.COINIT_MULTITHREADED)
        except Exception:
            pass
        a = self.cfg["lights_auto"]
        if self._syncing():
            self._sync_start()
        next_slow = 0.0
        last = time.time()
        while True:
            try:
                t = time.time()
                dt, last = min(0.5, t - last), t
                if getattr(self, "_live", None) and (self._syncing() or t - self._live_at > self.LIVE_IDLE):
                    self._live_close()  # slider let go a while ago (or a sync took over)
                if self._syncing():
                    if a["screen_sync"]:
                        self._screen_tick(dt)
                    else:
                        self._music_tick(dt)
                    if not self._music and time.time() > getattr(self, "_music_retry", 0):
                        self._music_open()  # try to get the fast connection back
                    time.sleep(max(0.01, 1 / self.SYNC_HZ - (time.time() - t)))
                    continue
                if t >= next_slow:
                    if self.sleep_until and t > self.sleep_until:
                        self.sleep_until = 0
                        self.state_at = 0
                    self._wake_tick()
                    self._warmth_tick()
                    next_slow = t + 20
            except Exception:
                log.exception("lights automation failed")
                time.sleep(1)
                continue
            time.sleep(1.0)

    # --- state
    def _refresh(self):
        def get(ip):
            try:
                return ip, dict(zip(PROPS, self.devs[ip].call("get_prop", PROPS)))
            except Exception:
                return ip, None

        try:
            st = dict(self.pool.map(get, list(self.devs)))
            with self.lock:
                self.state = st
            self._look_for([ip for ip, props in st.items() if props is None])
        except Exception:
            log.exception("lights refresh failed")
        finally:
            self.state_at, self.busy = time.time(), False

    # --- a bulb that stops answering is switched off at the wall, or the router gave it a new address
    def _look_for(self, lost):
        """Search for the bulbs that don't answer: every minute at first, later every 5 minutes."""
        if not lost:
            self._searches = self._search_at = 0
        elif not self._searching and time.time() >= self._search_at:
            self._searches += 1
            self._search_at = time.time() + (60 if self._searches <= 5 else 300)
            self._searching = True
            threading.Thread(target=self._find, args=(lost,), daemon=True).start()

    def _find(self, lost):
        try:
            taken = {dev.ip for ip, dev in self.devs.items() if ip not in lost}
            for address in nearby(self.devs[lost[0]].ip):
                if address in taken:
                    continue
                ip = next((x for x in lost if self.devs[x].answers_at(address)), None)
                if ip is None:
                    continue
                dev, conf = self.devs[ip], self.cfg["xiaomi_lights"][ip]
                if dev.ip != address:
                    log.info("%s has a new address: %s (was %s)", conf.get("name") or ip, address, dev.ip)
                    dev.move(address)
                    conf["addr"] = address
                    self.save()
                    self._live_at = 0  # sliders: connect again, this time with this bulb too
                self.state_at = 0  # read it on the next poll
                lost = [x for x in lost if x != ip]
                if not lost:
                    return
        except Exception as e:
            log.warning("looking for %s failed: %r", ", ".join(lost), e)
        finally:
            self._searching = False

    def _bulb_at(self, address):
        """The name tag of the bulb that connected to us from this address."""
        return next((ip for ip, dev in self.devs.items() if dev.ip == address), address)

    def get(self):
        dragging = time.time() - self._live_step_at < 2.5  # mid-drag the cache is patched per step;
        if (
            self.devs and not self.busy and not dragging and time.time() - self.state_at > 4
        ):  # a read would catch a fade
            self.busy = True
            threading.Thread(target=self._refresh, daemon=True).start()
        out = []
        conf = self.cfg.get("xiaomi_lights") or {}
        with self.lock:
            for i, ip in enumerate(self.devs):
                p = self.state.get(ip)
                item = {
                    "ip": ip,
                    "name": conf[ip].get("name") or f"Light {i + 1}",
                    "online": p is not None,
                    "color": True,
                }
                if p:

                    def num(k):
                        try:
                            return int(p.get(k) or 0)
                        except ValueError:
                            return 0

                    item.update(
                        on=p.get("power") == "on",
                        bright=num("bright"),
                        ct=num("ct"),
                        rgb=num("rgb"),
                        mode=num("color_mode"),
                    )
                out.append(item)
        return out

    # --- commands
    def _targets(self, ip):
        if isinstance(ip, list):
            return ip
        return list(self.devs) if ip in (None, "", "all") else [ip]

    def _each(self, ip, method, params):
        """Returns the bulbs that did it. Raises only when none did."""
        targets = self._targets(ip)
        futs = [self.pool.submit(self.devs[t].call, method, params) for t in targets]
        errs = [e for e in (f.exception() for f in futs) if e]
        # the bulb confirmed it: patch the cached state now, so the very next poll already shows it
        # (otherwise the panel shows the old state until a background re-read finishes,
        # and the switch feels slow)
        with self.lock:
            for t, f in zip(targets, futs):
                p = self.state.get(t)
                if f.exception() or not p:
                    continue
                if method == "toggle":
                    p["power"] = "off" if p.get("power") == "on" else "on"
                elif method == "set_power":
                    p["power"] = params[0]
                elif method == "set_bright":
                    p["bright"], p["power"] = str(params[0]), "on"
                elif method == "set_ct_abx":
                    p["ct"], p["color_mode"], p["power"] = str(params[0]), "2", "on"
                elif method == "set_rgb":
                    p["rgb"], p["color_mode"], p["power"] = str(params[0]), "1", "on"
                elif method == "set_scene" and params[0] == "ct":  # scenes: ["ct", kelvin, bright]
                    p["ct"], p["bright"], p["color_mode"], p["power"] = (
                        str(params[1]),
                        str(params[2]),
                        "2",
                        "on",
                    )
        self.state_at = time.time() - 2  # confirm with a real read ~2 s from now, not mid-fade
        if errs and len(errs) == len(targets):
            raise errs[0]
        return [t for t, f in zip(targets, futs) if not f.exception()]

    def _ensure_on(self, ip, method, params):
        """Adjusting a light that's off turns it on first, like the Mi Home app."""
        targets = self._targets(ip)
        with self.lock:
            off = [t for t in targets if self.state.get(t) and self.state[t].get("power") != "on"]
        futs = {t: self.pool.submit(self.devs[t].call, "set_power", ["on", "smooth", 200]) for t in off}
        failed = {t: f.exception() for t, f in futs.items() if f.exception()}
        for t, e in failed.items():
            log.warning("turning on %s failed: %r", t, e)
        left = [t for t in targets if t not in failed]
        if not left:
            raise next(iter(failed.values()))
        self._each(left, method, params)

    def _manual(self, ip):
        for t in self._targets(ip):
            self.manual_at[t] = time.time()
            self.auto_set.pop(t, None)

    def _cancel_sleep(self):
        self.sleep_until = 0

    def power(self, ip, on):
        self._cancel_sleep()
        done = self._each(ip, "set_power", ["on" if on else "off", "smooth", 300])
        if on:  # fresh on: auto warmth takes over again
            for t in self._targets(ip):
                self.manual_at.pop(t, None)
            self._warmth_tick(force=True, only=done)

    def toggle(self, ip):
        self._cancel_sleep()
        done = self._each(ip, "toggle", [])
        for t in self._targets(ip):
            self.manual_at.pop(t, None)
        threading.Thread(
            target=self._warmth_tick, kwargs={"force": True, "only": done}, daemon=True
        ).start()

    # --- live adjust: dragging a slider
    # Over miIO each command waits for the bulb's reply and the bulbs take only ~1 command/s, so a drag
    # trailed behind the finger. While a slider is being dragged we open the bulbs' music-mode TCP
    # connection (no rate limit, no reply to wait for) and stream every step; it closes after LIVE_IDLE s.
    # The page warms it when the Lights page is shown (and every 15 s while it stays), so the first touch is
    # already fast. State reads (get_prop over miIO) still work in music mode: only paused right after a step.
    LIVE_IDLE = 30.0

    def live_warm(self):
        """A finger just touched a slider: get the fast connection ready before the first step."""
        self._live_at = time.time()
        if self._syncing() or getattr(self, "_live", None) or getattr(self, "_live_opening", False):
            return
        self._live_opening = True
        threading.Thread(target=self._live_open, daemon=True).start()

    def _live_open(self):
        live = {}
        try:
            live = self._fast_connections(3, "sliders")
        finally:
            self._live, self._live_opening, self._live_id = live, False, 0
            self._live_at = time.time()
            log.info("live mode on for %s", ", ".join(live) or "no bulbs")
            pending, self._live_pending = self._live_pending, {}
            for (ip, method), params in pending.items():  # steps that came while connecting: latest only
                try:
                    if not self._live_send(ip, method, [params[0], "smooth", 100]):
                        self._ensure_on(ip, method, params)
                except Exception:
                    pass

    def _live_close(self):
        live, self._live = getattr(self, "_live", None) or {}, {}
        log.info("live mode off")
        for ip, conn in live.items():
            # if the bulb already dropped us (the PC started a sync and took music mode), don't switch
            # music mode off: that would cut the PC's sync
            ours = True
            try:
                conn.setblocking(False)
                ours = conn.recv(1) != b""
            except BlockingIOError:
                ours = True
            except OSError:
                ours = False
            try:
                conn.close()
            except Exception:
                pass
            if ours:
                try:
                    self.devs[ip].call("set_music", [0])
                except Exception:
                    pass
        self.state_at = 0  # read the real state again

    def _live_send(self, ip, method, params):
        conn = (getattr(self, "_live", None) or {}).get(ip)
        if not conn:
            return False
        self._live_id = getattr(self, "_live_id", 0) + 1
        try:
            conn.sendall(
                (json.dumps({"id": self._live_id, "method": method, "params": params}) + "\r\n").encode()
            )
            return True
        except OSError:
            self._live.pop(ip, None)
            return False

    def _adjust(self, ip, method, params, live):
        """A slider step. Live: straight down the music connection, instantly; otherwise the normal miIO
        path.
        """
        if not live or self._syncing():
            return self._ensure_on(ip, method, params)
        self.live_warm()
        self._live_step_at = time.time()
        slow = []
        for t in self._targets(ip):
            with self.lock:
                p = self.state.get(t)
            if p is None and t in self.state:
                continue  # known unreachable
            if self._live_opening and t not in self._live:
                self._live_pending[(t, method)] = params  # connecting: keep only the newest, send when ready
                continue
            if p and p.get("power") != "on":
                self._live_send(t, "set_power", ["on", "smooth", 100])
            if self._live_send(t, method, [params[0], "smooth", 100]):
                with self.lock:
                    if p:
                        k = {"set_bright": "bright", "set_ct_abx": "ct", "set_rgb": "rgb"}[method]
                        p[k], p["power"] = str(params[0]), "on"
                        if method != "set_bright":
                            p["color_mode"] = "2" if method == "set_ct_abx" else "1"
            else:
                slow.append(t)
        for t in slow:  # not connected (yet): the normal path
            self._ensure_on(t, method, params)

    def bright(self, ip, level, live=False):
        self._cancel_sleep()
        self._adjust(ip, "set_bright", [max(1, min(100, int(level))), "smooth", 300], live)

    def ct(self, ip, kelvin, live=False):
        self._cancel_sleep()
        self._manual(ip)
        self._adjust(ip, "set_ct_abx", [max(1700, min(6500, int(kelvin))), "smooth", 300], live)

    def rgb(self, ip, rgb, live=False):
        self._cancel_sleep()
        self._manual(ip)
        self._adjust(ip, "set_rgb", [max(1, min(0xFFFFFF, int(rgb))), "smooth", 300], live)

    def scene(self, name):
        self._cancel_sleep()
        self._manual("all")
        if name == "off":
            return self.power("all", False)
        bright, kelvin = self.scenes()[name]
        self._each("all", "set_scene", ["ct", kelvin, bright])  # turns on + sets everything in one command
