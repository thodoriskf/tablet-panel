// Phone layout: only runs with <html class="phone">.
// Sliders. iOS moves a range input only when its handle is grabbed, and these handles are thin. So on the phone the inputs
// take no touches themselves: a finger anywhere on the track drags the value along, from where it is (no jump). A drag up
// or down stays a scroll, and a touch that only scrolls never changes a light. The inputs get the same events as on the
// tablet, so live steps, throttling and "don't fight the finger" work the same.
function rangeAt(target, x, y) {
  const host = target && target.closest ? target.closest('.slider, .duo > div, .lrow, .mx') : null;
  if (!host) return null;
  for (const inp of host.querySelectorAll('input[type=range]')) {
    const r = inp.getBoundingClientRect();
    if (r.width && x >= r.left - 6 && x <= r.right + 6 && y >= r.top - 5 && y <= r.bottom + 5)
      return inp;
  }
  return null;
}
if (PHONE) {
  let s = null;
  const done = (cancelled) => {
    const was = s;
    s = null;
    if (!was || !was.on) return;
    was.inp.dispatchEvent(new Event('change', { bubbles: true }));
    // the system took the finger: finish as if it lifted
    if (cancelled) window.dispatchEvent(new PointerEvent('pointerup'));
  };
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (s || !e.isPrimary || e.button) return;
      const inp = rangeAt(e.target, e.clientX, e.clientY);
      if (!inp || inp.disabled) return;
      const lo = +(inp.min || 0),
        hi = +(inp.max || 100);
      s = {
        id: e.pointerId,
        inp,
        x: e.clientX,
        y: e.clientY,
        v: +inp.value,
        lo,
        hi,
        w: Math.max(120, inp.offsetWidth),
        on: false,
      };
    },
    true,
  );
  document.addEventListener(
    'pointermove',
    (e) => {
      if (!s || e.pointerId !== s.id) return;
      const dx = e.clientX - s.x,
        dy = e.clientY - s.y;
      if (!s.on) {
        if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
          s = null;
          return;
        }
        if (Math.abs(dx) < 6) return;
        s.on = true;
        s.x = e.clientX;
        s.v = +s.inp.value; // count from here: no jump when the drag starts
        s.inp.dispatchEvent(new PointerEvent('pointerdown'));
        return;
      }
      const was = s.inp.value;
      // the input rounds it to its own step
      s.inp.value = Math.max(s.lo, Math.min(s.hi, s.v + (dx / s.w) * (s.hi - s.lo)));
      if (s.inp.value !== was) s.inp.dispatchEvent(new Event('input', { bubbles: true }));
    },
    true,
  );
  document.addEventListener(
    'pointerup',
    (e) => {
      if (s && e.pointerId === s.id) done(false);
    },
    true,
  );
  document.addEventListener(
    'pointercancel',
    (e) => {
      if (s && e.pointerId === s.id) done(true);
    },
    true,
  );

  // home page: weather opens its page, settings live in the header, the PC's own state next to its buttons
  document.querySelector('.head .wx').dataset.goto = 'weather';
  $('phSet').addEventListener('click', () => $('setBtn').click());
  $('phPc').append($('uptime'), $('battery'));
  document.querySelector('#nav [data-p="dash"]').lastChild.textContent = 'Home';
  PNAME.dash = 'Home';
  // a tab that is half off the edge comes into view when it is chosen
  document.addEventListener('click', (e) => {
    const b = e.target.closest('.sp-tabs button, .set-tabs button, .ws-tabs button'),
      row = b && b.parentElement;
    if (!row) return;
    const r = b.getBoundingClientRect(),
      R = row.getBoundingClientRect();
    row.scrollTo({
      left: row.scrollLeft + r.left - R.left - (R.width - r.width) / 2,
      behavior: 'smooth',
    });
  });
}
