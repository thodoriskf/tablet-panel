if ('serviceWorker' in navigator && location.port === '8080')
  navigator.serviceWorker.register('/sw.js').catch(() => {});
const $ = (id) => document.getElementById(id);
const $$ = (sel) => document.querySelectorAll(sel);
const each = (sel, fn) => $$(sel).forEach(fn);
const PHONE = document.documentElement.classList.contains('phone'); // set in <head>, see phone.js
// a progress bar's fill (.bar > i, .dk-bar i): moved with transform, so no page re-layout; unchanged values are skipped
const barTo = (el, pct) => {
  const t = `translateX(${(Math.max(0, Math.min(100, +pct || 0)) - 100).toFixed(1)}%)`;
  if (el.style.transform !== t) el.style.transform = t;
};
// a line icon from its paths
const SVG = (d) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
// writes that change nothing still cost the tablet a layout + repaint: skip them
const htmlLast = new WeakMap();
const html = (el, s) => {
  if (htmlLast.get(el) !== s) {
    htmlLast.set(el, s);
    el.innerHTML = s;
  }
};

const qs = new URLSearchParams(location.search);

// Formatting
const gb = (b) => (b / 2 ** 30).toFixed(1);
const rate = (b) =>
  b >= 2 ** 20
    ? (b / 2 ** 20).toFixed(1) + ' MB/s'
    : b >= 2 ** 10
      ? (b / 2 ** 10).toFixed(0) + ' KB/s'
      : Math.round(b) + ' B/s';
const dur = (s) => {
  const d = Math.floor(s / 86400),
    h = Math.floor((s % 86400) / 3600),
    m = Math.floor((s % 3600) / 60);
  return (d ? d + 'd ' : '') + h + 'h ' + m + 'm';
};
const mmss = (s) => {
  s = Math.max(0, Math.floor(s || 0));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
};
const esc = (t) =>
  String(t ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const toast = (msg, ok) => {
  const t = $('toast');
  t.textContent = msg;
  t.classList.toggle('ok', !!ok);
  t.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('show'), 2600);
};
