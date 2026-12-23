// Lights
const BULB_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.6.5 1 1.2 1 2V16h5.2v-.2c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z"/></svg>';
const COLORS = [
  '#ff2a2a',
  '#ff7a00',
  '#ffd400',
  '#3ddc52',
  '#00c8ff',
  '#2a5bff',
  '#8a2be2',
  '#ff3fa4',
];
const hex2int = (h) => parseInt(h.slice(1), 16);
$('allColors').innerHTML = COLORS.map(
  (c) =>
    `<button data-action="light.rgb" data-ip="all" data-rgb="${hex2int(c)}" style="background:${c}" aria-label="${c}"></button>`,
).join('');
const allBr = $('allBright');
const allBrSt = slider(
  allBr,
  'light.bright',
  'level',
  700,
  (v) => paint(allBr, v, $('allBrightPct')),
  { ip: 'all' },
);
const bulbSt = {}; // ip -> {bright, ct, hue} slider states
const lightHold = {}; // ip -> what was just asked of it (see holdLight)
const kPct = (k) => ((k - 1700) / (6500 - 1700)) * 100;
const hsvInt = (h) => {
  const f = (n) => {
    const k = (n + h / 60) % 6;
    return Math.round(255 * (1 - Math.max(0, Math.min(k, 4 - k, 1))));
  };
  return (f(5) << 16) | (f(3) << 8) | f(1);
};
function rgbHue(v) {
  const r = ((v >> 16) & 255) / 255,
    g = ((v >> 8) & 255) / 255,
    b = (v & 255) / 255,
    mx = Math.max(r, g, b),
    mn = Math.min(r, g, b),
    d = mx - mn;
  if (d < 0.08) return null;
  const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return Math.round((h * 60 + 360) % 360);
}
function kelvinRgb(k) {
  // approximate colour of white light, for the card tint
  const t = k / 100;
  const r = t <= 66 ? 255 : 329.7 * Math.pow(t - 60, -0.1332);
  const g = t <= 66 ? 99.47 * Math.log(t) - 161.1 : 288.1 * Math.pow(t - 60, -0.0755);
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5 * Math.log(t - 10) - 305;
  return [r, g, b].map((x) => Math.round(Math.max(0, Math.min(255, x))));
}
function hueSlider(el, ip, pctEl) {
  const st = slider(el, 'light.rgb', 'rgb', 350, () => {}, { ip });
  el.addEventListener('input', () => {
    el.style.setProperty('--thumb', '#' + hsvInt(+el.value).toString(16).padStart(6, '0'));
  });
  // the slider sends the hue number; convert it to a colour on the way out
  el.dataset.hue = '1';
  return st;
}

