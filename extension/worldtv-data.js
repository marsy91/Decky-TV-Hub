// World TV data: country playlists from the iptv-org directory (github.com/iptv-org/iptv),
// a public list of free live channels. Shared by the launcher tab and the player.
(() => {
  const playlistUrl = (code) =>
    `https://iptv-org.github.io/iptv/countries/${code === 'GB' ? 'uk' : code.toLowerCase()}.m3u`;

  const attr = (line, name) => {
    const m = line.match(new RegExp(`${name}="([^"]*)"`));
    return m ? m[1] : '';
  };

  // M3U -> [{ name, url, logo, group, tags, quality }]
  // Left out on purpose:
  //  * adult channels
  //  * streams on bare IP addresses, and streams that only play with a faked
  //    referrer or browser identity - the usual signs of an unofficial re-stream.
  // { keepAll: true } keeps everything (your own playlists: your provider, your choice).
  function parseM3U(text, opts = {}) {
    const out = [];
    let cur = null;
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (line.startsWith('#EXTINF')) {
        const title = line.slice(line.lastIndexOf(',') + 1).trim();
        const tags = (title.match(/\[([^\]]+)\]/g) || []).map((t) => t.slice(1, -1));
        const quality = (title.match(/\((\d{3,4}p)\)/) || [])[1] || '';
        cur = {
          name: title.replace(/\s*\[[^\]]+\]/g, '').replace(/\s*\(\d{3,4}p\)/, '').trim() || 'Channel',
          logo: attr(line, 'tvg-logo'),
          group: (attr(line, 'group-title') || 'General').split(';')[0] || 'General',
          tags, quality,
          needsHeaders: /http-(referrer|user-agent)=/.test(line),
        };
      } else if (line.startsWith('#EXTVLCOPT')) {
        if (cur && /http-(referrer|user-agent)/.test(line)) cur.needsHeaders = true;
      } else if (line && !line.startsWith('#') && cur) {
        cur.url = line;
        let host = '';
        try { host = new URL(line).hostname; } catch (_) {}
        const ipHost = /^[\d.]+$/.test(host) || host.includes(':');
        const adult = /xxx|adult/i.test(cur.group);
        if (host && (opts.keepAll || (!ipHost && !cur.needsHeaders && !adult))) {
          delete cur.needsHeaders;
          if (cur.group === 'Undefined') cur.group = 'Other';
          out.push(cur);
        }
        cur = null;
      }
    }
    return out;
  }

  async function loadCountry(code) {
    const key = 'worldtv:pl:' + code;
    const store = chrome.storage && chrome.storage.session;
    if (store) {
      const hit = (await store.get(key))[key];
      if (hit && Date.now() - hit.t < 6 * 3600e3) return hit.channels; // 6-hour cache
    }
    const res = await fetch(playlistUrl(code), { cache: 'no-cache' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const channels = parseM3U(await res.text());
    if (store) await store.set({ [key]: { t: Date.now(), channels } }).catch(() => {});
    return channels;
  }

  // Link that opens one channel in the player (also used for My sites / history).
  // Channels from your own playlists keep a reference (pl + key), not the stream
  // address, because that address contains your login.
  function channelLink(ch, country) {
    const p = ch.pl && ch.key ? new URLSearchParams({ pl: ch.pl, k: ch.key, n: ch.name }) : new URLSearchParams({ u: ch.url, n: ch.name });
    if (ch.logo) p.set('l', ch.logo);
    if (country) p.set('c', country);
    return chrome.runtime.getURL('player.html') + '?' + p.toString();
  }

  // Is this stream answering? A quick look at its address (not playing it):
  // an HLS playlist must come back as one; anything else just has to answer.
  async function probe(url, ms = 6000) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), ms);
    try {
      const res = await fetch(url, { signal: ctl.signal, cache: 'no-store', credentials: 'omit' });
      if (!res.ok) return false;
      if (/\.m3u8?(\?|$)/i.test(url) || /mpegurl/i.test(res.headers.get('content-type') || '')) {
        return /#EXTM3U/i.test((await res.text()).slice(0, 4096));
      }
      return true;
    } catch (_) {
      return false;
    } finally {
      clearTimeout(timer);
      ctl.abort();
    }
  }

  // Check many channels, 8 at a time; marks offline ones for a day (World TV's
  // "Recently offline", the TV tab's OFFLINE badge, and the player skips them).
  async function checkAll(channels, onProgress) {
    const urls = [...new Set(channels.map((c) => c.url))];
    const result = {};
    let done = 0;
    const queue = urls.slice();
    const worker = async () => {
      while (queue.length) {
        const u = queue.shift();
        result[u] = await probe(u);
        done++;
        if (onProgress) onProgress(done, urls.length);
      }
    };
    await Promise.all(Array.from({ length: Math.min(8, urls.length) }, worker));
    const { worldtvDead } = await chrome.storage.local.get({ worldtvDead: {} });
    for (const [u, ok] of Object.entries(result)) { if (ok) delete worldtvDead[u]; else worldtvDead[u] = Date.now(); }
    await chrome.storage.local.set({ worldtvDead });
    const bad = Object.values(result).filter((ok) => !ok).length;
    return { ok: urls.length - bad, bad, dead: worldtvDead };
  }

  window.WorldTV = { playlistUrl, parseM3U, loadCountry, channelLink, probe, checkAll };
})();
