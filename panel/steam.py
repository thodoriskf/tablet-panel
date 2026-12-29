"""Steam, read from this PC only (no key, no internet): installed games, covers, play time, the running game.

The total play time is Steam's own number. "Today" is counted here while a game runs, in playtime.json.
"""

import json
import os
import re
import threading
import time
import winreg
from datetime import date, timedelta
from pathlib import Path

from panel.config import BASE, log

NOT_GAMES = {0, 228980, 431960}  # nothing running, Steam's shared files, Wallpaper Engine
FULLY_INSTALLED = 4  # a bit of "StateFlags"
ART = {
    "cover": ("library_600x900.jpg", "library_capsule.jpg", "library_header.jpg", "header.jpg"),
    "hero": ("library_hero.jpg",),
}
_VDF_TOKEN = re.compile(r'"((?:[^"\\]|\\.)*)"|([{}])')


def parse_vdf(text):
    """Valve's text format as nested dicts. Lower-case keys: Steam writes the same key in different cases."""
    root, key = {}, None
    stack = [root]
    for token in _VDF_TOKEN.finditer(text):
        word, brace = token.groups()
        if brace == "{":
            inner = stack[-1][(key or "").lower()] = {}
            stack.append(inner)
            key = None
        elif brace == "}":
            if len(stack) > 1:
                stack.pop()
            key = None
        elif key is None:
            key = word
        else:
            stack[-1][key.lower()] = word.replace("\\\\", "\\").replace('\\"', '"')
            key = None
    return root


def _read_vdf(file):
    return parse_vdf(file.read_text(encoding="utf-8", errors="replace"))


def _registry(subkey, name, default=None):
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Valve\Steam" + subkey) as k:
            return winreg.QueryValueEx(k, name)[0]
    except OSError:
        return default


def _int(x):
    try:
        return int(x)
    except (TypeError, ValueError):
        return 0


