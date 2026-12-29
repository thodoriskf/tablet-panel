// Clock
const tick = () => {
  const d = new Date();
  $('clock').textContent = d.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  $('date').textContent = d.toLocaleDateString([], {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
};
tick();
setInterval(tick, 1000);

// Pages
const pagesEl = $('pages'),
  ALL_PAGES = PHONE
    ? ['dash', 'lights', 'media', 'weather', 'game']
    : ['dash', 'media', 'game', 'lights', 'weather'];
const PNAME = {
  dash: 'Dashboard',
  media: 'Media',
  game: 'Gaming',
  lights: 'Lights',
  weather: 'Weather',
};
// page arrangement (Settings > Panel, or long-press the dock): order, hidden pages, home page. Kept on this tablet.
const LAYOUT = (() => {
  let l = {};
  try {
    l = JSON.parse(localStorage.getItem('pageLayout') || '{}') || {};
  } catch (e) {}
  const order = (l.order || []).filter((p) => ALL_PAGES.includes(p));
  ALL_PAGES.forEach((p) => {
    if (!order.includes(p)) order.push(p);
  });
  let hidden = (l.hidden || []).filter((p) => ALL_PAGES.includes(p));
  if (hidden.length >= ALL_PAGES.length) hidden = []; // never no pages at all
  const home =
    l.home && !hidden.includes(l.home) && ALL_PAGES.includes(l.home)
      ? l.home
      : order.find((p) => !hidden.includes(p));
  return { order, hidden, home };
})();
const PAGES = LAYOUT.order.filter((p) => !LAYOUT.hidden.includes(p));
{
  const navBtns = {};
  each('#nav button[data-p]', (b) => (navBtns[b.dataset.p] = b));
  LAYOUT.order.forEach((p) => {
    const sec = pagesEl.querySelector(`[data-page="${p}"]`),
      b = navBtns[p],
      off = LAYOUT.hidden.includes(p);
    pagesEl.appendChild(sec);
    sec.style.display = off ? 'none' : '';
    $('nav').insertBefore(b, $('setBtn'));
    b.style.display = off ? 'none' : '';
    if (off) delete b.dataset.to;
    else b.dataset.to = PAGES.indexOf(p);
  });
}
const HOME = Math.max(0, PAGES.indexOf(LAYOUT.home));
const PAGE_STORE = PHONE ? sessionStorage : localStorage;
let page = 0;
const place = (dx = 0) => {
  pagesEl.style.transform = `translate3d(${-page * window.innerWidth + dx}px,0,0)`;
};
// While a page slides, no DOM work: fresh data waits until the slide settles (the tablet's CPU dropped frames).
// Pages further than one away from where we are (or are passing) aren't painted at all.
let moving = false,
  movingT = 0,
  pendingJ = null;
const pageEls = PAGES.map((p) => pagesEl.querySelector(`[data-page="${p}"]`));
const showPages = (lo, hi, pad = 1) =>
  pageEls.forEach((el, i) => {
    if (i >= lo - pad && i <= hi + pad) el.style.visibility = '';
    else if (pad) el.style.visibility = 'hidden';
  });
const settle = () => {
  clearTimeout(movingT);
  if (!moving) return;
  moving = false;
  showPages(page, page);
  if (pendingJ) {
    const j = pendingJ;
    pendingJ = null;
    render(j);
  } else if (lastJ) render(lastJ); // the page just arrived: catch it up (hidden pages skip redraws)
};
const startMoving = (ms) => {
  moving = true;
  clearTimeout(movingT);
  if (ms) movingT = setTimeout(settle, ms);
};
pagesEl.addEventListener('transitionend', (e) => {
  if (e.target === pagesEl) settle();
});
const goto = (p, instant) => {
  p = Math.max(0, Math.min(PAGES.length - 1, p));
  const changed = p !== page,
    from = page;
  page = p;
  pagesEl.classList.toggle('dragging', !!instant);
  if (instant) {
    showPages(p, p);
    moving = false;
  } else {
    showPages(Math.min(from, p), Math.max(from, p), 0);
    startMoving(450);
  } // pad 0: only reveal what the slide passes   // fallback if transitionend never fires
  place();
  each('#nav button[data-p]', (b) =>
    b.classList.toggle('on', b.dataset.to != null && +b.dataset.to === page),
  );
  if (changed) {
    PAGE_STORE.setItem('panelPageName', PAGES[p]);
    setTimeout(() => poll(), 0);
  } // fetch now, render after the slide
};
$('nav').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-to]');
  if (b) goto(+b.dataset.to);
});
window.addEventListener('resize', () => goto(page, true));

// swipe: horizontal drags move the track; taps that turned into swipes never reach the buttons
let sw = null,
  swallowClick = false;
const vp = $('viewport');
vp.addEventListener(
  'touchstart',
  (e) => {
    if (
      e.touches.length !== 1 ||
      e.target.closest('input[type=range], .pill, .w-strip, .dc-sounds') ||
      $('desk').classList.contains('show')
    ) {
      sw = null;
      return;
    }
    if (
      PHONE &&
      (e.target.closest('.sp-tabs, .rd-map') ||
        rangeAt(e.target, e.touches[0].clientX, e.touches[0].clientY))
    ) {
      sw = null;
      return;
    }
    const t = e.touches[0];
    sw = { x: t.clientX, y: t.clientY, t: Date.now(), dx: 0, active: false, dead: false };
  },
  { passive: true },
);
vp.addEventListener(
  'touchmove',
  (e) => {
    if (!sw || sw.dead) return;
    const t = e.touches[0],
      dx = t.clientX - sw.x,
      dy = t.clientY - sw.y;
    if (!sw.active) {
      if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) {
        sw.dead = true;
        return;
      } // vertical: let lists scroll
      if (Math.abs(dx) < 12) return;
      sw.active = true;
      pagesEl.classList.add('dragging');
      startMoving(0);
      showPages(page, page); // neighbours visible for the drag
    }
    const edge = (page === 0 && dx > 0) || (page === PAGES.length - 1 && dx < 0);
    sw.dx = edge ? dx / 3 : dx; // rubber band at the ends
    place(sw.dx);
  },
  { passive: true },
);
const endSwipe = () => {
  if (!sw) return;
  if (sw.active) {
    swallowClick = true;
    setTimeout(() => (swallowClick = false), 350);
    const fast = Math.abs(sw.dx) / Math.max(1, Date.now() - sw.t) > 0.5;
    const far = Math.abs(sw.dx) > window.innerWidth * 0.18;
    pagesEl.classList.remove('dragging');
    // also a snap-back animates: goto settles after it
    goto(page + (fast || far ? (sw.dx < 0 ? 1 : -1) : 0));
  }
  sw = null;
};
vp.addEventListener('touchend', endSwipe);
vp.addEventListener('touchcancel', endSwipe);
document.addEventListener(
  'click',
  (e) => {
    if (swallowClick) {
      e.stopPropagation();
      e.preventDefault();
    }
  },
  true,
);
document.addEventListener(
  'pointerdown',
  (e) => {
    if (sw && sw.active) e.preventDefault();
  },
  true,
);

const saved = /^#p[0-4]$/.test(location.hash)
  ? +location.hash[2]
  : PAGES.indexOf(PAGE_STORE.getItem('panelPageName'));
goto(saved >= 0 ? saved : HOME, true);
