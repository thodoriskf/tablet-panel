function deskSky() {
  const sun = deskWx && deskWx.sun && deskWx.sun[0],
    n = nowMin(),
    R = sun ? hm(sun[0]) : 450,
    bed = bedMin();
  // night mode: from bedtime until sunrise, everything dimmer and warmer
  desk.classList.toggle('night', bed > R ? n >= bed || n < R : n >= bed && n < R);
  if (desk.classList.contains('show') && FC.cur === 'clock') {
    SKD = SKD || Sky($('dkSky'), true);
    SKD.set();
    skyKick();
  }
}
function deskWeather(w) {
  if (!w) return;
  deskWx = w;
  const hrs = w.hours || [];
  html(
    $('dkHours'),
    hrs
      .filter((_, i) => i % 2 === 0)
      .slice(0, 7)
      .map((h, i) => {
        const x = wx(h.code, h.day);
        return `<div>${i === 0 ? 'Now' : h.time.slice(11, 13)}<i>${x.icon}</i><b>${Math.round(h.temp)}°</b><small>${h.rain >= 20 ? h.rain + '%' : ''}</small></div>`;
      })
      .join(''),
  );
  const sun = w.sun || [],
    n = nowMin();
  if (sun[0]) {
    const [r, s] = sun[0],
      len = hm(s) - hm(r);
    const tomorrow = n > hm(s) && sun[1];
    html(
      $('dkSun'),
      tomorrow
        ? `<span>${MI.sunrise} Sunrise <b>${sun[1][0].slice(11, 16)}</b></span><span>${MI.sunset} Sunset <b>${sun[1][1].slice(11, 16)}</b></span>`
        : `<span>${MI.sunrise} <b>${r.slice(11, 16)}</b></span><span>${MI.sunset} <b>${s.slice(11, 16)}</b></span><span>${Math.floor(len / 60)}h ${len % 60}m of daylight</span>`,
    );
  }
  const now = wx(w.code, w.day),
    d = wxData(),
    D = d && d.D[0];
  cards('.dkW', (e) =>
    html(
      e,
      `${now.icon}<span>${Math.round(w.temp)}°</span>${D ? `<small>${now.text}<br>H:${Math.round(D.max)}° L:${Math.round(D.min)}°</small>` : ''}`,
    ),
  );
  if (d)
    html(
      $('wxDays'),
      d.D.slice(0, 3)
        .map((D, i) => {
          // today: only what is left of it
          const s = daySum(d, D),
            x = wx(s.code, s.day);
          return `<div>${dayName(D.date, i)}<b>${x.icon} ${Math.round(D.max)}°</b>${Math.round(D.min)}° ${lineIcon('drop')}${s.rain}%</div>`;
        })
        .join(''),
    );
  deskSky();
  deskWords();
}
const dayName = (date, i, long) =>
  i === 0
    ? 'Today'
    : new Date(date + 'T12:00').toLocaleDateString([], { weekday: long ? 'long' : 'short' });

// morning: what to wear today. From 90 minutes before bedtime: the wake light and tomorrow.
function moment() {
  const n = nowMin(),
    d = wxData(),
    bed = bedMin(),
    from = (bed - 90 + 1440) % 1440,
    a = deskAuto || {};
  if (n >= 300 && n < 660) {
    const t = d && dayAdvice(d, d.day, 'Today', Math.max(8, Math.floor(n / 60)));
    return t && { b: `${t.say} ${t.wear}`, s: t.more };
  }
  if (from > 300 ? n >= from || n < 300 : n >= from && n < 300) {
    const t =
      d && dayAdvice(d, n < 300 ? d.day : (d.D[1] || {}).date, n < 300 ? 'Today' : 'Tomorrow');
    if (a.wake && a.wake.on) {
      const [h, m] = String(a.wake.time).split(':').map(Number),
        left = (h * 60 + m - n + 1440) % 1440;
      return {
        b: `Wake light ${a.wake.time}, ${Math.floor(left / 60)} h ${left % 60} min left`,
        s: t ? `${t.say} ${t.wear}` : '',
      };
    }
    return t && { b: t.say, s: `${t.wear} ${t.more}` };
  }
  return null;
}
// everything worth saying right now, most important first. Several important ones take turns; otherwise one line, or none.
let deskS = null,
  deskOff = false,
  lineAt = 0,
  lineI = 0,
  lineCls = '';
