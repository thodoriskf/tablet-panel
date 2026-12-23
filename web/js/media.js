function renderMedia(m) {
  np = m;
  npAt = Date.now();
  const title = m ? m.title || 'Unknown' : 'Nothing playing';
  const who = m ? [m.artist, m.app].filter(Boolean).join(' · ') : 'Play something on the PC';
  each('.npTitle', (e) => mq(e, title));
  each('.npWho', (e) => mq(e, who));
  each('.ppIcon', (e) => e.setAttribute('href', m && m.playing ? '#i-pause' : '#i-play'));
  const art = m && m.art;
  if (art !== lastArt) {
    lastArt = art;
    each('.artimg', (img) => {
      img.onload = () => img.classList.toggle('wide', img.naturalWidth / img.naturalHeight > 1.2);
      img.onerror = () => {
        // a cover that didn't load: the note, not a broken picture
        const ph = img.parentNode.querySelector('.artph');
        img.style.display = 'none';
        if (ph) ph.style.display = '';
      };
      if (art) img.src = `/api/art?k=${art}&t=${encodeURIComponent(token)}`;
      img.style.display = art ? '' : 'none';
    });
    each('.artph', (e) => (e.style.display = art ? 'none' : ''));
  }
  const c = m && m.accent ? parseInt(m.accent.slice(1), 16) : null;
  const npCard = document.querySelector('.card.np');
  npCard.style.background =
    c != null
      ? `radial-gradient(120% 90% at 50% 0%, rgba(${(c >> 16) & 255}, ${(c >> 8) & 255}, ${c & 255}, var(--npA)), transparent 70%), var(--card)`
      : '';
  $('dnp').classList.toggle('has', !!(m && m.title));
  dashMode(m);
  $('dnp').classList.toggle('col', c != null);
  if (c != null)
    $('dnp').style.setProperty('--nc', `${(c >> 16) & 255}, ${(c >> 8) & 255}, ${c & 255}`);
  npCard.classList.toggle('seekable', !!(m && m.seekable));
  npCard.classList.toggle('has-media', !!(m && m.title));
  const songKey = m ? m.title + '|' + m.artist : '';
  if (songKey !== renderMedia.song) {
    // a new song: the "Up next" list moved on
    renderMedia.song = songKey;
    if (SP.tab === 'queue' && SP.stack.length === 1 && showing('media')) setTimeout(spShow, 800);
  }
  lyrLoad(m && m.lyrics);
  setAmb(c != null ? `${(c >> 16) & 255}, ${(c >> 8) & 255}, ${c & 255}` : '124, 156, 255');
  tickProgress();
}
const seekTap = (e) => {
  if (!np || !np.seekable || !np.duration) return;
  const r = e.currentTarget.getBoundingClientRect(),
    pos = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * np.duration;
  np = { ...np, position: pos };
  npAt = Date.now();
  tickProgress();
  act('media.seek', { pos });
};
document.querySelector('.np .bar').addEventListener('click', seekTap);
$('dnSeek').addEventListener('click', seekTap);
function tickProgress() {
  if (document.hidden || GROW.on) return;
  const m = np;
  if (!m || !m.duration) {
    $('npPos').textContent = $('npDur').textContent = '';
    barTo($('npBar'), 0);
    barTo($('dnBar'), 0);
    return;
  }
  const pos = Math.min(m.duration, m.position + (m.playing ? (Date.now() - npAt) / 1000 : 0));
  const a = mmss(pos),
    b = mmss(m.duration);
  if ($('npPos').textContent !== a) $('npPos').textContent = a;
  if ($('npDur').textContent !== b) $('npDur').textContent = b;
  if (showing('dash')) barTo($('dnBar'), (pos / m.duration) * 100);
  barTo($('npBar'), (pos / m.duration) * 100);
}
setInterval(tickProgress, 500);

