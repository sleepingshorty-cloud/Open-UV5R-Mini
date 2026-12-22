// The Tools tab of remote.html: the connected radio's settings and its power-on picture. The rows come from the radio
// (lib/settings.js); the texts here only explain the ones we know. remote.js owns the link and calls connected(),
// disconnected() and shown().
import { readConf, readSection, readOptions, putSetting, readBoot, writeBoot, readFonts, writeFont, useFont, readFontSlot, NoSettings } from './lib/settings.js';
import { PIC_BYTES, pictureFrom, drawRgb565, BLANK_PICTURE } from './lib/radio.js';
import { packFont, parseFont, bpcOf } from './lib/fontpack.js';
import { fontToGlyphs, drawPreview, drawMenuPreview, CELL_MIN, CELL_MAX, WIDTH_MIN, WIDTH_MAX, SHIFT_MAX,
         MENU_W_MIN, MENU_W_MAX, MENU_H_MIN, MENU_H_MAX } from './lib/fontconv.js';
import { updating, hasApp } from './apps.js';

const $ = id => document.getElementById(id);
let link = null, conf = null, visible = false, loading = false, pic = null, job = false;
let ftData = null, ftFont = null, ftTimer = 0;   // the font file's bytes, and what came of drawing it
const opts = new Map();                  // a list's choices, by its name and how many there are

function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
function msg(t, kind = '') { $('smsg').textContent = t; $('smsg').className = 'msg ' + kind; }
function pmsg(t, kind = '') { $('bmsg').textContent = t; $('bmsg').className = 'msg ' + kind; }
function fontMsg(t, kind = '') { $('ftmsg').textContent = t; $('ftmsg').className = 'msg ' + kind; }

// what is known about some of them; one not in here shows with the radio's own name
const HELP = {
  'FREQUENCY': 'The side in use.', 'CH NAME': 'The channel the radio is on.', 'STEP': 'What UP and DOWN move by.',
  'SCAN ADD': 'Whether scanning stops on this channel.', 'MODULATION': 'Auto uses AM on the airband.',
  'A/B': 'Which side is selected.', 'DUAL WATCH': 'Listen on both sides.',
  'SCAN MODE': 'What to do when a scan finds something.', 'TSCAN SAVE': 'Where a found tone goes.',
  'TX TIMEOUT': 'Longest transmission.', 'BUSY LOCK': 'No transmitting while the channel is in use.',
  'ROGER': 'A beep at the end of a transmission.', 'TAIL ELIM': 'Cuts the noise burst at the end of a transmission.',
  'RPT TAIL': 'Keeps the speaker off this long after you let go of PTT.', 'PTT ID': 'Sends your DTMF code at the start, the end, or both.',
  'VOX': 'Talking keys the radio.', 'DTMF HOLD': 'How long a received code stays on the screen.',
  'SHOW A AS': 'How side A shows a channel.', 'SHOW B AS': 'How side B shows a channel.',
  'BAT SAVE': 'The receiver sleeps part of the time when nothing happens.', 'SLEEP': 'Screen off after this long.', 'CHG SLEEP': 'Off: the radio stays awake while it charges, and sleeps again after you unplug it. It has to see the charger being plugged in.',
  'LOCK PTT': 'The key lock also locks PTT.', 'MENU EXIT': 'The menu closes by itself after this long.',
  '= PRESS': 'What the = key does on the main screen.', '= DOUBLE': 'Two quick presses of =.', '= HOLD': 'Holding =.',
  'LAMP PRESS': 'The flashlight key on the main screen. Everywhere else it is still the flashlight.',
  'A/B HOLD': 'Holding A/B on the main screen.', 'V/M HOLD': 'Holding V/M on the main screen.', 'MENU HOLD': 'Holding MENU on the main screen.',
  'APRS LATITUDE': 'Degrees. South is negative.', 'APRS LONGITUDE': 'Degrees. West is negative.',
  'APRS BEACON': 'Only while the APRS app is open.',
};
const ABBR = /^(A\/B|TX|RX|VOX|DTMF|PTT|ID|CH|FM|APRS|SSID|SQL|MHZ|BT|BLE|A|B|AS)$/;
function pretty(n) {                     // "TX TIMEOUT" -> "TX timeout"
  const t = n.split(' ').map(w => ABBR.test(w) ? (w === 'AS' ? 'as' : w) : w.toLowerCase()).join(' ');
  return t[0].toUpperCase() + t.slice(1);
}

