// Colour scenes, each with a small picture. The first colour is for the first light, the second for the second.
// The pictures are drawn here as SVG, once, and used as button backgrounds.
const GAL = [
  { id: 'sunset', n: 'Sunset', art: 'hills', c: ['#ff6a14', '#8a2be2'], b: 70 },
  { id: 'alpine', n: 'Alpine', art: 'peaks', c: ['#2f8cff', '#ffa02a'], b: 80 },
  { id: 'lake', n: 'Lake', art: 'lake', c: ['#00c8b0', '#1e5bff'], b: 70 },
  { id: 'coast', n: 'Coast', art: 'sea', c: ['#12c4ff', '#ff6a50'], b: 80 },
  { id: 'forest', n: 'Forest', art: 'forest', c: ['#1fc04a', '#c8d420'], b: 65 },
  { id: 'aurora', n: 'Aurora', art: 'aurora', c: ['#12e68a', '#7a3cff'], b: 60 },
  { id: 'desert', n: 'Desert', art: 'dunes', c: ['#ffa21a', '#ff3b4a'], b: 75 },
  { id: 'blossom', n: 'Blossom', art: 'blossom', c: ['#ff4fa0', '#ff9a78'], b: 75 },
  { id: 'neon', n: 'Neon', art: 'city', c: ['#ff1fb4', '#14c8ff'], b: 85 },
  { id: 'lavender', n: 'Lavender', art: 'fields', c: ['#9a5cff', '#ff78c8'], b: 65 },
  { id: 'ember', n: 'Ember', art: 'fire', c: ['#ff5a00', '#ff2200'], b: 35 },
  { id: 'midnight', n: 'Midnight', art: 'night', c: ['#1238ff', '#5a18e0'], b: 25 },
];
const DUSK = '#0a0716';
const pine = (x, y, h) =>
  `<path d="M${x} ${y - h}l${h * 0.2} ${h * 0.38}h${-h * 0.09}l${h * 0.17} ${h * 0.32}h${-h * 0.1}l${h * 0.15} ${h * 0.3}h${-h * 0.66}l${h * 0.15} ${-h * 0.3}h${-h * 0.1}l${h * 0.17} ${-h * 0.32}h${-h * 0.09}z"/>`;
