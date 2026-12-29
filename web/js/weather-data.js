// Shared by the standby screen and the weather page
let deskWx = null,
  deskAuto = null;
const hm = (iso) => {
  const t = String(iso).slice(11, 16).split(':');
  return +t[0] * 60 + +t[1];
}; // "2024-01-31T07:36" -> minutes
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const nowMin = () => {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
};
const bedMin = () => {
  const [h, m] = String((deskAuto && deskAuto.bedtime) || '23:30')
    .split(':')
    .map(Number);
  return h * 60 + (m || 0);
};
const cards = (sel, fn) => desk.querySelectorAll(sel).forEach(fn);
// Weather data: more than the server sends (feels like, UV, wind per hour, yesterday, air quality), fetched by the
// page itself from Open-Meteo. It needs no key and works with the PC off. The server's numbers are the fallback.
const WM = { key: '', at: 0, retry: 0, busy: false, X: null };
try {
  const c = JSON.parse(localStorage.getItem('wxMore') || 'null');
  if (c && c.v === 1 && Date.now() - c.at < 6 * 36e5) {
    WM.X = c;
    WM.at = c.at;
    WM.key = c.key;
  }
} catch (e) {}
const isT = (t) => /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(t),
  numOr = (v) => (typeof v === 'number' && isFinite(v) ? v : null);
