"""Browse the Spotify library and start music from the tablet."""

import base64
import hashlib
import json
import secrets
import socket
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlencode

from panel.apps import launch
from panel.config import CFG, log, save_config
from panel.sampler import SAMPLER


class SpotifyError(RuntimeError):
    def __init__(self, code, reason, msg):
        super().__init__(
            {
                "NO_ACTIVE_DEVICE": "no Spotify device is active",
                "PREMIUM_REQUIRED": "Spotify Premium is needed",
            }.get(reason, msg)
        )
        self.code, self.reason = code, reason


class Spotify:
    """Spotify Web API, 'Personal' (development) tier: the app owner needs Premium, up to 5 users, PKCE login (no
    client secret). Set up once on the laptop at http://127.0.0.1:8765/spotify. The refresh token lives in config.json.
    Paths follow the 2026 API changes: /playlists/{id}/items (not /tracks), search limit max 10."""

    AUTH, API = "https://accounts.spotify.com", "https://api.spotify.com/v1"
    SCOPES = (
        "user-read-playback-state user-modify-playback-state user-read-currently-playing user-read-recently-played "
        "playlist-read-private playlist-read-collaborative user-library-read"
    )

    def __init__(self):
        self.access, self.exp, self.pkce = None, 0.0, {}
        self.lock = threading.Lock()
        self.cache = {}  # view key -> (time, data): back/forward is instant

    @staticmethod
    def cfg():
        return CFG.setdefault("spotify", {"client_id": "", "refresh_token": ""})

    def ready(self):
        c = self.cfg()
        return bool(c.get("client_id") and c.get("refresh_token"))

    @staticmethod
    def redirect():
        return f"http://127.0.0.1:{CFG['port']}/spotify/callback"

    # --- login (on the laptop only: Spotify sends the browser back to 127.0.0.1)
    def login_url(self):
        verifier = secrets.token_urlsafe(72)[:96]
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
        self.pkce = {"state": secrets.token_urlsafe(16), "verifier": verifier}
        return (
            self.AUTH
            + "/authorize?"
            + urlencode(
                {
                    "client_id": self.cfg()["client_id"],
                    "response_type": "code",
                    "redirect_uri": self.redirect(),
                    "scope": self.SCOPES,
                    "code_challenge_method": "S256",
                    "code_challenge": challenge,
                    "state": self.pkce["state"],
                }
            )
        )

    def callback(self, code, state):
        if not state or state != self.pkce.get("state"):
            raise ValueError("this login link is old: start again")
        self._token(
            {
                "grant_type": "authorization_code",
                "code": code,
                "redirect_uri": self.redirect(),
                "client_id": self.cfg()["client_id"],
                "code_verifier": self.pkce["verifier"],
            }
        )
        self.pkce = {}
        log.info("spotify connected")

    def _token(self, form):
        req = urllib.request.Request(
            self.AUTH + "/api/token",
            data=urlencode(form).encode(),
            headers={"Content-Type": "application/x-www-form-urlencoded"},
        )
        j = json.loads(urllib.request.urlopen(req, timeout=10).read())
        self.access, self.exp = j["access_token"], time.time() + int(j.get("expires_in", 3600)) - 60
        if j.get("refresh_token"):  # Spotify may rotate it: always keep the newest
            self.cfg()["refresh_token"] = j["refresh_token"]
            save_config()

    def token(self):
        with self.lock:
            if self.access and time.time() < self.exp:
                return self.access
            if not self.ready():
                raise RuntimeError("Spotify isn't connected yet: open 127.0.0.1:8765/spotify on the laptop")
            try:
                self._token(
                    {
                        "grant_type": "refresh_token",
                        "refresh_token": self.cfg()["refresh_token"],
                        "client_id": self.cfg()["client_id"],
                    }
                )
            except urllib.error.HTTPError as e:
                if e.code in (400, 401):  # revoked or expired: a new login is needed
                    self.cfg()["refresh_token"] = ""
                    save_config()
                    raise RuntimeError(
                        "the Spotify login expired: connect again at 127.0.0.1:8765/spotify on the laptop"
                    )
                raise
            return self.access

    def call(self, method, path, params=None, body=None, _retry=True):
        url = self.API + path + ("?" + urlencode(params) if params else "")
        data = json.dumps(body).encode() if body is not None else (b"" if method in ("PUT", "POST") else None)
        req = urllib.request.Request(
            url,
            data=data,
            method=method,
            headers={"Authorization": "Bearer " + self.token(), "Content-Type": "application/json"},
        )
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                raw = r.read()
                if method != "GET":
                    return None  # the reply to a command isn't always JSON, and nothing needs it
                return json.loads(raw) if raw.strip() else None
        except urllib.error.HTTPError as e:
            if e.code == 401 and _retry:
                self.access = None
                return self.call(method, path, params, body, False)
            try:
                err = json.loads(e.read()).get("error") or {}
                msg = err.get("message") if isinstance(err, dict) else str(err)
                reason = err.get("reason", "") if isinstance(err, dict) else ""
            except Exception:
                msg, reason = f"HTTP {e.code}", ""
            raise SpotifyError(e.code, reason, msg or f"HTTP {e.code}") from None

    # --- compact shapes for the panel
    @staticmethod
    def _img(images, want=240):
        imgs = sorted((i for i in (images or []) if i.get("url")), key=lambda i: i.get("width") or 0)
        for i in imgs:
            if (i.get("width") or 0) >= want:
                return i["url"]
        return imgs[-1]["url"] if imgs else None

    def _track(self, t, img=None):
        if not t or t.get("type", "track") != "track" or not t.get("uri") or t.get("is_local"):
            return None
        return {
            "k": "track",
            "uri": t["uri"],
            "name": t.get("name") or "",
            "ms": t.get("duration_ms") or 0,
            "sub": ", ".join(a.get("name", "") for a in t.get("artists") or []),
            "img": img or self._img((t.get("album") or {}).get("images"), 64),
            "album": (t.get("album") or {}).get("uri"),
        }

    def _album(self, a):
        if not a or not a.get("uri"):
            return None
        year = (a.get("release_date") or "")[:4]
        return {
            "k": "album",
            "uri": a["uri"],
            "id": a.get("id"),
            "name": a.get("name") or "",
            "img": self._img(a.get("images")),
            "sub": " · ".join(
                x for x in [", ".join(r.get("name", "") for r in a.get("artists") or []), year] if x
            ),
        }

    def _playlist(self, p):
        if not p or not p.get("uri"):
            return None
        n = (p.get("items") or p.get("tracks") or {}).get("total")
        owner = (p.get("owner") or {}).get("display_name") or ""
        return {
            "k": "playlist",
            "uri": p["uri"],
            "id": p.get("id"),
            "name": p.get("name") or "",
            "img": self._img(p.get("images")),
            "sub": " · ".join(x for x in [owner, f"{n} songs" if n is not None else ""] if x),
        }

    def _artist(self, a):
        if not a or not a.get("uri"):
            return None
        return {
            "k": "artist",
            "uri": a["uri"],
            "id": a.get("id"),
            "name": a.get("name") or "",
            "img": self._img(a.get("images")),
            "sub": "Artist",
        }

    @staticmethod
    def _clean(xs):
        return [x for x in xs if x]

    # --- views
    def view(self, v, id_="", q="", offset=0):
        key = (v, id_, q, offset)
        hit = self.cache.get(key)
        ttl = 0 if v == "queue" else 120
        if hit and time.time() - hit[0] < ttl:
            return hit[1]
        out = getattr(self, "_v_" + v)(id_, q, offset)
        self.cache[key] = (time.time(), out)
        if len(self.cache) > 80:
            self.cache = dict(list(self.cache.items())[-40:])
        return out

    def _v_home(self, *_):
        with ThreadPoolExecutor(3) as ex:
            rec = ex.submit(self.call, "GET", "/me/player/recently-played", {"limit": 30})
            pls = ex.submit(self.call, "GET", "/me/playlists", {"limit": 50})
            alb = ex.submit(self.call, "GET", "/me/albums", {"limit": 50})
            recent, seen = [], set()
            for it in (rec.result() or {}).get("items", []):
                a = self._album((it.get("track") or {}).get("album"))
                if a and a["uri"] not in seen:
                    seen.add(a["uri"])
                    recent.append(a)
            return {
                "recent": recent[:12],
                "playlists": self._clean(map(self._playlist, (pls.result() or {}).get("items", []))),
                "albums": self._clean(
                    self._album(x.get("album")) for x in (alb.result() or {}).get("items", [])
                ),
            }

    def _v_liked(self, _id, _q, offset):
        j = self.call("GET", "/me/tracks", {"limit": 50, "offset": int(offset)})
        return {
            "title": "Liked songs",
            "tracks": self._clean(self._track(x.get("track")) for x in j.get("items", [])),
            "total": j.get("total", 0),
            "offset": int(offset),
        }

    def _v_playlist(self, pid, *_):
        meta = self.call(
            "GET", f"/playlists/{pid}", {"fields": "name,uri,images,owner(display_name),description"}
        )
        tracks, offset = [], 0
        while offset < 300:
            j = self.call("GET", f"/playlists/{pid}/items", {"limit": 100, "offset": offset})
            for it in j.get("items", []):
                tracks.append(self._track(it.get("item") or it.get("track")))
            offset += 100
            if not j.get("next"):
                break
        return {
            "title": meta.get("name"),
            "uri": meta.get("uri"),
            "img": self._img(meta.get("images"), 300),
            "sub": (meta.get("owner") or {}).get("display_name") or "",
            "tracks": self._clean(tracks),
        }

    def _v_album(self, aid, *_):
        a = self.call("GET", f"/albums/{aid}")
        img = self._img(a.get("images"), 64)
        info = self._album(a)
        return {
            "title": a.get("name"),
            "uri": a.get("uri"),
            "img": self._img(a.get("images"), 300),
            "sub": info["sub"] if info else "",
            "tracks": self._clean(self._track(t, img) for t in (a.get("tracks") or {}).get("items", [])),
        }

    def _v_artist(self, aid, *_):
        a = self.call("GET", f"/artists/{aid}")
        try:
            albs = self.call("GET", f"/artists/{aid}/albums", {"include_groups": "album,single", "limit": 20})
        except SpotifyError:
            albs = self.call("GET", f"/artists/{aid}/albums", {"include_groups": "album,single", "limit": 10})
        return {
            "title": a.get("name"),
            "uri": a.get("uri"),
            "img": self._img(a.get("images"), 300),
            "sub": "Artist",
            "albums": self._clean(map(self._album, albs.get("items", []))),
        }

    def _v_search(self, _id, q, _o):
        if len(q.strip()) < 2:
            return {}
        j = self.call(
            "GET", "/search", {"q": q.strip()[:100], "type": "track,album,artist,playlist", "limit": 10}
        )
        return {
            "tracks": self._clean(map(self._track, (j.get("tracks") or {}).get("items", []))),
            "albums": self._clean(map(self._album, (j.get("albums") or {}).get("items", []))),
            "artists": self._clean(map(self._artist, (j.get("artists") or {}).get("items", []))),
            "playlists": self._clean(map(self._playlist, (j.get("playlists") or {}).get("items", []))),
        }

    def _v_queue(self, *_):
        j = self.call("GET", "/me/player/queue") or {}
        st = self.call("GET", "/me/player") or {}
        return {
            "now": self._track(j.get("currently_playing")),
            "tracks": self._clean(map(self._track, j.get("queue", [])))[:30],
            "shuffle": bool(st.get("shuffle_state")),
            "device": (st.get("device") or {}).get("name"),
        }

    # --- playing
    def _device(self):
        """Where to play: whatever is playing now (PC, phone...), else this PC (Spotify is started if
        needed).
        """

        def devices():
            return (self.call("GET", "/me/player/devices") or {}).get("devices", [])

        devs = devices()
        act = next((d for d in devs if d.get("is_active")), None)
        if act:
            return act["id"]
        host = socket.gethostname().lower()
        pc = sorted(
            (d for d in devs if (d.get("type") or "").lower() == "computer"),
            key=lambda d: (d.get("name") or "").lower() != host,
        )
        if pc:
            return pc[0]["id"]
        if "spotify" in CFG["apps"]:
            launch("spotify")
            for _ in range(15):  # Spotify shows up as a device a few seconds after it starts
                time.sleep(1)
                pc = [d for d in devices() if (d.get("type") or "").lower() == "computer"]
                if pc:
                    return pc[0]["id"]
        raise RuntimeError("no Spotify device found: open Spotify on the PC")

    def play(self, b):
        dev = self._device()
        ctx, track, uris = b.get("context"), b.get("track"), b.get("uris")
        if b.get("shuffle") is not None:
            self.call(
                "PUT", "/me/player/shuffle", {"state": "true" if b["shuffle"] else "false", "device_id": dev}
            )
        if ctx:
            body = {"context_uri": str(ctx)}
            if track and not ctx.startswith("spotify:artist:"):
                body["offset"] = {"uri": str(track)}
        elif uris:
            uris = [str(u) for u in uris][:100]
            body = {"uris": uris}
            if track in uris:
                body["offset"] = {"uri": str(track)}
        elif track:
            body = {"uris": [str(track)]}
        else:
            body = None  # plain resume
        self.call("PUT", "/me/player/play", {"device_id": dev}, body)
        self.cache = {k: v for k, v in self.cache.items() if k[0] != "queue"}
        threading.Timer(1.0, SAMPLER.wake.set).start()  # the now-playing card catches up quickly

    def queue(self, uri):
        self.call("POST", "/me/player/queue", {"uri": str(uri), "device_id": self._device()})

    def shuffle(self, on):
        self.call(
            "PUT", "/me/player/shuffle", {"state": "true" if on else "false", "device_id": self._device()}
        )


SPOTIFY = Spotify()
