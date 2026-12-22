// node tests/txlight_sql_emu.mjs [--dir build/fw] [--lcd]. Needs ENABLE_DEBUGGING=1.
// Only boot_chain.py. Read the actual PB7 output and timer, not the UI flag.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { lcdPng } from './lcd_png.mjs';
import { LineLink } from '../web/lib/remote.js';
import { readConf, readSection, readOptions, putSetting } from '../web/lib/settings.js';
import { PYTHON, ISA } from './python.mjs';

const dir = process.argv.includes('--dir') ? process.argv[process.argv.indexOf('--dir') + 1] : 'build/fw';
const lcd = process.argv.includes('--lcd');
const file = 'build/tmp/txlight-sql' + (lcd ? '-lcd' : '') + '.bin';
mkdirSync('build/tmp', { recursive: true });

class Radio extends LineLink {
  constructor(saved = false) {
    super();
    this.p = spawn(PYTHON, ['emu/boot_chain.py', '--isa', ISA, '--dir', dir, '--serve', '--pins',
      '--calib', '--voice-chip', '4829', ...(saved ? ['--ext', file] : []), ...(lcd ? ['--lcd'] : [])],
      { stdio: ['pipe', 'pipe', 'inherit'] });
    createInterface({ input: this.p.stdout }).on('line', l => {
      assert(!l.includes('EXT WRITE OUTSIDE'), l);
      if (l.startsWith('#voice ')) this.sent = true;
      if (l.startsWith('#ptt-light ')) this.held = l.split(' ').slice(1).map(x => parseInt(x, 16));
      if (l.startsWith('#lcd ') && !l.endsWith(' same')) this.pic = l.split(' ')[2];
      if (l !== '.' && l[0] !== '#') this.gotText(l + '\n');
    });
  }
  async write(b) { this.p.stdin.write(new TextDecoder().decode(b).replace(/\r\n/g, '\n') + '\n\n'); }
  cmd(c) { return super.cmd(c, 120000); }
  async state() { return (await this.cmd('state'))[0]; }
  async up() { return Number(/up_ms (\d+)/.exec(await this.state())[1]); }
  async wait(ms) {
    const end = await this.up() + ms;
    while (await this.up() < end) for (let i = 0; i < 6; i++) await this.cmd('ping');
  }
  async key(k) { await this.cmd('key ' + k + ' 70'); await this.wait(210); }
  async rows() {
    this.settings = {};
    for (const s of (await readConf(this)).sections)
      if (['TRANSMIT','SYSTEM','SQL LEVELS','CHANNEL'].includes(s.name))
        for (const row of await readSection(this, s.id)) this.settings[row.name] = row;
    return this.settings;
  }
  async set(name, value) { return (await putSetting(this, this.settings[name].id, value)).value; }
  async sql() { return parseInt((await this.cmd('bk 78'))[0].split('=')[1], 16); }
  async word(a) { return parseInt((await this.cmd('r ' + a))[0].split(':')[1], 16); }
  async light() {
    if (await this.word('1e0400') & 1) {
      assert.equal((await this.word('1e511c') >> 8) & 15, 2);
      return (await this.word('1e040c')) / 150;
    }
    return await this.word('1e5040') & 128 ? 100 : 0;
  }
  async transmit(side, level, after, duration = 600, allowed = true) {
    this.sent = false;
    this.held = null;
    this.p.stdin.write('PTT ' + side + ' ' + duration + '\n');
    await this.wait(duration + 550);
    assert.equal(this.sent, allowed);
    const [pb, con, ticks, mux] = this.held;
    if (con & 1) assert.equal((mux >> 8) & 15, 2);
    assert.equal(con & 1 ? ticks / 150 : pb & 128 ? 100 : 0, level);
    assert.match(await this.state(), / RX /);
    assert.equal(await this.light(), after);
    console.log(side, 'while held', level, 'released', after, 'TX', allowed);
  }
  async shot(name) {
    if (!lcd) return;
    this.p.stdin.write('LCD\n');
    await this.cmd('ping');
    assert.equal(this.pic.length, 65536);
    mkdirSync('build/ui', { recursive: true });
    lcdPng('build/ui/' + name + '.png', this.pic);
  }
  stop() { this.p.kill(); }
}

