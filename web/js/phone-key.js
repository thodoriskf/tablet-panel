// The phone's key and settings, before anything else starts.
// Settings that travel along when the phone's page moves from the PC's address to the tablet's (phone-address.js).
const MOVE_KEYS = [
  'phoneId',
  'remSpeed',
  'pageLayout',
  'tint',
  'stackSlides',
  'autoSwitch',
  'homeMin',
  'deskIdleMin',
  'deskFace',
  'vizOn',
  'lyrOn',
  'spTab',
  'notesNewest',
  'notesSeen',
];
let cameOver = false; // this page was just opened by a move

// The settings come behind the # of the address, which is never sent to a server. The first time they all count;
// later only what is missing here, because this address is then the one in use.
if (PHONE && qs.get('t') && location.hash.startsWith('#m=')) {
  const known = localStorage.getItem('panelToken');
  // a link with another key brings nothing along
  if (!known || known === qs.get('t')) {
    try {
      const settings = JSON.parse(decodeURIComponent(location.hash.slice(3)));
      const first = !localStorage.getItem('movedIn');
      MOVE_KEYS.forEach((k) => {
        if (typeof settings[k] === 'string' && (first || localStorage.getItem(k) === null))
          localStorage.setItem(k, settings[k]);
      });
      localStorage.setItem('movedIn', '1');
      cameOver = true;
    } catch (e) {} // not a link of ours: start without them
  }
}

// A Home Screen icon has its own memory, so it only knows the key if the key is in the address it was saved from.
// The browser remembers the key and shows the panel without it: put it back, so that any icon made here works.
if (PHONE && !navigator.standalone && !qs.get('t') && localStorage.getItem('panelToken'))
  history.replaceState(
    null,
    '',
    `${location.pathname}?t=${encodeURIComponent(localStorage.getItem('panelToken'))}${location.hash}`,
  );

// No key: paste the panel's link once, and this icon keeps it
if (PHONE) {
  $('gate').firstElementChild.innerHTML = `
    <h2>Not connected</h2>
    <p class="sub">
      ${navigator.standalone ? 'This icon was saved without the panel’s key.' : 'This address has no panel key in it.'}
      Copy the panel’s link in your browser, where the panel works, and paste it here:
    </p>
    <input id="gateIn" type="text" placeholder="http://…" aria-label="The panel’s link" autocomplete="off"
      autocorrect="off" autocapitalize="off" spellcheck="false" enterkeyhint="go">
    <button id="gateGo">Connect</button>
    <p class="gate-msg" id="gateMsg" role="status"></p>
    <p class="sub">
      No link? Open <code>http://127.0.0.1:8765/connect</code> on the PC and scan the code with the iPhone’s camera.
    </p>`;
  const say = (text) => {
    $('gateMsg').textContent = text;
  };
  const connect = async () => {
    const link = $('gateIn').value.trim();
    const key = /[?&]t=([^&#\s]+)/.exec(link);
    if (!key) return say(link ? 'That link has no key in it. It should contain ?t=' : '');
    say('Checking…');
    try {
      const r = await fetch('/api/stats?page=dash', {
        headers: { 'X-Token': decodeURIComponent(key[1]) },
        signal: AbortSignal.timeout(10000),
      });
      if (!r.ok) return say('That key is not right. Copy the link again.');
      const settings = /#m=\S+$/.exec(link);
      location.replace(`/?t=${key[1]}${settings ? settings[0] : ''}`);
    } catch (e) {
      say('The panel is not answering. Is the phone on your home Wi-Fi?');
    }
  };
  $('gateGo').addEventListener('click', connect);
  $('gateIn').addEventListener('input', () => {
    if (/[?&]t=/.test($('gateIn').value)) connect(); // a paste is enough
  });
  $('gateIn').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') connect();
  });
}
