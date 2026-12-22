// remote.html: the link to the radio, the Apps tab (apps.js) and the remote control. lib/remote.js does the protocol.
import { SerialRemote, BleRemote, parseScreen, Picture } from './lib/remote.js';
import { Player } from './lib/audio.js';
import { connected, disconnected, updating } from './apps.js';
import * as tools from './tools.js';
import * as cps from './cps.js';
import * as make from './make.js';
import * as sources from './sources.js';
import { asApp, phone } from './lib/pwa.js';

const $ = id => document.getElementById(id);
const get = k => { try { return localStorage.getItem(k); } catch { return null; } };
const set = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private window */ } };
let link = null, timer = null, polling = false, connecting = false;
let pic = null, noPic = false, stateAt = 0, stream = false, streamAt = 0, seq = -1, dirty = false, noStream = false;   // noPic: the radio's firmware only knows the text screen

// the compact top bar: the state of the link and one button, Connect or Disconnect
function connBar() {
  $('conn').textContent = link ? 'Connected, ' + (link.ble ? 'Bluetooth' : 'Cable') : 'Not connected';
  $('conn').classList.toggle('on', !!link);
  $('b-one').textContent = link ? 'Disconnect' : 'Connect';
  $('b-one').classList.toggle('primary', !link);
  if (link) document.body.classList.remove('choosing');
}
function msg(t, kind = '') { $('rmsg').textContent = t; $('rmsg').className = 'msg ' + kind; connBar(); }
function log(t) { const l = $('rlog'); l.textContent += t + '\n'; if (l.textContent.length > 20000) l.textContent = l.textContent.slice(-15000); l.scrollTop = l.scrollHeight; }

// the screen: the radio's text shadow (21 columns of 6 px, rows by pixel), drawn at 2x like its 5x7 font
function draw(rows) {
  const c = $('lcd'), g = c.getContext('2d');
  if (c.width !== 256) c.width = c.height = 256;
  const css = getComputedStyle(document.documentElement);
  g.fillStyle = '#05080a'; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = css.getPropertyValue('--lcd-ink').trim() || '#c8e0bb';
  g.font = 'bold 15px ' + (css.getPropertyValue('--f-mono').trim() || 'monospace');
  g.textBaseline = 'top';
  for (const r of rows) for (let i = 0; i < r.text.length; i++) if (r.text[i] !== ' ') g.fillText(r.text[i], i * 12 + 1, r.y * 2);
}

// the radio sends what changed by itself (!pic s), which costs it far less than answering the whole time; older builds
// only answer (!pic)
function gotPic(l) {
  if (!pic) return;
  const n = parseInt(l[0], 16);
  if (seq >= 0 && n !== (seq + 1 & 15)) streamAt = -1e9;   // one went missing: all of it again
  seq = n;
  if (!pic.feed([l.slice(1)]) || dirty) return;
  dirty = true;
  requestAnimationFrame(() => { dirty = false; if (pic) pic.draw($('lcd')); });
}
async function keepStream() {
  const now = performance.now();
  if (stream && now - streamAt < 2000) return true;
  const again = !stream || streamAt < 0;
  if (!pic) pic = new Picture();
  seq = -1;
  const l = await link.cmd(again ? 'pic s 1' : 'pic s');
  if (!l.some(x => x.startsWith('stream'))) { noStream = true; pic = null; return false; }
  stream = true; streamAt = now;
  return true;
}
async function stopStream() {
  if (!stream) return;
  stream = false; pic = null;
  try { await link?.cmd('pic 0'); } catch { /* it stops by itself */ }
}

async function poll() {
  if (!link || polling || updating() || cpsRaw) return active || Promise.resolve();
  polling = true;
  active = pollBody().finally(() => { polling = false; active = null; });
  return active;
}
async function pollBody() {
  if ($('p-remote').hidden || document.hidden) { await stopStream(); return; }
  try {
    if (!$('live').checked) await stopStream();
    if ($('live').checked && !noStream && await keepStream()) { /* it comes by itself */ }
    else if ($('live').checked && !noPic) {
      try {
        for (let i = 0, more = true; more && link && !updating() && i < 60; i++) {
          const l = await link.cmd(pic ? 'pic' : 'pic 1');
          more = l[l.length - 1] === 'more';
          if (!pic && l.length > 1) pic = new Picture();     // the first answer only starts it
          if (pic && pic.feed(l)) pic.draw($('lcd'));
        }
      } catch (e) {
        if (!e.message.startsWith('err')) throw e;
        noPic = true;
        log('# this firmware sends the screen as text only');
      }
    } else if ($('live').checked) draw(parseScreen(await link.cmd('screen')));
    else pic = null;
    if (link && performance.now() - stateAt > 1000) {
      stateAt = performance.now();
      $('state').textContent = (await link.cmd('state')).join(' ');
    }
  } catch (e) { pic = null; stream = false; if (link) msg('No reply. Check the radio is on its main screen.', 'bad'); }
}

