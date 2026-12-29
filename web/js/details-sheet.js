// The "hold for more" sheet
const MO = { kind: null, arg: null, t: 0 };
const moEl = $('moreModal'),
  moSheet = $('moSheet');
function moreOpen(kind, arg) {
  if (moEl.classList.contains('show')) return;
  if (kind === 'light' && !rawLights().some((b) => b.ip === arg)) return;
  if (kind !== 'light' && !pcOnline) return toast('The PC is off or asleep');
  Object.assign(MO, { kind, arg, down: null });
  // the real thing, not a copy: moved here and back
  if (kind === 'sound') $('moSound').appendChild($('spSound'));
  each('.mo-pane', (p) => p.classList.toggle('on', p.dataset.m === kind));
  if (kind === 'light') {
    moIp.ip = arg;
    each('#moL [data-ip]', (b) => (b.dataset.ip = arg));
    if (!lightSync()) quiet('light.live', {});
  }
  moSheet.style.transform = moSheet.style.transition = '';
  $('moBody').scrollTop = 0;
  moEl.classList.add('show');
  sparkSize.delete($('moSpark')); // it was hidden: measure it again
  moDraw();
  moArm();
}
function moreClose() {
  clearTimeout(MO.t);
  moEl.classList.remove('show');
  if (MO.kind === 'sound') $('spSheet').appendChild($('spSound'));
  MO.kind = null;
}
const moArm = () => {
  clearTimeout(MO.t);
  MO.t = setTimeout(() => {
    if (touching) moArm();
    else moreClose();
  }, 25000);
};
['pointerdown', 'pointerup', 'input'].forEach((n) => moSheet.addEventListener(n, moArm, true));
// the sheet opens under a finger that is still down: lifting it must not press a button in the sheet, or count as
// a tap outside. Only a touch that starts here counts.
moEl.addEventListener(
  'pointerdown',
  (e) => {
    MO.down = e.target;
  },
  true,
);
moEl.addEventListener(
  'click',
  (e) => {
    if (!MO.down) {
      e.stopPropagation();
      e.preventDefault();
      return;
    }
    if ((e.target === moEl && MO.down === moEl) || e.target.closest('[data-close]')) moreClose();
  },
  true,
);
{
  // swipe down to close: from the top edge, or from anywhere while the content is scrolled to its top
  let g = null;
  moSheet.addEventListener(
    'touchstart',
    (e) => {
      const t = e.touches[0],
        top = e.target.closest('.mo-grab, .sh-head');
      g =
        e.touches.length === 1 && !e.target.closest('input') && (top || $('moBody').scrollTop <= 0)
          ? { x: t.clientX, y: t.clientY, at: Date.now(), dy: 0, on: false }
          : null;
    },
    { passive: true },
  );
  moSheet.addEventListener(
    'touchmove',
    (e) => {
      if (!g) return;
      const t = e.touches[0],
        dx = t.clientX - g.x;
      g.dy = t.clientY - g.y;
      if (!g.on) {
        if (g.dy < -8 || Math.abs(dx) > 14) {
          g = null;
          return;
        }
        if (g.dy < 10) return;
        g.on = true;
        moSheet.style.transition = 'none';
      }
      moSheet.style.transform = `translate3d(0, ${Math.max(0, g.dy)}px, 0)`;
    },
    { passive: true },
  );
  const end = () => {
    if (!g || !g.on) {
      g = null;
      return;
    }
    const close = g.dy > 110 || (g.dy > 36 && g.dy / Math.max(1, Date.now() - g.at) > 0.5);
    g = null;
    swallowClick = true;
    setTimeout(() => (swallowClick = false), 350);
    moSheet.style.transition = 'transform .2s ease-out';
    moSheet.style.transform = close ? 'translate3d(0, 105%, 0)' : '';
    if (close) setTimeout(moreClose, 190);
  };
  moSheet.addEventListener('touchend', end);
  moSheet.addEventListener('touchcancel', end);
}

