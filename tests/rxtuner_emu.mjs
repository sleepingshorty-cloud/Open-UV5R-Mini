// node tests/rxtuner_emu.mjs [--lcd] [--dir build/fw] with ENABLE_DEBUGGING=1.
// By default build both editors from tools. Use --editors DIR to check an older pair.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdirSync, readFileSync } from 'node:fs';
import { lcdPng } from './lcd_png.mjs';
import { LineLink } from '../web/lib/remote.js';
import { readConf, readSection, readOptions, putSetting } from '../web/lib/settings.js';
import { buildCode, extImage } from './userbuild.mjs';
import { PYTHON, ISA } from './python.mjs';

const lcd = process.argv.includes('--lcd');
const file = lcd ? 'build/tmp/rxtuner-lcd-ext.bin' : 'build/tmp/rxtuner-ext.bin';
const dir = process.argv.includes('--dir') ? process.argv[process.argv.indexOf('--dir') + 1] : 'build/fw';
const editors = process.argv.includes('--editors') ? process.argv[process.argv.indexOf('--editors') + 1] : 'tools';
const app = await buildCode(readFileSync('build/rxtuner.c', 'utf8'));
assert.equal(app.name, 'RX TUNER');
console.log(app.name, app.data.length, 'bytes');
const apps = [app];
for (const [fileName, title] of [['miceq', 'MIC EQ'], ['rxeq', 'RX EQ']]) {
  const built = await buildCode(readFileSync(editors + '/' + fileName + '.c', 'utf8'));
  assert.equal(built.name, title);
  apps.push(built);
}
extImage(apps, file, null, true);
mkdirSync('build/ui', { recursive: true });

