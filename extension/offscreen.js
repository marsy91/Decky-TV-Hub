// Send to Deck: listens on your private ntfy.sh topic and passes each message to
// background.js, which opens the link. Runs as a hidden (offscreen) page because
// the background worker can't hold a connection open.
(() => {
  const topic = new URLSearchParams(location.search).get('t');
  if (!topic) return;
  let es = null;
  const connect = () => {
    es = new EventSource(`https://ntfy.sh/${encodeURIComponent(topic)}/sse`);
    es.onmessage = (e) => {
      let m;
      try { m = JSON.parse(e.data); } catch (_) { return; }
      if (!m || m.event !== 'message') return;
      const text = [m.click, m.message, m.title].filter(Boolean).join(' ');
      chrome.runtime.sendMessage({ type: 'deck-phone', id: m.id, text }).catch(() => {});
    };
    es.onerror = () => { /* EventSource reconnects by itself */ };
  };
  connect();
})();
