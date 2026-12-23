// Music visualizer on the standby: the PC streams 24 spectrum bands (/api/viz) only while this is open
let VIZ_ON = localStorage.getItem('vizOn') !== '0';
const VZ = {
  es: null,
  n: 24,
  lv: new Float32Array(24),
  tgt: new Float32Array(24),
  pk: new Float32Array(24),
  raf: 0,
  at: 0,
  last: 0,
  col: '',
  grad: null,
  cap: '',
};
const vzCv = $('dkViz'),
  vzCx = vzCv.getContext('2d', { alpha: true });
const vizWanted = () =>
  VIZ_ON &&
  FC.cur === 'music' &&
  desk.classList.contains('show') &&
  !!(np && np.playing) &&
  !document.hidden;
function vizSync() {
  const want = vizWanted();
  if (want && !VZ.es) {
    VZ.es = new EventSource('/api/viz?t=' + encodeURIComponent(token));
    VZ.es.onmessage = (e) => {
      const h = e.data;
      for (let i = 0; i < VZ.n; i++) VZ.tgt[i] = parseInt(h.substr(i * 2, 2), 16) / 255;
      VZ.at = performance.now();
    };
    vzCv.classList.add('on');
    if (!VZ.raf) VZ.raf = requestAnimationFrame(vizDraw);
  } else if (!want && VZ.es) {
    VZ.es.close();
    VZ.es = null;
    VZ.tgt.fill(0);
    vzCv.classList.remove('on');
  }
}
function vizDraw(t) {
  VZ.raf = 0;
  const live = !!VZ.es;
  if (!live && VZ.lv.every((v) => v < 0.005)) {
    vzCx.clearRect(0, 0, vzCv.width, vzCv.height);
    return;
  } // faded out: stop
  VZ.raf = requestAnimationFrame(vizDraw);
  if (t - VZ.last < 31) return; // ~30 fps is plenty, and kind to the tablet's GPU
  VZ.last = t;
  // stream stalled or silent: let the bars fall
  if (performance.now() - VZ.at > 600) VZ.tgt.fill(0);
  const W = vzCv.clientWidth,
    H = vzCv.clientHeight;
  if (vzCv.width !== W || vzCv.height !== H) {
    vzCv.width = W;
    vzCv.height = H;
    VZ.col = '';
  } // CSS-pixel canvas: cheap
  // inline: no style recalc
  const col = document.body.style.getPropertyValue('--amb').trim() || '124, 156, 255';
  if (col !== VZ.col) {
    // album colour changed: rebuild the gradient
    VZ.col = col;
    const g = vzCx.createLinearGradient(0, H, 0, 0);
    g.addColorStop(0, `rgba(${col}, .95)`);
    g.addColorStop(0.55, `rgba(${col}, .55)`);
    g.addColorStop(1, `rgba(${col}, .05)`);
    VZ.grad = g;
    // lighter caps
    const [r, gg, b] = col.split(',').map((x) => Math.round(+x + (255 - +x) * 0.55));
    VZ.cap = `rgba(${r}, ${gg}, ${b}, .9)`;
  }
  vzCx.clearRect(0, 0, W, H);
  const bars = VZ.n * 2,
    slot = W / bars,
    bw = Math.max(2, slot * 0.58),
    mid = W / 2;
  for (let i = 0; i < VZ.n; i++) {
    const tg = VZ.tgt[i];
    VZ.lv[i] += (tg - VZ.lv[i]) * (tg > VZ.lv[i] ? 0.6 : 0.14); // quick up, soft fall
    VZ.pk[i] = Math.max(VZ.pk[i] - 0.006, VZ.lv[i]);
    const h = VZ.lv[i] * H * 0.92,
      p = VZ.pk[i] * H * 0.92;
    for (const s of [-1, 1]) {
      // mirrored: bass in the middle
      const x = mid + s * (i + 0.5) * slot - bw / 2;
      vzCx.fillStyle = VZ.grad;
      if (h > 1) vzCx.fillRect(x, H - h, bw, h);
      if (p > 3) {
        vzCx.fillStyle = VZ.cap;
        vzCx.fillRect(x, H - p - 4, bw, 2.5);
      }
    }
  }
}
setInterval(vizSync, 1000);
document.addEventListener('visibilitychange', vizSync);
$('setViz').classList.toggle('on', VIZ_ON);
$('setViz').addEventListener('click', () => {
  VIZ_ON = !VIZ_ON;
  localStorage.setItem('vizOn', VIZ_ON ? '1' : '0');
  $('setViz').classList.toggle('on', VIZ_ON);
  vizSync();
});
