#!/usr/bin/env bash
# Decky TV Hub Launcher installer. Run once in Steam Deck Desktop Mode:
#   bash install.sh
# Running it again updates the app and keeps your saved sites.
set -euo pipefail

APP_NAME="Decky TV Hub"
APP_DIR="$HOME/Applications/decky-tv-hub"
BROWSER="org.chromium.Chromium"
EXT_ID="bebnphncempccapnoijcjgbgmepockdd"   # fixed by the "key" in extension/manifest.json
START_URL="chrome-extension://$EXT_ID/launcher.html"
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# 1. Browser (Chromium from Flathub). SteamOS sets Flathub up system-wide,
#    so try that first and fall back to a per-user install.
if ! flatpak info "$BROWSER" >/dev/null 2>&1; then
  echo "==> Installing Chromium from Flathub (this can take a few minutes)..."
  if ! flatpak install -y --noninteractive flathub "$BROWSER"; then
    flatpak remote-add --user --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo
    flatpak install -y --noninteractive --user flathub "$BROWSER"
  fi
fi

# 1b. Video codecs: most live channels use H.264/AAC, which Flathub's Chromium gets
#     from the ffmpeg-full add-on matching its runtime version.
RUNTIME=$(flatpak info --show-runtime "$BROWSER" 2>/dev/null || true)   # e.g. org.freedesktop.Platform/x86_64/24.08
BRANCH=${RUNTIME##*/}
if [ -n "$BRANCH" ] && ! flatpak info "org.freedesktop.Platform.ffmpeg-full//$BRANCH" >/dev/null 2>&1; then
  echo "==> Adding video codecs (ffmpeg-full $BRANCH)..."
  flatpak install -y --noninteractive flathub "org.freedesktop.Platform.ffmpeg-full//$BRANCH" \
    || flatpak install -y --noninteractive --user flathub "org.freedesktop.Platform.ffmpeg-full//$BRANCH" \
    || echo "  (Couldn't add ffmpeg-full; some World TV channels may not play.)"
fi

# 2. Copy the launcher extension
mkdir -p "$APP_DIR"
rm -rf "$APP_DIR/extension"
cp -r "$SRC/extension" "$APP_DIR/extension"

cp "$SRC/tools/sound.py" "$APP_DIR/sound.py"
chmod +x "$APP_DIR/sound.py"

# 3. Let the browser see the controller, read the extension folder and play sound
#    (sound access is Chromium's default; this restores it if it was ever removed).
flatpak override --user --filesystem=/run/udev:ro --filesystem="$APP_DIR":ro --socket=pulseaudio "$BROWSER"

# 4. Launcher script (opens the launcher page full screen). sound.py unmutes
#    Chromium's sound if PipeWire remembers it as muted (see tools/sound.py).
cat > "$APP_DIR/launch.sh" <<EOF
#!/usr/bin/env bash
python3 "$APP_DIR/sound.py" watch \$\$ >/dev/null 2>&1 &
exec flatpak run $BROWSER \\
  --kiosk --start-fullscreen --no-first-run --noerrdialogs \\
  --force-device-scale-factor=1.25 \\
  --autoplay-policy=no-user-gesture-required --deny-permission-prompts \\
  --disable-features=DisableLoadExtensionCommandLineSwitch \\
  --load-extension="$APP_DIR/extension" \\
  "$START_URL"
EOF
chmod +x "$APP_DIR/launch.sh"

# 5. App icon + menu entry
ICON="$APP_DIR/icon.png"
cp "$SRC/extension/icons/icon-256.png" "$ICON"
for size in 32 48 128 256 512; do
  mkdir -p "$HOME/.local/share/icons/hicolor/${size}x${size}/apps"
  cp "$SRC/extension/icons/icon-$size.png" "$HOME/.local/share/icons/hicolor/${size}x${size}/apps/decky-tv-hub.png"
done
DESKTOP_FILE="$HOME/.local/share/applications/decky-tv-hub.desktop"
mkdir -p "$(dirname "$DESKTOP_FILE")"
cat > "$DESKTOP_FILE" <<EOF
[Desktop Entry]
Type=Application
Name=$APP_NAME
Comment=Your video sites, controlled with the joystick
Exec=$APP_DIR/launch.sh
Icon=$ICON
Terminal=false
Categories=AudioVideo;Video;
EOF
chmod +x "$DESKTOP_FILE"

# 6. Add to Steam once (shows up in Gaming Mode under Library > Non-Steam).
#    Older installers added a new shortcut every run; this one checks first.
EXISTING=$(python3 "$SRC/tools/steam_art.py" count 2>/dev/null || echo 0)
ADDED=0
if [ "$EXISTING" = "0" ] && command -v steamos-add-to-steam >/dev/null 2>&1; then
  steamos-add-to-steam "$DESKTOP_FILE" && ADDED=1 || ADDED=0
  # Steam saves the new shortcut a moment later.
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    [ "$(python3 "$SRC/tools/steam_art.py" count 2>/dev/null || echo 0)" != "0" ] && break
    sleep 1
  done
fi

# 7. Steam library artwork (cover, banner, background, logo)
python3 "$SRC/tools/steam_art.py" art || echo "  (Couldn't add Steam artwork; the app still works.)"

echo
echo "Done."
if [ "$EXISTING" != "0" ]; then
  echo "  '$APP_NAME' was already in Steam, so it was updated in place."
elif [ "$ADDED" = 1 ]; then
  echo "  '$APP_NAME' was added to Steam. Switch to Gaming Mode and look in Library > Non-Steam."
else
  echo "  Open Steam here in Desktop Mode > Games > Add a Non-Steam Game to My Library,"
  echo "  tick '$APP_NAME' and click Add Selected Programs, then run this installer again for the artwork."
fi
echo "  New artwork shows after Steam restarts (switching to Gaming Mode does that)."
echo "  In Gaming Mode, set its controller layout to 'Gamepad with Mouse Trackpad'."
echo "  No sound? Play something in the app, then run: python3 $APP_DIR/sound.py check"
echo "  If the app opens on an error page, see 'If the app opens on an error page' in README.md."
