// Recorder: records the playing video in this frame to a .webm file in Downloads.
// Runs in every frame of every site (content script) and in the World TV player.
// Started/stopped by holding View (nav.js -> background.js picks the frame with
// the biggest playing video). Protected (DRM) video can't be captured.
(() => {
  if (window.deckRecorder) return;
  let rec = null;
  let chunks = [];
  let started = 0;
  let ticker = 0;
  let source = null;

  const tell = (state) => { try { window.top.postMessage({ deckVideo: 'rec', ...state }, '*'); } catch (_) {} };

  function biggestVideo() {
    let best = null;
    let bestArea = 0;
    for (const v of document.querySelectorAll('video')) {
      const r = v.getBoundingClientRect();
      const area = r.width * r.height;
      if (area > bestArea && v.readyState >= 2) { bestArea = area; best = v; }
    }
    return { video: best, area: bestArea, playing: !!best && !best.paused };
  }

  function title() {
    const t = (document.title || location.hostname || 'video').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
    return t.slice(0, 60) || 'video';
  }

  function start() {
    const { video } = biggestVideo();
    if (!video) return { ok: false, reason: 'none' };
    if (video.mediaKeys) return { ok: false, reason: 'protected' };
    let stream;
    try { stream = (video.captureStream || video.mozCaptureStream).call(video); }
    catch (e) { return { ok: false, reason: e && e.name === 'SecurityError' ? 'blocked' : 'protected' }; }
    if (!stream || !stream.getTracks().length) return { ok: false, reason: 'protected' };
    const mime = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m));
    try { rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6e6 }); }
    catch (_) { return { ok: false, reason: 'protected' }; }
    chunks = [];
    source = video;
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    rec.onstop = save;
    rec.start(1000);
    started = Date.now();
    tell({ on: true, secs: 0 });
    ticker = setInterval(() => tell({ on: true, secs: Math.round((Date.now() - started) / 1000) }), 1000);
    video.addEventListener('emptied', stop, { once: true });
    return { ok: true, started: true };
  }

  function stop() {
    if (!rec) return { ok: false };
    clearInterval(ticker);
    if (rec.state !== 'inactive') rec.stop();
    return { ok: true, stopped: true };
  }

  function save() {
    const secs = Math.round((Date.now() - started) / 1000);
    const blob = new Blob(chunks, { type: 'video/webm' });
    rec = null;
    chunks = [];
    source = null;
    if (!blob.size) { tell({ on: false, saved: false }); return; }
    const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ').replace(':', '-');
    const filename = `Decky TV Hub/${title()} ${stamp}.webm`;
    const url = URL.createObjectURL(blob);
    const done = (ok) => { tell({ on: false, saved: ok, secs, name: filename.split('/').pop() }); setTimeout(() => URL.revokeObjectURL(url), 60000); };
    // The extension saves it (downloads from inside player frames are otherwise blocked).
    try {
      chrome.runtime.sendMessage({ type: 'deck-save-recording', url, filename }, (r) => {
        if (r && r.ok) return done(true);
        const a = Object.assign(document.createElement('a'), { href: url, download: filename.split('/').pop() });
        document.documentElement.appendChild(a); a.click(); a.remove();
        done(true);
      });
    } catch (_) { done(false); }
  }

  function toggle() { return rec ? stop() : start(); }

  window.deckRecorder = { toggle, start, stop, active: () => !!rec, status: () => ({ ...biggestVideo(), video: undefined, recording: !!rec }) };

  try {
    chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
      if (!msg || msg.type !== 'deck-record') return;
      if (msg.action === 'status') reply(window.deckRecorder.status());
      else if (msg.action === 'start') reply(start());
      else if (msg.action === 'stop') reply(stop());
    });
  } catch (_) { /* extension page: player.js calls window.deckRecorder directly */ }
})();