// scenes show at once (same values as SCENES in yeelight.py), and the sliders stop waiting out their 3 s guard
const SCENE_VALUES = {
  bright: [100, 5000],
  relax: [60, 2700],
  movie: [15, 2200],
  night: [1, 1700],
};
function applyScene(name) {
  const v = ((autoSt && autoSt.scenes) || SCENE_VALUES)[name]; // Settings can override the defaults
  if (!v) return;
  $$('[data-bulb]').forEach((card) => {
    const st = bulbSt[card.dataset.bulb],
      f = (n) => card.querySelector(`[data-f="${n}"]`);
    if (!st || card.classList.contains('offline')) return;
    // hold these values over a poll that's already on its way
    Object.values(st).forEach((s) => (s.at = Date.now()));
    f('bright').value = v[0];
    paint(f('bright'), v[0], f('brightPct'));
    f('ct').value = v[1];
    paint(f('ct'), kPct(v[1]));
    f('ctPct').textContent = v[1] + 'K';
    if (f('huePct')) f('huePct').textContent = '–';
    card.classList.remove('off');
    card.classList.add('lit');
    card.querySelector('.sw').classList.add('on');
    card.style.setProperty('--lc', kelvinRgb(v[1]).join(', '));
    card.style.setProperty('--lb', (0.3 + (v[0] / 100) * 0.7).toFixed(2));
    powerHold[card.dataset.bulb] = { on: true, until: Date.now() + 4000 };
  });
  allBrSt.at = Date.now();
  allBr.value = v[0];
  paint(allBr, v[0], $('allBrightPct'));
  holdLight(lightIps('all'), { on: true, mode: 2, bright: v[0], ct: v[1] });
  lightsNow();
}
// optimistic power: flip the switch on tap, not when the next poll confirms it
const powerHold = {};
function tapPower(ips, on) {
  // on: true/false, or null = toggle
  const prev = {};
  ips.forEach((ip) => {
    const card = $('bulbs').querySelector(`[data-bulb="${CSS.escape(ip)}"]`);
    if (!card || card.classList.contains('offline')) return;
    const now = card.querySelector('.sw').classList.contains('on');
    const want = on == null ? !now : on;
    prev[ip] = now;
    powerHold[ip] = { on: want, until: Date.now() + 4000 };
    card.querySelector('.sw').classList.toggle('on', want);
    card.classList.toggle('off', !want);
    card.classList.toggle('lit', want);
    if (want && !now) card.style.setProperty('--lb', 0.7);
    holdLight([ip], { on: want });
  });
  lightsNow();
  return () =>
    Object.entries(prev).forEach(([ip, was]) => {
      // undo if the command failed
      delete powerHold[ip];
      delete lightHold[ip];
      const card = $('bulbs').querySelector(`[data-bulb="${CSS.escape(ip)}"]`);
      if (card) {
        card.querySelector('.sw').classList.toggle('on', was);
        card.classList.toggle('off', !was);
        card.classList.toggle('lit', was);
      }
    });
}

