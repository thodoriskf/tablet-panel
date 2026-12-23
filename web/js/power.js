// PC power
const PW_NAME = { sleep: 'Sleep', restart: 'Restart', shutdown: 'Shut down' };
let pwKind = 'sleep',
  powerSt = null;
const pwLeft = (s) =>
  s >= 3600
    ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`
    : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
function renderPower(p) {
  powerSt = p;
  $('powerBtn').classList.toggle('armed', !!p);
  $('powerText').textContent = p ? `${PW_NAME[p.kind]} ${pwLeft(p.left)}` : 'Power';
  $('pwActive').classList.toggle('on', !!p);
  html(
    $('pwActive'),
    p
      ? `<span>${PW_NAME[p.kind]} in ${pwLeft(p.left)}</span><button id="pwCancel">Cancel</button>`
      : '',
  );
}
function pwDraw() {
  each('#pwKind button', (b) => b.classList.toggle('sel', b.dataset.kind === pwKind));
  $('pwNowText').textContent = `Hold to ${PW_NAME[pwKind].toLowerCase()} now`;
}
$('powerBtn').addEventListener('click', () => {
  pwDraw();
  renderPower(powerSt);
  $('powerModal').classList.add('show');
});
$('pwKind').addEventListener('click', (e) => {
  const b = e.target.closest('[data-kind]');
  if (b) {
    pwKind = b.dataset.kind;
    pwDraw();
  }
});
$('pwWhen').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-min]');
  if (!b) return;
  if (await act('power.schedule', { kind: pwKind, minutes: +b.dataset.min }, b)) {
    toast(`${PW_NAME[pwKind]} in ${b.textContent}`, true);
    $('powerModal').classList.remove('show');
  }
});
$('pwActive').addEventListener('click', async (e) => {
  if (e.target.id === 'pwCancel' && (await act('power.cancel', {}, e.target))) {
    renderPower(null);
    toast('Timer cancelled', true);
  }
});
{
  const b = $('pwNow');
  let t;
  const stop = () => {
    clearTimeout(t);
    b.classList.remove('holding');
  };
  b.addEventListener('pointerdown', () => {
    b.classList.add('holding');
    t = setTimeout(() => {
      stop();
      $('powerModal').classList.remove('show');
      act('power.schedule', { kind: pwKind, minutes: 0 });
      toast(`${PW_NAME[pwKind]}…`, true);
    }, 1000);
  });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => b.addEventListener(ev, stop));
}

// the PC is off or asleep: Wake-on-LAN from the tablet, which keeps sending for 2 min and reports back in stats.wake
function wakeDraw(st) {
  const t =
    st === 'sending'
      ? 'Waking the PC… <b>up to 2 min</b>'
      : st === 'failed'
        ? 'The PC didn’t answer · <b>Try again</b>'
        : 'PC is off or asleep · <b>Wake it</b>';
  if (wakeDraw.t !== t) $('wakeText').innerHTML = wakeDraw.t = t;
}
$('wakePc').addEventListener('click', async () => {
  if (await act('pc.wake', {})) wakeDraw('sending');
});

// close buttons + tapping outside a sheet
each('.modal', (m) =>
  m.addEventListener('click', (e) => {
    if (e.target === m || e.target.closest('[data-close]')) m.classList.remove('show');
  }),
);