function lineItems() {
  const s = deskS || {},
    a = deskAuto || {},
    d = wxData(),
    out = [],
    add = (p, t, cls) => out.push({ p, t, cls }),
    sec = Date.now() / 1000;
  deskAlerts.forEach((al) =>
    add(
      al.level === 'warn' ? 100 : 60,
      `${alertIcon(al)} ${esc(al.text)}`,
      al.level === 'warn' ? 'warn' : '',
    ),
  );
  const un = notes.filter((n) => n.time > lastSeen),
    fresh = un[0] && sec - un[0].time < 3600 ? un[0] : null;
  if (fresh)
    add(
      90,
      `${lineIcon('chat')} ${esc(fresh.title || fresh.app)} <small>${esc(fresh.title ? fresh.app + ' · ' : '')}${agoText(fresh.time)}${un.length > 1 ? ` · ${un.length} unread` : ''}</small>`,
    );
  else if (un.length) add(40, `${lineIcon('chat')} ${un.length} unread notification${un.length > 1 ? 's' : ''}`);
  if (a.sleep_left > 0) add(85, `${lineIcon('moon')} Lights off in ${Math.ceil(a.sleep_left / 60)} min`);
  const ev =
    s.calendar &&
    s.calendar.configured &&
    (s.calendar.events || []).find((e) => !e.all_day && e.end > sec);
  if (ev && ev.start - sec < 3 * 3600)
    add(80, `${lineIcon('calendar')} ${esc(ev.title)} <small>${ev.start <= sec ? 'now' : 'at ' + evWhen(ev)}</small>`);
  if (d && !deskAlerts.some((al) => String(al.id).startsWith('rain-'))) {
    const hs = d.H.slice(d.i, d.i + 9),
      r = rainSpan(hs),
      rc = r ? (hs.find((h) => h.t === r.from) || {}).code : 0,
      W = rc >= 95 ? 'Thunderstorm' : isSnow(rc) ? 'Snow' : 'Rain',
      ic = rc >= 95 ? MI.thunderstorms : isSnow(rc) ? MI.snow : MI.rainy;
    if (r) {
      const k = hs.findIndex((h) => h.t === r.from);
      if (k === 0)
        add(
          55,
          `${ic} ${W}${r.gap ? ' on and off' : ''} ${r.to ? 'until ' + hh(r.to) : 'for hours'}`,
        );
      else add(k <= 3 ? 70 : 50, `${ic} ${W} around ${hh(r.from)}`);
    }
    const g = Math.max(...hs.slice(0, 6).map((h) => h.gust || 0)),
      h0 = hs[0] || {};
    if (g >= 50) add(48, `${lineIcon('wind')} Strong wind, gusts ${Math.round(g)} km/h`);
    if ((h0.dust || 0) >= 60) add(46, `${lineIcon('wind')} Desert dust in the air`);
    else if ((h0.aqi || 0) > 80) add(35, `${lineIcon('wind')} Very poor air right now`);
    const uv = Math.max(...hs.slice(0, 4).map((h) => h.uv || 0));
    if (uv >= 6) add(36, `${lineIcon('sun')} Strong sun, UV ${Math.round(uv)}`);
  }
  if (!deskOff && s.battery && !s.battery.plugged)
    add(
      s.battery.percent < 40 ? 75 : 30,
      `${lineIcon('battery')} Laptop ${Math.round(s.battery.percent)}%, not charging`,
    );
  if (a.screen_sync || a.music_sync)
    add(20, `${lineIcon('sync')} Lights follow the ${a.screen_sync ? 'screen' : 'music'}`);
  const on = (s.lights || []).filter((b) => b.online && b.on);
  if (on.length)
    add(
      10,
      `${lineIcon('bulb')} ${on.length > 2 ? on.length + ' lights' : on.map((b) => esc(b.name)).join(' & ')} on`,
    );
  return out.sort((x, y) => y.p - x.p);
}
const agoText = (t) => {
  const m = Math.max(0, Math.round((Date.now() / 1000 - t) / 60));
  return m < 1 ? 'just now' : `${m} min ago`;
};
function deskWords() {
  if (!desk.classList.contains('show')) return;
  const m = moment(),
    all = lineItems();
  // these two faces have no room for the big sentence
  if (m && (FC.cur === 'music' || FC.cur === 'game')) all.unshift({ p: 65, t: esc(m.b) });
  const top = all.filter((x) => x.p >= 45),
    use = top.length ? top : all.slice(0, 1);
  if (Date.now() - lineAt > 9000) {
    lineAt = Date.now();
    lineI++;
  }
  const it = use.length ? use[lineI % use.length] : null;
  cards('.dk-line', (e) => {
    html(e, it ? it.t : '');
    e.classList.toggle('warn', !!(it && it.cls));
  });
  cards('.dk-say', (e) =>
    html(e, m ? `<b>${esc(m.b)}</b>${m.s ? `<span>${esc(m.s)}</span>` : ''}` : ''),
  );
}

