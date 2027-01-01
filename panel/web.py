"""The web server: the page, its data, and the actions."""

import hashlib
import hmac
import ipaddress
import json
import re
import secrets
import threading
import time
from functools import partial
from html import escape
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, quote, urlparse

import webpage
from panel import remote
from panel.actions import ACTIONS, REMOTE
from panel.apps import app_icon, button_kind, mix_icon
from panel.config import BASE, CFG, log, save_config
from panel.discord import DISCORD
from panel.display import SHOTS
from panel.events import EVENTS
from panel.lights_window import LightsWindow
from panel.lyrics import LYRICS
from panel.media import NOW
from panel.net import panel_url, pc_mac
from panel.onair import ONAIR, OnAir
from panel.photos import PHOTOS
from panel.power import POWER
from panel.sampler import SAMPLER
from panel.setup_pages import connect_page, discord_bad_keys, discord_page, spotify_page, spotify_steps
from panel.spotify import SPOTIFY
from panel.steam import STEAM
from panel.tablet_guard import TabletGuard
from panel.visualizer import VIZ

LAYOUT = {}  # what each screen last said about its size and overflowing cards
TABLET = {"url": ""}  # where the tablet's own server is; it says so with every request
LIGHTS_WINDOW = LightsWindow(TABLET)

try:
    PC_MAC = pc_mac()
except Exception:
    PC_MAC = ""


def _static():
    """What changes rarely: buttons, settings, and what is switched on."""
    power = {"kind": POWER["kind"], "left": max(0, int(POWER["at"] - time.time()))}
    return {
        "apps": [{"id": k, "label": v["label"]} for k, v in CFG["apps"].items()],
        "buttons": [
            {
                "i": i,
                "label": b["label"],
                "kind": button_kind(b),
                "what": b.get("keys") or b.get("open") or ("command" if "run" in b else ""),
            }
            for i, b in enumerate(CFG["buttons"])
        ],
        "plans": [{"id": k, "label": v["label"]} for k, v in CFG["power_plans"].items()],
        "power": power if POWER["kind"] else None,
        "pc_mac": PC_MAC,
        "lan": panel_url().split("/?")[0],  # the phone's remote connects here directly
        "phones": len(REMOTE.phones()),
        "tablet": TABLET["url"],  # the iPhone's alarm shortcut calls the tablet
        "settings": {
            "weather": CFG["weather"],
            "photos_every": int(CFG["photos"].get("every", 60)),
            "onair": OnAir.cfg(),
        },
        "onair": ONAIR.state(),
        "spotify": SPOTIFY.ready(),
    }