async function wxMore() {
  const w = lastWx;
  if (!w || w.lat == null || WM.busy || document.hidden || Date.now() < WM.retry) return;
  const key = `${w.lat},${w.lon}`;
  if (key === WM.key && Date.now() - WM.at < 15 * 60000) return;
  WM.busy = true;
  const get = async (u) => {
    const c = new AbortController(),
      t = setTimeout(() => c.abort(), 12000);
    try {
      const r = await fetch(u, { signal: c.signal });
      if (!r.ok) throw new Error(r.status);
      return await r.json();
    } finally {
      clearTimeout(t);
    }
  };
  const at = `latitude=${+w.lat}&longitude=${+w.lon}&timezone=auto`;
  try {
    const [j, a] = await Promise.all([
      get(
        `https://api.open-meteo.com/v1/forecast?${at}&past_days=1&forecast_days=8&current=dew_point_2m,visibility` +
          '&hourly=temperature_2m,apparent_temperature,weather_code,precipitation_probability,precipitation,is_day,wind_speed_10m,wind_gusts_10m,wind_direction_10m,relative_humidity_2m,uv_index' +
          '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,sunrise,sunset,uv_index_max',
      ),
      get(
        `https://air-quality-api.open-meteo.com/v1/air-quality?${at}&forecast_days=5&hourly=european_aqi,dust,pm2_5,alder_pollen,birch_pollen,grass_pollen,mugwort_pollen,olive_pollen,ragweed_pollen`,
      ).catch(() => null),
    ]);
    const h = j.hourly,
      d = j.daily,
      n = (k, i) => numOr((h[k] || [])[i]),
      m = (k, i) => numOr((d[k] || [])[i]),
      air = {};
    const POL = {
      alder_pollen: 'alder',
      birch_pollen: 'birch',
      grass_pollen: 'grass',
      mugwort_pollen: 'mugwort',
      olive_pollen: 'olive',
      ragweed_pollen: 'ragweed',
    };
    if (a && a.hourly)
      a.hourly.time.forEach((t, i) => {
        const v = (k) => numOr((a.hourly[k] || [])[i]);
        let pn = '',
          pv = 0;
        for (const k in POL)
          if ((v(k) || 0) > pv) {
            pv = v(k);
            pn = POL[k];
          }
        air[t] = { aqi: v('european_aqi'), dust: v('dust'), pm: v('pm2_5'), pv, pn };
      });
    const H = h.time
      .map((t, i) => ({
        t,
        temp: n('temperature_2m', i),
        feels: n('apparent_temperature', i),
        code: n('weather_code', i) ?? 3,
        rain: n('precipitation_probability', i) ?? 0,
        mm: n('precipitation', i) ?? 0,
        day: !!h.is_day[i],
        wind: n('wind_speed_10m', i),
        gust: n('wind_gusts_10m', i),
        dir: n('wind_direction_10m', i),
        hum: n('relative_humidity_2m', i),
        uv: n('uv_index', i),
        ...(air[t] || {}),
      }))
      .filter((x) => isT(x.t) && x.temp != null);
    const D = d.time
      .map((t, i) => ({
        date: t,
        code: m('weather_code', i) ?? 3,
        max: m('temperature_2m_max', i),
        min: m('temperature_2m_min', i),
        rain: m('precipitation_probability_max', i) ?? 0,
        mm: m('precipitation_sum', i) ?? 0,
        uv: m('uv_index_max', i),
        rise: d.sunrise[i],
        set: d.sunset[i],
      }))
      .filter((x) => isT(x.rise) && isT(x.set) && x.max != null);
    if (H.length < 24 || !D.length) throw new Error('empty forecast');
    WM.X = {
      v: 1,
      key,
      at: Date.now(),
      off: numOr(j.utc_offset_seconds) || 0,
      dew: numOr((j.current || {}).dew_point_2m),
      vis: numOr((j.current || {}).visibility),
      H,
      D,
    };
    WM.key = key;
    WM.at = WM.X.at;
    try {
      localStorage.setItem('wxMore', JSON.stringify(WM.X));
    } catch (e) {}
    wpKey = '';
    deskWeather(lastWx);
    if (showing('weather')) renderWxPage(lastWx);
  } catch (e) {
    WM.retry = Date.now() + 3 * 60000;
  } finally {
    WM.busy = false;
  }
}
setInterval(wxMore, 20000);
// one shape for everything below: H hours (yesterday 00:00 … a week ahead), D days (today first), i = this hour
let WXC = { k: '', d: null };
function wxData() {
  const w = lastWx || deskWx;
  if (!w) return null;
  const X = WM.X && WM.key === `${w.lat},${w.lon}` ? WM.X : null;
  const local = new Date(
      Date.now() + (X ? X.off * 1000 : -new Date().getTimezoneOffset() * 60000),
    ).toISOString(),
    hr = local.slice(0, 13) + ':00',
    day = local.slice(0, 10);
  const k = hr + (X ? X.at : 0) + w.temp + w.code + w.lat;
  if (WXC.k === k) return WXC.d;
  let H, D;
  if (X && X.H.some((h) => h.t === hr)) {
    H = X.H;
    D = X.D;
  } else {
    H = (w.hours || [])
      .filter((h) => isT(h.time))
      .map((h) => ({
        t: h.time,
        temp: h.temp,
        feels: h.temp,
        code: h.code,
        rain: h.rain || 0,
        mm: h.mm || 0,
        day: h.day,
        wind: h.wind,
      }));
    D = (w.days || []).map((d, i) => ({
      ...d,
      rain: d.rain || 0,
      rise: ((w.sun || [])[i] || [])[0] || d.date + 'T07:00',
      set: ((w.sun || [])[i] || [])[1] || d.date + 'T18:00',
    }));
  }
  const i = Math.max(
      0,
      H.findIndex((h) => h.t === hr),
    ),
    y = D.find((d) => d.date < day) || null;
  WXC = { k, d: { w, X, H, i, hr, day, y, D: D.filter((d) => d.date >= day).slice(0, 7) } };
  return WXC.d;
}

// The forecast in plain words
const isSnow = (c) => (c >= 71 && c <= 77) || c === 85 || c === 86,
  isWet = (c) => c >= 51 && !isSnow(c),
  isFog = (c) => c === 45 || c === 48;
const hh = (t) => t.slice(11, 16),
  Cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const wetH = (h) => (h.mm >= 0.1 && h.rain >= 35) || (h.code >= 51 && h.rain >= 45);
const skyOf = (h) =>
  h.code >= 95 && h.rain >= 30
    ? 'storm'
    : wetH(h)
      ? isSnow(h.code)
        ? 'snow'
        : 'rain'
      : isFog(h.code)
        ? 'fog'
        : h.code === 3 || h.code >= 51
          ? 'cloud'
          : h.code === 2
            ? 'part'
            : 'clear';
