// Music visualizer on the standby: the PC streams 24 spectrum bands (/api/viz) only while this is open
let VIZ_ON = localStorage.getItem('vizOn') !== '0';
const VZ = {
  es: null,
  n: 24,
  lv: new Float32Array(24), // the bars as drawn
  tgt: new Float32Array(24), // the bars as last heard
  pk: new Float32Array(24), // the caps above them
  raf: 0,
  at: 0, // when the PC last sent something
  seen: 0, // the last frame of the screen
  last: 0, // the last frame that was drawn
  slow: 0, // the share of slow frames lately
  half: false, // too slow: draw every second frame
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
// Every frame is drawn. A device that can't keep up gets every second one, until it has time again.
function vizSkips(t) {
  const gap = t - VZ.seen;
  VZ.seen = t;
  if (gap < 250) VZ.slow += ((gap > 24) - VZ.slow) * 0.03; // longer gaps are not from drawing
  VZ.half = VZ.slow > (VZ.half ? 0.05 : 0.4);
  return VZ.half && t - VZ.last < 31;
}
// Moves the bars towards the sound: quick up, soft fall. By the clock and not by the frame, so a device that draws
// slowly doesn't also fall behind the music.
function vizMove(seconds) {
  const up = 1 - Math.exp(-seconds / 0.015),
    down = 1 - Math.exp(-seconds / 0.1);
  for (let i = 0; i < VZ.n; i++) {
    const diff = VZ.tgt[i] - VZ.lv[i];
    VZ.lv[i] += diff * (diff > 0 ? up : down);
    VZ.pk[i] = Math.max(VZ.pk[i] - 0.18 * seconds, VZ.lv[i]);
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
  if (vizSkips(t)) return;
  // stream stalled or silent: let the bars fall
  if (performance.now() - VZ.at > 600) VZ.tgt.fill(0);
  vizMove(Math.min(0.25, (t - VZ.last) / 1000));
  VZ.last = t;
  const W = vzCv.clientWidth,
    H = vzCv.clientHeight;
  if (vzCv.width !== W || vzCv.height !== H) {
    vzCv.width = W;
    vzCv.height = H;
    VZ.col = '';
  } // CSS-pixel canvas: cheap
  // inline: no style recalc
  const col = document.body.style.getPropertyValue('--amb').trim() || '207, 204, 197';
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
  const slot = W / (VZ.n * 2),
    bw = Math.max(2, slot * 0.58);
  // mirrored: bass in the middle
  const both = (i, top, height) => {
    for (const side of [-1, 1])
      vzCx.fillRect(W / 2 + side * (i + 0.5) * slot - bw / 2, top, bw, height);
  };
  // all bars, then all caps: a new colour for each bar would make the GPU start over 96 times a frame
  vzCx.fillStyle = VZ.grad;
  VZ.lv.forEach((v, i) => {
    const h = v * H * 0.92;
    if (h > 1) both(i, H - h, h);
  });
  vzCx.fillStyle = VZ.cap;
  VZ.pk.forEach((v, i) => {
    const h = v * H * 0.92;
    if (h > 3) both(i, H - h - 4, 2.5);
  });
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