class Handler(BaseHTTPRequestHandler):
    server_version = "TabletPanel"
    # send small messages, like the music bars, at once: by default they wait for the answer to the one before
    disable_nagle_algorithm = True

    def log_message(self, fmt, *args):
        pass

    def _client_ok(self):
        ip = ipaddress.ip_address(self.client_address[0])
        return ip.is_private or ip.is_loopback

    def _q(self):
        return parse_qs(urlparse(self.path).query)

    def _authed(self):
        tok = self.headers.get("X-Token") or self._q().get("t", [""])[0]
        return hmac.compare_digest(tok.encode(), CFG["token"].encode())

    def _send(self, code, body, ctype="application/json", cache="no-store", headers=None):
        if ctype == "application/json" and not isinstance(body, bytes):
            body = json.dumps(body)
        data = body if isinstance(body, bytes) else body.encode()
        if ctype.startswith(("text", "application/json")):
            ctype += "; charset=utf-8"
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", cache)
        self.send_header("X-Content-Type-Options", "nosniff")
        for name, value in (headers or {}).items():
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(data)

    def _param(self, name, default=""):
        return self._q().get(name, [default])[0]

    def _on_this_pc(self):
        return ipaddress.ip_address(self.client_address[0]).is_loopback

    def do_GET(self):
        if not self._client_ok():
            return self._send(403, {"error": "forbidden"})
        path = urlparse(self.path).path
        if path in ("/", "/index.html"):
            return self._page()
        if path == "/connect":
            if not self._on_this_pc():
                return self._send(403, {"error": "open /connect on the laptop itself"})
            return self._send(200, connect_page(panel_url()), "text/html")
        if path == "/lights":
            return self._lights_window()
        if path.startswith("/spotify"):
            return self._spotify_setup(path)
        if path == "/discord":
            return self._discord_setup()
        if not path.startswith("/api/"):
            return self._send(404, {"error": "not found"})
        if not self._authed():
            return self._send(401, {"error": "bad token"})
        answer = self.API.get(path)
        return answer(self) if answer else self._send(404, {"error": "not found"})

    def _page(self):
        """This PC gets the page as it is in web/ now. Other devices get tablet/index.html if there is one
        (see webpage.py), so they never load a page that is still being worked on."""
        published = BASE / "tablet" / "index.html"
        if published.exists() and not self._on_this_pc():
            return self._send(200, published.read_bytes(), "text/html")
        return self._send(200, webpage.build(), "text/html")

    def _lights_window(self):
        """The page of the small Lights window. The key is put in here, so it is in no shortcut and no address.
        That is why only this PC's own browser gets the page, and never inside another page."""
        if not self._is_own_page():
            url = f"http://127.0.0.1:{CFG['port']}/lights"
            return self._send(403, {"error": f"open this on the PC itself: {url}"})
        page = webpage.build("lights-window.html").replace("{{KEY}}", escape(CFG["token"]))
        only_here = {"X-Frame-Options": "DENY", "Cross-Origin-Resource-Policy": "same-origin"}
        return self._send(200, page, "text/html", headers=only_here)

    def _lights_window_state(self):
        if not self._is_own_page():
            return self._send(403, {"error": "forbidden"})
        return self._send(200, LIGHTS_WINDOW.state())

    def _stats(self):
        port = self.headers.get("X-Tablet-Port") or ""
        if port.isascii() and port.isdigit() and len(port) < 6:
            TABLET["url"] = f"http://{self.client_address[0]}:{port}"
        page = self._param("page", None)
        self._log_screen(page)
        return self._send(200, {"stats": SAMPLER.get(page), **_static(), "ui": webpage.version()})

    def _log_screen(self, page):
        """The page reports how sliders felt and which cards don't fit: useful when a device can't be
        debugged.
        """
        if self._param("sl"):
            log.info("slider %s %s", self.client_address[0], self._param("sl")[:300])
        screen = (self.client_address[0], self._param("vp"), self._param("fs"), page)
        overflow = self._param("ov")
        if screen[1] and LAYOUT.get(screen) != overflow:
            LAYOUT[screen] = overflow
            log.info("layout %s %s font %s page %s overflow: %s", *screen, overflow or "none")

    def _tablet_file(self):
        """The tablet keeps its own server code current over Wi-Fi."""
        files = {
            "tablet_server.py": BASE / "tablet" / "tablet_server.py",
            "yeelight.py": BASE / "yeelight.py",
        }
        file = files.get(self._param("name"))
        if not file:
            return self._send(404, {"error": "not found"})
        return self._send(200, file.read_bytes(), "text/x-python")

    def _art(self):
        art = NOW.art[1]
        if not art:
            return self._send(404, {"error": "no art"})
        ctype = "image/png" if art[:4] == b"\x89PNG" else "image/jpeg"
        return self._send(200, art, ctype, "private, max-age=3600")

    def _icon(self, png):
        if not png:
            return self._send(404, {"error": "no icon"})
        return self._send(200, png, "image/png", "private, max-age=86400")

    def _lyrics(self):
        got = LYRICS.get(self._param("id"))
        return self._send(200 if got else 404, got or {"error": "not the current song"})

    def _spotify(self):
        view = self._param("v", "home")
        if not re.fullmatch(r"[a-z]+", view) or not hasattr(SPOTIFY, "_v_" + view):
            return self._send(404, {"error": "unknown view"})
        id_ = re.sub(r"[^A-Za-z0-9]", "", self._param("id"))[:64]
        try:
            offset = int(self._param("offset", "0") or 0)
            return self._send(200, SPOTIFY.view(view, id_, self._param("q")[:100], offset))
        except Exception as e:
            log.warning("spotify view failed: %s", e)
            return self._send(502, {"error": str(e)})

    def _discord_list(self, read):
        """Servers or channels, for choosing which channels are on the page."""
        try:
            return self._send(200, {"items": read()})
        except Exception as e:
            log.warning("discord list failed: %s", e)
            return self._send(502, {"error": str(e)})

    def _steam_art(self):
        art = STEAM.art(self._param("id"), self._param("kind", "cover"))
        if not art:
            return self._send(404, {"error": "no picture"})
        return self._send(200, art, "image/jpeg", "private, max-age=86400")

    def _photo(self):
        try:
            got = PHOTOS.get(int(self._param("n", "0")))
        except Exception:
            log.exception("photo failed")
            got = None
        if not got:
            return self._send(404, {"error": "no photos"})
        data, caption = got
        folders = "|".join(CFG["photos"].get("folders") or [])
        self.send_response(200)
        self.send_header("Content-Type", "image/jpeg")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "private, max-age=600")
        self.send_header("X-Caption", quote(caption))
        # the tablet wipes its offline photo cache when this changes, so old folders never reappear
        self.send_header("X-Photo-Set", hashlib.md5(folders.encode()).hexdigest()[:12])
        self.send_header("Access-Control-Expose-Headers", "X-Caption")
        self.end_headers()
        self.wfile.write(data)

    def _screenshot(self):
        img = SHOTS.get(self._param("id"))
        if not img:
            return self._send(404, {"error": "no such screenshot"})
        return self._send(200, img, "image/jpeg", "private, max-age=3600")

    def _spotify_setup(self, path):
        """One-time Spotify connection, on the laptop itself (Spotify only sends logins back to 127.0.0.1)."""
        if not self._on_this_pc():
            url = f"http://127.0.0.1:{CFG['port']}/spotify"
            return self._send(403, {"error": f"open this on the laptop itself: {url}"})
        c = SPOTIFY.cfg()

        def show(body):
            return self._send(200, spotify_page(body), "text/html")

        def redirect(url):
            self.send_response(302)
            self.send_header("Location", url)
            self.send_header("Content-Length", "0")
            self.end_headers()

        if path == "/spotify/login":
            return redirect(SPOTIFY.login_url() if c.get("client_id") else "/spotify")
        if path == "/spotify/callback":
            retry = "<p><a href='/spotify'>Try again</a></p>"
            if self._param("error"):
                return show(f"<p>Spotify said: <b>{escape(self._param('error'))}</b>.</p>{retry}")
            try:
                SPOTIFY.callback(self._param("code"), self._param("state"))
            except Exception as e:
                log.warning("spotify login failed: %s", e)
                return show(f"<p>That didn't work: {escape(str(e))}</p>{retry}")
            return show(
                "<p>Connected. You can close this tab: the tablet's Media page has your library now.</p>"
            )
        if self._param("client_id"):
            client_id = self._param("client_id").strip()
            if not re.fullmatch(r"[0-9a-fA-F]{32}", client_id):
                return show(
                    "<p>That doesn't look like a Client ID (32 letters/digits). <a href='/spotify'>Back</a></p>"
                )
            c["client_id"], c["refresh_token"] = client_id, ""
            save_config()
            return redirect("/spotify/login")
        if self._param("forget"):
            c["refresh_token"] = ""
            SPOTIFY.access = None
            save_config()
            return redirect("/spotify")
        return show(spotify_steps(SPOTIFY.ready(), c.get("client_id") or "", SPOTIFY.redirect()))

    # one key per start of the server, in the setup page's own forms: no other web page can send them
    FORM_KEY = secrets.token_urlsafe(24)

    def _is_own_page(self):
        """Only this PC's own browser, on this address: no other device, and no web page elsewhere whose name
        points at 127.0.0.1."""
        own = {f"127.0.0.1:{CFG['port']}", f"localhost:{CFG['port']}"}
        origin = self.headers.get("Origin")
        return (
            self._on_this_pc()
            and self.headers.get("Host") in own
            and (not origin or origin in {"http://" + host for host in own})
        )

    def _discord_setup(self):
        """One-time Discord connection. The secret comes in by POST; it is never shown again and never logged."""
        if not self._is_own_page():
            url = f"http://127.0.0.1:{CFG['port']}/discord"
            return self._send(403, {"error": f"open this on the laptop itself: {url}"})
        c = DISCORD.cfg()
        client_id, has_keys = c.get("client_id") or "", bool(c.get("client_id") and c.get("client_secret"))
        page = discord_page(DISCORD.status, DISCORD.note, client_id, has_keys, self.FORM_KEY)
        return self._send(200, page, "text/html")

    def _discord_form(self):
        """A button on the setup page: save, connect or forget."""
        length = max(0, min(int(self.headers.get("Content-Length") or 0), 4096))
        form = parse_qs(self.rfile.read(length).decode("utf-8", "replace"))
        key, do = form.get("key", [""])[0], form.get("do", [""])[0]
        if not self._is_own_page() or not hmac.compare_digest(key.encode(), self.FORM_KEY.encode()):
            return self._send(403, {"error": "forbidden"})
        if do == "save":
            client_id = form.get("client_id", [""])[0].strip()
            secret = form.get("client_secret", [""])[0].strip()
            if not re.fullmatch(r"\d{15,24}", client_id) or not re.fullmatch(r"[\w-]{20,64}", secret, re.A):
                return self._send(400, discord_bad_keys(), "text/html")
            DISCORD.setup(client_id, secret)
        elif do == "connect":
            DISCORD.connect()
        elif do == "forget":
            DISCORD.forget()
        else:
            return self._send(400, {"error": "unknown button"})
        log.info("discord setup: %s", do)
        self.send_response(303)
        self.send_header("Location", "/discord")
        self.send_header("Content-Length", "0")
        return self.end_headers()

    def _start_stream(self):
        """Server-sent events: the answer stays open and lines are added."""
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()

    def _discord_live(self):
        """The whole Discord state when something changed; only who is talking when just that changed."""
        self._start_stream()
        DISCORD.join()
        seen = (-1, -1)
        try:
            self.wfile.write(b"retry: 2000\n\n")
            while True:
                now = DISCORD.wait(seen, 10)
                if now == seen:
                    self.wfile.write(b": ping\n\n")
                else:
                    all_new = now[0] != seen[0]
                    news = DISCORD.state() if all_new else {"speak": sorted(DISCORD.talking)}
                    seen = now
                    self.wfile.write(b"data: " + json.dumps(news).encode() + b"\n\n")
                self.wfile.flush()
        except OSError:
            return  # the panel went away
        finally:
            DISCORD.leave()

    def _events(self):
        """One line per change (see Events); a comment every 15 s keeps the line open."""
        self._start_stream()
        ver, quiet_since = EVENTS.ver, time.time()
        try:
            self.wfile.write(b"retry: 3000\n\n")
            self.wfile.flush()
            while True:
                SAMPLER.touch()  # a panel is watching: keep sampling (and so noticing changes)
                now_ver = EVENTS.wait(ver, 5)
                if now_ver != ver:
                    ver, quiet_since = now_ver, time.time()
                    self.wfile.write(f"data: {ver}\n\n".encode())
                elif time.time() - quiet_since > 15:
                    quiet_since = time.time()
                    self.wfile.write(b": ping\n\n")
                else:
                    continue
                self.wfile.flush()
        except OSError:
            return  # the panel went away

    def _viz(self):
        """One line of 24 hex bytes (the spectrum) per frame, while the standby shows music."""
        self._start_stream()
        VIZ.join()
        seq = VIZ.seq
        try:
            self.wfile.write(b"retry: 2000\n\n")
            self.wfile.flush()
            while True:
                new, frame = VIZ.wait(seq, 3)
                if new == seq:
                    self.wfile.write(b": ping\n\n")  # silence or capture restarting: keep the line open
                else:
                    seq = new
                    self.wfile.write(b"data: " + frame.hex().encode() + b"\n\n")
                self.wfile.flush()
        except OSError:
            return  # the panel went away
        finally:
            VIZ.leave()

    API = {
        "/api/stats": _stats,
        "/api/lights-window": _lights_window_state,
        "/api/events": _events,
        "/api/viz": _viz,
        "/api/tabletfile": _tablet_file,
        "/api/art": _art,
        "/api/appicon": lambda self: self._icon(app_icon(self._param("id"))),
        "/api/mixicon": lambda self: self._icon(mix_icon(self._param("key"))),
        "/api/lyrics": _lyrics,
        "/api/spotify": _spotify,
        "/api/discord/live": _discord_live,
        "/api/discord/servers": lambda self: self._discord_list(DISCORD.servers),
        "/api/discord/channels": lambda self: self._discord_list(
            lambda: DISCORD.voice_channels(re.sub(r"\D", "", self._param("id"))[:24])
        ),
        "/api/steam/art": _steam_art,
        "/api/photo": _photo,
        "/api/shot": _screenshot,
        "/api/remote": lambda self: REMOTE.serve(self),
        "/api/hook/send": lambda self: self._send(405, "In the shortcut, set Method to POST", "text/plain"),
    }

    def do_POST(self):
        path = urlparse(self.path).path
        if path == "/discord":
            return self._discord_form()
        if not self._client_ok() or not self._authed():
            return self._send(401, {"error": "unauthorized"})
        if path == "/api/hook/send":
            try:
                return remote.receive(self)
            except Exception as e:
                log.warning("send to PC failed: %r", e)
                return self._send(500, "That did not work", "text/plain")
        name = path.rsplit("/", 1)[1]
        if path.startswith("/api/lights-window/") and self._is_own_page():
            fn = partial(LIGHTS_WINDOW.do, name)
        elif path.startswith("/api/action/"):
            fn = ACTIONS.get(name)
        else:
            return self._send(404, {"error": "not found"})
        if not fn:
            return self._send(404, {"error": f"unknown action {name}"})
        length = min(int(self.headers.get("Content-Length") or 0), 4096)
        try:
            body = json.loads(self.rfile.read(length) or b"{}")
            result = fn(body)
            SAMPLER.wake.set()  # show the effect on the very next poll
            if not body.get("live") and name != "light.live":  # slider drags send ~10/s: don't flood the log
                log.info("action %s %s", name, body)
            return self._send(200, {"ok": True, **(result if isinstance(result, dict) else {})})
        except Exception as e:
            log.exception("action %s failed", name)
            return self._send(500, {"error": str(e)})


class Server(ThreadingHTTPServer):
    daemon_threads = True
    # Windows refuses connections beyond this, and a page full of covers opens many at once (the default is 5)
    request_queue_size = 64


def _make_icons():
    for app in list(CFG["apps"]):
        app_icon(app)


def main():
    srv = Server(("0.0.0.0", CFG["port"]), Handler)
    threading.Thread(target=ONAIR.loop, daemon=True).start()
    threading.Thread(target=TabletGuard().loop, daemon=True).start()
    DISCORD.start()
    STEAM.start()
    log.info("listening on %s", panel_url().split("?")[0])
    threading.Thread(target=_make_icons, daemon=True).start()  # so the first page has them
    srv.serve_forever()
