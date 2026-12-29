// Volume mixer
const mixSt = {};
function renderMixer(list) {
  if (list == null) return;
  const box = $('mixer'),
    key = list.map((m) => m.key).join('|');
  if (box.dataset.k !== key) {
    box.dataset.k = key;
    box.innerHTML = list.length
      ? list
          .map(
            (m) => `
      <div class="mx" data-mx="${esc(m.key)}">
        <span class="n">${
          m.icon
            ? `<img class="mxi" alt="" src="/api/mixicon?key=${encodeURIComponent(m.key)}&t=${encodeURIComponent(token)}" onerror="this.removeAttribute('src');this.classList.add('ph')">`
            : `<i class="mxi ph">${esc(m.key === 'system' ? '♪' : m.name.slice(0, 1).toUpperCase())}</i>`
        }<span>${esc(m.name)}<small data-f="st"></small></span></span>
        <button data-action="mixer.mute" data-key="${esc(m.key)}" aria-label="Mute ${esc(m.name)}"><svg width="20" height="20"><use href="#i-spk"/></svg></button>
        <input type="range" min="0" max="100" value="${m.level}">
        <span class="pct" data-f="pct">${m.level}%</span>
      </div>`,
          )
          .join('')
      : '<div class="note">No apps are playing sound.</div>';
    list.forEach((m) => {
      const row = box.querySelector(`[data-mx="${CSS.escape(m.key)}"]`),
        r = row.querySelector('input');
      mixSt[m.key] = slider(
        r,
        'mixer.set',
        'level',
        120,
        (v) => paint(r, v, row.querySelector('[data-f="pct"]')),
        { key: m.key },
      );
    });
  }
  list.forEach((m) => {
    const row = box.querySelector(`[data-mx="${CSS.escape(m.key)}"]`);
    if (!row) return;
    const r = row.querySelector('input'),
      b = row.querySelector('button'),
      st = mixSt[m.key];
    row.classList.toggle('idle', !m.active);
    row.querySelector('[data-f="st"]').textContent = m.muted
      ? 'muted'
      : m.active
        ? 'playing'
        : 'idle';
    b.classList.toggle('muted', m.muted);
    b.dataset.on = m.muted ? '' : '1';
    if (!st.dragging && Date.now() - st.at > 1500) {
      r.value = m.level;
      paint(r, m.level, row.querySelector('[data-f="pct"]'));
    }
  });
}

// every microphone at once (not only the default one): an "I'm not on mic" switch
let micAllAt = 0;
$('micAll').addEventListener('click', async (e) => {
  const b = e.currentTarget,
    mute = !b.classList.contains('on');
  micAllAt = Date.now();
  b.classList.toggle('on', mute);
  $('micAllT').textContent = mute ? 'Muting…' : 'Unmuting…';
  if (!(await act('mic.all', { on: mute }, b))) {
    micAllAt = 0;
    b.classList.toggle('on', !mute);
  } else toast(mute ? 'Every microphone is muted' : 'Microphones are back on', true);
  micAllAt = Date.now() - 1500;
});

// Notifications
let notes = [],
  newestSeen = +localStorage.getItem('notesNewest') || 0,
  lastSeen = +localStorage.getItem('notesSeen') || 0;
const ago = (t) => {
  const m = Math.round((Date.now() / 1000 - t) / 60);
  return m < 1
    ? 'now'
    : m < 60
      ? m + 'm ago'
      : m < 1440
        ? Math.round(m / 60) + 'h ago'
        : Math.round(m / 1440) + 'd ago';
};
function renderNotes(list) {
  notes = list || [];
  // Discord's messages already pop up by themselves (dcNews)
  const shownByDiscord = (n) =>
    dcPopupOn && dcStatus() === 'on' && /^discord/i.test(n.app || '');
  const fresh = notes.filter((n) => n.time > newestSeen && !shownByDiscord(n));
  if (fresh.length && newestSeen)
    toast(`${fresh[0].app ? fresh[0].app + ': ' : ''}${fresh[0].title}`, true);
  if (notes.length) {
    newestSeen = Math.max(newestSeen, notes[0].time);
    localStorage.setItem('notesNewest', newestSeen);
  }
  const unread = notes.filter((n) => n.time > lastSeen);
  $('bellN').style.display = unread.length ? '' : 'none';
  $('bellN').textContent = unread.length > 9 ? '9+' : unread.length;
}
$('bell').addEventListener('click', () => {
  $('notesBox').innerHTML =
    '<div class="label" style="margin-bottom:6px">Notifications</div>' +
    (notes.length
      ? notes
          .map(
            (n) => `
    <div class="nt${n.time > lastSeen ? ' new' : ''}"><div class="h"><span>${esc(n.app)}</span><span>${ago(n.time)}</span></div>
    <b>${esc(n.title)}</b><span class="body">${esc(n.body)}</span></div>`,
          )
          .join('')
      : '<div class="note">No notifications in the Windows notification center.</div>');
  $('notesModal').classList.add('show');
  lastSeen = Date.now() / 1000;
  localStorage.setItem('notesSeen', lastSeen);
  renderNotes(notes);
});
$('notesModal').addEventListener('click', () => $('notesModal').classList.remove('show'));
