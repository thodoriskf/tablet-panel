// Power modes on the Gaming page: the four of Control Center on laptops that have it, else the Windows power plans
const POWER_MODE_ICONS = {
  performance: '<path d="M13 2L4.5 13.5H11L10 22l8.5-11.5H12z"/>',
  entertainment:
    '<rect x="3" y="5" width="18" height="13" rx="2"/><path d="M10 9l5 2.5-5 2.5zM8 21h8"/>',
  saving: '<path d="M5 19c0-9 5-14 15-14 0 10-5 15-13 14M5 21c1-5 4-8 9-10"/>',
  quiet: '<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z"/>',
};
const OTHER_MODE_ICON = '<circle cx="12" cy="12" r="8"/>';
let windowsPlans = []; // [{ id, label }] from config.json, see buildStatic()
const powerMode = {
  now: null, // { action, mode, modes, note }
  wanted: null, // tapped, and not confirmed yet
  until: 0,
};

function renderPowerModes(s) {
  const cc = s && s.ccmode;
  if (cc)
    powerMode.now = {
      action: 'power.mode',
      mode: cc.mode,
      modes: cc.modes,
      note: cc.asking
        ? 'Answer the question on the laptop’s screen'
        : cc.ready
          ? ''
          : 'Open Control Center on the PC once',
    };
  else if (s && windowsPlans.length)
    powerMode.now = { action: 'power.plan', mode: s.plan, modes: windowsPlans, note: '' };
  else powerMode.now = null;
  drawPowerModes();
}

function drawPowerModes() {
  const now = powerMode.now;
  if (now && (now.mode === powerMode.wanted || Date.now() > powerMode.until))
    powerMode.wanted = null;
  const selected = powerMode.wanted || (now && now.mode);
  const button = (m) => {
    const icon = POWER_MODE_ICONS[m.id] || OTHER_MODE_ICON;
    const state = `${m.id === selected ? 'sel' : ''}${m.id === powerMode.wanted ? ' wait' : ''}`;
    return `<button data-id="${esc(m.id)}" class="${state}">${SVG(icon)}<span>${esc(m.label)}</span></button>`;
  };
  const box = $('powerModes');
  if (now) box.style.setProperty('--n', now.modes.length);
  html(box, now ? now.modes.map(button).join('') : '');
  $('powerNote').textContent = now ? now.note : 'the PC is off';
  $('powerNote').classList.toggle('warn', !!(now && now.note));
}

$('powerModes').addEventListener('click', async (e) => {
  const b = e.target.closest('button'),
    now = powerMode.now;
  if (!b || !now) return;
  const id = b.dataset.id;
  if (id === (powerMode.wanted || now.mode)) return;
  powerMode.wanted = id;
  powerMode.until = Date.now() + 12000;
  drawPowerModes();
  const plan = now.action === 'power.plan';
  if (!(await act(now.action, plan ? { plan: id } : { id }))) {
    powerMode.wanted = null;
    drawPowerModes();
  } else if (!plan && id === 'saving')
    toast('Control Center asks on the laptop: Power saving closes apps that use the NVIDIA GPU', true);
});
