function renderRest(s) {
  // audio
  if (s.audio) {
    const m = s.audio.mic_muted;
    each('.mic', (b) => {
      b.classList.toggle('muted', m === true);
      b.classList.toggle('live', m === false);
    });
    each('.micSlash', (e) => (e.style.display = m ? '' : 'none'));
    each('.micText', (e) => (e.textContent = m == null ? 'No mic' : m ? 'Muted' : 'Mic live'));
    if (
      !volSt.some((v) => v.dragging) &&
      s.audio.volume != null &&
      Date.now() - Math.max(...volSt.map((v) => v.at)) > 800
    ) {
      vols.forEach((o) => {
        o.value = s.audio.volume;
        paint(o, s.audio.volume);
      });
      each('.volPct', (p) => (p.textContent = s.audio.volume + '%'));
    }
    each('.muteBtn', (b) => b.classList.toggle('muted', !!s.audio.muted));
    const mics = s.audio.mics;
    if (Date.now() - micAllAt > 2500) {
      $('micAll').style.display = mics && mics.count ? '' : 'none';
      $('micAll').classList.toggle('on', !!(mics && mics.all_muted));
      $('micAllT').textContent =
        mics && mics.all_muted
          ? `${mics.count > 1 ? 'All mics' : 'Mic'} muted · tap to unmute`
          : mics && mics.count > 1
            ? `Mute all ${mics.count} mics`
            : 'Mute mic';
    }
    each('.volWaves', (e) => (e.style.display = s.audio.muted ? 'none' : ''));
    each('.volX', (e) => (e.style.display = s.audio.muted ? '' : 'none'));
  }
  renderMedia(s.media);

  // outputs
  const outs = s.outputs || [];
  const outKey = JSON.stringify(outs);
  if (s.outputs != null && $('outs').dataset.k !== outKey) {
    $('outs').dataset.k = outKey;
    $('sndName').textContent = ((outs.find((o) => o.default) || {}).name || 'Sound output').replace(
      /\s*\(.*\)$/,
      '',
    );
    $('outs').innerHTML = outs.length
      ? outs
          .map((o) => {
            const m = o.name.match(/^(.*?)\s*\((.*)\)$/) || [0, o.name, ''];
            return `<button data-action="audio.output" data-id="${esc(o.id)}" class="${o.default ? 'sel' : ''}"><svg><use href="#i-spk"/></svg><span class="ellip"><div class="n ellip">${esc(m[1])}</div><div class="d ellip">${esc(m[2])}${o.default ? ' · in use' : ''}</div></span></button>`;
          })
          .join('')
      : '<div class="note">No playback devices found.</div>';
  }

  // monitor
  if (s.brightness != null && !brSt.dragging && Date.now() - brSt.at > 2500) {
    br.value = s.brightness;
    paint(br, s.brightness, $('brPct'));
  }
  if ('brightness' in s && s.outputs != null)
    $('brNote').textContent = s.brightness == null ? 'brightness not supported' : '';
  $('nl').classList.toggle('sel', s.nightlight === true);
  $('nl').title = s.nightlight ? 'Night light: on' : 'Night light: off';

  // power plan
  each('#plans button', (b) => b.classList.toggle('sel', b.dataset.plan === s.plan));

  renderCalendar(s.calendar);
  renderSensors(s.sensors, s);
  renderMixer(s.mixer);
  renderNotes(s.notes);
  const m = s.media;
  html(
    $('dkNp'),
    m && m.title
      ? `${m.playing ? '♪' : '❚❚'} <b>${esc(m.title)}</b>${m.artist ? ' · ' + esc(m.artist) : ''}`
      : '',
  );
}

// Layout self-check: tell the PC what doesn't fit on this screen (logged there)
let repAt = 0,
  repPage = -1;
function layoutReport() {
  // forces a full layout: only after a page change or every 15 s, never mid-slide
  // the phone's pages scroll: nothing to report
  if (PHONE || moving || (page === repPage && Date.now() - repAt < 15000)) return '';
  repAt = Date.now();
  repPage = page;
  const pg = document.querySelector(`.page[data-page="${PAGES[page]}"]`);
  if (!pg) return '';
  const name = (c) =>
    ((c.querySelector('.label, h3, h2') || {}).textContent || c.className).trim().slice(0, 24);
  const bad = [...pg.querySelectorAll('.card')]
    .filter((c) => c.scrollHeight > c.clientHeight + 2 || c.scrollWidth > c.clientWidth + 2)
    .map((c) => `${name(c)}:${c.scrollHeight - c.clientHeight}/${c.scrollWidth - c.clientWidth}`);
  if (pg.scrollHeight > pg.clientHeight + 2) bad.push(`PAGE:${pg.scrollHeight - pg.clientHeight}`);
  return `&vp=${innerWidth}x${innerHeight}@${devicePixelRatio}&fs=${getComputedStyle(document.body).fontSize}&ov=${encodeURIComponent(bad.join('|'))}`;
}