let r = new Radio();
try {
  const rows = await r.rows();
  assert.equal(rows['TX LIGHT'].value, 'NORMAL');
  assert.equal(rows['SQL GAP'].value, '3.0 DB');
  for (let i = 1; i <= 9; i++) assert.equal(rows['SQL ' + i].value, 'AUTO');
  const choices = await readOptions(r, rows['SQL 3']);
  assert.equal(choices.length, 112);
  assert.deepEqual(choices.slice(17, 20), ['-122.0 DBM','-121.5 DBM','-121.0 DBM']);
  await r.set('BEEP', 0);
  await r.set('SQUELCH', 3);
  const original = await r.sql();
  await r.set('SQL 2', 17);
  assert.equal(await r.sql(), original);
  assert.equal(await r.set('SQL 3', 37), '-112.0 DBM');
  assert.equal(await r.sql(), 0x605a);
  await r.set('SQL GAP', 2);
  assert.equal(await r.sql(), 0x605d);
  await r.set('SQL 3', 0);
  assert.equal(await r.sql(), original);
  await r.set('SQL 3', 17);
  await r.set('SQUELCH', 0);
  await r.wait(150);
  assert(await r.word('1e5040') & 512, 'open squelch lights the RX LED');
  await r.set('SQUELCH', 3);
  assert.equal(await r.sql(), 0x4c49);
  console.log('Auto, independent levels, gap and open squelch OK');

  // Use the physical menu layout, including numeric shortcuts and EXIT to CHANNEL.
  for (const k of ['MENU','1','5','MENU','MENU','UP']) await r.key(k);
  assert.equal(await r.sql(), 0x4d4a);
  await r.key('0');
  assert.equal(await r.sql(), original);
  await r.key('1');
  assert.equal(await r.sql(), 0x4c49);
  await r.key('3');
  assert.equal(await r.sql(), 0x605d);
  await r.key('2');
  assert.equal(await r.sql(), 0x5653);
  await r.shot('sql_edit');
  await r.key('MENU');
  if (lcd) {
    for (let i = 0; i < 3; i++) await r.key('UP');
    await r.shot('sql_gap');
  }
  await r.key('EXIT');
  await r.shot('sql_parent');
  for (const k of ['1','1']) await r.key(k);
  await r.shot('sql_custom');
  for (const k of ['EXIT','EXIT']) await r.key(k);
  assert.match(await r.state(), /screen MAIN/);
  await r.set('BACKLIGHT', 0);
  await r.set('BRIGHTNESS', 0);
  await r.wait(1100);
  for (const [k,pct] of [100, 50, 25, 10, 0].entries()) {
    await r.set('TX LIGHT', k);
    await r.transmit('a', pct, 100);
  }
  await r.set('TX LIGHT', 1);
  await r.set('BRIGHTNESS', 3);
  await r.transmit('b', 10, 10);
  await r.set('TX LIGHT', 4);
  await r.transmit('b', 0, 10);
  await r.set('FREQUENCY', '150.000');
  await r.transmit('a', 10, 10, 600, false);
  await r.set('FREQUENCY', '145.520');
  await r.set('BACKLIGHT', 1);
  await r.transmit('a', 0, 0, 6050);
  console.log('TX ceilings, OFF, PTT-A/B and timeout OK');
  await r.set('BACKLIGHT', 0);
  if (lcd) {
    await r.key('MENU');
    // TX LIGHT is last in TRANSMIT. Earlier sections can gain rows.
    const menu = (await r.cmd('screen')).join('|');
    const last = /TRANSMIT\s+\d+-(\d+)/.exec(menu);
    assert(last, menu);
    for (const digit of last[1]) await r.key(digit);
    assert.match((await r.cmd('screen')).join('|'), new RegExp(last[1] + ' +TX LIGHT'));
    await r.shot('tx_light');
    for (const k of ['EXIT','EXIT']) await r.key(k);
  }
  await r.wait(1500);  // let the settings save even without the LCD keys
  r.p.stdin.write('EXT ' + file + '\n');
  await r.cmd('ping');
  r.stop();

  r = new Radio(true);
  const kept = await r.rows();
  assert.equal(kept['TX LIGHT'].value, 'OFF');
  assert.equal(kept['SQL 2'].value, '-122.0 DBM');
  assert.equal(kept['SQL 3'].value, '-117.0 DBM');
  assert.equal(kept['SQL GAP'].value, '1.5 DB');
  assert.equal(await r.sql(), 0x5653);
  await r.wait(1100);
  await r.transmit('a', 0, 10);
  r.stop();

  const ext = readFileSync(file);
  ext[0xa960 + 5] ^= 1;
  ext[0xa900 + 29] = 255;
  writeFileSync(file, ext);
  r = new Radio(true);
  const fallback = await r.rows();
  assert.equal(fallback['TX LIGHT'].value, 'NORMAL');
  assert.equal(fallback['SQL 3'].value, 'AUTO');
  assert.equal(await r.sql(), original);
  console.log('Saved levels, TX LIGHT and corrupt-record fallback OK');
} finally { r.stop(); }
