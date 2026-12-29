"""The local connection that the Discord app opens for programs on the same PC: a Windows pipe.

Each message is an 8-byte header (its kind and its length) followed by JSON.
Documented at https://docs.discord.com/developers/topics/rpc
"""

import _winapi
import json
import struct
import threading

HANDSHAKE, MESSAGE, CLOSE, PING, PONG = range(5)
MAX_LENGTH = 16 * 1024 * 1024


class Closed(ConnectionError):
    """Discord ended the connection, or it broke."""


class Pipe:
    """Opened for overlapped use: on a plain handle, a write waits until the pending read is over."""

    def __init__(self, path):
        self.handle = _winapi.CreateFile(
            path,
            _winapi.GENERIC_READ | _winapi.GENERIC_WRITE,
            0,
            _winapi.NULL,
            _winapi.OPEN_EXISTING,
            _winapi.FILE_FLAG_OVERLAPPED,
            _winapi.NULL,
        )
        self.write_lock = threading.Lock()

    @classmethod
    def open(cls):
        """The first Discord that answers (a second one gets the next number), or None."""
        for i in range(10):
            try:
                return cls(rf"\\.\pipe\discord-ipc-{i}")
            except OSError:
                continue
        return None

    @staticmethod
    def _finish(overlapped, err):
        if err == _winapi.ERROR_IO_PENDING:
            _winapi.WaitForSingleObject(overlapped.event, _winapi.INFINITE)
        size, err = overlapped.GetOverlappedResult(True)
        if err not in (0, _winapi.ERROR_MORE_DATA):
            raise Closed(f"pipe error {err}")
        return size

    def _read_exactly(self, size):
        out = b""
        while len(out) < size:
            try:
                overlapped, err = _winapi.ReadFile(self.handle, size - len(out), overlapped=True)
                got = self._finish(overlapped, err)
            except (OSError, TypeError) as e:  # TypeError: closed by another thread
                raise Closed(str(e)) from None
            if not got:
                raise Closed("Discord closed the connection")
            out += bytes(overlapped.getbuffer()[:got])
        return out

    def read(self):
        """The next message, as (kind, content)."""
        kind, length = struct.unpack("<II", self._read_exactly(8))
        if length > MAX_LENGTH:
            raise Closed("bad message")
        return kind, json.loads(self._read_exactly(length) or b"{}")

    def write(self, kind, content):
        data = json.dumps(content).encode()
        data = struct.pack("<II", kind, len(data)) + data
        with self.write_lock:
            try:
                self._finish(*_winapi.WriteFile(self.handle, data, overlapped=True))
            except (OSError, TypeError) as e:
                raise Closed(str(e)) from None

    def close(self):
        handle, self.handle = self.handle, None
        if handle:
            _winapi.CloseHandle(handle)