function rowEl(sec, r) {
  const d = el('div', 'set'), l = el('label', 'set-name', pretty(r.name)), id = 'set-' + r.id;
  l.htmlFor = id;
  if (HELP[r.name]) l.append(el('span', 'set-help', HELP[r.name]));
  const c = el('div', 'set-ctl');
  if (r.kind === 'list' && r.a === 2 && r.value === (r.b ? 'ON' : 'OFF')) {
    const i = el('input', 'toggle'); i.type = 'checkbox'; i.id = id; i.checked = !!r.b;
    i.addEventListener('change', () => put(sec, r, i.checked ? 1 : 0));
    c.append(i);
  } else if (r.kind === 'list') {
    const s = el('select'); s.id = id;
    const known = opts.get(r.name + r.a);
    if (r.b < 0) s.append(new Option(r.value, -1));
    if (known) known.forEach((t, i) => s.append(new Option(t, i))); else if (r.b >= 0) s.append(new Option(r.value, r.b));
    s.value = r.b;
    s.disabled = !known;
    s.addEventListener('change', () => +s.value >= 0 && put(sec, r, s.value));
    c.append(s);
  } else if (r.kind === 'step') {
    const b = (t, v, label) => { const x = el('button', '', t); x.type = 'button'; x.setAttribute('aria-label', label + ' ' + pretty(r.name));
      x.addEventListener('click', () => put(sec, r, v)); return x; };
    const v = el('output', 'set-val', r.value); v.id = id;
    c.append(b('−', '-', 'Previous'), v, b('+', '+', 'Next'));
  } else {                               // text, num, dec: sent when you leave the field or press Enter
    const i = el('input'), unit = r.kind === 'text' ? '' : r.value.replace(/^-?[\d.]*\s*/, '');
    i.type = 'text'; i.id = id; i.autocomplete = 'off'; i.spellcheck = false;
    i.value = r.kind === 'text' ? r.value : r.value.replace(/\s.*$/, '');
    if (r.kind === 'text') { i.maxLength = r.a; i.autocapitalize = 'characters'; } else { i.inputMode = r.a < 0 ? 'text' : r.kind === 'num' ? 'numeric' : 'decimal'; i.title = `${r.a} to ${r.b}`; }
    const was = i.value;
    i.addEventListener('change', () => { if (i.value.trim() !== was) put(sec, r, r.kind === 'text' ? i.value : i.value.trim().replace(',', '.')); });
    c.append(i);
    if (unit) c.append(el('span', 'set-unit', unit === 'MHZ' ? 'MHz' : unit));
  }
  d.append(l, c);
  return d;
}

function renderSection(sec) {
  let g = $('sec-' + sec.id);
  if (!g) { g = el('section', 'set-group'); g.id = 'sec-' + sec.id; $('s-rows').append(g); }
  const focus = document.activeElement?.id;
  g.textContent = '';
  g.append(el('h3', 'sub-h', sec.name === 'APPS' ? 'Apps' : pretty(sec.name)));
  for (const r of sec.rows) g.append(rowEl(sec, r));
  g.hidden = !sec.rows.length;
  if (focus?.startsWith('set-')) $(focus)?.focus({ preventScroll: true });
}