// one light: the same controls as its card on the Lights page
const moIp = { ip: null };
$('moPow').innerHTML = BULB_SVG;
$('moPow').dataset.ip = '';
$('moSw').innerHTML = COLORS.map(
  (c) =>
    `<button data-action="light.rgb" data-ip="" data-rgb="${hex2int(c)}" style="background:${c}" aria-label="${c}"></button>`,
).join('');
$('moHue').dataset.hue = '1';
const moSt = {
  br: slider(
    $('moBr'),
    'light.bright',
    'level',
    700,
    (v) => {
      paint($('moBr'), v, $('moPct'));
      holdLight([moIp.ip], { on: true, bright: v });
    },
    moIp,
  ),
  ct: slider(
    $('moCt'),
    'light.ct',
    'k',
    700,
    (v) => {
      paint($('moCt'), kPct(v));
      $('moCtV').textContent = v + 'K';
      holdLight([moIp.ip], { on: true, mode: 2, ct: v });
    },
    moIp,
  ),
  hue: slider(
    $('moHue'),
    'light.rgb',
    'rgb',
    350,
    (v) => holdLight([moIp.ip], { on: true, mode: 1, rgb: hsvInt(v) }),
    moIp,
  ),
};
function moDraw() {
  if (!moEl.classList.contains('show')) return;
  if (MO.kind !== 'light' && !pcOnline) return moreClose();
  if (MO.kind === 'sound') {
    $('moTitle').textContent = 'Sound';
    return;
  } // its contents keep themselves up to date
  if (MO.kind === 'pc') return moPc();
  const b = heldLights(rawLights()).find((x) => x.ip === MO.arg);
  if (!b) return;
  const el = $('moL'),
    on = !!(b.online && b.on);
  $('moTitle').textContent = b.name;
  $('moSt').textContent =
    lightState(b) + (lightSync() ? ' · turn sync off on the Lights page to change it here' : '');
  el.classList.toggle('lit', on);
  el.classList.toggle('off', !on);
  el.classList.toggle('offline', !b.online);
  el.classList.toggle('locked', lightSync());
  if (!b.online) return;
  el.style.setProperty('--lc', lightRgb(b).join(', '));
  el.style.setProperty('--lb', on ? (0.3 + ((b.bright || 0) / 100) * 0.7).toFixed(2) : 0);
  if (!moSt.br.dragging) {
    $('moBr').value = b.bright;
    paint($('moBr'), b.bright);
    $('moPct').textContent = on ? b.bright + '%' : 'Off';
  }
  if (!moSt.ct.dragging && b.ct) {
    $('moCt').value = b.ct;
    paint($('moCt'), kPct(b.ct));
    $('moCtV').textContent = b.mode === 2 ? b.ct + 'K' : '–';
  }
  const h = b.mode === 1 ? rgbHue(b.rgb) : null;
  if (!moSt.hue.dragging && h != null) $('moHue').value = h;
}

// PC details: the last minute as a graph, the numbers that left the small tiles, and the biggest apps
const MO_PC = {
  cpu: 'CPU',
  gpu: 'GPU',
  ram: 'Memory',
  net: 'Network and disk',
};
$('moTabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-v]');
  if (b) {
    MO.arg = b.dataset.v;
    moDraw();
  }
});
function moPc() {
  const s = lastJ && lastJ.stats,
    k = MO.arg;
  if (!s || !s.cpu) return;
  const g = s.gpu,
    x = s.sensors || {},
    val = (v, u, d = 0) => (v == null ? '–' : (+v).toFixed(d) + u);
  $('moTitle').textContent = k === 'gpu' && g ? g.name : MO_PC[k];
  each('#moTabs button', (b) => b.classList.toggle('sel', b.dataset.v === k));
  const kv = {
    cpu: () => [
      ['Load', val(s.cpu.load, '%')],
      ['Temperature', val(x.cpu_temp, '°C')],
      ['Clock', val(s.cpu.ghz, ' GHz', 2)],
      ['Power', val(x.cpu_power, ' W')],
      ['Threads', s.cpu.cores.length],
      ['Up for', dur(s.uptime)],
    ],
    gpu: () =>
      g
        ? [
            ['Load', g.load + '%'],
            ['Temperature', g.temp + '°C'],
            ['Power', val(g.power, ' W')],
            ['Clock', g.clock + ' MHz'],
            ['Video memory', `${gb(g.vram_used)} / ${gb(g.vram_total)} GB`],
          ].concat(g.fan != null ? [['Fan', g.fan + '%']] : [])
        : [['GPU', 'not found']],
    ram: () => [
      ['In use', gb(s.ram.used) + ' GB'],
      ['Available', gb(s.ram.available) + ' GB'],
      ['Total', gb(s.ram.total) + ' GB'],
    ],
    net: () => [
      ['Download', rate(s.net.down)],
      ['Upload', rate(s.net.up)],
      ['C: free', gb(s.disk.free) + ' GB'],
      ['Disk read', rate(s.disk.read)],
      ['Disk write', rate(s.disk.write)],
      ['C: size', gb(s.disk.total) + ' GB'],
    ],
  }[k]();
  html($('moKv'), kv.map(([n, v]) => `<div><small>${n}</small><b>${esc(v)}</b></div>`).join(''));
  const cores = $('cores');
  cores.style.display = k === 'cpu' ? '' : 'none';
  if (k === 'cpu') {
    if (cores.children.length !== s.cpu.cores.length)
      cores.innerHTML = s.cpu.cores.map(() => '<i></i>').join('');
    s.cpu.cores.forEach((v, i) => {
      // scaleY, not height: no page re-layout every second
      const t = `scaleY(${(Math.max(v, 4) / 100).toFixed(2)})`,
        el = cores.children[i];
      if (el.style.transform !== t) {
        el.style.transform = t;
        el.style.background = heat(v, 20, 95);
      }
    });
  }
  const top = s.top || [],
    big = Math.max(1, ...top.map((p) => p.mb));
  html(
    $('moTop'),
    top
      .map(
        (p) =>
          `<div class="tp"><b>${esc(p.name)}</b><span>${p.mb >= 1024 ? (p.mb / 1024).toFixed(1) + ' GB' : p.mb + ' MB'}</span>` +
          `<div class="bar"><i style="transform:translateX(${((p.mb / big) * 100 - 100).toFixed(0)}%)"></i></div></div>`,
      )
      .join('') || '<span class="sub">…</span>',
  );
  const colour = k === 'cpu' ? cpuHeat(s) : k === 'ram' ? ramHeat(s) : k === 'gpu' && s.gpu ? gpuHeat(s) : NET_COLOUR;
  spark($('moSpark'), hist[k], k === 'net' ? Math.max(...hist.net, 1024 * 1024) : 100, colour);
}