class Steam:
    TICK = 5  # seconds between two looks at the running game
    GONE_AFTER = 300  # a longer gap means that the PC slept or the panel was off: a new session
    KEEP_DAYS = 60

    def __init__(self, base):
        self.file = Path(base) / "playtime.json"
        self.lock = threading.Lock()
        self._games, self._games_at, self._names = [], 0.0, {}
        self._minutes, self._minutes_from = {}, None
        self._art_files = {}
        self.days = {}  # "2030-01-31" -> {app id: seconds played}
        self.current = None  # the running game: {"id", "start", "seen", "base"}; base = minutes before it
        self._saved_at = 0.0
        try:
            saved = json.loads(self.file.read_text(encoding="utf-8"))
            self.days, self.current = dict(saved.get("days") or {}), saved.get("cur")
        except (OSError, ValueError, AttributeError):
            pass

    def start(self):
        threading.Thread(target=self._loop, daemon=True, name="steam").start()

    # --- what is on the disk
    @staticmethod
    def root():
        path = _registry("", "SteamPath")
        return Path(path) if path else None

    def _play_minutes(self):
        """{app id: minutes} of the Steam account in use, or else of the one used last."""
        users = self.root() / "userdata"
        file = users / str(_int(_registry(r"\ActiveProcess", "ActiveUser"))) / "config" / "localconfig.vdf"
        if not file.exists():
            files = users.glob("*/config/localconfig.vdf")
            file = max(files, key=lambda f: f.stat().st_mtime, default=None)
        if not file:
            return {}
        source = (file, file.stat().st_mtime)
        if source != self._minutes_from:
            apps = _read_vdf(file)
            for key in ("userlocalconfigstore", "software", "valve", "steam", "apps"):
                apps = apps.get(key) if isinstance(apps, dict) else None
            apps = apps if isinstance(apps, dict) else {}
            self._minutes = {
                _int(app_id): _int(app.get("playtime")) for app_id, app in apps.items() if isinstance(app, dict)
            }
            self._minutes_from = source
        return self._minutes

    def _libraries(self, root):
        """Steam's own folder, and the ones added on other drives."""
        folders, file = {root}, root / "steamapps" / "libraryfolders.vdf"
        if file.exists():
            listed = _read_vdf(file).get("libraryfolders") or {}
            folders |= {Path(x["path"]) for x in listed.values() if isinstance(x, dict) and x.get("path")}
        return folders

    def games(self):
        """Installed games, last played first. Read again at most once a minute."""
        if time.time() - self._games_at < 60:
            return self._games
        self._games_at = time.time()
        root, found = self.root(), {}
        if not root:
            return self._games
        try:
            minutes = self._play_minutes()
            for library in self._libraries(root):
                for file in (library / "steamapps").glob("appmanifest_*.acf"):
                    app = _read_vdf(file).get("appstate") or {}
                    app_id, name = _int(app.get("appid")), app.get("name")
                    if app_id in NOT_GAMES or not name or not _int(app.get("stateflags")) & FULLY_INSTALLED:
                        continue
                    last = _int(app.get("lastplayed"))
                    found[app_id] = {"id": app_id, "name": name, "last": last, "mins": minutes.get(app_id, 0)}
            self._games = sorted(found.values(), key=lambda g: -g["last"])
            self._names.update({g["id"]: g["name"] for g in self._games})
        except OSError as e:
            log.warning("steam library: %s", e)
        return self._games

    def art(self, app_id, kind):
        """A picture that Steam keeps for its own library, as JPEG bytes, or None."""
        app_id, root = _int(app_id), self.root()
        if kind not in ART or app_id <= 0 or not root:
            return None
        file = self._art_files.get((app_id, kind))
        if not file or not file.exists():
            folder = root / "appcache" / "librarycache" / str(app_id)
            # newer games keep their pictures one folder deeper
            files = (f for name in ART[kind] for f in (folder / name, *sorted(folder.glob("*/" + name))))
            file = next((f for f in files if f.is_file()), None)
            if not file:
                return None
            self._art_files[(app_id, kind)] = file
        return file.read_bytes()

    # --- the running game
    @staticmethod
    def running():
        """The app id of the game that Steam runs now, or 0."""
        app_id = _int(_registry("", "RunningAppID", 0))
        return 0 if app_id in NOT_GAMES else app_id

    def _name(self, app_id):
        if app_id not in self._names:
            self.games()
        if app_id not in self._names:
            self._names[app_id] = _registry(rf"\Apps\{app_id}", "Name") or "Steam game"
        return self._names[app_id]

    def _loop(self):
        while True:
            try:
                self.tick(time.time())
            except Exception:
                log.exception("steam check failed")
            time.sleep(self.TICK)

    def tick(self, now):
        """Counts the play time since the last tick."""
        app_id = self.running()
        with self.lock:
            game = self.current
            if game and (game["id"] != app_id or now - game["seen"] > self.GONE_AFTER):
                self.current, self._games_at = None, 0.0
                self._save(now)
                game = None
            if not app_id:
                return
            if not game:
                base = self._play_minutes().get(app_id, 0)
                game = self.current = {"id": app_id, "start": now, "seen": now, "base": base}
                log.info("steam game started: %s", self._name(app_id))
            step = min(max(now - game["seen"], 0), 3 * self.TICK)
            game["seen"] = now
            today = self.days.setdefault(date.today().isoformat(), {})
            today[str(app_id)] = round(today.get(str(app_id), 0) + step, 1)
            if now - self._saved_at > 60:
                self._save(now)

    def _save(self, now):
        oldest = (date.today() - timedelta(days=self.KEEP_DAYS)).isoformat()
        self.days = {day: played for day, played in self.days.items() if day >= oldest}
        tmp = self.file.with_suffix(".tmp")
        try:
            tmp.write_text(json.dumps({"days": self.days, "cur": self.current}), encoding="utf-8")
            tmp.replace(self.file)
            self._saved_at = now
        except OSError as e:
            log.warning("playtime.json: %s", e)

    def state(self):
        games, today = self.games(), self.days.get(date.today().isoformat(), {})
        with self.lock:
            game = dict(self.current) if self.current else None
        now = None
        if game:
            secs = int(game["seen"] - game["start"])
            now = {
                "id": game["id"],
                "name": self._name(game["id"]),
                "secs": secs,
                "today": int(today.get(str(game["id"]), 0)),
                "mins": game["base"] + secs // 60,
            }
        return {"games": games[:12], "now": now}

    def launch(self, app_id):
        app_id = _int(app_id)
        if app_id not in {g["id"] for g in self.games()}:
            raise ValueError("that game isn't installed")
        os.startfile(f"steam://rungameid/{app_id}")


STEAM = Steam(BASE)  # its thread starts in web.main()
