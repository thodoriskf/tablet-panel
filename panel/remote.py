"""What the phone adds to the PC panel server.

- Remote: the phone as trackpad and keyboard, over a WebSocket straight to this PC (GET /api/remote).
  The panel's key is not enough for this: the first time, this PC asks "Allow this phone?" and shows the same
  4 digits as the phone. Only a "Yes" on the PC itself is remembered (config.json "remote", as a hash).
- Send to PC: the iPhone's share sheet posts a link, text or photo (POST /api/hook/send).
  Links open in the browser (http/https only), text goes to the clipboard, photos to Downloads\\From iPhone and open.

server.py checks the key before it calls anything in here. What is typed or sent is never logged.
"""

import base64
import collections
import ctypes
import hashlib
import json
import logging
import os
import re
import secrets
import socket
import struct
import threading
import time
from ctypes import wintypes
from datetime import datetime
from pathlib import Path
from urllib.parse import parse_qsl

log = logging.getLogger("panel")

# own handles, so the argument types set here don't change the ones server.py uses
u32 = ctypes.WinDLL("user32", use_last_error=True)
k32 = ctypes.WinDLL("kernel32", use_last_error=True)


# --- mouse and keyboard
class _MOUSE(ctypes.Structure):
    _fields_ = [
        ("dx", wintypes.LONG),
        ("dy", wintypes.LONG),
        ("data", wintypes.DWORD),
        ("flags", wintypes.DWORD),
        ("time", wintypes.DWORD),
        ("extra", ctypes.c_size_t),
    ]


class _KEY(ctypes.Structure):
    _fields_ = [
        ("vk", wintypes.WORD),
        ("scan", wintypes.WORD),
        ("flags", wintypes.DWORD),
        ("time", wintypes.DWORD),
        ("extra", ctypes.c_size_t),
    ]


class _U(ctypes.Union):
    _fields_ = [("mi", _MOUSE), ("ki", _KEY)]


class _INPUT(ctypes.Structure):
    _fields_ = [("type", wintypes.DWORD), ("u", _U)]


u32.SendInput.argtypes = (wintypes.UINT, ctypes.POINTER(_INPUT), ctypes.c_int)
u32.SendInput.restype = wintypes.UINT

KEYS = {  # the only keys the phone can press by name; everything else is typed as text
    "enter": (0x0D,),
    "tab": (0x09,),
    "esc": (0x1B,),
    "backspace": (0x08,),
    "delete": (0x2E,),
    "space": (0x20,),
    "left": (0x25,),
    "up": (0x26,),
    "right": (0x27,),
    "down": (0x28,),
    "home": (0x24,),
    "end": (0x23,),
    "pageup": (0x21,),
    "pagedown": (0x22,),
    "win": (0x5B,),
    "alttab": (0x12, 0x09),
    "copy": (0x11, 0x43),
    "paste": (0x11, 0x56),
    "cut": (0x11, 0x58),
    "undo": (0x11, 0x5A),
    "all": (0x11, 0x41),
    "full": (0x7A,),
    "play": (0xB3,),
    "volup": (0xAF,),
    "voldown": (0xAE,),
    "mute": (0xAD,),
}
_EXT = {0x2E, 0x24, 0x23, 0x21, 0x22, 0x25, 0x26, 0x27, 0x28, 0x5B, 0xB3, 0xAF, 0xAE, 0xAD}
_BTN = {"left": (0x2, 0x4), "right": (0x8, 0x10)}


class WinInput:
    """Real input. Every method returns False when Windows refuses it (PC locked, or an administrator
    prompt is open).
    """

    @staticmethod
    def _send(items):
        arr = (_INPUT * len(items))(*items)
        return u32.SendInput(len(items), arr, ctypes.sizeof(_INPUT)) == len(items)

    @staticmethod
    def _m(flags, dx=0, dy=0, data=0):
        return _INPUT(0, _U(mi=_MOUSE(dx, dy, data & 0xFFFFFFFF, flags, 0, 0)))

    @staticmethod
    def _k(vk=0, scan=0, flags=0):
        return _INPUT(1, _U(ki=_KEY(vk, scan, flags, 0, 0)))

    def move(self, dx, dy):
        return self._send([self._m(0x1, dx, dy)])

    def wheel(self, dx, dy):
        return self._send(
            ([self._m(0x800, data=dy)] if dy else []) + ([self._m(0x1000, data=dx)] if dx else [])
        )

    def button(self, name, down):
        return self._send([self._m(_BTN[name][0 if down else 1])])

    def key(self, name):
        ks = [(k, 0x1 if k in _EXT else 0) for k in KEYS[name]]
        return self._send(
            [self._k(k, 0, f) for k, f in ks] + [self._k(k, 0, f | 0x2) for k, f in reversed(ks)]
        )

    def text(self, s):
        ok = True
        for line_no, line in enumerate(s.split("\n")):
            if line_no:
                ok = self.key("enter") and ok
            raw = line.encode("utf-16-le", "surrogatepass")
            units = struct.unpack(f"<{len(raw) // 2}H", raw)
            for i in range(0, len(units), 32):
                part = [self._k(0, c, 0x4 | up) for c in units[i : i + 32] for up in (0, 0x2)]
                ok = self._send(part) and ok
        return ok