// Faces. Resting: the photos or the clock, whichever was picked last. A song brings the music face, a game the game face.
const FACES = ['photo', 'music', 'clock', 'game'];
const FC = {
  cur: '',
  pick: null,
  sit: '',
  rest: localStorage.getItem('deskFace') === 'clock' ? 'clock' : 'photo',
  heard: 0,
  game: null,
  gameAt: 0,
};
const faceOk = (f) =>
  f === 'clock' ||
  (f === 'photo'
    ? !(photoInfo && photoInfo.count === 0) && photoFail < 2
    : f === 'music'
      ? !!(np && np.title)
      : !!FC.game);
function faceWant() {
  if (np && np.playing) FC.heard = Date.now();
  // a short pause keeps the music face
  const sit = FC.game ? 'game' : np && np.title && Date.now() - FC.heard < 90000 ? 'music' : 'rest';
  if (sit !== FC.sit) {
    FC.sit = sit;
    FC.pick = null;
  }
  let f = FC.pick || (sit === 'rest' ? FC.rest : sit);
  return faceOk(f) ? f : faceOk(FC.rest) ? FC.rest : 'clock';
}
function faceShow(dir = 0) {
  const f = faceWant();
  if (f !== FC.cur) {
    FC.cur = f;
    cards('[data-f]', (e) => e.classList.toggle('on', e.dataset.f === f));
    const el = desk.querySelector('.fc.on');
    if (dir && el)
      el.animate([{ transform: `translate3d(${dir * 90}px,0,0)` }, { transform: 'none' }], {
        duration: 460,
        easing: 'cubic-bezier(.2,.8,.2,1)',
      });
    if (f === 'photo') photoTick();
    if (f === 'clock') deskSky();
    if (f === 'game') gameDraw();
    LYR.id_ = LYR.id3 = -2;
    lyrTick();
    vizSync();
  }
  const ok = FACES.filter(faceOk);
  html(
    $('dkDots'),
    ok.length > 1 ? ok.map((x) => `<i${x === f ? ' class="on"' : ''}></i>`).join('') : '',
  );
}
function faceSwipe(dir) {
  // dir 1: the next face to the right
  const ok = FACES.filter(faceOk),
    f = ok[(ok.indexOf(FC.cur) + dir + ok.length) % ok.length];
  if (!f || f === FC.cur) return;
  FC.pick = f;
  if (f === 'photo' || f === 'clock') {
    FC.rest = f;
    localStorage.setItem('deskFace', f);
  }
  faceShow(dir);
}

