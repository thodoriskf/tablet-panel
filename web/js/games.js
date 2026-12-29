// Gaming page: the running game with its play time, or the installed Steam games as covers to start
let startingGame = null; // { id, until }: a cover was tapped and its game isn't running yet

const playTime = (minutes) => {
  const h = Math.floor(minutes / 60),
    m = Math.floor(minutes % 60);
  return [h ? `${h} h` : '', m || !h ? `${m} min` : ''].filter(Boolean).join(' ');
};
const gameArt = (id, kind) =>
  `/api/steam/art?id=${id}&kind=${kind}&t=${encodeURIComponent(token)}`;
const levelClass = (value, warnAt, badAt) =>
  value >= badAt ? 'bad' : value >= warnAt ? 'warn' : '';

function renderGaming(s) {
  if (dcStatus() !== 'on' || !dc.state) dcDraw(); // while connected, the live line draws it
  renderPowerModes(s);
  const sensors = s.sensors || {},
    steam = s.steam || { games: [], now: null };
  const fps = sensors.running && sensors.fps && sensors.fps.fps ? sensors.fps : null;
  // a game from another shop has no cover and no times, but it has FPS
  const game = steam.now || (fps ? { name: fps.app || 'A game' } : null);
  if (game) startingGame = null;
  $('gameCard').classList.toggle('playing', !!game);
  $('gameTitle').textContent = game ? 'Playing now' : 'Your games';
  $('gameHint').textContent = game || !steam.games.length ? '' : 'tap to start';
  if (game) drawRunningGame(game);
  else drawLibrary(steam.games);
  drawGameStats(s, sensors, fps);
}

function drawRunningGame(game) {
  const cover = $('gameCover'),
    key = String(game.id || '');
  if (cover.dataset.game !== key) {
    cover.dataset.game = key;
    cover.classList.toggle('gone', !game.id);
    cover.triedAgain = false;
    if (game.id) cover.src = gameArt(game.id, 'cover');
    html($('gameBackdrop'), game.id ? `<img alt="" src="${gameArt(game.id, 'hero')}">` : '');
  }
  $('gameName').textContent = game.name;
  html(
    $('gameTimes'),
    game.id
      ? `<dt>This time</dt><dd>${playTime(game.secs / 60)}</dd>` +
          `<dt>Today</dt><dd>${playTime(game.today / 60)}</dd>` +
          `<dt>In total</dt><dd>${playTime(game.mins)}</dd>`
      : '',
  );
}

function drawLibrary(games) {
  if (startingGame && Date.now() > startingGame.until) startingGame = null;
  const box = $('gameLibrary');
  const cover = (g) => {
    const starting = startingGame && startingGame.id === String(g.id);
    return (
      `<button data-id="${g.id}" class="${starting ? 'wait' : ''}">` +
      `<span class="cover">${esc(g.name)}<img alt="" src="${gameArt(g.id, 'cover')}"><em>Starting…</em></span>` +
      `<span class="shrink"><b class="ellip">${esc(g.name)}</b>` +
      `<small>${g.mins ? playTime(g.mins) + ' played' : 'not played yet'}</small></span></button>`
    );
  };
  box.style.setProperty('--n', Math.max(2, Math.min(games.length, PHONE ? 3 : 4)));
  box.classList.toggle('few', games.length < 5);
  html(
    box,
    games.map(cover).join('') ||
      '<div class="none">No Steam games are installed on the PC.</div>',
  );
}

function drawGameStats(s, sensors, fps) {
  const parts = [];
  if (fps) {
    const low = fps.low1 ? ` · low ${Math.round(fps.low1)}` : '';
    parts.push(`<span class="fps"><b>${Math.round(fps.fps)}</b> FPS${low}</span>`);
  }
  if (s.gpu)
    parts.push(
      `<span>GPU <b class="${levelClass(s.gpu.temp, 80, 87)}">${s.gpu.temp}°</b> ${s.gpu.load}%</span>`,
    );
  const t = sensors.cpu_temp;
  const temp =
    t != null ? `<b class="${levelClass(t, 85, 95)}">${Math.round(t)}°</b> ` : '';
  parts.push(`<span>CPU ${temp}${Math.round(s.cpu.load)}%</span>`);
  const fans = (sensors.fans || []).map((f) => Math.round(f.rpm));
  if (fans.length) parts.push(`<span>Fans <b>${fans.join(' / ')}</b> rpm</span>`);
  html($('gameStats'), parts.join(''));
}

// The PC is off: say so instead of showing old numbers
function gamingOff() {
  dcClose();
  dc.state = null;
  dcDraw();
  renderPowerModes(null);
  $('gameCard').classList.remove('playing');
  $('gameTitle').textContent = 'Your games';
  $('gameHint').textContent = '';
  $('gameCover').dataset.game = '-';
  html($('gameStats'), '');
  html($('gameLibrary'), '<div class="none">Your games show up when the PC is on.</div>');
}

// A picture that did not come is asked for once more. Without it, the game's name takes its place
$('gameCard').addEventListener(
  'error',
  (e) => {
    const img = e.target;
    img.classList.add('gone');
    if (img.triedAgain) return;
    img.triedAgain = true;
    setTimeout(() => {
      img.src = `${img.src.split('&again=')[0]}&again=${Date.now()}`;
    }, 1500);
  },
  true,
);
$('gameCard').addEventListener('load', (e) => e.target.classList.remove('gone'), true);

$('gameLibrary').addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b || startingGame) return;
  startingGame = { id: b.dataset.id, until: Date.now() + 30000 };
  b.classList.add('wait');
  if (await act('steam.play', { id: b.dataset.id })) return;
  startingGame = null;
  b.classList.remove('wait');
});