async function fillOptions(l) {
  for (const sec of conf?.sections || []) {
    let got = false;
    for (const r of sec.rows) {
      if (r.kind !== 'list' || (r.a === 2 && r.value === (r.b ? 'ON' : 'OFF')) || opts.has(r.name + r.a)) continue;
      const o = await readOptions(l, r);
      if (link !== l || !conf) return;
      opts.set(r.name + r.a, o); got = true;
    }
    if (got && !$('sec-' + sec.id)?.contains(document.activeElement)) renderSection(sec);
    else if (got) for (const r of sec.rows) {   // in use: only the lists that were waiting
      const s = $('set-' + r.id), o = opts.get(r.name + r.a);
      if (s?.disabled && o) { s.textContent = ''; o.forEach((t, i) => s.append(new Option(t, i))); s.value = r.b; s.disabled = false; }
    }
  }
}

async function load() {
  if (!link || loading || !visible) return;
  if (updating()) return msg('Wait for the update.');
  const l = link;
  loading = true;
  $('s-again').disabled = true;
  msg('Reading the settings…');
  try {
    const c = await readConf(l);
    for (const s of c.sections) {
      s.rows = await readSection(l, s.id);
      if (link !== l) throw new Error('the link was closed');
    }
    conf = c;
    $('s-rows').textContent = '';
    for (const s of c.sections) renderSection(s);
    $('s-nosave').hidden = c.save;
    $('boot').hidden = !c.boot;
    $('fonts').hidden = !(c.font > 0);
    if (c.font > 0) readSlots();
    $('s-old').hidden = true;
    $('s-off').hidden = true;
    msg('');
    await fillOptions(l);
  } catch (e) {
    if (link === l) {
      $('s-old').hidden = !(e instanceof NoSettings);
      msg(e instanceof NoSettings ? '' : 'Not read: ' + e.message, 'bad');
    }
  }
  loading = false;
  $('fh').hidden = !link || !hasApp(27);  // FIND HUB
  $('s-again').disabled = !link;
  buttons();
}

async function reread(l, secs) {
  const c = await readConf(l);
  for (const s of secs) {
    if (!c.sections.some(x => x.id === s.id)) s.rows = [];
    else s.rows = await readSection(l, s.id);
    if (link !== l) return;
    renderSection(s);
  }
  await fillOptions(l);
}

async function put(sec, r, value) {
  const l = link;
  if (!l || !conf) return;
  if (updating() || job) { renderSection(sec); return msg('Wait for the transfer.', 'bad'); }
  try {
    const now = await putSetting(l, r.id, value);
    msg(`${pretty(r.name)}: ${now?.value ?? 'changed'}`, 'good');
    // a change can move others: the frequency moves the bandwidth choices, A/B moves the whole channel section
    const at = conf.sections.indexOf(sec);
    await reread(l, at <= 1 ? conf.sections.slice(0, 2) : [sec]);
  } catch (e) {
    if (link !== l) return;
    msg(`${pretty(r.name)} not changed: ${e.message}`, 'bad');
    renderSection(sec);
  }
}

