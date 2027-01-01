// The small Lights window on the PC: the lights, their scenes and sync, the sound output and the power mode.
// It shows what /api/lights-window answers, and every command goes to /api/lights-window/<action>.
const token = document.querySelector('meta[name="panel-key"]').content;

const ICONS = {
  off: '<circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/>',
  screen: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  music:
    '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
  speaker: '<path d="M4 9v6h4l5 4V5L8 9zM16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/>',
};
const POWER_MODE_COLOURS = {
  performance: '#f0785a',
  entertainment: '#a08cf0',
  saving: '#45b8a2',
  quiet: '#5aa9e6',
};

let state = null; // the server's last answer
let colourOf = null; // the light whose colour is open
let sameForAll = false; // its colour goes to every light
let dragged = null; // the slider under the mouse: it isn't drawn again meanwhile

// Talking to the server

const note = (text) => ($('note').textContent = text);

async function send(action, body = {}) {
  try {
    const r = await fetch('/api/lights-window/' + action, {
      method: 'POST',
      headers: { 'X-Token': token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
    const answer = await r.json();
    if (!r.ok) throw new Error(answer.error || r.status);
    note('');
    setTimeout(poll, 200);
    return answer;
  } catch (e) {
    note('That did not work: ' + e.message);
  }
}

let connected = true;
async function poll() {
  try {
    const r = await fetch('/api/lights-window', {
      headers: { 'X-Token': token },
      signal: AbortSignal.timeout(8000),
    });
    if (r.status === 401) return location.reload(); // the key was changed: the page brings the new one
    if (!r.ok) throw new Error(r.status);
    state = await r.json();
  } catch {
    connected = false;
    return note('The panel server on this PC is not answering');
  }
  if (!connected) note('');
  connected = true;
  draw();
}

// The lights

// What was just asked of a light is shown at once, and for 4 s over what the server says: lights need a moment
const asked = {};
function ask(ips, values) {
  ips.forEach((ip) => (asked[ip] = { ...asked[ip], ...values, until: Date.now() + 4000 }));
  draw();
}
const lights = () =>
  (state.lights || []).map((light) => {
    const wish = asked[light.ip];
    if (wish && Date.now() < wish.until) return { ...light, ...wish };
    delete asked[light.ip];
    return light;
  });
const lightAt = (ip) => lights().find((l) => l.ip === ip);
const isOn = (l) => l.online && l.on;
const onlineIps = () =>
  lights()
    .filter((l) => l.online)
    .map((l) => l.ip);
// The drawn room has a light on the ceiling and a lamp on the desk. The names say which light is which, in any order.
// Names that don't say it: the first light goes on the ceiling, the next one on the desk.
function roomLights() {
  const all = lights();
  let ceiling = all.find((l) => /ceiling/i.test(l.name));
  let lamp = all.find((l) => l !== ceiling && /lamp|desk|table|floor/i.test(l.name));
  ceiling ??= all.find((l) => l !== lamp);
  lamp ??= all.find((l) => l !== ceiling);
  return { ceiling, lamp };
}

const syncMode = () =>
  state.lights_auto.screen_sync ? 'screen' : state.lights_auto.music_sync ? 'music' : 'off';
// A running sync would paint over whatever comes next, so it ends first
async function endSync() {
  const mode = syncMode();
  if (mode === 'off') return;
  await send(mode === 'music' ? 'light.music' : 'light.sync', { on: false });
  state.lights_auto.screen_sync = state.lights_auto.music_sync = false;
}

function toggle(light) {
  if (!light || !light.online) return;
  ask([light.ip], { on: !light.on });
  send('light.power', { ip: light.ip, on: !light.on });
}
async function toggleAll() {
  const on = !lights().some(isOn);
  ask(onlineIps(), { on });
  if (!on) await endSync();
  send('light.power', { ip: 'all', on });
}
async function whiteScene(id) {
  const [bright, ct] = (state.lights_auto.scenes || SCENE_VALUES)[id];
  await endSync();
  ask(onlineIps(), { on: true, mode: 2, bright, ct });
  send('light.scene', { scene: id });
}
async function colourScene(id) {
  const scene = GAL.find((s) => s.id === id);
  await endSync();
  lights().forEach(async ({ ip, online }, i) => {
    if (!online) return;
    const rgb = hex2int(scene.c[i % scene.c.length]);
    ask([ip], { on: true, mode: 1, rgb, bright: scene.b });
    const steps = [
      ['light.rgb', { ip, rgb }],
      ['light.bright', { ip, level: scene.b }],
    ];
    if (scene.b < 50) steps.reverse(); // a dim scene must not flash at full power first
    for (const [action, body] of steps) await send(action, body);
  });
}

// Drawing: everything is drawn again after each answer, and html() skips what hasn't changed

const SHADE = 'linear-gradient(to top, rgba(0,0,0,.5), rgba(0,0,0,0) 62%)';
$('whiteScenes').innerHTML = Object.keys(SCENE_VALUES)
  .map(
    (id, i) =>
      `<button data-id="${id}" style="background-image:${SHADE},url(${art4Url(id)})"><kbd>${i + 1}</kbd><span>${id[0].toUpperCase() + id.slice(1)}</span></button>`,
  )
  .join('');
$('colourScenes').innerHTML = GAL.map(
  (s) =>
    `<button data-id="${s.id}" style="background-image:${SHADE},url(${artUrl(s.art, s.c)})"><span>${s.n}</span></button>`,
).join('');

// where a brightness slider's handle is: its lowest value is 1, not 0
const handleAt = (bright) => ((bright - 1) / 99) * 100 + '%';

function drawRoomLight(name, light) {
  const on = !!light && isOn(light),
    rgb = light ? lightRgb(light) : [0, 0, 0];
  $(name + 'Glow').style.opacity = on ? 1 : 0;
  if (on) {
    const strength = 0.22 + 0.6 * Math.sqrt(light.bright / 100);
    const [centre, middle, edge] = $(name + 'Light').children;
    for (const stop of [centre, middle, edge]) stop.style.stopColor = `rgb(${rgb})`;
    centre.style.stopOpacity = strength;
    middle.style.stopOpacity = strength / 2;
  }
  const pale = rgb.map((v) => Math.round(v + (255 - v) * 0.45));
  $(name + 'Shade').setAttribute('fill', on ? `rgb(${pale})` : '#35332f');
}

function drawRoom() {
  const sync = syncMode(),
    { ceiling, lamp } = roomLights();
  drawRoomLight('ceiling', ceiling);
  drawRoomLight('lamp', lamp);
  $('screen').setAttribute('fill', sync === 'screen' ? 'url(#picture)' : '#24262b');
  $('musicBars').style.display = sync === 'music' ? '' : 'none';
  html($('allButton'), `${lights().some(isOn) ? 'All off' : 'All on'} <kbd>0</kbd>`);
}

function lightLine(light) {
  const sync = syncMode(),
    on = isOn(light),
    name = esc(light.name);
  const slider = `<input class="brightness" type="range" min="1" max="100" value="${on ? light.bright : 1}"
    style="--filled:${on ? handleAt(light.bright) : '0%'}" aria-label="${name} brightness">`;
  return `<div class="light ${on ? 'on' : ''} ${light.online ? '' : 'away'}" data-ip="${esc(light.ip)}"
      style="--light:${lightRgb(light)}">
    <button class="switch" title="On or off">${BULB_SVG}</button>
    <span class="name">${name}</span>
    ${sync !== 'off' && on ? `<div class="follows">Follows the ${sync}</div>` : slider}
    <span class="percent">${!light.online ? '–' : on ? light.bright + '%' : 'Off'}</span>
    <button class="dot" title="Color" aria-expanded="${colourOf === light.ip}"
      ${light.online && sync === 'off' ? '' : 'disabled'}></button>
  </div>`;
}

function colourPanel(light) {
  const hue = light.mode === 1 ? rgbHue(light.rgb) : null;
  const swatch = (c) =>
    `<button data-rgb="${hex2int(c)}" style="background:${c}" aria-label="${c}"></button>`;
  return `<header>${esc(light.name)}
      <label><input type="checkbox" ${sameForAll ? 'checked' : ''}>Same for all</label>
      <button data-close>Back to scenes</button>
    </header>
    <span>White</span>
    <input class="white" type="range" min="1700" max="6500" step="50" value="${light.ct || 2700}" aria-label="Warm to cool">
    <span>Color</span>
    <input class="hue" type="range" min="0" max="359" value="${hue ?? 30}" aria-label="Color">
    <div class="swatches">${COLORS.map(swatch).join('')}</div>`;
}

// options: [{ id, label, icon, colour }]
const choices = (options, selected) =>
  options
    .map(
      ({ id, label, icon, colour }) =>
        `<button data-id="${esc(id)}" class="${id === selected ? 'selected' : ''}" title="${esc(label)}"
          ${colour ? `style="--icon:${colour}"` : ''}>${icon ? SVG(icon) : ''}${esc(label)}</button>`,
    )
    .join('');

function drawScenes() {
  const whites = state.lights_auto.scenes || SCENE_VALUES;
  const shown = syncMode() === 'off' ? shownScene(lights(), whites) : { colour: '', white: '' };
  const mark = (box, id) =>
    each(`#${box} button`, (b) => b.classList.toggle('selected', b.dataset.id === id));
  mark('whiteScenes', shown.white);
  mark('colourScenes', shown.colour);
}

function drawSync() {
  const sync = syncMode(),
    { sync_mode: strength, sleep_left: left } = state.lights_auto;
  html(
    $('sync'),
    choices(
      [
        { id: 'off', label: 'Off', icon: ICONS.off, colour: '#cfccc5' },
        { id: 'screen', label: 'Screen', icon: ICONS.screen },
        { id: 'music', label: 'Music', icon: ICONS.music },
      ],
      sync,
    ),
  );
  // one in place of the other: a fade would end the sync anyway
  $('strengthRow').hidden = sync === 'off';
  $('fadeRow').hidden = sync !== 'off';
  html(
    $('strength'),
    choices(
      [
        { id: 'subtle', label: 'Subtle' },
        { id: 'moderate', label: 'Moderate' },
        { id: 'high', label: 'High' },
        { id: 'intense', label: 'Intense' },
      ],
      strength,
    ),
  );
  html(
    $('fade'),
    left
      ? `<span class="time-left">Off in ${Math.ceil(left / 60)} min</span><button class="cancel" data-id="0">Cancel</button>`
      : choices([
          { id: '15', label: '15 min' },
          { id: '30', label: '30 min' },
          { id: '60', label: '1 hour' },
        ]),
  );
}

function drawPc() {
  const outputs = state.outputs || [],
    power = state.power_modes; // null on a PC without Control Center
  $('soundRow').hidden = !outputs.length;
  $('powerRow').hidden = !power;
  $('pcRows').hidden = !outputs.length && !power;
  const isScreen = (o) => /nvidia|hdmi|display/i.test(o.name);
  const output = (o) => ({
    id: o.id,
    label: o.name.replace(/\s*\(.*\)$/, ''), // without the name of the driver
    icon: isScreen(o) ? ICONS.screen : ICONS.speaker,
    colour: '#62aee0',
  });
  html($('sound'), choices(outputs.map(output), (outputs.find((o) => o.default) || {}).id));
  const mode = (m) => ({
    id: m.id,
    label: m.id === 'saving' ? 'Saving' : m.label, // "Power saving" is too long here
    icon: POWER_MODE_ICONS[m.id],
    colour: POWER_MODE_COLOURS[m.id],
  });
  html($('power'), power ? choices(power.modes.map(mode), power.mode) : '');
}

function draw() {
  if (!state) return;
  drawRoom();
  const open = syncMode() === 'off' && lights().find((l) => l.ip === colourOf && l.online);
  if (!open) colourOf = null;
  if (!dragged) {
    html($('lights'), lights().map(lightLine).join('') || '<p>No lights yet: see the README</p>');
    if (open) html($('colour'), colourPanel(open));
  }
  $('scenes').hidden = !!open;
  $('colour').hidden = !open;
  drawScenes();
  drawSync();
  drawPc();
}

// Sliders: a step shows at once. Steps are sent at most every 60 ms while the mouse moves, and always the last one.
// "live" asks for the fast connection to the lights, see yeelight.py

const STEP_MS = 60;
let sentAt = 0,
  nextStep = 0;
function sendStep(action, ips, values, last) {
  const go = () => {
    sentAt = Date.now();
    ips.forEach((ip) => send(action, { ip, ...values, ...(last ? {} : { live: 1 }) }));
  };
  clearTimeout(nextStep);
  if (last || Date.now() - sentAt > STEP_MS) go();
  else nextStep = setTimeout(go, STEP_MS);
}

function slide(slider, last) {
  const value = +slider.value;
  let ips = sameForAll ? onlineIps() : [colourOf];
  if (slider.matches('.brightness')) {
    const line = slider.closest('.light');
    ips = [line.dataset.ip];
    line.classList.add('on');
    line.querySelector('.percent').textContent = value + '%';
    slider.style.setProperty('--filled', handleAt(value));
    ask(ips, { on: true, bright: value });
    sendStep('light.bright', ips, { level: value }, last);
  } else if (slider.matches('.white')) {
    ask(ips, { on: true, mode: 2, ct: value });
    sendStep('light.ct', ips, { k: value }, last);
  } else {
    ask(ips, { on: true, mode: 1, rgb: hsvInt(value) });
    sendStep('light.rgb', ips, { rgb: hsvInt(value) }, last);
  }
  // the lines aren't drawn again during a drag, so their colour is set here
  each('.light', (line) => {
    if (ips.includes(line.dataset.ip))
      line.style.setProperty('--light', lightRgb(lightAt(line.dataset.ip)));
  });
}

const main = document.querySelector('main');
main.addEventListener('pointerdown', (e) => {
  if (e.target.type !== 'range') return;
  dragged = e.target;
  send('light.live');
});
main.addEventListener('input', (e) => {
  if (e.target.type === 'range') slide(e.target, false);
});
main.addEventListener('change', (e) => {
  if (e.target.type === 'checkbox') sameForAll = e.target.checked;
  if (e.target.type !== 'range') return;
  slide(e.target, true);
  dragged = null;
});
addEventListener('pointerup', () => (dragged = null));

// the mouse wheel and the arrow keys
function nudge(ips, by) {
  ips.forEach((ip) => {
    const light = lightAt(ip),
      bright = Math.max(1, Math.min(100, (light.on ? light.bright : 0) + by));
    ask([ip], { on: true, bright });
    sendStep('light.bright', [ip], { level: bright }, true);
  });
}
$('lights').addEventListener(
  'wheel',
  (e) => {
    const line = e.target.closest('.light');
    if (!line || syncMode() !== 'off') return;
    e.preventDefault();
    nudge([line.dataset.ip], e.deltaY < 0 ? 5 : -5);
  },
  { passive: false },
);

// Buttons and keys

$('ceilingButton').onclick = () => toggle(roomLights().ceiling);
$('lampButton').onclick = () => toggle(roomLights().lamp);
$('allButton').onclick = toggleAll;

$('lights').addEventListener('click', (e) => {
  const line = e.target.closest('.light');
  if (!line) return;
  const ip = line.dataset.ip;
  if (e.target.closest('.switch')) toggle(lightAt(ip));
  if (e.target.closest('.dot')) {
    colourOf = colourOf === ip ? null : ip;
    draw();
  }
});

$('colour').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.matches('[data-close]')) {
    colourOf = null;
    return draw();
  }
  const ips = sameForAll ? onlineIps() : [colourOf],
    rgb = +b.dataset.rgb;
  ask(ips, { on: true, mode: 1, rgb });
  sendStep('light.rgb', ips, { rgb }, true);
});

