# Tablet Panel

A control panel for a Windows PC and Xiaomi/Yeelight lamps. It runs on an old Android tablet on the desk, and on an iPhone.

![The dashboard on the tablet](docs/dashboard.png)

The PC runs a small Python server. The tablet runs its own small server, so the lights and the weather keep working while the PC is off. The tablet is optional: the panel also opens in any browser on the home network, straight from the PC.

## What it does

- **Dashboard:** CPU, GPU, memory, network, app launchers, your own shortcut buttons, notifications, screenshots, lock, and sleep, restart or shut down (now or on a timer)
- **Media:** now playing, synced lyrics, Spotify library, volume per app, sound outputs, all microphones off, monitor brightness and night light
- **Gaming:** Discord calls, Steam games and play time, FPS, temperatures and fans, power modes, monitor modes, and a Game mode button that closes some programs and opens Steam
- **Lights:** scenes, colours, screen sync, music sync, warmer light after sunset, sleep fade, wake-up light
- **Lights window:** a small window on the PC for the lights, the sound output and the power mode, one key away
- **Weather:** forecast, air quality, moon, rain radar
- **Standby:** clock, photo frame, music visualizer, FPS while you play, your next appointments, and what to wear today
- **Alerts:** rain on the way, low battery, high temperatures, a full disk, finished downloads, and time for a break
- **On air:** a light turns red while an app uses the microphone or camera
- **Wake the PC:** the tablet can wake it over the network
- **Wave and room light:** with the [tablet app](#tablet-app-optional), a wave of the hand leaves standby, and the screen's brightness follows the light in the room
- **Your way:** arrange or hide pages, choose the home page, tint the panel in the colours of the album, and let it switch to Gaming when a game starts or to Weather when rain is coming

| Lights | Weather |
| --- | --- |
| ![Lights page](docs/lights.png) | ![Weather page](docs/weather.png) |

| Media and the Spotify library | Lyrics and sound |
| --- | --- |
| ![Media page with the Spotify library](docs/media.png) | ![Lyrics, sound outputs and the volume of each app](docs/sound.png) |

![The Gaming page during a Discord call](docs/gaming.png)

![Standby while music plays](docs/standby.png)

### On the PC

The small [Lights window](#lights-window-optional) opens with **Ctrl+Alt+L**: scenes, the colour of one light, and screen sync.

![The Lights window with a scene, with the colours of one light, and during screen sync](docs/lights-window.png)

### On the iPhone

The same page has its own layout for phones.

![Home, Lights, Weather and Gaming on the iPhone](docs/iphone.png)

It also adds:

- **Remote:** the phone as a trackpad and keyboard for the PC
- **Send to PC:** links, text and photos from the share button
- **Alarm lights:** the lights rise in steps when the iPhone's alarm rings
- **PC off:** with a tablet, the phone moves to the tablet's address by itself and keeps working

![Remote when the PC asks the first time, Remote in use, Alarm lights and Send to PC](docs/iphone-remote.png)

The pictures show example data.

## What you need

- Windows 11 and [Python 3.12](https://www.python.org/downloads/)

Everything else is optional:

| For | You need |
| --- | --- |
| Lights | Xiaomi/Yeelight Wi-Fi lamps and their tokens ([how to get them](#lights)) |
| Lights window | The lights, and Microsoft Edge, which comes with Windows |
| Tablet | Android 9 or newer, with Termux, Termux:API and Termux:Boot |
| iPhone | The home Wi-Fi, and the Shortcuts app for Send to PC and Alarm lights |
| GPU numbers | An NVIDIA card |
| Temperatures and FPS | The [admin setup](#start-by-itself-temperatures-and-fps) |
| Spotify library | Spotify Premium |
| Discord | The Discord app on the PC, and a free Discord application of your own ([how to set it up](#discord)) |
| Steam games | Steam on the PC. Nothing to set up |
| The four power modes | A laptop with Control Center (made by Clevo, sold under many names). Other PCs get two Windows power plans |

It has been used with Windows 11, a 1280x800 Android tablet, an iPhone and `yeelink.light.color5` lamps.

## Setup

### PC

Download the code (**Code > Download ZIP**, or `git clone`), open PowerShell in its folder and run:

```powershell
python -m venv .venv
.venv\Scripts\pip install -r requirements.txt
.venv\Scripts\python server.py
```

The first start creates `config.json` with a random key. Then open <http://127.0.0.1:8765/connect> on the PC. It shows the panel's address and a QR code.

The weather starts in London. Change the city in the panel, under **Settings > Weather** (the gear in the bottom bar).

### Start by itself, temperatures and FPS

`setup_admin.ps1` needs to run once as administrator. Read it first, because it changes these things on the PC:

- sets the network you are on to Private, and opens port 8765 to devices on it
- installs PawnIO, the driver used to read the CPU temperature
- adds two scheduled tasks: the panel at logon, and the sensor helper, which runs as administrator

Temperatures and FPS also need these two programs:

```powershell
winget install LibreHardwareMonitor.LibreHardwareMonitor
winget install Intel.PresentMon.Console
```

Without this setup the panel works, but other devices may be blocked by the Windows firewall.

### Lights

The panel talks to the lamps directly over the home network (the miIO protocol, UDP port 54321). The Xiaomi cloud is needed only once, to get each lamp's token, which is the key that lets the panel control it.

**Which lamps work:** Wi-Fi lamps made by Yeelight, also the ones sold as Xiaomi or Mi, whose model starts with `yeelink.light.`. Only `yeelink.light.color5` has been tested; the others should work if they accept the same commands. White-only lamps have no colours, so colour scenes and sync won't work on them. Bluetooth, Zigbee and Philips lamps are not supported.

**Getting the tokens**

1. Add the lamps to the Xiaomi Home app, on the same network as the PC.
2. Download `token_extractor.exe` from the [releases of Xiaomi Cloud Tokens Extractor](https://github.com/PiotrMachowski/Xiaomi-cloud-tokens-extractor/releases/latest). It is a separate open source project. Get it only from there, because it signs in to your Xiaomi account.
3. Run it and choose `q` to sign in with a QR code, so you don't have to type your password. `p` signs in with a user name and password.
4. Choose your server region, the one set in the Xiaomi Home app (`de` for most of Europe). Leave it empty to search all of them.
5. For each lamp, note the **IP**, the **TOKEN** (32 characters) and the **MODEL**.

**Adding them to the panel**

Stop the server, put the lamps in `config.json`, and start it again:

```json
"xiaomi_lights": {
  "192.168.1.50": { "token": "32 hex digits", "name": "Ceiling" },
  "192.168.1.51": { "token": "32 hex digits", "name": "Desk lamp" }
}
```

The tablet needs the same list in `tablet/tablet_config.json`, so it can run the lights while the PC is off.

### Lights window (optional)

A small window on the PC, for when the tablet is out of reach. Make its shortcut once:

```powershell
.venv\Scripts\python lights_shortcut.py
```

This puts **Lights** in the Start menu, with the key **Ctrl+Alt+L**. The key opens the window, brings it to the front, or closes it when it is in front already. Right-click its button on the taskbar to pin it there. `lights_shortcut.py --remove` takes the shortcut away again.

| In the window | What it does |
| --- | --- |
| Click a light in the drawn room, or its bulb | Turns it on or off |
| The round colour button | White tones and colours, for one light or for all |
| `1` `2` `3` `4` | Bright, Relax, Movie, Night |
| `0` | All lights off, or on again |
| Up and down arrows, mouse wheel | Brightness |
| `Esc` | Closes the colours, then the window |

The room shows a ceiling light and a lamp. The panel tells them apart by their names in `config.json`: one with `ceiling` in it, one with `lamp`, `desk`, `table` or `floor`. With other names, the first light is the ceiling light. Lights that are not in the drawing still have their own line below it.

### Tablet

Install [Termux](https://github.com/termux/termux-app#installation), Termux:API and Termux:Boot, all three from the same place (F-Droid is the easiest). Apps from different places don't work together, and the Google Play version is not recommended by its makers. Open Termux:Boot once, so Android lets it start by itself.

1. On the PC, build the page: `.venv\Scripts\python webpage.py tablet/index.html`
2. Copy `tablet/tablet_config.example.json` to `tablet/tablet_config.json` and fill it in: the PC's address, the `token` from the PC's `config.json`, the lamps, and your city.
3. Copy the `tablet` folder's files and `yeelight.py` to `Download/tabletpanel` on the tablet.
4. In Termux, run `termux-setup-storage` once and allow it, then `bash /sdcard/Download/tabletpanel/setup.sh`. It ends with `PANEL OK`.
5. Open `http://127.0.0.1:8080/?t=KEY` in the tablet's browser, with the same token as `KEY`. The browser remembers it.

Give the PC and the tablet a fixed address in your router, or they will lose each other when the addresses change.

### Tablet app (optional)

`android` holds a small full-screen app for the tablet. It opens the panel after a restart, and adds wave to wake and automatic brightness. There is no ready-made APK, so you build it yourself:

1. Put a JDK 17 in `%USERPROFILE%\Android\jdk` and the Android SDK in `%USERPROFILE%\Android\sdk`, with `build-tools\34.0.0` and `platforms\android-34`. For another folder, use `-Toolchain`.
2. Choose a password for the signing key: `$env:PANEL_KEY_PASSWORD = "your password"`. Keep it, and the `panel.keystore` file it creates: updates need the same key.
3. Run `android\build.ps1`.
4. Turn on USB debugging on the tablet, connect it, run `winget install Google.PlatformTools`, then `android\install.ps1`.

### iPhone

Scan the QR code from <http://127.0.0.1:8765/connect> with the camera, on the home Wi-Fi.

If you have a tablet, the page then moves to the tablet's address by itself, so it also works with the PC off. Save it with **Share > Add to Home Screen** after it has moved. An icon that was saved before stops working when the PC is off.

You can also make a QR code that opens the tablet's address right away. It writes `phone-link.html`:

```powershell
.venv\Scripts\python phone_link.py 192.168.1.20
```

- **Remote** is the arrow button at the top. The first time, the PC asks whether to allow the phone, and both show the same four digits.
- **Send to PC** and **Alarm lights** are two shortcuts you make once. The steps and the links are in the panel, under **Settings > iPhone**. Alarm lights needs the tablet.

### Spotify

Playing, pausing and skipping work with any player. For your Spotify library, open <http://127.0.0.1:8765/spotify> on the PC and follow the steps. You create a free app in Spotify's developer dashboard and paste its Client ID. The owner of that app needs Premium.

### Discord

The Gaming page shows the call you are in, who is talking, and new messages. You can mute, deafen, leave, change each person's volume, and join your voice channels with one tap.

Open <http://127.0.0.1:8765/discord> on the PC while Discord is running, and follow the steps. It takes about five minutes:

1. Create a free application in the [Discord Developer Portal](https://discord.com/developers/applications).
2. On its **OAuth2** page, add `https://127.0.0.1` under **Redirects** and save.
3. Paste its Client ID and Client Secret into the setup page, then press **Authorize** in the window that Discord opens.

If Discord refuses, add your own account under **App Testers** in the portal and accept the invitation. **Choose channels** on the Gaming page picks the voice channels that get a button.

The volume of a person changes only what you hear. The soundboard shows Discord's own sounds and those of the server you are in. Sounds of other servers need Nitro, so they are left out. These buttons use a part of Discord that is not documented, so they may disappear one day.

## Settings

Most settings are in the panel, behind the gear. The rest are in `config.json`. **Stop the server before you edit it**, because the server saves its own copy over the file.

| Setting | What it does |
| --- | --- |
| `port`, `token` | The panel's port and key. A new token locks out every device until it opens the new link |
| `apps` | The Launch buttons. `cmd` is a program, `aumid` is a Microsoft Store app |
| `buttons` | The shortcut buttons: `keys` presses a combination, `open` opens a link, file or folder, `run` starts a program |
| `game_mode` | What the Game mode button closes and starts |
| `power_plans` | The two power plans, for PCs without Control Center. `powercfg /list` shows the ids on your PC |
| `audio_hide` | Sound outputs to leave out of the list |
| `weather` | The city and its coordinates |
| `calendar_ics` | Links to calendars in iCal format, for the standby screen |
| `photos` | Folders for the photo frame, and the seconds per photo. It starts with your Pictures folder |
| `alerts` | The limits for the alerts. `false` or `0` turns one off |
| `xiaomi_lights` | The lamps, see [Lights](#lights) |
| `discord` | The Discord keys, login and channels. Use the [setup page](#discord) instead of editing it |
| `tablet_guard` | Optional: `{"serial": "..."}` lets the PC reopen the panel over USB after the tablet restarts. `adb devices` shows the serial |

## Updating and changing it

- Restart the server after changing a Python file. If it starts by itself, signing out of Windows and back in does it.
- Changes in `web` show up on the PC at once, also in the Lights window when you open it again. Other devices get the page in `tablet/index.html`, if you built one, so build it again when you are happy with the changes.
- The tablet fetches the new page, `tablet_server.py` and `yeelight.py` from the PC by itself, within about a minute.

## If something doesn't work

| Problem | Try this |
| --- | --- |
| Another device can't open the panel | Same Wi-Fi, not a guest network. Run `setup_admin.ps1`, or allow port 8765 in the Windows firewall |
| "Not connected" | Open the link with the key again, from `/connect` |
| A lamp doesn't answer | Check that it has power. The panel finds a lamp with a new address by itself, within a few minutes. After a reset, or when added to the app again, it usually has a new token |
| The Lights window doesn't open | It needs Microsoft Edge. If the panel's server isn't running, the window tries to start it, which works after `setup_admin.ps1`; otherwise start `server.py` first |
| Ctrl+Alt+L does nothing | Run `lights_shortcut.py` again. Another program may use the same key: change it in the shortcut's **Properties** |
| No temperatures or FPS | They need `setup_admin.ps1` and the two programs. FPS shows only while the Gaming page is open or a Steam game runs |
| Discord doesn't connect | It has to run on the same PC, not in the browser. `/discord` on the PC says what is missing |
| No notifications | Windows settings, Privacy & security > Notifications: let apps access them |
| The tablet stays on "PC offline" | Check the address and token in `tablet_config.json` on the tablet, in `~/panel` |
| The PC doesn't wake up | Turn on Wake-on-LAN in the BIOS and in the network adapter's settings, and use a cable |

The logs say more: `panel.log` on the PC, `~/panel/panel.log` and `~/panel/panel.out` on the tablet, and `sensors.log` for temperatures and FPS.

## Privacy and security

There is no account and no tracking. The panel contacts only these services:

| Service | What it gets |
| --- | --- |
| Open-Meteo | the coordinates of your city, and what you type in the city search |
| RainViewer and Esri | the map area on the radar |
| LRCLIB | the title and artist of the song that is playing |
| Spotify | only if you connect it |
| Discord | only if you connect it: the login goes to discord.com, and the pictures of people come from cdn.discordapp.com |

Everything about Steam is read from this PC. Discord messages are kept in memory only.

The panel is made for a home network. It uses plain HTTP, and **anyone with the key can control the PC, so don't open its ports to the internet**. These files hold keys, and git ignores them: `config.json` (also the Spotify and Discord logins), `tablet/tablet_config.json`, `phone-link.html`. Keep the lamps' tokens private too.

If you share a log or a screenshot when you ask for help, check it for your key, addresses, song and game titles, and Discord names first.

## Where things are

[How it works](docs/how-it-works.md) explains how the parts fit together, and how to add something of your own.

| Path | What |
| --- | --- |
| `server.py`, `panel/` | the PC server, one file per topic |
| `web/` | the page: markup, styles and scripts |
| `web/css/phone.css`, `web/js/phone.js`, `web/js/phone-remote.js` | the iPhone layout, its sliders, and the remote |
| `panel/remote.py` | the PC side of Remote and Send to PC |
| `panel/discord.py`, `panel/discord_pipe.py` | Discord: the state of the call, and the connection to the app |
| `panel/steam.py`, `panel/control_center.py` | Steam's games and play time, and the power modes |
| `lights_window.pyw`, `lights_shortcut.py` | open the Lights window, and make its shortcut |
| `web/lights-window.html`, `panel/lights_window.py` | the Lights window's page, and its part of the server |
| `webpage.py` | joins `web/` into one page |
| `phone_link.py` | makes the QR code for the phone, through the tablet |
| `yeelight.py` | the lights, used by both the PC and the tablet |
| `sensors_helper.py` | temperatures, fans and FPS (runs as administrator) |
| `tablet/` | the tablet's server and its setup |
| `android/` | the optional tablet app |

## Good to know

- The PC side is for Windows only, and the panel is in English.
- The Discord part is new. Seeing the call, who is talking, mute and the soundboard were tried in a real call. Other people's volume, deafening, joining and leaving, and new messages have only been tested with a simulated Discord so far.
- Bugs and ideas are welcome under **Issues**. For a bug, say which Windows version, device and lamp model you use.
- This is a hobby project. It is not connected to Xiaomi, Yeelight, Spotify, Discord, Valve, Clevo, Apple or any other company named here.

## Credits

- Icons: [Meteocons](https://github.com/basmilius/meteocons) (MIT) and [Lucide](https://github.com/lucide-icons/lucide) (ISC), see [the notices](THIRD-PARTY-NOTICES.md)
- Font of the clock and the numbers: [Barlow](https://github.com/jpt/barlow) (OFL)
- Weather and air quality: [Open-Meteo](https://open-meteo.com), CAMS
- Radar and map: [RainViewer](https://www.rainviewer.com), Esri, HERE, Garmin, OpenStreetMap
- Lyrics: [LRCLIB](https://lrclib.net)
- Lamp tokens: [Xiaomi Cloud Tokens Extractor](https://github.com/PiotrMachowski/Xiaomi-cloud-tokens-extractor) (MIT, not included here)

## License

[MIT](LICENSE)
