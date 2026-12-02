#!/usr/bin/env bash
# Removes Decky TV Hub. Chromium itself and your saved sites stay unless you remove them too.
set -euo pipefail
rm -rf "$HOME/Applications/decky-tv-hub"
rm -f "$HOME/.local/share/applications/decky-tv-hub.desktop"
echo "Removed. Also delete the 'Decky TV Hub' shortcut in Steam (right-click > Manage > Remove non-Steam game)."
echo "To remove Chromium too: flatpak uninstall --user org.chromium.Chromium"
