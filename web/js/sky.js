// Sun and moon (positions good to a fraction of a degree: enough for a picture and for rise / set times)
const RAD = Math.PI / 180;
function moonAt(ms, lat, lon) {
  const d = ms / 864e5 - 10957.5,
    sin = Math.sin,
    cos = Math.cos; // days since 2000-01-01 12:00 UTC
  const M = (134.963 + 13.064993 * d) * RAD,
    L = 218.316 + 13.176396 * d + 6.289 * sin(M),
    l = L * RAD,
    b = 5.128 * sin((93.272 + 13.22935 * d) * RAD) * RAD,
    e = 23.4397 * RAD;
  const ra = Math.atan2(sin(l) * cos(e) - Math.tan(b) * sin(e), cos(l)),
    dec = Math.asin(sin(b) * cos(e) + cos(b) * sin(e) * sin(l));
  const H = (280.16 + 360.9856235 * d + lon) * RAD - ra,
    p = lat * RAD;
  const g = (357.5291 + 0.98560028 * d) * RAD,
    S = 280.4665 + 0.98564736 * d + 1.915 * sin(g) + 0.02 * sin(2 * g),
    ph = ((((L - S) % 360) + 360) % 360) / 360;
  return {
    alt: Math.asin(sin(p) * sin(dec) + cos(p) * cos(dec) * cos(H)) / RAD,
    az: Math.atan2(sin(H), cos(H) * sin(p) - Math.tan(dec) * cos(p)) / RAD + 180,
    phase: ph,
    lit: (1 - cos(ph * 2 * Math.PI)) / 2,
  };
}
const moonName = (p) =>
  p < 0.03 || p > 0.97
    ? 'New moon'
    : p < 0.22
      ? 'Waxing crescent'
      : p < 0.28
        ? 'First quarter'
        : p < 0.47
          ? 'Waxing gibbous'
          : p < 0.53
            ? 'Full moon'
            : p < 0.72
              ? 'Waning gibbous'
              : p < 0.78
                ? 'Last quarter'
                : 'Waning crescent';
function moonTimes(lat, lon) {
  // the next rise and the next set
  const out = {},
    t0 = Date.now();
  let a = moonAt(t0, lat, lon).alt;
  for (let t = t0 + 3e5; t < t0 + 26 * 36e5 && !(out.rise && out.set); t += 3e5) {
    const b = moonAt(t, lat, lon).alt;
    if (a < 0.1 && b >= 0.1 && !out.rise) out.rise = t;
    if (a >= 0.1 && b < 0.1 && !out.set) out.set = t;
    a = b;
  }
  return out;
}
function drawMoon(cv, p, px) {
  const k = window.devicePixelRatio || 1,
    n = Math.round(px * k),
    r = n / 2,
    R = r * 0.94,
    c = cv.getContext('2d'),
    wax = p < 0.5,
    q = Math.cos(p * 2 * Math.PI);
  cv.width = cv.height = n;
  c.fillStyle = 'rgba(190,200,230,.10)';
  c.beginPath();
  c.arc(r, r, R, 0, 7);
  c.fill();
  c.beginPath();
  c.arc(r, r, R, -Math.PI / 2, Math.PI / 2, !wax);
  c.ellipse(r, r, Math.abs(q) * R, R, 0, Math.PI / 2, -Math.PI / 2, wax === q > 0);
  c.closePath();
  c.clip();
  const g = c.createRadialGradient(r * 0.8, r * 0.7, 0, r, r, R);
  g.addColorStop(0, '#fbf8ee');
  g.addColorStop(1, '#cfcbbd');
  c.fillStyle = g;
  c.fillRect(0, 0, n, n);
  c.fillStyle = 'rgba(120,118,112,.22)';
  [
    [0.66, 0.62, 0.2],
    [0.98, 0.5, 0.15],
    [0.8, 0.98, 0.22],
    [1.28, 0.82, 0.17],
    [1.12, 1.32, 0.12],
    [0.62, 1.3, 0.1],
  ].forEach(([x, y, s]) => {
    c.beginPath();
    c.arc(x * r, y * r, s * r, 0, 7);
    c.fill();
  });
}

