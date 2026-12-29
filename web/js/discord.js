// Discord on the Gaming page: who is in the call and who talks, mute and deafen, voice channels to join, new messages.
// While the page is open, Discord has its own live line (/api/discord/live). It brings the whole state when something
// changed, and only who is talking when just that changed: then a class moves and nothing is drawn again.
const DISCORD_CDN = 'https://cdn.discordapp.com';
const dc = {
  line: null, // the live line, while it is open
  retryAt: 0, // when a refused line may be opened again
  state: null, // what Discord last said
  talking: new Set(),
  tapped: {}, // mute / deaf as just tapped: shown at once, until Discord says so itself
  joining: null, // { id, until }
  person: { id: '' }, // whose volume sheet is open
  lists: {}, // servers and their channels, while choosing
  openServer: null,
  lastMessage: null, // null until the first look
};
// a phone has Discord's own notifications, so there the pop-ups start switched off
const dcPopupSaved = localStorage.getItem('dcPop');
let dcPopupOn = PHONE ? dcPopupSaved === '1' : dcPopupSaved !== '0';

const dcStatus = () => {
  const s = dc.state || (lastJ && lastJ.stats && lastJ.stats.discord);
  return s ? s.status : undefined;
};

// Pictures. The first letter lies under every picture, so there is always something to see
const dcIcons = {
  speaker: SVG(
    '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/><path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/>',
  ),
  mute: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M3 3l18 18"/>',
  deaf: '<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="14" width="4.5" height="7" rx="2"/><rect x="16.5" y="14" width="4.5" height="7" rx="2"/><path d="M3 3l18 18"/>',
  off: '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM16 9.5l5 5M21 9.5l-5 5"/>',
};
const dcBadge = ['mute', 'deaf', 'off']
  .map((kind) => SVG(dcIcons[kind]).replace('<svg ', `<svg class="badge-${kind}" `))
  .join('');
const dcHue = (text) =>
  [...String(text)].reduce((hue, c) => (hue * 31 + c.charCodeAt(0)) % 360, 7);
const dcLetter = (name) => {
  const first = [...String(name || '?').trim()][0] || '?';
  return `<i>${esc(first.toUpperCase())}</i>`;
};
const dcImage = (src) =>
  `<img alt="" referrerpolicy="no-referrer" src="${esc(src)}" onerror="this.remove()">`;
const dcFace = (p) => {
  const file = `${encodeURIComponent(p.id)}/${encodeURIComponent(p.avatar)}.webp?size=160`;
  return dcLetter(p.name) + (p.avatar ? dcImage(`${DISCORD_CDN}/avatars/${file}`) : '');
};
const dcSmallFace = (p) => `<span class="avatar small" style="--h:${dcHue(p.id)}">${dcFace(p)}</span>`;
const dcSmallIcon = (title, url) => {
  const ours = /^https:\/\/[\w.-]+\.(discordapp\.(com|net)|discord\.com)\//.test(url || '');
  return `<span class="avatar small" style="--h:${dcHue(title)}">${dcLetter(title)}${ours ? dcImage(url) : ''}</span>`;
};

// The live line: open only while somebody can see the page
function dcSync() {
  const wanted =
    PAGES[page] === 'game' &&
    !document.hidden &&
    !desk.classList.contains('show') &&
    pcOnline &&
    Date.now() > dc.retryAt;
  if (!wanted) return dcClose();
  if (dc.line) return;
  const line = (dc.line = new EventSource(
    '/api/discord/live?t=' + encodeURIComponent(token),
  ));
  line.onmessage = (e) => {
    const news = JSON.parse(e.data);
    dc.talking = new Set(news.speak);
    if (!('status' in news)) return dcShowTalking();
    dc.state = news;
    if (news.call) dc.joining = null;
    dcDraw();
  };
  line.onerror = () => {
    if (line.readyState !== 2) return; // the browser tries again by itself
    dc.retryAt = Date.now() + 5000;
    dcClose();
  };
}
function dcClose() {
  if (dc.line) dc.line.close();
  dc.line = null;
}
setInterval(dcSync, 700);
document.addEventListener('visibilitychange', dcSync);

// Drawing
const dcShowTalking = () =>
  each('#dcPeople .dc-person', (el) =>
    el.classList.toggle('talking', dc.talking.has(el.dataset.id)),
  );
function dcTap(key, value) {
  dc.tapped[key] = { value, until: Date.now() + 4000 };
  dcDraw();
}
function dcUntap() {
  dc.tapped = {};
  dcDraw();
}
function dcValue(key) {
  const tap = dc.tapped[key];
  if (tap && Date.now() < tap.until && dc.state[key] !== tap.value) return tap.value;
  delete dc.tapped[key];
  return dc.state[key];
}