# --- WebSocket (just what a browser needs)
class _Ws:
    MAX = 8192

    def __init__(self, h):
        self.r, self.sock, self.lock = h.rfile, h.connection, threading.Lock()
        key = h.headers["Sec-WebSocket-Key"].strip()
        acc = base64.b64encode(
            hashlib.sha1((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode()).digest()
        ).decode()
        self.sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        self.sock.settimeout(40)  # the phone sends something at least every 10 s
        self.sock.sendall(
            (
                "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                f"Sec-WebSocket-Accept: {acc}\r\n\r\n"
            ).encode()
        )

    def _read(self, n):
        b = self.r.read(n)
        if len(b) != n:
            raise ConnectionError("closed")
        return b

    def recv(self):
        """The next message as a list, or None when the phone is gone or talks nonsense."""
        while True:
            a, b = self._read(2)
            op, n = a & 0x0F, b & 0x7F
            if n == 126:
                n = struct.unpack(">H", self._read(2))[0]
            if a & 0x70 or not a & 0x80 or not b & 0x80 or n > self.MAX or b & 0x7F == 127:
                return None  # extensions, split or unmasked messages, too long: not our page
            mask = self._read(4)
            data = bytes(c ^ mask[i & 3] for i, c in enumerate(self._read(n)))
            if op == 8:
                return None
            if op == 9:
                self._frame(0xA, data[:125])
            elif op == 1:
                m = json.loads(data)
                return m if isinstance(m, list) and m and isinstance(m[0], str) else None

    def _frame(self, op, data):
        head = (
            bytes([0x80 | op, len(data)])
            if len(data) < 126
            else bytes([0x80 | op, 126]) + struct.pack(">H", len(data))
        )
        with self.lock:
            self.sock.sendall(head + data)

    def send(self, *m):
        self._frame(1, json.dumps(m).encode())


def ask_on_screen(name, ip, code):
    """The question on this PC's own screen. "No" is the default, and no answer in a minute is a no."""
    f = u32.MessageBoxTimeoutW
    f.argtypes = (
        wintypes.HWND,
        wintypes.LPCWSTR,
        wintypes.LPCWSTR,
        wintypes.UINT,
        wintypes.WORD,
        wintypes.DWORD,
    )
    f.restype = ctypes.c_int
    text = (
        f"{name} ({ip}) wants to use this PC's mouse and keyboard.\n\n"
        f"The phone should show this number:   {code}\n\nAllow it? This phone will not be asked again."
    )
    return f(None, text, "Desk Panel", 0x4 | 0x20 | 0x100 | 0x10000 | 0x40000, 0, 60000) == 6


class Remote:
    def __init__(self, cfg, save, inp=None, ask=ask_on_screen):
        self.cfg, self.save, self.inp, self.ask = cfg, save, inp or WinInput(), ask
        self.asking, self.quiet_until = threading.Lock(), 0.0

    def phones(self):
        return self.cfg.setdefault("remote", {}).setdefault("phones", [])

    def forget(self):
        self.cfg["remote"] = {"phones": []}
        self.save()
        log.info("remote: all phones forgotten")

    @staticmethod
    def _hash(pid):
        return hashlib.sha256(pid.encode()).hexdigest()

    def _known(self, pid):
        return any(p.get("id") == self._hash(pid) for p in self.phones())

    def _allow(self, ws, pid, name, ip):
        if self._known(pid):
            return True
        if time.time() < self.quiet_until or not self.asking.acquire(blocking=False):
            ws.send("no", "busy")  # just refused, or a question is already on the screen
            return False
        try:
            code = f"{secrets.randbelow(10000):04d}"
            ws.send("ask", code)
            log.info("remote: asking on this PC about a new phone (%s)", ip)
            if not self.ask(name, ip, code):
                self.quiet_until = time.time() + 30
                log.info("remote: not allowed")
                ws.send("no", "refused")
                return False
            self.phones().append(
                {"id": self._hash(pid), "name": name, "added": datetime.now().isoformat(timespec="minutes")}
            )
            self.save()
            log.info("remote: phone allowed")
            return True
        finally:
            self.asking.release()

    def serve(self, h):
        if "websocket" not in (h.headers.get("Upgrade") or "").lower() or not h.headers.get(
            "Sec-WebSocket-Key"
        ):
            return h._send(400, {"error": "for the phone's remote only"})
        h.close_connection = True
        ip, held, on = h.client_address[0], set(), False
        try:
            ws = _Ws(h)
            m = ws.recv()
            if not m or m[0] != "hi" or len(m) < 3 or not re.fullmatch(r"[0-9a-f]{32}", str(m[1])):
                return
            name = re.sub(r"[^\w .'-]", "", str(m[2]))[:24].strip() or "A phone"
            pid = str(m[1])
            if not self._allow(ws, pid, name, ip):
                return
            ws.send("ok")
            on = True
            log.info("remote: %s connected", ip)
            self._loop(ws, held, pid)
        except (OSError, ValueError, TypeError, KeyError, IndexError):
            pass  # gone, or not our page: the connection just ends
        finally:
            for b in held:  # never leave a mouse button pressed
                self.inp.button(b, False)
            if on:
                log.info("remote: %s disconnected", ip)

    def _loop(self, ws, held, pid):
        rx = ry = 0.0
        told = 0.0
        num = lambda v, top: max(-top, min(top, float(v))) if float(v) == float(v) else 0.0
        while True:
            m = ws.recv()
            if m is None or not self._known(pid):  # "forget phones" also ends a running remote
                return
            t, ok = m[0], True
            if t == "m":
                rx, ry = rx + num(m[1], 3000), ry + num(m[2], 3000)
                dx, dy = int(rx), int(ry)
                rx, ry = rx - dx, ry - dy  # keep the fractions: slow movements stay exact
                ok = self.inp.move(dx, dy) if dx or dy else True
            elif t == "s":
                dx, dy = int(num(m[1], 2400)), int(num(m[2], 2400))
                ok = self.inp.wheel(dx, dy) if dx or dy else True
            elif t == "b" and m[1] in _BTN:
                ok = self.inp.button(m[1], bool(m[2]))
                (held.add if m[2] else held.discard)(m[1])
            elif t == "c" and m[1] in _BTN:
                ok = self.inp.button(m[1], True) and self.inp.button(m[1], False)
            elif t == "k" and m[1] in KEYS:
                ok = True
                for _ in range(max(1, min(200, int(m[2]) if len(m) > 2 else 1))):
                    ok = self.inp.key(m[1]) and ok
            elif t == "t":
                s = "".join(c for c in str(m[1])[:2000].replace("\r", "") if c in "\n\t" or ord(c) >= 32)
                ok = self.inp.text(s) if s else True
            elif t == "p":
                ws.send("p")
            if not ok and time.time() - told > 2:
                told = time.time()
                ws.send("blocked")


# --- Send to PC
MAX_BODY = 60 * 1024 * 1024
FOLDER = Path.home() / "Downloads" / "From iPhone"
_recent, _recent_lock = collections.deque(maxlen=30), threading.Lock()


def set_clipboard(text):
    """Text on the Windows clipboard."""
    k32.GlobalAlloc.argtypes, k32.GlobalAlloc.restype = (wintypes.UINT, ctypes.c_size_t), wintypes.HGLOBAL
    k32.GlobalLock.argtypes, k32.GlobalLock.restype = (wintypes.HGLOBAL,), ctypes.c_void_p
    k32.GlobalUnlock.argtypes = k32.GlobalFree.argtypes = (wintypes.HGLOBAL,)
    k32.GlobalFree.restype = wintypes.HGLOBAL
    u32.OpenClipboard.argtypes = (wintypes.HWND,)
    u32.SetClipboardData.argtypes, u32.SetClipboardData.restype = (
        wintypes.UINT,
        wintypes.HANDLE,
    ), wintypes.HANDLE
    data = text.replace("\r\n", "\n").replace("\n", "\r\n").encode("utf-16-le", "surrogatepass") + b"\0\0"
    for _ in range(20):  # another program may have it open for a moment
        if u32.OpenClipboard(None):
            break
        time.sleep(0.05)
    else:
        raise OSError("the clipboard is busy")
    try:
        u32.EmptyClipboard()
        mem = k32.GlobalAlloc(0x2, len(data))
        ctypes.memmove(k32.GlobalLock(mem), data, len(data))
        k32.GlobalUnlock(mem)
        if not u32.SetClipboardData(13, mem):
            k32.GlobalFree(mem)
            raise OSError("the clipboard refused the text")
    finally:
        u32.CloseClipboard()


def image_kind(b):
    """File extension by the picture's own first bytes, never by the name or type the sender gives. None =
    not a picture.
    """
    if b[:3] == b"\xff\xd8\xff":
        return ".jpg"
    if b[:8] == b"\x89PNG\r\n\x1a\n":
        return ".png"
    if b[:6] in (b"GIF87a", b"GIF89a"):
        return ".gif"
    if b[:4] == b"RIFF" and b[8:12] == b"WEBP":
        return ".webp"
    if b[4:8] == b"ftyp" and b[8:12] in (b"heic", b"heix", b"heim", b"heis", b"hevc", b"mif1", b"msf1"):
        return ".heic"
    return None


class TooBig(ValueError):
    pass


def read_body(h):
    if "chunked" in (h.headers.get("Transfer-Encoding") or "").lower():
        out = bytearray()
        while True:
            n = int(h.rfile.readline(64).split(b";")[0].strip() or b"0", 16)
            if n < 0 or len(out) + n > MAX_BODY:
                raise TooBig
            if not n:
                h.rfile.readline(64)
                return bytes(out)
            out += h.rfile.read(n)
            h.rfile.readline(8)
    n = int(h.headers.get("Content-Length") or 0)
    if n > MAX_BODY:
        raise TooBig
    return h.rfile.read(max(0, n))


def _strings(v):
    if isinstance(v, str):
        return [v]
    return [
        s
        for x in (v.values() if isinstance(v, dict) else v if isinstance(v, list) else [])
        for s in _strings(x)
    ]


def split_body(ctype, body):
    """(texts, pictures) out of whatever the Shortcuts app sends: a form, JSON, or the thing itself."""
    kind = ctype.split(";")[0].strip().lower()
    parts = []
    if kind == "multipart/form-data":
        m = re.search(r'boundary="?([^";]+)"?', ctype)
        for p in (b"\r\n" + body).split(b"\r\n--" + m.group(1).encode())[1:] if m else []:
            head, sep, data = p.partition(b"\r\n\r\n")
            if sep:
                parts.append(data)
    elif kind == "application/json":
        parts = [s.encode() for s in _strings(json.loads(body or b"{}"))]
    elif kind == "application/x-www-form-urlencoded" and not image_kind(body):
        parts = [v.encode() for _, v in parse_qsl(body.decode("utf-8", "replace"))] or [body]
    else:
        parts = [body]
    pics = [(image_kind(p), p) for p in parts if image_kind(p)]
    texts = []
    for p in parts:
        if not image_kind(p) and len(p) <= 200_000 and b"\0" not in p:
            try:
                if p.decode("utf-8").strip():
                    texts.append(p.decode("utf-8").strip())
            except UnicodeDecodeError:
                pass
    return texts, pics


LINK = re.compile(r"https?://[^\s<>\"'\x00-\x1f]+", re.I)


def receive(h, open_=os.startfile, clip=set_clipboard, folder=None):
    """One shared thing from the phone. Answers in a plain sentence, which the shortcut can show."""

    def say(code, s):
        return h._send(code, s, "text/plain")

    with _recent_lock:
        if len(_recent) == 30 and time.time() - _recent[0] < 60:
            return say(429, "Too many at once, wait a minute")
        _recent.append(time.time())
    h.connection.settimeout(60)
    try:
        body = read_body(h)
    except TooBig:
        return say(413, "Too big for the panel (60 MB at most)")
    texts, pics = split_body(h.headers.get("Content-Type") or "", body)
    log.info(
        "send to PC: %s, %d bytes: %d text, %d pictures",
        (h.headers.get("Content-Type") or "no type").split(";")[0][:40],
        len(body),
        len(texts),
        len(pics),
    )
    alone = next((t for t in texts if LINK.fullmatch(t) and len(t) < 2000), None)
    if alone:
        open_(alone)
        return say(200, "Opened on the PC")
    if pics:
        folder = folder or FOLDER
        folder.mkdir(parents=True, exist_ok=True)
        stamp, first = f"iPhone {datetime.now():%Y-%m-%d %H.%M.%S}", None
        for ext, data in pics[:30]:
            n, path = 1, folder / (stamp + ext)
            while path.exists():
                n += 1
                path = folder / f"{stamp} ({n}){ext}"
            path.write_bytes(data)
            first = first or path
        open_(str(first))
        return say(200, "Photo is on the PC" if len(pics) == 1 else f"{len(pics)} photos are on the PC")
    if texts:
        text = max(texts, key=len)
        clip(text)
        links = LINK.findall(text)
        if (
            len(links) == 1 and len(text) <= 300
        ):  # apps often share "title + link": open the link, keep the text
            open_(links[0])
            return say(200, "Opened on the PC, and the text is copied")
        return say(200, "Copied. Press Ctrl+V on the PC")
    return say(415, "Only links, text and photos can be sent")
