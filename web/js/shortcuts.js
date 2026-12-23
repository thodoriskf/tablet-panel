// Shortcut buttons and their editor
let btnList = [],
  btnSig = '';
// a coloured icon "shape" per shortcut: keyboard combo / folder / web link / program
const SVG = (d) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
function btnGlyph(b) {
  const w = String(b.what || '');
  if (b.kind === 'keys')
    return [
      '124, 156, 255',
      SVG(
        '<rect x="2" y="6" width="20" height="12" rx="2.5"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
      ),
    ];
  if (b.kind === 'open' && /^https?:/i.test(w))
    return [
      '63, 214, 154',
      SVG(
        '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
      ),
    ];
  if (b.kind === 'open')
    return [
      '255, 180, 92',
      SVG('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>'),
    ];
  return ['176, 140, 255', SVG('<path d="M4 17l6-5-6-5M12 19h8"/>')];
}
function renderButtons(list) {
  const sig = JSON.stringify(list);
  if (sig === btnSig) return;
  btnSig = sig;
  btnList = list;
  $('buttons').innerHTML =
    list
      .map((b) => {
        const g = btnGlyph(b);
        return `<button class="btn ib" data-action="button" data-i="${b.i}"><span class="sh" style="--sc:${g[0]}">${g[1]}</span><span>${esc(b.label)}</span></button>`;
      })
      .join('') || '<span class="sub">No shortcuts yet: tap Edit</span>';
}
let draft = [];
const beRow = (d, k) => `<div class="be-row" data-k="${k}">
    <input data-f="label" maxlength="24" placeholder="Name" value="${esc(d.label)}">
    ${
      d.from != null && d.kind === 'run'
        ? `<span class="fixed">Program</span><span class="fixed ellip">set in config.json</span>`
        : `<select data-f="kind"><option value="keys"${d.kind === 'keys' ? ' selected' : ''}>Keys</option><option value="open"${d.kind === 'open' ? ' selected' : ''}>Open</option></select>
         <input data-f="what" placeholder="${d.kind === 'open' ? 'https://… or C:\\folder' : 'ctrl+shift+m'}" value="${esc(d.what || '')}">`
    }
    <button class="btn" data-mv="-1" aria-label="Move up"${k === 0 ? ' disabled' : ''}>↑</button>
    <button class="btn" data-mv="1" aria-label="Move down"${k === draft.length - 1 ? ' disabled' : ''}>↓</button>
    <button class="btn" data-del aria-label="Delete">✕</button>
  </div>`;
const beDraw = () => {
  $('beList').innerHTML = draft.map(beRow).join('') || '<p class="sub">No buttons.</p>';
};
$('editBtns').addEventListener('click', () => {
  draft = btnList.map((b) => ({
    from: b.i,
    label: b.label,
    kind: b.kind,
    what: b.what,
    orig: b.what,
    origKind: b.kind,
  }));
  beDraw();
  $('btnModal').classList.add('show');
});
$('beList').addEventListener('input', (e) => {
  const row = e.target.closest('.be-row');
  if (!row) return;
  const d = draft[+row.dataset.k];
  d[e.target.dataset.f] = e.target.value;
  row.classList.remove('bad');
  if (e.target.dataset.f === 'kind') beDraw(); // new placeholder
});
$('beList').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const k = +b.closest('.be-row').dataset.k;
  if (b.dataset.del != null) draft.splice(k, 1);
  else if (b.dataset.mv) {
    const j = k + +b.dataset.mv;
    [draft[k], draft[j]] = [draft[j], draft[k]];
  }
  beDraw();
});
$('beAdd').addEventListener('click', () => {
  if (draft.length >= 12) return toast('12 buttons at most');
  draft.push({ label: '', kind: 'keys', what: '' });
  beDraw();
  $('beList').lastElementChild.querySelector('input').focus();
});
const beClose = () => $('btnModal').classList.remove('show');
$('beCancel').addEventListener('click', beClose);
$('btnModal').addEventListener('click', (e) => {
  if (e.target.id === 'btnModal') beClose();
});
$('beSave').addEventListener('click', async () => {
  let bad = -1;
  const out = draft.map((d, k) => {
    if (!d.label.trim() || (d.kind !== 'run' && !String(d.what || '').trim()))
      bad = bad < 0 ? k : bad;
    // unchanged action: keep the original (works for "run" buttons too)
    if (d.from != null && (d.kind === 'run' || (d.kind === d.origKind && d.what === d.orig)))
      return { from: d.from, label: d.label };
    return { label: d.label, [d.kind]: d.what };
  });
  if (bad >= 0) {
    $('beList').children[bad].classList.add('bad');
    return toast('Fill in the name and the keys / link');
  }
  const res = await act('buttons.set', { buttons: out }, $('beSave'));
  if (res) {
    beClose();
    toast('Shortcuts saved', true);
  }
});
