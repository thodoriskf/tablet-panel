// Settings
let setInfo = null;
const SCENE_NAMES = { bright: 'Bright', relax: 'Relax', movie: 'Movie', night: 'Night' };
const WARM_ROWS = [
  ['day_k', 'Daytime'],
  ['evening_k', 'Evening'],
  ['night_k', 'Night'],
];
const saveLater = (k, fn, ms = 450) => {
  clearTimeout(saveLater[k]);
  saveLater[k] = setTimeout(fn, ms);
};
const ctRow = (label, k, attr) =>
  `<div class="lrow"><span class="k">${label}</span><input type="range" class="ct" min="1700" max="6500" step="100" value="${k}" ${attr}><span class="pct">${k}K</span></div>`;
function setDraw() {
  const a = autoSt || {},
    sc = a.scenes || SCENE_VALUES;
  $('setScenes').innerHTML = Object.keys(SCENE_NAMES)
    .map((n) => {
      const [b, k] = sc[n] || SCENE_VALUES[n];
      return `<div class="scn" data-scn="${n}"><i class="sw2"></i><b>${SCENE_NAMES[n]}</b>
      <div class="lrow"><span class="k">Brightness</span><input type="range" min="1" max="100" value="${b}" data-f="b" style="--fill:var(--accent)"><span class="pct">${b}%</span></div>
      <button class="try" data-try="${n}">Try</button>
      ${ctRow('Warmth', k, 'data-f="k"')}</div>`;
    })
    .join('');
  $$('#setScenes .scn').forEach(scnPaint);
  $('setWarm').innerHTML = WARM_ROWS.map(([key, label]) =>
    ctRow(label, a[key] || 2700, `data-warm="${key}"`),
  ).join('');
  $$('#setWarm input').forEach((el) => paint(el, kPct(+el.value)));
  $('setBed').value = a.bedtime || '23:30';
  const w = (setInfo && setInfo.weather) || lastWx || {};
  $('setPlaceNow').textContent = w.name ? `now: ${w.name}` : '';
  each('#setIdle button', (b) => b.classList.toggle('sel', +b.dataset.v === IDLE_MIN));
  each('#setPhoto button', (b) =>
    b.classList.toggle('sel', +b.dataset.v === ((setInfo && setInfo.photos_every) || 60)),
  );
  oaDraw();
  panelDraw();
}
function scnPaint(row) {
  const b = row.querySelector('[data-f="b"]'),
    k = row.querySelector('[data-f="k"]');
  paint(b, +b.value);
  b.nextElementSibling.textContent = b.value + '%';
  paint(k, kPct(+k.value));
  k.nextElementSibling.textContent = k.value + 'K';
  row.querySelector('.sw2').style.setProperty('--c', kelvinRgb(+k.value).join(', '));
  row.querySelector('.sw2').style.setProperty('--a', (+b.value / 100).toFixed(2));
  return [+b.value, +k.value];
}
async function saveScene(n, v) {
  if (autoSt && autoSt.scenes) autoSt.scenes[n] = v; // used at once by the Scenes buttons
  return quiet('light.prefs', { scenes: { [n]: v } });
}
$('setBtn').addEventListener('click', () => {
  setDraw();
  $('setModal').classList.add('show');
});
$('setTabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tab]');
  if (!b) return;
  each('#setTabs button', (x) => x.classList.toggle('sel', x === b));
  each('.set-pane', (p) => p.classList.toggle('on', p.dataset.pane === b.dataset.tab));
});
$('setScenes').addEventListener('input', (e) => {
  const row = e.target.closest('.scn');
  if (!row) return;
  const v = scnPaint(row),
    n = row.dataset.scn;
  saveLater('scn' + n, () => saveScene(n, v));
});
$('setScenes').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-try]');
  if (!b) return;
  const n = b.dataset.try;
  clearTimeout(saveLater['scn' + n]);
  await saveScene(n, scnPaint(b.closest('.scn')));
  applyScene(n);
  act('light.scene', { scene: n }, b);
});
$('setScenesReset').addEventListener('click', async () => {
  await quiet('light.prefs', { reset_scenes: true });
  if (autoSt) autoSt.scenes = JSON.parse(JSON.stringify(SCENE_VALUES));
  setDraw();
  toast('Scenes reset', true);
});
$('setWarm').addEventListener('input', (e) => {
  const el = e.target.closest('[data-warm]');
  if (!el) return;
  paint(el, kPct(+el.value));
  el.nextElementSibling.textContent = el.value + 'K';
  saveLater(el.dataset.warm, () => quiet('light.prefs', { [el.dataset.warm]: +el.value }));
});
$('setBed').addEventListener('change', () => quiet('light.prefs', { bedtime: $('setBed').value }));
async function citySearch() {
  const q = $('setCity').value.trim();
  if (q.length < 2) return;
  $('setCityRes').innerHTML = '<div class="sub">Searching…</div>';
  try {
    const r = await (
      await fetch(
        `https://geocoding-api.open-meteo.com/v1/search?count=6&language=en&name=${encodeURIComponent(q)}`,
      )
    ).json();
    $('setCityRes').innerHTML =
      (r.results || [])
        .map(
          (c) =>
            `<button data-lat="${c.latitude}" data-lon="${c.longitude}" data-name="${esc(c.name)}">${esc(c.name)}<small>${esc([c.admin1, c.country].filter(Boolean).join(', '))}</small></button>`,
        )
        .join('') || '<div class="sub">Nothing found</div>';
  } catch (e) {
    $('setCityRes').innerHTML = '<div class="sub">Search needs the internet</div>';
  }
}
$('setCityGo').addEventListener('click', citySearch);
$('setCity').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') citySearch();
});
$('setCityRes').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-lat]');
  if (!b) return;
  const weather = { name: b.dataset.name, lat: +b.dataset.lat, lon: +b.dataset.lon };
  if (await act('settings.set', { weather }, b)) {
    if (setInfo) setInfo.weather = weather;
    $('setPlaceNow').textContent = 'now: ' + weather.name;
    $('setCityRes').innerHTML = '';
    $('setCity').value = '';
    wpKey = '';
    RD.key = '';
    toast('Weather: ' + weather.name, true);
  }
});
$('setIdle').addEventListener('click', (e) => {
  const b = e.target.closest('[data-v]');
  if (!b) return;
  IDLE_MIN = +b.dataset.v;
  localStorage.setItem('deskIdleMin', IDLE_MIN);
  armIdle();
  each('#setIdle button', (x) => x.classList.toggle('sel', x === b));
});
$('setPhoto').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-v]');
  if (!b) return;
  if (await act('settings.set', { photos_every: +b.dataset.v }, b)) {
    if (setInfo) setInfo.photos_every = +b.dataset.v;
    if (photoInfo) photoInfo.every = +b.dataset.v;
    each('#setPhoto button', (x) => x.classList.toggle('sel', x === b));
  }
});

