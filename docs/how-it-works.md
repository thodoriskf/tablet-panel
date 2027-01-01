# How it works

For anyone who wants to change the panel, or just wants to know what it does. To install it, see the [README](../README.md).

## The parts

```mermaid
flowchart LR
  subgraph PC
    S["server.py + panel/<br>port 8765"]
    H["sensors_helper.py<br>(administrator)"]
    D[Discord, Steam, Windows]
  end
  subgraph Tablet
    T["tablet_server.py<br>port 8080"]
  end
  B1[Tablet's browser] --> T
  W[Lights window] --> S
  B2[Phone] --> T
  T --> S
  S --- H
  S --- D
  S --> L[Lamps]
  T --> L
```

- **The PC's server** (`server.py`, `panel/`) knows everything about the PC and does what the buttons say. `server.py` only starts the real server as a second process, and starts it again if it crashes.
- **The tablet's server** (`tablet/tablet_server.py`) serves the same page. It runs the lights and the weather itself, and passes everything else on to the PC. When the PC is off it says so, and the page shows what still works.
- **The page** (`web/`) is plain HTML, CSS and JavaScript, without a framework or a build tool. The phone gets the same page with other styles (`phone.css`). `colours.css` says which detail has which colour.

Without a tablet, every browser talks to the PC directly.

## From the PC to the screen

1. The page asks for `/api/stats` once a second, and says which page is open.
2. `panel/sampler.py` collects the numbers once a second, but only while a screen is watching, and it skips most of what the open page doesn't show. If one source fails, its last value stays, the others go on, and the log says it once.
3. `/api/events` is a line that stays open. When something important changes (a new song, a notification, the microphone), the server sends a short message and the page asks for the news at once.

**The music bars** on the standby screen have their own line, `/api/viz`. `panel/visualizer.py` listens to what the PC plays, about 47 times a second, and sends the height of each bar. Only the newest 10 milliseconds of sound count fully, so the bars don't come late. The page moves the bars towards the newest heights by the clock, not by the frame, so a slow device doesn't fall behind the music.

Slow things, like the weather or the list of apps with sound, are read in the background (`Cached` in `panel/config.py`), so no request waits for them.

A tap sends `POST /api/action/<name>` with a little JSON. `panel/actions.py` lists every action. The answer is `{"ok": true}`, or an error that the page shows.

## The Gaming page

**Discord.** The Discord app opens a named pipe for programs on the same PC. `panel/discord_pipe.py` reads and writes its messages, and `panel/discord.py` keeps one connection, follows the call you are in, and remembers the last messages in memory. While the Gaming page is open it has its own line, `/api/discord/live`: the whole state when something changed, and only the list of who is talking when just that changed. This keeps the green rings quick.

**Steam.** `panel/steam.py` reads Steam's own files and registry values: the installed games, their covers, the total play time and which game is running. It counts today's play time itself, in `playtime.json`.

**Power modes.** Laptops made by Clevo come with a program called Control Center, which has four power modes. `panel/control_center.py` asks it to switch in the same way its own buttons do, and then waits until Control Center reports the new mode. Other PCs get two Windows power plans instead.

**FPS and temperatures.** These need administrator rights, so they are in a separate program, `sensors_helper.py`. The server starts it through a scheduled task and writes `heartbeat.json` while somebody is watching. The helper writes `sensors.json` once a second, and stops 20 seconds after the last heartbeat. It measures FPS only while the Gaming page is open or a Steam game runs.

## The lights

`yeelight.py` runs on both the PC and the tablet. It talks to the lamps directly, with the miIO protocol.

- A normal command waits for the lamp's answer, and a lamp takes about one per second. For sliders, screen sync and music sync the lamp opens a fast connection back to the panel, which has no such limit.
- Fades (sleep, wake-up light, alarm) are sent to the lamp as one plan. The lamp runs it by itself, so nothing has to stay awake.
- When a lamp stops answering, the panel searches the network for it. Only the lamp with the right token can give a readable answer, so it is found again when the router gave it a new address. The address in `config.json` stays as it is, because it is also the lamp's name in the settings.
- Screen sync and music sync run on the PC. When they stop, each lamp goes back to how it was.

## The Lights window

`lights_window.pyw` opens Microsoft Edge without its bars, with a profile of its own, and shows `/lights` from the PC's server. It finds an open window by its title, so the key can bring it to the front or close it.

- `web/lights-window.html` is a small page of its own. It shares the fonts, the scene pictures and the light colours with the panel (`scene-pictures.js`, `light-tools.js`, `power-mode-icons.js`).
- `panel/lights_window.py` decides who does the work. With a tablet, the lights belong to the tablet, because the sleep fade and the warmer evening light run there. So light commands go to the tablet, and the PC does them itself when the tablet can't be reached. Sync, sound output and power mode are always the PC's.
- The page shows a change at once and sends it after. While you drag, it sends small steps over the fast connection, and the final value at the end.

## With the PC off

The tablet remembers the PC's buttons and settings, so the page looks the same. Lights and weather work, and the tablet can wake the PC over the network.

A phone that opened the panel from the PC moves to the tablet's address as soon as the tablet answers. It takes its settings along behind the `#` of the address, a part that is never sent to a server.

## The page as one file

The tablet keeps a copy of the page for when the PC is off, so the page is always sent as one file. `webpage.py` puts the styles, fonts and scripts from `web/` into `index.html`, in the order they are listed there. It does the same for the Lights window. All scripts end up in one function, so they share their names and none of them is global.

The PC's own browser gets the files as they are now. Other devices get `tablet/index.html`, if there is one. An open page reloads itself when it sees a new version.

## Who is let in

- Every request for data and every action needs the key, in the `X-Token` header or as `?t=` in the address. Only the tablet's own browser may talk to the tablet's server without it.
- Both servers only answer devices with a home network address.
- **Remote** needs more than the key: the PC asks on its own screen whether to allow the phone.
- The Lights window gets the key inside its page, so nothing has to be typed. That is why `/lights` is only given to a browser on the PC itself, under the PC's own address, and no other website can show it or read it.
- The setup pages for Spotify and Discord work only in the PC's own browser. Discord's secret is never shown again and never written to the log.

## Adding something

**A button:** add a line to `ACTIONS` in `panel/actions.py`, and call it from the page with `act('my.action', { id: 1 })`.

**A number:** add a source to `_sample` in `panel/sampler.py`. It arrives in the page as `s.<name>`, in the `render` functions. If a change should show up at once instead of within a second, add it to `_signature` as well.

**A script or style:** put the file in `web/js` or `web/css` and list it in `web/index.html`.
