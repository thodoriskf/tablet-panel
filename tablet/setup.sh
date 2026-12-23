#!/data/data/com.termux/files/usr/bin/bash
# One-time Termux setup for the tablet panel.
# 1. On the PC: python webpage.py tablet/index.html
# 2. Copy tablet_config.example.json to tablet_config.json and fill it in
# 3. Copy this folder and yeelight.py to Download/tabletpanel on the tablet
# 4. In Termux: bash /sdcard/Download/tabletpanel/setup.sh
set -e
SRC=/sdcard/Download/tabletpanel
DST=$HOME/panel

echo "== packages (takes a few minutes)"
yes | pkg update -y -o Dpkg::Options::=--force-confnew
pkg install -y -o Dpkg::Options::=--force-confnew python python-cryptography termux-api

echo "== files"
mkdir -p "$DST"
cp "$SRC"/tablet_server.py "$SRC"/yeelight.py "$SRC"/index.html "$SRC"/icon-*.png "$DST"/
[ -f "$DST/tablet_config.json" ] || cp "$SRC/tablet_config.json" "$DST/"

echo "== start at boot (Termux:Boot)"
mkdir -p "$HOME/.termux/boot"
cat > "$HOME/.termux/boot/panel.sh" <<'EOF'
#!/data/data/com.termux/files/usr/bin/sh
termux-wake-lock
cd "$HOME/panel"
# keep it running: restart if it ever exits
while true; do python tablet_server.py >> panel.out 2>&1; sleep 3; done
EOF
chmod +x "$HOME/.termux/boot/panel.sh"

echo "== update helper"
cat > "$PREFIX/bin/panel-update" <<'EOF'
#!/data/data/com.termux/files/usr/bin/sh
cp /sdcard/Download/tabletpanel/tablet_server.py /sdcard/Download/tabletpanel/yeelight.py "$HOME/panel/"
pkill -f tablet_server.py   # the boot loop restarts it with the new code
echo updated
EOF
chmod +x "$PREFIX/bin/panel-update"

echo "== starting now"
pkill -f "boot/panel.sh" 2>/dev/null || true
pkill -f tablet_server.py 2>/dev/null || true
nohup "$HOME/.termux/boot/panel.sh" > /dev/null 2>&1 &
sleep 3
if curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:8080/ | grep -q 200; then
  echo "PANEL OK"
else
  echo "PANEL NOT RESPONDING - see ~/panel/panel.out"
fi
