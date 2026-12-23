"""The PC side of the tablet panel."""

import ctypes
import sys
import warnings

# COM objects (audio, screen capture) must be free-threaded: Python's garbage collector may release them on
# any thread, and releasing an apartment-bound object on the wrong one crashes the process.
# This has to be set before comtypes is imported anywhere.
sys.coinit_flags = 0  # COINIT_MULTITHREADED

warnings.filterwarnings("ignore")  # pycaw warns about every unreadable device property

try:  # real pixels for screenshots on scaled displays
    ctypes.windll.user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
except Exception:
    pass
