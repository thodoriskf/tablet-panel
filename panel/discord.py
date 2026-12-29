"""Discord on the Gaming page: the call and who talks, mute, volumes, voice channels, new messages, soundboard.

Everything goes through the Discord app on this PC (discord_pipe.py). It is set up once, on the PC itself, at
http://127.0.0.1:8765/discord: a free Discord application of your own (client id and secret), then "Authorize"
inside Discord. The keys and the login stay in config.json, and the secret is only ever sent to discord.com.
Messages are kept in memory only, and never written to the log.
"""

import json
import queue
import threading
import time
import urllib.error
import urllib.request
import uuid
from collections import deque
from urllib.parse import urlencode

from panel.config import CFG, log, save_config
from panel.discord_pipe import CLOSE, HANDSHAKE, MESSAGE, PING, PONG, Closed, Pipe

SCOPES = ["identify", "rpc", "rpc.voice.read", "rpc.voice.write", "rpc.notifications.read"]
TOKEN_URL = "https://discord.com/api/oauth2/token"
ALWAYS = ("VOICE_CHANNEL_SELECT", "VOICE_SETTINGS_UPDATE", "VOICE_CONNECTION_STATUS", "NOTIFICATION_CREATE")
IN_CALL = (
    "VOICE_STATE_CREATE",
    "VOICE_STATE_UPDATE",
    "VOICE_STATE_DELETE",
    "SPEAKING_START",
    "SPEAKING_STOP",
)
VOICE_CHANNEL_TYPES = (2, 13)  # normal and stage
DAY = 24 * 3600


class DiscordError(RuntimeError):
    """Discord refused a request."""

    def __init__(self, code, message):
        super().__init__(message or f"Discord error {code}")
        self.code = code


def _person(voice_state):
    """One person in a voice channel. "off" and "vol" are how this PC hears them; nobody else notices."""
    user, voice = voice_state.get("user") or {}, voice_state.get("voice_state") or {}
    return {
        "id": str(user.get("id") or ""),
        "name": voice_state.get("nick") or user.get("global_name") or user.get("username") or "?",
        "avatar": user.get("avatar"),
        "bot": bool(user.get("bot")),
        "mute": bool(voice.get("self_mute") or voice.get("mute") or voice.get("suppress")),
        "deaf": bool(voice.get("self_deaf") or voice.get("deaf")),
        "off": bool(voice_state.get("mute")),
        "vol": round(voice_state.get("volume", 100) or 0),
    }


def _fetch_token(form):
    request = urllib.request.Request(
        TOKEN_URL,
        data=urlencode(form).encode(),
        # Discord turns away Python's own User-Agent
        headers={"Content-Type": "application/x-www-form-urlencoded", "User-Agent": "desk-panel/1.0"},
    )
    with urllib.request.urlopen(request, timeout=15) as r:
        return json.loads(r.read())


