// Sparklines
const hist = { cpu: [], gpu: [], ram: [], net: [], fps: [] };
const N = 60;
// canvas sizes are cached: reading clientWidth right after the render changed the DOM forced a full page
// layout on every poll (~85 ms each on the tablet). A ResizeObserver keeps the cache right instead.
const sparkSize = new WeakMap();
const sparkRO = new ResizeObserver((es) =>
  es.forEach((e) =>
    sparkSize.set(e.target, [Math.round(e.contentRect.width), Math.round(e.contentRect.height)]),
  ),
);
function spark(canvas, data, max, color = '#cfccc5') {
  if (!sparkSize.has(canvas)) {
    sparkRO.observe(canvas);
    sparkSize.set(canvas, [canvas.clientWidth, canvas.clientHeight]);
  }
  const dpr = window.devicePixelRatio || 1,
    [w, h] = sparkSize.get(canvas);
  if (!w || !h) return;
  if (canvas.width !== w * dpr) {
    canvas.width = w * dpr;
    canvas.height = h * dpr;
  }
  const c = canvas.getContext('2d');
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, w, h);
  if (data.length < 2) return;
  const x = (i) => ((i + N - data.length) / (N - 1)) * w,
    y = (v) => h - 2 - Math.min(v / max, 1) * (h - 4);
  c.beginPath();
  data.forEach((v, i) => (i ? c.lineTo(x(i), y(v)) : c.moveTo(x(i), y(v))));
  c.strokeStyle = color;
  c.lineWidth = 2;
  c.lineJoin = 'round';
  c.stroke();
  c.lineTo(x(data.length - 1), h);
  c.lineTo(x(0), h);
  c.closePath();
  const g = c.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, color + '55');
  g.addColorStop(1, color + '00');
  c.fillStyle = g;
  c.fill();
}
// heat: teal when cool, amber when warm, coral when hot, with every step in between
const HEAT = [
  [69, 184, 162],
  [242, 185, 80],
  [240, 104, 74],
];
function heat(v, cool, hot) {
  const f = Math.max(0, Math.min(1.999, ((v - cool) / (hot - cool)) * 2)),
    from = HEAT[Math.floor(f)],
    to = HEAT[Math.floor(f) + 1];
  const mix = from.map((n, i) => Math.round(n + (to[i] - n) * (f % 1)));
  return '#' + mix.map((n) => n.toString(16).padStart(2, '0')).join('');
}
const cpuHeat = (s) => {
  const t = s.sensors && s.sensors.cpu_temp;
  return t != null ? heat(t, 50, 92) : heat(s.cpu.load, 20, 95);
};
const gpuHeat = (s) => heat(s.gpu.temp, 45, 86);
const ramHeat = (s) => heat((s.ram.used / s.ram.total) * 100, 35, 95);
const NET_COLOUR = '#5aa9e6';
const push = (k, v) => {
  hist[k].push(v);
  if (hist[k].length > N) hist[k].shift();
};

// Talking to the server
async function api(path, opts = {}) {
  // never wait forever: one hung request used to stall the poll loop for good ("connecting" until reload)
  const r = await fetch(path, {
    signal: AbortSignal.timeout(opts.method === 'POST' ? 15000 : 10000),
    ...opts,
    headers: { 'X-Token': token, 'Content-Type': 'application/json' },
  });
  if (r.status === 401) {
    localStorage.removeItem('panelToken');
    $('gate').classList.add('show');
    throw new Error('unauthorized');
  }
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || r.status);
  return j;
}
async function act(name, body = {}, btn) {
  try {
    const res = await api('/api/action/' + name, { method: 'POST', body: JSON.stringify(body) });
    if (btn) {
      btn.classList.add('flash');
      setTimeout(() => btn.classList.remove('flash'), 350);
    }
    setTimeout(poll, 150);
    setTimeout(poll, 700);
    return res;
  } catch (e) {
    if (btn) {
      btn.classList.add('err');
      setTimeout(() => btn.classList.remove('err'), 800);
    }
    toast('Failed: ' + e.message);
  }
}

