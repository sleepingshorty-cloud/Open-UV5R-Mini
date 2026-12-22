// The Make tab of remote.html: write an app in C or C++, of one file or several, build it here in the browser, put it into the connected radio. docs/MAKE-APPS.md.
// apps.js has the radio and does the sending; lib/userapp.js builds.
import { buildOwn } from './lib/ownbuild.js';
import { APPS } from './lib/appinfo.js';
import { complaints, nameOf } from './lib/userapp.js';
import { splitFiles, joinFiles, mainOf, checkNames, NAME_OK } from './lib/appfiles.js';
import { applyManifest } from './lib/repos.js';
import { verText } from './lib/patch.js';
import { installOwn, radioApps, radioHave, ourNames, marketVersion } from './apps.js';

const $ = id => document.getElementById(id);
const STORE = 'uv5r-own-apps';                      // {draft, apps: {NAME: code}}
const EXAMPLES = { hello: 'HELLO: the smallest one', dice: 'DICE: drawing and random numbers', watch: 'WATCH: the receiver', coin: 'COIN: three files of C', ball: 'BALL: C++', keys: 'KEYS: the keypad and both PTTs as levels and edges, and a count kept in its own flash', serial: 'SERIAL: the cable as a session', rf: 'RF: the guarded radio (APP_RF)', pin: 'PIN: the PC6 pad as an input or output (APP_MOD)', fkey: 'FKEY: the F key claimed by the app' };
const PARTS = { coin: ['coin.c', 'face.c', 'face.h'], ball: ['ball.cpp', 'shape.cpp', 'shape.hpp'] };     // of the examples that are folders
let busy = false, loaded = '';
let files = [{ name: 'app.c', text: '' }], cur = 0, found = [];      // the app's files, the one in the editor; the compiler's complaints

const load = () => { try { return { apps: {}, ...JSON.parse(localStorage.getItem(STORE) || '{}') }; } catch { return { apps: {} }; } };
const save = s => { try { localStorage.setItem(STORE, JSON.stringify(s)); } catch { /* private window, or full */ } };
function msg(t, kind = '') { $('mk-msg').textContent = t; $('mk-msg').className = 'msg ' + kind; }
function log(t) { const l = $('mk-log'); l.textContent += t + '\n'; l.scrollTop = l.scrollHeight; }
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

// --- the text
const code = () => { files[cur].text = $('mk-code').value; return joinFiles(files); };
function setCode(t) { files = splitFiles(t); cur = Math.max(0, files.indexOf(mainOf(files))); $('mk-code').value = files[cur].text; loaded = code(); tabs(); lines(); keep(); marks([]); }
function open(i) {
  files[cur].text = $('mk-code').value;
  cur = i;
  $('mk-code').value = files[i].text;
  $('mk-code').scrollTop = 0;
  tabs(); lines(); marks(found);
}
function tabs() {
  $('mk-files').replaceChildren(...files.map((f, i) => {
    const b = el('button', i === cur ? 'on' : '', f.name);
    b.type = 'button';
    b.setAttribute('aria-pressed', i === cur);
    b.onclick = () => open(i);
    return b;
  }));
  $('mk-drop').hidden = files.length < 2;
}
const fileName = (t, was) => { const n = prompt(t, was)?.trim(); if (!n) return null; if (!NAME_OK.test(n)) throw new Error(`${n}: letters, digits, _ and -, then .c, .cpp, .h or .hpp`); return n; };
function lines() {
  const n = $('mk-code').value.split('\n').length;
  if ($('mk-nums').childElementCount === n) return;
  $('mk-nums').replaceChildren(...Array.from({ length: n }, (_, i) => el('span', '', String(i + 1))));
}
function keep() { const s = load(); s.draft = code(); save(s); }
function marks(list) {
  found = list;
  for (const s of $('mk-nums').children) s.className = '';
  for (const c of list) if (c.file === files[cur].name) $('mk-nums').children[c.line - 1]?.classList.add(c.kind);
  $('mk-errors').replaceChildren(...list.map(c => {
    const li = el('li'), b = el('button', c.kind, `${files.length > 1 ? c.file + ', line' : 'Line'} ${c.line}: ${c.text}`);
    b.type = 'button';
    b.onclick = () => goTo(c);
    li.append(b);
    return li;
  }));
}
function goTo({ file, line }) {
  const i = files.findIndex(f => f.name === file);
  if (i < 0) return;
  if (i !== cur) open(i);
  const t = $('mk-code'), rows = t.value.split('\n'), at = rows.slice(0, line - 1).reduce((a, r) => a + r.length + 1, 0);
  t.focus();
  t.setSelectionRange(at, at + (rows[line - 1] || '').length);
  t.scrollTop = Math.max(0, (line - 6) * parseFloat(getComputedStyle(t).lineHeight));
}
const changed = () => code() !== loaded && code().trim() !== '';
const sure = () => !changed() || confirm('Throw away what is in the editor? Build it once or save it as a file to keep it.');

