/* Harness: picker wiring is PICKER.md verbatim; screen/theme bar, actions and shared chart cursor are ours. */
const root = document.documentElement;
const params = new URLSearchParams(location.search);
if (SCREENS[params.get('s')]) S.s = params.get('s');
if (params.get('t') === 'mocha') S.t = 'mocha';
if (FAVS.some((f) => f[0] === params.get('f'))) S.fav = params.get('f');

let enterTimer;
const variants = [0, 1, 2].map((i) => () => {
  S.v = i;
  stage.classList.add('enter');
  clearTimeout(enterTimer);
  enterTimer = setTimeout(() => stage.classList.remove('enter'), 900);
  return renderView(i);
});

// ---- picker (verbatim reference wiring) ----
const stage = document.getElementById('stage');
const picker = document.querySelector('.proto-picker');
const highlight = picker.querySelector('.proto-picker-highlight');
const items = [...picker.querySelectorAll('.proto-picker-item:not(.proto-picker-replay)')];
const replay = picker.querySelector('.proto-picker-replay');
let current = 0;

function moveHighlight() {
  const el = items[current];
  highlight.style.width = el.offsetWidth + 'px';
  highlight.style.transform = `translateX(${el.offsetLeft}px)`;
}

function mount(i) {
  stage.innerHTML = '';
  // Clear first, render next frame, so entrance animations re-run.
  requestAnimationFrame(() => { stage.innerHTML = variants[i](); });
}

function setActive(i) {
  if (i < 0 || i >= variants.length) return;
  current = i;
  items.forEach((el, j) => {
    el.toggleAttribute('data-active', j === i);
    if (j === i) el.setAttribute('aria-current', 'true');
    else el.removeAttribute('aria-current');
  });
  moveHighlight();
  const url = new URL(location);
  url.searchParams.set('v', i + 1);
  history.replaceState(null, '', url);
  mount(i);
}

items.forEach((el, i) => el.addEventListener('click', () => setActive(i)));
replay?.addEventListener('click', () => mount(current));
window.addEventListener('resize', moveHighlight);

document.addEventListener('keydown', (e) => {
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const num = parseInt(e.key, 10);
  if (num >= 1 && num <= variants.length) setActive(num - 1);
  else if (e.key === 'ArrowRight' && !e.target.closest('.mrows')) setActive((current + 1) % variants.length);
  else if (e.key === 'ArrowLeft' && !e.target.closest('.mrows')) setActive((current - 1 + variants.length) % variants.length);
  else if (e.key === 'r' || e.key === 'R') mount(current);
});

setActive((parseInt(new URLSearchParams(location.search).get('v'), 10) || 1) - 1);
// Enable the slide only after first paint, so load doesn't animate.
requestAnimationFrame(() => requestAnimationFrame(() => picker.setAttribute('data-ready', '')));

// ---- screen / theme bar ----
const bar = document.querySelector('.proto-bar');
function syncBar() {
  root.dataset.theme = S.t;
  bar.querySelectorAll('[data-s]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.s === S.s));
  bar.querySelectorAll('[data-t]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.t === S.t));
  document.getElementById('fav').href = 'data:image/svg+xml,' + encodeURIComponent(A.favicon(S.fav, S.t === 'latte' ? 'light' : 'dark', 32));
  const url = new URL(location);
  url.searchParams.set('s', S.s); url.searchParams.set('t', S.t); url.searchParams.set('f', S.fav);
  history.replaceState(null, '', url);
}
function go(s) { S.s = s; syncBar(); mount(current); window.scrollTo(0, 0); }
function redraw() { const y = scrollY; stage.innerHTML = renderView(S.v); scrollTo(0, y); }
function setTheme(t) { S.t = t; syncBar(); redraw(); } // brand icon follows theme
bar.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.s) go(b.dataset.s); else if (b.dataset.t) setTheme(b.dataset.t);
});
document.addEventListener('keydown', (e) => {
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 't' || e.key === 'T') setTheme(S.t === 'latte' ? 'mocha' : 'latte');
  else if (e.key === 's' || e.key === 'S') go(Object.keys(SCREENS)[(Object.keys(SCREENS).indexOf(S.s) + 1) % 4]);
});
syncBar();

