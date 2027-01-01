"""The server side of the small Lights window on this PC: what it shows, and what it may do.

The page is web/lights-window.html, and lights_window.pyw opens it in a window of its own.
"""

import http.client
import json
import time
from urllib.parse import urlparse

from panel import control_center
from panel.actions import ACTIONS
from panel.audio import OUTPUTS
from panel.config import CFG
from panel.lights import LIGHTS


class LightsWindow:
    """With a tablet, the lights belong to the tablet: the fade timer and auto warmth run there. So light commands
    go to the tablet while it answers, and to this PC's own lights when it doesn't. Sync, sound output and power
    mode are always this PC's."""

    FOR_TABLET = {
        "light.power",
        "light.bright",
        "light.ct",
        "light.rgb",
        "light.scene",
        "light.sleep",
        "light.live",
    }
    FOR_PC = {"light.sync", "light.music", "light.mode", "audio.output", "power.mode"}
    RETRY_AFTER = 10.0  # a tablet that is off isn't asked again for this many seconds

    def __init__(self, tablet):
        self.tablet = tablet  # {"url": where the tablet's server is, or ""}
        self.away_until = 0.0

    def _ask_tablet(self, method, path, body=None, timeout=8.0):
        """The tablet's answer, or None when it can't be reached. If it was reached but doesn't answer, that is an
        error: it may have done what it was asked, so nobody else should do it again."""
        address = urlparse(self.tablet["url"])
        if not address.hostname or time.time() < self.away_until:
            return None
        connection = http.client.HTTPConnection(address.hostname, address.port, timeout=1.0)
        try:
            try:
                connection.connect()
            except OSError:
                self.away_until = time.time() + self.RETRY_AFTER
                return None
            connection.sock.settimeout(timeout)
            data = None if body is None else json.dumps(body).encode()
            headers = {"X-Token": CFG["token"], "Content-Type": "application/json"}
            connection.request(method, path, data, headers)
            response = connection.getresponse()
            answer = json.loads(response.read())
        except TimeoutError:
            raise RuntimeError("the tablet did not answer in time") from None
        finally:
            connection.close()
        if response.status != 200:
            raise RuntimeError(answer.get("error") or f"the tablet said {response.status}")
        return answer

    def state(self):
        """Everything the window shows."""
        auto = LIGHTS.auto_state()
        lights, source = None, "pc"
        try:
            answer = self._ask_tablet("GET", "/api/lights", timeout=3.0) or {}
            if answer.get("lights"):
                lights, source = answer["lights"], "tablet"
                theirs = answer.get("lights_auto") or {}
                auto.update({k: theirs[k] for k in ("sleep_left", "scenes") if k in theirs})
        except Exception:  # half an answer, or an older tablet_server.py: this PC can read the lights itself
            self.away_until = time.time() + self.RETRY_AFTER
        shown = ("screen_sync", "music_sync", "sync_mode", "sleep_left", "scenes")
        return {
            "source": source,
            "lights": LIGHTS.get() if lights is None else lights,
            "lights_auto": {k: auto[k] for k in shown if k in auto},
            "outputs": OUTPUTS.get(),
            "power_modes": control_center.state(),
        }

    def do(self, action, body):
        if action not in self.FOR_TABLET | self.FOR_PC:
            raise ValueError(f"the Lights window can't do {action}")
        if action in self.FOR_TABLET and self._ask_tablet("POST", f"/api/action/{action}", body) is not None:
            return
        ACTIONS[action](body)
