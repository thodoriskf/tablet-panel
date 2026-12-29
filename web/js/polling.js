// Polling loop
const poll = async () => {
  clearTimeout(poll.t);
  // safety net: the loop restarts even if this round throws or hangs
  poll.t = setTimeout(poll, 12000);
  if (poll.busy && Date.now() - poll.busy < 11000) {
    poll.again = true;
    return;
  } // one round at a time
  poll.busy = Date.now();
  // on the Lights page keep the bulbs' fast connection open, so the very first touch of a slider is instant
  // (never during screen/music sync: the PC holds the bulbs' fast connection then)
  if (
    PAGES[page] === 'lights' &&
    !document.hidden &&
    !desk.classList.contains('show') &&
    !autoSt.screen_sync &&
    !autoSt.music_sync &&
    Date.now() - (poll.warm || 0) > 15000
  ) {
    poll.warm = Date.now();
    quiet('light.live', {});
  }
  try {
    const sl = dragRep ? '&sl=' + encodeURIComponent(dragRep) : '';
    dragRep = '';
    const j = await api('/api/stats?page=' + PAGES[page] + layoutReport() + sl);
    if (moving || drag.on || GROW.on) pendingJ = j;
    else render(j); // nothing re-renders under a moving finger
    poll.ok = Date.now();
    const off = document.body.classList.contains('pcoff');
    $('dot').className = off ? 'dot off' : 'dot on';
    $('conn').textContent = off ? 'PC offline' : 'connected';
  } catch (e) {
    $('dot').className = 'dot off';
    $('conn').textContent = 'offline';
    moveLost();
  }
  poll.busy = 0;
  clearTimeout(poll.t);
  if (poll.again) {
    poll.again = false;
    poll.t = setTimeout(poll, 60);
    return;
  }
  // with the push stream open, changes arrive at once: the standby can poll less often
  poll.t = setTimeout(
    poll,
    document.hidden
      ? 5000
      : desk.classList.contains('show')
        ? FC.cur === 'game'
          ? 2000
          : ev.ok
            ? 10000
            : 4000
        : 1000,
  );
};

// Push: the PC says "something changed" (song, play/pause, notification, alert, mute, on-air…) over
// server-sent events, and the page polls right away. Polling stays the data path and the fallback.
const ev = { es: null, ok: false, t: 0 };
function evOpen() {
  if (ev.es || document.hidden) return;
  const es = (ev.es = new EventSource('/api/events?t=' + encodeURIComponent(token)));
  es.onopen = () => {
    ev.ok = true;
  };
  es.onmessage = () => {
    ev.ok = true;
    poll();
  };
  es.onerror = () => {
    ev.ok = false;
    if (es.readyState === 2) {
      es.close();
      if (ev.es === es) ev.es = null;
      clearTimeout(ev.t);
      ev.t = setTimeout(evOpen, 15000);
    } // PC off: try again later
  };
}
function evClose() {
  if (ev.es) {
    ev.es.close();
    ev.es = null;
    ev.ok = false;
  }
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) evClose();
  else evOpen();
});
evOpen();
poll.ok = Date.now();
setInterval(() => {
  // watchdog: 45 s with no good update while visible -> reload the page
  if (
    document.hidden ||
    Date.now() - poll.ok < 45000 ||
    document.querySelector('.modal.show') ||
    poll.checking
  )
    return;
  poll.checking = true; // only reload if the page can load again (else Chrome shows an error page)
  fetch('/', { cache: 'no-store', signal: AbortSignal.timeout(5000) })
    .then((r) => {
      if (r.ok) location.reload();
    })
    .catch(() => {})
    .finally(() => {
      poll.checking = false;
    });
}, 5000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) poll();
});
poll();
window.__panelUp = true; // the boot guard in <head> can stand down
