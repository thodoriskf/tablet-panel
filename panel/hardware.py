"""CPU clock, GPU, and the elevated sensor helper (CPU temperature, fans, FPS)."""

import ctypes
import json
import subprocess
import time
from ctypes import wintypes

import psutil

from panel.config import BASE, NO_WINDOW, Cached, log

HEARTBEAT = BASE / "heartbeat.json"  # read by sensors_helper.py
SENSORS = BASE / "sensors.json"  # written by sensors_helper.py
SENSOR_TASK = "TabletPanel Sensors"


class _PdhValue(ctypes.Structure):
    _fields_ = [("CStatus", wintypes.DWORD), ("doubleValue", ctypes.c_double)]


class CpuClock:
    """Effective CPU clock = base clock x '% Processor Performance' (includes turbo)."""

    def __init__(self):
        self.ok = False
        try:
            self.pdh = ctypes.WinDLL("pdh")
            self.query, self.counter = ctypes.c_void_p(), ctypes.c_void_p()
            if self.pdh.PdhOpenQueryW(None, None, ctypes.byref(self.query)) != 0:
                return
            if (
                self.pdh.PdhAddEnglishCounterW(
                    self.query,
                    r"\Processor Information(_Total)\% Processor Performance",
                    None,
                    ctypes.byref(self.counter),
                )
                != 0
            ):
                return
            self.pdh.PdhCollectQueryData(self.query)
            self.base_mhz = (psutil.cpu_freq().max or 0) or None
            self.ok = self.base_mhz is not None
        except Exception:
            log.exception("PDH init failed")

    def read_ghz(self):
        if not self.ok:
            return None
        self.pdh.PdhCollectQueryData(self.query)
        val = _PdhValue()
        if self.pdh.PdhGetFormattedCounterValue(self.counter, 0x200, None, ctypes.byref(val)) != 0:
            return None
        return round(self.base_mhz * val.doubleValue / 100 / 1000, 2)


class Gpu:
    def __init__(self):
        self.h = None
        try:
            import pynvml as nv

            nv.nvmlInit()
            self.nv = nv
            self.h = nv.nvmlDeviceGetHandleByIndex(0)
            name = nv.nvmlDeviceGetName(self.h)
            self.name = name.decode() if isinstance(name, bytes) else name
        except Exception:
            log.exception("NVML init failed")

    def read(self):
        if not self.h:
            return None
        nv, h = self.nv, self.h
        try:
            mem = nv.nvmlDeviceGetMemoryInfo(h)
            out = {
                "name": self.name.replace("NVIDIA GeForce ", ""),
                "load": nv.nvmlDeviceGetUtilizationRates(h).gpu,
                "temp": nv.nvmlDeviceGetTemperature(h, nv.NVML_TEMPERATURE_GPU),
                "clock": nv.nvmlDeviceGetClockInfo(h, nv.NVML_CLOCK_GRAPHICS),
                "vram_used": mem.used,
                "vram_total": mem.total,
            }
            try:
                out["power"] = round(nv.nvmlDeviceGetPowerUsage(h) / 1000, 1)
            except Exception:
                out["power"] = None
            try:
                out["fan"] = nv.nvmlDeviceGetFanSpeed(h)
            except Exception:
                out["fan"] = None
            return out
        except Exception:
            log.exception("NVML read failed")
            return None


def _sensor_task_exists():
    r = subprocess.run(
        ["schtasks", "/query", "/tn", SENSOR_TASK], capture_output=True, creationflags=NO_WINDOW
    )
    return r.returncode == 0


SENSOR_TASK_OK = Cached(_sensor_task_exists, 60, False)


class Sensors:
    def __init__(self):
        self.last_start = 0.0

    def heartbeat(self, fps_wanted):
        try:
            HEARTBEAT.write_text(json.dumps({"time": time.time(), "fps": fps_wanted}))
        except OSError:
            pass

    def read(self):
        data = None
        try:
            data = json.loads(SENSORS.read_text(encoding="utf-8"))
        except Exception:
            pass
        fresh = data is not None and time.time() - data.get("time", 0) < 6
        if not fresh and SENSOR_TASK_OK.get() and time.time() - self.last_start > 20:
            self.last_start = time.time()
            subprocess.run(
                ["schtasks", "/run", "/tn", SENSOR_TASK], capture_output=True, creationflags=NO_WINDOW
            )
        if not fresh:
            return {"available": bool(SENSOR_TASK_OK.value), "running": False}
        data.update(available=True, running=True)
        return data


SENSOR = Sensors()