function renderLights(list) {
  if (list == null) return; // not loaded yet: keep what is shown
  list = heldLights(list);
  galDraw(list);
  const key = JSON.stringify(list.map((b) => [b.ip, b.name, b.color, b.online]));
  const box = $('bulbs');
  if (box.dataset.k !== key) {
    box.dataset.k = key;
    box.innerHTML = list.length
      ? list
          .map(
            (b) => `
      <div class="card bulb${b.online ? '' : ' offline'}" data-bulb="${esc(b.ip)}">
        <div class="top2">
          <button class="bshape" data-action="light.toggle" data-ip="${esc(b.ip)}" aria-label="Power">${BULB_SVG}</button>
          <div class="bname"><h3 class="ellip">${esc(b.name)}</h3><div class="sub ellip" data-f="status">${b.online ? '' : 'not responding'}</div></div>
          <span class="bpct" data-f="brightPct">–</span>
          <button class="sw" data-action="light.toggle" data-ip="${esc(b.ip)}" aria-label="Power"></button></div>
        <div class="zones">${[
          ['all', 'Whole'],
          ['left', 'Left'],
          ['right', 'Right'],
          ['top', 'Top'],
          ['bottom', 'Bottom'],
        ]
          .map(([z, n]) => `<button data-zone="${z}" data-ip="${esc(b.ip)}">${n}</button>`)
          .join('')}</div>
        <div class="lrow bigsl"><input type="range" data-f="bright" min="1" max="100" value="50" aria-label="Brightness"></div>
        <div class="lrow duo">
          <div><span class="k">Warmth <b data-f="ctPct">–</b></span><input type="range" class="ct" data-f="ct" min="1700" max="6500" step="100" value="4000"></div>
          ${b.color ? `<div><span class="k">Color <b data-f="huePct"></b></span><input type="range" class="hue" data-f="hue" min="0" max="359" value="30"></div>` : ''}
        </div>
      </div>`,
          )
          .join('')
      : '<div class="card"><div class="note">No lights configured. Add them under <b>xiaomi_lights</b> in config.json.</div></div>';
    list.forEach((b) => {
      const card = box.querySelector(`[data-bulb="${CSS.escape(b.ip)}"]`);
      const f = (n) => card.querySelector(`[data-f="${n}"]`);
      bulbSt[b.ip] = {
        bright: slider(
          f('bright'),
          'light.bright',
          'level',
          700,
          (v) => paint(f('bright'), v, f('brightPct')),
          { ip: b.ip },
        ),
        ct: slider(
          f('ct'),
          'light.ct',
          'k',
          700,
          (v) => {
            paint(f('ct'), kPct(v));
            f('ctPct').textContent = v + 'K';
          },
          { ip: b.ip },
        ),
      };
      if (f('hue')) bulbSt[b.ip].hue = hueSlider(f('hue'), b.ip, f('huePct'));
    });
  }
  let onCount = 0,
    brSum = 0;
  list.forEach((b) => {
    const card = box.querySelector(`[data-bulb="${CSS.escape(b.ip)}"]`);
    if (!card || !b.online) return;
    const f = (n) => card.querySelector(`[data-f="${n}"]`),
      st = bulbSt[b.ip];
    const hold = powerHold[b.ip]; // just tapped: show the tapped state until the bulb agrees
    if (hold && (b.on === hold.on || Date.now() > hold.until)) delete powerHold[b.ip];
    else if (hold) b = { ...b, on: hold.on };
    card.classList.toggle('off', !b.on);
    card.querySelector('.sw').classList.toggle('on', !!b.on);
    const lc =
      b.mode === 1
        ? [(b.rgb >> 16) & 255, (b.rgb >> 8) & 255, b.rgb & 255]
        : kelvinRgb(b.ct || 2700);
    card.style.setProperty('--lc', lc.join(', '));
    // glow follows brightness
    card.style.setProperty('--lb', b.on ? (0.3 + ((b.bright || 0) / 100) * 0.7).toFixed(2) : 0);
    card.classList.toggle('lit', !!b.on);
    // while a sync mode drives the bulbs, the sliders would jump around: lock them and say why
    const a = autoSt || {},
      syncing = a.screen_sync || a.music_sync,
      zone = (a.zones || {})[b.ip] || 'all';
    card.classList.toggle('locked', !!syncing);
    card.classList.toggle('zoned', !!a.screen_sync);
    card
      .querySelectorAll('.zones button')
      .forEach((z) => z.classList.toggle('sel', z.dataset.zone === zone));
    f('status').textContent = a.screen_sync
      ? `Following the screen · ${{ all: 'whole screen', left: 'left side', right: 'right side', top: 'top', bottom: 'bottom' }[zone]}`
      : a.music_sync
        ? 'Moving with the music'
        : !b.on
          ? 'Off'
          : b.mode === 1
            ? 'Color'
            : `White · ${b.ct}K`;
    if (syncing) {
      if (b.on) {
        onCount++;
        brSum += b.bright;
      }
      return;
    }
    if (st.hue && !st.hue.dragging && Date.now() - st.hue.at > 3000) {
      const h = b.mode === 1 ? rgbHue(b.rgb) : null;
      if (h != null) {
        f('hue').value = h;
      }
      f('huePct').textContent = h != null ? '' : '–';
    }
    if (!st.bright.dragging && Date.now() - st.bright.at > 3000) {
      f('bright').value = b.bright;
      paint(f('bright'), b.bright, f('brightPct'));
    }
    if (!st.ct.dragging && Date.now() - st.ct.at > 3000 && b.ct) {
      f('ct').value = b.ct;
      paint(f('ct'), kPct(b.ct));
      f('ctPct').textContent = b.mode === 2 ? b.ct + 'K' : '–';
    }
    if (b.on) {
      onCount++;
      brSum += b.bright;
    }
  });
  if (!allBrSt.dragging && Date.now() - allBrSt.at > 3000 && onCount) {
    const v = Math.round(brSum / onCount);
    allBr.value = v;
    paint(allBr, v, $('allBrightPct'));
  }
}

