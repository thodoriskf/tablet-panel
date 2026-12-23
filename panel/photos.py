"""The standby photo frame."""

import io
import random
import threading
import time
from datetime import datetime
from pathlib import Path

from panel.config import CFG


class Photos:
    """Shuffled list of the images in CFG["photos"]["folders"], served downscaled (the tablet is
    1920x1200).
    """

    EXT = {".jpg", ".jpeg", ".png", ".webp"}

    def __init__(self):
        self.files, self.scanned_at, self.lock = [], 0.0, threading.Lock()
        self.cache = {}  # id -> (jpeg bytes, caption), last few only

    def _scan(self):
        files = []
        for folder in CFG["photos"].get("folders") or []:
            root = Path(folder)
            if root.is_dir():
                files += [
                    p for p in root.rglob("*") if p.suffix.lower() in self.EXT and p.stat().st_size > 60_000
                ]
        random.shuffle(files)
        with self.lock:
            self.files, self.scanned_at = files, time.time()

    def info(self):
        if time.time() - self.scanned_at > 1800:  # pick up new photos every half hour
            self.scanned_at = time.time()
            threading.Thread(target=self._scan, daemon=True).start()
        return {"count": len(self.files), "every": int(CFG["photos"].get("every", 60))}

    def get(self, n):
        with self.lock:
            if not self.files:
                return None
            path = self.files[int(n) % len(self.files)]
        key = str(path)
        if key in self.cache:
            return self.cache[key]
        from PIL import Image, ImageOps

        with Image.open(path) as im:
            taken = None
            try:
                taken = im.getexif().get_ifd(0x8769).get(0x9003)  # DateTimeOriginal "2025:09:07 21:14:02"
            except Exception:
                pass
            im = ImageOps.exif_transpose(im).convert("RGB")
            im.thumbnail((1600, 1600))
            buf = io.BytesIO()
            im.save(buf, "JPEG", quality=82)
        when = ""
        if taken:
            try:
                when = datetime.strptime(str(taken)[:10], "%Y:%m:%d").strftime("%d %b %Y")
            except ValueError:
                pass
        caption = " · ".join(x for x in (path.parent.name.replace("_", " "), when) if x)
        if len(self.cache) > 6:
            self.cache.pop(next(iter(self.cache)))
        self.cache[key] = (buf.getvalue(), caption)
        return self.cache[key]


PHOTOS = Photos()