// The CPS (cps.js, Tools) works on the page's one connection: it borrows the cable's raw bytes while it reads or writes
// the radio's memory (src/app/program.c). While it has the cable nothing else sends: no polling, no Listen, and the
// keys and the apps' buttons are held off (body.cps-link in style.css). release() puts all of that back, after an error
// or a cancel too.
let cpsRaw = null, cpsHeard = false, active = null;
async function cpsBorrow() {
  if (!link) throw new Error('Connect at the top to read or write the radio.');
  if (cpsRaw) throw new Error('The CPS already has the cable.');
  if (updating()) throw new Error('Wait for the app or system update to finish.');
  const l = link;
  clearInterval(timer); timer = null;
  await active;                                // a poll that was already on its way
  await l.busy;                                // and a settings or app command
  await stopStream();
  cpsHeard = !!player;
  if (cpsHeard) { listenOff(); try { await l.cmd('audio 0'); } catch { /* it stops by itself */ } }
  if (link !== l) throw new Error('the radio went away');
  const raw = l.lend();
  cpsRaw = raw;
  document.body.classList.add('cps-link');
  await new Promise(r => setTimeout(r, 60));   // what was still on its way from the line protocol
  await raw.read(0);
  return raw;
}
async function cpsRelease() {
  if (cpsRaw) { try { cpsRaw.release(); } catch { /* */ } cpsRaw = null; }
  document.body.classList.remove('cps-link');
  if (cpsHeard) { cpsHeard = false; if (link) $('b-listen').click(); }
  if (link && !timer) { timer = setInterval(poll, link.ble ? 1000 : 200); poll(); }
}
// what cps.js asks of the page; it has no link of its own
cps.usePort({ state: () => (!link ? 'none' : link instanceof SerialRemote ? 'cable' : 'bluetooth'), borrow: cpsBorrow, release: cpsRelease });

async function connect(kind, port = null) {       // port: one this page had open before, or its Bluetooth radio (no picker, no complaints)
  if (connecting) return false;               // a second click while the first still waits for the radio
  connecting = true;
  $('b-cable').disabled = $('b-ble').disabled = true;
  let l = null;
  try {
    if (link || (want && !port)) await disconnect();
    if (kind === 'ble' && !navigator.bluetooth) throw new Error('this browser has no Web Bluetooth');
    if (kind === 'cable' && !navigator.serial) throw new Error('this browser has no Web Serial');
    l = kind === 'ble' ? new BleRemote() : new SerialRemote();
    await l.open(port);
    l.onEvent = e => log('# ' + e);
    l.onPic = gotPic;
    if (!port) msg(kind === 'ble' ? 'Waiting. The code is on the radio’s screen.' : 'Waiting…');
    const pong = await l.cmd('ping', kind === 'ble' && !port ? 30000 : 3000);   // the first time there is a code to type
    link = l;
    if (kind === 'ble') {
      l.onClosed = () => { if (link === l) lost(l.dev); };
      keepAwake();
    }
    set('last', JSON.stringify(kind === 'ble' ? { kind, id: l.dev.id } : { kind, usb: l.port.getInfo?.() }));
    msg('Connected: ' + (pong[0] || 'radio'), 'good');
    log('> ping  ' + pong.join(' '));
    $('b-off').disabled = false;
    $('b-listen').disabled = false;
    document.body.classList.add('linked');
    document.documentElement.classList.add('linked-app');
    pic = null; noPic = noStream = stream = false; stateAt = 0;
    timer = setInterval(poll, kind === 'ble' ? 1000 : 200);
    poll();
    connected(l, restarted).finally(() => { make.linkChanged(); sources.render(); });
    tools.connected(l);
    cps.linkChanged();
  } catch (e) {
    if (l) await l.close();
    link = null;
    if (!port) msg('Not connected: ' + (e.message === 'no reply' ? 'no answer. Turn the radio on and check the cable.' : e.message), 'bad');
  }
  connecting = false;
  $('b-cable').disabled = $('b-ble').disabled = false;
  return !!link;
}
// The radio went away (out of reach, switched off): it is looked for until it is back or Disconnect is pressed. A page in
// the background gets to try once a minute at most; coming back to it tries at once.
let want = null, wake = null;
async function lost(dev, why = 'The radio is out of reach. Looking for it…') {
  await disconnect(true);
  if (want) return;
  want = dev;
  msg(why);
  $('b-off').disabled = false;
  for (let wait = 500; want === dev; wait = Math.min(wait * 2, 8000)) {
    await new Promise(r => { wake = r; setTimeout(r, wait); });
    if (want !== dev || link) break;
    if (!connecting && await connect('ble', dev)) break;
  }
  if (want === dev) want = null;
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) { wake?.(); keepAwake(); } });

