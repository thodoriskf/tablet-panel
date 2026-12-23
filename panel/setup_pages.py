"""The pages for the laptop itself: the tablet's QR code, and connecting Spotify."""

from html import escape

SPOTIFY_STYLE = """
<style>
  body { background: #0f1115; color: #e8eaf0; font: 16px/1.5 system-ui; max-width: 720px; margin: 40px auto; padding: 0 20px }
  a { color: #8fb0ff }
  form { display: flex; gap: 8px }
  input { flex: 1; padding: 10px; border-radius: 8px; border: 1px solid #333; background: #171a21; color: #fff; font: inherit }
  button { padding: 10px 18px; border-radius: 8px; border: 0; background: #1db954; color: #000; font-weight: 700 }
  .uri { background: #222733; padding: 2px 6px; border-radius: 6px }
  .ok { color: #7be0a6 }
  .note { color: #8b91a3 }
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
  body {{ background: #0f1115; color: #e8eaf0; font-family: system-ui; display: grid; place-items: center; height: 100vh; margin: 0 }}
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
        + SPOTIFY_STYLE
        + "<h2>Spotify on the tablet</h2>"
        + body
    )


def spotify_steps(connected, client_id, redirect_uri):
    if connected:
        status = """<p class=ok>✅ Connected.</p>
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
