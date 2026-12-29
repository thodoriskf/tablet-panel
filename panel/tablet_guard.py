"""Brings the panel back after the tablet reboots, over USB (adb)."""

import glob
import os
import re
import subprocess
import time

from panel.config import CFG, NO_WINDOW, log


class TabletGuard:
    """After the tablet reboots (and it's on USB with adb), bring the panel back: start the Termux server
    if Termux:Boot didn't, then tap the Panel icon. Chrome opens the full-screen web app only for a launch
    that comes from the launcher, so a real tap is the only way. Runs once per tablet boot, and only in
    the first 15 min after boot, so it never takes over the tablet while it's being used for something else.

    Needs the tablet's serial number in config.json: "tablet_guard": {"serial": "..."}
    """

    EVERY, FRESH = 20, 15 * 60

    def __init__(self):
        g = CFG.get("tablet_guard", {})
        self.serial = g.get("serial", "")  # as "adb devices" shows it
        self.on = g.get("enabled", True) and bool(self.serial)
        self.label = g.get("icon", "Panel")
        self.done = None  # boot_id handled

    def _adb_path(self):
        hits = glob.glob(
            os.path.expandvars(
                r"%LOCALAPPDATA%\Microsoft\WinGet\Packages\Google.PlatformTools_*\platform-tools\adb.exe"
            )
        )
        return hits[0] if hits else None

    def sh(self, cmd, timeout=20):
        r = subprocess.run(
            [self.adb, "-s", self.serial, "shell", cmd],
            capture_output=True,
            text=True,
            timeout=timeout,
            creationflags=NO_WINDOW,
        )
        return r.stdout.strip()

    def _server_up(self):
        return bool(re.search(r"u0_a\d+\s+python", self.sh("ps -A -o USER,NAME")))

    APP = "com.tabletpanel.app"  # the Android app in android/

    def _panel_front(self):
        top = self.sh("dumpsys activity activities | grep mResumedActivity")
        return "webapps.WebappActivity" in top or self.APP in top

    def _has_app(self):
        return self.sh(f"pm path {self.APP}").startswith("package:")

    def _tap_icon(self):
        self.sh("input keyevent 224; wm dismiss-keyguard; input keyevent 3")
        time.sleep(2)
        xml = self.sh(
            "uiautomator dump /data/local/tmp/guard.xml >/dev/null && cat /data/local/tmp/guard.xml", 30
        )
        m = re.search(r'text="%s"[^>]*?bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"' % re.escape(self.label), xml)
        if not m:
            log.warning("tablet guard: no '%s' icon on the home screen", self.label)
            return False
        x1, y1, x2, y2 = map(int, m.groups())
        self.sh(f"input tap {(x1 + x2) // 2} {(y1 + y2) // 2}")
        time.sleep(6)
        return self._panel_front()

    def _repair(self):
        if self._has_app():  # the app starts the Termux server itself: just make sure it's in front
            if not self._panel_front():
                log.info("tablet guard: opening the Panel app")
                self.sh(f"input keyevent 224; wm dismiss-keyguard; am start -n {self.APP}/.MainActivity")
                time.sleep(8)
            log.info("tablet guard: panel %s", "is up" if self._panel_front() else "did NOT come up")
            return
        if not self._server_up():
            log.info("tablet guard: Termux server not running; opening Termux")
            self.sh("am start -n com.termux/.app.TermuxActivity")  # ~/.bashrc starts the panel
            for _ in range(15):
                time.sleep(2)
                if self._server_up():
                    break
            else:
                log.warning("tablet guard: the Termux server didn't start")
        if "stopped=true" in self.sh("dumpsys package com.termux.boot | grep stopped="):
            log.info("tablet guard: Termux:Boot was force-stopped; opening it so it runs at the next boot")
            self.sh("am start -n com.termux.boot/.BootActivity")
            time.sleep(2)
        if not self._panel_front():
            for _ in range(3):
                if self._tap_icon():
                    break
        log.info("tablet guard: panel %s", "is up" if self._panel_front() else "did NOT come up")

    def _tick(self):
        if not self.adb:
            return
        r = subprocess.run(
            [self.adb, "-s", self.serial, "get-state"],
            capture_output=True,
            text=True,
            timeout=10,
            creationflags=NO_WINDOW,
        )
        if r.stdout.strip() != "device":
            return
        boot = self.sh("cat /proc/sys/kernel/random/boot_id")
        if not boot or boot == self.done:
            return
        if self.sh("getprop sys.boot_completed") != "1":
            return
        up = float((self.sh("cat /proc/uptime").split() or ["0"])[0])
        if up > self.FRESH:
            self.done = boot  # booted a while ago: leave it alone
            return
        time.sleep(max(0, 45 - up))  # let the launcher and Termux:Boot settle first
        log.info("tablet guard: tablet rebooted %.0fs ago; checking the panel", up)
        self.done = boot
        self._repair()

    def loop(self):
        if not self.on:
            return
        self.adb = self._adb_path()
        if not self.adb:
            log.info("tablet guard: adb not found; off")
            return
        while True:
            try:
                self._tick()
            except Exception as e:
                log.warning("tablet guard: %s", e)
            time.sleep(self.EVERY)
