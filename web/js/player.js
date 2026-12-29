// The player on the dashboard grows while something plays; a pause keeps it open for 2 minutes, so
// pausing and playing doesn't shuffle the page around. Never resizes under a finger.
let playAt = 0,
  touching = false,
  touchEnd = 0;
window.addEventListener(
  'pointerdown',
  () => {
    touching = true;
  },
  true,
);
['pointerup', 'pointercancel'].forEach((n) =>
  window.addEventListener(
    n,
    () => {
      touching = false;
      touchEnd = Date.now();
    },
    true,
  ),
);
// on: moving right now; amb, lyr: waiting for the end
const GROW = { big: false, on: false, first: true, t: 0, amb: null, lyr: false };
function dashMode(m) {
  if (m && m.title && m.playing) playAt = Date.now();
  const want = !!(m && m.title && Date.now() - playAt < 120000);
  clearTimeout(GROW.t);
  if (GROW.on || GROW.big === want) {
    GROW.first = false;
    return;
  }
  const wait = touching ? 200 : 200 - (Date.now() - touchEnd);
  if (wait > 0) {
    GROW.t = setTimeout(() => dashMode(np), wait + 20);
    return;
  } // never under a finger; right after it
  grow(want);
}
// resolves once the screen has caught up: 4 quick frames in a row (or after 0.7 s)
const calm = () =>
  new Promise((r) => {
    const t0 = performance.now();
    let last = t0,
      ok = -1;
    const f = () => {
      const t = performance.now();
      ok = t - last < 26 ? ok + 1 : 0;
      last = t;
      if (ok >= 4 || t - t0 > 700) r();
      else requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
  });
// Everything that costs a layout or a repaint happens before or after the move, never during it: the texts and the
// cover are put in place and drawn first, new data waits, and the album tint of the whole page comes last.
async function grow(big) {
  const col = $('dashL'),
    seen =
      !GROW.first &&
      showing('dash') &&
      !moving &&
      !document.hidden &&
      !desk.classList.contains('show');
  GROW.big = big;
  GROW.first = false;
  LYR.id2 = -2;
  lyrTick();
  tickProgress();
  if (!seen || PHONE) {
    col.classList.add('still');
    col.classList.toggle('playing', big);
    setTimeout(() => col.classList.remove('still'), 80);
    return;
  }
  GROW.on = true;
  try {
    col.classList.add('prep');
    const img = $('dnp').querySelector('.artimg');
    if (big && img.style.display !== 'none')
      await Promise.race([img.decode().catch(() => 0), new Promise((r) => setTimeout(r, 450))]);
    await calm();
    col.classList.toggle('playing', big);
    await new Promise((r) => setTimeout(r, 880)); // --w + the move itself
  } finally {
    col.classList.remove('prep');
    GROW.on = false;
    if (GROW.lyr) {
      GROW.lyr = false;
      lyrDraw();
    }
    if (GROW.amb) {
      setAmb(GROW.amb);
      GROW.amb = null;
    }
    if (pendingJ && !moving && !drag.on) {
      const j = pendingJ;
      pendingJ = null;
      setTimeout(() => render(j), 60);
    }
  }
}
function setAmb(v) {
  // recolours the whole page
  if (GROW.on) {
    GROW.amb = v;
    return;
  }
  if (setAmb.v !== v) {
    setAmb.v = v;
    document.body.style.setProperty('--amb', v);
    document.body.style.setProperty('--pop', lively(v));
  }
}
// the album's colour, bright enough for a bar or a slider; '' (the normal colour) for grey covers
function lively(v) {
  const rgb = v ? v.split(',').map(Number) : [0],
    hi = Math.max(...rgb),
    lo = Math.min(...rgb);
  if (hi < 24 || (hi - lo) / hi < 0.18) return '';
  const light = Math.max(1, 215 / hi),
    strong = Math.max(1, (0.5 * hi) / (hi - lo));
  return rgb.map((n) => Math.round(Math.max(0, hi - (hi - n) * strong) * light)).join(', ');
}
