"""The pages for the laptop itself: the tablet's QR code, and connecting Spotify and Discord."""

from html import escape

STYLE = """
<style>
  body { background: #12110e; color: #ebeae7; font: 16px/1.5 system-ui; max-width: 720px; margin: 40px auto; padding: 0 20px }
  a { color: #f2b950 }
  li { margin: 8px 0 }
  form { display: flex; gap: 8px }
  form.keys { flex-direction: column; max-width: 460px }
  form.keys button { align-self: start }
  input { flex: 1; padding: 10px; border-radius: 8px; border: 1px solid #333; background: #1b1a17; color: #fff; font: inherit }
  button { padding: 10px 18px; border-radius: 8px; border: 0; background: #1db954; color: #000; font-weight: 700; font-size: 15px }
  button.discord { background: #5865f2; color: #fff }
  button.plain { background: #282724; color: #ebeae7 }
  details { margin-top: 26px }
  .uri { background: #282724; padding: 2px 6px; border-radius: 6px }
  .status { font-size: 19px }
  .ok { color: #7be0a6 }
  .note { color: #92918e }
</style>
"""


def qr_svg(text):
    import qrcode
    import qrcode.image.svg

    img = qrcode.make(text, image_factory=qrcode.image.svg.SvgPathImage, box_size=12, border=2)
    return img.to_string(encoding="unicode")


def connect_page(url):
    return f"""<!doctype html><meta charset=utf-8><title>Connect tablet</title>
<style>
  body {{ background: #12110e; color: #ebeae7; font-family: system-ui; display: grid; place-items: center; height: 100vh; margin: 0 }}
  main {{ text-align: center }}
  .qr {{ background: #fff; padding: 16px; border-radius: 12px; display: inline-block }}
  code {{ font-size: 18px }}
</style>
<main>
  <div class=qr>{qr_svg(url)}</div>
  <p>Scan with the tablet's camera, or type:</p>
  <code>{url}</code>
</main>"""


def spotify_page(body):
    return (
        "<!doctype html><meta charset=utf-8><title>Spotify for the panel</title>"
        + STYLE
        + "<h2>Spotify on the tablet</h2>"
        + body
    )


def spotify_steps(connected, client_id, redirect_uri):
    if connected:
        status = """<p class=ok>Connected.</p>
<p><a href='/spotify/login'>Log in again</a> · <a href='/spotify?forget=1'>Disconnect</a></p>"""
    else:
        status = "<p>Not connected yet.</p>"
    return f"""{status}
<ol>
  <li>Open <a href='https://developer.spotify.com/dashboard' target=_blank>developer.spotify.com/dashboard</a>
    and log in with your Spotify (Premium) account.</li>
  <li><b>Create app</b>. Name: <code>Desk Panel</code>, description: anything.<br>
    Redirect URI: <code class=uri>{redirect_uri}</code> (click <b>Add</b>).<br>
    Tick <b>Web API</b>, accept the terms, <b>Save</b>.</li>
  <li>Open the app's <b>Settings</b>, copy the <b>Client ID</b> and paste it here:</li>
</ol>
<form action='/spotify'>
  <input name='client_id' value='{escape(client_id)}' placeholder='Client ID' size=40>
  <button>Connect Spotify</button>
</form>
<p class=note>No client secret is needed. The login is saved in config.json on this laptop only.</p>"""


# until Discord is connected, but not while the form is open: that would empty it
RELOAD = "<script>setInterval(() => document.querySelector('details').open || location.reload(), 3000)</script>"


def discord_page(status, note, client_id, has_keys, form_key):
    """status and note come from panel/discord.py."""
    note = escape(note)
    text = {
        "on": "Connected. You can close this tab.",
        "asking": "Look at the Discord window and press <b>Authorize</b>.",
        "login": "Not connected yet." + (f" Discord said: <b>{note}</b>" if note else ""),
        "off": f"Waiting for Discord: {note}." if note else "Waiting for Discord…",
        "setup": "Not set up yet.",
    }[status]
    key = f"<input type=hidden name=key value='{form_key}'>"
    steps = f"""<ol>
  <li>Open <a href='https://discord.com/developers/applications' target=_blank rel=noreferrer>discord.com/developers/applications</a>,
    press <b>New Application</b>, call it <code>Desk Panel</code> and create it. It is free, and only yours.</li>
  <li>On its <b>OAuth2</b> page, under <b>Redirects</b>, add <code class=uri>https://127.0.0.1</code> and <b>save</b>.</li>
  <li>On the same page copy the <b>Client ID</b>, press <b>Reset Secret</b>, copy the <b>Client Secret</b>,
    and paste both here:</li>
</ol>
<form class=keys method=post action=/discord autocomplete=off>{key}
  <input name=client_id placeholder='Client ID (only digits)' value='{escape(client_id)}'>
  <input name=client_secret type=password placeholder='Client Secret'>
  <button class=discord name=do value=save>Save and connect</button>
</form>
<p>Discord then opens a small window: press <b>Authorize</b>.</p>
<p class=note>If Discord refuses, open the application's <b>App Testers</b> page there, add your own account,
  accept the invitation, and press Connect here again.<br>
  Both keys stay in config.json on this PC. The secret is only ever sent to discord.com.</p>"""
    if has_keys:
        connect = "Connect again" if status == "on" else "Connect"
        steps = f"""<form method=post action=/discord>{key}
  <button class=discord name=do value=connect>{connect}</button>
  <button class=plain name=do value=forget>Disconnect and forget</button>
</form>
<details><summary>Set it up again</summary>{steps}</details>"""
    reload = RELOAD if has_keys and status != "on" else ""
    return (
        f"<!doctype html><meta charset=utf-8><title>Discord for the panel</title>{STYLE}"
        f"<h2>Discord on the panel</h2><p class=status>{text}</p>{steps}{reload}"
    )


def discord_bad_keys():
    return (
        f"<!doctype html><meta charset=utf-8><title>Discord for the panel</title>{STYLE}"
        "<p>That does not look right: the Client ID is only digits, the Client Secret is a long mix of letters "
        "and digits.</p><p><a href=/discord>Back</a></p>"
    )