document.addEventListener('click', async (e) => {
  const g = e.target.closest('[data-goto]');
  if (g) return goto(PAGES.indexOf(g.dataset.goto));
  const b = e.target.closest('button[data-action]');
  if (!b) return;
  const body = {};
  for (const k of ['app', 'i', 'id', 'plan', 'ip', 'scene', 'rgb', 'key'])
    if (b.dataset[k] != null) body[k] = b.dataset[k];
  if (b.dataset.on != null) body.on = !!b.dataset.on;
  if (body.rgb != null) body.rgb = +body.rgb;
  let undo = null;
  if (b.dataset.action === 'light.scene') {
    sceneRun++;
    applyScene(b.dataset.scene);
    if (lightSync()) {
      await syncOff();
      applyScene(b.dataset.scene);
    }
  }
  if (b.dataset.action === 'light.rgb') {
    sceneRun++;
    holdLight(lightIps(body.ip), { on: true, mode: 1, rgb: body.rgb });
    lightsNow();
  }
  if (b.dataset.action === 'light.toggle') undo = tapPower([body.ip], null);
  else if (b.dataset.action === 'light.power')
    undo = tapPower(
      body.ip === 'all' ? [...$$('[data-bulb]')].map((c) => c.dataset.bulb) : [body.ip],
      body.on,
    );
  const res = await act(b.dataset.action, body, b);
  if (!res && undo) undo();
  if (res && res.shot) {
    $('shotImg').src = `/api/shot?id=${res.shot}&t=${encodeURIComponent(token)}`;
    $('shotName').textContent = 'Saved to Pictures › Screenshots › ' + res.file;
    $('modal').classList.add('show');
  }
});
$('modal').addEventListener('click', () => $('modal').classList.remove('show'));

// Sliders that don't fight the finger: throttled while dragging, final value on release.
// Light sliders are "live": the bulbs get a fast connection while a finger is on the slider, and every step
// goes out at once, newest value wins, one request in flight. No polls or flashes per step (they made it sluggish).
// Drag telemetry: how a slider drag went on this device (input events, request times, frame gaps), sent to the
// PC with the next poll and logged there as "slider ...": the tablet can't be debugged over USB
const drag = { on: false };
let dragRep = '';
function dragStart() {
  Object.assign(drag, {
    on: true,
    t0: performance.now(),
    inputs: 0,
    sent: 0,
    rtt: [],
    gaps: [],
    live: '?',
    last: performance.now(),
  });
  const f = (t) => {
    if (!drag.on) return;
    drag.gaps.push(t - drag.last);
    drag.last = t;
    requestAnimationFrame(f);
  };
  requestAnimationFrame(f);
}
function dragEnd(action) {
  if (!drag.on) return;
  drag.on = false;
  const ms = Math.round(performance.now() - drag.t0),
    r = drag.rtt.slice().sort((a, b) => a - b),
    g = drag.gaps;
  const avg = (a) => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : 0);
  dragRep =
    `${action} ${ms}ms inputs=${drag.inputs} sent=${drag.sent} rtt_med=${r[r.length >> 1] || 0} rtt_max=${r[r.length - 1] || 0}` +
    ` frame_avg=${avg(g)} frame_max=${Math.round(Math.max(0, ...g))} live=${drag.live}`;
  if (pendingJ && !moving) {
    const j = pendingJ;
    pendingJ = null;
    render(j);
  }
  setTimeout(poll, 50);
}
const quiet = (name, body) =>
  api('/api/action/' + name, { method: 'POST', body: JSON.stringify(body) }).catch(() => null);
