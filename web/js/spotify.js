// Spotify library (right half of the media page)
// The PC talks to Spotify (Web API, connected once at 127.0.0.1:8765/spotify on the laptop); this sheet browses
// your playlists / albums / liked songs / search and starts music where Spotify is playing (else on the PC).
const SP = { stack: [], tab: 'home', cache: new Map(), req: 0, ready: null, list: [] };
const spSheet = $('spSheet'),
  spBody = $('spBody');
const PLAY_SVG = '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M7 4.5v15l12-7.5z"/></svg>';
const SHUF_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/></svg>';
const spKey = (c) =>
  new URLSearchParams({
    v: c.v === 'playlists' || c.v === 'albums' ? 'home' : c.v,
    id: c.id || '',
    q: c.q || '',
    offset: c.offset || 0,
  }).toString();
const spFresh = (k) => {
  const h = SP.cache.get(k);
  return h && Date.now() - h.t < 300000 ? h.j : null;
}; // 5 min on this side
async function spGet(c) {
  const k = spKey(c),
    hit = spFresh(k);
  if (c.v !== 'queue' && hit) return hit;
  const j = await api('/api/spotify?' + k);
  SP.cache.set(k, { t: Date.now(), j });
  return j;
}
const spImg = (u) =>
  u
    ? `<img loading="lazy" decoding="async" referrerpolicy="no-referrer" alt="" src="${esc(u)}">`
    : '<div class="ph"></div>';
const spTile = (x) =>
  `<button class="sp-tile${x.k === 'artist' ? ' round' : ''}" data-open="${x.k}" data-id="${esc(x.id)}">${spImg(x.img)}<b>${esc(x.name)}</b><span>${esc(x.sub || '')}</span></button>`;
const spGrid = (xs) =>
  xs && xs.length
    ? `<div class="sp-grid">${xs.map(spTile).join('')}</div>`
    : '<div class="sub">Nothing here</div>';
function spRows(ts, ctx, nowUri) {
  // tracks; tapping one plays it inside its album/playlist (ctx) or this list
  SP.list = ts || [];
  return `<div class="sp-rows">${SP.list
    .map(
      (t) =>
        `<div class="sp-row${t.uri === nowUri ? ' now' : ''}" data-play="${esc(t.uri)}"${ctx ? ` data-ctx="${esc(ctx)}"` : ''} data-name="${esc(t.name)}">` +
        `${spImg(t.img)}<span class="t"><b>${esc(t.name)}</b><span>${esc(t.sub)}</span></span><span class="d">${t.ms ? mmss(t.ms / 1000) : ''}</span>` +
        `<button class="qadd" data-queue="${esc(t.uri)}" aria-label="Add to queue">+</button></div>`,
    )
    .join('')}</div>`;
}
const spHero = (j, round, acts = true) =>
  `<div class="sp-hero${round ? ' round' : ''}">${spImg(j.img)}<div><h3>${esc(j.title || '')}</h3><div class="sub">${esc(j.sub || '')}</div>` +
  (acts
    ? `<div class="sp-acts"><button class="play" data-playall="1">${PLAY_SVG}Play</button><button data-playall="shuffle">${SHUF_SVG}Shuffle</button></div>`
    : '') +
  '</div></div>';
