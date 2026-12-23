// Weather page
let lastWx = null,
  wpKey = '';
const uvText = (u) =>
  u < 3 ? 'Low' : u < 6 ? 'Moderate' : u < 8 ? 'High' : u < 11 ? 'Very high' : 'Extreme';
const aqiText = (a) =>
  a <= 20
    ? 'Good'
    : a <= 40
      ? 'Fair'
      : a <= 60
        ? 'Moderate'
        : a <= 80
          ? 'Poor'
          : a <= 100
            ? 'Very poor'
            : 'Extremely poor'; // European index
const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'],
  DIRW = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
const dirI = (a) => Math.round(((((a || 0) % 360) + 360) % 360) / 45) % 8;
const TCOL = [
  [-5, '#7f8cff'],
  [2, '#4fa8ff'],
  [9, '#4fd0e0'],
  [15, '#7bdc8f'],
  [21, '#f3d64e'],
  [27, '#ff9f43'],
  [34, '#ff5a45'],
]; // temperature colours, the same on every bar
const tCol = (t) => {
  let k = 0;
  while (k < TCOL.length - 2 && t > TCOL[k + 1][0]) k++;
  const [a, x] = TCOL[k],
    [b, y] = TCOL[k + 1];
  return rgbC(lerpC(hex(x), hex(y), Math.max(0, Math.min(1, (t - a) / (b - a)))));
};
const WI = {
  air: '<path d="M3 9h11a3 3 0 1 0-3-3M3 14h15a3 3 0 1 1-3 3M3 19h6"/>',
  uv: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M18.4 5.6L17 7M7 17l-1.4 1.4"/>',
  sun: '<path d="M4 18h16M7 14a5 5 0 0 1 10 0M12 4v3M4.5 8.5l1.7 1.7M19.5 8.5l-1.7 1.7"/>',
  wind: '<path d="M3 9h11a3 3 0 1 0-3-3M3 14h15a3 3 0 1 1-3 3"/>',
  rain: '<path d="M12 3c3.6 4.4 6 7.4 6 10.6a6 6 0 0 1-12 0C6 10.400 8.400 7.400 12 3z"/>',
  temp: '<path d="M10 13.500V5a2 2 0 0 1 4 0v8.500a4 4 0 1 1-4 0z"/>',
  hum: '<path d="M8 4c2.400 3 4 5 4 7.200a4 4 0 0 1-8 0C4 9 5.600 7 8 4zM17 11c1.800 2.200 3 3.800 3 5.400a3 3 0 0 1-6 0c0-1.600 1.200-3.200 3-5.400z"/>',
  press: '<path d="M4 16a8 8 0 1 1 16 0M12 16l4-5"/>',
};
const wl = (i, t) => `<div class="wl"><svg viewBox="0 0 24 24">${WI[i]}</svg>${t}</div>`;
const scale = (pct, css) =>
  `<div class="w-sc" style="background:linear-gradient(90deg,${css})"><i style="left:${Math.max(2, Math.min(98, pct)).toFixed(0)}%"></i></div>`;
const UVS = '#5fd38a,#f3d64e 30%,#ff9f43 55%,#ff5a45 78%,#b06cff',
  AQS = '#57d0c4,#6fd08a 20%,#f3d64e 42%,#ff9f43 62%,#ff5a45 80%,#a0457f';