// Synced lyrics. The PC finds them on LRCLIB once per song; the stats only say {id, state}, the lines are
// fetched once. Shown in place of the cover art (Lyrics button; tap the lyrics to get the art back) and as one
// line on the standby. Only the line that changes is touched; the list glides with one transform.
const LYR = {
  id: null,
  state: null,
  lines: null,
  plain: null,
  failAt: 0,
  im: -2,
  id_: -2,
  id2: -2,
  id3: -2,
  k3: null, // the line shown on: the Media page, the standby, the dashboard
  on: localStorage.getItem('lyrOn') === '1',
};
const LYR_MSG = {
  loading: 'Finding lyrics…',
  none: 'No lyrics found for this song',
  instrumental: '♪ Instrumental',
  error: 'Lyrics are unavailable right now',
};
const npCardEl = document.querySelector('.card.np');
function lyrSet(on) {
  LYR.on = on;
  localStorage.setItem('lyrOn', on ? '1' : '0');
  lyrDraw();
}
$('lyrBtn').addEventListener('click', () => lyrSet(!LYR.on));
$('lyr').addEventListener('click', () => lyrSet(false));
async function lyrLoad(info) {
  if (!info) {
    if (LYR.id !== null) {
      Object.assign(LYR, { id: null, state: null, lines: null, plain: null });
      lyrDraw();
    }
    return;
  }
  const retry = LYR.failAt && Date.now() - LYR.failAt > 15000;
  if (info.id === LYR.id && info.state === LYR.state && !retry) return;
  Object.assign(LYR, { id: info.id, state: info.state, lines: null, plain: null, failAt: 0 });
  if (info.state === 'synced' || info.state === 'plain') {
    try {
      const j = await api('/api/lyrics?id=' + encodeURIComponent(info.id));
      if (j.id !== LYR.id) return;
      LYR.lines = j.lines;
      LYR.plain = j.plain;
    } catch (e) {
      LYR.failAt = Date.now();
    }
  }
  lyrDraw();
}
function lyrDraw() {
  if (GROW.on) {
    GROW.lyr = true;
    return;
  } // the player is moving: right after
  npCardEl.classList.toggle('lyrics', LYR.on && !!LYR.id);
  $('lyrBtn').classList.toggle('sel', LYR.on);
  LYR.im = LYR.id_ = LYR.id2 = -2;
  $('dkLyr').textContent = '';
  const box = $('lyr');
  if (LYR.lines && LYR.lines.length)
    box.innerHTML = `<div class="lyr-in" id="lyrIn">${LYR.lines.map((l) => `<p>${esc(l[1]) || '♪'}</p>`).join('')}</div>`;
  else if (LYR.plain) box.innerHTML = `<div class="lyr-plain">${esc(LYR.plain)}</div>`;
  else
    box.innerHTML = `<div class="lyr-msg">${LYR_MSG[LYR.failAt ? 'error' : LYR.state] || ''}</div>`;
  lyrTick();
}
// the dashboard player: this line and the next one (or the album's name when there are no timed lyrics)
function dashLines(a, b) {
  $('dnL1').textContent = a;
  $('dnL2').textContent = b;
  $('dnLy').classList.toggle('long', a.length > 46); // a long line takes both rows
}
function lyrTick() {
  if (GROW.on) return;
  const L = LYR.lines,
    onDesk = desk.classList.contains('show');
  const onDash = !onDesk && !!np && showing('dash') && GROW.big;
  if (!onDash) LYR.id2 = -2;
  if (onDesk && FC.cur === 'music') {
    if (LYR.k3 !== L) {
      LYR.k3 = L;
      LYR.id3 = -2;
      const has = !!(L && L.length);
      document.querySelector('.fc-music').classList.toggle('nolyr', !has);
      $('fmIn').innerHTML = has ? L.map((l) => `<p>${esc(l[1]) || '♪'}</p>`).join('') : '';
    }
  }
  if (!L || !L.length || !np) {
    const al = 'album:' + ((np && np.album) || '');
    if (onDash && LYR.id2 !== al) {
      LYR.id2 = al;
      dashLines('', (np && np.album) || '');
    }
    return;
  }
  const onMedia = LYR.on && !onDesk && showing('media');
  if (!onDesk) LYR.id_ = -2;
  if (!onMedia) LYR.im = -2;
  if (!onDesk && !onMedia && !onDash) return;
  // a hair early reads better
  const pos = (np.position || 0) + (np.playing ? (Date.now() - npAt) / 1000 : 0) + 0.25;
  let i = -1;
  for (let k = 0; k < L.length && L[k][0] <= pos; k++) i = k;
  if (onDesk && FC.cur === 'music' && i !== LYR.id3) {
    const ps = $('fmIn').children,
      was = LYR.id3;
    LYR.id3 = i;
    if (was < -1) for (const p of ps) p.className = '';
    else [was - 1, was, was + 1].forEach((k) => ps[k] && (ps[k].className = ''));
    if (ps[i]) ps[i].className = 'on';
    [i - 1, i + 1].forEach((k) => ps[k] && (ps[k].className = 'near'));
    const cur = ps[Math.max(0, i)],
      Hh = $('fmLy').clientHeight; // whole lines only: none cut in half at the edges
    if (cur) {
      const want = cur.offsetTop + cur.offsetHeight / 2 - Hh * 0.4;
      let a = Math.max(0, i);
      while (a > 0 && ps[a - 1].offsetTop >= want) a--;
      const y = Math.max(Math.min(want, 0), want > 0 ? ps[a].offsetTop : want);
      let z = Math.max(0, i);
      while (ps[z] && ps[z].offsetTop + ps[z].offsetHeight <= y + Hh) z++;
      for (let k = a; k < z; k++) if (ps[k].className === 'off') ps[k].className = '';
      for (let k = z; k < Math.min(ps.length, z + 3); k++) ps[k].className = 'off';
      $('fmIn').style.transform = `translate3d(0, ${Math.round(-y)}px, 0)`;
    }
  }
  if (onDesk && i !== LYR.id_) {
    LYR.id_ = i;
    $('dkLyr').textContent = i >= 0 ? L[i][1] : '';
  }
  if (onDash && i !== LYR.id2) {
    LYR.id2 = i;
    dashLines(i >= 0 ? L[i][1] || '♪' : '♪', L[i + 1] ? L[i + 1][1] || '♪' : '');
  }
  if (onMedia && i !== LYR.im) {
    const box = $('lyrIn');
    if (!box) return;
    const ps = box.children,
      prev = LYR.im;
    LYR.im = i;
    [prev - 1, prev, prev + 1].forEach((k) => ps[k] && ps[k].classList.remove('on', 'near'));
    if (ps[i]) ps[i].classList.add('on');
    [i - 1, i + 1].forEach((k) => ps[k] && ps[k].classList.add('near'));
    const cur = ps[Math.max(0, i)];
    if (cur)
      box.style.transform = `translate3d(0, ${-(cur.offsetTop + cur.offsetHeight / 2)}px, 0)`;
  }
}
setInterval(lyrTick, 250);