// --- the power-on picture
function buttons() {
  const ok = !!link && !!conf?.boot && !job;
  $('bt-up').disabled = !ok || !pic;
  $('bt-read').disabled = $('bt-off').disabled = !ok;
  $('bt-dl').disabled = !pic;
  const f = !!link && !!conf?.font && !job;
  $('ft-up').disabled = $('ft-use').disabled = !f || !ftFont;
  $('ft-builtin').disabled = $('ft-clear').disabled = $('ft-pull').disabled = !f;
  $('ft-dl').disabled = !ftFont;
}
async function choose() {
  const f = $('bt-file').files[0];
  if (!f) return;
  pic = f.size === PIC_BYTES && /\.bin$/i.test(f.name) ? new Uint8Array(await f.arrayBuffer())
    : await pictureFrom(f, $('bt-fit').checked ? 'contain' : 'cover');
  drawRgb565($('bt-pic'), pic);
  pmsg('');
  buttons();
}
$('bt-file').addEventListener('change', () => choose().catch(() => pmsg('That is not a picture this browser can open.', 'bad')));
$('bt-fit').addEventListener('change', () => choose().catch(() => {}));
async function picJob(what, fn) {
  if (!link || job) return;
  if (updating()) return pmsg('Wait for the update.', 'bad');
  job = true; buttons();
  pmsg(what + '…'); $('bt-bar').hidden = false; $('bt-bar').value = 0;
  try { await fn(link); } catch (e) { pmsg(e.message, 'bad'); }
  job = false; $('bt-bar').hidden = true; buttons();
}
const progress = p => { $('bt-bar').value = p; };
$('bt-up').addEventListener('click', () => picJob('Uploading', async l => {
  await writeBoot(l, pic, { progress });
  pmsg('Saved. Restart the radio to see it.', 'good');
}));
$('bt-read').addEventListener('click', () => picJob('Reading', async l => {
  pic = await readBoot(l, { progress });
  drawRgb565($('bt-pic'), pic);
  pmsg(pic.every(x => x === 0xFF) ? 'The radio has no picture.' : 'The radio\'s picture. Download it to keep it.', 'good');
}));
$('bt-off').addEventListener('click', () => {
  if (!confirm('Remove the power-on picture? Download it first to keep a copy.')) return;
  picJob('Removing the picture', async l => {
    await writeBoot(l, BLANK_PICTURE(), { progress });
    pmsg('Removed. The radio starts on its main screen.', 'good');
  });
});
$('bt-dl').addEventListener('click', () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([pic])); a.download = 'boot-picture.bin'; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

// --- the fonts (src/ui/userfont.h; packed by lib/fontpack.js, drawn by lib/fontconv.js). One slot can draw the channel
// name, the menus and settings, or both; a menu font has to fit the radio's 6 x 8 cell.
const FT_MAX = 5 * 1024 * 1024;
const wantsMenu = () => $('ft-for').value !== 'name';
const menuFits = s => !!s && s.width > 0 && s.width <= MENU_W_MAX && s.height <= MENU_H_MAX;

// the cell choices: the radio's whole range for a name, 6 x 8 at most for the menus
function fillLimits() {
  const sys = wantsMenu(), hmin = sys ? MENU_H_MIN : CELL_MIN, hmax = sys ? MENU_H_MAX : CELL_MAX;
  const wmin = sys ? MENU_W_MIN : WIDTH_MIN, wmax = sys ? MENU_W_MAX : WIDTH_MAX;
  const hl = $('ft-h'), wl = $('ft-w'), h0 = +hl.value || 12, w0 = wl.value;
  hl.textContent = '';
  for (let h = hmin; h <= hmax; h++) hl.append(new Option(h === CELL_MAX ? h + ' (the big line)' : h + ' pixels', h));
  hl.value = Math.max(hmin, Math.min(hmax, h0));
  wl.textContent = '';
  if (!sys) wl.append(new Option('Auto', 'auto'));
  for (let w = wmin; w <= wmax; w++) wl.append(new Option(w + ' columns', w));
  wl.value = w0 !== 'auto' ? String(Math.max(wmin, Math.min(wmax, +w0 || wmin))) : sys ? String(wmax) : 'auto';
  const why = $('ft-why');
  why.hidden = !sys;
  why.textContent = sys ? `Menus and settings use the radio's 6 x 8 cell, so the font is ${wmin} to ${wmax} columns and ${hmin} to ${hmax} pixels high.` : '';
}
for (let s = -SHIFT_MAX; s <= SHIFT_MAX; s++) $('ft-s').append(new Option(s > 0 ? '+' + s : String(s), s));
$('ft-s').value = 0;
fillLimits();

const fontOpts = () => ({ height: +$('ft-h').value, width: $('ft-w').value === 'auto' ? 'auto' : +$('ft-w').value,
  threshold: +$('ft-t').value, bold: $('ft-b').checked, baselineShift: +$('ft-s').value });