// Settings > Panel (all kept on this device)
function panelDraw() {
  each('#setTint button', (b) => b.classList.toggle('sel', b.dataset.v === TINT));
  each('#setHome button', (b) => b.classList.toggle('sel', +b.dataset.v === HOME_MIN));
  $('setAuto').classList.toggle('on', AUTO_SW);
  const SHORT = { apps: 'Top apps', hours: 'Weather', notes: 'Notifications', alerts: 'Heads-up' };
  html(
    $('setStack'),
    Object.keys(STK_NAMES)
      .map(
        (k) =>
          `<button data-k="${k}" class="${STK_ON.includes(k) ? 'sel' : ''}">${SHORT[k]}</button>`,
      )
      .join(''),
  );
}
$('setTint').addEventListener('click', (e) => {
  const b = e.target.closest('[data-v]');
  if (!b) return;
  TINT = b.dataset.v;
  localStorage.setItem('tint', TINT);
  applyTint();
  panelDraw();
});
$('setHome').addEventListener('click', (e) => {
  const b = e.target.closest('[data-v]');
  if (!b) return;
  HOME_MIN = +b.dataset.v;
  localStorage.setItem('homeMin', HOME_MIN);
  armIdle();
  panelDraw();
});
$('setAuto').addEventListener('click', () => {
  AUTO_SW = !AUTO_SW;
  localStorage.setItem('autoSwitch', AUTO_SW ? '1' : '0');
  if (!AUTO_SW) {
    sgEnd();
    sg.queue = null;
  }
  panelDraw();
});
$('setStack').addEventListener('click', (e) => {
  const b = e.target.closest('[data-k]');
  if (!b) return;
  const k = b.dataset.k,
    on = STK_ON.includes(k);
  if (on && STK_ON.length === 1) return toast('Keep at least one');
  STK_ON = on
    ? STK_ON.filter((x) => x !== k)
    : Object.keys(STK_NAMES).filter((x) => x === k || STK_ON.includes(x));
  localStorage.setItem('stackSlides', JSON.stringify(STK_ON));
  panelDraw();
  stkShow(STK_ON.includes(stk.cur) ? stk.cur : STK_ON[0]);
});
$('setPages').addEventListener('click', () => {
  $('setModal').classList.remove('show');
  ovwOpen(true);
});

