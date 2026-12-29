r"""Tablet control panel: a small local server the tablet opens in its browser.

Run:   .venv\Scripts\pythonw.exe server.py      (no console window)
Debug: .venv\Scripts\python.exe server.py
On the laptop, open http://127.0.0.1:8765/connect to get the QR code for the tablet.

Sensors that need admin rights (CPU temperature, fans, FPS) come from sensors_helper.py, which runs elevated
through the scheduled task "TabletPanel Sensors", only while the tablet is watching.
"""

import os
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path

from panel.config import BASE, NO_WINDOW, log


def supervise():
    """Run the real server as a child and restart it if it ever dies (native crashes can't be caught in-process).
    Crash tracebacks from faulthandler go to crash.log."""
    env = {**os.environ, "PANEL_CHILD": "1"}
    while True:
        started = time.time()
        with open(BASE / "crash.log", "a", encoding="utf-8") as err:
            err.write(f"\n--- start {datetime.now():%Y-%m-%d %H:%M:%S}\n")
            err.flush()
            code = subprocess.call(
                [sys.executable, "-X", "faulthandler", str(Path(__file__))],
                env=env,
                cwd=BASE,
                stderr=err,
                creationflags=NO_WINDOW,
            )
        log.warning("server exited with %s after %.0fs; restarting", code, time.time() - started)
        time.sleep(2 if time.time() - started > 30 else 15)


if __name__ == "__main__":
    if os.environ.get("PANEL_CHILD"):
        from panel.web import main

        main()
    else:
        supervise()