const onChoice = (box, choose) =>
  $(box).addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b) choose(b.dataset.id);
  });
onChoice('whiteScenes', whiteScene);
onChoice('colourScenes', colourScene);
onChoice('sync', (id) => {
  if (id === 'off') return endSync().then(draw);
  send(id === 'music' ? 'light.music' : 'light.sync', { on: true });
});
onChoice('strength', (mode) => send('light.mode', { mode }));
onChoice('fade', async (minutes) => {
  if (+minutes) await endSync();
  send('light.sleep', { ip: 'all', minutes: +minutes });
});
onChoice('sound', (id) => send('audio.output', { id }));
onChoice('power', (id) => send('power.mode', { id }));

addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.altKey || e.metaKey || !state) return;
  const scene = Object.keys(SCENE_VALUES)['1234'.indexOf(e.key)];
  if (scene) whiteScene(scene);
  else if (e.key === '0') toggleAll();
  else if (e.key === 'Escape') {
    if (!colourOf) return close();
    colourOf = null;
    draw();
  } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && syncMode() === 'off') {
    e.preventDefault();
    const on = lights().filter(isOn);
    nudge(
      on.map((l) => l.ip),
      e.key === 'ArrowUp' ? 5 : -5,
    );
  }
});

// Start

// The window's inside should be exactly as tall as the page. Edge only takes the size of the whole window, and title
// bars differ, so the page corrects the rest. In a normal tab resizeBy() does nothing.
const WIDTH = 420;
function fit() {
  const height = Math.ceil(main.getBoundingClientRect().bottom + scrollY);
  const dx = WIDTH - innerWidth,
    dy = height - innerHeight;
  if ((dx || dy) && Math.abs(dx) < 200 && Math.abs(dy) < 200) resizeBy(dx, dy);
}
document.fonts.ready.then(poll).then(() => setTimeout(fit, 150));
document.addEventListener('visibilitychange', () => document.hidden || poll());
setInterval(() => document.hidden || poll(), 2000);