function gameDraw() {
  const g = FC.game,
    s = deskS;
  if (!g || !s || !s.cpu) return;
  const x = s.sensors || {},
    steam = s.steam && s.steam.now, // knows the game's real name and when it started
    mins = Math.floor(steam ? steam.secs / 60 : (Date.now() - FC.gameAt) / 60000),
    lvl = (v, a, b) => (v >= b ? ' bad' : v >= a ? ' warn' : '');
  $('fgApp').textContent = (steam && steam.name) || g.app || 'Game';
  $('fgFor').textContent =
    mins < 1
      ? 'just started'
      : `playing for ${mins >= 60 ? Math.floor(mins / 60) + ' h ' : ''}${mins % 60} min`;
  $('fgFps').textContent = Math.round(g.fps);
  html(
    $('fgSub'),
    `1% low <b>${g.low1 ? Math.round(g.low1) : '–'}</b> · frame time <b>${g.frametime ? g.frametime.toFixed(1) : '–'} ms</b>`,
  );
  spark($('fgSpark'), hist.fps, Math.max(...hist.fps, 60) * 1.1);
  const tile = (k, v, u, pct, c = '') =>
    `<div class="fg-t${c}"><span>${k}</span><b>${v}<small>${u}</small></b><div class="dk-bar"><i style="transform:translateX(${Math.round(Math.max(0, Math.min(100, pct))) - 100}%)"></i></div></div>`;
  const G = s.gpu,
    ct = x.cpu_temp;
  html(
    $('fgTiles'),
    (G ? tile(`GPU · ${G.load}%`, G.temp, '°C', G.load, lvl(G.temp, 80, 87)) : '') +
      tile(
        `CPU · ${Math.round(s.cpu.load)}%`,
        ct != null ? Math.round(ct) : Math.round(s.cpu.load),
        ct != null ? '°C' : '%',
        s.cpu.load,
        ct != null ? lvl(ct, 85, 95) : '',
      ) +
      (G && G.vram_total
        ? tile(
            'Video memory',
            (G.vram_used / 1073741824).toFixed(1),
            'GB',
            (G.vram_used / G.vram_total) * 100,
          )
        : '') +
      tile('Memory', (s.ram.used / 1073741824).toFixed(1), 'GB', (s.ram.used / s.ram.total) * 100),
  );
  $('fgNp').textContent =
    np && np.title && np.playing ? `♪ ${np.title}${np.artist ? ' · ' + np.artist : ''}` : '';
}

function renderDesk(s, pcOff) {
  deskAuto = s.lights_auto || deskAuto;
  deskS = s;
  deskOff = pcOff;
  if (s.alerts) {
    deskAlerts = s.alerts;
    renderAlerts(s.alerts);
  } else if (pcOff) deskAlerts = [];
  if (s.photos) photoInfo = s.photos;
  const m = pcOff ? null : s.media,
    fps = !pcOff && s.sensors && s.sensors.running ? s.sensors.fps : null;
  if (fps && fps.fps) {
    if (!FC.game || FC.game.app !== fps.app) FC.gameAt = Date.now();
    FC.game = fps;
    FC.gameSeen = Date.now();
    // a loading screen isn't the end
  } else if (FC.game && Date.now() - FC.gameSeen > 20000) FC.game = null;
  $('dkNpCard').classList.toggle('on', !!(m && m.title));
  if (m && m.title) {
    const who = [m.artist, m.app].filter(Boolean).join(' · ') + (m.playing ? '' : ' · paused');
    mq($('dkNpTitle'), m.title);
    mq($('dkNpWho'), who);
    $('fmT').textContent = m.title;
    $('fmW').textContent =
      [m.artist, m.album].filter(Boolean).join(' · ') + (m.playing ? '' : ' · paused');
  }
  const c = m && m.accent ? parseInt(m.accent.slice(1), 16) : null;
  if (c != null) {
    const v = `${(c >> 16) & 255}, ${(c >> 8) & 255}, ${c & 255}`;
    if (desk.style.getPropertyValue('--acc') !== v) desk.style.setProperty('--acc', v);
  }
  if (desk.classList.contains('show')) {
    if (!FC.drag) faceShow();
    deskWords();
    if (FC.cur === 'game') gameDraw();
  }
}
// Alerts: toast each new one once (also over the standby); the standby's line shows them too
let deskAlerts = [];
const alertSeen = new Set(JSON.parse(localStorage.getItem('alertSeen') || '[]'));
function renderAlerts(list) {
  const fresh = list.filter((al) => !alertSeen.has(al.id));
  if (!fresh.length) return;
  fresh.forEach((al) => alertSeen.add(al.id));
  localStorage.setItem('alertSeen', JSON.stringify([...alertSeen].slice(-80)));
  const al = fresh[0];
  toast(al.text, al.level !== 'warn');
  stkAttention('alerts'); // the smart stack turns to it
  if (fresh.some((a) => String(a.id).startsWith('rain-'))) suggest('weather', 'Rain on the way');
}