// Living sky: the real weather, drawn once as a few soft textures that are then only MOVED (cheap for the tablet).
// Two of them: the standby's clock (dark) and the Weather page (bright). Only the one on screen moves.
const SKYC = {
  clear: ['#1b5aa6', '#5c9bd9'],
  part: ['#2b5f9c', '#6b9ac6'],
  cloud: ['#44566a', '#76889b'],
  fog: ['#56636f', '#87929b'],
  rain: ['#33414f', '#566777'],
  snow: ['#566779', '#8c9db0'],
  storm: ['#252b39', '#454e60'],
};
const SKYN = {
  clear: ['#060a1d', '#232b57'],
  part: ['#090e22', '#2a3253'],
  cloud: ['#141924', '#333c4c'],
  fog: ['#191f29', '#3c4552'],
  rain: ['#0e131c', '#2a3442'],
  snow: ['#1a2130', '#434e60'],
  storm: ['#0b0e16', '#292f3d'],
};
const lerpC = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k),
  rgbC = (a) => `rgb(${a.map(Math.round).join(',')})`;
const seeded = (s) => () => (s = (s * 16807) % 2147483647) / 2147483647;
const TX = {};
const skyTex = (name, w, h, draw) =>
  (TX[name] =
    TX[name] ||
    (() => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      // drawn by the CPU: reading a GPU canvas back froze the tablet for 0.4 s
      draw(c.getContext('2d', { willReadFrequently: true }), w, h);
      return `url(${c.toDataURL()})`;
    })());