const SKYW = {
  storm: 'thunderstorms',
  rain: 'rain',
  snow: 'snow',
  fog: 'fog',
  cloud: 'cloudy',
  part: 'partly cloudy',
  clear: 'clear',
};
// the next 18 hours as stretches of the same weather; a lone odd hour doesn't count as a change
function wxRuns(d, n = 18) {
  const hs = d.H.slice(d.i, d.i + n),
    runs = [];
  hs.forEach((h, k) => {
    let s = skyOf(h);
    const nx = hs[k + 1] && skyOf(hs[k + 1]),
      last = runs[runs.length - 1];
    if (last && s !== last.s && nx === last.s && s !== 'storm') s = last.s;
    if (last && last.s === s) {
      last.n++;
      last.to = h.t;
    } else runs.push({ s, from: h.t, to: h.t, n: 1, day: h.day });
  });
  runs.forEach((r, k) => {
    r.end = runs[k + 1] ? runs[k + 1].from : null;
  });
  return runs;
}
function wxSentence(d) {
  const runs = wxRuns(d),
    a = runs[0];
  if (!a) return '';
  const wet = (s) => s === 'rain' || s === 'snow' || s === 'storm' || s === 'fog',
    name = (r) => (r.s === 'clear' && r.day ? 'sunny' : SKYW[r.s]);
  const span = (r) =>
    r.end
      ? r.n > 1
        ? `from ${hh(r.from)} to ${hh(r.end)}`
        : `around ${hh(r.from)}`
      : `from ${hh(r.from)}`;
  const out = [
    wet(a.s)
      ? `${Cap(name(a))} ${a.end ? 'until ' + hh(a.end) : 'for the rest of the day'}`
      : `${Cap(name(a))} ${runs.length === 1 ? (a.day ? 'all day' : 'all night') : a.day ? 'for now' : 'tonight'}`,
  ];
  const later = runs.slice(1),
    ev = later.filter((r) => wet(r.s)).slice(0, 2);
  if (ev.length) ev.forEach((r) => out.push(`${r.s === a.s ? 'again' : name(r)} ${span(r)}`));
  else if (later[0] && wet(a.s)) out.push(`then ${name(later[0])}`);
  else if (later[0])
    out.push(
      `${name(later.find((r) => r.n > 2) || later[0])} from ${hh((later.find((r) => r.n > 2) || later[0]).from)}`,
    );
  const g = Math.max(...d.H.slice(d.i, d.i + 12).map((h) => h.gust || 0));
  return out.join(', ') + '.' + (g >= 40 ? ` Gusts up to ${Math.round(g)} km/h.` : '');
}
const rainSpan = (hs) => {
  const a = hs.findIndex(wetH);
  if (a < 0) return null;
  let b = a,
    k = a,
    gap = false;
  while (++k < hs.length && k - b <= 3)
    if (wetH(hs[k])) {
      if (k - b > 1) gap = true;
      b = k;
    }
  return { from: hs[a].t, to: hs[b + 1] ? hs[b + 1].t : null, n: b - a + 1, gap };
};
// what to wear: from what the day FEELS like between 08:00 and 20:00, and the rain in those hours
function dayAdvice(d, date, name, from = 8) {
  const hs = d.H.filter(
    (h) =>
      h.t.slice(0, 10) === date &&
      +h.t.slice(11, 13) >= Math.min(from, 17) &&
      +h.t.slice(11, 13) <= 20,
  );
  if (hs.length < 3) return null;
  const f = hs.map((h) => h.feels ?? h.temp),
    lo = Math.min(...f),
    hi = Math.max(...f),
    avg = f.reduce((a, b) => a + b, 0) / f.length;
  const mm = hs.reduce((a, h) => a + h.mm, 0),
    pr = Math.max(...hs.map((h) => h.rain)),
    gust = Math.max(...hs.map((h) => h.gust || 0)),
    uv = Math.max(...hs.map((h) => h.uv || 0));
  const snow = hs.some((h) => isSnow(h.code) && h.rain >= 40),
    storm = hs.some((h) => h.code >= 95 && h.rain >= 30),
    wet = snow || storm || (mm >= 1 && pr >= 50),
    maybe = !wet && (pr >= 35 || mm >= 0.3);
  const sun = hs.filter((h) => h.code <= 1).length > hs.length * 0.6;
  const T =
    avg < 5
      ? 'very cold'
      : avg < 13
        ? 'cold'
        : avg < 18
          ? 'cool'
          : avg < 23
            ? 'mild'
            : avg < 28
              ? 'warm'
              : avg < 33
                ? 'hot'
                : 'very hot';
  const rain = snow ? 'snowing' : storm ? 'stormy' : 'raining',
    cold = T === 'cold' || T === 'very cold',
    umb = gust >= 45 ? 'a raincoat, it is too windy for an umbrella' : 'an umbrella';
  const say =
    `${name} it will be ${T}` +
    (wet
      ? ` and ${rain}`
      : maybe
        ? ' and it may rain'
        : sun && (cold || T === 'cool')
          ? ' but sunny'
          : sun && T !== 'very hot'
            ? ' and sunny'
            : '') +
    '.';
  const boots = snow ? 'wear boots and a warm coat' : 'wear boots and a raincoat';
  const warm = T === 'very cold' ? 'Wear a heavy coat, a scarf and gloves' : 'Dress warm';
  let wear;
  if (cold) wear = warm + (wet ? `, ${boots}` : maybe ? ` and take ${umb}` : '');
  else if (wet) wear = T === 'cool' || T === 'mild' ? Cap(boots) : `Take ${umb}`;
  else if (T === 'cool') wear = 'Take a jacket' + (maybe ? ` and ${umb}` : '');
  else if (T === 'mild')
    wear = maybe ? `Take a light jacket and ${umb}` : 'A light jacket is enough';
  else if (T === 'warm') wear = 'A T-shirt is enough' + (maybe ? `, but take ${umb}` : '');
  else
    wear =
      T === 'hot'
        ? 'Dress light and drink water'
        : 'Stay in the shade at midday and drink a lot of water';
  const x = [`Feels like ${Math.round(lo)}° to ${Math.round(hi)}°`],
    r = rainSpan(hs),
    fog =
      hs.find((h) => isFog(h.code)) &&
      hs.find((h, k) => k && !isFog(h.code) && isFog(hs[k - 1].code));
  if (hi - lo >= 9 && lo < 14 && hi > 17) x.push('cold early, warmer later: wear layers');
  if (fog && isFog(hs[0].code)) x.push('fog until ' + hh(fog.t));
  if (r && r.n >= 10) x.push(`${snow ? 'snow' : 'rain'} all day`);
  else if (r)
    x.push(
      `${snow ? 'snow' : 'rain'}${r.gap ? ' on and off' : ''} ${r.n > 1 && r.to ? hh(r.from) + '–' + hh(r.to) : 'from ' + hh(r.from)}`,
    );
  if (gust >= 40) x.push(`gusts ${Math.round(gust)} km/h`);
  if (uv >= 5.5) x.push('strong sun, use sunscreen');
  if (Math.max(...hs.map((h) => h.dust || 0)) >= 60) x.push('Desert dust in the air');
  return { say, wear: wear + '.', more: x.join(' · '), T, wet, maybe, lo, hi };
}
// a day's icon and rain chance from its own hours; for today only the hours still to come
function daySum(d, D) {
  const hs = d.H.filter((h) => h.t.slice(0, 10) === D.date && h.t >= d.hr);
  if (!hs.length) return { code: D.code, rain: D.rain, day: true };
  const rain = Math.max(...hs.map((h) => h.rain)),
    wet = hs.filter(wetH),
    lit = hs.filter((h) => h.day),
    use = lit.length ? lit : hs,
    cnt = {};
  if (wet.length) return { code: Math.max(...wet.map((h) => h.code)), rain, day: true };
  use.forEach((h) => {
    const c = h.code >= 51 ? 3 : h.code;
    cnt[c] = (cnt[c] || 0) + 1;
  });
  return { code: +Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a])[0], rain, day: lit.length > 0 };
}
