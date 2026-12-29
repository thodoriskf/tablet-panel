// The phone must not stop with the PC. The PC's address goes away with the PC, but the tablet serves the same page and
// always answers. So a phone page that came from the PC moves to the tablet's address as soon as the tablet answers,
// also when the PC disappears halfway.
let moveStats = () => {}; // with every good poll
let moveLost = () => {}; // when a poll fails
if (PHONE) {
  const ADDRESS = /^http:\/\/[\d.]+:\d+$/;
  const mv = {
    url: localStorage.getItem('tabletUrl') || '',
    next: 0, // don't try before this time
    busy: false,
    later: false, // "Later" was tapped
  };
  const elsewhere = () => ADDRESS.test(mv.url) && mv.url !== location.origin;

  // the key as in the QR code, and the settings behind the #, which is never sent to a server
  const link = () => {
    const settings = {};
    MOVE_KEYS.forEach((k) => {
      const v = localStorage.getItem(k);
      if (v && v.length < 400) settings[k] = v;
    });
    return `${mv.url}/?t=${encodeURIComponent(token)}#m=${encodeURIComponent(JSON.stringify(settings))}`;
  };

  // Is it really the tablet's panel? Its icon is open to everyone, so asking for it gives no key away
  const answers = () =>
    new Promise((done) => {
      const icon = new Image();
      const timer = setTimeout(() => done(false), 4000);
      icon.onload = () => {
        clearTimeout(timer);
        done(icon.naturalWidth === 192);
      };
      icon.onerror = () => {
        clearTimeout(timer);
        done(false);
      };
      icon.src = `${mv.url}/icon-192.png?${Date.now()}`;
    });

  const inUse = (lost) =>
    document.hidden ||
    moving ||
    drag.on ||
    (!lost && Date.now() - lastTouch < 1500) ||
    !!document.querySelector(
      '.modal.show, .ovw.show, .gate.show, select:focus, textarea:focus, input:not([type=range]):focus',
    );

  function card(title, text, dismiss, href) {
    $('mvTitle').textContent = title;
    $('mvText').innerHTML = text;
    $('mvNo').textContent = dismiss;
    $('mvGo').style.display = href ? '' : 'none';
    if (href) $('mvGo').href = href;
    $('mvCard').classList.add('show');
  }
  const closeCard = () => $('mvCard').classList.remove('show');

  async function move(lost) {
    if (!elsewhere() || mv.busy || Date.now() < mv.next || inUse(lost)) return;
    mv.busy = true;
    const ok = await answers();
    mv.busy = false;
    if (ok && inUse(lost)) return; // touched in the meantime: the next poll tries again
    mv.next = Date.now() + (lost ? 3000 : 30000);
    if (!ok) return;
    if (!navigator.standalone) return location.replace(link());
    // a Home Screen icon can't change its own address: iOS would show the other one in a small browser window
    if (!mv.later)
      card(
        lost ? 'The PC is off' : 'This icon stops when the PC is off',
        'Open the panel through the tablet, then press <b>Share</b> → <b>Add to Home Screen</b> there and delete this icon.',
        'Later',
        link(),
      );
  }

  moveStats = (j) => {
    const fromPc = !!j.stats && j.stats.pc === undefined; // only the tablet's server says whether the PC is on
    $('phVia').innerHTML = fromPc
      ? 'This page comes from <b>the PC</b>, so it stops when the PC is off. It moves to the tablet by itself when the tablet answers.'
      : 'This page comes from <b>the tablet</b>, so it also works when the PC is off.';
    if (!fromPc) return;
    if (ADDRESS.test(j.tablet || '') && j.tablet !== mv.url) {
      mv.url = j.tablet;
      mv.next = 0;
      localStorage.setItem('tabletUrl', j.tablet);
    }
    move(false);
  };
  moveLost = () => move(true);

  // back on the page after a while: a PC that is gone takes 10 s to notice, so look for the tablet sooner
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    const at = Date.now();
    setTimeout(() => {
      if (poll.ok < at) move(true);
    }, 2500);
  });

  $('mvGo').addEventListener('click', closeCard);
  $('mvNo').addEventListener('click', () => {
    closeCard();
    if (!cameOver) {
      mv.later = true;
      return;
    }
    localStorage.setItem('addrSeen', '1');
    history.replaceState(null, '', location.pathname + location.search);
  });

  // Just came over: the old icon or bookmark still points at the PC, and only the user can replace that.
  // The settings stay in the address until "Got it", so a Home Screen icon made now starts with them.
  if (cameOver && !navigator.standalone) {
    if (!localStorage.getItem('addrSeen'))
      card(
        'Now it works with the PC off too',
        'Save <b>this</b> page: press <b>Share</b> → <b>Add to Home Screen</b>. Then delete your old icon or bookmark, because that one stops when the PC is off.',
        'Got it',
      );
    else {
      history.replaceState(null, '', location.pathname + location.search);
      toast('Your old link stops when the PC is off: save this page instead');
    }
  }
}