// Photo face: a new picture every N seconds, crossfaded. Portraits are shown in pairs; one that has to wait for a
// partner stays in the queue, so none is skipped.
let photoInfo = null,
  photoN = +localStorage.getItem('photoN') || 0,
  photoAt = 0,
  photoFail = 0,
  photoBusy = false;
const PH = { q: [], cur: 0 };
async function photoLoad() {
  const n = photoN,
    r = await fetch(`/api/photo?n=${n}`, { headers: { 'X-Token': token } });
  if (!r.ok) throw new Error(r.status);
  const cap = decodeURIComponent(r.headers.get('X-Caption') || ''),
    img = new Image();
  img.alt = '';
  img.src = URL.createObjectURL(await r.blob());
  await img.decode(); // decoded before the fade: no stutter
  photoN = n + 1;
  localStorage.setItem('photoN', photoN);
  return { n, img, cap, tall: img.naturalHeight > img.naturalWidth * 1.05 };
}
async function nextPhoto() {
  if (photoBusy || (photoInfo && photoInfo.count === 0)) return;
  photoBusy = true;
  try {
    const count = (photoInfo && photoInfo.count) || 99,
      a = PH.q.shift() || (await photoLoad()),
      pair = [a];
    if (a.tall && count > 1) {
      const mate = () => PH.q.findIndex((p) => p.tall && p.n % count !== a.n % count);
      try {
        for (let t = 0; mate() < 0 && t < 3 && PH.q.length < 3; t++) PH.q.push(await photoLoad());
      } catch (e) {}
      const k = mate();
      if (k >= 0) pair.push(PH.q.splice(k, 1)[0]);
    }
    const S = [$('dkS0'), $('dkS1')],
      next = S[1 - PH.cur],
      old = S[PH.cur],
      kids = pair.map((p) => p.img);
    if (a.tall && pair.length === 1) {
      // no partner: whole photo over a soft blown-up copy of itself
      const cv = document.createElement('canvas'),
        c = cv.getContext('2d'),
        im = a.img;
      cv.width = 40;
      cv.height = 25;
      const s = Math.max(40 / im.naturalWidth, 25 / im.naturalHeight),
        w = im.naturalWidth * s,
        h = im.naturalHeight * s;
      c.drawImage(im, (40 - w) / 2, (25 - h) / 2, w, h);
      c.fillStyle = 'rgba(0,0,0,.35)';
      c.fillRect(0, 0, 40, 25);
      im.className = 'whole';
      kids.unshift(cv);
    }
    next.replaceChildren(...kids);
    next.classList.add('on');
    old.classList.remove('on');
    setTimeout(() => {
      if (old.classList.contains('on')) return;
      old.querySelectorAll('img').forEach((i) => URL.revokeObjectURL(i.src));
      old.replaceChildren();
    }, 2600);
    PH.cur = 1 - PH.cur;
    photoFail = 0;
    $('dkCap').textContent = [...new Set(pair.map((p) => p.cap).filter(Boolean))].join('   |   ');
  } catch (e) {
    photoFail++;
  } finally {
    photoBusy = false;
  }
}
function photoTick() {
  if (FC.cur !== 'photo' && photoFail < 2) return;
  const every = ((photoInfo && photoInfo.every) || 60) * 1000;
  if (Date.now() - photoAt > (photoFail ? Math.max(every, 300000) : every)) {
    photoAt = Date.now();
    nextPhoto();
  }
}

function deskProgress() {
  const m = np,
    v =
      m && m.duration
        ? (Math.min(m.duration, m.position + (m.playing ? (Date.now() - npAt) / 1000 : 0)) /
            m.duration) *
          100
        : 0;
  if (FC.cur === 'music') barTo($('fmBar'), v);
  else if (FC.cur === 'clock') barTo($('dkNpBar'), v);
}

// Standby on and off: after N idle minutes; a tap leaves it, a swipe changes the face
let IDLE_MIN = PHONE
  ? 0
  : localStorage.getItem('deskIdleMin') == null
    ? 3
    : +localStorage.getItem('deskIdleMin'); // 0 = never (Settings)