async function example(n) {
  const get = async p => { const r = await fetch('examples/' + p); if (!r.ok) throw new Error(`${p}: ${r.status}`); return (await r.text()).replace(/\r/g, ''); };
  if (!PARTS[n]) return get(n + '.c');
  return joinFiles(await Promise.all(PARTS[n].map(async name => ({ name, text: await get(`${n}/${name}`) }))));
}

function list() {
  const s = load(), box = $('mk-open');
  box.replaceChildren(new Option('Open…', ''));
  const group = (title, items) => {
    if (!items.length) return;
    const g = document.createElement('optgroup');
    g.label = title;
    g.append(...items.map(([v, t]) => new Option(t, v)));
    box.append(g);
  };
  group('Yours, kept in this browser', Object.keys(s.apps).sort().map(n => ['own:' + n, n]));
  group('Examples', Object.entries(EXAMPLES).map(([k, t]) => ['ex:' + k, t]));
  $('mk-forget').hidden = !s.apps[nameOf(code())];
}

// --- building
async function build(have) {
  const text = code(), name = nameOf(text), out = [];
  $('mk-log').textContent = '';
  marks([]);
  msg('Building. First time: 21 MB download.');
  try {
    const m = await buildOwn(text, marketVersion(), have, log, l => out.push(l), [...APPS.filter(a => !a.moved).map(a => a.name), ...ourNames()]);
    const s = load();
    s.apps[name] = text;
    save(s);
    loaded = text;
    list();
    log(`${m.name} ${verText(m.ver)}: ${m.size} bytes, ${m.ext ? 'for the external flash' : 'at ' + m.at.toString(16)}, number ${m.id}`);
    if (m.over.length) log('It sits where an app of the site would go, which can\'t be installed until this one is deleted.');
    return m;
  } finally {
    const c = complaints(out);
    marks(c);
    if (c.some(x => x.kind === 'error')) goTo(c.find(x => x.kind === 'error'));
  }
}

async function run(fn) {
  if (busy) return;
  busy = true; state();
  try { await fn(); } catch (e) { msg('Not done: ' + e.message, 'bad'); log('Not done: ' + e.message); }
  busy = false; state();
}
function state() {
  $('mk-build').disabled = busy;
  $('mk-put').disabled = busy || !radioApps();
  $('mk-put').title = radioApps() ? '' : 'Connect a radio first';
}

$('mk-build').addEventListener('click', () => run(async () => {
  const m = await build(radioHave());
  msg(`${m.name} builds: ${m.size} bytes.${radioApps() ? '' : ' Connect a radio to install it.'}`, 'good');
}));
$('mk-put').addEventListener('click', () => run(async () => {
  if (!$('mk-ok').checked) { msg('Tick the box first.', 'bad'); return; }
  const m = await build(radioHave());
  const back = radioApps()?.find(x => x.id === m.id);
  msg(`Press MENU on the radio to ${back ? 'replace' : 'install'} ${m.name}.`);
  await installOwn([m], (t, kind) => msg(t, kind), (a, b) => { $('mk-bar').hidden = false; $('mk-bar').max = b; $('mk-bar').value = a; });
  $('mk-bar').hidden = true;
}));

