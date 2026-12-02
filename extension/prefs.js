// Display preferences from Settings: bigger subtitles on every site.
// (Page zoom is applied by background.js.) Runs in every frame at document_start.
(() => {
  const SCALE = { normal: 1, large: 1.5, xl: 2 };
  chrome.storage.local.get({ prefs: {} }).then(({ prefs }) => {
    const s = SCALE[prefs && prefs.subs] || 1;
    if (s === 1) return;
    const style = document.createElement('style');
    style.dataset.deckvideo = 'prefs';
    // Native captions (<track>), plus the caption boxes of common web players.
    style.textContent = `
      video::cue { font-size: ${Math.round(s * 100)}% !important; }
      .ytp-caption-window-container, .jw-captions, .vjs-text-track-display, .plyr__captions,
      .shaka-text-container, .bmpui-ui-subtitle-overlay, .bitmovinplayer-ui-subtitle-overlay,
      .atvwebplayersdk-captions-overlay, [class*="captions-text"], [class*="subtitle-container"] {
        zoom: ${s} !important;
      }`;
    (document.head || document.documentElement).appendChild(style);
  }).catch(() => {});
})();
