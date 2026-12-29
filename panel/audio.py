"""Volume, microphones, output devices and the volume mixer (Core Audio through pycaw)."""

import time
from concurrent.futures import ThreadPoolExecutor

import psutil

from panel.config import CFG, Cached


def _com_init():
    import comtypes

    comtypes.CoInitializeEx(comtypes.COINIT_MULTITHREADED)


AUDIO = ThreadPoolExecutor(max_workers=1, initializer=_com_init)  # all COM calls on one thread


def _enumerator():
    import comtypes
    from pycaw.constants import CLSID_MMDeviceEnumerator
    from pycaw.pycaw import IMMDeviceEnumerator

    return comtypes.CoCreateInstance(
        CLSID_MMDeviceEnumerator, IMMDeviceEnumerator, comtypes.CLSCTX_INPROC_SERVER
    )


def _endpoint(flow):  # 0 = speakers/output, 1 = microphone
    import comtypes
    from pycaw.pycaw import IAudioEndpointVolume

    dev = _enumerator().GetDefaultAudioEndpoint(flow, 0)
    iface = dev.Activate(IAudioEndpointVolume._iid_, comtypes.CLSCTX_ALL, None)
    # QueryInterface adds a reference. ctypes.cast made a 2nd wrapper WITHOUT one, so the object was
    # released twice when Python cleaned up -> random access-violation crashes on whatever thread ran the GC.
    return iface.QueryInterface(IAudioEndpointVolume)


def audio_state():
    out = {"volume": None, "muted": None, "mic_muted": None}
    try:
        spk = _endpoint(0)
        out["volume"] = round(spk.GetMasterVolumeLevelScalar() * 100)
        out["muted"] = bool(spk.GetMute())
    except Exception:
        pass
    try:
        out["mic_muted"] = bool(_endpoint(1).GetMute())
    except Exception:
        pass
    try:
        out["mics"] = mics()
    except Exception:
        out["mics"] = None
    return out


def mics(mute=None):
    """Every active microphone (not only the default one): mute/unmute them all when `mute` is given.
    Returns {"count", "all_muted"}: the panel's "All mics off" switch."""
    import comtypes
    from pycaw.pycaw import IAudioEndpointVolume

    coll = _enumerator().EnumAudioEndpoints(1, 1)  # eCapture, DEVICE_STATE_ACTIVE
    n = muted = 0
    for i in range(coll.GetCount()):
        try:
            ep = (
                coll.Item(i)
                .Activate(IAudioEndpointVolume._iid_, comtypes.CLSCTX_ALL, None)
                .QueryInterface(IAudioEndpointVolume)
            )
            if mute is not None:
                ep.SetMute(1 if mute else 0, None)
            n += 1
            muted += bool(ep.GetMute())
        except Exception:
            continue
    return {"count": n, "all_muted": n > 0 and muted == n}


def list_outputs():
    """Active playback devices, minus the virtual ones listed in audio_hide."""
    from pycaw.utils import AudioUtilities

    enum = _enumerator()
    try:
        default_id = enum.GetDefaultAudioEndpoint(0, 0).GetId()
    except Exception:
        default_id = None
    coll = enum.EnumAudioEndpoints(0, 1)  # eRender, DEVICE_STATE_ACTIVE
    out = []
    for i in range(coll.GetCount()):
        dev = AudioUtilities.CreateDevice(coll.Item(i))
        name = dev.FriendlyName or "?"
        if any(h.lower() in name.lower() for h in CFG["audio_hide"]):
            continue
        out.append({"id": dev.id, "name": name, "default": dev.id == default_id})
    return out


def set_output(dev_id):
    from pycaw.constants import ERole
    from pycaw.utils import AudioUtilities

    AudioUtilities.SetDefaultDevice(dev_id, roles=[ERole.eConsole, ERole.eMultimedia, ERole.eCommunications])


def audio(fn, *args):
    return AUDIO.submit(fn, *args).result(timeout=4)


_METER = {"ptr": None, "at": 0.0}


