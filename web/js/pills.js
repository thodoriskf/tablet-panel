// Light pills, colour scenes, and hold for more
// What was just asked of a light, shown at once and kept over the polls until the light agrees (or 4 s pass).
function holdLight(ips, v, ms = 4000) {
  ips.forEach((ip) => {
    const h = lightHold[ip];
    lightHold[ip] = {
      v: { ...(h && Date.now() < h.until ? h.v : {}), ...v },
      until: Date.now() + ms,
    };
  });
}
function heldLights(list) {
  return list.map((b) => {
    const h = lightHold[b.ip];
    if (!h || !b.online) return b;
    if (Date.now() > h.until || Object.keys(h.v).every((k) => b[k] === h.v[k])) {
      delete lightHold[b.ip];
      return b;
    }
    return { ...b, ...h.v };
  });
}
const rawLights = () => (lastJ && lastJ.stats && lastJ.stats.lights) || [];
const lightIps = (ip) =>
  ip && ip !== 'all'
    ? [ip]
    : rawLights()
        .filter((b) => b.online)
        .map((b) => b.ip);
function lightsNow() {
  const l = rawLights();
  if (l.length) {
    renderLights(l);
    renderPills(l);
    moDraw();
  }
}
const lightRgb = (b) =>
  b.mode === 1 ? [(b.rgb >> 16) & 255, (b.rgb >> 8) & 255, b.rgb & 255] : kelvinRgb(b.ct || 2700);
const lightSync = () => !!(autoSt.screen_sync || autoSt.music_sync);
const lightState = (b) =>
  !b.online
    ? 'Not responding'
    : autoSt.screen_sync
      ? 'Following the screen'
      : autoSt.music_sync
        ? 'Moving with the music'
        : !b.on
          ? 'Off'
          : b.mode === 1
            ? 'Color'
            : `White · ${b.ct}K`;
// a scene can't show while the screen/music sync keeps repainting the lights: end the sync first (it restores the
// lights before it answers, so the scene comes after)
async function syncOff() {
  if (!lightSync()) return;
  await act(autoSt.music_sync ? 'light.music' : 'light.sync', { on: false });
  autoSt = { ...autoSt, screen_sync: false, music_sync: false };
}

