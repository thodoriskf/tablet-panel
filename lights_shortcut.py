r"""Puts "Lights" in the Start menu, with the key Ctrl+Alt+L. It opens the small Lights window.

    .venv\Scripts\python lights_shortcut.py               make the shortcut
    .venv\Scripts\python lights_shortcut.py --remove      take it away again
"""

import ctypes
import os
import sys
from ctypes import wintypes
from pathlib import Path

import comtypes
import comtypes.client
from comtypes import COMMETHOD, GUID, HRESULT, IUnknown
from comtypes.persist import IPersistFile
from comtypes.shelllink import IShellLinkW, ShellLink

BASE = Path(__file__).resolve().parent
ICON = BASE / "web" / "img" / "lights.ico"
SHORTCUT = Path(os.environ["APPDATA"]) / r"Microsoft\Windows\Start Menu\Programs\Lights.lnk"
CTRL, ALT = 2, 4

# What the taskbar knows about a window or a shortcut (System.AppUserModel.*). With the same APP_ID, the window and
# its shortcut are one button; the other three are used when the window is pinned.
APP_ID = "TabletPanel.Lights"
RELAUNCH_COMMAND, RELAUNCH_ICON, RELAUNCH_NAME, ID = 2, 3, 4, 5
APP_USER_MODEL = GUID("{9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3}")
VT_LPWSTR = 31

ASSOCIATIONS_ITEM_UPDATED, PATH_IS_TEXT = 0x2, 0x5  # for SHChangeNotify


class PROPERTYKEY(ctypes.Structure):
    _fields_ = [("group", GUID), ("number", wintypes.DWORD)]


class PROPVARIANT(ctypes.Structure):
    _fields_ = [
        ("type", ctypes.c_ushort),
        ("reserved", ctypes.c_ushort * 3),
        ("text", ctypes.c_wchar_p),
        ("unused", ctypes.c_void_p),
    ]


class IPropertyStore(IUnknown):
    _iid_ = GUID("{886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99}")
    _methods_ = [
        COMMETHOD([], HRESULT, "GetCount", (["out"], ctypes.POINTER(wintypes.DWORD))),
        COMMETHOD(
            [], HRESULT, "GetAt", (["in"], wintypes.DWORD), (["out"], ctypes.POINTER(PROPERTYKEY))
        ),
        COMMETHOD(
            [],
            HRESULT,
            "GetValue",
            (["in"], ctypes.POINTER(PROPERTYKEY)),
            (["out"], ctypes.POINTER(PROPVARIANT)),
        ),
        COMMETHOD(
            [],
            HRESULT,
            "SetValue",
            (["in"], ctypes.POINTER(PROPERTYKEY)),
            (["in"], ctypes.POINTER(PROPVARIANT)),
        ),
        COMMETHOD([], HRESULT, "Commit"),
    ]


def set_taskbar_property(store, number, text):
    key, value = PROPERTYKEY(APP_USER_MODEL, number), PROPVARIANT(type=VT_LPWSTR, text=text)
    store.SetValue(ctypes.byref(key), ctypes.byref(value))


def make():
    link = comtypes.client.CreateObject(ShellLink, interface=IShellLinkW)
    link.SetPath(str(BASE / r".venv\Scripts\pythonw.exe"))
    link.SetArguments(f'"{BASE / "lights_window.pyw"}"')
    link.SetWorkingDirectory(str(BASE))
    link.SetIconLocation(str(ICON), 0)
    link.SetDescription("Room lights, sound output and power mode")
    link.Hotkey = (CTRL | ALT) << 8 | ord("L")
    store = link.QueryInterface(IPropertyStore)
    set_taskbar_property(store, ID, APP_ID)
    store.Commit()
    link.QueryInterface(IPersistFile).Save(str(SHORTCUT), True)
    # tell Windows now: otherwise the key may only work after signing in again
    ctypes.windll.shell32.SHChangeNotify(
        ASSOCIATIONS_ITEM_UPDATED, PATH_IS_TEXT, ctypes.c_wchar_p(str(SHORTCUT)), None
    )
    print("made", SHORTCUT)


def remove():
    SHORTCUT.unlink(missing_ok=True)
    print("removed", SHORTCUT)


if __name__ == "__main__":
    remove() if "--remove" in sys.argv else make()