function slider(el, action, key, minGap, onSet, extra = {}) {
  const st = { dragging: false, at: 0, t: 0, busy: false, again: false };
  const live = /^light\.(bright|ct|rgb)$/.test(action);
  const val = () => (el.dataset.hue ? hsvInt(+el.value) : +el.value);
  const sendLive = async () => {
    if (st.busy) {
      st.again = true;
      return;
    }
    st.busy = true;
    st.at = Date.now();
    const t0 = performance.now();
    const res = await quiet(action, { ...extra, [key]: val(), live: 1 });
    if (drag.on) {
      drag.rtt.push(Math.round(performance.now() - t0));
      drag.sent++;
      if (res) drag.live = res.live ?? 'old';
    }
    const wait = Math.max(0, 45 - (Date.now() - st.at)); // at most ~20 steps a second
    setTimeout(() => {
      st.busy = false;
      st.at = Date.now();
      if (st.again) {
        st.again = false;
        sendLive();
      }
    }, wait);
    if (!res) toast('Failed: light did not answer');
  };
  const send = () => {
    st.at = Date.now();
    act(action, { ...extra, [key]: val() });
  };
  el.addEventListener('pointerdown', () => {
    st.dragging = true;
    if (live) {
      quiet('light.live', {});
      dragStart();
    }
  });
  window.addEventListener('pointerup', () => {
    if (!st.dragging) return;
    st.dragging = false;
    clearTimeout(st.t);
    if (live) {
      sendLive();
      dragEnd(action);
      setTimeout(poll, 900);
    } else send();
  });
  el.addEventListener('input', () => {
    if (drag.on) drag.inputs++;
    onSet(+el.value);
    if (live) return sendLive();
    clearTimeout(st.t);
    if (Date.now() - st.at > minGap) send();
    else st.t = setTimeout(send, minGap);
  });
  return st;
}
const paint = (el, v, pctEl) => {
  if (el._pill) el._pill(+v);
  else el.style.setProperty('--p', v + '%');
  if (pctEl) pctEl.textContent = v + '%';
}; // _pill: the slider inside a .pill
const vols = [...$$('.vol')];
const volSt = vols.map((el) =>
  slider(el, 'volume.set', 'level', 120, (v) =>
    vols.forEach((o) => {
      o.value = v;
      paint(o, v);
      each('.volPct', (p) => (p.textContent = v + '%'));
    }),
  ),
);
const br = $('bright');
const brSt = slider(br, 'brightness.set', 'level', 400, (v) => paint(br, v, $('brPct')));
$('nl').addEventListener('click', (e) => act('nightlight', {}, e.currentTarget));

// Hold to sleep
const sl = $('sleep');
let holdT;
const cancelHold = () => {
  clearTimeout(holdT);
  sl.classList.remove('holding');
};
sl.addEventListener('pointerdown', () => {
  sl.classList.add('holding');
  holdT = setTimeout(() => {
    sl.classList.remove('holding');
    $('sleepText').textContent = 'Sleeping…';
    act('sleep', {}, sl);
    setTimeout(() => ($('sleepText').textContent = 'Hold: sleep'), 5000);
  }, 1000);
});
['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => sl.addEventListener(ev, cancelHold));

// Fullscreen
$('fs').addEventListener('click', () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen?.().catch(() => {});
});

// App and shortcut buttons, drawn once
let built = false,
  lastArt = null,
  np = null,
  npAt = 0,
  pcOnline = true,
  firstSeen = false;
const cls = (el, v, warnAt, badAt) => {
  el.classList.toggle('warn', v >= warnAt && v < badAt);
  el.classList.toggle('bad', v >= badAt);
};

function buildStatic(j) {
  each(
    '.appGrid',
    (g) =>
      (g.innerHTML = j.apps
        .map(
          (a) =>
            `<button class="btn ib" data-action="launch" data-app="${esc(a.id)}">` +
            `<img alt="" src="/api/appicon?id=${encodeURIComponent(a.id)}&t=${encodeURIComponent(token)}" onerror="this.remove()"><span>${esc(a.label)}</span></button>`,
        )
        .join('')),
  );
  windowsPlans = j.plans || [];
  built = j.apps.length > 0;
}
