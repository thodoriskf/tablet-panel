"""Panel server that runs ON THE TABLET (Termux).

- Serves the panel page: to this tablet at http://127.0.0.1:8080/, and to other devices on the home network (the phone)
  at http://<tablet>:8080/. Those must send the panel's key (the same one the PC uses) for everything but the bare page
- Controls the Xiaomi bulbs itself (yeelight.py, miIO), including Auto warmth, so the lights work with the PC off
- Passes everything else through to the PC panel server when the PC is on; otherwise reports "PC offline"
- Keeps the newest index.html from the PC, so page updates made on the PC reach the tablet automatically
"""

import hmac
import ipaddress
import json
import os
import logging
import socket
import socketserver
import sys
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlparse

from yeelight import Lights

BASE = Path(__file__).resolve().parent
CFG_PATH = BASE / "tablet_config.json"
STATIC_CACHE = BASE / "static_cache.json"
INDEX = BASE / "index.html"
logging.basicConfig(
    filename=BASE / "panel.log", level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s"
)
log = logging.getLogger("panel")

CFG = json.loads(CFG_PATH.read_text(encoding="utf-8"))
CFG["lights_auto"]["screen_sync"] = False  # screen sync lives on the PC
PC = CFG["pc"]  # {"url": "http://192.168.1.10:8765", "token": "..."}


def save_cfg():
    CFG_PATH.write_text(json.dumps(CFG, indent=2, ensure_ascii=False), encoding="utf-8")


# --- weather (for the sunset curve + offline page)
class Weather:
    def __init__(self):
        self.value, self.at = None, 0.0

    def get(self):
        if time.time() - self.at > 900:
            self.at = time.time()
            threading.Thread(target=self._fetch, daemon=True).start()
        return self.value

    def _fetch(self):
        w = CFG["weather"]
        # the same request and shape as _weather() in panel/weather.py
        q = urlencode(
            {
                "latitude": w["lat"],
                "longitude": w["lon"],
                "timezone": "auto",
                "forecast_days": 7,
                "forecast_hours": 48,
                "current": "temperature_2m,apparent_temperature,weather_code,is_day,wind_speed_10m,wind_direction_10m,"
                "wind_gusts_10m,relative_humidity_2m,pressure_msl,precipitation,uv_index,cloud_cover",
                "hourly": "temperature_2m,weather_code,precipitation_probability,precipitation,is_day,wind_speed_10m",
                "daily": "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,"
                "sunrise,sunset,uv_index_max,wind_speed_10m_max",
            }
        )
        try:
            req = urllib.request.Request(
                "https://api.open-meteo.com/v1/forecast?" + q, headers={"User-Agent": "desk-panel/1.0"}
            )
            j = json.loads(urllib.request.urlopen(req, timeout=10).read())
            c, d, h = j["current"], j["daily"], j.get("hourly") or {}
            self.value = {
                "hours": [
                    {
                        "time": h["time"][i],
                        "temp": h["temperature_2m"][i],
                        "code": h["weather_code"][i],
                        "rain": h["precipitation_probability"][i],
                        "mm": h["precipitation"][i],
                        "day": bool(h["is_day"][i]),
                        "wind": h["wind_speed_10m"][i],
                    }
                    for i in range(len(h.get("time", [])))
                ],
                "sun": [[d["sunrise"][i], d["sunset"][i]] for i in range(len(d["time"]))],
                "name": w.get("name", ""),
                "lat": w["lat"],
                "lon": w["lon"],
                "temp": c["temperature_2m"],
                "feels": c["apparent_temperature"],
                "code": c["weather_code"],
                "day": bool(c["is_day"]),
                "wind": c["wind_speed_10m"],
                "wind_dir": c["wind_direction_10m"],
                "gusts": c["wind_gusts_10m"],
                "humidity": c["relative_humidity_2m"],
                "pressure": c["pressure_msl"],
                "uv": c["uv_index"],
                "clouds": c["cloud_cover"],
                "sunrise": d["sunrise"][0],
                "sunset": d["sunset"][0],
                "days": [
                    {
                        "date": d["time"][i],
                        "code": d["weather_code"][i],
                        "max": d["temperature_2m_max"][i],
                        "min": d["temperature_2m_min"][i],
                        "rain": d["precipitation_probability_max"][i],
                        "mm": d["precipitation_sum"][i],
                        "uv": d["uv_index_max"][i],
                        "wind": d["wind_speed_10m_max"][i],
                    }
                    for i in range(len(d["time"]))
                ],
            }
        except Exception:
            log.exception("weather failed")
            self.at = time.time() - 840  # retry in a minute


