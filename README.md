# Decky TV Hub

![Decky TV Hub](art/steam/wide.png)

A free, controller-first TV and video launcher for **Steam Deck Gaming Mode**. Live TV from your country and 250 others, iPlayer, YouTube, free films, Multiview and cloud gaming, all driven with the D-pad, with pop-up and ad blocking built in.

> Not affiliated with Valve, Decky Loader or any of the services it links to.

![Home](docs/tab-home.png)

## What it does

- **Everything on the controller.** A highlight jumps between links and buttons on *any* website, with haptic ticks as it moves. **A** opens, **B** goes back, **X** adds to Multiview, **Y** gives options, and **Menu** opens a quick menu while you watch.
- **Follows where you are.** By default the **Local TV** tab, World TV favourites, Home headlines and the weather follow the country and city the Deck is in (from its internet connection, checked every 3 hours, so it follows you when you travel). Prefer fixed ones? Pick up to 5 countries in **Settings ▸ Your countries** and a weather city in **Settings ▸ Weather**.
- **Local TV:** official channels for your country where available (UK: BBC, ITV, Channel 4…; France: france.tv, TF1+, M6+, Arte…), plus your country's free live channels.
- **TV tab, like a real TV:** your countries' channels play straight in the player, numbered like a TV (France: 1 TF1, 2 France 2…; UK: 1 BBC One, 2 BBC Two…), in category rows with filters. In the player, **X** opens a channel guide, **D-pad ◀** jumps back to the last channel, and surfing with LB/RB skips offline channels. **★ Favourites** get their own row, **✓ Check channels** tests the whole lineup in seconds, and you can make the app switch on straight to your last channel.
- **World TV:** free live channels from 250 countries in a built-in full-screen player. **LB/RB** changes channel like a TV, and dead channels are detected and moved aside.
- **Your own playlists:** add the IPTV subscription you already have, as an **Xtream Codes login** (server, username, password) or an **M3U link**, in the **📺 Playlists** tab. Live TV, movies and **series** (seasons and episodes) are grouped by category and play in the same controller player. Movies and episodes **resume** where you stopped, live channels show **Now / Next** when the provider has a guide, and each playlist also appears in the TV tab with your provider's channel numbers. Logins stay on the Deck.
- **Multiview:** watch up to 4 things at once from any tab (live channels, iPlayer, YouTube, news sites). Sound follows the box you highlight. Websites show "video only", with menus and ads hidden.
- **Always-on blocking:** pop-ups, redirects, "allow notifications" prompts and ad networks (EasyList). If a site misbehaves, click **R3** to switch the shield off for that site only.
- **Record:** hold **View** to save what's playing to Downloads (not DRM-protected streams).
- **Send to Deck:** scan a QR code once, then share any link from your phone and it opens on the Deck. Off by default; uses the ntfy.sh relay.
- **Cloud gaming:** Xbox Cloud Gaming, GeForce NOW, Luna and Boosteroid open in game mode, with the controller going straight to the game. **Hold Menu for 2 s** to come back.
- **Films:** a Directories row (the FMHY video directory and JustWatch), then free legal services: free films with ads, channel apps, video platforms, classics and film archives.
- **Also:** Home dashboard (weather for wherever the Deck is, headlines, Continue watching), search across everything, sleep timer, parental PIN locks, page zoom and subtitle size, backup and restore, Neon or Clean look, Steam library artwork.

![Multiview](docs/multiview.png)

| | |
|---|---|
| ![Local TV](docs/tab-local.png) | ![Rows](docs/tab-iplayer.png) |
| ![Options](docs/options.png) | ![Quick menu](docs/quick-menu.png) |
| ![World TV](docs/tab-worldtv.png) | ![Settings](docs/tab-settings.png) |

## Install (about 5 minutes, Desktop Mode)

1. On the Deck, switch to **Desktop Mode** (Steam button ▸ Power ▸ Switch to Desktop).
2. Download this repo: **Code ▸ Download ZIP**. In Dolphin, right-click the zip in Downloads ▸ **Extract ▸ Extract archive here**.
3. Open **Konsole** and run:
   ```bash
   bash ~/Downloads/Decky-TV-Hub-main/install.sh
   ```
   (or `git clone` the repo and run `bash install.sh` inside it).
