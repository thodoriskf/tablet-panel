"""What is playing (Windows media controls) and the Windows notifications."""

import asyncio
import colorsys
import io
import threading
import time
from datetime import datetime

from panel.config import Cached, log


class NowPlaying:
    def __init__(self):
        self.loop = asyncio.new_event_loop()
        threading.Thread(target=self.loop.run_forever, daemon=True).start()
        self.mgr = None
        self.art = (None, None)  # (key, bytes)
        self.colors = None  # vivid colours of the cover art (for the page accent and music sync)
        self.read_at = 0.0

    def _run(self, coro, timeout=3):
        return asyncio.run_coroutine_threadsafe(coro, self.loop).result(timeout)

    async def _read(self):
        from winrt.windows.media.control import GlobalSystemMediaTransportControlsSessionManager as M

        if self.mgr is None:
            self.mgr = await M.request_async()
        s = self.mgr.get_current_session()
        if not s:
            return None
        p = await s.try_get_media_properties_async()
        info = s.get_playback_info()
        t = s.get_timeline_properties()
        playing = int(info.playback_status) == 4
        dur = t.end_time.total_seconds() if t.end_time else 0
        pos = t.position.total_seconds() if t.position else 0
        try:  # the timeline is only updated on events; extrapolate while playing
            if playing and t.last_updated_time:
                pos += (datetime.now(t.last_updated_time.tzinfo) - t.last_updated_time).total_seconds()
        except Exception:
            pass
        app = s.source_app_user_model_id or ""
        key = f"{app}|{p.title}|{p.artist}|{p.album_title}"
        if self.art[0] != key:
            self.art = (key, await self._thumb(p.thumbnail))
            self.colors = _palette(self.art[1])
        return {
            "title": p.title,
            "artist": p.artist,
            "album": p.album_title,
            "app": _app_label(app),
            "playing": playing,
            "position": max(0, min(pos, dur)) if dur else None,
            "duration": dur or None,
            "art": str(abs(hash(key))) if self.art[1] else None,
            "accent": f"#{self.colors[0]:06x}" if self.colors else None,
            "seekable": bool(dur),
        }

    async def _seek(self, pos):
        s = self.mgr.get_current_session() if self.mgr else None
        if s:
            await s.try_change_playback_position_async(int(max(0, pos) * 10_000_000))

    def seek(self, pos):
        self._run(self._seek(float(pos)))

    def palette(self):
        if time.time() - self.read_at > 5:  # keep the cover current even when no screen is polling
            self.read()
        return self.colors

    async def _thumb(self, ref):
        if ref is None:
            return None
        try:
            from winrt.windows.storage.streams import DataReader

            stream = await ref.open_read_async()
            size = stream.size
            reader = DataReader(stream.get_input_stream_at(0))
            await reader.load_async(size)
            buf = bytearray(size)
            reader.read_bytes(buf)
            return bytes(buf)
        except Exception:
            log.exception("thumbnail read failed")
            return None

    def read(self):
        self.read_at = time.time()
        try:
            return self._run(self._read())
        except Exception:
            log.exception("now playing failed")
            self.mgr = None
            return None


def _palette(data):
    """Up to 5 vivid colours from cover art, most common first (washed-out and dark ones skipped)."""
    if not data:
        return None
    try:
        from PIL import Image

        im = Image.open(io.BytesIO(data)).convert("RGB").resize((48, 48))
        q = im.quantize(10, method=Image.Quantize.MEDIANCUT)
        pal = q.getpalette()
        out = []
        for _n, idx in sorted(q.getcolors(), reverse=True):
            r, g, b = (c / 255 for c in pal[idx * 3 : idx * 3 + 3])
            h, sat, v = colorsys.rgb_to_hsv(r, g, b)
            if sat < 0.22 or v < 0.18:
                continue
            r, g, b = colorsys.hsv_to_rgb(h, min(1.0, sat * 1.25), 1.0)
            rgb = (int(r * 255) << 16) | (int(g * 255) << 8) | int(b * 255)
            dist = lambda x, y: sum(abs(((x >> k) & 255) - ((y >> k) & 255)) for k in (16, 8, 0))
            if all(dist(rgb, o) > 90 for o in out):  # skip near-duplicates
                out.append(rgb)
        return out[:5] or None
    except Exception:
        log.exception("palette failed")
        return None


def _app_label(aumid):
    a = aumid.lower()
    for k, v in (
        ("spotify", "Spotify"),
        ("chrome", "Chrome"),
        ("msedge", "Edge"),
        ("firefox", "Firefox"),
        ("discord", "Discord"),
        ("zunemusic", "Media Player"),
        ("vlc", "VLC"),
    ):
        if k in a:
            return v
    return aumid.split("!")[0].split(".")[0] if aumid else ""


NOW = NowPlaying()


async def _read_notes():
    from winrt.windows.ui.notifications import KnownNotificationBindings, NotificationKinds
    from winrt.windows.ui.notifications.management import UserNotificationListener

    ns = await UserNotificationListener.current.get_notifications_async(NotificationKinds.TOAST)
    out = []
    for n in ns:
        try:
            app = n.app_info.display_info.display_name
        except Exception:
            app = ""
        try:
            b = n.notification.visual.get_binding(KnownNotificationBindings.toast_generic)
            texts = [t.text for t in b.get_text_elements()] if b else []
        except Exception:
            texts = []
        if not texts:
            continue
        out.append(
            {
                "id": n.id,
                "app": app,
                "title": texts[0][:120],
                "body": " ".join(texts[1:])[:300],
                "time": n.creation_time.timestamp(),
            }
        )
    out.sort(key=lambda x: x["time"], reverse=True)
    return out[:25]


NOTES = Cached(lambda: NOW._run(_read_notes()), 3, [])