function dcDraw() {
  const pcOff = document.body.classList.contains('pcoff');
  const s = !pcOff && dc.state && dc.state.status === 'on' ? dc.state : null;
  const call = s && s.call;
  $('dcCard').dataset.view = call ? 'call' : s ? 'idle' : 'info';
  $('dcTitle').textContent = call ? call.name : 'Discord';
  $('dcDetail').textContent = call
    ? [call.guild, s.ping ? `${s.ping} ms` : ''].filter(Boolean).join(' · ')
    : '';
  if (call) dcDrawCall(s);
  else if (s) dcDrawIdle(s);
  else dcDrawInfo(pcOff ? 'pcoff' : dcStatus());
}

function dcDrawCall(s) {
  dcDrawPeople(s.call.people);
  const deaf = dcValue('deaf'),
    mute = dcValue('mute') || deaf;
  $('dcMute').classList.toggle('on', mute);
  $('dcMute').lastElementChild.textContent = mute ? 'Muted' : 'Mute';
  $('dcDeaf').classList.toggle('on', deaf);
  $('dcDeaf').lastElementChild.textContent = deaf ? 'Deafened' : 'Deafen';
  $('dcSounds').classList.toggle('any', s.sounds.length > 0);
  html(
    $('dcSounds'),
    s.sounds
      .map(
        (x) =>
          `<button data-id="${esc(x.id)}" data-guild="${esc(x.guild)}">${esc(x.emoji || '♪')} ${esc(x.name)}</button>`,
      )
      .join(''),
  );
}

// Keeps the pictures that are already there, so nothing flickers when somebody mutes
const dcPersonEls = new Map();
function dcDrawPeople(people) {
  const box = $('dcPeople'),
    n = people.length,
    me = dc.state.me;
  const columns = PHONE ? Math.min(3, n) : n <= 4 ? n : n <= 6 ? 3 : n <= 8 ? 4 : 5;
  box.style.setProperty('--n', Math.max(1, columns));
  box.dataset.size = n <= 2 ? 'xl' : n <= 4 ? 'l' : n <= 8 ? 'm' : 's';
  const here = new Set(people.map((p) => p.id));
  for (const [id, el] of dcPersonEls) {
    if (here.has(id)) continue;
    el.remove();
    dcPersonEls.delete(id);
  }
  people.forEach((p, i) => {
    let el = dcPersonEls.get(p.id);
    if (!el) {
      el = document.createElement('button');
      el.dataset.id = p.id;
      el.innerHTML = '<span class="avatar"></span><span class="who ellip"></span>';
      el.firstChild.style.setProperty('--h', dcHue(p.id));
      dcPersonEls.set(p.id, el);
    }
    if (box.children[i] !== el) box.insertBefore(el, box.children[i] || null);
    const isMe = p.id === me;
    const volume = p.vol !== 100 && !p.off && !isMe ? ` <small>${p.vol}%</small>` : '';
    html(el.firstChild, `${dcFace(p)}<span class="state">${dcBadge}</span>`);
    html(el.lastChild, esc(p.name) + volume);
    el.className = 'dc-person';
    el.classList.toggle('mute', isMe ? dcValue('mute') : p.mute);
    el.classList.toggle('deaf', isMe ? dcValue('deaf') : p.deaf);
    el.classList.toggle('off', p.off);
    el.classList.toggle('talking', dc.talking.has(p.id));
  });
}

function dcDrawIdle(s) {
  if (dc.joining && Date.now() > dc.joining.until) dc.joining = null;
  html(
    $('dcChannels'),
    s.channels.map(dcChannelButton).join('') ||
      '<div class="none">No channels here yet. Tap <b>Choose channels</b> and pick the ones you use. A channel you join on the PC shows up by itself.</div>',
  );
  html(
    $('dcMessages'),
    s.msgs.length
      ? '<div class="heading">New messages</div>' + s.msgs.slice(0, 6).map(dcMessageRow).join('')
      : '',
  );
}
function dcChannelButton(c) {
  const n = c.people.length,
    joining = dc.joining && dc.joining.id === c.id;
  const about = joining
    ? 'Joining…'
    : n > 1
      ? `${n} people there`
      : n
        ? `${c.people[0].name} is there`
        : c.guild || 'Empty';
  const more = n > 4 ? `<span class="avatar small more">+${n - 3}</span>` : '';
  return (
    `<button data-id="${esc(c.id)}" class="${n ? 'live' : ''}${joining ? ' wait' : ''}">${dcIcons.speaker}` +
    `<span class="shrink"><b class="ellip">${esc(c.name)}</b><small class="ellip">${esc(about)}</small></span>` +
    `<span class="faces">${c.people
      .slice(0, more ? 3 : 4)
      .map(dcSmallFace)
      .join('')}${more}</span></button>`
  );
}
const dcMessageRow = (m) =>
  `<button class="dc-message" data-channel="${esc(m.channel)}">${dcSmallIcon(m.title, m.icon)}` +
  `<span class="shrink"><b class="ellip">${esc(m.title)}</b><span class="text ellip">${esc(m.body)}</span></span>` +
  `<small>${ago(m.time)}</small></button>`;