function renderWeather(w) {
  if (!w) return;
  const now = wx(w.code, w.day);
  html($('wxIc'), now.icon);
  $('wxT').textContent = Math.round(w.temp) + '°';
  $('wxName').textContent = now.text;
  html($('wxIc2'), now.icon);
  $('wxT2').textContent = Math.round(w.temp) + '°';
  $('wxDesc').textContent = `${now.text} · feels ${Math.round(w.feels)}°`;
  $('wxPlace').textContent = w.name;
  lastWx = w;
  wxMore();
  deskWeather(w);
}

function evWhen(e) {
  const s = new Date(e.start * 1000),
    today = new Date();
  today.setHours(0, 0, 0, 0);
  const dayDiff = Math.round((new Date(s).setHours(0, 0, 0, 0) - today) / 864e5);
  const day =
    dayDiff <= 0
      ? ''
      : dayDiff === 1
        ? 'Tmrw '
        : s.toLocaleDateString([], { weekday: 'short' }) + ' ';
  return e.all_day
    ? (day || 'Today') + (day ? '' : '')
    : day + s.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
}
function renderCalendar(c) {
  if (!c) return;
  $('dkCalWrap').style.display = c.configured ? '' : 'none'; // standby: no setup nag, just hide it
  if (!c.configured) {
    $('cal').innerHTML =
      '<div class="note">No calendar connected yet. Add your calendar\'s secret iCal link to <b>calendar_ics</b> in config.json (Google Calendar → Settings → your calendar → "Secret address in iCal format").</div>';
    $('nextEv').textContent = '';
    return;
  }
  const now = Date.now() / 1000;
  $('cal').innerHTML = c.events.length
    ? c.events
        .map(
          (e) =>
            `<div class="ev${e.start <= now ? ' now' : ''}"><span class="when">${e.start <= now ? 'Now' : evWhen(e)}</span><span class="ellip">${esc(e.title)}</span></div>`,
        )
        .join('')
    : '<div class="note">Nothing in the next 7 days.</div>';
  const next = c.events.find((e) => !e.all_day) || c.events[0];
  $('nextEv').innerHTML = next
    ? `Next: <b>${esc(next.title)}</b> · ${next.start <= now ? 'now' : evWhen(next)}`
    : '';
}