const puff = (c, x, y, rx, ry, a) => {
  c.save();
  c.translate(x, y);
  c.scale(1, ry / rx);
  const g = c.createRadialGradient(0, 0, 0, 0, 0, rx);
  g.addColorStop(0, `rgba(255,255,255,${a})`);
  g.addColorStop(0.5, `rgba(255,255,255,${a * 0.45})`);
  g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g;
  c.fillRect(-rx, -rx, 2 * rx, 2 * rx);
  c.restore();
};
const TEX = {
  cloud: (n) =>
    skyTex('c' + n, 460, 200, (c, w, h) => {
      const r = seeded(n * 977 + 5);
      for (let i = 0; i < 24; i++) {
        const x = w * (0.18 + 0.64 * r()),
          e = 1 - Math.abs(x / w - 0.5) * 1.7,
          R = h * (0.13 + 0.24 * r()) * (0.45 + e);
        puff(c, x, h * (0.62 - 0.22 * r() * e), R, R * 0.72, 0.3);
      }
    }),
  fog: () =>
    skyTex('fog', 720, 180, (c, w, h) => {
      const r = seeded(71);
      for (let i = 0; i < 16; i++)
        puff(
          c,
          w * (0.2 + 0.6 * r()),
          h * (0.3 + 0.4 * r()),
          w * (0.12 + 0.1 * r()),
          h * (0.14 + 0.14 * r()),
          0.32,
        );
    }),
  rain: (near) =>
    skyTex('r' + near, 380, 420, (c, w, h) => {
      const r = seeded(near ? 31 : 47);
      c.lineCap = 'round';
      for (let i = 0; i < (near ? 13 : 30); i++) {
        const x = 4 + r() * (w - 8),
          y = r() * h,
          l = near ? 34 + r() * 22 : 14 + r() * 12;
        c.lineWidth = near ? 1.7 : 1.1;
        [y, y - h].forEach((v) => {
          const g = c.createLinearGradient(0, v, 0, v + l);
          g.addColorStop(0, 'rgba(215,230,255,0)');
          g.addColorStop(1, `rgba(215,230,255,${near ? 0.5 : 0.32})`);
          c.strokeStyle = g;
          c.beginPath();
          c.moveTo(x, v);
          c.lineTo(x, v + l);
          c.stroke();
        });
      }
    }),
  snow: (near) =>
    skyTex('s' + near, 380, 420, (c, w, h) => {
      const r = seeded(near ? 13 : 29);
      for (let i = 0; i < (near ? 14 : 34); i++) {
        const x = 6 + r() * (w - 12),
          y = 6 + r() * (h - 12),
          R = near ? 2.2 + r() * 1.8 : 1 + r() * 1.1;
        const g = c.createRadialGradient(x, y, 0, x, y, R * 1.5);
        g.addColorStop(0, `rgba(255,255,255,${near ? 0.9 : 0.6})`);
        g.addColorStop(1, 'rgba(255,255,255,0)');
        c.fillStyle = g;
        c.fillRect(x - 6, y - 6, 12, 12);
      }
    }),
};
function Sky(root, dim) {
  root.innerHTML =
    '<canvas class="sk-star"></canvas><i class="sk-sun"></i><canvas class="sk-moon"></canvas><div class="sk-mv"></div><i class="sk-flash"></i>';
  const [star, sun, moon, mv, flash] = root.children,
    me = { fast: false, key: '', items: [], at: 0, boltAt: 0 };
  me.set = () => {
    const d = wxData(),
      W = root.clientWidth || innerWidth,
      Hh = root.clientHeight || innerHeight;
    if (!d) return;
    const w = d.w,
      D = d.D[0],
      now = new Date(Date.now() + (d.X ? d.X.off * 1000 : -new Date().getTimezoneOffset() * 60000)),
      n = now.getUTCHours() * 60 + now.getUTCMinutes();
    const R = D ? hm(D.rise) : 450,
      S = D ? hm(D.set) : 1050,
      code = w.code,
      clouds = w.clouds ?? 40;
    const kind =
      code >= 95
        ? 'storm'
        : isSnow(code)
          ? 'snow'
          : code >= 51
            ? 'rain'
            : isFog(code)
              ? 'fog'
              : code === 3
                ? 'cloud'
                : code === 2
                  ? 'part'
                  : 'clear';
    const f = Math.max(0, Math.min(1, n < 720 ? (n - R + 40) / 75 : (S + 40 - n) / 75)),
      tw = Math.max(0, 1 - Math.min(Math.abs(n - R), Math.abs(n - S)) / 55);
    let hi = lerpC(hex(SKYN[kind][0]), hex(SKYC[kind][0]), f),
      lo = lerpC(hex(SKYN[kind][1]), hex(SKYC[kind][1]), f);
    if (kind === 'clear' || kind === 'part') {
      hi = lerpC(hi, hex('#33396e'), tw * 0.5);
      lo = lerpC(lo, hex('#d98a5c'), tw * 0.7);
    }
    const k = dim ? 0.62 - 0.27 * f : 1; // the standby must not light up the room
    root.style.setProperty('--hi', rgbC(hi.map((v) => v * k * (dim ? 0.7 : 1))));
    root.style.setProperty('--lo', rgbC(lo.map((v) => v * k)));
    // cards on the Weather page: a dark glass made from the same sky, so white text always reads well
    if (!dim)
      root.parentNode.style.setProperty(
        '--wc',
        `rgba(${lerpC(lerpC(hi, lo, 0.35), [0, 0, 0], 0.52)
          .map(Math.round)
          .join(',')},${f > 0.5 ? 0.5 : 0.55})`,
      );
    // sun by day, moon (its real phase and place) by night
    const t = (n - R) / (S - R),
      open = kind === 'clear' || kind === 'part';
    sun.style.opacity = t > -0.02 && t < 1.02 && open ? (dim ? 0.5 : 0.9) : 0;
    const side = (k) =>
      (PHONE && root.clientWidth < 600
        ? k < 0.5
          ? 0.04 + 0.1 * k
          : 0.92 + 0.04 * (k - 0.5)
        : k < 0.5
          ? 0.02 + 0.1 * k
          : // Weather page: beside the big temperature, never behind it
            0.315 + 0.09 * (k - 0.5)) * W;
    sun.style.transform = `translate3d(${dim ? (0.06 + 0.88 * t) * W : side(t)}px, ${(0.32 - 0.25 * Math.sin(Math.PI * Math.max(0, Math.min(1, t)))) * Hh}px, 0)`;
    const m = moonAt(Date.now(), w.lat ?? 51.5, w.lon ?? -0.1),
      up =
        m.alt > 0 &&
        f < 0.6 &&
        kind !== 'rain' &&
        kind !== 'storm' &&
        kind !== 'snow' &&
        m.lit > 0.03;
    moon.style.opacity = up ? (kind === 'cloud' || kind === 'fog' ? 0.3 : dim ? 0.85 : 0.95) : 0;
    if (up) {
      const px = dim ? 74 : 60;
      if (moon.dataset.p !== m.phase.toFixed(2) + px) {
        moon.dataset.p = m.phase.toFixed(2) + px;
        moon.style.width = moon.style.height = px + 'px';
        drawMoon(moon, m.phase, px);
      }
      moon.style.transform = `translate3d(${dim ? Math.max(0.04, Math.min(0.93, (m.az - 70) / 220)) * W - px / 2 : side((m.az - 70) / 220) + 6}px, ${(0.17 - 0.13 * Math.min(1, m.alt / 60)) * Hh}px, 0)`;
    }
    const key = [kind, f > 0.5, Math.round(clouds / 20), W, Hh, code].join();
    if (key === me.key) return;
    me.key = key;
    me.items = [];
    const starry = f < 0.5 && open;
    star.style.opacity = starry ? (kind === 'part' ? 0.6 : 1) : 0;
    if (starry) {
      const c = star.getContext('2d'),
        r = seeded(4242),
        k2 = window.devicePixelRatio || 1;
      star.width = W * k2;
      star.height = Hh * k2;
      c.scale(k2, k2);
      for (let i = 0; i < 150; i++) {
        const y = Math.pow(r(), 1.5) * Hh * 0.92,
          s = r();
        c.fillStyle = `rgba(${s > 0.8 ? '255,236,214' : '222,232,255'},${(0.2 + 0.7 * r()) * (1 - (y / Hh) * 0.75)})`;
        c.beginPath();
        c.arc(r() * W, y, 0.5 + s * s * 1.1, 0, 7);
        c.fill();
      }
    }
    let h = '';
    const add = (cls, css, o) => {
      h += `<i class="${cls}" style="${css}"></i>`;
      me.items.push(o);
    };
    const n2 =
        kind === 'clear' ? (clouds > 15 ? 1 : 0) : kind === 'part' ? 4 : kind === 'fog' ? 0 : 7,
      r = seeded(99),
      a0 =
        (f > 0.5 ? 0.62 : 0.24) * (dim ? 0.8 : 1) * (kind === 'rain' || kind === 'storm' ? 0.6 : 1);
    for (let i = 0; i < n2; i++) {
      const cw = W * (0.34 + 0.3 * r());
      add(
        'sk-cl',
        `width:${cw}px;height:${cw * 0.435}px;top:${Hh * (-0.09 + 0.32 * r())}px;opacity:${(a0 * (0.6 + 0.4 * r())).toFixed(2)};background-image:${TEX.cloud(i % 4)}`,
        { k: 'c', x: -cw * 0.6 + (W + cw * 0.6) * ((i + r() * 0.6) / n2), w: cw, v: 3 + 5 * r() },
      );
    }
    if (kind === 'fog')
      for (let i = 0; i < 4; i++)
        add(
          'sk-cl',
          `width:${W * 1.5}px;height:${Hh * 0.5}px;left:${-W * 0.25}px;top:${Hh * (0.08 + 0.2 * i)}px;opacity:${f > 0.5 ? 0.42 : 0.2};background-image:${TEX.fog()}`,
          { k: 'f', p: i * 1.7, a: W * 0.12 },
        );
    me.fast = kind === 'rain' || kind === 'storm' || kind === 'snow';
    if (me.fast) {
      const sn = kind === 'snow',
        light = code === 51 || code === 53 || code === 61 || code === 80;
      [0, 1].forEach((z) => {
        if (z && light && !sn) return;
        add(
          'sk-dr' + (sn ? ' sn' : ''),
          `opacity:${(dim ? 0.75 : 0.9) * (light ? 0.75 : 1)};background-image:${sn ? TEX.snow(z) : TEX.rain(z)}`,
          { k: sn ? 's' : 'r', y: 0, v: sn ? 34 + z * 30 : 520 + z * 420, p: z * 2 },
        );
      });
    }
    mv.innerHTML = h;
    me.items.forEach((o, i) => (o.el = mv.children[i]));
    me.storm = kind === 'storm';
    me.W = W;
    me.step(performance.now());
  };
  me.step = (t) => {
    const dt = Math.min(0.25, (t - me.at) / 1000);
    me.at = t;
    for (const o of me.items) {
      if (o.k === 'c') {
        o.x += o.v * dt;
        if (o.x > me.W) o.x = -o.w;
        o.el.style.transform = `translate3d(${o.x.toFixed(1)}px,0,0)`;
      } else if (o.k === 'f')
        o.el.style.transform = `translate3d(${(Math.sin(t / 26000 + o.p) * o.a).toFixed(1)}px,0,0)`;
      else {
        o.y = (o.y + o.v * dt) % 420;
        o.el.style.transform = `${o.k === 'r' ? 'rotate(7deg) ' : ''}translate3d(${o.k === 's' ? (Math.sin(t / 2600 + o.p) * 22).toFixed(1) : 0}px,${(o.y - 420).toFixed(1)}px,0)`;
      }
    }
    if (me.storm && t > me.boltAt) {
      if (me.boltAt && !desk.classList.contains('night'))
        flash.animate(
          [
            { opacity: 0 },
            { opacity: dim ? 0.16 : 0.4 },
            { opacity: 0.05 },
            { opacity: dim ? 0.1 : 0.28 },
            { opacity: 0 },
          ],
          { duration: 520 },
        );
      me.boltAt = t + 9000 + Math.random() * 16000;
    }
  };
  return me;
}
let SKD = null,
  SKP = null,
  skyGo = false; // standby's sky, Weather page's sky
const skyActive = () =>
  document.hidden
    ? null
    : desk.classList.contains('show')
      ? FC.cur === 'clock'
        ? SKD
        : null
      : PAGES[page] === 'weather' && !moving && !document.querySelector('.modal.show, .ovw.show')
        ? SKP
        : null;
function skyLoop() {
  const s = skyActive();
  if (!s || !s.items.length) {
    skyGo = false;
    return;
  }
  s.step(performance.now());
  setTimeout(() => requestAnimationFrame(skyLoop), s.fast ? 26 : 95);
}
const skyKick = () => {
  if (!skyGo && skyActive()) {
    skyGo = true;
    skyLoop();
  }
};
setInterval(skyKick, 700);
// the textures are made one by one after the page has loaded, so opening a sky never waits for them
{
  const todo = [0, 1, 2, 3]
    .map((i) => () => TEX.cloud(i))
    .concat(
      () => TEX.rain(0),
      () => TEX.rain(1),
      () => TEX.fog(),
    );
  const go = () => {
    if (!todo.length) return;
    if (!moving && !GROW.on && !document.hidden && Date.now() - lastTouch > 1500) todo.shift()();
    setTimeout(go, 600);
  };
  setTimeout(go, 5000);
}