const stars = [
  [18, 16],
  [44, 30],
  [66, 10],
  [92, 24],
  [118, 12],
  [150, 34],
  [176, 14],
  [188, 40],
  [30, 46],
  [130, 44],
]
  .map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="${i % 3 ? 0.9 : 1.4}"/>`)
  .join('');
const ART = {
  hills: () =>
    `<circle cx="132" cy="60" r="19" fill="#fff3c4" opacity=".9"/><g fill="${DUSK}"><path opacity=".32" d="M0 78Q38 52 84 72T200 60V120H0z"/><path opacity=".62" d="M0 98Q58 74 118 94T200 86V120H0z"/></g>`,
  peaks: () =>
    `<g fill="${DUSK}"><path opacity=".28" d="M0 84 34 44l20 20 34-42 38 46 22-22 52 46v44H0z"/><path fill="#fff" opacity=".55" d="M88 22l15 18-9-3-6 6-7-6-6 1z"/><path opacity=".55" d="M0 100Q50 78 104 92T200 84V120H0z"/><g opacity=".78">${pine(24, 106, 30)}${pine(42, 110, 22)}${pine(160, 104, 32)}${pine(178, 108, 24)}${pine(142, 110, 20)}</g></g>`,
  lake: () =>
    `<g fill="${DUSK}"><path opacity=".32" d="M0 62Q30 34 66 54T138 40t62 18v20H0z"/><path opacity=".55" d="M0 70Q44 58 88 68t112-4v12H0z"/></g><rect y="74" width="200" height="46" fill="#06203c" opacity=".38"/><g stroke="#fff" stroke-width="1.6" stroke-linecap="round" opacity=".5"><path d="M30 86h44M92 92h62M18 100h34M74 106h70M150 100h32"/></g>`,
  sea: () =>
    `<circle cx="100" cy="66" r="24" fill="#fff" opacity=".85"/><rect y="66" width="200" height="54" fill="#04304e" opacity=".5"/><g stroke="#fff" stroke-width="2" stroke-linecap="round" opacity=".55"><path d="M82 74h36M74 82h22M104 82h24M86 90h30M78 98h14M102 98h22"/></g><path fill="${DUSK}" opacity=".5" d="M0 104q25-9 50 0t50 0 50 0 50 0v16H0z"/>`,
  forest: () =>
    `<g fill="${DUSK}"><g opacity=".3">${[8, 34, 58, 84, 110, 136, 162, 188].map((x, i) => pine(x, 92, 52 + (i % 3) * 9)).join('')}</g><rect opacity=".3" y="90" width="200" height="30"/><g opacity=".7">${[0, 26, 54, 92, 128, 152, 184].map((x, i) => pine(x, 122, 50 + (i % 2) * 14)).join('')}</g></g>`,
  aurora: (c) =>
    `<rect width="200" height="120" fill="#050b1c"/><g fill="#fff" opacity=".8">${stars}</g><path fill="${c[0]}" opacity=".75" d="M0 58Q34 8 74 38T140 26 200 8v40Q168 56 142 58T76 74 0 96z"/><path fill="${c[1]}" opacity=".7" d="M40 84Q84 46 120 62t80-26v36q-30 18-72 16T40 104z"/><path fill="${DUSK}" d="M0 104 26 88l18 10 30-20 34 22 26-14 30 12 36-16v38H0z"/>`,
  dunes: () =>
    `<circle cx="58" cy="38" r="15" fill="#fff6d8" opacity=".9"/><g fill="#3a0a10"><path opacity=".28" d="M0 76Q60 44 112 74q40-20 88-10v56H0z"/><path opacity=".42" d="M0 98Q54 92 88 74q30 34 112 22v24H0z"/><path opacity=".45" d="M0 112q80-18 200-2v10H0z"/></g>`,
  blossom: () =>
    `<path d="M-4 98Q52 84 96 54T206 22" fill="none" stroke="#3a1024" stroke-width="5" stroke-linecap="round" opacity=".8"/><path d="M66 74q10-26 34-40M128 42q24 6 40 28" fill="none" stroke="#3a1024" stroke-width="3" stroke-linecap="round" opacity=".8"/><g fill="#fff">${[
      [100, 32, 9],
      [84, 52, 8],
      [118, 48, 10],
      [146, 34, 9],
      [168, 72, 9],
      [152, 56, 7],
      [50, 80, 9],
      [180, 28, 8],
      [24, 92, 8],
      [70, 66, 6],
    ]
      .map(
        ([x, y, r]) =>
          `<g opacity=".85"><circle cx="${x}" cy="${y - r * 0.55}" r="${r * 0.5}"/><circle cx="${x + r * 0.52}" cy="${y - r * 0.17}" r="${r * 0.5}"/><circle cx="${x + r * 0.32}" cy="${y + r * 0.45}" r="${r * 0.5}"/><circle cx="${x - r * 0.32}" cy="${y + r * 0.45}" r="${r * 0.5}"/><circle cx="${x - r * 0.52}" cy="${y - r * 0.17}" r="${r * 0.5}"/></g>`,
      )
      .join('')}</g>`,
  city: () =>
    `<g fill="${DUSK}"><path opacity=".4" d="M0 120V66h16V48h18v26h14V36h20v34h16V54h22v20h14V30h6v-8h4v8h8v36h18V50h20v20h24v50z"/><path opacity=".82" d="M0 120V88h20V74h22v18h18V68h24v26h20V80h26v16h18V72h22v20h30v28z"/></g><g fill="#ffe9a8" opacity=".9">${[
      [26, 80],
      [34, 80],
      [26, 90],
      [66, 76],
      [74, 84],
      [66, 92],
      [110, 88],
      [118, 96],
      [154, 80],
      [162, 88],
      [154, 98],
      [8, 98],
      [184, 100],
    ]
      .map(([x, y]) => `<rect x="${x}" y="${y}" width="3.4" height="4.6"/>`)
      .join('')}</g>`,
  fields: () =>
    `<circle cx="146" cy="42" r="14" fill="#fff" opacity=".8"/><path fill="${DUSK}" opacity=".35" d="M0 66q50-20 100-6t100-6v14H0z"/><rect y="64" width="200" height="56" fill="#2c0f5e" opacity=".4"/><g fill="#e3c8ff" opacity=".6"><path d="M92 64-40 120h34L96 64zM96 64 24 120h28L99 64zM99 64 84 120h26l-8-56zM102 64l42 56h30L106 64zM107 64l100 56h40L111 64z"/></g>`,
  fire: () =>
    `<rect width="200" height="120" fill="#1a0402" opacity=".55"/><g><path fill="#ff5a00" opacity=".9" d="M100 14q34 34 26 62 10-6 12-18 20 34-4 56H66q-24-24-2-58 4 14 12 16-4-34 24-58z"/><path fill="#ffb12a" d="M100 52q20 22 14 38 6-3 7-9 9 20-5 33H84q-14-14-2-34 3 8 7 9-1-20 11-37z"/><path fill="#fff0b8" d="M100 84q9 12 5 30H92q-6-16 8-30z"/></g><g fill="#2a0c06"><rect x="58" y="107" width="84" height="9" rx="4.5" transform="rotate(5 100 111)"/><rect x="58" y="107" width="84" height="9" rx="4.5" transform="rotate(-5 100 111)"/></g>`,
  night: () =>
    `<rect width="200" height="120" fill="#02041a" opacity=".45"/><g fill="#fff" opacity=".9">${stars}</g><path fill="#fff" opacity=".95" d="M158 24a18 18 0 1 0 14 29 15 15 0 0 1-14-29z"/><g fill="#03030f"><path opacity=".55" d="M0 92Q44 66 92 84t108-14v50H0z"/><path opacity=".8" d="M0 106q60-18 116-6t84-8v28H0z"/></g>`,
};
// the dashboard's four white scenes: nearly square pictures (160 x 144)
const ART4 = {
  bright: `<linearGradient id="g" x2="0" y2="1"><stop stop-color="#3f9df2"/><stop offset="1" stop-color="#bfe6ff"/></linearGradient><radialGradient id="s" cx="112" cy="46" r="70" gradientUnits="userSpaceOnUse"><stop stop-color="#fffbe0"/><stop offset=".28" stop-color="#ffe88a" stop-opacity=".75"/><stop offset="1" stop-color="#ffe88a" stop-opacity="0"/></radialGradient><rect width="160" height="144" fill="url(#g)"/><rect width="160" height="144" fill="url(#s)"/><circle cx="112" cy="46" r="20" fill="#fffdf0"/><g fill="#fff"><path opacity=".9" d="M14 62a11 11 0 0 1 11-11 15 15 0 0 1 28-3 10 10 0 0 1 9 14z"/><path opacity=".65" d="M88 84a8 8 0 0 1 8-8 11 11 0 0 1 21-2 7 7 0 0 1 7 10z"/></g><path fill="#4fae62" d="M0 106Q40 84 84 100t76-10v54H0z"/><path fill="#2f8a4d" d="M0 122q52-18 98-6t62-4v32H0z"/>`,
  relax: `<radialGradient id="g" cx="118" cy="52" r="120" gradientUnits="userSpaceOnUse"><stop stop-color="#ffe2a0"/><stop offset=".35" stop-color="#e8954a"/><stop offset="1" stop-color="#5a2a12"/></radialGradient><rect width="160" height="144" fill="url(#g)"/><path fill="#fff6dc" d="M106 30h26l11 27H95z"/><g fill="#2a130a"><rect x="117" y="57" width="4" height="66"/><rect x="104" y="121" width="30" height="5" rx="2.5"/><path d="M20 84q0-14 14-14h42q14 0 14 14v14q0-9 7-9t7 9v28H6V98q0-9 7-9t7 9z"/></g><path fill="#4a2413" d="M22 98h64v14H22z"/><rect y="126" width="160" height="18" fill="#1d0c06"/>`,
  movie: `<rect width="160" height="144" fill="#0c0820"/><radialGradient id="g" cx="80" cy="52" r="92" gradientUnits="userSpaceOnUse"><stop stop-color="#8f7bff" stop-opacity=".6"/><stop offset="1" stop-color="#8f7bff" stop-opacity="0"/></radialGradient><rect width="160" height="144" fill="url(#g)"/><linearGradient id="s" x2="1" y2="1"><stop stop-color="#ffb46b"/><stop offset=".5" stop-color="#ff5f9e"/><stop offset="1" stop-color="#5d6bff"/></linearGradient><rect x="28" y="24" width="104" height="58" rx="4" fill="url(#s)"/><path fill="#fff" opacity=".92" d="M72 40l20 13-20 13z"/><g fill="#5c1030"><path d="M0 0h20q-3 56-20 96zM160 0h-20q3 56 20 96z"/></g><g fill="#05030d"><circle cx="46" cy="106" r="11"/><path d="M26 144q0-26 20-26t20 26z"/><circle cx="112" cy="104" r="12"/><path d="M90 144q0-28 22-28t22 28z"/><path opacity=".8" d="M0 128h160v16H0z"/></g>`,
  night: `<linearGradient id="g" x2="0" y2="1"><stop stop-color="#0a0a22"/><stop offset="1" stop-color="#43203a"/></linearGradient><rect width="160" height="144" fill="url(#g)"/><g fill="#ffe9cf">${[
    [18, 22],
    [40, 46],
    [62, 18],
    [84, 40],
    [28, 72],
    [140, 78],
    [148, 20],
    [70, 66],
    [104, 84],
  ]
    .map(
      ([x, y], i) =>
        `<circle cx="${x}" cy="${y}" r="${i % 3 ? 1 : 1.6}" opacity="${i % 2 ? 0.6 : 0.95}"/>`,
    )
    .join(
      '',
    )}</g><path fill="#ffd9a4" d="M112 22a24 24 0 1 0 20 38 20 20 0 0 1-20-38z"/><path fill="#1c0d1d" d="M0 104q38-20 80-8t80-14v62H0z"/><path fill="#0e0610" d="M0 122q56-16 104-5t56-6v33H0z"/><path fill="#ffc46b" d="M44 108h5v6h-5z"/><path fill="#0e0610" d="M36 106l10-9 10 9z"/>`,
};
const art4Url = (k) =>
  URL.createObjectURL(
    new Blob(
      [
        `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="288" viewBox="0 0 160 144">${ART4[k]}</svg>`,
      ],
      { type: 'image/svg+xml' },
    ),
  );
const artUrl = (kind, c) =>
  URL.createObjectURL(
    new Blob(
      [
        `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="120" viewBox="0 0 200 120"><linearGradient id="g" x2="1" y2=".25"><stop stop-color="${c[0]}"/><stop offset="1" stop-color="${c[1]}"/></linearGradient><rect width="200" height="120" fill="url(#g)"/>${ART[kind](c)}</svg>`,
      ],
      { type: 'image/svg+xml' },
    ),
  );

// The scene that the lights are showing right now: { colour, white }, each a scene's id or ''.
// Lights round the numbers they are given, so nearly the same counts as the same.
function shownScene(list, whiteScenes) {
  const online = list.map((b, i) => ({ ...b, i })).filter((b) => b.online);
  const all = (test) => online.length > 0 && online.every((b) => b.on && test(b));
  const near = (a, b, most) => Math.abs(a - b) <= most;
  const nearColour = (a, b) =>
    [16, 8, 0].every((shift) => near((a >> shift) & 255, (b >> shift) & 255, 4));
  const colour = GAL.find((s) =>
    all(
      (b) =>
        b.mode === 1 &&
        near(b.bright, s.b, 2) &&
        nearColour(b.rgb, hex2int(s.c[b.i % s.c.length])),
    ),
  );
  const white = Object.keys(whiteScenes).find((k) => {
    const [bright, kelvin] = whiteScenes[k];
    return all((b) => b.mode === 2 && near(b.bright, bright, 1) && near(b.ct, kelvin, 40));
  });
  return { colour: colour ? colour.id : '', white: white || '' };
}