class Discord:
    """One background thread keeps the connection. state() is everything the Gaming page shows."""

    MAX_CHANNELS = 6
    MAX_SOUNDS = 24

    def __init__(self, cfg, save, open_pipe=Pipe.open, fetch_token=_fetch_token):
        self._all_cfg, self._save = cfg, save
        self._open_pipe, self._fetch_token = open_pipe, fetch_token
        self._cond = threading.Condition()
        # these go up when something changed, and when somebody starts or stops talking
        self.version = self.talk_version = 0
        self.status, self.note = "off", ""  # setup, off, login, asking (Authorize is on the screen) or on
        self._login_wanted = False
        self._viewers = 0
        self._pipe, self._pending, self._jobs = None, {}, queue.Queue()
        self._wake, self._ready = threading.Event(), threading.Event()
        self._servers = {}  # id -> name
        self.messages = deque(maxlen=12)
        self._clear()

    def _clear(self):
        self.me, self.channel, self.people, self.talking = None, None, {}, set()
        self.mute = self.deaf = False
        self.ping, self.sounds = None, None
        self._server_id = ""  # the server that the call is on
        self._occupied = {}  # channel id -> the people in it, for the channels on the page
        self._followed = None  # the voice channel whose events we get

    def cfg(self):
        empty = {
            "client_id": "",
            "client_secret": "",
            "access_token": "",
            "refresh_token": "",
            "expires": 0,
            "favs": [],
            "recent": [],
        }
        return self._all_cfg.setdefault("discord", empty)

    def start(self):
        threading.Thread(target=self._loop, daemon=True, name="discord").start()

    # --- for the panels
    def _changed(self, talking=False):
        with self._cond:
            if talking:
                self.talk_version += 1
            else:
                self.version += 1
            self._cond.notify_all()

    def _set_status(self, status, note=""):
        if (status, note) != (self.status, self.note):
            self.status, self.note = status, note
            self._changed()

    def wait(self, seen, timeout):
        """Returns when (version, talk_version) is not `seen` any more, or after the timeout."""
        with self._cond:
            self._cond.wait_for(lambda: (self.version, self.talk_version) != seen, timeout)
            return self.version, self.talk_version

    def join(self):
        """Somebody opened the Gaming page."""
        with self._cond:
            self._viewers += 1
        self._jobs.put("look")

    def leave(self):
        with self._cond:
            self._viewers -= 1

    def channels(self):
        """Voice channels worth a button: the chosen ones first, then the ones used lately."""
        c, out = self.cfg(), {}
        for fav, channels in ((True, c.get("favs")), (False, c.get("recent"))):
            for x in channels or []:
                out.setdefault(x["id"], {**x, "fav": fav, "people": self._occupied.get(x["id"], [])})
        return list(out.values())[: self.MAX_CHANNELS]

    def usable_sounds(self):
        """Discord's own sounds, and those of the server the call is on. Discord plays the sounds of other servers
        only with Nitro, and doesn't tell programs who has that."""
        return [s for s in self.sounds or [] if s["guild"] in ("0", self._server_id)][: self.MAX_SOUNDS]

    def state(self):
        me = str((self.me or {}).get("id") or "")
        people = sorted(self.people.values(), key=lambda p: (p["id"] != me, p["name"].lower()))
        return {
            "status": self.status,
            "note": self.note,
            "me": me,
            "mute": self.mute,
            "deaf": self.deaf,
            "ping": self.ping,
            "call": {**self.channel, "people": people} if self.channel else None,
            "speak": sorted(self.talking),
            "channels": self.channels(),
            "sounds": self.usable_sounds(),
            "msgs": list(self.messages),
        }

    def summary(self):
        """The little that every page needs, once a second."""
        return {
            "status": self.status,
            "call": {"name": self.channel["name"], "n": len(self.people)} if self.channel else None,
            "mute": self.mute,
            "deaf": self.deaf,
            "msg": self.messages[0] if self.messages else None,
        }

    # --- the connection
    def _loop(self):
        while True:
            try:
                self._session()
            except OSError as e:  # closed, no answer, or no internet
                log.info("discord: %s", e)
            except Exception:
                log.exception("discord failed")
            self._drop()
            self._wake.wait(5)
            self._wake.clear()

    def _drop(self):
        pipe, self._pipe = self._pipe, None
        if pipe:
            pipe.close()
        self._fail_pending()
        had_call = self.channel
        self._clear()
        if had_call or self.status in ("on", "asking"):
            self._set_status("off")
            self._changed()

    def _fail_pending(self):
        for done, answer in list(self._pending.values()):
            answer["error"] = Closed("Discord closed")
            done.set()
        self._pending.clear()

    def _session(self):
        """From connecting until Discord closes."""
        c = self.cfg()
        if not (c.get("client_id") and c.get("client_secret")):
            return self._set_status("setup")
        pipe = self._open_pipe()
        if not pipe:
            return self._set_status("off", "Discord isn't running on the PC")
        self._pipe = pipe
        self._ready.clear()
        self._jobs = queue.Queue()
        threading.Thread(target=self._read, args=(pipe,), daemon=True, name="discord-read").start()
        pipe.write(HANDSHAKE, {"v": 1, "client_id": c["client_id"]})
        if not self._ready.wait(10) or self._pipe is not pipe:
            raise Closed("no answer to the handshake")
        while not self._login(c):
            self._set_status("login", self.note)
            while not self._login_wanted and self._pipe is pipe:  # until Connect is pressed on the PC
                self._wake.wait(5)
                self._wake.clear()
            if self._pipe is not pipe:
                return None
        log.info("discord connected")
        self._follow()
        self._set_status("on")
        self._changed()
        self._work(pipe)
        raise Closed("Discord closed")

    def _work(self, pipe):
        """Asks Discord what it doesn't tell by itself, only while the Gaming page is open somewhere."""
        looked = 0.0
        while self._pipe is pipe:
            try:
                job = self._jobs.get(timeout=2)
            except queue.Empty:
                job = "idle"
            if job == "channel":
                self._load_call()
            elif job in ("idle", "look") and self._viewers:
                if self.channel:
                    if self.sounds is None:
                        self._load_sounds()
                elif job == "look" or time.time() - looked > 8:
                    self._look()
                    looked = time.time()

    def _read(self, pipe):
        """Its own thread: every message from Discord, until the pipe closes."""
        try:
            while True:
                kind, m = pipe.read()
                if kind == PING:
                    pipe.write(PONG, m)
                elif kind == CLOSE:
                    self.note = str(m.get("message") or "")[:120]
                    raise Closed(f"{m.get('code')} {self.note}")
                elif kind == MESSAGE:
                    self._received(m)
        except (Closed, ValueError, TypeError) as e:
            log.info("discord: %s", e)
        finally:
            if self._pipe is pipe:
                self._pipe = None
                pipe.close()
                self._fail_pending()
                self._jobs.put("end")
                self._wake.set()

    def _received(self, m):
        waiting = self._pending.pop(m.get("nonce"), None)
        if waiting:
            done, answer = waiting
            if m.get("evt") == "ERROR":
                d = m.get("data") or {}
                answer["error"] = DiscordError(d.get("code"), str(d.get("message") or ""))
            else:
                answer["data"] = m.get("data")
            done.set()
        elif m.get("cmd") == "DISPATCH":
            try:
                self._event(m.get("evt"), m.get("data") or {})
            except Exception:
                log.exception("discord event %s", m.get("evt"))

    def ask(self, command, args=None, event=None, timeout=8):
        """Sends one command and waits for its answer."""
        pipe = self._pipe
        if not pipe:
            raise RuntimeError("Discord isn't connected")
        nonce, done, answer = str(uuid.uuid4()), threading.Event(), {}
        self._pending[nonce] = (done, answer)
        message = {"cmd": command, "nonce": nonce, "args": args or {}}
        if event:
            message["evt"] = event
        try:
            pipe.write(MESSAGE, message)
            if not done.wait(timeout):
                raise TimeoutError("Discord did not answer")
        finally:
            self._pending.pop(nonce, None)
        if "error" in answer:
            raise answer["error"]
        return answer.get("data")

    # --- login
    def _get_token(self, form):
        c = self.cfg()
        try:
            got = self._fetch_token(
                {"client_id": c["client_id"], "client_secret": c["client_secret"], **form}
            )
        except urllib.error.HTTPError as e:
            try:
                why = json.loads(e.read())
                why = why.get("error_description") or why.get("error")
            except Exception:
                why = None
            raise DiscordError(e.code, str(why or f"HTTP {e.code}")) from None
        c.update(
            access_token=got["access_token"],
            refresh_token=got.get("refresh_token") or c.get("refresh_token", ""),
            expires=int(time.time() + int(got.get("expires_in", 7 * DAY))),
        )
        self._save()

    def _enter(self):
        answer = self.ask("AUTHENTICATE", {"access_token": self.cfg()["access_token"]})
        self.me = (answer or {}).get("user") or {}

    def _login(self, c):
        """True when logged in. Discord's own question appears only after Connect was pressed on the PC."""
        wanted, self._login_wanted = self._login_wanted, False
        self.note = ""
        if not wanted:
            return bool(c.get("access_token")) and self._login_again(c)
        self._set_status("asking", "Press Authorize in the Discord window on the PC")
        try:
            answer = self.ask("AUTHORIZE", {"client_id": c["client_id"], "scopes": SCOPES}, timeout=180)
            self._get_token({"grant_type": "authorization_code", "code": (answer or {}).get("code")})
            self._enter()
            return True
        except (DiscordError, TimeoutError) as e:
            log.info("discord authorize: %s (%s)", e, getattr(e, "code", ""))
            self.note = str(e)[:160]
            return False

    def _login_again(self, c):
        """With the saved login. It is renewed on its last day, or when Discord refuses it."""
        for renew in (c.get("expires", 0) - time.time() < DAY, True):
            if renew and not c.get("refresh_token"):
                return False
            try:
                if renew:
                    self._get_token({"grant_type": "refresh_token", "refresh_token": c["refresh_token"]})
                self._enter()
                return True
            except DiscordError as e:
                log.info("discord login: %s (%s)", e, e.code)
                if renew:
                    break
        c.update(access_token="", refresh_token="", expires=0)
        self._save()
        self.note = "The login ran out"
        return False

    def connect(self):
        self._login_wanted = True
        self._wake.set()

    def _start_over(self):
        pipe = self._pipe
        if pipe:
            pipe.close()
        self._wake.set()

    def setup(self, client_id, secret):
        self.cfg().update(
            client_id=client_id, client_secret=secret, access_token="", refresh_token="", expires=0
        )
        self._save()
        self._login_wanted = True
        self._start_over()

    def forget(self):
        self.cfg().update(client_id="", client_secret="", access_token="", refresh_token="", expires=0)
        self._save()
        self.messages.clear()
        self._start_over()

    # --- following what happens
    def _subscribe(self, event, args=None, off=False):
        try:
            self.ask("UNSUBSCRIBE" if off else "SUBSCRIBE", args, event)
        except (DiscordError, TimeoutError) as e:
            log.info("discord: can't follow %s: %s", event, e)

    def _follow(self):
        for event in ALWAYS:
            self._subscribe(event)
        self._voice_settings(self.ask("GET_VOICE_SETTINGS") or {})
        self._load_call()

    def _voice_settings(self, d):
        self.mute, self.deaf = bool(d.get("mute", self.mute)), bool(d.get("deaf", self.deaf))

    def _server_name(self, server_id):
        if server_id and server_id not in self._servers:
            try:
                server = self.ask("GET_GUILD", {"guild_id": server_id}) or {}
                self._servers[server_id] = server.get("name") or ""
            except (DiscordError, TimeoutError):
                self._servers[server_id] = ""
        return self._servers.get(server_id, "")

    def _load_call(self):
        """Which voice channel are we in? Follow the people in it, and stop following the one before."""
        channel = self.ask("GET_SELECTED_VOICE_CHANNEL") or {}
        channel_id = str(channel.get("id") or "") or None
        if self._followed and self._followed != channel_id:
            for event in IN_CALL:
                self._subscribe(event, {"channel_id": self._followed}, off=True)
            self._followed = None
        if not channel_id:
            self.channel, self.people, self.talking, self.ping = None, {}, set(), None
            self._server_id = ""
            if self._viewers:
                self._look()
            return self._changed()
        server_id = str(channel.get("guild_id") or "")
        server = self._server_name(server_id)
        self.people = {p["id"]: p for p in map(_person, channel.get("voice_states") or [])}
        self.talking &= set(self.people)
        self._server_id = server_id
        self.channel = {"id": channel_id, "name": channel.get("name") or "Call", "guild": server}
        if self._followed != channel_id:
            self._followed = channel_id
            for event in IN_CALL:
                self._subscribe(event, {"channel_id": channel_id})
            if server_id:  # not for private calls
                self._remember(self.channel)
        return self._changed()

    def _remember(self, channel):
        c = self.cfg()
        others = [x for x in c.get("recent") or [] if x["id"] != channel["id"]]
        recent = [dict(channel), *others][: self.MAX_CHANNELS]
        if recent != c.get("recent"):
            c["recent"] = recent
            self._save()

    def _look(self):
        """Who is in the channels on the page?"""
        found = {}
        for x in self.channels():
            try:
                channel = self.ask("GET_CHANNEL", {"channel_id": x["id"]}, timeout=4) or {}
                people = map(_person, channel.get("voice_states") or [])
                found[x["id"]] = [{k: p[k] for k in ("id", "name", "avatar")} for p in people]
            except (DiscordError, TimeoutError):
                found[x["id"]] = []
        if found != self._occupied:
            self._occupied = found
            self._changed()

    def _load_sounds(self):
        """The soundboard isn't in Discord's documentation: when it refuses, the page shows no sounds."""
        try:
            got = self.ask("GET_SOUNDBOARD_SOUNDS") or []
            if isinstance(got, dict):
                got = got.get("soundboard_sounds") or got.get("sounds") or []
            self.sounds = [
                {
                    "id": str(s["sound_id"]),
                    "guild": str(s.get("guild_id") or "0"),
                    "name": str(s.get("name") or "")[:40],
                    "emoji": s.get("emoji_name") if not s.get("emoji_id") else None,
                }
                for s in got
                if s.get("sound_id") and s.get("available", True)
            ]
        except (DiscordError, TimeoutError) as e:
            log.info("discord: no soundboard: %s", e)
            self.sounds = []
        self._changed()

    def _event(self, event, d):
        """Something happened in Discord. Tells the panels only when it changes what they show."""
        if event == "READY":
            return self._ready.set()
        if event == "VOICE_CHANNEL_SELECT":
            return self._jobs.put("channel")
        if event == "SPEAKING_START":
            self.talking.add(str(d.get("user_id")))
            return self._changed(talking=True)
        if event == "SPEAKING_STOP":
            self.talking.discard(str(d.get("user_id")))
            return self._changed(talking=True)
        if event in ("VOICE_STATE_CREATE", "VOICE_STATE_UPDATE"):
            p = _person(d)
            if self.people.get(p["id"]) == p:
                return None
            self.people = {**self.people, p["id"]: p}
        elif event == "VOICE_STATE_DELETE":
            gone = _person(d)["id"]
            self.people = {k: p for k, p in self.people.items() if k != gone}
            self.talking.discard(gone)
        elif event == "VOICE_SETTINGS_UPDATE":
            before = self.mute, self.deaf
            self._voice_settings(d)
            if before == (self.mute, self.deaf):
                return None
        elif event == "VOICE_CONNECTION_STATUS":
            ping = round(d.get("last_ping") or d.get("average_ping") or 0) or None
            if ping == self.ping or not self.channel:
                return None
            self.ping = ping
        elif event == "NOTIFICATION_CREATE":
            message = {
                "id": str((d.get("message") or {}).get("id") or uuid.uuid4()),
                "title": str(d.get("title") or "")[:100],
                "body": str(d.get("body") or "")[:300],
                "icon": d.get("icon_url") or None,
                "channel": str(d.get("channel_id") or ""),
                "time": time.time(),
            }
            self.messages.appendleft(message)
        else:
            return None
        return self._changed()

    # --- what the panel can do
    def servers(self):
        servers = (self.ask("GET_GUILDS") or {}).get("guilds") or []
        return [{"id": str(s["id"]), "name": s.get("name") or "", "icon": s.get("icon_url")} for s in servers]

    def voice_channels(self, server_id):
        channels = (self.ask("GET_CHANNELS", {"guild_id": str(server_id)}) or {}).get("channels") or []
        favs = {f["id"] for f in self.cfg().get("favs") or []}
        return [
            {"id": str(c["id"]), "name": c.get("name") or "", "fav": str(c["id"]) in favs}
            for c in channels
            if c.get("type") in VOICE_CHANNEL_TYPES
        ]

    def set_mute(self, on):
        self._voice_settings(self.ask("SET_VOICE_SETTINGS", {"mute": on}) or {"mute": on})
        self._changed()

    def set_deaf(self, on):
        self._voice_settings(self.ask("SET_VOICE_SETTINGS", {"deaf": on}) or {"deaf": on})
        self._changed()

    def join_channel(self, channel_id):
        # force: the tap on the panel is the consent to change channel
        self.ask("SELECT_VOICE_CHANNEL", {"channel_id": str(channel_id), "force": True}, timeout=15)
        self._jobs.put("channel")

    def leave_channel(self):
        self.ask("SELECT_VOICE_CHANNEL", {"channel_id": None}, timeout=15)
        self._jobs.put("channel")

    def set_person(self, user_id, volume=None, off=None):
        user_id = str(user_id)
        args = {"user_id": user_id}
        if volume is not None:
            args["volume"] = max(0, min(200, int(volume)))
        if off is not None:
            args["mute"] = bool(off)
        self.ask("SET_USER_VOICE_SETTINGS", args)
        p = self.people.get(user_id)
        if p:
            p = {**p, "vol": args.get("volume", p["vol"]), "off": args.get("mute", p["off"])}
            self.people = {**self.people, user_id: p}
            self._changed()

    def play_sound(self, sound_id, server_id):
        self.ask("PLAY_SOUNDBOARD_SOUND", {"sound_id": str(sound_id), "guild_id": str(server_id)})

    def show_message(self, channel_id):
        self.ask("SELECT_TEXT_CHANNEL", {"channel_id": str(channel_id)})

    def set_favourite(self, b):
        c, channel_id = self.cfg(), str(b["id"])
        favs = [f for f in c.get("favs") or [] if f["id"] != channel_id]
        if b.get("on"):
            if len(favs) >= self.MAX_CHANNELS:
                raise ValueError(f"{self.MAX_CHANNELS} channels at most")
            name, server = str(b.get("name") or "")[:80], str(b.get("guild") or "")[:80]
            favs.append({"id": channel_id, "name": name, "guild": server})
        else:  # off the page: also when it would come back as a recent one
            c["recent"] = [r for r in c.get("recent") or [] if r["id"] != channel_id]
        c["favs"] = favs
        self._save()
        self._jobs.put("look")
        self._changed()


DISCORD = Discord(CFG, save_config)  # its thread starts in web.main()
