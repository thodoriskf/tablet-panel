// Album tint strength (Settings > Panel), kept on this device
let TINT = localStorage.getItem('tint') || 'subtle';
const applyTint = () =>
  ['off', 'subtle', 'vivid', 'immersive'].forEach((t) =>
    document.body.classList.toggle('tint-' + t, t === TINT),
  );
applyTint();

// Automatic page switches ask first: a banner counts down (Stay / Go now). Never while a finger is busy:
// a switch that comes up mid-use waits until the panel has been left alone for a few seconds.
let AUTO_SW = PHONE
  ? localStorage.getItem('autoSwitch') === '1'
  : localStorage.getItem('autoSwitch') !== '0';
const SG_QUIET = 8000;
const sg = { t: 0, left: 0, target: null, text: '', queue: null };
function suggest(p, text) {
  if (!AUTO_SW || !PAGES.includes(p) || PAGES[page] === p || sg.target) return;
  if (desk.classList.contains('show')) return; // nobody's looking: don't move things around
  if (document.querySelector('.modal.show, .ovw.show') || Date.now() - lastTouch < SG_QUIET) {
    sg.queue = { p, text, until: Date.now() + 90000 };
    return;
  }
  sg.queue = null;
  sg.target = p;
  sg.text = text;
  sg.left = 4;
  sgTick();
  $('suggest').classList.add('show');
  clearInterval(sg.t);
  sg.t = setInterval(sgTick, 1000);
}
function sgTick() {
  if (sg.left <= 0) return sgGo();
  $('sgText').textContent = `${sg.text} · ${PNAME[sg.target]} in ${sg.left}…`;
  sg.left--;
}
function sgEnd() {
  clearInterval(sg.t);
  $('suggest').classList.remove('show');
  sg.target = null;
}
function sgGo() {
  const p = sg.target;
  sgEnd();
  if (p && PAGES.includes(p)) goto(PAGES.indexOf(p));
}
$('sgStay').addEventListener('click', (e) => {
  e.stopPropagation();
  sgEnd();
});
$('sgGo').addEventListener('click', (e) => {
  e.stopPropagation();
  sgGo();
});
window.addEventListener(
  'pointerdown',
  (e) => {
    if (sg.target && !e.target.closest('#suggest')) sgEnd();
  },
  true,
); // touched something else: stay
setInterval(() => {
  const q = sg.queue;
  if (!q || sg.target) return;
  if (Date.now() > q.until || PAGES[page] === q.p) {
    sg.queue = null;
    return;
  }
  if (Date.now() - lastTouch >= SG_QUIET && !document.querySelector('.modal.show, .ovw.show')) {
    sg.queue = null;
    suggest(q.p, q.text);
  }
}, 1000);
let sgGame = null; // null until the first reading: a game already running isn't news

let uiVer = 0;
