// BUTTON MAP in the built image in the emulator: the flashlight key's press and the holds of A/B, V/M and MENU, apps and
// actions, kept over power-off; what older builds saved; the page itself.
//   node tests/keys_emu.mjs
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { LineLink } from '../web/lib/remote.js';
import { readConf, readSection, readOptions, putSetting } from '../web/lib/settings.js';
import { buildExtra, extImage } from './userbuild.mjs';
import { PYTHON, ISA } from './python.mjs';

let bad = 0;
const check = (ok, what) => { bad += !ok; console.log((ok ? 'ok    ' : 'FAIL  ') + what); };
const FILE = 'build/tmp/keys_ext.bin';
mkdirSync('build/tmp', { recursive: true });

class Emu extends LineLink {
  constructor(ext) {
    super();
    this.p = spawn(PYTHON, ['emu/boot_chain.py', '--isa', ISA, '--serve', ...(ext ? ['--ext', ext] : [])], { stdio: ['pipe', 'pipe', 'inherit'] });
    createInterface({ input: this.p.stdout }).on('line', l => {
      if (l.startsWith('EXT WRITE OUTSIDE')) check(false, l);
      else if (l !== '.' && l[0] !== '#') this.gotText(l + '\n');
    });
  }
  async write(b) { this.p.stdin.write(new TextDecoder().decode(b).replace(/\r\n/, '\n') + '\n\n'); }
  cmd(c) { return super.cmd(c, 300000); }
  async state() { return (await this.cmd('state'))[0]; }
  async up() { return Number(/up_ms (\d+)/.exec(await this.state())[1]); }
  async idle(n) { for (let i = 0; i < n; i++) await this.cmd('ping'); }
  async wait(ms) { const t = await this.up(); while (await this.up() - t < ms) await this.idle(30); }
  async key(k, ms = 70) { await this.cmd(`key ${k} ${ms}`); await this.wait(ms + 150); }
  async home() { for (let i = 0; i < 5 && !(await this.state()).includes('screen MAIN'); i++) await this.key('EXIT'); }
  async rows() {
    const s = (await readConf(this)).sections.find(x => x.name === 'BUTTON MAP');
    return s ? readSection(this, s.id) : [];
  }
  async set(n, what) {
    const r = (await this.rows()).find(x => x.name === n), o = await readOptions(this, r);
    const got = await putSetting(this, r.id, o.indexOf(what));
    check(got.value === what, `${n}: ${got.value}`);
  }
  async save(f) { await this.wait(8000); this.p.stdin.write(`EXT ${f}\n`); await this.idle(5); }
  end() { this.p.stdin.write('QUIT\n'); this.p.kill(); }
}
const at = async (r, what, why) => { const s = await r.state(); check(s.includes(what), `${why}: ${s}`); };
const values = rows => rows.map(x => x.value).join(', ');

let r = new Emu();
await r.cmd('ping');
let rows = await r.rows();
check(rows.map(x => x.name).join(', ') === '= PRESS, = DOUBLE, = HOLD, LAMP PRESS, A/B HOLD, V/M HOLD, MENU HOLD', 'the page: ' + rows.map(x => x.name).join(', '));
check(values(rows) === 'NONE, NONE, MONITOR, LAMP, NONE, NONE, NONE', 'as before until changed: ' + values(rows));
await r.key('LAMP');
await at(r, 'screen MAIN', 'the flashlight');
await r.key('MENU', 900);
await at(r, 'screen MENU', 'MENU held with nothing set: the menu');
await r.home();
await r.set('LAMP PRESS', 'WEATHER');
await r.set('A/B HOLD', 'HEARD');
await r.set('V/M HOLD', 'KEY LOCK');
await r.set('MENU HOLD', 'WEATHER');
await r.set('= HOLD', 'HEARD');
await r.key('LAMP');
await at(r, 'app WEATHER', 'the flashlight key opens it');
await r.key('LAMP');
await at(r, 'app WEATHER', 'in an app it is the flashlight');
await r.home();
await r.key('AB', 900);
await at(r, 'app HEARD', 'A/B held');
await r.home();
await r.key('MENU', 900);
await at(r, 'app WEATHER', 'MENU held');
await r.home();
await r.key('MENU');
await at(r, 'screen MENU', 'MENU tapped');
await r.home();
await r.key('EQ', 900);
await at(r, 'app HEARD', '= held');
await r.home();
const s0 = await r.state();
await r.key('AB');
console.log('      A/B tapped: ' + s0 + ' -> ' + await r.state());
check(!/ app /.test(await r.state()), 'A/B tapped: no app');
await r.key('AB');
await r.save(FILE);
r.end();

