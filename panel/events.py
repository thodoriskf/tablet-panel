"""Tells open panels at once when something changed."""

import threading


class Events:
    """A version number that goes up whenever what the panel shows changes in a way worth an instant refresh
    (song, play/pause, notification, alert, mute, on-air...). /api/events streams it (server-sent events);
    the page then polls right away instead of waiting for its next round."""

    def __init__(self):
        self.cond = threading.Condition()
        self.ver, self.sig = 0, None

    def update(self, sig):
        if sig == self.sig:
            return
        first = self.sig is None
        self.sig = sig
        if not first:
            with self.cond:
                self.ver += 1
                self.cond.notify_all()

    def wait(self, ver, timeout):
        with self.cond:
            self.cond.wait_for(lambda: self.ver != ver, timeout)
            return self.ver


EVENTS = Events()