WEATHER = Weather()
LIGHTS = Lights(CFG, sun=WEATHER.get, save=save_cfg)


# --- PC pass-through
class Pc:
    def __init__(self):
        self.down_until = 0.0
        self.index_at = 0.0

    def request(self, path, body=None, timeout=2.5):
        if time.time() < self.down_until:
            raise ConnectionError("PC offline")
        req = urllib.request.Request(
            PC["url"] + path,
            data=body,
            headers={
                "X-Token": PC["token"],
                "Content-Type": "application/json",
                "X-Tablet-Port": str(CFG.get("port", 8080)),
            },
            method="POST" if body is not None else "GET",
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.status, r.headers.get("Content-Type", "application/json"), r.read()
        except urllib.error.HTTPError as e:
            return e.code, e.headers.get("Content-Type", "application/json"), e.read()
        except (OSError, urllib.error.URLError):
            self.down_until = time.time() + 8  # don't stall every poll while the PC is off
            raise ConnectionError("PC offline")

    def refresh_index(self):
        """Pull the newest panel page from the PC now and then."""
        if time.time() - self.index_at < 60:
            return
        self.index_at = time.time()
        try:
            code, _, data = self.request("/", timeout=4)
            if (
                code == 200
                and b"<html" in data[:200]
                and data.rstrip().endswith(b"</html>")
                and data != INDEX.read_bytes()
            ):
                # write a temp file and swap it in: the panel reloads as soon as it sees a new version,
                # and a half-written page would leave it stuck on "connecting"
                tmp = INDEX.with_suffix(".new")
                tmp.write_bytes(data)
                tmp.replace(INDEX)
                log.info("index.html updated from PC")
        except Exception:
            pass
        self.refresh_code()

    def refresh_code(self):
        """Pull newer server code from the PC; restart (the boot loop starts us again) if anything changed."""
        changed = []
        for name in ("yeelight.py", "tablet_server.py"):
            try:
                code, _, data = self.request("/api/tabletfile?name=" + name, timeout=4)
                dest = BASE / name
                if code != 200 or (dest.exists() and data == dest.read_bytes()):
                    continue
                compile(data, name, "exec")  # never install code that doesn't even parse
                tmp = dest.with_suffix(".new")
                tmp.write_bytes(data)
                tmp.replace(dest)
                changed.append(name)
            except Exception:
                log.exception("code update check failed for %s", name)
        if changed:
            log.info("updated %s from PC; restarting", ", ".join(changed))
            threading.Timer(1.0, lambda: os._exit(0)).start()


PCS = Pc()


_static_lock = threading.Lock()


def keep_static(keep):
    """Remember what the PC said, for when it is off. Several devices ask at once now: swap in a whole
    file, only if it changed.
    """
    text = json.dumps(keep)
    with _static_lock:
        if text != getattr(keep_static, "last", None):
            tmp = STATIC_CACHE.with_suffix(".tmp")
            tmp.write_text(text)
            tmp.replace(STATIC_CACHE)
            keep_static.last = text


_shared = {"at": 0.0}


def share_alarm(pc):
    """The alarm runs here, but its plan can be changed on the PC's page too: the newest choice counts, on
    both.
    """
    own = LIGHTS.auto_state()
    if "plan_at" not in pc or pc.get("alarm_plan") == own["alarm_plan"]:
        return
    if pc["plan_at"] >= own["plan_at"]:
        LIGHTS.set_prefs({"alarm_plan": pc["alarm_plan"], "plan_at": pc["plan_at"]})
        log.info("alarm light: %s, changed on the PC's page", pc["alarm_plan"])
    elif time.time() - _shared["at"] > 10:
        _shared["at"] = time.time()
        body = json.dumps({"alarm_plan": own["alarm_plan"], "plan_at": own["plan_at"]}).encode()

        def tell():
            try:
                PCS.request("/api/action/light.prefs", body)
            except Exception as e:
                log.warning("alarm plan not sent to the PC: %r", e)

        threading.Thread(target=tell, daemon=True).start()


def stats(query):
    try:
        code, _, data = PCS.request("/api/stats?" + query)
        j = json.loads(data) if code == 200 else None
    except ConnectionError:
        j = None
    pc = j is not None
    if pc:
        keep = {k: j[k] for k in ("apps", "buttons", "plans", "pc_mac", "settings") if k in j}
        if not keep.get("pc_mac"):  # the PC started without a network: keep the address we already know
            keep["pc_mac"] = saved_mac()
        keep_static(keep)
        threading.Thread(target=PCS.refresh_index, daemon=True).start()
    else:
        try:
            j = {"stats": {}, **json.loads(STATIC_CACHE.read_text())}
        except Exception:
            j = {"stats": {}, "apps": [], "buttons": [], "plans": []}
    s = j["stats"] = j.get("stats") or {}
    pc_auto = s.get("lights_auto") or {}
    try:
        share_alarm(pc_auto)
    except Exception:
        log.exception("sharing the alarm time failed")
    s["lights"] = LIGHTS.get()
    s["lights_auto"] = {
        **LIGHTS.auto_state(),
        **{
            k: pc_auto[k]
            for k in ("screen_sync", "music_sync", "sync_mode", "sync_max", "fast", "zones")
            if k in pc_auto
        },
    }
    if not pc:
        s["lights_auto"].update(screen_sync=False, music_sync=False)
    if not s.get("weather"):
        s["weather"] = WEATHER.get()
    s["pc"] = pc
    s["wake"] = None if pc else WAKE["state"]
    return j


LOCAL_ACTIONS = {
    "light.toggle": lambda b: LIGHTS.toggle(b.get("ip")),
    "light.power": lambda b: LIGHTS.power(b.get("ip"), bool(b["on"])),
    "light.live": lambda b: LIGHTS.live_warm(),
    "light.bright": lambda b: LIGHTS.bright(b.get("ip"), b["level"], bool(b.get("live"))),
    "light.ct": lambda b: LIGHTS.ct(b.get("ip"), b["k"], bool(b.get("live"))),
    "light.rgb": lambda b: LIGHTS.rgb(b.get("ip"), b["rgb"], bool(b.get("live"))),
    "light.scene": lambda b: LIGHTS.scene(str(b["scene"])),
    "light.warmth": lambda b: LIGHTS.set_auto(warmth=bool(b["on"])),
    "light.sleep": lambda b: LIGHTS.sleep(b.get("ip"), b["minutes"]),
    "light.wake": lambda b: LIGHTS.set_auto(wake=b),
    "light.prefs": lambda b: LIGHTS.set_prefs(b),
    "light.wakenow": lambda b: LIGHTS.wake_now(bool(b.get("quick"))),  # the preview in the phone's settings
    "pc.wake": lambda b: wake_pc(),
}


# --- Wake-on-LAN
WAKE = {"state": None, "thread": None}  # state: None | "sending" | "failed" (the page shows it)
WAKE_FOR = 120  # seconds to keep sending


def saved_mac():
    try:
        return json.loads(STATIC_CACHE.read_text()).get("pc_mac") or ""
    except Exception:
        return ""


def send_magic(mac):
    """The 'magic packet' (6 x FF, then the PC's MAC 16 times) as a broadcast. Returns (sent, errors):
    each address is tried on its own, so one that Android refuses doesn't stop the other."""
    packet = b"\xff" * 6 + bytes.fromhex(mac.replace(":", "").replace("-", "")) * 16
    host = urlparse(PC["url"]).hostname or ""
    targets = ([host.rsplit(".", 1)[0] + ".255"] if host.count(".") == 3 else []) + ["255.255.255.255"]
    sent, errors = 0, []
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        for t in targets:
            for port in (9, 7):
                try:
                    s.sendto(packet, (t, port))
                    sent += 1
                except OSError as e:
                    errors.append(f"{t}:{port} {e}")
    return sent, errors


def pc_up():
    u = urlparse(PC["url"])
    try:
        socket.create_connection((u.hostname, u.port or 80), timeout=1).close()
        return True
    except ConnectionRefusedError:
        return True  # Windows is up, the panel server isn't yet
    except OSError:
        return False


def _wake_loop(mac):
    start, sent, last = time.time(), 0, []
    try:
        while time.time() - start < WAKE_FOR:
            n, last = send_magic(mac)
            sent += n
            if pc_up():
                PCS.down_until = 0  # look for the PC again right away
                WAKE["state"] = None
                log.info("wake-on-lan: PC up after %.0f s (%d packets)", time.time() - start, sent)
                return
            time.sleep(1)
        log.warning(
            "wake-on-lan: no answer after %d s (%d packets to %s, last errors %s)", WAKE_FOR, sent, mac, last
        )
        WAKE["state"] = "failed"
    except Exception:
        log.exception("wake-on-lan failed")
        WAKE["state"] = "failed"


def wake_pc():
    """Keep sending until the PC answers: one short burst is easily lost, or comes while it's still
    shutting down.
    """
    mac = saved_mac()
    if len(mac.replace(":", "").replace("-", "")) != 12:
        raise RuntimeError("the PC's address isn't known yet: open the panel once while the PC is on")
    if WAKE["thread"] and WAKE["thread"].is_alive():
        return
    sent, errors = send_magic(mac)
    if not sent:
        raise RuntimeError("the tablet couldn't send the wake signal: " + "; ".join(errors)[:150])
    log.info("wake-on-lan to %s: %d sent, errors %s", mac, sent, errors)
    WAKE["state"] = "sending"
    WAKE["thread"] = threading.Thread(target=_wake_loop, args=(mac,), daemon=True)
    WAKE["thread"].start()


class Handler(BaseHTTPRequestHandler):
    server_version = "TabletPanel"
    # send small messages, like the music bars, at once: by default they wait for the answer to the one before
    disable_nagle_algorithm = True
    timeout = 60  # drop connections that say nothing: other devices can open them now
    OPEN = (
        "/",
        "/index.html",
        "/manifest.json",
        "/sw.js",
        "/icon-192.png",
        "/icon-512.png",
    )  # no data in these
    refused = {}  # address -> when it was last logged

    def _is_tablet(self):
        return ipaddress.ip_address(self.client_address[0]).is_loopback

    def _key_ok(self):
        """The panel's key, in the X-Token header or as ?t= (pictures and event streams can't send
        headers).
        """
        tok = self.headers.get("X-Token") or (parse_qs(urlparse(self.path).query).get("t") or [""])[0]
        return bool(PC.get("token")) and hmac.compare_digest(
            tok.encode("utf-8", "replace"), PC["token"].encode()
        )

    def _let_in(self, path):
        """The login check. This tablet: always. Others: home network only, and the key for everything that
        shows or does something.
        """
        if self._is_tablet():
            return True
        ip = self.client_address[0]
        home = ipaddress.ip_address(ip).is_private
        if home and (path in self.OPEN and self.command == "GET" or self._key_ok()):
            return True
        if time.time() - self.refused.get(ip, 0) > 60 and len(self.refused) < 500:
            self.refused[ip] = time.time()
            log.warning(
                "refused %s: %s %r",
                ip,
                "wrong or missing key" if home else "not on the home network",
                path[:80],
            )
        if self.command == "POST":  # take the small body first, or the answer can get lost
            self.rfile.read(max(0, min(int(self.headers.get("Content-Length") or 0), 4096)))
        self._send(401 if home else 403, {"error": "bad token" if home else "forbidden"})
        return False

    def log_message(self, fmt, *args):
        pass

    def _send(self, code, body, ctype="application/json", cache="no-store"):
        data = body if isinstance(body, bytes) else json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", cache)
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        u = urlparse(self.path)
        if not self._let_in(u.path):
            return
        if u.path in ("/", "/index.html"):
            return self._send(200, INDEX.read_bytes(), "text/html; charset=utf-8")
        if u.path == "/manifest.json":  # installable fullscreen web app
            return self._send(
                200,
                json.dumps(
                    {
                        "name": "Desk Panel",
                        "short_name": "Panel",
                        "start_url": "/?t=local" if self._is_tablet() else "/",
                        "scope": "/",
                        "display": "fullscreen",
                        "orientation": "landscape",
                        "background_color": "#121211",
                        "theme_color": "#121211",
                        "icons": [
                            {"src": "/icon-192.png", "sizes": "192x192", "type": "image/png"},
                            {
                                "src": "/icon-512.png",
                                "sizes": "512x512",
                                "type": "image/png",
                                "purpose": "any maskable",
                            },
                        ],
                    }
                ).encode(),
                "application/manifest+json",
            )
        if u.path == "/sw.js":  # minimal service worker: needed for "Install app", always uses the network
            return self._send(
                200,
                b"self.addEventListener('fetch', e => e.respondWith(fetch(e.request)));",
                "text/javascript",
            )
        if u.path in ("/icon-192.png", "/icon-512.png"):
            return self._send(200, (BASE / u.path.lstrip("/")).read_bytes(), "image/png", "max-age=86400")
        if u.path.startswith(
            "/api/hook/"
        ):  # a GET must never switch anything: browsers open links by themselves
            return self._send(405, {"error": "in the shortcut, set Method to POST"})
        if u.path == "/api/stats":
            out = stats(u.query)
            if isinstance(out, dict):
                out["ui"] = int(INDEX.stat().st_mtime)
            return self._send(200, out)
        if u.path == "/api/lights":  # only the lights, for the Lights window on the PC
            return self._send(200, {"lights": LIGHTS.get(), "lights_auto": LIGHTS.auto_state()})
        if u.path == "/api/photo":
            return self._photo(u)
        if u.path == "/api/appicon":  # app icons: kept here too, so the buttons keep them while the PC sleeps
            app = "".join(ch for ch in (parse_qs(u.query).get("id") or [""])[0] if ch.isalnum() or ch in "_-")
            local = BASE / "icons" / f"{app}.png"
            if local.exists() and time.time() - local.stat().st_mtime < 86400:
                return self._send(200, local.read_bytes(), "image/png", "private, max-age=86400")
            try:
                code, ctype, data = PCS.request(f"/api/appicon?id={app}")
                if code == 200:
                    local.parent.mkdir(exist_ok=True)
                    local.write_bytes(data)
                return self._send(code, data, ctype, "private, max-age=86400")
            except ConnectionError:
                if local.exists():
                    return self._send(200, local.read_bytes(), "image/png", "private, max-age=3600")
                return self._send(503, {"error": "PC offline"})
        if u.path in ("/api/events", "/api/viz", "/api/discord/live"):  # lines that stay open
            return self._events(u.path)
        # lists that must be fresh, from services that answer in their own time
        if u.path in ("/api/spotify", "/api/discord/servers", "/api/discord/channels"):
            q = "&".join(p for p in u.query.split("&") if not p.startswith("t="))
            try:
                code, ctype, data = PCS.request(f"{u.path}?{q}", timeout=20)
                return self._send(code, data, ctype)
            except ConnectionError:
                return self._send(503, {"error": "the PC is off"})
        if u.path in ("/api/art", "/api/shot", "/api/lyrics", "/api/mixicon", "/api/steam/art"):
            q = "&".join(p for p in u.query.split("&") if not p.startswith("t="))
            try:
                code, ctype, data = PCS.request(f"{u.path}?{q}")
                return self._send(code, data, ctype, "private, max-age=3600")
            except ConnectionError:
                return self._send(503, {"error": "PC offline"})
        return self._send(404, {"error": "not found"})

    def _events(self, path="/api/events"):
        """A PC stream (server-sent events: changes, the visualizer's spectrum, or Discord), passed through message by
        message. PC off: 503, and the page simply polls instead (or shows no visualizer)."""
        if time.time() < PCS.down_until:
            return self._send(503, {"error": "PC offline"})
        req = urllib.request.Request(PC["url"] + path, headers={"X-Token": PC["token"]})
        try:
            up = urllib.request.urlopen(req, timeout=30)  # the PC sends something at least every 15 s
        except (OSError, urllib.error.URLError):
            return self._send(503, {"error": "PC offline"})
        try:
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            message = b""
            while True:
                line = up.readline()
                if not line:
                    break
                message += line
                if line == b"\n":  # the end of a message: send it in one piece, or its parts arrive apart
                    self.wfile.write(message)
                    message = b""
        except OSError:
            pass
        finally:
            up.close()

    PHOTO_DIR = BASE / "photos"  # the last 50 photos shown: the frame keeps going while the PC sleeps

    def _photo(self, u):
        n = int((parse_qs(u.query).get("n") or ["0"])[0] or 0)
        slot = self.PHOTO_DIR / f"{n % 50}.jpg"
        data, caption = None, ""
        if time.time() >= PCS.down_until:
            try:
                req = urllib.request.Request(f"{PC['url']}/api/photo?n={n}", headers={"X-Token": PC["token"]})
                with urllib.request.urlopen(req, timeout=8) as r:
                    data, caption = r.read(), r.headers.get("X-Caption", "")
                    pset = r.headers.get("X-Photo-Set", "")
                self.PHOTO_DIR.mkdir(exist_ok=True)
                mark = self.PHOTO_DIR / "set.id"
                if pset and (
                    not mark.exists() or mark.read_text() != pset
                ):  # folders changed: drop old copies
                    for f in self.PHOTO_DIR.iterdir():
                        f.unlink()
                    mark.write_text(pset)
                slot.write_bytes(data)
                slot.with_suffix(".txt").write_text(caption)
            except urllib.error.HTTPError:
                data = None
            except (OSError, urllib.error.URLError):
                PCS.down_until = time.time() + 8
        if data is None:  # PC asleep: replay from the local copies
            cached = sorted(self.PHOTO_DIR.glob("*.jpg")) if self.PHOTO_DIR.is_dir() else []
            if not cached:
                return self._send(404, {"error": "no photos"})
            pick = slot if slot.exists() else cached[n % len(cached)]
            data = pick.read_bytes()
            cap = pick.with_suffix(".txt")
            caption = cap.read_text() if cap.exists() else ""
        self.send_response(200)
        self.send_header("Content-Type", "image/jpeg")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "private, max-age=600")
        self.send_header("X-Caption", caption)
        self.end_headers()
        self.wfile.write(data)

    def _from_panel(self):
        """Actions only from the panel page. A web page elsewhere (an ad in another app, a site) can't send
        a custom X-Token header or a JSON body to us without a CORS preflight, which we never answer; and if
        a browser does send an Origin, it must be this server's own. Stops drive-by "shut down the PC" posts.
        """
        origin = self.headers.get("Origin")
        own = ("http://127.0.0.1:%d" % CFG.get("port", 8080), "http://localhost:%d" % CFG.get("port", 8080))
        if not self._is_tablet():
            own = ("http://" + (self.headers.get("Host") or ""),)
        if origin and origin not in own:
            return False
        return bool(self.headers.get("X-Token")) and (self.headers.get("Content-Type") or "").startswith(
            "application/json"
        )

    def _alarm(self):
        """The iPhone's Shortcuts app calls this when the alarm rings. Shortcuts can't easily send headers, so the key is
        in the address (?t=); a web page elsewhere doesn't know the key, so it can't call this."""
        self.rfile.read(max(0, min(int(self.headers.get("Content-Length") or 0), 4096)))
        if not self._key_ok():
            return self._send(401, {"error": "bad token"})
        try:
            LIGHTS.wake_now()
            return self._send(200, {"ok": True})
        except Exception as e:
            log.exception("alarm light failed")
            return self._send(500, {"error": str(e)})

    def do_POST(self):
        u = urlparse(self.path)
        if not self._let_in(u.path):
            return
        if u.path == "/api/hook/alarm":
            return self._alarm()
        if not u.path.startswith("/api/action/"):
            return self._send(404, {"error": "not found"})
        if not self._from_panel():
            log.warning("refused action %s (origin %s)", u.path, self.headers.get("Origin"))
            return self._send(403, {"error": "forbidden"})
        name = u.path.rsplit("/", 1)[1]
        raw = self.rfile.read(min(int(self.headers.get("Content-Length") or 0), 4096)) or b"{}"
        if name in LOCAL_ACTIONS:
            try:
                LOCAL_ACTIONS[name](json.loads(raw))
                # slider drags send ~10/s: don't flood the log
                if b'"live"' not in raw and name != "light.live":
                    log.info("action %s %s", name, raw[:200])
                # live: how many bulbs have the fast connection (the page reports it, for debugging
                # over Wi-Fi)
                return self._send(
                    200, {"ok": True, "live": len(getattr(LIGHTS, "_live", None) or {}), "v": 2}
                )
            except Exception as e:
                log.exception("action %s failed", name)
                return self._send(500, {"error": str(e)})
        # a new weather place: this tablet fetches weather itself while the PC sleeps
        if name == "settings.set":
            try:
                w = json.loads(raw).get("weather")
                if isinstance(w, dict) and -90 <= float(w["lat"]) <= 90 and -180 <= float(w["lon"]) <= 180:
                    CFG["weather"] = {
                        "name": str(w.get("name") or "")[:60],
                        "lat": round(float(w["lat"]), 4),
                        "lon": round(float(w["lon"]), 4),
                    }
                    save_cfg()
                    WEATHER.at = 0
            except Exception:
                log.exception("weather setting failed")
        timeout = 2.5
        if name.startswith("spotify."):
            timeout = 25  # it may have to be started on the PC first
        elif name.startswith("discord.") or name == "power.mode":
            timeout = 12  # Discord and Control Center answer in their own time
        try:
            code, ctype, data = PCS.request(u.path, raw, timeout=timeout)
            return self._send(code, data, ctype)
        except ConnectionError:
            return self._send(503, {"error": "the PC is off"})