const deg = (v) => Math.round(v) + '°';
function renderWxPage(w) {
  const d = wxData();
  if (!w || !d || !d.D.length || !d.H.length) return;
  const key = [
    d.hr,
    d.X && d.X.at,
    w.temp,
    w.code,
    w.name,
    w.humidity,
    Math.floor(nowMin() / 5),
    innerWidth,
    innerHeight,
  ].join();
  if (key === wpKey || !$('wpSky').clientWidth) return;
  wpKey = key;
  SKP = SKP || Sky($('wpSky'), false);
  SKP.set();
  skyKick();
  const now = wx(w.code, w.day),
    D = d.D[0],
    h = d.H[d.i],
    next = d.H.slice(d.i, d.i + 25),
    y = d.H[d.i - 24];
  $('wpPlace').textContent = w.name || '';
  $('wpT').textContent = Math.round(w.temp);
  $('wpDesc').textContent = now.text;
  $('wpHl').textContent = `H:${deg(Math.max(D.max, w.temp))}  L:${deg(Math.min(D.min, w.temp))}`;
  const dy = y && y.t.slice(0, 10) < d.day && d.X ? Math.round(w.temp - y.temp) : null;
  $('wpYest').textContent =
    dy == null
      ? ''
      : dy === 0
        ? 'The same as yesterday at this time'
        : `${Math.abs(dy)}° ${dy > 0 ? 'warmer' : 'colder'} than yesterday at this time`;
  $('wpSay').textContent = wxSentence(d);
  // hours, with sunrise and sunset in their place like on the phone
  const sunAt = {};
  d.D.slice(0, 2).forEach((x) => {
    sunAt[x.rise.slice(0, 13)] = [hh(x.rise), 'sunrise'];
    sunAt[x.set.slice(0, 13)] = [hh(x.set), 'sunset'];
  });
  html(
    $('wpStrip'),
    next
      .map((x, i) => {
        const s = sunAt[x.t.slice(0, 13)],
          c = i === 0 ? { code: w.code, day: w.day, temp: w.temp } : x;
        return (
          `<div><span>${i === 0 ? 'Now' : x.t.slice(11, 13)}</span><i>${wx(c.code, c.day).icon}</i><small>${x.rain >= 20 ? x.rain + '%' : ''}</small><span>${deg(c.temp)}</span></div>` +
          (s && (i > 0 || hm(x.t.slice(0, 11) + s[0]) > nowMin())
            ? `<div><span>${s[0]}</span><i>${MI[s[1]]}</i><small></small><span>${s[1] === 'sunrise' ? 'Rise' : 'Set'}</span></div>`
            : '')
        );
      })
      .join(''),
  );
  // days
  const lo = Math.min(...d.D.map((x) => x.min)),
    hi = Math.max(...d.D.map((x) => x.max)),
    sp = Math.max(hi - lo, 1);
  html(
    $('wpDays'),
    d.D.map((x, i) => {
      const s = daySum(d, x),
        g = [0, 0.25, 0.5, 0.75, 1].map((k) => tCol(x.min + (x.max - x.min) * k)).join(',');
      return (
        `<div class="wd" data-day="${x.date}"><span>${dayName(x.date, i)}</span><span class="ic">${wx(s.code, s.day).icon}${s.rain >= 20 ? `<small>${s.rain}%</small>` : ''}</span>` +
        `<span class="lo">${deg(x.min)}</span><div class="rng"><i style="left:${(((x.min - lo) / sp) * 100).toFixed(1)}%;right:${(((hi - x.max) / sp) * 100).toFixed(1)}%;background:linear-gradient(90deg,${g})"></i>` +
        (i === 0
          ? `<u style="left:${Math.max(0, Math.min(100, ((w.temp - lo) / sp) * 100)).toFixed(1)}%"></u>`
          : '') +
        `</div><span class="hi">${deg(x.max)}</span></div>`
      );
    }).join(''),
  );
  // tiles
  const today = d.H.filter((x) => x.t.slice(0, 10) === d.day),
    left = today.filter((x) => x.t >= d.hr),
    a = h.aqi,
    dust = h.dust;
  const POLW = h.pv >= 50 ? 'High' : h.pv >= 10 ? 'Some' : '';
  html(
    $('wtAir'),
    wl('air', 'Air quality') +
      (a == null
        ? '<div class="wt-w" style="margin:auto 0">No data right now</div>'
        : `<div class="wt-v">${Math.round(a)}</div><div class="wt-w">${aqiText(a)}</div>${scale(a / 1.2, AQS)}` +
          `<div class="wt-f">${POLW ? `${POLW} ${h.pn} pollen. ` : ''}${dust >= 60 ? 'Desert dust in the air.' : dust >= 25 ? 'A little desert dust.' : 'No desert dust.'}</div>`),
  );
  const uv = w.uv ?? 0,
    sunny = left.filter((x) => (x.uv || 0) >= 3),
    mx = Math.max(0, ...left.map((x) => x.uv || 0)),
    tm = d.D[1];
  html(
    $('wtUv'),
    wl('uv', 'UV index') +
      `<div class="wt-v">${Math.round(uv)}</div><div class="wt-w">${uvText(uv)}</div>${scale((uv / 11) * 100, UVS)}` +
      `<div class="wt-f">${sunny.length ? `Use sun protection ${sunny[0].t > d.hr ? hh(sunny[0].t) + '–' : 'until '}${hh((d.H[d.H.indexOf(sunny[sunny.length - 1]) + 1] || sunny[sunny.length - 1]).t)}.` : w.day || mx >= 0.5 ? 'Low for the rest of the day.' : tm && tm.uv != null && tm.uv < 1.5 ? 'Low tomorrow too.' : tm && tm.uv != null ? `Tomorrow up to ${Math.round(tm.uv)}, ${uvText(tm.uv).toLowerCase()}.` : 'The sun is down.'}</div>`,
  );
  const n = nowMin(),
    R = hm(D.rise),
    S = hm(D.set),
    up =
      n < R
        ? ['Sunrise', hh(D.rise), `Sunset ${hh(D.set)}`]
        : n < S
          ? ['Sunset', hh(D.set), `Sunrise ${hh(D.rise)}`]
          : ['Sunrise', hh((tm || D).rise), `Sunset was ${hh(D.set)}`];
  const noon = (R + S) / 2,
    base = Math.cos((Math.PI * (S - R)) / 1440),
    Y = (m) => 46 - (33 * (Math.cos((Math.PI * (m - noon)) / 720) - base)) / (1 + Math.abs(base)),
    X = (m) => 4 + (152 * m) / 1440;
  const pts = Array.from(
    { length: 49 },
    (_, i) => `${X(i * 30).toFixed(1)} ${Y(i * 30).toFixed(1)}`,
  ).join('L');
  html(
    $('wtSun'),
    wl('sun', up[0]) +
      `<div class="wt-v">${up[1]}</div><svg class="w-arc" viewBox="0 0 160 84"><defs><clipPath id="wcU"><path d="M0 0h160v46H0z"/></clipPath></defs><path d="M${pts}" fill="none" stroke="rgba(255,255,255,.28)" stroke-width="3"/><path d="M${pts}" fill="none" stroke="#ffd36e" stroke-width="3.500" clip-path="url(#wcU)"/><path d="M0 46h160" stroke="rgba(255,255,255,.4)" stroke-width="1"/>` +
      `<circle cx="${X(n).toFixed(1)}" cy="${Y(n).toFixed(1)}" r="11" fill="${n > R && n < S ? 'rgba(255,220,120,.3)' : 'rgba(255,255,255,.12)'}"/><circle cx="${X(n).toFixed(1)}" cy="${Y(n).toFixed(1)}" r="5.500" fill="${n > R && n < S ? '#fff3c4' : '#aab4cc'}"/></svg><div class="wt-f">${up[2]}</div>`,
  );
  const la = w.lat ?? 51.5,
    lon = w.lon ?? -0.1,
    mo = moonAt(Date.now(), la, lon),
    mt = moonTimes(la, lon),
    clk = (t) =>
      new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  drawMoon($('wpMoon'), mo.phase, Math.round(Math.max(44, Math.min(96, innerHeight * 0.105))));
  $('wpMoon').style.width = $('wpMoon').width / (window.devicePixelRatio || 1) + 'px';
  html(
    $('wpMoonF'),
    `<b>${moonName(mo.phase)}</b>, ${Math.round(mo.lit * 100)}%<br>${mt.rise && (!mt.set || mt.rise < mt.set) ? 'Rises ' + clk(mt.rise) : mt.set ? 'Sets ' + clk(mt.set) : ''}`,
  );
  let tick = '';
  for (let i = 0; i < 72; i++)
    tick += `<path d="M60 ${i % 18 ? 9 : 7}v${i % 6 ? 5 : 8}" transform="rotate(${i * 5} 60 60)" stroke="rgba(255,255,255,${i % 18 ? 0.3 : 0.85})" stroke-width="1.300"/>`;
  const dir = w.wind_dir ?? 0; // where the wind comes FROM: the arrow points where it blows
  html(
    $('wtWind'),
    wl('wind', 'Wind') +
      `<svg class="w-comp" viewBox="0 0 120 120">${tick}<g font-size="11" font-weight="700" fill="rgba(255,255,255,.8)" text-anchor="middle"><text x="60" y="27">N</text><text x="60" y="101">S</text><text x="97" y="64">E</text><text x="23" y="64">W</text></g>` +
      `<g transform="rotate(${dir + 180} 60 60)"><path d="M60 114V84M60 36V8" stroke="#fff" stroke-width="2.600" stroke-linecap="round"/><path d="M60 3l6 11H54z" fill="#fff"/></g><text x="60" y="63" font-size="23" font-weight="600" fill="#fff" text-anchor="middle">${Math.round(w.wind ?? 0)}</text><text x="60" y="76" font-size="10" font-weight="600" fill="#fff" text-anchor="middle">km/h</text></svg>` +
      `<div class="wt-f">From the ${DIRW[dirI(dir)]}, gusts ${Math.round(w.gusts ?? 0)}</div>`,
  );
  const mm = d.H.slice(d.i, d.i + 24).reduce((s, x) => s + x.mm, 0),
    wetN = d.H.slice(d.i).find(wetH),
    wd = wetN && wetN.t.slice(0, 10);
  html(
    $('wtRain'),
    wl('rain', wetN && isSnow(wetN.code) ? 'Snow' : 'Rain') +
      `<div class="wt-v">${mm < 10 ? +mm.toFixed(1) : Math.round(mm)}<small>mm</small></div><div class="wt-w">in the next 24 h</div><div class="wt-f">${!wetN ? 'No rain in the next days.' : wetN === h ? (isSnow(h.code) ? 'It is snowing now.' : 'It is raining now.') : `Next: ${wd === d.day ? 'today' : wd === (tm || {}).date ? 'tomorrow' : new Date(wd + 'T12:00').toLocaleDateString([], { weekday: 'long' })} around ${hh(wetN.t)}.`}</div>`,
  );
  const df = w.feels - w.temp;
  html(
    $('wtFeels'),
    wl('temp', 'Feels like') +
      `<div class="wt-v">${deg(w.feels)}</div><div class="wt-f">${Math.abs(df) < 1.5 ? 'About the same as the real temperature.' : df < 0 ? (w.wind >= 12 ? 'The wind makes it feel colder.' : 'The damp air makes it feel colder.') : (w.humidity ?? 0) >= 60 ? 'The humidity makes it feel warmer.' : 'The sun makes it feel warmer.'}</div>`,
  );
  html(
    $('wtHum'),
    wl('hum', 'Humidity') +
      `<div class="wt-v">${w.humidity ?? '–'}<small>%</small></div><div class="wt-f">${d.X && d.X.dew != null ? `The dew point is ${deg(d.X.dew)} right now.` : (w.humidity ?? 0) >= 80 ? 'Very damp air.' : ''}</div>`,
  );
  const vis = d.X && d.X.vis;
  html(
    $('wtPress'),
    wl('press', 'Pressure') +
      `<div class="wt-v">${Math.round(w.pressure ?? 0)}<small>hPa</small></div><div class="wt-w">${(w.pressure ?? 1013) >= 1020 ? 'High' : (w.pressure ?? 1013) < 1006 ? 'Low' : 'Normal'}</div><div class="wt-f">Clouds ${w.clouds ?? '–'}%${vis != null ? `<br>You can see ${vis >= 10000 ? Math.round(vis / 1000) : (vis / 1000).toFixed(1)} km far` : ''}</div>`,
  );
  if ($('wxModal').classList.contains('show')) wsDraw();
  radarLoad();
}