class Emu extends LineLink {
  constructor() {
    super();
    this.log = [];
    this.p = spawn(PYTHON, ['emu/boot_chain.py', '--isa', ISA, '--dir', dir,
      '--serve', '--voice-chip', process.argv.includes('--4819') ? '4819' : '4829', '--calib', '--tones', lcd ? '--lcd' : '--texts', '--ext', file],
      { stdio: ['pipe', 'pipe', 'inherit'] });
    createInterface({ input: this.p.stdout }).on('line', l => {
      assert(!l.includes('EXT WRITE OUTSIDE'), l);
      if (l.startsWith('#lcd ')) {
        const px = l.split(' ')[2];
        if (px !== 'same') this.pixels = px;
      } else if (l.startsWith('#text ') || l.startsWith('#voice ') || l.startsWith('#tone ')) this.log.push(l);
      else if (l !== '.' && l[0] !== '#') this.gotText(l + '\n');
    });
  }
  async write(b) { this.p.stdin.write(new TextDecoder().decode(b).replace(/\r\n/, '\n') + '\n\n'); }
  cmd(c) { return super.cmd(c, 60000); }
  async state() { return (await this.cmd('state'))[0]; }
  async up() { return Number(/up_ms (\d+)/.exec(await this.state())[1]); }
  async idle(ms) {
    const t = await this.up();
    while (await this.up() - t < ms)
      for (let i = 0; i < 10; i++) await this.cmd('ping');
  }
  async key(k) { await this.cmd('key ' + k + ' 70'); await this.idle(240); }
  async open(name) {
    const section = (await readConf(this)).sections.find(s => s.name === 'BUTTON MAP');
    const row = (await readSection(this, section.id)).find(x => x.name === 'LAMP PRESS');
    const opts = await readOptions(this, row);
    assert(opts.includes(name));
    await putSetting(this, row.id, opts.indexOf(name));
    await this.idle(1050);
    await this.key('LAMP');
    const s = await this.state();
    console.log(s);
    assert(s.includes('app ' + name.replace(' ', '_')));
  }
  async shot(name) {
    if (!lcd) return;
    this.p.stdin.write('LCD\n');
    await this.cmd('ping');
    assert.equal(this.pixels.length, 65536);
    lcdPng('build/ui/rxtuner_' + name + '.png', this.pixels);
  }
  async reg(n) {
    const line = (await this.cmd('bk ' + n))[0];
    assert.match(line, /=([0-9a-f]{4})/i);
    return parseInt(line.split('=')[1], 16);
  }
  async audio() {
    const out = {};
    for (const n of ['13','28','29','2b','31','43','44','45','48','54','55','73','74','75','78','7d','7e'])
      out[n] = await this.reg(n);
    return out;
  }
  async ptt(side, cmp) {
    this.log = [];
    this.p.stdin.write('PTT ' + side + ' 600\n');
    await this.idle(1200);
    assert.match(this.log.join('\n'), /#tone \d+ 30 C1FE/i);
    assert.match(await this.state(), / RX /);
    const line = this.log.find(l => l.startsWith('#voice '));
    console.log(side, line);
    assert(line);
    if (cmp) cmp(Object.fromEntries(line.substring(7).split(' ').map(item => {
      const [k,v] = item.split('='); return [k, parseInt(v,16)];
    })));
  }
  stop() { this.p.kill(); }
}

let r = new Emu();
try {
  await r.cmd('ping');
  const initial = await r.audio();
  await r.open('RX TUNER');
  await r.shot('original');
  await r.key('2');
  await r.shot('dx');
  assert.equal((await r.reg('43') >> 9) & 7, 1);
  assert.equal(await r.reg('78'), initial['78'] - 0x404);
  await r.key('3');
  assert.equal(await r.reg('13') & 1023, 0x39e);
  assert.equal(await r.reg('7e') >> 12, 11);
  await r.shot('city');
  await r.key('4');
  await r.shot('narrow');
  assert.equal(await r.reg('43') >> 12, 2);
  assert.equal(await r.reg('7e'), initial['7e']);
  await r.key('1');
  assert.deepEqual(await r.audio(), initial);
  await r.key('2');
  await r.key('0');
  await r.key('7');
  await r.key('DOWN');
  await r.shot('gain');
  await r.key('MENU');
  await r.shot('saved');
  const tuned = await r.audio();
  assert.equal(tuned['13'] & 1023, 0x3be);
  assert.equal(tuned['7e'] >> 12, 11);
  await r.key('1'); // unsaved preview
  await r.key('EXIT');
  assert.deepEqual(await r.audio(), tuned);
  console.log('Saved custom tuning restored after unsaved preview');
  await r.open('MIC EQ');
  await r.key('2');
  await r.shot('mic_clear');
  await r.key('3');
  await r.shot('mic_punch');
  await r.key('MENU');
  await r.key('EXIT');
  await r.open('RX EQ');
  await r.key('3');
  await r.shot('rx_soft');
  await r.key('9');
  await r.key('UP');
  await r.key('MENU');
  await r.key('EXIT');
  const receive = await r.audio();
  assert.equal(receive['48'], initial['48'] - 32);
  assert.equal(receive['54'], 0x8f90);
  assert.equal(receive['75'], 0xfa02);
  assert.equal(receive['28'] >> 14, 1);
  assert.equal(receive['29'] >> 14, 0);
  r.p.stdin.write('EXT ' + file + '\n');
  await r.cmd('ping');
  r.stop();
  r = new Emu();
  await r.cmd('ping');
  assert.match(await r.state(), /screen MAIN/);
  assert.deepEqual(await r.audio(), receive);
  console.log('Booted with saved settings before opening any app');
  // The saved DX trim moves AUTO thresholds. A manual level must stay absolute.
  const sections = (await readConf(r)).sections;
  const rows = async name => readSection(r, sections.find(s => s.name === name).id);
  const level = (await rows('CHANNEL')).find(s => s.name === 'SQUELCH').value;
  const sql = (await rows('SQL LEVELS')).find(s => s.name === 'SQL ' + level);
  assert.equal(sql.value, 'AUTO');
  assert.equal((await putSetting(r, sql.id, 27)).value, '-117.0 DBM');
  assert.equal(await r.reg('78'), 0x5650); // -117 / -120 dBm, no extra -2 dB
  await putSetting(r, sql.id, 0);
  assert.deepEqual(await r.audio(), receive);
  console.log('Manual squelch overrides RX TUNER trim until AUTO is restored');
  await r.idle(1100); // let both contacts remain up past the boot interlock
  const checkTx = tx => {
    for (const reg of ['13','43','7e']) assert.equal(tx[reg], initial[reg], reg);
    assert.equal(tx['44'], 0x91c1);
    assert.equal(tx['74'], 0xdf22);
    assert.equal(tx['29'] >> 14, 1);
    assert.equal(tx['28'] >> 14, 0);
    assert.equal(tx['7d'] & 31, 20);
  };
  for (const side of ['a','b']) {
    await r.ptt(side, checkTx);
    assert.deepEqual(await r.audio(), receive);
  }
  const frequency = s => /freq (\S+)/.exec(s)[1];
  const before = frequency(await r.state());
  await r.key('UP');
  r.p.stdin.write('RX 1\n');
  await r.idle(450);
  assert.notEqual(frequency(await r.state()), before);
  assert.deepEqual(await r.audio(), receive);
  r.p.stdin.write('RX 0\n');
  await r.idle(450);
  await r.open('RX EQ');
  assert.equal(await r.reg('48'), receive['48']); // no double trim
  await r.key('1');
  await r.key('MENU');
  await r.key('EXIT');
  await r.open('MIC EQ');
  await r.key('1');
  await r.key('MENU');
  await r.key('EXIT');
  await r.open('RX TUNER');
  await r.key('1');
  await r.key('MENU');
  await r.key('EXIT');
  assert.deepEqual(await r.audio(), initial);
  console.log('Both PTT keys, retune, preview and ORIGINAL restore passed');
} finally { r.stop(); }