function renderSensors(x, s) {
  const fps = x && x.fps;
  $('fpsNum').parentElement.classList.toggle('idle', !(x && x.running && fps && fps.fps));
  if (x && x.running) {
    // a game just started: offer the Gaming page
    const gameOn = !!(fps && fps.fps);
    if (gameOn && sgGame === false) suggest('game', `🎮 ${fps.app || 'A game'} started`);
    sgGame = gameOn;
  }
  $('fpsNote').style.display = 'none';
  $('fpsRow').style.display = '';
  $('gGpuLoad').textContent = s.gpu ? s.gpu.load + '%' : '–';
  $('gCpuLoad').textContent = Math.round(s.cpu.load) + '%';
  if (!x || !x.available) {
    $('fpsNum').textContent = '--';
    $('fpsApp').textContent = '';
    $('fpsNote').style.display = '';
    $('fpsNote').textContent =
      'FPS, CPU temperature and fan speeds need the one-time admin setup (setup_admin.ps1).';
    $('fpsIdleT').textContent = 'Sensors not set up';
  } else if (!x.running) {
    $('fpsNum').textContent = '…';
    $('fpsApp').textContent = '';
    $('fpsIdleT').textContent = 'Starting sensors…';
  } else if (fps && fps.fps) {
    $('fpsNum').textContent = Math.round(fps.fps);
    $('fpsApp').textContent = fps.app;
    $('fpsFt').textContent = fps.frametime.toFixed(1) + ' ms';
    $('fpsLow').textContent = fps.low1 ? Math.round(fps.low1) : '–';
    cls($('fpsNum'), -fps.fps, -30, -20);
    push('fps', fps.fps);
    spark($('fpsSpark'), hist.fps, Math.max(...hist.fps, 60) * 1.1, '#4fd18b');
  } else {
    $('fpsNum').textContent = '--';
    $('fpsApp').textContent = '';
    $('fpsIdleT').textContent = 'No game running';
    $('fpsFt').textContent = $('fpsLow').textContent = '–';
    $('fpsNum').classList.remove('warn', 'bad');
  }
  const t = x && x.cpu_temp;
  $('tCpu').textContent = t != null ? Math.round(t) : '–';
  cls($('tCpu'), t || 0, 85, 95);
  $('cpuTempD').textContent = t != null ? Math.round(t) + '°C' : '';
  $('tCpuPow').textContent = x && x.cpu_power != null ? Math.round(x.cpu_power) + ' W' : '';
  $('fans').innerHTML =
    x && x.fans && x.fans.length
      ? x.fans
          .map((f) => `<span class="kv">${esc(f.name)} <b>${Math.round(f.rpm)} rpm</b></span>`)
          .join('')
      : s.gpu && s.gpu.fan != null
        ? `<span class="kv">GPU fan <b>${s.gpu.fan}%</b></span>`
        : '';
}