// Automation switches
let autoSt = {};
document.querySelectorAll('.seg.sync button').forEach((b) =>
  b.addEventListener('click', async () => {
    const want = b.dataset.sync,
      a = autoSt;
    if (want === 'screen') await act('light.sync', { on: true }, b);
    else if (want === 'music') await act('light.music', { on: true }, b);
    else await act(a.music_sync ? 'light.music' : 'light.sync', { on: false }, b);
  }),
);
document
  .querySelectorAll('#intensity button')
  .forEach((b) =>
    b.addEventListener('click', () => act('light.mode', { mode: b.dataset.mode }, b)),
  );
document.addEventListener('click', (e) => {
  const z = e.target.closest('[data-zone]');
  if (z) act('light.zone', { ip: z.dataset.ip, zone: z.dataset.zone }, z);
});
document.querySelectorAll('[data-sleep]').forEach((b) =>
  b.addEventListener('click', async () => {
    const m = +b.dataset.sleep;
    if (m && (autoSt.screen_sync || autoSt.music_sync))
      await act(autoSt.music_sync ? 'light.music' : 'light.sync', { on: false });
    await act('light.sleep', { ip: 'all', minutes: m }, b);
  }),
);
$('swWake').addEventListener('click', (e) =>
  act(
    'light.wake',
    { on: !(autoSt.wake && autoSt.wake.on), time: $('wakeTime').value },
    e.currentTarget,
  ),
);
$('wakeTime').addEventListener('change', () => act('light.wake', { time: $('wakeTime').value }));
$('swWarm').addEventListener('click', (e) =>
  act('light.warmth', { on: !autoSt.warmth }, e.currentTarget),
);
const syncMax = $('syncMax');
const syncMaxSt = slider(syncMax, 'light.syncmax', 'level', 300, (v) =>
  paint(syncMax, v, $('syncMaxPct')),
);
function renderAuto(a) {
  if (!a) return;
  autoSt = a;
  if (a.scenes)
    each('.scenes [data-scene], #dashGal [data-scene]', (b) => {
      // scene buttons show their real values
      const v = a.scenes[b.dataset.scene],
        sm = b.querySelector('small');
      if (v && sm) sm.textContent = `${v[0]}% · ${v[1]}K`;
    });
  if (!syncMaxSt.dragging && Date.now() - syncMaxSt.at > 2000) {
    syncMax.value = a.sync_max ?? 60;
    paint(syncMax, syncMax.value, $('syncMaxPct'));
  }
  const mode = a.screen_sync ? 'screen' : a.music_sync ? 'music' : 'off';
  document
    .querySelectorAll('.seg.sync button')
    .forEach((b) => b.classList.toggle('sel', b.dataset.sync === mode));
  document
    .querySelectorAll('#intensity button')
    .forEach((b) => b.classList.toggle('sel', b.dataset.mode === (a.sync_mode || 'moderate')));
  const speed = a.fast ? '' : ' · slow link (bulbs not in fast mode)';
  $('syncNote').textContent =
    mode === 'screen'
      ? "Pick each light's part of the screen on its card" + speed
      : mode === 'music'
        ? 'Colours come from the album cover' + speed
        : '';
  $('syncNote').style.display = mode === 'off' ? 'none' : '';
  $('swWarm').classList.toggle('on', a.warmth);
  $('warmNote').textContent = a.warmth
    ? `Now ${a.target_k}K · warmer after sunset` + (mode !== 'off' ? ' (paused during sync)' : '')
    : 'Warmer after sunset, like Night light';
  const left = a.sleep_left || 0;
  $('sleepCancel').style.display = left ? '' : 'none';
  $('sleepNote').textContent = left ? `Off in ${Math.ceil(left / 60)}m` : 'Fade off';
  const w = a.wake || {};
  $('swWake').classList.toggle('on', !!w.on);
  if (document.activeElement !== $('wakeTime') && w.time) $('wakeTime').value = w.time;
  if (w.time) {
    const [hh, mm] = w.time.split(':').map(Number),
      st = new Date(2000, 0, 1, hh, mm - (w.mins || 30));
    $('wakeNote').textContent = w.on
      ? `Sunrise from ${st.toTimeString().slice(0, 5)}, full light at ${w.time}`
      : `A ${w.mins || 30}-minute sunrise before your alarm`;
  }
}
