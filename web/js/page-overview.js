// Page overview: long-press the dock or an empty spot
const ovw = $('ovw');
let ovwEd = false,
  pgDraft = null;
function ovwSummary(p) {
  const s = (lastJ && lastJ.stats) || {},
    off = document.body.classList.contains('pcoff');
  if (p === 'dash')
    return !s.cpu
      ? off
        ? 'The PC is asleep'
        : '…'
      : `CPU ${Math.round(s.cpu.load)}%` +
          (s.gpu ? ` · GPU ${s.gpu.temp}°C` : '') +
          ` · RAM ${gb(s.ram.used)} GB`;
  if (p === 'media')
    return np && np.title
      ? `${np.playing ? '▶' : '❚❚'} ${np.title}${np.artist ? ' — ' + np.artist : ''}`
      : 'Nothing playing';
  if (p === 'game') {
    const fps = s.sensors && s.sensors.fps,
      call = s.discord && s.discord.call,
      game = s.steam && s.steam.now;
    const playing = game ? game.name : fps && fps.fps ? fps.app || 'A game' : '';
    return [playing, call ? `in ${call.name}` : ''].filter(Boolean).join(' · ') || 'No game running';
  }
  if (p === 'lights') {
    const l = (s.lights || []).filter((b) => b.online);
    return l.length
      ? `${l.filter((b) => b.on).length} of ${l.length} lights on`
      : 'No lights found';
  }
  if (p === 'weather') {
    const w = s.weather || lastWx;
    return w
      ? `${Math.round(w.temp)}° ${wx(w.code, w.day).text}${w.name ? ' · ' + w.name : ''}`
      : '';
  }
  return '';
}
function ovwDraw() {
  const order = ovwEd ? pgDraft.order : PAGES,
    home = ovwEd ? pgDraft.home : LAYOUT.home;
  $('ovwGrid').innerHTML = order
    .map((p) => {
      const off = ovwEd && pgDraft.hidden.includes(p),
        svg = document.querySelector(`#nav button[data-p="${p}"] svg`);
      return (
        `<div class="ovw-t${!ovwEd && PAGES[page] === p ? ' cur' : ''}${off ? ' off' : ''}" data-ov="${p}">` +
        `${home === p ? '<span class="hm">★ Home</span>' : ''}${svg ? svg.outerHTML : ''}<b>${PNAME[p]}</b><span class="sub">${esc(ovwSummary(p))}</span>` +
        `<div class="ovw-ed"><button data-mv="-1" aria-label="Move left">◀</button><button data-hide>${off ? 'Show' : 'Hide'}</button>` +
        `<button data-home class="${home === p ? 'sel' : ''}">Home</button><button data-mv="1" aria-label="Move right">▶</button></div></div>`
      );
    })
    .join('');
  ovw.classList.toggle('edit', ovwEd);
  $('ovwEdit').style.display = ovwEd ? 'none' : '';
  $('ovwSub').textContent = ovwEd
    ? "Move pages, hide the ones you don't use, pick the home page"
    : 'Tap a page to open it';
}
function ovwOpen(edit) {
  ovwEd = !!edit;
  pgDraft = JSON.parse(JSON.stringify(LAYOUT));
  ovwDraw();
  ovw.classList.add('show');
  sgEnd();
}
function ovwClose() {
  ovw.classList.remove('show');
  if (ovwEd && JSON.stringify(pgDraft) !== JSON.stringify(LAYOUT)) {
    localStorage.setItem('pageLayout', JSON.stringify(pgDraft));
    PAGE_STORE.setItem('panelPageName', PAGES[page]);
    location.reload(); // pages are laid out once, at load
  }
}
$('ovwEdit').addEventListener('click', () => {
  ovwEd = true;
  ovwDraw();
});
$('ovwDone').addEventListener('click', ovwClose);
ovw.addEventListener('click', (e) => {
  const t = e.target.closest('[data-ov]');
  if (!t) {
    if (!ovwEd && e.target === ovw) ovwClose();
    return;
  }
  const p = t.dataset.ov;
  if (!ovwEd) {
    ovw.classList.remove('show');
    return goto(PAGES.indexOf(p));
  }
  const b = e.target.closest('button');
  if (!b) return;
  const o = pgDraft.order,
    i = o.indexOf(p);
  if (b.dataset.mv) {
    const j = i + +b.dataset.mv;
    if (j >= 0 && j < o.length) {
      o[i] = o[j];
      o[j] = p;
    }
  } else if (b.hasAttribute('data-hide')) {
    if (pgDraft.hidden.includes(p)) pgDraft.hidden = pgDraft.hidden.filter((x) => x !== p);
    else if (o.length - pgDraft.hidden.length <= 1) return toast('Keep at least one page');
    else {
      pgDraft.hidden.push(p);
      if (pgDraft.home === p) pgDraft.home = o.find((x) => !pgDraft.hidden.includes(x));
    }
  } else if (b.hasAttribute('data-home')) {
    pgDraft.home = p;
    pgDraft.hidden = pgDraft.hidden.filter((x) => x !== p);
  }
  ovwDraw();
});
{
  // long-press: the dock, or an empty spot between cards
  let lp = 0,
    x0 = 0,
    y0 = 0,
    fired = false;
  const start = (e) => {
    fired = false; // a new touch: only the press that opened it is swallowed
    const onNav = e.target.closest('#nav') && !e.target.closest('#setBtn');
    const empty =
      e.target.classList &&
      (e.target.classList.contains('page') || e.target.classList.contains('col'));
    if (!onNav && !empty) return;
    x0 = e.clientX;
    y0 = e.clientY;
    fired = false;
    clearTimeout(lp);
    lp = setTimeout(() => {
      fired = true;
      ovwOpen(false);
    }, 550);
  };
  window.addEventListener('pointerdown', start, true);
  window.addEventListener(
    'pointermove',
    (e) => {
      if (Math.abs(e.clientX - x0) > 10 || Math.abs(e.clientY - y0) > 10) clearTimeout(lp);
    },
    true,
  );
  ['pointerup', 'pointercancel'].forEach((ev) =>
    window.addEventListener(ev, () => clearTimeout(lp), true),
  );
  $('nav').addEventListener(
    'click',
    (e) => {
      if (fired) {
        fired = false;
        e.stopPropagation();
        e.preventDefault();
      }
    },
    true,
  ); // the press that opened it isn't also a tap
}
