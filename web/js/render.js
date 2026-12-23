// writes that change nothing still cost the tablet a layout + repaint: skip them
const htmlLast = new WeakMap();
const html = (el, s) => {
  if (htmlLast.get(el) !== s) {
    htmlLast.set(el, s);
    el.innerHTML = s;
  }
};
{
  const d = Object.getOwnPropertyDescriptor(Node.prototype, 'textContent');
  Object.defineProperty(Node.prototype, 'textContent', {
    configurable: true,
    get: d.get,
    set(v) {
      // only plain-text elements (one text node or empty), so clearing child elements still works
      if (
        this.childNodes.length <= 1 &&
        (!this.firstChild || this.firstChild.nodeType === 3) &&
        d.get.call(this) === String(v ?? '')
      )
        return;
      d.set.call(this, v);
    },
  });
}
// the page on screen (+ during a swipe, both): hidden pages are not re-drawn every second, only caught up on arrival
const showing = (name) => moving || PAGES[page] === name;
let lastJ = null;
function render(j) {
  const fresh = !j._seen;
  j._seen = true;
  lastJ = j; // a re-render (page arrival) must not add graph points twice
  if (j.ui) {
    // a newer page was deployed: load it (unless a slider is held)
    const busy = document.querySelector(
      'input[type=range]:active, .pill.drag, .modal.show, .ovw.show',
    );
    if (uiVer && j.ui !== uiVer) {
      if (!busy) {
        location.reload();
        return;
      }
    } // busy: retry on a later poll
    else uiVer = j.ui;
  }
  const s = j.stats;
  if (!built && j.apps) buildStatic(j);
  if (j.buttons) renderButtons(j.buttons);
  phoneStats(j);
  if (s) {
    renderAuto(s.lights_auto);
    renderLights(s.lights);
    renderWeather(s.weather);
  }
  if (s && s.weather) lastWx = s.weather;
  if (s && showing('weather')) renderWxPage(s.weather);
  if (j.settings) {
    // keep the just-made change
    if (setInfo && Date.now() - oaAt < 4000) j.settings.onair = setInfo.onair;
    setInfo = j.settings;
  }
  if ('power' in j) renderPower(j.power);
  if ('spotify' in j && SP.ready !== !!j.spotify) {
    SP.ready = !!j.spotify;
    SP.shown = false;
  }
  // the library fills in the first time the page is seen
  if (showing('media') && !moving && !SP.shown) spShow();
  renderOnAir(j.onair);
  if (
    $('setModal').classList.contains('show') &&
    document.querySelector('.set-pane.on[data-pane="onair"]')
  )
    oaDraw();
  const pcOff = !!(s && s.pc === false); // only the tablet server says this explicitly
  pcOnline = !pcOff && !!(s && s.cpu);
  document.body.classList.toggle('pcoff', pcOff);
  wakeDraw(pcOff ? s.wake : null);
  if (s) renderDesk(s, pcOff);
  // PC off on first load: open the Lights page
  if (pcOff && !firstSeen && !PHONE && PAGES.includes('lights')) goto(PAGES.indexOf('lights'));
  firstSeen = true;
  // before the PC check: the tablet runs the lights with the PC off too
  if (s && showing('dash')) renderPills(s.lights);
  if (pcOff) {
    if (np) renderMedia(null);
    else dashMode(null);
  } // the PC's last song isn't playing any more
  moDraw();
  if (!s || !s.cpu) return;
  if (fresh) {
    // graph history keeps growing on every page
    push('cpu', s.cpu.load);
    if (s.gpu) push('gpu', s.gpu.load);
    push('net', s.net.down);
    push('ram', (s.ram.used / s.ram.total) * 100);
  }
  $('uptime').textContent = 'up ' + dur(s.uptime);
  $('battery').textContent = s.battery
    ? `${Math.round(s.battery.percent)}% ${s.battery.plugged ? '⚡' : 'on battery'}`
    : '';

  if (showing('dash')) renderDash(s);
  else if (s.gpu) {
    $('tGpu').textContent = s.gpu.temp;
    cls($('tGpu'), s.gpu.temp, 80, 87);
    $('tGpuPow').textContent = s.gpu.power != null ? Math.round(s.gpu.power) + ' W' : '';
  }
  renderRest(s);
}
function renderDash(s) {
  // the numbers that don't fit here are in the details sheet (moPc)
  const unit = (r) => {
    const [n, u] = r.split(' ');
    return `${n}<small>${u}</small>`;
  };
  $('cpuLoad').textContent = Math.round(s.cpu.load);
  cls($('cpuLoad'), s.cpu.load, 75, 92);
  $('cpuClock').textContent = s.cpu.ghz ? s.cpu.ghz.toFixed(2) + ' GHz' : '';
  spark($('cpuSpark'), hist.cpu, 100, '#6f9bff');

  // GPU
  if (s.gpu) {
    $('gpuTemp').textContent = s.gpu.temp;
    cls($('gpuTemp').parentElement, s.gpu.temp, 75, 86);
    $('gpuLoad').textContent = s.gpu.load + '%';
    $('gpuPow').textContent = s.gpu.power != null ? s.gpu.power.toFixed(0) + ' W' : '';
    $('tGpu').textContent = s.gpu.temp;
    cls($('tGpu'), s.gpu.temp, 80, 87);
    $('tGpuPow').textContent = s.gpu.power != null ? Math.round(s.gpu.power) + ' W' : '';
    spark($('gpuSpark'), hist.gpu, 100, '#3fd69a');
  }

  // RAM
  const usedPct = (s.ram.used / s.ram.total) * 100;
  $('ramUsed').textContent = gb(s.ram.used);
  barTo($('ramBar'), usedPct);
  $('ramBar').style.background =
    usedPct > 90 ? 'var(--bad)' : usedPct > 80 ? 'var(--warn)' : 'var(--c-mem)';
  $('ramTotal').textContent = `of ${gb(s.ram.total)} GB`;

  // Net / disk
  html($('netDown'), unit(rate(s.net.down)));
  html($('netUp'), unit(rate(s.net.up)));
  spark($('netSpark'), hist.net, Math.max(...hist.net, 1024 * 1024), '#ffb45c');
  $('diskFree').textContent = `C: ${Math.round(s.disk.free / 2 ** 30)} GB free`;

  html(
    $('top'),
    (s.top || [])
      .map(
        (p) =>
          `<div><b>${esc(p.name)}</b>${p.mb >= 1024 ? (p.mb / 1024).toFixed(1) + ' GB' : p.mb + ' MB'}</div>`,
      )
      .join(''),
  );
  stkRender(s);
}