AUTOSTART = (
    'pgrep -f "boot/panel.sh" >/dev/null || '
    '(nohup "$HOME/.termux/boot/panel.sh" >/dev/null 2>&1 &)  # tablet panel autostart\n'
)


def ensure_autostart():
    """Opening Termux starts the panel too (a backup for Termux:Boot; the PC's tablet guard relies on it)."""
    try:
        rc = os.path.expanduser("~/.bashrc")
        text = open(rc).read() if os.path.exists(rc) else ""
        if "tablet panel autostart" not in text:
            with open(rc, "a") as f:
                f.write(("\n" if text and not text.endswith("\n") else "") + AUTOSTART)
            log.info("added panel autostart to ~/.bashrc")
    except OSError as e:
        log.warning("bashrc autostart: %s", e)
    allow_panel_app()


def allow_panel_app():
    """The Panel Android app starts this server through Termux's RUN_COMMAND, which needs this property."""
    try:
        tp = os.path.expanduser("~/.termux/termux.properties")
        text = open(tp).read() if os.path.exists(tp) else ""
        if any(l.replace(" ", "").lower() == "allow-external-apps=true" for l in text.splitlines()):
            return
        os.makedirs(os.path.dirname(tp), exist_ok=True)
        with open(tp, "a") as f:
            f.write(("\n" if text and not text.endswith("\n") else "") + "allow-external-apps = true\n")
        log.info("termux.properties: allow-external-apps = true (for the Panel app)")
        import subprocess

        subprocess.run(["termux-reload-settings"], timeout=15, capture_output=True)
    except Exception as e:
        log.warning("termux.properties: %s", e)


class Server(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 64  # a phone opens many connections at once (icons, covers); the default is 5

    def server_bind(self):
        # without HTTPServer's name lookup, which can hang when there is no network at boot
        socketserver.TCPServer.server_bind(self)
        self.server_name, self.server_port = "tablet", self.server_address[1]

    def handle_error(self, request, client_address):
        if not isinstance(sys.exc_info()[1], OSError):  # a phone that walked away mid-answer is not an error
            log.exception("request from %s failed", client_address[0])


def listen(port):
    """All addresses, so the phone can connect. If that fails, this tablet only: the panel must
    always start.
    """
    try:
        srv = Server(("0.0.0.0", port), Handler)
        log.info("tablet panel on port %s: this tablet, and the home network with the key", port)
    except OSError as e:
        log.warning("can't open the panel to the network (%s): this tablet only", e)
        srv = Server(("127.0.0.1", port), Handler)
    return srv


def main():
    ensure_autostart()
    listen(CFG.get("port", 8080)).serve_forever()


if __name__ == "__main__":
    main()