async function convert() {
  if (!ftData) return;
  try {
    ftFont = await fontToGlyphs(ftData, fontOpts());
    drawPreview($('ft-pic'), ftFont);
    $('ft-menu-pic').hidden = !wantsMenu();
    if (wantsMenu()) drawMenuPreview($('ft-menu-pic'), ftFont);
    fontMsg(ftFont.preview.smear ? 'This font has no bold face: the letters are one pixel thicker.' : '');
  } catch (e) {
    ftFont = null;
    $('ft-pic').getContext('2d').clearRect(0, 0, $('ft-pic').width, $('ft-pic').height);
    $('ft-menu-pic').hidden = true;
    fontMsg('Not drawn: ' + e.message, 'bad');
  }
  buttons();
}
const reconvert = () => { clearTimeout(ftTimer); ftTimer = setTimeout(convert, 150); };
$('ft-for').addEventListener('change', () => { fillLimits(); reconvert(); });
for (const id of ['ft-h', 'ft-w', 'ft-t', 'ft-b', 'ft-s']) {
  $(id).addEventListener('change', reconvert);
  $(id).addEventListener('input', reconvert);
}
$('ft-file').addEventListener('change', async () => {
  const f = $('ft-file').files[0];
  if (!f) return;
  $('ft-list').value = '';
  $('ft-forget').hidden = true;
  if (/\.fnt$/i.test(f.name) || f.size === 2048) {          // a font saved from a slot
    const p = parseFont(new Uint8Array(await f.arrayBuffer()));
    if (!p.ok) return fontMsg('That is not a saved font: ' + p.why, 'bad');
    return showSlotFont(p, 'Opened ' + f.name + '.');
  }
  if (f.size > FT_MAX) {
    ftData = ftFont = null; buttons();
    return fontMsg(`That file is ${(f.size / 1048576).toFixed(1)} MB. A font for the radio is 5 MB at most: try a lighter one.`, 'bad');
  }
  ftData = await f.arrayBuffer();
  const base = f.name.replace(/\.[^.]+$/, '').replace(/[^\x20-\x7e]/g, ' ').trim().replace(/\s+/g, ' ').slice(0, 15);
  if (base) $('ft-name').value = base.toUpperCase();
  fontMsg('Drawing the font…');
  await convert();
});

async function fontJob(what, fn) {
  if (!link || job) return;
  if (updating()) return fontMsg('Wait for the update.', 'bad');
  job = true; buttons();
  fontMsg(what + '…'); $('ft-bar').hidden = false; $('ft-bar').value = 0;
  try { await fn(link); } catch (e) { fontMsg(e.message, 'bad'); }
  job = false; $('ft-bar').hidden = true; buttons();
  if (link) readSlots();
}
const fprogress = p => { $('ft-bar').value = p; };
// A system from before the menu font answers 'font get' with two fields: no 'Menus and settings' then.
function setSysChoice(ok) {
  for (const o of $('ft-for').options)
    if (o.value !== 'name') {
      o.disabled = !ok;
      o.hidden = !ok;
    }
  if (!ok && wantsMenu()) {
    $('ft-for').value = 'name';
    fillLimits();
    reconvert();
  }
}

async function readSlots() {
  if (!link || !conf?.font || job) return;
  const l = link;
  try {
    const f = await readFonts(l);
    if (link !== l) return;
    setSysChoice(f.sys !== null);
    const name = n => f.slots[n - 1]?.name || 'empty';
    const at = n => (n ? `slot ${n} ${name(n)}` : 'built-in');
    const one = (s, i) => s
      ? `Slot ${i + 1}: ${s.name}${s.width ? ` ${s.width}x${s.height}` : ''}, ${menuFits(s) ? 'menus yes' : 'menus no'}`
      : `Slot ${i + 1}: empty`;
    $('ft-slots').textContent = [
      `Name font: ${at(f.active)}`,
      f.sys === null ? 'Menu font: needs a newer system' : `Menu font: ${at(f.sys)}`,
      ...f.slots.map(one),
    ].join(' · ');
  } catch (e) {
    if (link === l) $('ft-slots').textContent = 'The slots were not read: ' + e.message;
  }
}