// press and hold: fires once after 480 ms unless the finger moves; the tap that follows is swallowed
const HOLD_MS = 480;
function onHold(el, fn) {
  let t = 0,
    x = 0,
    y = 0,
    fired = false;
  el.addEventListener('pointerdown', (e) => {
    fired = false;
    x = e.clientX;
    y = e.clientY;
    clearTimeout(t);
    t = setTimeout(() => {
      fired = true;
      fn();
    }, HOLD_MS);
  });
  el.addEventListener('pointermove', (e) => {
    if (Math.abs(e.clientX - x) > 10 || Math.abs(e.clientY - y) > 10) clearTimeout(t);
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach((n) =>
    el.addEventListener(n, () => clearTimeout(t)),
  );
  el.addEventListener('contextmenu', (e) => e.preventDefault());
  el.addEventListener(
    'click',
    (e) => {
      if (fired) {
        fired = false;
        e.stopPropagation();
        e.preventDefault();
      }
    },
    true,
  );
}

// One wide touch slider. It drives the hidden <input type=range> inside it, so everything built for the normal
// sliders (live steps to the bulbs, throttling, "don't fight the finger") works the same.
// o: start() = value now, min, locked() = reason or '', touch(), hold()
function pill(el, o) {
  const inp = el.querySelector('input'),
    fill = el.querySelector('.pf');
  let s = null,
    t = 0,
    eat = false;
  inp._pill = (v) => {
    const tr = `translate3d(${(v - 100).toFixed(1)}%, 0, 0)`;
    if (fill.style.transform !== tr) fill.style.transform = tr;
  };
  const drop = () => {
    clearTimeout(t);
    s = null;
    el.classList.remove('drag');
  };
  el.addEventListener('pointerdown', (e) => {
    if (s || e.button) return; // one finger, main button
    eat = false;
    s = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      v: o.start(),
      w: el.offsetWidth || 300,
      on: false,
    };
    if (o.touch && !e.target.closest('.pi')) o.touch();
    t = setTimeout(() => {
      if (s && !s.on) {
        eat = true;
        drop();
        o.hold();
      }
    }, HOLD_MS);
  });
  el.addEventListener('pointermove', (e) => {
    if (!s || e.pointerId !== s.id) return;
    const dx = e.clientX - s.x,
      dy = e.clientY - s.y;
    if (!s.on) {
      if (Math.abs(dy) > 14 && Math.abs(dy) > Math.abs(dx)) return drop();
      if (Math.abs(dx) < 8) return;
      clearTimeout(t);
      eat = true;
      const why = o.locked ? o.locked() : '';
      if (why) {
        drop();
        return toast(why, true);
      }
      s.on = true;
      s.x = e.clientX; // count from here: no jump when the drag starts
      try {
        el.setPointerCapture(e.pointerId);
      } catch (err) {}
      el.classList.add('drag');
      inp.dispatchEvent(new PointerEvent('pointerdown'));
      return;
    }
    const v = Math.max(o.min || 0, Math.min(100, Math.round(s.v + (dx / s.w) * 100)));
    if (v !== s.last) {
      s.last = v;
      inp.value = v;
      inp.dispatchEvent(new Event('input'));
    }
  });
  window.addEventListener('pointerup', (e) => {
    if (s && e.pointerId === s.id) drop();
  });
  window.addEventListener('pointercancel', (e) => {
    // the system took the finger: finish as if it lifted
    if (!s || e.pointerId !== s.id) return;
    const was = s.on;
    drop();
    if (was) window.dispatchEvent(new PointerEvent('pointerup'));
  });
  el.addEventListener('contextmenu', (e) => e.preventDefault());
  el.addEventListener(
    'click',
    (e) => {
      if (eat) {
        eat = false;
        e.stopPropagation();
        e.preventDefault();
      }
    },
    true,
  );
}
pill($('volPill'), {
  start: () => +$('volPill').querySelector('input').value,
  hold: () => moreOpen('sound'),
});
$('sndOut').addEventListener('click', () => moreOpen('sound'));
each('[data-more]', (el) => {
  onHold(el, () => moreOpen('pc', el.dataset.more));
  el.addEventListener('click', () => moreOpen('pc', el.dataset.more));
});

// One pill per light on the dashboard
const pillSt = {};
function renderPills(raw) {
  if (raw == null) return;
  const box = $('pills'),
    list = heldLights(raw),
    key = JSON.stringify(list.map((b) => [b.ip, b.name]));
  if (box.dataset.k !== key) {
    box.dataset.k = key;
    box.dataset.n = list.length;
    box.innerHTML =
      list
        .map(
          (b) =>
            `<div class="pill light" data-pill="${esc(b.ip)}"><i class="pf"></i>` +
            `<button class="pi" data-action="light.toggle" data-ip="${esc(b.ip)}" aria-label="${esc(b.name)} on or off">${BULB_SVG}</button>` +
            `<span class="pn"><b>${esc(b.name)}</b><small></small></span><span class="pp"></span><input type="range" min="1" max="100" value="1"></div>`,
        )
        .join('') ||
      '<div class="note">No lights configured. Add them under <b>xiaomi_lights</b> in config.json.</div>';
    list.forEach((b) => {
      const ip = b.ip,
        el = box.querySelector(`[data-pill="${CSS.escape(ip)}"]`),
        inp = el.querySelector('input'),
        pct = el.querySelector('.pp');
      const p = (pillSt[ip] = { el, inp, pct, sub: el.querySelector('small'), v: 0 });
      p.st = slider(
        inp,
        'light.bright',
        'level',
        700,
        (v) => {
          p.v = v;
          paint(inp, v, pct);
          el.classList.add('lit');
          holdLight([ip], { on: true, bright: v });
        },
        { ip },
      );
      pill(el, {
        min: 1,
        start: () => p.v,
        hold: () => moreOpen('light', ip),
        touch: () => {
          if (!lightSync()) quiet('light.live', {});
        }, // the fast connection opens before the drag starts
        locked: () =>
          lightSync()
            ? 'Light sync is on. Turn it off on the Lights page to dim by hand'
            : el.classList.contains('offline')
              ? "This light isn't answering"
              : '',
      });
    });
  }
  list.forEach((b) => {
    const p = pillSt[b.ip];
    if (!p || p.st.dragging) return;
    const on = !!(b.online && b.on),
      lc = lightRgb(b).join(', ');
    p.el.classList.toggle('offline', !b.online);
    p.el.classList.toggle('lit', on);
    if (on && p.lc !== lc) {
      p.lc = lc;
      p.el.style.setProperty('--lc', lc);
    }
    p.v = on ? b.bright || 0 : 0;
    p.inp.value = Math.max(1, p.v);
    p.inp._pill(p.v);
    p.pct.textContent = on ? p.v + '%' : '';
    p.sub.textContent = lightState(b);
  });
  if (PHONE) {
    const any = list.some((b) => b.online && b.on),
      all = $('phAll');
    all.textContent = any ? 'All off' : 'All on';
    all.dataset.on = any ? '' : '1';
  }
}

// Colour scenes
{
  const art = {},
    bg = (id, kind, c) => (art[id] = art[id] || artUrl(kind, c));
  const shade = 'linear-gradient(to top, rgba(0,0,0,.42), rgba(0,0,0,0) 58%)';
  const tile = (s) =>
    `<button data-gal="${s.id}" style="background-image:${shade},url(${bg(s.id, s.art, s.c)})"><span>${s.n}</span>${s.c.map((c) => `<i style="background:${c}"></i>`).join('')}</button>`;
  $('gal').innerHTML = GAL.map(tile).join('');
  $('dashGal').innerHTML = Object.keys(SCENE_VALUES)
    .map(
      (k) =>
        `<button data-action="light.scene" data-scene="${k}" style="background-image:${shade},url(${art4Url(k)})">` +
        `<span>${k[0].toUpperCase() + k.slice(1)}<small>${SCENE_VALUES[k][0]}% · ${SCENE_VALUES[k][1]}K</small></span></button>`,
    )
    .join('');
  // the same four pictures on the Lights page
  each('.scenes [data-scene]', (b) => {
    b.style.backgroundImage = `linear-gradient(to top, rgba(0,0,0,.62), rgba(0,0,0,.12) 75%),url(${art4Url(b.dataset.scene)})`;
  });
}
let sceneRun = 0;
async function colorScene(id) {
  const s = GAL.find((x) => x.id === id),
    my = ++sceneRun;
  const jobs = rawLights()
    .map((b, i) => ({ ip: b.ip, online: b.online, rgb: hex2int(s.c[i % s.c.length]) }))
    .filter((j) => j.online);
  if (!jobs.length) return toast('No light is answering right now');
  const show = () => {
    jobs.forEach((j) => holdLight([j.ip], { on: true, mode: 1, rgb: j.rgb, bright: s.b }, 6000));
    Object.values(bulbSt).forEach((st) => Object.values(st).forEach((x) => (x.at = 0)));
    lightsNow();
  }; // the sliders on the Lights page follow at once
  if (lightSync()) await syncOff();
  if (my !== sceneRun) return; // another scene was tapped meanwhile
  show();
  // dim scenes: brightness first, so the new colour never flashes at full power
  const steps = [
    ['light.rgb', (j) => ({ ip: j.ip, rgb: j.rgb })],
    ['light.bright', (j) => ({ ip: j.ip, level: s.b })],
  ];
  if (s.b < 50) steps.reverse();
  const ok = await Promise.all(
    jobs.map(async (j) => {
      for (const [name, body] of steps) {
        if (my !== sceneRun) return true;
        if (!(await quiet(name, body(j)))) return false;
      }
      return true;
    }),
  );
  if (my !== sceneRun) return;
  if (ok.includes(false)) {
    jobs.forEach((j, i) => {
      if (!ok[i]) delete lightHold[j.ip];
    });
    toast('Failed: a light did not answer');
  }
  poll();
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-gal]');
  if (b) colorScene(b.dataset.gal);
});
// ring around the scene the lights are showing right now (read from the lights, so it's right after a reload too)
function galDraw(list) {
  const on = list.map((b, i) => ({ ...b, i })).filter((b) => b.online),
    near = (a, b, d) => Math.abs(a - b) <= d;
  const is = (test) => on.length > 0 && !lightSync() && on.every((b) => b.on && test(b));
  const cur =
    (
      GAL.find((s) =>
        is((b) => {
          const c = hex2int(s.c[b.i % s.c.length]);
          return (
            b.mode === 1 &&
            near(b.bright, s.b, 2) &&
            [16, 8, 0].every((k) => near((b.rgb >> k) & 255, (c >> k) & 255, 4))
          );
        }),
      ) || {}
    ).id || '';
  const sc = autoSt.scenes || SCENE_VALUES;
  const white =
    Object.keys(sc).find((k) =>
      is((b) => b.mode === 2 && near(b.bright, sc[k][0], 1) && near(b.ct, sc[k][1], 40)),
    ) || '';
  if (galDraw.k === cur + '|' + white) return;
  galDraw.k = cur + '|' + white;
  each('[data-gal]', (b) => b.classList.toggle('sel', b.dataset.gal === cur));
  each('#dashGal [data-scene], .scenes [data-scene]', (b) =>
    b.classList.toggle('sel', b.dataset.scene === white),
  );
}