// Details: tap a day or a tile. One graph, a day row on top, drag along the graph to read any hour.
const WS = { m: 'temp', date: '', at: -1 };
const WSM = {
  temp: ['Temperature', (h) => h.temp, '°'],
  rain: ['Chance of rain', (h) => h.rain, '%'],
  wind: ['Wind', (h) => h.wind, ' km/h'],
  uv: ['UV index', (h) => h.uv, ''],
  hum: ['Humidity', (h) => h.hum, '%'],
  air: ['Air quality', (h) => h.aqi, ''],
};
const wsOpen = (m, date) => {
  const d = wxData();
  if (!d) return;
  WS.m = m;
  WS.date = date || d.day;
  WS.at = -1;
  $('wxModal').classList.add('show');
  wsDraw();
};
function wsDraw() {
  const d = wxData();
  if (!d) return;
  if (!d.D.some((x) => x.date === WS.date)) WS.date = d.day;
  const [name, val, u] = WSM[WS.m],
    hs = d.H.filter((h) => h.t.slice(0, 10) === WS.date),
    D = d.D.find((x) => x.date === WS.date),
    i = d.D.indexOf(D),
    today = WS.date === d.day;
  $('wsTitle').textContent =
    `${name} · ${i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : dayName(WS.date, i, true)}`;
  html(
    $('wsDays'),
    d.D.map(
      (x) =>
        `<button data-day="${x.date}" class="${x.date === WS.date ? 'on' : ''}">${new Date(x.date + 'T12:00').toLocaleDateString([], { weekday: 'short' })}<b>${+x.date.slice(8)}</b></button>`,
    ).join(''),
  );
  each('#wsTabs button', (b) => b.classList.toggle('sel', b.dataset.m === WS.m));
  const ok = hs.filter((h) => val(h) != null),
    vs = ok.map(val),
    top = vs.length ? ok[vs.indexOf(Math.max(...vs))] : null,
    low = vs.length ? ok[vs.indexOf(Math.min(...vs))] : null;
  WS.hs = hs;
  WS.now = today ? d.i - d.H.indexOf(hs[0]) : -1;
  const h = WS.at >= 0 ? hs[WS.at] : today ? d.H[d.i] : null,
    f = (v) => (WS.m === 'temp' ? deg(v) : `${Math.round(v)}${u}`);
  if (!top) {
    $('wsVal').textContent = 'No data';
    $('wsSub').textContent =
      WS.m === 'air'
        ? 'the air forecast covers 5 days'
        : 'the detailed forecast could not be loaded';
  } else if (h && val(h) != null) {
    $('wsVal').textContent = f(val(h));
    $('wsSub').textContent =
      `${WS.at < 0 ? 'Now' : hh(h.t)} · ` +
      (WS.m === 'temp'
        ? `${wx(h.code, h.day).text}, feels like ${deg(h.feels ?? h.temp)}, rain ${h.rain}%`
        : WS.m === 'rain'
          ? `${+h.mm.toFixed(1)} mm in this hour`
          : WS.m === 'wind'
            ? `gusts ${Math.round(h.gust || 0)} km/h, from the ${DIRW[dirI(h.dir)]}`
            : WS.m === 'uv'
              ? uvText(h.uv)
              : WS.m === 'air'
                ? `${aqiText(h.aqi)}${h.dust >= 25 ? ', desert dust' : ''}`
                : wx(h.code, h.day).text);
  } else {
    $('wsVal').textContent = WS.m === 'temp' ? `${deg(D.max)} / ${deg(D.min)}` : f(val(top));
    $('wsSub').textContent =
      WS.m === 'temp' ? wx(daySum(d, D).code).text : `highest, around ${hh(top.t)}`;
  }
  // the summary in words
  const adv = dayAdvice(
      d,
      WS.date,
      i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : dayName(WS.date, i, true),
    ),
    mm = hs.reduce((s, x) => s + x.mm, 0),
    r = rainSpan(hs);
  let t = '';
  if (top) {
    if (WS.m === 'temp')
      t = `${adv ? adv.say + ' ' + adv.wear + ' ' : ''}Lowest ${deg(low.temp)} around ${hh(low.t)}, highest ${deg(top.temp)} around ${hh(top.t)}.`;
    if (WS.m === 'rain')
      t =
        mm < 0.1
          ? 'No rain expected.'
          : `${+mm.toFixed(1)} mm in total${r && r.n >= 18 ? ', all day' : r ? `, mostly ${r.to ? `between ${hh(r.from)} and ${hh(r.to)}` : `from ${hh(r.from)}`}` : ', only a few drops'}.`;
    if (WS.m === 'wind') {
      const g = hs.reduce((a, b) => ((b.gust || 0) > (a.gust || 0) ? b : a));
      t = `Up to ${Math.round(top.wind)} km/h around ${hh(top.t)}. ${g.gust ? `Strongest gusts ${Math.round(g.gust)} km/h around ${hh(g.t)}, from the ${DIRW[dirI(g.dir)]}.` : ''}`;
    }
    if (WS.m === 'uv') {
      const p = ok.filter((x) => x.uv >= 3);
      t = p.length
        ? `${uvText(top.uv)} at its peak around ${hh(top.t)}. Use sun protection between ${hh(p[0].t)} and ${hh((hs[hs.indexOf(p[p.length - 1]) + 1] || p[p.length - 1]).t)}.`
        : 'Low all day, no sun protection needed.';
    }
    if (WS.m === 'hum')
      t = `Between ${Math.round(low.hum)}% and ${Math.round(top.hum)}%. ${top.hum >= 95 ? 'So damp that fog or wet windows are likely.' : low.hum < 35 ? 'Dry air.' : ''}`;
    if (WS.m === 'air') {
      const du = Math.max(...ok.map((x) => x.dust || 0)),
        p = ok.reduce((a, b) => ((b.pv || 0) > (a.pv || 0) ? b : a));
      t = `Worst around ${hh(top.t)}: ${aqiText(top.aqi).toLowerCase()}. ${du >= 60 ? `Desert dust in the air (${Math.round(du)} µg/m³), keep the windows shut.` : du >= 25 ? 'A little desert dust.' : 'No desert dust.'} ${p.pv >= 10 ? `${p.pv >= 50 ? 'High' : 'Some'} ${p.pn} pollen.` : 'No pollen.'}`;
    }
  }
  $('wsSum').textContent = t;
  const ic =
    WS.m === 'temp' || WS.m === 'rain'
      ? (x) => wx(x.code, x.day).icon
      : WS.m === 'wind'
        ? (x) =>
            `<svg viewBox="0 0 24 24" width="1em" height="1em" style="transform:rotate(${dirI(x.dir) * 45 + 180}deg)"><path d="M12 20V5M6 10l6-6 6 6" fill="none" stroke="#c9d3e6" stroke-width="2.400" stroke-linecap="round" stroke-linejoin="round"/></svg>`
        : null;
  html(
    $('wsIc'),
    ic && top
      ? hs
          .filter((_, k) => k % 2 === 0)
          .map((x) => `<span>${ic(x)}</span>`)
          .join('')
      : '',
  );
  wsChart(hs, val, top, low);
}
function wsChart(hs, val, top, low) {
  const cv = $('wsCv'),
    k = window.devicePixelRatio || 1,
    W = cv.clientWidth,
    Hh = cv.clientHeight,
    c = cv.getContext('2d'),
    m = WS.m;
  if (!W || !Hh) return;
  cv.width = Math.round(W * k);
  cv.height = Math.round(Hh * k);
  c.setTransform(k, 0, 0, k, 0, 0);
  c.clearRect(0, 0, W, Hh);
  if (!top) return;
  const x1 = W - 48,
    X = (i) => ((i + 0.5) / 24) * x1,
    two = m === 'temp',
    base = Hh - 24,
    y0 = 22,
    yB = two ? base - Math.min(96, Hh * 0.3) : base,
    font = (n, w = 500) => {
      c.font = `${w} ${n}px system-ui, sans-serif`;
    };
  const all = hs
      .map(val)
      .filter((v) => v != null)
      .concat(m === 'wind' ? hs.map((h) => h.gust || 0) : []),
    mx = Math.max(...all),
    mn = Math.min(...all);
  const step =
    m === 'temp'
      ? mx - mn > 14
        ? 5
        : mx - mn > 7
          ? 3
          : 2
      : m === 'rain' || m === 'hum'
        ? 25
        : m === 'uv'
          ? 2
          : m === 'wind'
            ? mx > 45
              ? 20
              : mx > 20
                ? 10
                : 5
            : mx > 80
              ? 40
              : 20;
  const lo = m === 'temp' ? Math.floor((mn - 0.6) / step) * step : 0,
    hi =
      m === 'rain' || m === 'hum'
        ? 100
        : m === 'uv'
          ? Math.max(6, Math.ceil(mx / 2) * 2)
          : m === 'temp'
            ? Math.ceil((mx + 0.6) / step) * step
            : Math.max(step * 2, Math.ceil((mx * 1.05) / step) * step);
  const bot = two ? yB - 26 : base,
    Y = (v) => bot - ((v - lo) / (hi - lo)) * (bot - y0),
    now = WS.now,
    unit = m === 'temp' ? '°' : m === 'rain' || m === 'hum' ? '%' : '';
  const hline = (y, s) => {
    c.strokeStyle = 'rgba(255,255,255,.09)';
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(0, Math.round(y) + 0.5);
    c.lineTo(x1, Math.round(y) + 0.5);
    c.stroke();
    c.fillStyle = '#98a2b8';
    font(12.5);
    c.textAlign = 'left';
    c.fillText(s, x1 + 8, y + 4);
  };
  for (let v = lo; v <= hi + 0.01; v += step) hline(Y(v), v + unit);
  c.textAlign = 'center';
  [0, 6, 12, 18].forEach((h) => {
    const x = (h / 24) * x1;
    c.strokeStyle = 'rgba(255,255,255,.07)';
    c.beginPath();
    c.moveTo(Math.round(x) + 0.5, 4);
    c.lineTo(Math.round(x) + 0.5, base);
    c.stroke();
    c.fillStyle = '#98a2b8';
    font(12.5);
    c.textAlign = 'left';
    c.fillText(String(h).padStart(2, '0') + ':00', x + 4, Hh - 6);
  });
  const bars = (y1, ya, f) =>
    hs.forEach((h, i) => {
      // columns: rounded at the data end only, past hours fainter
      const v = f(h);
      if (!v) return;
      const w = Math.min(24, x1 / 24 - 4),
        t = ((y1 - ya) * v) / 100,
        r = Math.min(4, t);
      c.globalAlpha = i < now ? 0.35 : 1;
      c.fillStyle = '#5aa9ff';
      c.beginPath();
      c.moveTo(X(i) - w / 2, y1);
      c.lineTo(X(i) - w / 2, y1 - t + r);
      c.quadraticCurveTo(X(i) - w / 2, y1 - t, X(i) - w / 2 + r, y1 - t);
      c.lineTo(X(i) + w / 2 - r, y1 - t);
      c.quadraticCurveTo(X(i) + w / 2, y1 - t, X(i) + w / 2, y1 - t + r);
      c.lineTo(X(i) + w / 2, y1);
      c.fill();
      c.globalAlpha = 1;
    });
  const line = (f, stroke, fill, w = 2.5) => {
    const p = hs
      .map((h, i) => [X(i), f(h)])
      .filter((q) => q[1] != null)
      .map((q) => [q[0], Y(q[1])]);
    if (p.length < 2) return;
    const path = () => {
      c.beginPath();
      c.moveTo(p[0][0], p[0][1]);
      for (let i = 1; i < p.length; i++) {
        const a = p[i - 1],
          b = p[i],
          q = (a[0] + b[0]) / 2;
        c.bezierCurveTo(q, a[1], q, b[1], b[0], b[1]);
      }
    };
    const draw = () => {
      if (fill) {
        path();
        c.lineTo(p[p.length - 1][0], bot);
        c.lineTo(p[0][0], bot);
        c.closePath();
        c.fillStyle = fill;
        c.fill();
      }
      path();
      c.strokeStyle = stroke;
      c.lineWidth = w;
      c.lineJoin = c.lineCap = 'round';
      c.stroke();
    };
    if (now > 0) {
      c.save();
      c.globalAlpha = 0.35;
      c.beginPath();
      c.rect(0, 0, X(now), Hh);
      c.clip();
      draw();
      c.restore();
      c.save();
      c.beginPath();
      c.rect(X(now), 0, W, Hh);
      c.clip();
      draw();
      c.restore();
    } else draw();
  };
  const vert = (stops, a) => {
    const g = c.createLinearGradient(0, Y(hi), 0, Y(lo));
    stops.forEach(([v, col]) => {
      const q = (hi - v) / (hi - lo);
      if (q >= 0 && q <= 1)
        g.addColorStop(q, a ? col.replace('rgb(', 'rgba(').replace(')', `,${a})`) : col);
    });
    return g;
  };
  const ramp = (n, fn) =>
      Array.from({ length: n + 1 }, (_, i) => {
        const v = lo + ((hi - lo) * i) / n;
        return [v, fn(v)];
      }),
    uvc = (v) =>
      rgbC(
        hex(
          v < 3
            ? '#5fd38a'
            : v < 6
              ? '#f3d64e'
              : v < 8
                ? '#ff9f43'
                : v < 11
                  ? '#ff5a45'
                  : '#b06cff',
        ),
      ),
    aqc = (v) =>
      rgbC(
        hex(
          v <= 20
            ? '#57d0c4'
            : v <= 40
              ? '#6fd08a'
              : v <= 60
                ? '#f3d64e'
                : v <= 80
                  ? '#ff9f43'
                  : v <= 100
                    ? '#ff5a45'
                    : '#c05a9a',
        ),
      );
  if (m === 'rain') bars(bot, y0, (h) => h.rain);
  else if (m === 'wind') {
    line((h) => h.gust, '#d9822b', null, 2);
    line(val, '#5aa9ff', 'rgba(90,169,255,.13)');
  } else if (m === 'hum') line(val, '#4fc3d9', 'rgba(79,195,217,.13)');
  else {
    const s = ramp(12, m === 'temp' ? tCol : m === 'uv' ? uvc : aqc);
    line(val, vert(s), vert(s, 0.14));
  }
  if (two) {
    // second, separate little graph: chance of rain
    c.strokeStyle = 'rgba(255,255,255,.09)';
    c.beginPath();
    c.moveTo(0, base + 0.5);
    c.lineTo(x1, base + 0.5);
    c.stroke();
    c.fillStyle = '#98a2b8';
    font(12.5, 600);
    c.textAlign = 'left';
    c.fillText('Chance of rain', 4, yB + 2);
    font(12.5);
    c.fillText('100%', x1 + 8, yB + 12);
    c.fillText('0%', x1 + 8, base + 2);
    bars(base, yB + 9, (h) => h.rain);
  }
  if (m === 'wind') {
    font(13, 600);
    c.textAlign = 'left';
    [
      ['#5aa9ff', 'Wind'],
      ['#d9822b', 'Gusts'],
    ].forEach(([col, s], i) => {
      c.fillStyle = col;
      c.fillRect(6 + i * 74, 8, 12, 3);
      c.fillStyle = '#dfe4ef';
      c.fillText(s, 23 + i * 74, 14);
    });
  }
  const dot = (i, r = 5) => {
    const v = val(hs[i]);
    if (v == null) return;
    c.fillStyle = '#1a2130';
    c.beginPath();
    c.arc(X(i), Y(v), r + 2.5, 0, 7);
    c.fill();
    c.fillStyle = '#fff';
    c.beginPath();
    c.arc(X(i), Y(v), r, 0, 7);
    c.fill();
  };
  if (WS.at >= 0) {
    c.strokeStyle = 'rgba(255,255,255,.6)';
    c.lineWidth = 1.5;
    c.beginPath();
    c.moveTo(X(WS.at), 2);
    c.lineTo(X(WS.at), base);
    c.stroke();
    dot(WS.at, 6);
  } else {
    if (m !== 'rain') {
      font(14, 700);
      c.fillStyle = '#fff';
      c.textAlign = 'center';
      const put = (h, up) => {
        const i = hs.indexOf(h),
          x = Math.max(18, Math.min(x1 - 18, X(i)));
        c.fillText(m === 'temp' ? deg(val(h)) : Math.round(val(h)), x, Y(val(h)) + (up ? -11 : 21));
      };
      put(top, true);
      if (m === 'temp' && low !== top) put(low, false);
    }
    if (now >= 0) dot(now);
  }
}
{
  const cv = $('wsCv'),
    at = (e) => {
      const r = cv.getBoundingClientRect(),
        i = Math.max(0, Math.min(23, Math.floor(((e.clientX - r.left) / (r.width - 48)) * 24)));
      if (i !== WS.at && WS.hs && WS.hs[i]) {
        WS.at = i;
        wsDraw();
      }
    };
  cv.addEventListener('pointerdown', (e) => {
    try {
      cv.setPointerCapture(e.pointerId);
    } catch (x) {}
    WS.drag = true;
    at(e);
  });
  cv.addEventListener('pointermove', (e) => {
    if (WS.drag) at(e);
  });
  ['pointerup', 'pointercancel'].forEach((n) =>
    cv.addEventListener(n, () => {
      WS.drag = false;
      clearTimeout(WS.t);
      WS.t = setTimeout(() => {
        if (!WS.drag) {
          WS.at = -1;
          if ($('wxModal').classList.contains('show')) wsDraw();
        }
      }, 4000);
    }),
  );
  $('wsDays').addEventListener('click', (e) => {
    const b = e.target.closest('[data-day]');
    if (b) {
      WS.date = b.dataset.day;
      WS.at = -1;
      wsDraw();
    }
  });
  $('wsTabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-m]');
    if (b) {
      WS.m = b.dataset.m;
      WS.at = -1;
      wsDraw();
    }
  });
  pagesEl.querySelector('[data-page="weather"]').addEventListener('click', (e) => {
    const a = e.target.closest('[data-day]'),
      b = e.target.closest('[data-wx]');
    if (a) wsOpen('temp', a.dataset.day);
    else if (b) wsOpen(b.dataset.wx);
  });
}