// Not connected: what is missing, and a button for it
const DC_INFO = {
  pcoff: { title: 'The PC is off', text: 'Discord runs on the PC.' },
  setup: {
    title: 'Connect Discord once',
    text: 'It takes about five minutes, on the PC: who is talking, mute, volumes and your channels then show up here.',
    button: 'Open the setup on the PC',
    action: ['discord.setup', {}],
  },
  off: {
    title: 'Discord isn’t open',
    text: 'It connects by itself as soon as Discord runs on the PC.',
    button: 'Open Discord',
    action: ['launch', { app: 'discord' }],
  },
  login: {
    title: 'Discord wants your OK',
    text: 'Press Connect on the PC, then Authorize in Discord.',
    button: 'Open the setup on the PC',
    action: ['discord.setup', {}],
  },
  asking: { title: 'Look at Discord on the PC', text: 'Press Authorize in its window.' },
};
let dcInfoAction = null;
function dcDrawInfo(status) {
  const info = DC_INFO[status] || { title: 'Discord', text: 'One moment…' };
  $('dcInfoTitle').textContent = info.title;
  $('dcInfoText').textContent =
    (status === 'login' && dc.state && dc.state.note) || info.text;
  $('dcInfoButton').textContent = info.button || '';
  $('dcInfoButton').style.display = info.button ? '' : 'none';
  dcInfoAction = info.action || null;
}
$('dcInfoButton').addEventListener('click', async (e) => {
  if (dcInfoAction && (await act(...dcInfoAction, e.currentTarget))) toast('Opened on the PC', true);
});

// In a call
$('dcMute').addEventListener('click', async () => {
  if (!dc.state) return;
  const deaf = dcValue('deaf'),
    on = !(dcValue('mute') || deaf);
  dcTap('mute', on);
  let ok = true;
  if (deaf) {
    dcTap('deaf', false); // as in Discord: unmuting also ends "deafened"
    ok = await act('discord.deaf', { on: false });
  }
  if (!ok || !(await act('discord.mute', { on }))) dcUntap();
});
$('dcDeaf').addEventListener('click', async () => {
  if (!dc.state) return;
  const on = !dcValue('deaf');
  dcTap('deaf', on);
  if (!(await act('discord.deaf', { on }))) dcUntap();
});
$('dcLeave').addEventListener('click', (e) => act('discord.leave', {}, e.currentTarget));
$('dcSounds').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b) act('discord.sound', { id: b.dataset.id, guild: b.dataset.guild }, b);
});

// Not in a call
$('dcChannels').addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  dc.joining = { id: b.dataset.id, until: Date.now() + 9000 };
  dcDraw();
  setTimeout(dcDraw, 9100);
  if (await act('discord.join', { id: b.dataset.id })) return;
  dc.joining = null;
  dcDraw();
});
async function dcOpenMessage(channel) {
  if (channel && (await act('discord.open', { id: channel })))
    toast('Opened in Discord on the PC', true);
}
$('dcMessages').addEventListener('click', (e) => {
  const b = e.target.closest('.dc-message');
  if (b) dcOpenMessage(b.dataset.channel);
});