// the phone's own screen stays on while the remote control is open, if asked for; a lock keeps the page from being put to sleep
let screenLock = null, held = false;
async function keepAwake() {
  if (link && !held && navigator.locks) {
    held = true;
    navigator.locks.request('radio-link-' + Math.random(), () => new Promise(r => {
      const t = setInterval(() => { if (!link && !want) { clearInterval(t); r(); } }, 2000);
    })).catch(() => {}).finally(() => { held = false; });
  }
  try {
    if (!$('awake').checked || !link) { await screenLock?.release(); screenLock = null; }
    else if (!document.hidden) screenLock = await navigator.wakeLock.request('screen');
  } catch { /* not now */ }
}
$('awake-row').hidden = !navigator.wakeLock;
$('awake').checked = get('awake') === '1';
$('awake').addEventListener('change', () => { set('awake', $('awake').checked ? '1' : '0'); keepAwake(); });
// the state, log and command box are the side column on a computer; on a phone they are a sheet that starts closed
const narrow = matchMedia('(max-width: 44rem)'), adv = $('adv');
const setAdv = () => { adv.open = !narrow.matches; };
setAdv();
narrow.addEventListener?.('change', setAdv);

// the radio restarts after a change: by cable, the same port again once it answers
async function restarted(system) {
  const old = link;
  await disconnect();
  if (!(old instanceof SerialRemote)) { lost(old.dev); msg('The radio is restarting…'); return; }
  msg('Waiting for the radio…');
  for (const end = performance.now() + (system ? 120000 : 30000); performance.now() < end && !link && !connecting;) {
    await new Promise(r => setTimeout(r, 3000));
    if (link || connecting) return;
    if (await connect('cable', old.port)) return;
  }
  if (!link) msg('No answer. Connect again when it shows its main screen.');
}
async function disconnect(gone) {
  clearInterval(timer); timer = null;
  if (cpsRaw) { try { cpsRaw.release(); } catch { /* */ } cpsRaw = null; }
  cpsHeard = false;
  document.body.classList.remove('cps-link');
  const l = link; link = null;
  disconnected();
  make.linkChanged();
  sources.render();
  tools.disconnected();
  cps.linkChanged();
  if (gone !== true) { want = null; wake?.(); }
  if (l) await l.close();
  keepAwake();
  $('b-off').disabled = true;
  listenOff();
  $('b-listen').disabled = true;
  document.body.classList.remove('linked');
  document.documentElement.classList.remove('linked-app');
  msg('Disconnected.');
}
// Listen: the radio sends what it hears (app/audiolink.h), the page plays it
let player = null;
function listenOff() {
  player?.stop(); player = null;
  if (link) link.onAudio = null;
  $('b-listen').textContent = 'Listen';
}
$('b-listen').addEventListener('click', async () => {
  if (!link) return;
  if (player) { listenOff(); link.cmd('audio 0').catch(() => {}); return; }
  player = new Player();
  player.start();
  const p = player;
  link.onAudio = l => p.feed(l);
  $('b-listen').textContent = 'Stop';
  try {
    const r = await link.cmd('audio 1');
    if (!/1/.test(r.join(' '))) throw new Error('no AUDIO LINK in this build');
  } catch (e) { listenOff(); msg('Listen: ' + e.message, 'bad'); }
});
$('b-cable').addEventListener('click', () => { document.body.classList.remove('choosing'); connect('cable'); });
$('b-ble').addEventListener('click', () => { document.body.classList.remove('choosing'); connect('ble'); });
// the top bar's one button: Disconnect while linked; Connect asks which kind if there are two, else it just connects
$('b-one').addEventListener('click', () => {
  if (link) { set('last', ''); disconnect(); return; }
  if ($('link-row').hidden) return;                 // this browser cannot reach a radio
  if (document.body.classList.contains('choosing')) { document.body.classList.remove('choosing'); return; }
  const cable = !$('b-cable').hidden, ble = !$('b-ble').hidden;
  if (cable && ble) { document.body.classList.add('choosing'); return; }
  connect(ble ? 'ble' : 'cable');
});
for (const id of ['b-off', 'b-off2']) $(id).addEventListener('click', () => { set('last', ''); disconnect(); });   // asked for: not again by itself