$('mk-code').addEventListener('input', () => { lines(); keep(); });
$('mk-code').addEventListener('scroll', () => { $('mk-nums').scrollTop = $('mk-code').scrollTop; });
$('mk-code').addEventListener('keydown', e => {
  if (e.key !== 'Tab' || e.shiftKey || e.ctrlKey || e.altKey) return;
  if (e.target.dataset.esc) return;                // after Escape, Tab leaves the editor (keyboard users)
  e.preventDefault();
  document.execCommand('insertText', false, '\t');
});
$('mk-code').addEventListener('keyup', e => { if (e.key === 'Escape') e.target.dataset.esc = '1'; else if (e.key !== 'Tab') delete e.target.dataset.esc; });
$('mk-open').addEventListener('change', async e => {
  const [what, name] = e.target.value.split(/:(.*)/s);
  e.target.value = '';
  if (!what || !sure()) return;
  try {
    setCode(what === 'own' ? load().apps[name] : await example(name));
    msg('');
  } catch (err) { msg(err.message, 'bad'); }
  list();
});
$('mk-forget').addEventListener('click', () => {
  const s = load(), n = nameOf(code());
  if (!s.apps[n] || !confirm(`Forget the kept copy of ${n}? What is in the editor stays.`)) return;
  delete s.apps[n];
  save(s);
  list();
});
$('mk-add').addEventListener('click', () => {
  try {
    const n = fileName('The new file\'s name, such as draw.c, draw.cpp or draw.h', '');
    if (!n) return;
    checkNames([...files.map(f => f.name), n]);
    files[cur].text = $('mk-code').value;
    files.push({ name: n, text: '' });
    open(files.length - 1);
    keep(); msg('');
  } catch (e) { msg(e.message, 'bad'); }
});
$('mk-name').addEventListener('click', () => {
  try {
    const n = fileName('The file\'s new name', files[cur].name);
    if (!n) return;
    checkNames(files.map((f, i) => i === cur ? n : f.name));
    files[cur].name = n;
    tabs(); keep(); msg('');
  } catch (e) { msg(e.message, 'bad'); }
});
$('mk-drop').addEventListener('click', () => {
  const rest = files.filter((f, i) => i !== cur);
  if (!confirm(`Take ${files[cur].name} out of this app?`)) return;
  try { checkNames(rest.map(f => f.name)); } catch (e) { msg(e.message, 'bad'); return; }
  files = rest;
  cur = 0;
  $('mk-code').value = files[0].text;
  tabs(); lines(); keep(); marks([]); msg('');
});
$('mk-load').addEventListener('click', () => $('mk-file').click());
$('mk-file').addEventListener('change', async e => {
  const got = [...e.target.files];
  e.target.value = '';
  if (!got.length || !sure()) return;
  try {
    const texts = await Promise.all(got.map(async f => ({ name: f.name, text: (await f.text()).replace(/\r/g, '') })));
    const man = texts.find(f => /\.json$/i.test(f.name)), some = texts.filter(f => f !== man);
    if (!some.length) throw new Error('choose the app\'s .c or .cpp files');
    let t = some[0].text;
    if (some.length > 1 || /\.(cpp|h|hpp)$/.test(some[0].name)) { checkNames(some.map(f => f.name)); t = joinFiles(some); }
    setCode(man ? applyManifest(t, man.text) : t);
    msg('');
  } catch (err) { msg(err.message, 'bad'); }
  list();
});
$('mk-save').addEventListener('click', () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([code()], { type: 'text/plain' }));
  a.download = (nameOf(code()).toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'app') + (joinFiles(files) === files[0].text ? '.c' : '.app.txt');
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
});

// --- start
let started = false;
export async function shown(on) {
  if (!on) return;
  state();
  if (started) return;
  started = true;
  const d = load().draft;
  try { setCode(d || await example('hello')); } catch { tabs(); /* offline */ }
  list();
}
// an app's code from somewhere else on the page (sources.js): shown in the editor
document.addEventListener('own-code', e => {
  if (!sure()) return;
  started = true;
  try { setCode(e.detail); } catch (err) { msg(err.message, 'bad'); return; }
  list();
  msg('');
  location.hash = '#make';
});
export function linkChanged() { state(); }