// Rain radar: RainViewer frames over Esri's dark grey map, tiles placed by hand (no map library to load).
// CARTO's dark map would need an API key in the browser.
const ESRI = 'https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/';
const RD = { z: 7, frames: [], idx: 0, playing: true, loadedAt: 0, key: '', hold: 0 };
const lonLatPx = (lon, lat, z) => {
  const n = 256 * 2 ** z,
    s = Math.sin((lat * Math.PI) / 180);
  return [((lon + 180) / 360) * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n];
};
function radarTiles() {
  const m = $('rdMap'),
    W = m.clientWidth,
    H = m.clientHeight,
    n = 2 ** RD.z;
  if (!W || !H) return null;
  const [cx, cy] = lonLatPx(RD.lon, RD.lat, RD.z),
    x0 = cx - W / 2,
    y0 = cy - H / 2,
    out = [];
  for (let tx = Math.floor(x0 / 256); tx <= Math.floor((x0 + W) / 256); tx++)
    for (
      let ty = Math.max(0, Math.floor(y0 / 256));
      ty <= Math.min(n - 1, Math.floor((y0 + H) / 256));
      ty++
    )
      out.push({
        x: ((tx % n) + n) % n,
        y: ty,
        left: Math.round(tx * 256 - x0),
        top: Math.round(ty * 256 - y0),
      });
  return out;
}
const tileHtml = (ts, url) =>
  ts
    .map((t) => `<img alt="" src="${url(t.x, t.y)}" style="left:${t.left}px;top:${t.top}px">`)
    .join('');
