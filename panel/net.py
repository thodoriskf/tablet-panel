"""Small network helpers."""

import socket
import urllib.request

import psutil

from panel.config import CFG


def fetch(url, timeout=10):
    req = urllib.request.Request(url, headers={"User-Agent": "desk-panel/1.0"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def lan_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("192.168.255.255", 1))  # no packet is sent; just picks the LAN interface
        return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()


def panel_url():
    return f"http://{lan_ip()}:{CFG['port']}/?t={CFG['token']}"


def pc_mac():
    """MAC of the LAN adapter: the tablet keeps it to wake this PC (Wake-on-LAN) while it sleeps."""
    ip = lan_ip()
    for name, addrs in psutil.net_if_addrs().items():
        if any(a.family == socket.AF_INET and a.address == ip for a in addrs):
            for a in addrs:
                if a.family == psutil.AF_LINK and a.address:
                    return a.address.replace("-", ":").lower()
    return ""