// ---- in-page actions ----
stage.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const a = b.dataset.act;
  if (a === 'screen') go(b.dataset.s);
  else if (a === 'open') { S.run = b.dataset.run; go('detail'); }
  else if (a === 'filter') { S.filter = b.dataset.v; redraw(); }
  else if (a === 'kind') { S.kind = b.dataset.v; redraw(); }
  else if (a === 'pick') { S.sel = b.dataset.id; redraw(); }
  else if (a === 'fav') { S.fav = b.dataset.k; syncBar(); redraw(); }
});

// ---- shared cursor across the 5 line charts, lap bars and readout ----
const detailOf = (el) => el.closest('.detail');
function setCursor(d, f) {
  const run = runOf(d.dataset.run), s = seriesFor(run.id);
  const lines = d.querySelectorAll('.cur'), ro = d.querySelector('[data-readout]');
  ro.dataset.def ??= ro.textContent;
  d._f = f;
  if (f == null) {
    lines.forEach((l) => { l.setAttribute('x1', -10); l.setAttribute('x2', -10); });
    METRICS.forEach((m) => { d.querySelector(`output[data-k=${m.k}]`).textContent = m.f(avg(s[m.k])); });
    d.querySelectorAll('.lap').forEach((l) => l.classList.remove('on'));
    ro.textContent = ro.dataset.def;
    return;
  }
  f = Math.max(0, Math.min(1, f));
  const i = Math.round(f * (s.N - 1)), x = (i / (s.N - 1)) * 600, km = (i / (s.N - 1)) * run.km;
  lines.forEach((l) => { l.setAttribute('x1', x); l.setAttribute('x2', x); });
  METRICS.forEach((m) => { d.querySelector(`output[data-k=${m.k}]`).textContent = m.f(s[m.k][i]); });
  const li = Math.min(run.laps - 1, Math.floor(km));
  d.querySelectorAll('.lap').forEach((l, j) => l.classList.toggle('on', j === li));
  ro.textContent = `ที่ ${km.toFixed(2)} กม. · รอบที่ ${li + 1} · เพซรอบ ${mmss(s.lapPace[li])}/กม.`;
}
const fracOf = (e, d) => { const r = d.querySelector('.mplot').getBoundingClientRect(); return (e.clientX - r.left) / r.width; };
stage.addEventListener('pointermove', (e) => {
  const d = detailOf(e.target); if (!d) return;
  if (e.target.closest('.mrows')) setCursor(d, fracOf(e, d));
  else if (e.target.closest('.lap')) {
    const run = runOf(d.dataset.run), s = seriesFor(run.id), j = +e.target.closest('.lap').dataset.lap;
    setCursor(d, (s.lapKm.slice(0, j).reduce((a, b) => a + b, 0) + s.lapKm[j] / 2) / run.km);
  }
});
stage.addEventListener('pointerdown', (e) => { const d = detailOf(e.target); if (d && e.target.closest('.mrows')) setCursor(d, fracOf(e, d)); });
stage.addEventListener('pointerout', (e) => {
  const d = detailOf(e.target); if (!d || e.pointerType === 'touch') return;
  if (!e.relatedTarget || (!e.relatedTarget.closest('.mrows') && !e.relatedTarget.closest('.laps'))) setCursor(d, null);
});
stage.addEventListener('keydown', (e) => {
  const rows = e.target.closest('.mrows'); if (!rows) return;
  const d = detailOf(rows), n = seriesFor(d.dataset.run).N - 1;
  const i = Math.round((d._f ?? 0) * n);
  const k = { ArrowRight: i + 2, ArrowLeft: i - 2, Home: 0, End: n }[e.key];
  if (k == null) return;
  e.preventDefault(); setCursor(d, Math.max(0, Math.min(n, k)) / n);
});
stage.addEventListener('focusout', (e) => { const d = detailOf(e.target); if (d && e.target.closest('.mrows')) setCursor(d, null); });
