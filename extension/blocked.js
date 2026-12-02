// An ad redirect landed here (declarativeNetRequest rule). Go straight back.
(() => {
  try {
    const ref = document.referrer && new URL(document.referrer).hostname;
    if (ref) document.getElementById('where').textContent = 'an ad network (from ' + ref + ')';
  } catch (_) {}
  const home = () => { location.href = chrome.runtime.getURL('launcher.html'); };
  document.getElementById('home').addEventListener('click', home);
  document.getElementById('home').focus();
  if (history.length > 1) {
    setTimeout(() => history.back(), 700);
  } else {
    document.getElementById('status').textContent = 'There is no page to go back to.';
  }
  // A on the controller presses the focused button even without nav.js.
  let was = false;
  (function poll() {
    const gp = navigator.getGamepads && Array.from(navigator.getGamepads()).find(Boolean);
    const a = !!(gp && gp.buttons[0] && gp.buttons[0].pressed);
    if (a && !was) home();
    was = a;
    requestAnimationFrame(poll);
  })();
})();
