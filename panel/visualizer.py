"""Music visualizer: a live spectrum for the standby screen."""

import sys
import threading
import time
import warnings

from panel.config import log


class Viz:
    """While a panel watches /api/viz, capture what the speakers play (WASAPI loopback, `soundcard`) and boil it
    down to BANDS log-spaced levels (40 Hz..16 kHz, 0..255) about 47 times a second. Nothing is captured when
    nobody watches, and no audio is kept: each frame is just 24 numbers."""

    BANDS, RATE, BLOCK, FFT = 24, 48000, 1024, 2048
    TAIL = 512  # see _window

    def __init__(self):
        self.cond = threading.Condition()
        self.frame, self.seq, self.viewers = bytes(self.BANDS), 0, 0
        self.thread = None

    def join(self):
        with self.cond:
            self.viewers += 1
            if not (self.thread and self.thread.is_alive()):
                self.thread = threading.Thread(target=self._run, daemon=True, name="viz")
                self.thread.start()

    def leave(self):
        with self.cond:
            self.viewers = max(0, self.viewers - 1)

    def wait(self, seq, timeout):
        with self.cond:
            self.cond.wait_for(lambda: self.seq != seq, timeout)
            return self.seq, self.frame

    def _window(self):
        """How much each sample counts in a spectrum: most weight on the last ~10 ms. The usual symmetric window
        has its peak in the middle, so the bars would come 21 ms after the sound."""
        import numpy as np

        rise = np.hanning(2 * (self.FFT - self.TAIL))[: self.FFT - self.TAIL]
        fall = np.hanning(2 * self.TAIL)[self.TAIL :]
        return np.concatenate((rise, fall)).astype(np.float32)

    def _run(self):
        import numpy as np

        # a later capture thread: join COM ourselves (soundcard only does it on import)
        if "soundcard" in sys.modules:
            try:
                import comtypes

                comtypes.CoInitializeEx(comtypes.COINIT_MULTITHREADED)
            except Exception:
                pass
        # the first import sets up COM for this thread itself, and fails if it's already set up: so no
        # comtypes before it
        import soundcard as sc

        warnings.filterwarnings("ignore", message=".*data discontinuity.*")
        n = self.FFT
        win = self._window()
        freqs = np.fft.rfftfreq(n, 1 / self.RATE)
        edges = np.geomspace(40, 16000, self.BANDS + 1)
        lo = np.searchsorted(freqs, edges[:-1])
        hi = np.maximum(np.searchsorted(freqs, edges[1:]), lo + 1)
        tilt = np.linspace(1.0, 4.0, self.BANDS).astype(np.float32)  # highs carry less energy: lift them
        buf = np.zeros(n, np.float32)
        ref = 8.0
        log.info("visualizer: capture on")
        while self.viewers > 0:
            try:
                spk = sc.default_speaker()
                mic = sc.get_microphone(id=str(spk.name), include_loopback=True)
                with mic.recorder(samplerate=self.RATE, channels=2, blocksize=self.BLOCK) as rec:
                    opened = time.time()
                    while self.viewers > 0:
                        d = rec.record(numframes=self.BLOCK)  # ~21 ms of sound
                        m = d.mean(axis=1).astype(np.float32)[-n:]
                        buf = np.concatenate((buf[len(m) :], m))
                        spec = np.abs(np.fft.rfft(buf * win))
                        bands = np.array([spec[a:b].mean() for a, b in zip(lo, hi)], np.float32) * tilt
                        peak = float(bands.max())
                        ref = max(peak, ref * 0.998, 8.0)  # follows loud parts, relaxes over seconds
                        lvl = np.clip((20 * np.log10(np.maximum(bands, 1e-6) / ref) + 42) / 42, 0, 1)
                        with self.cond:
                            self.frame = bytes((lvl * 255).astype(np.uint8))
                            self.seq += 1
                            self.cond.notify_all()
                        if time.time() - opened > 5 and str(sc.default_speaker().name) != str(spk.name):
                            break  # the output was switched: follow it
            except Exception:
                log.exception("visualizer capture failed")
                time.sleep(2)
        log.info("visualizer: capture off")


VIZ = Viz()