// keypad: the radio's keys, named as the monitor's !key takes them
const KEYS = [['MENU', 'MENU'], ['UP', '▲'], ['DOWN', '▼'], ['EXIT', 'EXIT'],
  ['1', '1'], ['2', '2'], ['3', '3'], ['VM', 'V/M'], ['4', '4'], ['5', '5'], ['6', '6'], ['AB', 'A/B'],
  ['7', '7'], ['8', '8'], ['9', '9'], ['EQ', '='], ['*', '*'], ['0', '0'], ['#', '#'], ['LAMP', 'LAMP']];
const LETTERS = { 1: '. , ?', 2: 'ABC', 3: 'DEF', 4: 'GHI', 5: 'JKL', 6: 'MNO', 7: 'PQRS', 8: 'TUV', 9: 'WXYZ', 0: 'space' };   // src/ui/textentry.c
for (const [k, label] of KEYS) {
  const b = document.createElement('button');
  b.type = 'button'; b.textContent = label;
  if (LETTERS[k]) { const s = document.createElement('small'); s.textContent = LETTERS[k]; b.append(s); }
  let down = 0;
  const press = ms => {
    if (!link) return msg('Connect first.', 'bad');
    link.cmd(`key ${k} ${ms}`).then(() => stream || setTimeout(poll, ms + 150)).catch(e => msg(e.message, 'bad'));
  };
  b.addEventListener('pointerdown', () => { down = performance.now(); });
  b.addEventListener('pointerup', () => { if (down) press(performance.now() - down > 500 ? 800 : 70); down = 0; });
  b.addEventListener('pointerleave', () => { down = 0; });
  b.addEventListener('contextmenu', e => { e.preventDefault(); if (e.pointerType !== 'touch') press(800); });   // a finger's hold ends in pointerup
  $('keypad').append(b);
}

$('cmd-form').addEventListener('submit', async e => {
  e.preventDefault();
  const c = $('cmd').value.trim().replace(/^!/, '');
  if (!c || !link) return;
  log('> ' + c);
  try { (await link.cmd(c, 5000)).forEach(l => log('  ' + l)); log('  ok'); }
  catch (err) { log('  ' + err.message); }
});
draw([]);

// only what this browser can do
$('b-cable').hidden = !navigator.serial && !!navigator.bluetooth;
$('b-ble').hidden = !navigator.bluetooth && !!navigator.serial;
if (!navigator.serial && !navigator.bluetooth) {
  $('link-row').hidden = true;
  msg('This browser cannot talk to a radio. Use Chrome or Edge on a computer, or Chrome on an Android phone.');
}
if (!navigator.serial || phone) {       // a phone: Bluetooth first
  $('b-ble').classList.add('primary');
  $('b-cable').classList.remove('primary');
  $('b-ble').after($('b-cable'));
}