let idleT;
const desk = $('desk');
const deskTick = () => {
  const d = new Date(),
    t = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
    n = d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
  cards('.dkT', (e) => {
    e.textContent = t;
  });
  cards('.dkD', (e) => {
    e.textContent = n;
  });
};
const showDesk = () => {
  if (desk.classList.contains('show')) return;
  FC.pick = null;
  FC.cur = '';
  lineAt = Date.now();
  lineI = 0;
  deskTick();
  desk.classList.add('show');
  faceShow();
  deskSky();
  deskWords();
  deskProgress();
  wxMore();
};
const hideDesk = () => {
  desk.classList.remove('show');
  armIdle();
  vizSync();
};
// back to the home page after N idle minutes (Settings > Panel); the standby has its own timer
let HOME_MIN =
  localStorage.getItem('homeMin') == null ? (PHONE ? 0 : 2) : +localStorage.getItem('homeMin');
let homeT,
  lastTouch = Date.now();
const goHome = () => {
  if (page === HOME || document.querySelector('.modal.show, .ovw.show')) return;
  // PC off: the Lights page is the useful one
  if (document.body.classList.contains('pcoff') && PAGES[HOME] === 'dash') return;
  goto(HOME, desk.classList.contains('show')); // under the standby: no slide
};
const armIdle = () => {
  lastTouch = Date.now();
  clearTimeout(idleT);
  clearTimeout(homeT);
  if (IDLE_MIN > 0) idleT = setTimeout(showDesk, IDLE_MIN * 60000);
  if (HOME_MIN > 0) homeT = setTimeout(goHome, HOME_MIN * 60000);
};
{
  let g = null;
  const face = () => desk.querySelector('.fc.on');
  const end = (e, cancel) => {
    e.stopPropagation();
    if (!g || e.pointerId !== g.id) return;
    const dx = e.clientX - g.x,
      was = g,
      el = face();
    g = null;
    FC.drag = false;
    if (el) el.style.transform = '';
    if (cancel) return;
    if (was.moved) {
      FC.swiped = true;
      setTimeout(() => {
        FC.swiped = false;
      }, 90);
      if (Math.abs(dx) > 60) {
        faceSwipe(dx < 0 ? 1 : -1);
        return;
      }
      if (el)
        el.animate([{ transform: `translate3d(${dx * 0.45}px,0,0)` }, { transform: 'none' }], {
          duration: 220,
          easing: 'ease-out',
        });
    } else if (Date.now() - was.t > 450)
      setTimeout(() => {
        if (desk.classList.contains('show')) hideDesk();
      }, 60); // a long press gives no click
  };
  desk.addEventListener(
    'pointerdown',
    (e) => {
      e.stopPropagation();
      if (!g) g = { id: e.pointerId, x: e.clientX, y: e.clientY, t: Date.now(), moved: false };
    },
    true,
  );
  desk.addEventListener(
    'pointermove',
    (e) => {
      e.stopPropagation();
      if (!g || e.pointerId !== g.id) return;
      const dx = e.clientX - g.x;
      if (!g.moved && Math.hypot(dx, e.clientY - g.y) > 14) g.moved = FC.drag = true;
      const el = g.moved && face();
      if (el) el.style.transform = `translate3d(${dx * 0.45}px,0,0)`;
    },
    true,
  );
  desk.addEventListener('pointerup', (e) => end(e), true);
  desk.addEventListener('pointercancel', (e) => end(e, true), true);
  // leave on the click, not on the touch: it is the last event of a tap, so nothing underneath can be pressed by it
  desk.addEventListener(
    'click',
    (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!FC.swiped) hideDesk();
    },
    true,
  );
}
['pointerdown', 'keydown'].forEach((ev) => window.addEventListener(ev, armIdle, { passive: true }));
$('clockBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  setTimeout(showDesk, 50);
});
setInterval(() => {
  if (!desk.classList.contains('show')) return;
  if (!FC.drag) faceShow();
  deskTick();
  deskProgress();
  photoTick();
  deskWords();
  const d = new Date();
  if (d.getSeconds() === 0) {
    deskSky();
    $('dkInner').style.transform =
      `translate(${(Math.random() * 2 - 1) * 1.2}vw, ${(Math.random() * 2 - 1) * 1.4}vh)`;
  }
}, 1000);
armIdle();
if (location.hash === '#clock') setTimeout(showDesk, 300);