async function radarLoad(force) {
  const w = lastWx;
  if (!w || w.lat == null || PAGES[page] !== 'weather') return;
  const key = `${w.lat},${w.lon},${RD.z}`;
  if (!force && key === RD.key && Date.now() - RD.loadedAt < 10 * 60000) return;
  RD.lat = w.lat;
  RD.lon = w.lon;
  const ts = radarTiles(),
    z = RD.z;
  if (!ts) return;
  RD.key = key;
  RD.loadedAt = Date.now();
  const sub = (x, y) => 'abcd'[(x + y) & 3];
  html(
    $('rdBase'),
    tileHtml(ts, (x, y) => `${ESRI}World_Dark_Gray_Base/MapServer/tile/${z}/${y}/${x}`),
  );
  html(
    $('rdLabels'),
    tileHtml(ts, (x, y) => `${ESRI}World_Dark_Gray_Reference/MapServer/tile/${z}/${y}/${x}`),
  );
  try {
    const m = await (await fetch('https://api.rainviewer.com/public/weather-maps.json')).json();
    // outside data goes into HTML below: accept only a plain https host and a plain tile path, nothing else
    if (!/^https:\/\/[a-z0-9.-]+$/i.test(String(m.host))) throw new Error('unexpected radar host');
    const ok = (f) => f && /^\/[\w\/.-]+$/.test(String(f.path));
    const past = ((m.radar && m.radar.past) || []).filter(ok),
      cast = ((m.radar && m.radar.nowcast) || []).filter(ok);
    RD.frames = [...past, ...cast];
    RD.pastN = past.length;
    html(
      $('rdFrames'),
      RD.frames
        .map(
          (f) =>
            `<div>${tileHtml(ts, (x, y) => `${m.host}${f.path}/256/${z}/${x}/${y}/4/1_1.png`)}</div>`,
        )
        .join(''),
    );
    RD.idx = Math.max(0, RD.pastN - 1);
    showFrame();
    $('rdMsg').classList.remove('on');
  } catch (e) {
    $('rdMsg').textContent = 'Radar unavailable right now';
    $('rdMsg').classList.add('on');
  }
}
function showFrame() {
  const fs = $('rdFrames').children;
  for (let i = 0; i < fs.length; i++) fs[i].classList.toggle('on', i === RD.idx);
  const f = RD.frames[RD.idx];
  if (!f) return;
  const t = new Date(f.time * 1000).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  $('rdTime').textContent = (RD.idx >= RD.pastN ? 'forecast ' : '') + t;
  $('rdProg').style.width = ((RD.idx + 1) / RD.frames.length) * 100 + '%';
}
setInterval(() => {
  // animate only while the Weather page is actually on screen
  if (
    !RD.playing ||
    !RD.frames.length ||
    PAGES[page] !== 'weather' ||
    moving ||
    document.hidden ||
    desk.classList.contains('show')
  )
    return;
  if (RD.idx === RD.frames.length - 1 && RD.hold++ < 3) return; // linger on the newest frame
  RD.hold = 0;
  RD.idx = (RD.idx + 1) % RD.frames.length;
  showFrame();
}, 550);
$('rdPlay').addEventListener('click', () => {
  RD.playing = !RD.playing;
  $('rdPlay')
    .querySelector('use')
    .setAttribute('href', RD.playing ? '#i-pause' : '#i-play');
});
$('rdIn').addEventListener('click', () => {
  if (RD.z < 7) {
    RD.z++;
    radarLoad(true);
  }
});
$('rdOut').addEventListener('click', () => {
  if (RD.z > 3) {
    RD.z--;
    radarLoad(true);
  }
});
