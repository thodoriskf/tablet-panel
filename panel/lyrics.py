"""Synced lyrics from LRCLIB (free, no key)."""

import hashlib
import json
import re
import threading
import urllib.error
from urllib.parse import urlencode

from panel.config import log
from panel.net import fetch


class Lyrics:
    """Time-synced lyrics of the playing song, fetched once per song from lrclib.net and kept in memory.
    The stats only carry {"id", "state"}; the page fetches the lines from /api/lyrics once per song."""

    API = "https://lrclib.net/api/"
    JUNK = re.compile(
        r"\s*[\(\[][^)\]]*(official|video|audio|lyric|visuali[sz]er|remaster|live|hd|4k|mv|feat\.?|ft\.)[^)\]]*[\)\]]"
        r"|\s+-\s+(\d{4}\s+)?remaster(ed)?.*$|\s+(feat|ft)\.?\s.*$",
        re.I,
    )

    def __init__(self):
        self.key, self.id, self.state, self.lines, self.plain = None, None, None, None, None
        self.memo = {}  # song -> (state, lines, plain): replays cost nothing
        self.lock = threading.Lock()

    def for_media(self, m):
        if not m or not m.get("title"):
            return None
        key = (m["title"], m.get("artist") or "", round(m.get("duration") or 0))
        with self.lock:
            if key != self.key:
                self.key, self.id = key, hashlib.md5(repr(key).encode()).hexdigest()[:10]
                if key in self.memo:
                    self.state, self.lines, self.plain = self.memo[key]
                else:
                    self.state, self.lines, self.plain = "loading", None, None
                    threading.Thread(target=self._load, args=(key,), daemon=True).start()
            return {"id": self.id, "state": self.state}

    def get(self, lid):
        with self.lock:
            if lid != self.id:
                return None
            return {"id": self.id, "state": self.state, "lines": self.lines, "plain": self.plain}

    @staticmethod
    def _parse(lrc):
        out = []
        for row in (lrc or "").splitlines():
            stamps = re.findall(r"\[(\d+):(\d+(?:\.\d+)?)\]", row)
            text = re.sub(r"\[[^\]]*\]", "", row).strip()
            out += [[round(int(mm) * 60 + float(ss), 2), text] for mm, ss in stamps]
        return sorted(out)

    def _query(self, title, artist, dur):
        """Best match: the exact lookup first, then a search (YouTube titles look like 'Artist - Song
        (Official Video)').
        """
        clean = self.JUNK.sub("", title).strip() or title
        tries = []
        if artist:
            tries.append(
                ("get", {"track_name": title, "artist_name": artist, **({"duration": dur} if dur else {})})
            )
            tries.append(("search", {"track_name": clean, "artist_name": artist}))
        if " - " in clean:
            a, t = clean.split(" - ", 1)
            tries.append(("search", {"track_name": self.JUNK.sub("", t).strip(), "artist_name": a.strip()}))
        tries.append(
            (
                "search",
                {
                    "q": (
                        f"{artist} {clean}".strip()
                        if artist and artist.lower() not in clean.lower()
                        else clean
                    )
                },
            )
        )
        best = None
        for kind, q in tries:
            try:
                got = json.loads(fetch(self.API + kind + "?" + urlencode(q), timeout=8))
            except urllib.error.HTTPError as e:
                if e.code == 404:
                    continue
                raise
            for r in [got] if isinstance(got, dict) else got[:10]:
                if dur and r.get("duration") and abs(r["duration"] - dur) > 4:
                    continue  # another version of the song: the timing would be off
                score = (
                    2 if r.get("syncedLyrics") else 1 if r.get("plainLyrics") or r.get("instrumental") else 0
                )
                if score and (best is None or score > best[0]):
                    best = (score, r)
            if best and best[0] == 2:
                break
        return best[1] if best else None

    def _load(self, key):
        title, artist, dur = key
        res = ("none", None, None)
        try:
            r = self._query(title, artist, dur)
            if r and r.get("instrumental"):
                res = ("instrumental", None, None)
            elif r and r.get("syncedLyrics"):
                res = ("synced", self._parse(r["syncedLyrics"]), None)
            elif r and r.get("plainLyrics"):
                res = ("plain", None, r["plainLyrics"][:6000])
        except Exception as e:
            log.warning("lyrics failed for %s / %s: %s", title, artist, e)
            res = ("error", None, None)
        with self.lock:
            if res[0] != "error":
                if len(self.memo) > 200:
                    self.memo.clear()
                self.memo[key] = res
            if key == self.key:
                self.state, self.lines, self.plain = res
        log.info("lyrics %s: %s / %s", res[0], title, artist)


LYRICS = Lyrics()