// Settings > Tablet: the Android app's sensors (window.PanelApp v2+). Hidden in a plain browser.
const APP = window.PanelApp && typeof PanelApp.status === 'function' ? PanelApp : null;
const SN_DEF = {
  wake: true,
  awake: 'none',
  auto: true,
  lo: 0.1,
  hi: 0.8,
  night: 0.15,
  cam: false,
  camDist: 'medium',
};
let SN = SN_DEF;
try {
  SN = Object.assign({}, SN_DEF, JSON.parse(localStorage.getItem('tabletSens') || '{}'));
} catch (e) {}
const snPush = () => {
  try {
    APP.configure(
      JSON.stringify({
        auto: SN.auto,
        lo: SN.lo,
        hi: SN.hi,
        night: SN.night,
        cam: SN.cam,
        camDist: SN.camDist,
      }),
    );
  } catch (e) {}
};
const snSave = () => {
  localStorage.setItem('tabletSens', JSON.stringify(SN));
  snPush();
  snDraw();
};
// night = bedtime until sunrise (same rule as the standby's night look)
function nightNow() {
  const sun = deskWx && deskWx.sun && deskWx.sun[0];
  const d = new Date(),
    n = d.getHours() * 60 + d.getMinutes(),
    R = sun ? hm(sun[0]) : 450;
  const [bh, bm] = String((deskAuto && deskAuto.bedtime) || '23:30')
      .split(':')
      .map(Number),
    bed = bh * 60 + (bm || 0);
  return bed > R ? n >= bed || n < R : n >= bed && n < R;
}
function snDraw() {
  $('snWake').classList.toggle('on', SN.wake);
  $('snAuto').classList.toggle('on', SN.auto);
  $('snCam').classList.toggle('on', SN.cam);
  [
    ['snAwake', 'awake'],
    ['snLo', 'lo'],
    ['snHi', 'hi'],
    ['snNight', 'night'],
    ['snCamDist', 'camDist'],
  ].forEach(([id, k]) =>
    each(`#${id} button`, (b) => b.classList.toggle('sel', b.dataset.v === String(SN[k]))),
  );
}
function snNow() {
  let s = {};
  try {
    s = JSON.parse(APP.status());
  } catch (e) {}
  $('snNow').textContent =
    (s.light ? `room ${s.lux} lux` : 'no light sensor') +
    ` · screen ${s.bright >= 0 ? s.bright + '%' : 'system'}` +
    (s.night ? ' · night' : '') +
    (s.near ? ' · hand over the sensor' : '') +
    (SN.cam && s.cam ? ` · camera ${s.cam === 'on' ? 'motion ' + s.motion + '%' : s.cam}` : '');
}
if (APP) {
  $('setTabTablet').hidden = false;
  snPush();
  snDraw();
  let wasNight = null;
  const nightTick = () => {
    const n = nightNow();
    if (n !== wasNight) {
      wasNight = n;
      try {
        APP.setNight(n);
      } catch (e) {}
    }
  };
  nightTick();
  setInterval(nightTick, 30000);
  setInterval(() => {
    if ($('setModal').classList.contains('show')) snNow();
  }, 700);
  $('snWake').addEventListener('click', () => {
    SN.wake = !SN.wake;
    snSave();
  });
  $('snAuto').addEventListener('click', () => {
    SN.auto = !SN.auto;
    snSave();
  });
  $('snCam').addEventListener('click', () => {
    SN.cam = !SN.cam;
    snSave();
  });
  [
    ['snAwake', 'awake', String],
    ['snLo', 'lo', Number],
    ['snHi', 'hi', Number],
    ['snNight', 'night', Number],
    ['snCamDist', 'camDist', String],
  ].forEach(([id, k, cast]) =>
    $(id).addEventListener('click', (e) => {
      const b = e.target.closest('[data-v]');
      if (b) {
        SN[k] = cast(b.dataset.v);
        snSave();
      }
    }),
  );
}
// the app calls this on a wave over the proximity sensor
window.onPanelWave = () => {
  if (desk.classList.contains('show')) {
    if (SN.wake) {
      desk.classList.remove('show');
      armIdle();
    }
    return;
  }
  if (document.querySelector('.modal.show, .ovw.show')) return;
  armIdle();
  if (SN.awake === 'lights') {
    const l = ((lastJ && lastJ.stats && lastJ.stats.lights) || []).filter((b) => b.online);
    const btn = document.querySelector(l.some((b) => b.on) ? '.alloff' : '.allon');
    if (btn) btn.click(); // the same path as tapping All on / All off (instant feedback)
    toast(l.some((b) => b.on) ? 'Lights off' : 'Lights on', true);
  } else if (SN.awake === 'page') goto((page + 1) % PAGES.length);
};
