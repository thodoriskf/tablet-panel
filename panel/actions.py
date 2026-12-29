"""Everything a button on the page can do."""

import ctypes

from panel import control_center, remote
from panel.apps import custom_button, game_mode, launch, press, set_buttons
from panel.audio import MIXER, OUTPUTS, audio, mics, mixer_set, set_output, set_volume, toggle_mute
from panel.config import CFG, log, save_config
from panel.discord import DISCORD
from panel.display import BRIGHT, DDC, nightlight_on, screenshot, set_brightness, set_nightlight
from panel.lights import LIGHTS
from panel.media import NOW
from panel.onair import ONAIR
from panel.power import later, power_cancel, power_schedule, run, set_plan
from panel.spotify import SPOTIFY
from panel.steam import STEAM
from panel.weather import WEATHER

REMOTE = remote.Remote(CFG, save_config)


def _set_output_action(b):
    audio(set_output, str(b["id"]))
    OUTPUTS.invalidate()


def _brightness_action(b):
    lvl = int(b["level"])
    DDC.submit(set_brightness, lvl).result(10)
    BRIGHT.value = lvl


def settings_set(b):
    if isinstance(b.get("weather"), dict):
        w = b["weather"]
        lat, lon = float(w["lat"]), float(w["lon"])
        if not (-90 <= lat <= 90 and -180 <= lon <= 180):
            raise ValueError("bad location")
        CFG["weather"] = {"name": str(w.get("name") or "")[:60], "lat": round(lat, 4), "lon": round(lon, 4)}
        WEATHER.invalidate()
    if b.get("photos_every") is not None:
        CFG["photos"]["every"] = max(10, min(3600, int(b["photos_every"])))
    save_config()
    log.info("settings saved: %s", sorted(k for k in b if k != "live"))


def _open_discord_setup():
    """In the PC's own browser: the setup page answers nobody else."""
    run(["explorer.exe", f"http://127.0.0.1:{CFG['port']}/discord"])


ACTIONS = {
    "media.playpause": lambda b: press(0xB3),
    "media.next": lambda b: press(0xB0),
    "media.prev": lambda b: press(0xB1),
    "media.seek": lambda b: NOW.seek(b["pos"]),
    "volume.set": lambda b: audio(set_volume, float(b["level"])),
    "volume.mute": lambda b: audio(toggle_mute, 0),
    "mic.mute": lambda b: audio(toggle_mute, 1),
    "mic.all": lambda b: audio(mics, bool(b["on"])),  # on = every microphone muted
    "audio.output": _set_output_action,
    "launch": lambda b: launch(str(b["app"])),
    "gamemode": lambda b: game_mode(),
    "power.plan": lambda b: set_plan(str(b["plan"])),
    "power.mode": lambda b: control_center.set_mode(str(b["id"])),
    "steam.play": lambda b: STEAM.launch(b["id"]),
    "discord.mute": lambda b: DISCORD.set_mute(bool(b["on"])),
    "discord.deaf": lambda b: DISCORD.set_deaf(bool(b["on"])),
    "discord.join": lambda b: DISCORD.join_channel(b["id"]),
    "discord.leave": lambda b: DISCORD.leave_channel(),
    "discord.person": lambda b: DISCORD.set_person(b["id"], b.get("vol"), b.get("off")),
    "discord.sound": lambda b: DISCORD.play_sound(b["id"], b["guild"]),
    "discord.fav": DISCORD.set_favourite,
    "discord.open": lambda b: DISCORD.show_message(b["id"]),
    "discord.setup": lambda b: _open_discord_setup(),
    "brightness.set": _brightness_action,
    "nightlight": lambda b: set_nightlight(not nightlight_on()),
    "screenshot": lambda b: screenshot(),
    "button": lambda b: custom_button(b["i"]),
    "buttons.set": set_buttons,
    "light.toggle": lambda b: LIGHTS.toggle(b.get("ip")),
    "light.power": lambda b: LIGHTS.power(b.get("ip"), bool(b["on"])),
    "light.live": lambda b: LIGHTS.live_warm(),
    "light.bright": lambda b: LIGHTS.bright(b.get("ip"), b["level"], bool(b.get("live"))),
    "light.ct": lambda b: LIGHTS.ct(b.get("ip"), b["k"], bool(b.get("live"))),
    "light.rgb": lambda b: LIGHTS.rgb(b.get("ip"), b["rgb"], bool(b.get("live"))),
    "light.scene": lambda b: LIGHTS.scene(str(b["scene"])),
    "light.sync": lambda b: LIGHTS.set_auto(screen_sync=bool(b["on"])),
    "light.warmth": lambda b: LIGHTS.set_auto(warmth=bool(b["on"])),
    "light.syncmax": lambda b: LIGHTS.set_auto(sync_max=b["level"]),
    "light.music": lambda b: LIGHTS.set_auto(music_sync=bool(b["on"])),
    "light.mode": lambda b: LIGHTS.set_auto(sync_mode=str(b["mode"])),
    "light.zone": lambda b: LIGHTS.set_auto(zone=(b["ip"], str(b["zone"]))),
    "light.sleep": lambda b: LIGHTS.sleep(b.get("ip"), b["minutes"]),
    "light.wake": lambda b: LIGHTS.set_auto(wake=b),
    "mixer.set": lambda b: (audio(mixer_set, str(b["key"]), float(b["level"])), MIXER.invalidate()),
    "mixer.mute": lambda b: (audio(mixer_set, str(b["key"]), None, bool(b["on"])), MIXER.invalidate()),
    "display.extend": lambda b: run(["DisplaySwitch.exe", "/extend"]),
    "display.external": lambda b: run(["DisplaySwitch.exe", "/external"]),
    "lock": lambda b: ctypes.windll.user32.LockWorkStation(),
    "sleep": lambda b: later(lambda: run(["rundll32.exe", "powrprof.dll,SetSuspendState", "0,1,0"])),
    "power.schedule": lambda b: power_schedule(str(b["kind"]), float(b.get("minutes") or 0)),
    "power.cancel": lambda b: power_cancel(),
    "light.prefs": LIGHTS.set_prefs,
    "light.wakenow": lambda b: LIGHTS.wake_now(bool(b.get("quick"))),
    "remote.forget": lambda b: REMOTE.forget(),
    "settings.set": settings_set,
    "onair.set": ONAIR.set,
    "spotify.play": SPOTIFY.play,
    "spotify.queue": lambda b: SPOTIFY.queue(b["uri"]),
    "spotify.shuffle": lambda b: SPOTIFY.shuffle(bool(b["on"])),
}