// One person: how loud, only for you
const dcVolume = $('dcVolumeSlider');
function dcShowVolume(percent) {
  dcVolume.style.setProperty('--p', percent / 2 + '%'); // the slider goes to 200
  $('dcVolumePct').textContent = percent + '%';
}
function dcShowMuted(on) {
  $('dcVolumeMute').classList.toggle('on', on);
  $('dcVolumeMute').textContent = on ? 'Muted for you' : 'Mute for me';
}
const dcVolumeDrag = slider(dcVolume, 'discord.person', 'vol', 150, dcShowVolume, dc.person);
$('dcPeople').addEventListener('click', (e) => {
  const b = e.target.closest('.dc-person');
  if (!b || !dc.state || !dc.state.call) return;
  if (b.dataset.id === dc.state.me) return toast('That is you: use the buttons below', true);
  const p = dc.state.call.people.find((x) => x.id === b.dataset.id);
  if (!p) return;
  dc.person.id = p.id;
  html($('dcVolumeWho'), `${dcSmallFace(p)}<span class="ellip">${esc(p.name)}</span>`);
  dcVolume.value = p.vol;
  dcShowVolume(p.vol);
  dcShowMuted(p.off);
  $('dcVolumeModal').classList.add('show');
});
$('dcVolumeMute').addEventListener('click', async () => {
  const off = !$('dcVolumeMute').classList.contains('on');
  if (await act('discord.person', { id: dc.person.id, off })) dcShowMuted(off);
});
$('dcVolumeReset').addEventListener('click', () => {
  if (dcVolumeDrag.dragging) return;
  dcVolume.value = 100;
  dcShowVolume(100);
  act('discord.person', { id: dc.person.id, vol: 100 });
});

// Which channels are on the page
$('dcChoose').addEventListener('click', () => {
  $('dcPopupSwitch').classList.toggle('on', dcPopupOn);
  $('dcPickModal').classList.add('show');
  dc.lists = {};
  dc.openServer = null;
  dcLoadList('servers', '/api/discord/servers');
});
$('dcPopupSwitch').addEventListener('click', () => {
  dcPopupOn = !dcPopupOn;
  localStorage.setItem('dcPop', dcPopupOn ? '1' : '0');
  $('dcPopupSwitch').classList.toggle('on', dcPopupOn);
});
async function dcLoadList(key, path) {
  dcDrawLists();
  if (dc.lists[key]) return;
  try {
    dc.lists[key] = (await api(path)).items;
  } catch (e) {
    dc.lists[key] = [];
    toast('Discord did not answer: ' + e.message);
  }
  dcDrawLists();
}
function dcDrawLists() {
  const servers = dc.lists.servers;
  const note = (text) => `<div class="note">${text}</div>`;
  const channelRow = (c) =>
    `<button class="channel${c.fav ? ' on' : ''}" data-channel="${esc(c.id)}">${dcIcons.speaker}` +
    `<span class="ellip">${esc(c.name)}</span><span class="star">${c.fav ? '★' : '☆'}</span></button>`;
  const channelRows = (list) =>
    !list ? note('…') : list.map(channelRow).join('') || note('No voice channels here.');
  const serverRow = (server) => {
    const open = dc.openServer === server.id;
    return (
      `<button data-server="${esc(server.id)}">${dcSmallIcon(server.name, server.icon)}` +
      `<span class="ellip">${esc(server.name)}</span><span>${open ? '▴' : '▾'}</span></button>` +
      (open ? channelRows(dc.lists[server.id]) : '')
    );
  };
  html(
    $('dcPickList'),
    !servers
      ? note('Asking Discord…')
      : servers.map(serverRow).join('') || note('No servers found.'),
  );
}
$('dcPickList').addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const id = b.dataset.server;
  if (id) {
    dc.openServer = dc.openServer === id ? null : id;
    return dc.openServer ? dcLoadList(id, '/api/discord/channels?id=' + id) : dcDrawLists();
  }
  const server = dc.lists.servers.find((x) => x.id === dc.openServer);
  const channel = (dc.lists[dc.openServer] || []).find((x) => x.id === b.dataset.channel);
  if (!server || !channel) return;
  channel.fav = !channel.fav;
  dcDrawLists();
  const body = { id: channel.id, name: channel.name, guild: server.name, on: channel.fav };
  if (await act('discord.fav', body)) return;
  channel.fav = !channel.fav;
  dcDrawLists();
});

// A new message pops up, whatever page is open
function dcNews(discord) {
  if (!discord) return;
  const message = discord.msg,
    firstLook = dc.lastMessage === null,
    id = message ? message.id : '';
  if (id === dc.lastMessage) return;
  dc.lastMessage = id;
  if (!message || firstLook || !dcPopupOn) return; // what was there before the first look isn't news
  html($('dcPopupIcon'), dcSmallIcon(message.title, message.icon));
  $('dcPopupTitle').textContent = message.title;
  $('dcPopupText').textContent = message.body;
  dcNews.channel = message.channel;
  $('dcPopup').classList.add('show');
  clearTimeout(dcNews.timer);
  dcNews.timer = setTimeout(dcHidePopup, 7000);
}
const dcHidePopup = () => $('dcPopup').classList.remove('show');
$('dcPopup').addEventListener('click', (e) => {
  dcHidePopup();
  if (!e.target.closest('#dcPopupClose')) dcOpenMessage(dcNews.channel);
});