// the tabs, by the address: remote.html#apps (the default, #remote on a phone), #remote, #tools and #make
const FIRST = asApp() || phone ? 'remote' : 'apps';   // a phone is for the remote control
const TABS = { apps: 'Apps', remote: 'Remote control', tools: 'Tools', make: 'Make an app' };
function tab() {
  const now = TABS[location.hash.slice(1)] ? location.hash.slice(1) : FIRST;
  for (const id in TABS) {
    $('p-' + id).hidden = id !== now;
    $('t-' + id).setAttribute('aria-selected', id === now);
    id === now ? $('n-' + id).setAttribute('aria-current', 'page') : $('n-' + id).removeAttribute('aria-current');
  }
  for (const id in TABS) {
    const nb = $('nb-' + id);
    if (nb) id === now ? nb.setAttribute('aria-current', 'page') : nb.removeAttribute('aria-current');
  }
  $('nb-more').classList.toggle('on', now === 'make');     // Make is behind More
  document.body.classList.toggle('view-remote', now === 'remote');   // a phone: the remote control fills the window
  window.scrollTo(0, 0);
  $('page-h').textContent = TABS[now];
  document.querySelector('main')?.classList.toggle('wide', now === 'tools');   // the CPS needs the width
  tools.shown(now === 'tools');
  cps.shown(now === 'tools');
  make.shown(now === 'make');
  if (now === 'remote') poll();
}
for (const id in TABS) $('t-' + id).addEventListener('click', () => { location.hash = '#' + id; });
// the top bar's links too: "remote.html#apps" from "remote.html?app=1" (the installed app) loaded the page again and lost
// the Bluetooth link (Sean); in place they only change the tab
for (const id in TABS) $('n-' + id)?.addEventListener('click', e => { e.preventDefault(); location.hash = '#' + id; });
window.addEventListener('hashchange', tab);
tab();
connBar();

// More: Make, Wiki, Build and flash, About and GitHub, so the bar itself holds four things
const more = $('nb-more'), sheet = $('more-sheet');
const back = $('sheet-back');
const showBack = () => { back.hidden = !(!sheet.hidden || (adv.open && narrow.matches)); };
const closeMore = () => { sheet.hidden = true; more.setAttribute('aria-expanded', 'false'); showBack(); };
more.addEventListener('click', () => {
  const open = sheet.hidden;
  sheet.hidden = !open;
  more.setAttribute('aria-expanded', String(open));
  showBack();
});
// a tap anywhere outside the open sheet closes it
back.addEventListener('click', () => { closeMore(); if (narrow.matches) adv.open = false; showBack(); });
adv.addEventListener('toggle', showBack);
document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeMore(); if (narrow.matches) adv.open = false; showBack(); } });

// Full screen: the radio's screen and keys alone. The browser's own full screen where there is one, else the page's.
const leaveFocus = () => {
  document.body.classList.remove('focus');
  if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
};
$('focus-btn').addEventListener('click', async () => {
  document.body.classList.add('focus');
  closeMore();
  try { await document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }); } catch { /* the page's own full screen stays */ }
});
$('focus-exit').addEventListener('click', leaveFocus);
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) document.body.classList.remove('focus'); });
window.addEventListener('hashchange', leaveFocus);
sheet.addEventListener('click', e => { if (e.target.closest('a')) closeMore(); });
window.addEventListener('hashchange', closeMore);

// After a refresh: the radio from last time again, without asking, unless Disconnect was pressed. Cables are remembered by every
// browser that has them; Bluetooth radios only by some.
async function cableAgain(usb) {
  const ports = await navigator.serial.getPorts();
  const same = p => { const i = p.getInfo?.() || {}; return i.usbVendorId === usb?.usbVendorId && i.usbProductId === usb?.usbProductId; };
  const port = ports.find(same);
  if (!port) return false;
  msg('Connecting to the last radio…');
  for (const wait of [0, 1500, 3000]) {        // the tab before may still be letting go of it
    await new Promise(r => setTimeout(r, wait));
    if (link || connecting || await connect('cable', port)) return true;
  }
  msg('The last radio did not answer. Turn it on and press Connect.');
  return false;
}
async function again() {
  let last = null;
  try { last = JSON.parse(get('last') ?? (get('radio') ? JSON.stringify({ kind: 'ble', id: get('radio') }) : 'null')); } catch { /* '' */ }
  if (!last || link || connecting) return;
  if (last.kind === 'cable' && navigator.serial) {
    await cableAgain(last.usb);
  } else if (last.kind === 'ble' && navigator.bluetooth) {
    const d = await BleRemote.known(last.id);
    if (d && !link && !connecting) lost(d, 'Looking for the radio from last time…');
    else if (!d) msg('Press Connect to get your radio back. This browser does not let a page do that by itself after a refresh.');
  }
}
again().catch(() => {});
navigator.serial?.addEventListener('disconnect', async e => {    // the cable is pulled out of the PC, and put back
  if (link instanceof SerialRemote && e.target === link.port) { await disconnect(true); msg('The cable is gone. Plug it in again.'); }
});
navigator.serial?.addEventListener('connect', () => { if (!link && !connecting && /"cable"/.test(get('last') || '')) again().catch(() => {}); });
