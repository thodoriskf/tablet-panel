// On air: the mic or camera is in use on the PC
const MIC_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
const CAM_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="3" y="6" width="13" height="12" rx="2"/><path d="M16 10l5-3v10l-5-3z"/></svg>';
let oaAt = 0; // a setting was just changed here: don't let an older poll undo it
const oaApps = (o) => [...new Set([...((o && o.mic) || []), ...((o && o.cam) || [])])];
function renderOnAir(o) {
  const on = !!(o && o.on);
  $('onAir').classList.toggle('on', on);
  if (!on) return;
  const m = Math.floor((o.secs || 0) / 60),
    dur = m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : m ? `${m} min` : '';
  html(
    $('onAirWhat'),
    `${o.cam && o.cam.length ? CAM_SVG : MIC_SVG} ${esc(oaApps(o).join(', '))}${dur ? ' · ' + dur : ''}`,
  );
}
const oaCfg = () =>
  (setInfo && setInfo.onair) || { light: true, bulb: 'all', mic: true, cam: true, ignore: [] };
function oaDraw() {
  const c = oaCfg();
  $('oaLight').classList.toggle('on', !!c.light);
  $('oaMic').classList.toggle('on', !!c.mic);
  $('oaCam').classList.toggle('on', !!c.cam);
  const bulbs = (lastJ && lastJ.stats && lastJ.stats.lights) || [];
  html(
    $('oaBulb'),
    [['all', 'All'], ...bulbs.map((b) => [b.ip, b.name])]
      .map(
        ([v, n]) =>
          `<button data-v="${esc(v)}" class="${c.bulb === v ? 'sel' : ''}">${esc(n)}</button>`,
      )
      .join(''),
  );
  const ign = c.ignore || [];
  html(
    $('oaApps'),
    oaApps(lastJ && lastJ.onair)
      .map((a) => `<button data-ign="${esc(a)}">${esc(a)}<small>in use · ignore</small></button>`)
      .join('') +
      ign
        .map(
          (a) => `<button data-unign="${esc(a)}">${esc(a)}<small>ignored · undo</small></button>`,
        )
        .join('') || '<span class="sub">No app is using them right now</span>',
  );
}
function oaSet(patch) {
  if (!setInfo) {
    toast('The PC is offline');
    return;
  }
  setInfo.onair = { ...oaCfg(), ...patch };
  oaAt = Date.now();
  oaDraw();
  quiet('onair.set', patch);
}
$('oaLight').addEventListener('click', () => oaSet({ light: !oaCfg().light }));
$('oaMic').addEventListener('click', () => oaSet({ mic: !oaCfg().mic }));
$('oaCam').addEventListener('click', () => oaSet({ cam: !oaCfg().cam }));
$('oaBulb').addEventListener('click', (e) => {
  const b = e.target.closest('[data-v]');
  if (b) oaSet({ bulb: b.dataset.v });
});
$('oaApps').addEventListener('click', (e) => {
  const b = e.target.closest('button'),
    ign = oaCfg().ignore || [];
  if (b && b.dataset.ign) oaSet({ ignore: [...ign, b.dataset.ign] });
  else if (b && b.dataset.unign) oaSet({ ignore: ign.filter((x) => x !== b.dataset.unign) });
});
$('oaTry').addEventListener('click', async (e) => {
  if (await act('onair.set', { test: true }, e.currentTarget))
    toast('Red light for 5 seconds (lights that are on)', true);
});