def _peak():
    """Peak level (0..1) of what the default speakers are playing right now."""
    import comtypes
    from pycaw.pycaw import IAudioMeterInformation

    if _METER["ptr"] is None or time.time() - _METER["at"] > 5:  # follow output switches
        dev = _enumerator().GetDefaultAudioEndpoint(0, 0)
        iface = dev.Activate(IAudioMeterInformation._iid_, comtypes.CLSCTX_ALL, None)
        _METER["ptr"] = iface.QueryInterface(IAudioMeterInformation)
        _METER["at"] = time.time()
    return float(_METER["ptr"].GetPeakValue())


def sound_level():
    try:
        return audio(_peak)
    except Exception:
        _METER["ptr"] = None
        return 0.0


def set_volume(level):
    _endpoint(0).SetMasterVolumeLevelScalar(max(0.0, min(1.0, level / 100)), None)


def toggle_mute(flow):
    ep = _endpoint(flow)
    ep.SetMute(not ep.GetMute(), None)


OUTPUTS = Cached(lambda: audio(list_outputs), 4, None)  # None = not read yet

MIX_NAMES = {
    "spotify": "Spotify",
    "discord": "Discord",
    "chrome": "Chrome",
    "msedge": "Edge",
    "firefox": "Firefox",
    "steam": "Steam",
    "steamwebhelper": "Steam",
    "code": "VS Code",
    "riotclientservices": "Riot Client",
    "leagueclientux": "League",
    "valorant-win64-shipping": "Valorant",
}


def _sessions():
    """Audio sessions grouped by app: {key: [session, ...]}. pid 0 = Windows system sounds."""
    from pycaw.pycaw import AudioUtilities

    groups = {}
    for s in AudioUtilities.GetAllSessions():
        try:
            key = s.Process.name().lower().removesuffix(".exe") if s.Process else "system"
        except Exception:
            continue
        groups.setdefault(key, []).append(s)
    return groups


def capture_apps():
    """Apps recording from any microphone right now: active sessions on the capture endpoints.
    (Windows' privacy log of mic use isn't kept up to date on every build; the audio engine always is.)"""
    import comtypes
    from pycaw.pycaw import IAudioSessionControl2, IAudioSessionManager2

    coll = _enumerator().EnumAudioEndpoints(1, 1)  # eCapture, DEVICE_STATE_ACTIVE
    out = set()
    for i in range(coll.GetCount()):
        try:
            mgr = coll.Item(i).Activate(IAudioSessionManager2._iid_, comtypes.CLSCTX_ALL, None)
            mgr = mgr.QueryInterface(IAudioSessionManager2)
            en = mgr.GetSessionEnumerator()
            for k in range(en.GetCount()):
                ctl = en.GetSession(k).QueryInterface(IAudioSessionControl2)
                if ctl.GetState() != 1:  # AudioSessionStateActive
                    continue
                pid = ctl.GetProcessId()
                if pid:
                    try:
                        out.add(psutil.Process(pid).name().lower().removesuffix(".exe"))
                    except psutil.Error:
                        pass
        except Exception:
            continue
    return sorted(out)


MIX_EXE = {}  # mixer key -> the app's .exe, for its icon


def _mixer():
    out = []
    for key, ss in _sessions().items():
        v = ss[0].SimpleAudioVolume
        label = "System sounds" if key == "system" else MIX_NAMES.get(key, key[:1].upper() + key[1:])
        if key != "system" and key not in MIX_EXE:
            try:
                MIX_EXE[key] = ss[0].Process.exe()
            except Exception:
                MIX_EXE[key] = ""
        out.append(
            {
                "key": key,
                "name": label,
                "level": round(v.GetMasterVolume() * 100),
                "muted": bool(v.GetMute()),
                "active": any(s.State == 1 for s in ss),
                "icon": bool(MIX_EXE.get(key)),
            }
        )
    out.sort(key=lambda x: (x["key"] == "system", not x["active"], x["name"].lower()))
    return out


def mixer_set(key, level=None, mute=None):
    for s in _sessions().get(key, []):
        v = s.SimpleAudioVolume
        if level is not None:
            v.SetMasterVolume(max(0.0, min(1.0, level / 100)), None)
        if mute is not None:
            v.SetMute(1 if mute else 0, None)


MIXER = Cached(lambda: audio(_mixer), 2, None)
