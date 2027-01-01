"""Opens the small Lights window. Already open: brings it to the front. Already in front: closes it.

Started by the "Lights" shortcut in the Start menu, or its key Ctrl+Alt+L (lights_shortcut.py makes both).
The window is Microsoft Edge without its bars, showing /lights from the panel's server on this PC.
"""

import ctypes
import json
import os
import socket
import subprocess
import sys
import time
from ctypes import wintypes
from pathlib import Path

BASE = Path(__file__).resolve().parent
TITLE = "Lights"  # the page's title: this is how an open window is found
PROFILE = Path(os.environ["LOCALAPPDATA"]) / "TabletPanel" / "lights-window"  # apart from the normal browser
WIDTH, HEIGHT = 436, 648  # the page corrects the last few pixels itself
SERVER_TASK = "TabletPanel Server"  # made by setup_admin.ps1

# names from the Windows headers
NO_WINDOW = 0x08000000
PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
ERROR_ALREADY_EXISTS = 183
WM_CLOSE = 0x0010
SW_SHOW, SW_RESTORE = 5, 9
SPI_GETWORKAREA = 0x30
MB_ICONERROR = 0x10

user32 = ctypes.WinDLL("user32")
kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
user32.GetForegroundWindow.restype = wintypes.HWND
user32.SetForegroundWindow.argtypes = [wintypes.HWND]
user32.IsIconic.argtypes = [wintypes.HWND]
user32.IsWindowVisible.argtypes = [wintypes.HWND]
user32.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
user32.PostMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
kernel32.OpenProcess.restype = wintypes.HANDLE
kernel32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
kernel32.QueryFullProcessImageNameW.argtypes = [
    wintypes.HANDLE,
    wintypes.DWORD,
    wintypes.LPWSTR,
    ctypes.POINTER(wintypes.DWORD),
]
kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
WindowCallback = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)


def program_of(hwnd):
    """The program a window belongs to, like "msedge.exe"."""
    pid = wintypes.DWORD()
    user32.GetWindowThreadProcessId(wintypes.HWND(hwnd), ctypes.byref(pid))
    process = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid.value)
    if not process:
        return ""
    path, size = ctypes.create_unicode_buffer(1024), wintypes.DWORD(1024)
    ok = kernel32.QueryFullProcessImageNameW(process, 0, path, ctypes.byref(size))
    kernel32.CloseHandle(process)
    return Path(path.value).name.lower() if ok else ""


def find_window():
    """The Lights window, or None. A normal tab can't be mistaken for it: its title ends with the browser's name."""
    found = []

    def look(hwnd, _):
        title, kind = ctypes.create_unicode_buffer(64), ctypes.create_unicode_buffer(64)
        user32.GetWindowTextW(wintypes.HWND(hwnd), title, 64)
        if title.value == TITLE and user32.IsWindowVisible(hwnd):
            user32.GetClassNameW(wintypes.HWND(hwnd), kind, 64)
            if kind.value == "Chrome_WidgetWin_1" and program_of(hwnd) == "msedge.exe":
                found.append(hwnd)
        return True  # go on with the next window

    user32.EnumWindows(WindowCallback(look), 0)
    return found[0] if found else None


def wait_for(check, seconds):
    """What check() returns as soon as that is something, or None when the time is up."""
    end = time.time() + seconds
    while time.time() < end:
        result = check()
        if result:
            return result
        time.sleep(0.1)
    return None


def server_answers(port):
    try:
        socket.create_connection(("127.0.0.1", port), 0.5).close()
        return True
    except OSError:
        return False


def start_server(port):
    """The server normally starts at logon. If it isn't running, start it the same way."""
    command = ["schtasks", "/run", "/tn", SERVER_TASK]
    subprocess.run(command, creationflags=NO_WINDOW, capture_output=True)
    return wait_for(lambda: server_answers(port), 15)


def find_edge():
    for folder in ("ProgramFiles(x86)", "ProgramFiles"):
        edge = Path(os.environ.get(folder, "")) / r"Microsoft\Edge\Application\msedge.exe"
        if edge.exists():
            return edge
    return None


def first_position():
    """Bottom right, above the taskbar. After that, Edge remembers where the window was left."""
    area = wintypes.RECT()
    user32.SystemParametersInfoW(SPI_GETWORKAREA, 0, ctypes.byref(area), 0)
    return f"--window-position={area.right - WIDTH - 6},{area.bottom - HEIGHT - 6}"


def say(problem):
    user32.MessageBoxW(None, problem, TITLE, MB_ICONERROR)


def open_window(port):
    if not server_answers(port) and not start_server(port):
        return say("The panel's server isn't running, and could not be started. Start server.py first.")
    edge = find_edge()
    if not edge:
        return say("Microsoft Edge was not found, and the Lights window needs it.")
    command = [
        str(edge),
        f"--app=http://127.0.0.1:{port}/lights",
        f"--user-data-dir={PROFILE}",
        f"--window-size={WIDTH},{HEIGHT}",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-background-mode",
        "--disable-sync",
        "--disable-extensions",
    ]
    if not (PROFILE / "Default" / "Preferences").exists():
        command.append(first_position())
    subprocess.Popen(command, close_fds=True)
    hwnd = wait_for(find_window, 12)
    if hwnd:
        give_own_button(hwnd)


def give_own_button(hwnd):
    """A button of its own on the taskbar, with the lamp icon. "Pin to taskbar" then pins this program and not a
    browser page."""
    import comtypes
    from comtypes import GUID

    sys.path.insert(0, str(BASE))
    import lights_shortcut as shortcut

    get_store = ctypes.windll.shell32.SHGetPropertyStoreForWindow
    get_store.argtypes = [wintypes.HWND, ctypes.POINTER(GUID), ctypes.c_void_p]
    comtypes.CoInitialize()
    store = ctypes.POINTER(shortcut.IPropertyStore)()
    if get_store(hwnd, ctypes.byref(shortcut.IPropertyStore._iid_), ctypes.byref(store)) != 0:
        return
    command = f'"{sys.executable}" "{Path(__file__).resolve()}"'
    # the id comes last: Windows looks at the others when the id is set
    shortcut.set_taskbar_property(store, shortcut.RELAUNCH_COMMAND, command)
    shortcut.set_taskbar_property(store, shortcut.RELAUNCH_NAME, TITLE)
    shortcut.set_taskbar_property(store, shortcut.RELAUNCH_ICON, f"{shortcut.ICON},0")
    shortcut.set_taskbar_property(store, shortcut.ID, shortcut.APP_ID)


def main():
    hwnd = find_window()
    if hwnd and user32.GetForegroundWindow() == hwnd:
        user32.PostMessageW(hwnd, WM_CLOSE, 0, 0)
    elif hwnd:
        user32.ShowWindow(hwnd, SW_RESTORE if user32.IsIconic(hwnd) else SW_SHOW)
        user32.SetForegroundWindow(hwnd)
    else:
        # the key pressed twice: the first one is still opening the window
        kernel32.CreateMutexW(None, False, "TabletPanelLightsWindow")
        if ctypes.get_last_error() != ERROR_ALREADY_EXISTS:
            config = json.loads((BASE / "config.json").read_text(encoding="utf-8"))
            open_window(config.get("port", 8765))


if __name__ == "__main__":
    main()
