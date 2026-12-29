"""Make phone-link.html: a QR code that opens the panel on a phone through the tablet, also while the PC is off.

    python phone_link.py 192.168.1.20      (the tablet's address on the home network)
"""

import json
import sys
from pathlib import Path

from panel.setup_pages import qr_svg

BASE = Path(__file__).resolve().parent
TABLET_PORT = 8080

PAGE = """<!doctype html>
<meta charset=utf-8>
<title>Panel on your phone</title>
<style>
  body {{ background: #0f1115; color: #e8eaf0; font: 18px system-ui; display: grid; place-items: center; height: 100vh; margin: 0 }}
  main {{ text-align: center }}
  .qr {{ background: #fff; padding: 16px; border-radius: 12px; display: inline-block }}
  .note {{ color: #8e95a8; font-size: 16px }}
</style>
<main>
  <div class=qr>{qr}</div>
  <p>Scan with the iPhone's camera, on your home Wi-Fi</p>
  <p class=note>Opens the panel through the tablet, also with the PC off.<br>
    The code contains the panel's key: don't share it.</p>
</main>
"""


def main():
    if len(sys.argv) != 2:
        sys.exit("usage: python phone_link.py <the tablet's address>")
    config = BASE / "config.json"
    if not config.exists():
        sys.exit("start server.py once first: it creates config.json with the key")
    key = json.loads(config.read_text(encoding="utf-8"))["token"]
    out = BASE / "phone-link.html"
    out.write_text(PAGE.format(qr=qr_svg(f"http://{sys.argv[1]}:{TABLET_PORT}/?t={key}")), encoding="utf-8")
    print(f"wrote {out}")


if __name__ == "__main__":
    main()
