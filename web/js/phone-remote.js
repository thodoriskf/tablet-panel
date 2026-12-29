// Phone extras: remote for the PC, alarm light, "Send to PC"
let phoneStats = () => {};
if (PHONE) {
  let tablet = ''; // the alarm runs on the tablet, whichever address this page came from
  // the PC's own address: the remote goes there directly, the tablet in between is too slow
  let lan = '';
  phoneStats = (j) => {
    lan = /^http:\/\/[\d.]+:\d+$/.test(j.lan || '') ? j.lan : '';
    tablet =
      location.port === '8080'
        ? location.origin
        : /^http:\/\/[\d.]+:\d+$/.test(j.tablet || '')
          ? j.tablet
          : '';
    document.body.classList.toggle('hasrem', !!lan);
    const n = +j.phones || 0;
    $('phPhones').textContent = lan
      ? n
        ? `${n} allowed`
        : 'none yet: the PC asks the first time'
      : 'the PC is off';
    const a = j.stats && j.stats.lights_auto;
    if (
      a &&
      a.alarm_plan &&
      Date.now() - minsAt > 3000 &&
      !document.querySelector('#phPlan select:focus')
    )
      showPlan(a.alarm_plan);
  };

  // The connection
  const RM = { ws: null, open: false, ready: false, stop: false, tries: 0 };
  let pid = localStorage.getItem('phoneId');
  if (!/^[0-9a-f]{32}$/.test(pid || '')) {
    pid = [...crypto.getRandomValues(new Uint8Array(16))]
      .map((x) => x.toString(16).padStart(2, '0'))
      .join('');
    localStorage.setItem('phoneId', pid);
  }
  const st = (t, on) => {
    $('remSt').textContent = t;
    $('remSt').classList.toggle('on', !!on);
  };
  const card = (h) => {
    $('remCode').innerHTML = h || '';
    $('remCode').classList.toggle('show', !!h);
  };
  const send = (...m) => {
    if (RM.ready && RM.ws && RM.ws.readyState === 1) RM.ws.send(JSON.stringify(m));
  };
  function connect() {
    if (!RM.open || RM.ws || RM.stop) return;
    if (!lan) {
      st('the PC is off');
      return;
    }
    st('connecting…');
    const ws = (RM.ws = new WebSocket(
      lan.replace('http', 'ws') + '/api/remote?t=' + encodeURIComponent(token),
    ));
    ws.onopen = () => ws.send(JSON.stringify(['hi', pid, 'iPhone']));
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m[0] === 'ok') {
        RM.ready = true;
        RM.tries = 0;
        st('connected', true);
        card('');
      }
      if (m[0] === 'ask') {
        st('');
        card(
          `<span>Look at the PC and press <strong>Yes</strong><br>if it shows this number:</span><b>${esc(m[1])}</b>`,
        );
      }
      if (m[0] === 'no') {
        RM.stop = true;
        st('');
        card(
          `<span>${m[1] === 'busy' ? 'The PC is already asking, or has just said no.' : 'Not allowed on the PC.'}</span><button id="remAgain">Ask again</button>`,
        );
      }
      if (m[0] === 'blocked') {
        st('the PC is locked, or shows an administrator window');
        clearTimeout(RM.t);
        RM.t = setTimeout(() => RM.ready && st('connected', true), 3000);
      }
    };
    ws.onclose = () => {
      if (RM.ws !== ws) return;
      RM.ws = null;
      RM.ready = false;
      if (RM.open && !RM.stop) {
        card('');
        st('reconnecting…');
        setTimeout(connect, Math.min(5000, 400 * 2 ** RM.tries++));
      }
    };
  }
  function hangUp() {
    const ws = RM.ws;
    RM.ws = null;
    RM.ready = false;
    if (ws) ws.close();
  }
  setInterval(() => send('p'), 10000);
  $('phRem').addEventListener('click', () => {
    RM.open = true;
    RM.stop = false;
    RM.tries = 0;
    card('');
    $('remModal').classList.add('show');
    fit();
    connect();
  });
  $('remCode').addEventListener('click', (e) => {
    if (e.target.id === 'remAgain') {
      hangUp();
      RM.stop = false;
      card('');
      connect();
    }
  });
  new MutationObserver(() => {
    if (RM.open && !$('remModal').classList.contains('show')) {
      RM.open = false;
      $('remType').blur();
      hangUp();
    }
  }).observe($('remModal'), { attributes: true, attributeFilter: ['class'] });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) hangUp();
    else if (RM.open) {
      RM.tries = 0;
      connect();
    }
  });

  // Trackpad
  const pad = $('remPad'),
    SPEED = () => +localStorage.getItem('remSpeed') || 1;
  let T = null,
    tapAt = 0,
    mv = [0, 0],
    wh = [0, 0],
    raf = 0;
  const flush = () => {
    raf = 0;
    if (mv[0] || mv[1]) send('m', +mv[0].toFixed(2), +mv[1].toFixed(2));
    if (wh[0] || wh[1]) send('s', Math.round(wh[0]), Math.round(wh[1]));
    mv = [0, 0];
    wh = [0, 0];
  };
  const mid = (e) => {
    const l = [...e.targetTouches];
    return [
      l.reduce((a, t) => a + t.clientX, 0) / l.length,
      l.reduce((a, t) => a + t.clientY, 0) / l.length,
    ];
  };
  pad.addEventListener(
    'touchstart',
    (e) => {
      if (e.target.closest('.rem-code')) return;
      e.preventDefault();
      if (document.activeElement === $('remType') && !document.body.classList.contains('rem-kb'))
        $('remType').blur();
      const now = performance.now();
      if (!T) T = { n: 0, at: now, moved: 0, drag: now - tapAt < 280 };
      T.n = Math.max(T.n, e.targetTouches.length);
      T.p = mid(e);
      T.t = now;
      pad.classList.add('on');
    },
    { passive: false },
  );
  pad.addEventListener(
    'touchmove',
    (e) => {
      if (!T) return;
      e.preventDefault();
      const p = mid(e),
        dx = p[0] - T.p[0],
        dy = p[1] - T.p[1],
        now = performance.now(),
        dt = Math.max(1, now - T.t),
        d = Math.hypot(dx, dy);
      T.p = p;
      T.t = now;
      T.moved += d;
      if (T.moved < 5) return; // a tap that wobbles stays a tap
      if (T.n >= 2) {
        wh[0] -= dx * 3;
        wh[1] += dy * 3;
      } // like a phone: the page follows the fingers
      else {
        if (T.drag && !T.down) {
          T.down = true;
          send('b', 'left', 1);
        }
        const g = SPEED() * (1 + Math.min(2.4, (d / dt) * 1.5)); // slow = exact, quick = far
        mv[0] += dx * g;
        mv[1] += dy * g;
      }
      if (!raf) raf = requestAnimationFrame(flush);
    },
    { passive: false },
  );
  const lift = (e) => {
    if (!T) return;
    if (e.targetTouches.length) {
      T.p = mid(e);
      return;
    }
    const t = T,
      now = performance.now();
    T = null;
    tapAt = 0;
    pad.classList.remove('on');
    if (raf) {
      cancelAnimationFrame(raf);
      flush();
    }
    if (t.down) send('b', 'left', 0);
    else if (e.type === 'touchend' && t.moved < 5 && now - t.at < 350) {
      send('c', t.n >= 2 ? 'right' : 'left');
      if (t.n < 2) tapAt = now;
    }
  };
  pad.addEventListener('touchend', lift);
  pad.addEventListener('touchcancel', lift);

  // Buttons and keys: Left can be held with one thumb while the other finger drags
  each('.rem-btns button', (b) => {
    const set = (on) => (e) => {
      e.preventDefault();
      if (b.classList.contains('hit') === on) return;
      b.classList.toggle('hit', on);
      send('b', b.dataset.b, on ? 1 : 0);
    };
    b.addEventListener('touchstart', set(true), { passive: false });
    b.addEventListener('touchend', set(false));
    b.addEventListener('touchcancel', set(false));
  });
  each('#remKeys button', (b) => {
    let t = 0;
    const off = () => {
      clearTimeout(t);
      clearInterval(t);
      t = 0;
      b.classList.remove('hit');
    };
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      off();
      b.classList.add('hit');
      if ('r' in b.dataset) {
        send('k', b.dataset.k);
        b._done = true;
        t = setTimeout(() => {
          t = setInterval(() => send('k', b.dataset.k), 70);
        }, 380);
      } else b._done = false;
    });
    b.addEventListener('mousedown', (e) => e.preventDefault()); // keep the phone's keyboard open
    ['pointerup', 'pointercancel', 'pointerleave'].forEach((n) => b.addEventListener(n, off));
    b.addEventListener('click', () => {
      if (!b._done) send('k', b.dataset.k);
      b._done = false;
    });
  });

  // Typing: whatever changes in the field is repeated on the PC (so dictation, accents and corrections work too).
  // An invisible mark stays in front: deleting it means "backspace" while the field is empty.
  const box = $('remType'),
    Z = '\u200b';
  let was = Z;
  const clean = (s) =>
    s
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201c\u201d]/g, '"')
      .replaceAll(Z, '');
  const reset = () => {
    box.value = was = Z;
  };
  box.addEventListener('focus', () => {
    if (!box.value.startsWith(Z)) reset();
  });
  box.addEventListener('blur', () => {
    box.value = '';
    was = Z;
  });
  box.addEventListener('input', () => {
    const cur = box.value;
    let p = 0;
    while (p < was.length && p < cur.length && was[p] === cur[p]) p++;
    if (p && /[\ud800-\udbff]/.test(was[p - 1])) p--; // never cut an emoji in half
    const gone = [...was.slice(p)].length,
      add = clean(cur.slice(p));
    if (gone) send('k', 'backspace', gone);
    if (add) send('t', add);
    was = cur;
    if (!cur.startsWith(Z)) {
      was = Z + clean(cur);
      box.value = was;
    }
  });
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      send('k', 'enter');
      reset();
    }
  });

  // The phone's own keyboard covers the lower half: keep everything above it
  const vv = window.visualViewport;
  function fit() {
    if (!RM.open || !vv) return;
    const kb =
      window.innerHeight - vv.height > 120 ||
      (document.activeElement === box && screen.height - vv.height > 280);
    document.body.classList.toggle('rem-kb', kb);
    const m = $('remModal').style;
    if (kb) {
      m.setProperty('--rh', vv.height + 'px');
      m.setProperty('--rt', vv.offsetTop + 'px');
    } else {
      m.removeProperty('--rh');
      m.removeProperty('--rt');
    }
  }
  if (vv) {
    vv.addEventListener('resize', fit);
    vv.addEventListener('scroll', fit);
  }

  // Settings > iPhone
  let minsAt = 0;
  const copy = (text, done = 'Copied: paste it in Shortcuts') => {
    // the modern clipboard needs https; this way works on a plain home address
    const t = document.createElement('textarea');
    t.value = text;
    t.readOnly = true;
    t.style.cssText = 'position:fixed;top:0;left:0;opacity:0;font-size:16px';
    document.body.append(t);
    t.select();
    t.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    t.remove();
    toast(ok ? done : 'Could not copy', ok);
  };
  const hook = (base, name) => `${base}/api/hook/${name}?t=${encodeURIComponent(token)}`;
  $('phAlarmCopy').addEventListener('click', () => {
    // always through the tablet: it works with the PC off
    if (!tablet) return toast('The tablet is not answering: wake it and try again');
    copy(hook(tablet, 'alarm'));
  });
  $('phLinkCopy').addEventListener('click', () =>
    copy(
      `${tablet || location.origin}/?t=${encodeURIComponent(token)}`,
      'Copied: paste it in the icon',
    ),
  );
  $('phSendCopy').addEventListener('click', () =>
    lan ? copy(hook(lan, 'send')) : toast('Turn the PC on first'),
  );
  $('phAlarmTry').addEventListener('click', async (e) => {
    if (await act('light.wakenow', { quick: true }, e.currentTarget))
      toast('Preview: 1 minute takes 1 second', true);
  });
  // the alarm light: from no light to low, medium and high, each with its own time and brightness (the iPhone's own pickers)
  let plan = null;
  const opts = (list, text) => list.map((v) => `<option value="${v}">${text(v)}</option>`).join('');
  $('phPlan').innerHTML = ['Low light', 'Medium', 'High']
    .map(
      (n, i) => `<div class="ph-row"><span>${n}</span>
    <select data-i="${i}" data-k="0" aria-label="${n}: after how many minutes">${opts(
      Array.from({ length: 46 }, (_, m) => m),
      (m) => (m ? `after ${m} min` : 'at once'),
    )}</select>
    <select data-i="${i}" data-k="1" aria-label="${n}: how bright">${opts([1, 3, 5, 8, ...Array.from({ length: 19 }, (_, x) => 10 + x * 5)], (v) => v + '%')}</select></div>`,
    )
    .join('');
  function showPlan(p) {
    plan = p.map((x) => [...x]);
    each('#phPlan select', (s) => {
      s.value = plan[s.dataset.i][s.dataset.k];
    });
  }
  $('phPlan').addEventListener('change', (e) => {
    const s = e.target.closest('select');
    if (!s || !plan) return;
    const i = +s.dataset.i,
      k = +s.dataset.k,
      v = +s.value;
    plan[i][k] = v;
    if (!k)
      plan.forEach((x, j) => {
        x[0] = j < i ? Math.min(x[0], v) : Math.max(x[0], v);
      }); // the steps stay in order
    minsAt = Date.now();
    showPlan(plan);
    s.blur();
    act('light.prefs', { alarm_plan: plan });
  });
  const spd = () =>
    each('#phSpeed button', (b) => b.classList.toggle('sel', +b.dataset.v === SPEED()));
  $('phSpeed').addEventListener('click', (e) => {
    const b = e.target.closest('[data-v]');
    if (b) {
      localStorage.setItem('remSpeed', b.dataset.v);
      spd();
    }
  });
  spd();
  $('phForget').addEventListener('click', async (e) => {
    if (await act('remote.forget', {}, e.currentTarget))
      toast('Forgotten: the PC will ask again', true);
  });
}