4. Back in **Gaming Mode**: **Library ▸ Non-Steam ▸ Decky TV Hub**. Press the controller icon and pick **Gamepad with Mouse Trackpad**.

The installer installs Chromium and its video codecs from Flathub (for your user), gives Chromium access to the controller, writes a kiosk launcher and adds the app to Steam with its own artwork. To update, download the new version and run `install.sh` again: your sites and settings are kept. To remove it, run `bash uninstall.sh`.

**If it opens on an error page:** some Chromium versions ignore extensions loaded from the command line. In Desktop Mode, open Chromium ▸ `chrome://extensions` ▸ turn on **Developer mode** ▸ **Load unpacked** ▸ pick `~/Applications/decky-tv-hub/extension`. You only need to do this once.

**No sound?** PipeWire remembers each app's volume, so if Chromium was ever muted (in the Desktop Mode mixer, for example) every video plays silently. The launcher now unmutes the app's own sound when it starts, so first run `install.sh` again. Still silent? Use **Settings ▸ Sound test**, and in Desktop Mode play something in the app, then run `python3 ~/Applications/decky-tv-hub/sound.py check` in Konsole and include its output in your bug report.

## Controls

| Input | Launcher | On a website |
|---|---|---|
| Stick / D-pad | Move | Move the highlight |
| A | Open | Select |
| B | Back / close | Back |
| X | Add to / remove from Multiview | Play / pause |
| Y | Options (edit, move, shield, lock, add to My sites…) | Fullscreen video |
| LB / RB | Tabs | Seek −10 s / +10 s |
| LT / RT | Move tile (My sites) / jump a page | Volume |
| View | Search (hold: record) | Search box (hold: record) |
| Menu | – | Quick menu |
| R3 | – | Shield off/on for this site |
| Steam + X | On-screen keyboard | On-screen keyboard |

In the **TV player**: LB/RB or D-pad up/down change channel, X opens the guide, D-pad ◀ goes back to the last channel, Y shows the channel info. In movies, D-pad left/right skips back 10 s / forward 30 s. In **Multiview**: D-pad moves the sound, A fills the screen, X removes, Y gives options.

## Honest limits

- **Netflix, Disney+, ITVX, Channel 4** and other services that need Widevine DRM don't play: the open-source Chromium build doesn't include it.
- **World TV** uses the public [iptv-org](https://github.com/iptv-org/iptv) directory. Streams come and go, and not every listing is official. The app leaves out adult channels, streams on bare IP addresses and streams that only play with faked headers.
- **Region locks** apply: iPlayer, ITVX and Channel 4 are UK only; TF1+, M6+ and france.tv are France only.
- **Multiview** with websites is heavy: 2 sites plus 2 streams is comfortable, 4 sites can be slow.
- **Recording** can't capture DRM-protected streams. Keep recordings for your own viewing.
- **Cloud gaming** sites are shown a Microsoft Edge on Windows identity (as most Steam Deck guides do); each service needs its own account.

## Privacy

No accounts, no analytics, nothing leaves the Deck except requests to the sites you open, plus:
- Open-Meteo for the weather (wttr.in if it doesn't answer), and ipwho.is (geojs.io as a fallback) to find your approximate city and country from your internet connection, for the weather and Local TV; choose fixed countries and a fixed city in Settings to stop it
- the news feeds for your countries
- iptv-org's channel lists
- ntfy.sh, only if you switch on Send to Deck
- your IPTV provider, only for playlists you add. Your logins are stored on the Deck only: they're never in backups or Continue watching, and they're only sent to that provider

## For developers

- `extension/` is a Chromium (Manifest V3) extension. `launcher.html` is the start page, and `nav.js` adds controller navigation everywhere.
- Blocking lives in `popup-guard.js`, `shield.js`, `cleaner.js` and `rules/` (built by `tools/build_rules.py` from EasyList).
- `tools/check_links.py` checks every built-in link.
- Tests: `node tests/smoke.js`, `node tests/features.js`, `node tests/playlists.js` and `node tests/tv.js` (Playwright and ffmpeg) drive the real extension with a simulated controller.

Contributions and bug reports are welcome, especially "this site doesn't play nicely with the controller".

## Licence

MIT, see [LICENSE](LICENSE). Bundled third-party parts keep their own licences; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