// 'name', 'sys' or both, in that order. The record's two writes are a second apart, so 'both' waits for the gap.
const wait = ms => new Promise(r => setTimeout(r, ms));
async function applyFont(l, slot) {
  const target = $('ft-for').value;
  const all = target === 'both' ? ['name', 'sys'] : [target];
  for (const t of all) {
    if (t === 'sys' && all.length > 1) await wait(1100);
    await useFont(l, slot, t);
  }
  return target;
}
// A font that came from a slot or a .fnt file: its glyphs as they are, with a pixel editor. The file controls above
// do not apply to it until a font file is chosen again.
let edChar = 0;
function showSlotFont(p, text) {
  ftData = null;
  ftFont = { width: p.width, height: p.height, glyphs: p.glyphs.map(g => Uint8Array.from(g)) };
  $('ft-name').value = p.name;
  drawPreview($('ft-pic'), ftFont);
  $('ft-menu-pic').hidden = !wantsMenu() || p.width > 6 || p.height > 8;
  if (!$('ft-menu-pic').hidden) drawMenuPreview($('ft-menu-pic'), ftFont);
  const sel = $('ft-char');
  if (!sel.options.length)
    for (let i = 0; i < 64; i++) sel.append(new Option(String.fromCharCode(0x20 + i) === ' ' ? 'space' : String.fromCharCode(0x20 + i), i));
  $('ft-editor').hidden = false;
  drawEditor();
  fontMsg(text + ' Edit it below, or upload it to a slot.', 'good');
  buttons();
}
// The fonts to pick from: the repository's ready-made ones (fonts/, web/tools/mksite.py) and those uploaded from this
// browser, kept in localStorage as the .fnt bytes under the font's name. The list stays hidden while there are none.
const MINE = 'uv5r-fonts';
const repoFonts = new Map();                                 // file name -> its bytes
const myFonts = () => { try { return JSON.parse(localStorage.getItem(MINE)) || {}; } catch { return {}; } };
const b64 = bytes => btoa(String.fromCharCode(...bytes));
function fillFontList(selected = '') {
  const sel = $('ft-list'), mine = Object.keys(myFonts()).sort();
  sel.textContent = '';
  sel.append(new Option('Pick a font', ''));
  const group = (label, items) => {
    if (!items.length) return;
    const g = document.createElement('optgroup');
    g.label = label;
    g.append(...items.map(([text, value]) => new Option(text, value)));
    sel.append(g);
  };
  group('Saved in this browser', mine.map(n => [n, 'mine:' + n]));
  group('From the repository', [...repoFonts].map(([file, bytes]) => {
    const p = parseFont(bytes);
    return [`${p.name} (${p.width}x${p.height})`, 'repo:' + file];
  }));
  sel.value = selected;
  $('ft-forget').hidden = !sel.value.startsWith('mine:');
  $('ft-list-row').hidden = sel.options.length < 2;
}
// A font on its way to the radio is kept here too. One of the repository's, unchanged, is in the list already.
function rememberFont(bytes) {
  const text = b64(bytes), p = parseFont(bytes);
  if (!p.ok || [...repoFonts.values()].some(r => b64(r) === text)) return;
  const name = p.name || 'FONT';
  try { localStorage.setItem(MINE, JSON.stringify({ ...myFonts(), [name]: text })); } catch { return; }
  fillFontList('mine:' + name);
}
async function listRepoFonts() {
  const r = await fetch('fonts/index.json');
  if (!r.ok) return;
  for (const file of await r.json()) {
    const b = await fetch('fonts/' + encodeURIComponent(file));
    if (!b.ok) continue;
    const bytes = new Uint8Array(await b.arrayBuffer());
    if (parseFont(bytes).ok) repoFonts.set(file, bytes);
  }
  fillFontList($('ft-list').value);
}
fillFontList();
listRepoFonts().catch(() => {});
$('ft-list').addEventListener('change', () => {
  const v = $('ft-list').value, name = v.slice(v.indexOf(':') + 1);
  $('ft-forget').hidden = !v.startsWith('mine:');
  if (!v) return;
  const bytes = v.startsWith('mine:') ? Uint8Array.from(atob(myFonts()[name] || ''), c => c.charCodeAt(0))
    : repoFonts.get(name);
  const p = bytes && parseFont(bytes);
  if (!p?.ok) return fontMsg('That font could not be read.', 'bad');
  $('ft-file').value = '';
  clearTimeout(ftTimer);
  showSlotFont(p, v.startsWith('mine:') ? `Loaded ${name} from this browser.` : `Loaded ${name} from the repository.`);
});
$('ft-forget').addEventListener('click', () => {
  const name = $('ft-list').value.slice('mine:'.length), all = myFonts();
  if (!confirm(`Forget ${name}? It is removed from this browser, not from the radio.`)) return;
  delete all[name];
  localStorage.setItem(MINE, JSON.stringify(all));
  fillFontList();
});
const CELL = 16;
function drawEditor() {
  const c = $('ft-edit'), { width: w, height: h, glyphs } = ftFont, g = glyphs[edChar], bpc = bpcOf(h);
  c.width = w * CELL; c.height = h * CELL;
  const x = c.getContext('2d');
  x.fillStyle = '#000'; x.fillRect(0, 0, c.width, c.height);
  for (let col = 0; col < w; col++)
    for (let row = 0; row < h; row++) {
      x.fillStyle = (g[col * bpc + (row >> 3)] >> (row & 7)) & 1 ? '#fff' : '#161616';
      x.fillRect(col * CELL + 1, row * CELL + 1, CELL - 2, CELL - 2);
    }
}
function paint(ev, on) {
  const c = $('ft-edit'), r = c.getBoundingClientRect();
  const col = Math.floor((ev.clientX - r.left) / r.width * ftFont.width), row = Math.floor((ev.clientY - r.top) / r.height * ftFont.height);
  if (col < 0 || row < 0 || col >= ftFont.width || row >= ftFont.height) return;
  const bpc = bpcOf(ftFont.height), i = col * bpc + (row >> 3), bit = 1 << (row & 7), g = ftFont.glyphs[edChar];
  const was = g[i];
  g[i] = on ? g[i] | bit : g[i] & ~bit;
  if (g[i] !== was) { drawEditor(); drawPreview($('ft-pic'), ftFont); }
}
let painting = null;
$('ft-edit').addEventListener('pointerdown', ev => { painting = !ev.shiftKey; $('ft-edit').setPointerCapture(ev.pointerId); paint(ev, painting); });
$('ft-edit').addEventListener('pointermove', ev => { if (painting !== null) paint(ev, painting); });
$('ft-edit').addEventListener('pointerup', () => { painting = null; });
$('ft-char').addEventListener('change', () => { edChar = +$('ft-char').value; drawEditor(); });
$('ft-pull').addEventListener('click', () => fontJob('Reading the slot', async l => {
  const n = +$('ft-slot').value, p = parseFont(await readFontSlot(l, n));
  if (!p.ok) throw new Error(`Slot ${n} has no font (${p.why}).`);
  showSlotFont(p, `Read slot ${n}.`);
  keepFont();                                               // and in the list, under its name
}));
$('ft-dl').addEventListener('click', () => {
  if (!ftFont) return;
  let bytes;
  try { bytes = pack(); } catch (e) { return fontMsg(e.message, 'bad'); }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes]));
  a.download = ($('ft-name').value.trim().replace(/[^A-Za-z0-9_-]+/g, '_') || 'font') + '.fnt';
  a.click();
  URL.revokeObjectURL(a.href);
});
const pack = () => packFont({ width: ftFont.width, height: ftFont.height, name: $('ft-name').value, glyphs: ftFont.glyphs });
const keepFont = () => { try { rememberFont(pack()); } catch {} };   // the job says what is wrong
$('ft-up').addEventListener('click', keepFont);
$('ft-use').addEventListener('click', keepFont);
$('ft-up').addEventListener('click', () => fontJob('Uploading', async l => {
  await writeFont(l, +$('ft-slot').value, pack(), { progress: fprogress });
  fontMsg(`Saved in slot ${$('ft-slot').value}. Pick it in THEME on the radio, or press Upload and use.`, 'good');
}));
$('ft-use').addEventListener('click', () => fontJob('Uploading', async l => {
  const slot = +$('ft-slot').value;
  await writeFont(l, slot, pack(), { progress: p => fprogress(p * 0.8) });
  const target = await applyFont(l, slot);
  fprogress(1);
  fontMsg(target === 'name' ? 'Saved and in use: the main screen draws the channel name in it.'
    : target === 'sys' ? 'Saved and in use: every screen draws its text in it.'
    : 'Saved and in use: the channel name and every screen draw it.', 'good');
}));
$('ft-builtin').addEventListener('click', () => fontJob('Choosing the built-in font', async l => {
  const target = await applyFont(l, 0);
  fontMsg(target === 'name' ? 'The built-in font is back on the main screen.'
    : target === 'sys' ? 'The built-in font is back on every screen.'
    : 'The built-in font is back everywhere.', 'good');
}));
$('ft-clear').addEventListener('click', () => {
  const slot = +$('ft-slot').value;
  if (!confirm(`Remove the font in slot ${slot}?`)) return;
  fontJob('Removing the font', async l => {
    await l.cmd('font x ' + slot, 10000);
    fontMsg(`Slot ${slot} is empty.`, 'good');
  });
});