const SP_VIEWS = {
  home: (j) =>
    `<h4>Recently played</h4>${spGrid(j.recent)}<h4>Your playlists</h4>${spGrid((j.playlists || []).slice(0, 12))}` +
    `<h4>Saved albums</h4>${spGrid((j.albums || []).slice(0, 12))}`,
  playlists: (j) => spGrid(j.playlists),
  albums: (j) => spGrid(j.albums),
  liked: (j, c) =>
    `<div class="sp-acts" style="margin-bottom:10px"><button class="play" data-playall="1">${PLAY_SVG}Play</button><button data-playall="shuffle">${SHUF_SVG}Shuffle</button>` +
    `<span class="sub" style="align-self:center">${j.total} songs</span></div>${spRows(c.tracks || j.tracks)}` +
    ((c.tracks || j.tracks).length < j.total
      ? '<button class="sp-more" data-more>Show more</button>'
      : ''),
  playlist: (j) => spHero(j) + spRows(j.tracks, j.uri),
  album: (j) => spHero(j) + spRows(j.tracks, j.uri),
  artist: (j) => spHero(j, true) + `<h4>Albums and singles</h4>${spGrid(j.albums)}`,
  search: (j) =>
    !j.tracks
      ? '<div class="sp-msg">Type at least 2 letters</div>'
      : `<h4>Songs</h4>${spRows(j.tracks)}<h4>Artists</h4>${spGrid(j.artists)}<h4>Albums</h4>${spGrid(j.albums)}<h4>Playlists</h4>${spGrid(j.playlists)}`,
  queue: (j) =>
    `<div class="sp-acts" style="margin-bottom:6px"><button data-shuffle="${j.shuffle ? '' : '1'}" class="${j.shuffle ? 'sel' : ''}">${SHUF_SVG}Shuffle ${j.shuffle ? 'on' : 'off'}</button>` +
    `${j.device ? `<span class="sub" style="align-self:center">Playing on ${esc(j.device)}</span>` : ''}</div>` +
    (j.now
      ? `<h4>Now playing</h4>${spRows([j.now], null, j.now.uri).replace('class="sp-rows"', 'class="sp-rows nowrow"')}`
      : '<div class="sp-msg">Nothing is playing</div>') +
    (j.tracks && j.tracks.length ? `<h4>Up next</h4>${spRows(j.tracks)}` : ''),
};
const spCur = () => SP.stack[SP.stack.length - 1];
async function spShow() {
  if (!SP.stack.length) SP.stack = [{ v: SP.tab }];
  const c = spCur(),
    my = ++SP.req;
  SP.shown = true;
  spSheet.classList.toggle('deep', SP.stack.length > 1);
  spSheet.classList.toggle('sound', SP.tab === 'sound');
  each('#spTabs button', (b) => b.classList.toggle('sel', b.dataset.v === SP.tab));
  if (SP.tab === 'sound') return;
  if (SP.ready === false) {
    spBody.innerHTML =
      '<div class="sp-msg">Spotify isn\'t connected yet.<br>On the laptop, open <code>http://127.0.0.1:8765/spotify</code> and follow the 3 steps (once).</div>';
    return;
  }
  if (!spFresh(spKey(c)) || c.v === 'queue')
    spBody.innerHTML = '<div class="sp-msg">Loading…</div>';
  try {
    const j = await spGet(c);
    if (my !== SP.req) return;
    spBody.innerHTML = SP_VIEWS[c.v](j, c);
    spBody.scrollTop = c.scroll || 0;
  } catch (e) {
    if (my === SP.req) spBody.innerHTML = `<div class="sp-msg">${esc(e.message)}</div>`;
  }
}
function spOpen(c) {
  const cur = spCur();
  if (cur) cur.scroll = spBody.scrollTop;
  SP.stack.push(c);
  spShow();
  if (PHONE) spSheet.scrollIntoView({ block: 'start' });
}
function spTab(v) {
  SP.tab = v;
  SP.stack = [{ v }];
  $('spQ').value = '';
  if (v !== 'search') localStorage.setItem('spTab', v);
  spShow();
}
SP.tab = ['home', 'playlists', 'albums', 'liked', 'queue', 'sound'].includes(
  localStorage.getItem('spTab'),
)
  ? localStorage.getItem('spTab')
  : 'home';
spSheet.classList.toggle('sound', SP.tab === 'sound');
$('spTabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-v]');
  if (b) spTab(b.dataset.v);
});
$('spBack').addEventListener('click', () => {
  if (SP.stack.length > 1) {
    SP.stack.pop();
    spShow();
  }
});
$('spQ').addEventListener('input', () => {
  clearTimeout(SP.qt);
  SP.qt = setTimeout(() => {
    const q = $('spQ').value.trim();
    if (q.length < 2) {
      if (SP.tab === 'search') spTab('home');
      return;
    }
    SP.tab = 'search';
    SP.stack = [{ v: 'search', q }];
    spShow();
  }, 450);
});
$('spQ').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    $('spQ').blur();
  }
});
async function spPlay(body, el, what) {
  el.classList.add('flash');
  const res = await act('spotify.play', body);
  el.classList.remove('flash');
  if (res) toast('▶ ' + what, true);
}
spBody.addEventListener('click', async (e) => {
  const c = spCur();
  const q = e.target.closest('[data-queue]');
  if (q) {
    if (await act('spotify.queue', { uri: q.dataset.queue }, q)) toast('Added to the queue', true);
    return;
  }
  const o = e.target.closest('[data-open]');
  if (o) return spOpen({ v: o.dataset.open, id: o.dataset.id });
  const all = e.target.closest('[data-playall]');
  if (all) {
    const j = spFresh(spKey(c)) || {},
      shuffle = all.dataset.playall === 'shuffle';
    const body = j.uri ? { context: j.uri } : { uris: SP.list.map((t) => t.uri) };
    if (shuffle) body.shuffle = true;
    else if (!j.uri && SP.list[0]) body.track = SP.list[0].uri;
    return spPlay(body, all, (j.title || 'Liked songs') + (shuffle ? ' (shuffled)' : ''));
  }
  const sh = e.target.closest('[data-shuffle]');
  if (sh) {
    if (await act('spotify.shuffle', { on: !!sh.dataset.shuffle }, sh)) setTimeout(spShow, 400);
    return;
  }
  if (e.target.closest('[data-more]')) {
    const j = spFresh(spKey(c)),
      have = c.tracks || j.tracks;
    try {
      const nx = await api(
        '/api/spotify?' + new URLSearchParams({ v: 'liked', offset: have.length }),
      );
      c.tracks = have.concat(nx.tracks);
      c.scroll = spBody.scrollTop;
      spBody.innerHTML = SP_VIEWS.liked(j, c);
      spBody.scrollTop = c.scroll;
    } catch (err) {
      toast('Failed: ' + err.message);
    }
    return;
  }
  const r = e.target.closest('[data-play]');
  if (r) {
    const body = r.dataset.ctx
      ? { context: r.dataset.ctx, track: r.dataset.play }
      : { uris: SP.list.map((t) => t.uri), track: r.dataset.play };
    return spPlay(body, r, r.dataset.name);
  }
});
