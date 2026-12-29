// Long titles: text that doesn't fit glides once, slowly, waits, and comes back; then rests a while. Sizes come from
// a ResizeObserver and visibility from an IntersectionObserver, so nothing here forces a layout.
const MQS = new Map();
const mqSize = new ResizeObserver((es) =>
  es.forEach((e) => {
    const m = MQS.get(e.target) || MQS.get(e.target.parentNode);
    if (!m) return;
    if (e.target === m.el) m.w = e.contentRect.width;
    else m.tw = e.contentRect.width;
    const over = m.w > 0 && m.tw > m.w + 2;
    if (over !== m.over) {
      m.over = over;
      m.el.classList.toggle('over', over);
    }
  }),
);
const mqSeen = new IntersectionObserver((es) =>
  es.forEach((e) => {
    const m = MQS.get(e.target);
    if (m) {
      m.seen = e.isIntersecting;
      m.next = Date.now() + 2500;
    }
  }),
);
const mqStop = (m) => {
  if (m.an) {
    m.an.onfinish = null;
    m.an.cancel();
    m.an = null;
  }
};
function mq(el, text) {
  text = String(text ?? '');
  let m = MQS.get(el);
  if (!m) {
    const sp = document.createElement('span');
    el.replaceChildren(sp);
    el.classList.add('mq');
    MQS.set(
      el,
      (m = {
        el,
        sp,
        text: null,
        w: 0,
        tw: 0,
        over: false,
        seen: false,
        next: 0,
        an: null,
        desk: !!el.closest('#desk'),
      }),
    );
    mqSize.observe(el);
    mqSize.observe(sp);
    mqSeen.observe(el);
  }
  if (m.text === text) return;
  mqStop(m);
  m.text = text;
  m.sp.textContent = text;
  m.next = Date.now() + 2500;
}
setInterval(() => {
  const now = Date.now(),
    up = desk.classList.contains('show');
  MQS.forEach((m) => {
    const go = m.over && m.seen && m.desk === up && !document.hidden && !moving && !GROW.on;
    if (m.an) {
      if (!go) {
        mqStop(m);
        m.next = now + 2500;
      }
      return;
    }
    if (!go || now < m.next) return;
    const d = m.tw + 24 - m.w,
      out = (d / 28) * 1000,
      wait = 1800,
      back = 700,
      all = out + wait + back; // 28 px a second
    const end = `translate3d(${-d}px, 0, 0)`;
    m.an = m.sp.animate(
      [
        { transform: 'translate3d(0, 0, 0)', offset: 0 },
        { transform: end, offset: out / all },
        { transform: end, offset: (out + wait) / all, easing: 'ease-in-out' },
        { transform: 'translate3d(0, 0, 0)', offset: 1 },
      ],
      { duration: all },
    );
    m.an.onfinish = () => {
      m.an = null;
      m.next = Date.now() + 7000;
    };
  });
}, 700);
