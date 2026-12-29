// Smart stack: the bottom dashboard card takes turns showing a few things (every 10 s). Swipe it up/down or
// tap the title to flip by hand (then it holds for 30 s). A new alert turns it to "Heads-up" by itself.
const STK_NAMES = {
  apps: 'Top apps by memory',
  hours: 'Next hours',
  notes: 'Latest notifications',
  alerts: 'Heads-up',
};
let STK_ON = (() => {
  try {
    return JSON.parse(localStorage.getItem('stackSlides')) || [];
  } catch (e) {
    return [];
  }
})().filter((k) => k in STK_NAMES);
if (!STK_ON.length) STK_ON = Object.keys(STK_NAMES);
const stk = { cur: 'apps', at: Date.now(), hold: 0, s: null };
function stkHave(k) {
  // only views with something in them take part
  const s = stk.s || {};
  return k === 'apps'
    ? !!(s.top && s.top.length)
    : k === 'hours'
      ? !!(lastWx && lastWx.hours && lastWx.hours.length)
      : k === 'notes'
        ? notes.length > 0
        : k === 'alerts'
          ? deskAlerts.length > 0
          : false;
}
const stkList = () => {
  const l = STK_ON.filter(stkHave);
  return l.length ? l : ['apps'];
};
function stkShow(k) {
  stk.cur = k;
  stk.at = Date.now();
  each('#stkBody .stk-sl', (el) => el.classList.toggle('on', el.dataset.sl === k));
  $('stkTitle').textContent = STK_NAMES[k];
  const l = stkList();
  html(
    $('stkDots'),
    l.length > 1 ? l.map((x) => `<i class="${x === k ? 'on' : ''}"></i>`).join('') : '',
  );
  if (stk.s) stkRender(stk.s);
}
function stkStep(d) {
  const l = stkList(),
    i = l.indexOf(stk.cur);
  stkShow(l[((i < 0 ? 0 : i + d) + l.length) % l.length]);
}
function stkAttention(k) {
  if (STK_ON.includes(k)) {
    stkShow(k);
    stk.hold = Date.now() + 30000;
  }
}
function stkRender(s) {
  stk.s = s;
  if (!stkList().includes(stk.cur)) return stkShow(stkList()[0]);
  const k = stk.cur;
  if (k === 'hours') {
    const hrs = lastWx.hours,
      now = new Date(),
      key = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}T${String(now.getHours()).padStart(2, '0')}`;
    const at = Math.max(
      0,
      hrs.findIndex((h) => h.time.slice(0, 13) >= key),
    );
    html(
      $('stkHours'),
      hrs
        .slice(at, at + 8)
        .map((h, i) => {
          const x = wx(h.code, h.day);
          return `<div>${i === 0 ? 'Now' : h.time.slice(11, 13) + 'h'}<b>${x.icon} ${Math.round(h.temp)}°</b></div>`;
        })
        .join(''),
    );
  } else if (k === 'notes') {
    html(
      $('stkNotes'),
      notes
        .slice(0, 2)
        .map(
          (n) =>
            `<div><b>${esc(n.app || n.title)}</b> · ${esc(n.app ? n.title : n.body)} <small>${ago(n.time)}</small></div>`,
        )
        .join(''),
    );
  } else if (k === 'alerts') {
    html(
      $('stkAlerts'),
      deskAlerts
        .slice(0, 2)
        .map(
          (a) =>
            `<div class="${a.level === 'warn' ? 'warn' : ''}">${alertIcon(a)} <b>${esc(a.text)}</b></div>`,
        )
        .join(''),
    );
  }
}
setInterval(() => {
  if (
    !stk.s ||
    !showing('dash') ||
    moving ||
    desk.classList.contains('show') ||
    Date.now() < stk.hold
  )
    return;
  if (Date.now() - stk.at > 10000) stkStep(1);
}, 1000);
{
  let y0 = null;
  $('stkBody').addEventListener(
    'touchstart',
    (e) => {
      y0 = e.touches.length === 1 ? e.touches[0].clientY : null;
    },
    { passive: true },
  );
  $('stkBody').addEventListener('touchend', (e) => {
    if (y0 == null) return;
    const dy = e.changedTouches[0].clientY - y0;
    y0 = null;
    if (Math.abs(dy) > 28) {
      stkStep(dy < 0 ? 1 : -1);
      stk.hold = Date.now() + 30000;
    }
  });
  document.querySelector('#stack .label').addEventListener('click', () => {
    stkStep(1);
    stk.hold = Date.now() + 30000;
  });
}
