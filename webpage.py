"""Puts the panel page together.

The page is written as separate files in web/, but the tablet keeps a copy for when the PC is off,
so it is always sent as one file, with the styles, fonts and scripts inside.

    python webpage.py tablet/index.html      write that one file (needed once, to set up the tablet)
"""

import base64
import re
import sys
from pathlib import Path

WEB = Path(__file__).resolve().parent / "web"
STYLES = re.compile(r'(?:[ \t]*<link rel="stylesheet" href="css/.+\n)+')
SCRIPTS = re.compile(r'(?:[ \t]*<script src="js/.+\n)+')

FONTS = re.compile(r"url\('\.\./(fonts/[\w-]+\.woff2)'\)")


def _join(tags):
    """The contents of the files named in a block of <link> or <script> tags, in the same order."""
    names = re.findall(r'(?:href|src)="([^"]+)"', tags)
    return "\n".join((WEB / name).read_text(encoding="utf-8") for name in names)


def _font(m):
    data = base64.b64encode((WEB / m[1]).read_bytes()).decode()
    return f"url(data:font/woff2;base64,{data})"


def build():
    html = (WEB / "index.html").read_text(encoding="utf-8")
    html = STYLES.sub(lambda m: f"<style>\n{FONTS.sub(_font, _join(m[0]))}</style>\n", html)
    # one function around all scripts: they share their variables, and nothing leaks out of it
    return SCRIPTS.sub(lambda m: f"<script>\n(() => {{\n{_join(m[0])}}})();\n</script>\n", html)


def version():
    """Goes up when any file of the page changes; an open page reloads itself when it does."""
    return int(max(f.stat().st_mtime for f in WEB.rglob("*") if f.is_file()))


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    Path(sys.argv[1]).write_text(build(), encoding="utf-8", newline="\n")