r = new Emu(FILE);
await r.cmd('ping');
rows = await r.rows();
check(values(rows) === 'NONE, NONE, HEARD, WEATHER, HEARD, KEY LOCK, WEATHER', 'kept over power-off: ' + values(rows));
await r.key('VM', 900);                  // KEY LOCK
await r.key('LAMP');
await at(r, 'screen MAIN', 'V/M held locked the keys: the flashlight key opens nothing');
// the holds: * is the key lock (printed on the key), # is scan
await r.key('*', 1500);
await r.key('MENU');
await at(r, 'screen MENU', '* held unlocked the keys');
await r.key('*', 1500);
await r.key('EXIT');
await at(r, 'screen MENU', '* held in the menu locked them: EXIT does nothing');
await r.key('*', 1500);
await r.home();
const freq = async () => /freq (\S+)/.exec(await r.state())[1];
const f0 = await freq();
await r.key('#', 900);
await r.wait(1500);
const f1 = await freq();
check(f1 !== f0, `# held scans: ${f0} -> ${f1}`);
await r.key('EXIT');
r.end();

// what an older build saved: = keys with numbers of their own (10 SPECTRUM, 17 WEATHER, 1 MONITOR), a debug byte, B on AM (SPECTRUM is not installed here since 1.0.18: NO SUCH APP)
const ext = readFileSync(FILE);
const crc = b => { let c = 0; for (const x of b) { c ^= x << 8; for (let i = 0; i < 8; i++) c = (c & 0x8000 ? c << 1 ^ 0x1021 : c << 1) & 0xFFFF; } return c; };
let slot = 0;
while (slot < 41 && !(ext[0x9000 + (slot >> 3)] >> (slot & 7) & 1)) slot++;
const s = ext.subarray(0x9010 + slot * 0x60, 0x9010 + slot * 0x60 + 0x60), E = 0x40;
check(crc(s.subarray(0, 0x5E)) === (s[0x5E] | s[0x5F] << 8), 'the saved slot: ' + slot);
s.set([0, 1], E + 6);
s.set([11, 18, 2], E + 11);
s[E + 19] = 2;
const c = crc(s.subarray(0, 0x5E));
s.set([c & 255, c >> 8], 0x5E);
writeFileSync(FILE, ext);
r = new Emu(FILE);
await r.cmd('ping');
rows = await r.rows();
check(values(rows) === 'NO SUCH APP, WEATHER, MONITOR, LAMP, NONE, NONE, NONE', 'an older build\'s settings: ' + values(rows));

// the page: MENU, SYSTEM, BUTTON MAP; EXIT goes back to its row
await r.key('MENU');
for (let i = 0; i < 5; i++) await r.key('DOWN');
await r.key('MENU');                     // SYSTEM
for (let i = 0; i < 18; i++) await r.key('DOWN');   // BUTTON MAP is row 19 of SYSTEM, after RADIO NAME
await r.key('MENU');                     // BUTTON MAP
for (let i = 0; i < 3; i++) await r.key('DOWN');
await r.key('MENU');                     // LAMP PRESS: LAMP, one on
await r.key('UP');
await r.key('MENU');
rows = await r.rows();
check(values(rows) === 'NO SUCH APP, WEATHER, MONITOR, WATCH MODE, NONE, NONE, NONE' || rows[3].value === 'POWER', 'changed on the radio: ' + values(rows));
await r.key('EXIT');
await at(r, 'screen MENU', 'EXIT: SYSTEM');
await r.key('MENU');                     // on BUTTON MAP's row: in again, at its first row
await r.key('MENU');
await r.key('UP');
await r.key('MENU');
rows = await r.rows();
check(rows[0].value !== 'SPECTRUM' && rows[0].value !== 'NO SUCH APP' && rows[3].value !== 'LAMP', 'EXIT had gone back to its row: ' + values(rows));
for (let i = 0; i < 3; i++) { await at(r, 'screen MENU', 'EXIT ' + i); await r.key('EXIT'); }
await at(r, 'screen MAIN', 'three EXITs: the main screen');
r.end();

// an app numbered over 39 on a key (1.0.18): the settings have 6 bits for it, the whole byte is in MODE_REC
{
  const b = await buildExtra('calc');
  b.data[32] = 70;
  const HI = 'build/tmp/keys_hi.bin';
  r = new Emu(extImage([{ ...b, id: 0 }], HI));
  await r.cmd('ping');
  await r.home();
  await r.set('LAMP PRESS', 'CALC');
  await r.key('LAMP');
  await at(r, 'app CALC', 'CALC (number 70) on the flashlight key');
  await r.home();
  await r.save(HI);
  r.end();
  r = new Emu(HI);
  await r.cmd('ping');
  rows = await r.rows();
  check(rows[3].value === 'CALC', 'kept over power-off: ' + values(rows));
  await r.home();
  await r.key('LAMP');
  await at(r, 'app CALC', 'and it opens it');
  r.end();
}
console.log(bad ? bad + ' FAILED' : 'keys_emu: all passed');
process.exit(bad ? 1 : 0);