// --- FIND HUB's key (src/app/findhub.c takes it while it is open)
function fmsg(t, kind = '') { $('fmsg').textContent = t; $('fmsg').className = 'msg ' + kind; }
$('fh-form').addEventListener('submit', async e => {
  e.preventDefault();
  const k = $('fh-key').value.replace(/[\s:]/g, ''), l = link;
  if (!l || job) return;
  if (!/^[0-9a-f]{40}$/i.test(k)) return fmsg(`A key is 40 digits, 0-9 and A-F (this is ${k.length}).`, 'bad');
  try {
    if (!/\bapp FIND_HUB\b/.test((await l.cmd('state')).join(' '))) return fmsg('Open FIND HUB on the radio first.', 'bad');
    await l.cmd('app key ' + k);
    $('fh-key').value = '';
    fmsg('The radio has the key.', 'good');
  } catch (err) { fmsg('The radio did not take it: ' + err.message, 'bad'); }
});

$('s-again').addEventListener('click', load);

// --- remote.js
export const busy = () => job;
export function connected(l) { link = l; conf = null; load(); }
export function disconnected() {
  link = conf = null;
  opts.clear();
  $('s-rows').textContent = '';
  $('boot').hidden = $('fonts').hidden = $('fh').hidden = $('s-old').hidden = $('s-nosave').hidden = true;
  ftData = ftFont = null;
  $('ft-editor').hidden = true;
  $('ft-file').value = '';
  $('ftmsg').textContent = '';
  $('ft-slots').textContent = '';
  $('ft-for').value = 'name';
  $('ft-menu-pic').hidden = true;
  fillLimits();
  $('s-off').hidden = false;
  $('s-again').disabled = true;
  msg('');
  fmsg('');
  $('fh-key').value = '';
  buttons();
}
export function shown(on) {
  visible = on;
  $('fh').hidden = !link || !hasApp(27);
  if (on && link && !conf) load();
}
