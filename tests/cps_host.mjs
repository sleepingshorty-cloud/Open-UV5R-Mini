// The CPS data code (web/lib/cps.js) against the radio's own layouts and a fake cable that speaks
// src/app/program.c's protocol: round trips, CSV, only changed blocks written, and the addresses never touched.
// The page lends the CPS the cable's raw bytes (web/lib/remote.js): that link is tested here too.
//
//   node tests/cps_host.mjs

import assert from 'node:assert/strict';
import * as Cps from '../web/lib/cps.js';
import { LineLink } from '../web/lib/remote.js';

let passed = 0, failed = 0;
function test(name, fn) {
  try {
    const r = fn();
    if (r && typeof r.then === 'function') throw new Error('a test returned a promise: use atest');
    passed++;
    console.log('  ok   ' + name);
  } catch (e) {
    failed++;
    console.log('  FAIL ' + name + ': ' + e.message);
  }
}
async function atest(name, fn) {
  try { await fn(); passed++; console.log('  ok   ' + name); }
  catch (e) { failed++; console.log('  FAIL ' + name + ': ' + e.message); }
}

const KEY = [0x43, 0x4F, 0x20, 0x37];
function crypt(bytes) {
  const out = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    const k = KEY[i & 3], b = bytes[i];
    out[i] = k !== 0x20 && b !== 0 && b !== 0xFF && b !== k && b !== (~k & 0xFF) ? b ^ k : b;
  }
  return out;
}

// A radio's external flash with the programming protocol in front of it. 0xF000 holds a pattern that must survive.
const UNCAL = 0x5A;
class FakeRadio {
  constructor(longNames = false) {
    this.mem = new Uint8Array(0x10000).fill(0xFF);
    this.mem.fill(UNCAL, 0xF000, 0x10000);
    this.longNames = longNames;
    if (longNames) this.mem.set([85,73,78,49], 0x9044);
    this.in = new Uint8Array(0);
    this.out = new Uint8Array(0);
    this.writes = [];
    this.ended = false;
    this.hello = false;
  }
  async read(ms) {
    if (!this.out.length && ms > 0) await new Promise(r => setTimeout(r, Math.min(ms, 5)));
    const b = this.out;
    this.out = new Uint8Array(0);
    return b;
  }
  async write(bytes) {
    const b = new Uint8Array(this.in.length + bytes.length);
    b.set(this.in); b.set(bytes, this.in.length); this.in = b;
    this.step();
  }
  reply(bytes) {
    const b = new Uint8Array(this.out.length + bytes.length);
    b.set(this.out); b.set(bytes, this.out.length); this.out = b;
  }
  step() {
    for (;;) {
      const b = this.in;
      if (!b.length) return;
      const text = new TextDecoder().decode(b.subarray(0, Math.min(16, b.length)));
      if (!this.hello && text.startsWith('PROGRAMCOLORPROU'.slice(0, Math.min(16, b.length)))) {
        if (b.length < 16) return;
        this.in = b.subarray(16);
        this.hello = true;
        this.reply(new Uint8Array([0x06]));
        continue;
      }
      const cmd = b[0];
      if (cmd === 0x45) { this.in = b.subarray(1); this.ended = true; this.hello = false; continue; }
      if (cmd !== 0x52 && cmd !== 0x57) { this.in = b.subarray(1); continue; }
      if (b.length < 4) return;
      const addr = (b[1] << 8) | b[2], len = b[3];
      if (addr + len > 0x10000 || len > 0x80) throw new Error('the page asked for 0x' + addr.toString(16) + '+' + len);
      if (cmd === 0x52) {
        this.in = b.subarray(4);
        const out = new Uint8Array(4 + len);
        out.set([0x52, b[1], b[2], len]);
        out.set(crypt(this.mem.subarray(addr, addr + len)), 4);
        this.reply(out);
      } else {
        if (b.length < 4 + len) return;
        const inZones = addr >= 0xC000 && addr + len <= 0xD000;
        if (addr >= 0xB000 && !inZones && !(this.longNames && addr >= 0xD000 && addr + len <= 0xF000)) throw new Error('the page wrote 0x' + addr.toString(16) + ', which it may never touch');
        if (addr === 0xC000) this.mem.fill(0xFF, 0xC000, 0xD000);   // a write here empties the sector (program.c)
        this.in = b.subarray(4 + len);
        this.mem.set(crypt(b.subarray(4, 4 + len)), addr);
        this.writes.push({ addr, len });
        this.reply(new Uint8Array([0x06]));
      }
    }
  }
}

function memoryCodeplug() {
  const cp = Cps.blankCodeplug();
  const put = (slot, over) => Cps.setChannel(cp, slot, Cps.newChannel({
    rx: 14550000, tx: 14550000, name: 'TEST ' + (slot + 1), scan: true, hasExt: false, ...over,
  }));
  put(0, { rx: 14652000, tx: 14652000, name: 'CALL 2M' });
  put(1, { rx: 46256250, tx: 0, name: 'FRS 1', narrow: true });
  put(2, { rx: 43350000, tx: 43410000, name: 'RPT', rxTone: 885, txTone: 885 });
  cp.vfo.set(Cps.encodeVfo(cp.vfo.subarray(0, 32), {
    freq: 14550000, offset: 600000, shift: 1, rxTone: 0, txTone: 0, power: 0, narrow: false, step: 4, squelch: 3,
  }), 0);
  cp.vfo.set(Cps.encodeVfo(cp.vfo.subarray(32, 64), {
    freq: 43350000, offset: 0, shift: 0, rxTone: 0, txTone: 0, power: 1, narrow: true, step: 6, squelch: 5,
  }), 32);
  cp.settings[0x00] = 4;
  cp.settings[0x03] = 2;
  cp.dtmf.set(Cps.encodeAni({ id: '12345', pttUp: true, pttDown: false, codeTime: 1, gapTime: 2, separator: 3,
    group: 4, up: '12345', down: '99' }, cp.dtmf), 0);
  return cp;
}

/* -------------------------------------------------------------------------------------------------------- bytes */
console.log('bytes');
test('BCD frequency round trip', () => {
  const b = new Uint8Array(4);
  for (const f of [14550000, 46256250, 16240000, 99999999, 1800000]) {
    Cps.putBcdFreq(b, 0, f);
    assert.equal(Cps.bcdFreq(b), f);
  }
  assert.equal([...b].length, 4);
});
test('BCD rejects a nibble that is not a digit', () => {
  assert.equal(Cps.bcdFreq(new Uint8Array([0x1A, 0, 0, 0])), -1);
});
test('frequency text keeps 3 to 5 decimals', () => {
  assert.equal(Cps.freqText(14550000), '145.500');
  assert.equal(Cps.freqText(46256250), '462.5625');
  assert.equal(Cps.freqText(16240000), '162.400');
  assert.equal(Cps.freqText(0), '');
});
test('frequency text parses back', () => {
  for (const f of [14550000, 46256250, 16240000, 99999999]) assert.equal(Cps.parseFreq(Cps.freqText(f)), f);
  assert.equal(Cps.parseFreq('145,5'), 14550000);
  assert.equal(Cps.parseFreq(''), 0);
  assert.equal(Cps.parseFreq('nonsense'), -1);
});

/* -------------------------------------------------------------------------------------------------------- tones */
console.log('tones');
test('CTCSS and DCS as src/radio/tones.c keeps them', () => {
  assert.equal(Cps.CTCSS.length, 51);
  assert.equal(Cps.DCS.length, 105);
  assert.equal(Cps.CTCSS[9], 885);
  assert.equal(Cps.toneText(885), '88.5');
  assert.equal(Cps.toneText(0), 'Off');
  assert.equal(Cps.toneText(1), 'D023N');
  assert.equal(Cps.toneText(1 + Cps.DCS.length), 'D023I');
  assert.equal(Cps.toneCode(1), 19);
  assert.equal(Cps.toneCode(1 + Cps.DCS.length), 19);
});
test('every tone the page offers the radio has', () => {
  const opts = Cps.toneOptions();
  assert.equal(opts.length, 1 + Cps.CTCSS.length + 2 * Cps.DCS.length);
  for (const o of opts.slice(1)) assert.notEqual(Cps.toneKind(o.value), Cps.TONE_NONE, 'tone ' + o.value);
});
test('a tone the radio does not have normalises to none', () => {
  assert.equal(Cps.toneNormalise(500), 0);
  assert.equal(Cps.toneNormalise(0xFFFF), 0);
  assert.equal(Cps.toneNormalise(885), 885);
});

/* ----------------------------------------------------------------------------------------------------- channels */
console.log('channels');
test('a channel record survives decode, encode and decode', () => {
  const rec = Cps.encodeChannel(Cps.newChannel({
    rx: 43350000, tx: 43410000, rxTone: 885, txTone: 1, lowPower: true, pttId: 3, narrow: true, scan: true,
    name: 'RPT 70', hasExt: false,
  }), null);
  const ch = Cps.decodeChannel(rec);
  assert.equal(ch.rx, 43350000);
  assert.equal(ch.tx, 43410000);
  assert.equal(ch.rxTone, 885);
  assert.equal(ch.txTone, 1);
  assert.equal(ch.lowPower, true);
  assert.equal(ch.pttId, 3);
  assert.equal(ch.narrow, true);
  assert.equal(ch.scan, true);
  assert.equal(ch.name, 'RPT 70');
  assert.equal(ch.hasExt, false);
  const again = Cps.encodeChannel(ch, rec);
  assert.deepEqual([...again], [...rec]);
});
test('a receive-only channel is TX FF FF FF FF', () => {
  const rec = Cps.encodeChannel(Cps.newChannel({ rx: 16240000, tx: 0, name: 'WX1' }), null);
  assert.deepEqual([...rec.subarray(4, 8)], [0xFF, 0xFF, 0xFF, 0xFF]);
  assert.equal(Cps.decodeChannel(rec).tx, 0);
});
test('bytes the page does not model are kept', () => {
  const old = new Uint8Array(32).fill(0);
  old[0] = 0x45; old[1] = 0x51; old[2] = 0x00; old[3] = 0x00;   // 145.50000
  old[4] = 0x45; old[5] = 0x51; old[6] = 0x00; old[7] = 0x00;
  old[12] = 0x07;            // signal code
  old[13] = 0xFC;            // PTT ID bits above the two the page keeps
  old[14] = 0x80;            // a bit above the power
  old[15] = 0x03;            // bits beside narrow and scan
  old.fill(0x77, 16, 20);    // our own bytes, with no check byte: not ours
  const ch = Cps.decodeChannel(old);
  assert.equal(ch.hasExt, false);
  const rec = Cps.encodeChannel(ch, old);
  assert.equal(rec[12], 0x07);
  assert.equal(rec[13], 0xFC);
  assert.equal(rec[14], 0x80);
  assert.equal(rec[15], 0x03);
  assert.deepEqual([...rec.subarray(16, 20)], [0x77, 0x77, 0x77, 0x77], 'bytes 16-19 kept when not edited');
});
test('our own bytes 16-19 are read and written with the check byte', () => {
  const rec = Cps.encodeChannel(Cps.newChannel({ rx: 14550000, name: 'X', hasExt: true, mode: 3, mod: 2, step: 5, squelch: 7 }), null);
  const ch = Cps.decodeChannel(rec);
  assert.equal(ch.hasExt, true);
  assert.equal(ch.mode, 3);
  assert.equal(ch.mod, 2);
  assert.equal(ch.step, 5);
  assert.equal(ch.squelch, 7);
  assert.equal(rec[19], (0x5A ^ ((rec[16] + rec[17] + rec[18]) & 0xFF)) & 0xFF);
});
test('the channel TX slot survives unrelated edits and clears on a new TX frequency', () => {
  const rec = Cps.encodeChannel(Cps.newChannel({ rx: 43902500, tx: 43142500, hasExt: true, lowPower: true }), null);
  rec[18] = 0xA3;
  rec[19] = 0x5A ^ ((rec[16] + rec[17] + rec[18]) & 255);
  const ch = Cps.decodeChannel(rec);
  assert.equal(Cps.encodeChannel({ ...ch, squelch: 6 }, rec)[18], 0xA6);
  assert.equal(Cps.encodeChannel({ ...ch, tx: 43500000 }, rec)[18], 3);
  assert.equal(Cps.encodeChannel({ ...ch, lowPower: false }, rec)[18], 3);
  const replaced = Cps.encodeChannel({ ...ch, hasExt: false, tx: 43500000 }, rec);
  assert.equal(replaced[18], 3);
  assert.ok(Cps.decodeChannel(replaced).hasExt);
  rec[18] = 0xF3;
  rec[19] = 0x5A ^ ((rec[16] + rec[17] + rec[18]) & 255);
  assert.equal(Cps.encodeChannel({ ...ch, squelch: 6 }, rec)[18], 0xF6);
  assert.equal(Cps.encodeChannel({ ...ch, tx: 43500000 }, rec)[18], 3);
});
test('a name ends at 12 characters and pads with zero', () => {
  const rec = Cps.encodeChannel(Cps.newChannel({ rx: 14550000, name: 'ABCDEFGHIJKL' }), null);
  assert.equal(Cps.decodeChannel(rec).name, 'ABCDEFGHIJKL');
  assert.equal(rec[31], 0x4C);
  const short = Cps.encodeChannel(Cps.newChannel({ rx: 14550000, name: 'AB' }), null);
  assert.equal(short[22], 0);
  assert.equal(short[23], 0);
});
test('an empty slot decodes to nothing', () => {
  assert.equal(Cps.decodeChannel(new Uint8Array(32).fill(0xFF)), null);
  assert.equal(Cps.decodeChannel(Cps.encodeChannel(Cps.newChannel({ rx: 0 }), null)), null);
});

/* ----------------------------------------------------------------------------------------------------- settings */
console.log('settings');
test('the settings table names the bytes src/app/app.c has', () => {
  const byOff = new Map(Cps.SETTINGS.map(s => [s.off, s]));
  assert.equal(byOff.get(0x03).options.length, 9);         // BACKLIGHT, L_BACKLIGHT (stock's 5, then 30 s to 5 min)
  assert.equal(byOff.get(0x05).options.length, 13);        // TX TIMEOUT, 13 values
  assert.equal(byOff.get(0x0A).options.length, 3);         // SCAN MODE, L_SCANMODE
  assert.equal(byOff.get(0x15).options.length, 11);        // RPT TAIL, 11 values
  assert.equal(byOff.get(0x21).options.length, 11);        // MENU EXIT, L_MENU_EXIT
  assert.equal(byOff.get(0x02).options.length, 9);         // VOX LEVEL, 1..9
  assert.equal(byOff.get(0x20).options.length, 16);        // VOX DELAY, 500..2000 ms
  assert.equal(byOff.get(0x39).options.length, 8);         // DTMF HOLD, 3..10 s
});
test('display menu order preserves stock byte meanings and stays within 0..2', () => {
  for (const off of [0x0D, 0x0E]) {
    const def = Cps.SETTINGS.find(x => x.off === off), cp = Cps.blankCodeplug();
    assert.deepEqual(def.options, ['Name', 'Freq', 'CH #']);
    assert.deepEqual(def.order.map(i => def.options[i]), ['Name', 'CH #', 'Freq']);
    for (const value of def.order) {
      cp.settings.fill(0xEE);
      Cps.setSetting(cp, def, value);
      assert.equal(cp.settings[off], value);
      assert.equal(Cps.settingText(def, cp.settings[off]), ['Name', 'Freq', 'CH #'][value]);
      for (let i = 0; i < cp.settings.length; i++) if (i !== off) assert.equal(cp.settings[i], 0xEE);
    }
  }
});

test('a setting reads and writes its byte only', () => {
  const cp = Cps.blankCodeplug();
  cp.settings.fill(0xEE);
  const def = Cps.SETTINGS.find(s => s.off === 0x0A);
  Cps.setSetting(cp, def, 2);
  assert.equal(cp.settings[0x0A], 2);
  for (let i = 0; i < cp.settings.length; i++) if (i !== 0x0A) assert.equal(cp.settings[i], 0xEE, 'byte ' + i);
  assert.equal(Cps.settingText(def, 2), 'Search');
  assert.equal(Cps.settingText(def, 9), 'Unknown (9)');
});

/* ---------------------------------------------------------------------------------------------------- DTMF/ANI */
console.log('DTMF and ANI');
test('the ANI block survives a round trip and keeps the byte it does not model', () => {
  const buf = new Uint8Array(Cps.AREAS.dtmf.len).fill(0xFF);
  buf[5] = 0x42;
  const ani = { id: '12345', pttUp: true, pttDown: true, codeTime: 2, gapTime: 4, separator: 5, group: 6,
    up: '12345ABCD*#', down: '99#' };
  const out = Cps.encodeAni(ani, buf);
  const back = Cps.decodeAni(out);
  assert.deepEqual(back, ani);
  assert.deepEqual([...out.subarray(0, 5)], [1, 2, 3, 4, 5], 'the ID is DTMF codes, as the two lists are');
  assert.equal(back.up, '12345ABCD*#');
  assert.equal(out[5], 0x42, 'byte 5 is not traced: kept');
});
test('the code lists are at 0xA180 and 0xA190 as 0-15, 0xFF ending', () => {
  const buf = new Uint8Array(Cps.AREAS.dtmf.len).fill(0xFF);
  const out = Cps.encodeAni({ ...Cps.decodeAni(buf), up: '0A*', down: '#' }, buf);
  assert.deepEqual([...out.subarray(0x180, 0x184)], [0, 10, 14, 0xFF]);
  assert.deepEqual([...out.subarray(0x190, 0x192)], [15, 0xFF], "'#' is 15");
});

/* -------------------------------------------------------------------------------------------------------- VFOs */
console.log('VFOs');
test('a VFO record survives decode, encode and decode', () => {
  const rec = new Uint8Array(32);
  const v = { freq: 43350000, offset: 1600000, shift: -1, rxTone: 885, txTone: 0, power: 1, narrow: true, step: 6, squelch: 5 };
  const enc = Cps.encodeVfo(rec, v);
  const back = Cps.decodeVfo(enc);
  assert.deepEqual(back, v);
  assert.deepEqual([...enc.subarray(0, 3)], [4, 3, 3], 'the frequency is one decimal digit a byte');
});
test('byte 18 follows src/store/settings.c: kept on the same frequency, 4 on airband', () => {
  const rec = new Uint8Array(32);
  rec[18] = 0x11;
  const same = Cps.decodeVfo(Cps.encodeVfo(rec, { freq: 14550000, offset: 0, shift: 0, rxTone: 0, txTone: 0, power: 0, narrow: false, step: 4, squelch: 0xFF }));
  assert.equal(same.freq, 14550000);
  const move = Cps.encodeVfo(rec, { freq: 11800000, offset: 0, shift: 0, rxTone: 0, txTone: 0, power: 0, narrow: false, step: 4, squelch: 0xFF });
  assert.equal(move[18], 4, 'airband');
});

/* ---------------------------------------------------------------------------------------------------------- CSV */
console.log('CSV');
test('a CHIRP CSV in and out keeps the channels', () => {
  const cp = memoryCodeplug();
  const text = Cps.csvFromCodeplug(cp);
  const head = text.split('\r\n')[0];
  assert.equal(head, Cps.CSV_HEAD.join(','));
  const rows = Cps.channelsFromCsv(text);
  assert.equal(rows.length, 3);
  const back = Cps.blankCodeplug();
  Cps.applyCsv(back, rows);
  for (const slot of [0, 1, 2]) {
    const a = Cps.getChannel(cp, slot), b = Cps.getChannel(back, slot);
    assert.equal(b.rx, a.rx, 'rx of ' + slot);
    assert.equal(b.tx, a.tx, 'tx of ' + slot);
    assert.equal(b.name, a.name, 'name of ' + slot);
    assert.equal(b.rxTone, a.rxTone, 'rx tone of ' + slot);
    assert.equal(b.txTone, a.txTone, 'tx tone of ' + slot);
    assert.equal(b.narrow, a.narrow, 'bandwidth of ' + slot);
  }
});
test('CSV tones: Tone is TX only, TSQL both, TSQL-R send, DTCS a code', () => {
  const text = 'Location,Name,Frequency,Duplex,Offset,Tone,rToneFreq,cToneFreq,DtcsCode,DtcsPolarity,Mode,TStep,Skip,Comment,URCALL,RPT1CALL,RPT2CALL,DVCODE\r\n'
    + '1,ONE,145.500000,,0.000000,Tone,88.5,100.0,,NN,FM,5.00,,,,\r\n'
    + '2,TWO,145.600000,,0.000000,TSQL,88.5,77.0,,NN,NFM,5.00,,,,\r\n'
    + '3,THREE,145.700000,-,0.600000,TSQL-R,71.9,88.5,,NN,FM,5.00,,,,\r\n'
    + '4,FOUR,433.500000,,0.000000,DTCS,88.5,88.5,023,NR,FM,5.00,S,,,,\r\n';
  const rows = Cps.channelsFromCsv(text);
  assert.equal(rows[0].ch.txTone, 885, 'Tone sends rToneFreq');
  assert.equal(rows[0].ch.rxTone, 0);
  assert.equal(rows[1].ch.rxTone, 770, 'TSQL is cToneFreq both ways');
  assert.equal(rows[1].ch.txTone, 770);
  assert.equal(rows[1].ch.narrow, true);
  assert.equal(rows[2].ch.txTone, 885);
  assert.equal(rows[2].ch.rxTone, 0);
  assert.equal(rows[2].ch.tx, 14570000 - 60000);
  assert.equal(rows[3].ch.txTone, 1, 'polarity: send first');
  assert.equal(rows[3].ch.rxTone, 1 + Cps.DCS.length, 'then receive');
  assert.equal(rows[3].ch.scan, false, 'S in Skip');
});
test('a row without a Location goes in the first free slot', () => {
  const cp = Cps.blankCodeplug();
  Cps.setChannel(cp, 0, Cps.newChannel({ rx: 14550000, name: 'A' }));
  const r = Cps.applyCsv(cp, Cps.channelsFromCsv('Location,Name,Frequency,Duplex,Offset,Tone,rToneFreq,cToneFreq,DtcsCode,DtcsPolarity,Mode,TStep,Skip,Comment,URCALL,RPT1CALL,RPT2CALL,DVCODE\r\n,B,145.600000,,,,,,,,FM,,,,\r\n'));
  assert.equal(r.placed, 1);
  assert.equal(Cps.getChannel(cp, 1).name, 'B');
});

/* ------------------------------------------------------------------------------------------------------- backup */
console.log('backup');
test('the backup file carries the five areas as they are', () => {
  const cp = memoryCodeplug();
  const text = JSON.stringify(Cps.toBackup(cp));
  const back = Cps.fromBackup(JSON.parse(text));
  for (const [k, area] of Object.entries(Cps.AREAS)) {
    assert.equal(back[k].length, area.len);
    assert.deepEqual([...back[k]], [...cp[k]], k);
  }
});
test('a file that is not a backup is refused', () => {
  assert.throws(() => Cps.fromBackup({ format: 'something' }), /not a CPS backup/);
  assert.throws(() => Cps.fromBackup({ format: Cps.BACKUP_FORMAT, version: 1, areas: { channels: 'AA==' } }), /no vfo|not/);
});

/* --------------------------------------------------------------------------------------------------- validation */
console.log('validation');
test('frequencies outside what the radio and a record take are errors', () => {
  assert.match(Cps.validateChannel(Cps.newChannel({ rx: 1000000 })).errors[0], /below 18 MHz/);
  assert.match(Cps.validateChannel(Cps.newChannel({ rx: 140000000 })).errors[0], /above 1300 MHz/);
  assert.match(Cps.validateChannel(Cps.newChannel({ rx: 70000000 })).errors[0], /gap/);
  assert.match(Cps.validateChannel(Cps.newChannel({ rx: 120000000 })).errors[0], /999\.99999/);
  assert.equal(Cps.validateChannel(Cps.newChannel({ rx: 14550000 })).errors.length, 0);
});
test('a long name, a tone the radio has not and a bad step are errors', () => {
  assert.match(Cps.validateChannel(Cps.newChannel({ rx: 14550000, name: 'ABCDEFGHIJKLMNOPQ' })).errors.join(' '), /16 characters/);
  assert.match(Cps.validateChannel(Cps.newChannel({ rx: 14550000, rxTone: 500 })).errors.join(' '), /receive tone/);
  assert.match(Cps.validateChannel(Cps.newChannel({ rx: 14550000, step: 12 })).errors.join(' '), /step/);
});
test('the TX lock warns only when it would block', () => {
  const ch = o => Cps.newChannel({ rx: 46256250, tx: 46256250, ...o });
  const why = (c, mode, region) => Cps.txBlock(c, { mode, region });
  assert.equal(Cps.validateChannel(ch()).warnings.length, 0, 'no radio read yet');
  assert.match(why(ch(), 'HAM', 'US'), /amateur/);
  assert.equal(why(ch(), 'HAM+GMRS', 'US'), '');
  assert.equal(why(ch(), 'UNLOCKED', 'US'), '');
  assert.match(why(ch({ tx: 14652000 }), 'LOCKED', 'US'), /off/);
  assert.equal(why(ch({ tx: 14700000 }), 'HAM', 'US'), '');
  assert.match(why(ch({ tx: 14700000 }), 'HAM', 'EU/UK'), /amateur/);
  assert.match(why(ch({ tx: 46756250 }), 'GMRS', 'US'), /low power/);
  assert.equal(why(ch({ tx: 44600625, lowPower: true, narrow: true }), 'PMR446', 'EU/UK'), '');
  assert.equal(why(ch({ tx: 0 }), 'LOCKED', 'US'), '', 'receive only');
});

await atest('a read finds its reply behind bytes that were still on the way', async () => {
  let pending = new Uint8Array(0);
  const link = {
    async write(b) { pending = new Uint8Array([0x40, 0x6F, 0x6B, 0x52, 0x41, 0x4D, 0x06, b[0], b[1], b[2], b[3], ...new Array(b[3]).fill(0)]); },
    async read() { const out = pending; pending = new Uint8Array(0); return out; },
  };
  const d = await Cps.readBlock(link, 0, 64);
  assert.equal(d.length, 64);
  assert.ok(d.every(v => v === 0));
});

test('transmit outside the amateur bands is a warning', () => {
  const v = Cps.validateChannel(Cps.newChannel({ rx: 46256250, tx: 46256250 }), { mode: 'HAM', region: 'US' });
  assert.equal(v.errors.length, 0);
  assert.match(v.warnings.join(' '), /will not transmit here: not in an amateur band/);
});

/* ----------------------------------------------------------------------------------------------------- presets */
console.log('presets');
test('presets insert the channels, receive only where they should be', () => {
  const cp = Cps.blankCodeplug();
  const noaa = Cps.PRESETS.find(p => p.id === 'noaa');
  assert.equal(Cps.insertPreset(cp, noaa), 7);
  assert.equal(Cps.getChannel(cp, 0).rx, 16240000);
  assert.equal(Cps.getChannel(cp, 0).tx, 0, 'NOAA is receive only');
  const call = Cps.PRESETS.find(p => p.id === 'call');
  Cps.insertPreset(cp, call);
  const last = Cps.getChannel(cp, 8);
  assert.equal(last.rx, 44600000);
  assert.equal(last.tx, 44600000, 'calling frequencies transmit');
  for (const p of Cps.PRESETS) for (const [name] of p.channels) assert.ok(name.length <= 12, p.id + ': ' + name);
  const frs = Cps.PRESETS.find(p => p.id === 'frs');
  assert.equal(Cps.insertPreset(cp, frs, false), 22);
  assert.equal(Cps.getChannel(cp, 9).tx, 46256250, 'FRS can transmit when asked to');
});

/* ------------------------------------------------------------------------------------------------------ sorting */
console.log('sorting and gaps');
test('sorting a selection by frequency and by name', () => {
  const cp = Cps.blankCodeplug();
  Cps.setChannel(cp, 2, Cps.newChannel({ rx: 44600000, name: 'ZULU' }));
  Cps.setChannel(cp, 3, Cps.newChannel({ rx: 14550000, name: 'ALPHA' }));
  Cps.setChannel(cp, 4, Cps.newChannel({ rx: 43350000, name: 'MIKE' }));
  Cps.sortSlots(cp, [2, 3, 4], 'freq');
  assert.deepEqual([2, 3, 4].map(s => Cps.getChannel(cp, s).name), ['ALPHA', 'MIKE', 'ZULU']);
  Cps.sortSlots(cp, [2, 3, 4], 'name');
  assert.deepEqual([2, 3, 4].map(s => Cps.getChannel(cp, s).name), ['ALPHA', 'MIKE', 'ZULU']);
});
test('fill gaps moves the used channels to the front', () => {
  const cp = Cps.blankCodeplug();
  Cps.setChannel(cp, 7, Cps.newChannel({ rx: 14550000, name: 'A' }));
  Cps.setChannel(cp, 9, Cps.newChannel({ rx: 14560000, name: 'B' }));
  cp.channels[7 * 32 + 12] = 0x2A;            // a signal code the page does not model
  assert.equal(Cps.compact(cp), 2);
  assert.equal(Cps.getChannel(cp, 0).name, 'A');
  assert.equal(Cps.getChannel(cp, 1).name, 'B');
  assert.equal(cp.channels[12], 0x2A, 'every byte goes with its channel');
  assert.equal(Cps.channelList(cp).length, 2);
});
test('a sort moves the records as they are', () => {
  const cp = Cps.blankCodeplug();
  Cps.setChannel(cp, 2, Cps.newChannel({ rx: 44600000, name: 'ZULU' }));
  Cps.setChannel(cp, 3, Cps.newChannel({ rx: 14550000, name: 'ALPHA' }));
  cp.channels[2 * 32 + 12] = 0x2A;
  Cps.sortSlots(cp, [2, 3], 'name');
  assert.equal(Cps.getChannel(cp, 2).name, 'ALPHA');
  assert.equal(Cps.getChannel(cp, 3).name, 'ZULU');
  assert.equal(cp.channels[3 * 32 + 12], 0x2A);
});

/* -------------------------------------------------------------------------------------------------------- zones */
console.log('zones');
const zoneTable = () => [
  { name: 'HOME', members: [5, 500, 7] },
  { name: 'TWELVE CHARS', members: [998] },
  { name: 'EMPTY', members: [] },
];

// Our own CRC-16/XMODEM, written here rather than taken from the page.
function xmodem(bytes, crc = 0) {
  for (const b of bytes) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xFFFF : (crc << 1) & 0xFFFF;
  }
  return crc;
}

function zonedCodeplug() {
  const cp = memoryCodeplug();
  Cps.setZones(cp, [{ name: 'HOME', members: [0, 1, 2] }, { name: 'AWAY', members: [2] }]);
  return cp;
}

test('a zone table survives encode and decode, with the member counts', () => {
  const area = Cps.encodeZones(zoneTable());
  assert.equal(area.length, 4096);
  assert.deepEqual([...area.subarray(0, 6)], [0x4D, 0x4D, 0x5A, 0x31, 1, 3], 'MMZ1, version 1, three zones');
  assert.equal(Cps.u16(area, 8), 999, 'the slot count');
  assert.equal(area[6], 0);
  assert.equal(Cps.u16(area, 0x200 + 12), 3, "HOME's member count");
  assert.equal(Cps.u16(area, 0x200 + 0x10 + 12), 1);
  assert.equal(Cps.u16(area, 0x200 + 0x20 + 12), 0);
  assert.equal(area[0x400 + 124] & 0x80, 0, 'channel 999 has no bit');
  const back = Cps.decodeZones(area);
  assert.equal(back.damaged, false);
  assert.deepEqual(back.zones, [
    { name: 'HOME', members: [5, 7, 500] },
    { name: 'TWELVE CHARS', members: [998] },
    { name: 'EMPTY', members: [] },
  ]);
});

test('the CRC is CRC-16/XMODEM over header bytes 0-61, the names and the bitmaps', () => {
  const area = Cps.encodeZones(zoneTable());
  const count = area[5];
  let want = xmodem(area.subarray(0, 62));
  want = xmodem(area.subarray(0x200, 0x200 + 16 * count), want);
  want = xmodem(area.subarray(0x400, 0x400 + 128 * count), want);
  assert.equal(Cps.u16(area, 62), want);
  assert.equal(want, 0x9C4F, 'the same table tests/zones_host.py builds gives the same CRC');
  // a table as tests/zones_host.py's table() writes it, byte for byte
  const py = new Uint8Array(4096).fill(0xFF);
  py.fill(0, 0, 64);
  py.fill(0, 0x200, 0x200 + 16 * 3);
  py.fill(0, 0x400, 0x400 + 128 * 3);
  py.set([0x4D, 0x4D, 0x5A, 0x31, 1, 3, 0, 0, 0xE7, 0x03]);
  [['HOME', [5, 500, 7]], ['TWELVE CHARS', [998]], ['EMPTY', []]].forEach(([name, members], i) => {
    const rec = new Uint8Array(16);
    for (let k = 0; k < name.length; k++) rec[k] = name.charCodeAt(k);
    rec[12] = members.length & 0xFF; rec[13] = members.length >> 8;
    py.set(rec, 0x200 + 16 * i);
    for (const n of members) py[0x400 + 128 * i + (n >> 3)] |= 1 << (n & 7);
  });
  Cps.put16(py, 62, Cps.u16(area, 62));
  assert.deepEqual([...area], [...py]);
});

test('a table the radio would refuse is damaged, a blank one is not', () => {
  const area = Cps.encodeZones(zoneTable());
  assert.deepEqual(Cps.decodeZones(new Uint8Array(4096).fill(0xFF)), { zones: [], damaged: false }, 'blank');
  assert.deepEqual(Cps.decodeZones(new Uint8Array(4096)), { zones: [], damaged: false }, 'no MMZ1 there');
  const magic = area.slice(); magic[0] = 0x4E;
  assert.deepEqual(Cps.decodeZones(magic), { zones: [], damaged: false });
  const flipped = area.slice(); flipped[0x400] ^= 1;
  assert.equal(Cps.decodeZones(flipped).damaged, true, 'a changed bitmap fails the CRC');
  const unnamed = area.slice(); unnamed[0x200] = 0;
  assert.equal(Cps.decodeZones(unnamed).damaged, true, 'an empty name');
  const spilled = area.slice(); spilled[0x200 + 12] = 1;
  assert.equal(Cps.decodeZones(spilled).damaged, true, 'a name with a value after its end');
  const many = area.slice(); many[5] = 25;
  assert.equal(Cps.decodeZones(many).damaged, true, 'more than 24 zones');
  const spare = area.slice(); spare[0x400 + 127] = 1;
  assert.equal(Cps.decodeZones(spare).damaged, true, 'a bit after channel 999');
  const slots = area.slice(); slots[8] = 0;
  assert.equal(Cps.decodeZones(slots).damaged, true, 'another slot count');
});

test('a name the radio would refuse is refused here', () => {
  assert.match(Cps.zoneNameProblem(''), /name/);
  assert.match(Cps.zoneNameProblem('ABCDEFGHIJKLM'), /12 characters/);
  assert.match(Cps.zoneNameProblem('CAF\u00C9'), /ASCII/);
  assert.equal(Cps.zoneNameProblem('TWELVE CHARS'), '');
  assert.throws(() => Cps.encodeZones([{ name: '', members: [] }]), /zone 1/);
  assert.throws(() => Cps.encodeZones(new Array(25).fill({ name: 'X', members: [] })), /24 zones/);
});

test('members outside the 999 channels are dropped', () => {
  const area = Cps.encodeZones([{ name: 'X', members: [0, 998, 999, -1, 1500, 0] }]);
  assert.deepEqual(Cps.decodeZones(area).zones[0].members, [0, 998]);
});

test('an unchanged table comes back byte for byte, a changed one drops what is not the table', () => {
  const old = Cps.encodeZones(zoneTable());
  old[0x300] = 0x5A;                      // a scan set someone left after a smaller table
  const same = Cps.encodeZones(Cps.decodeZones(old).zones, old);
  assert.deepEqual([...same], [...old]);
  const list = Cps.decodeZones(old).zones;
  list[0].name = 'AWAY';
  const changed = Cps.encodeZones(list, old);
  assert.equal(changed[0x300], 0xFF, 'the old bytes after the table are not kept');
  assert.equal(Cps.decodeZones(changed).zones[0].name, 'AWAY');
  assert.equal(Cps.decodeZones(changed).damaged, false);
});

test('zone membership follows a channel that moves, and leaves with a deleted one', () => {
  const cp = Cps.blankCodeplug();
  Cps.setChannel(cp, 2, Cps.newChannel({ rx: 44600000, name: 'ZULU' }));
  Cps.setChannel(cp, 3, Cps.newChannel({ rx: 14550000, name: 'ALPHA' }));
  Cps.setZones(cp, [{ name: 'A', members: [2] }, { name: 'B', members: [3] }]);
  Cps.sortSlots(cp, [2, 3], 'name');                          // ALPHA to 2, ZULU to 3
  assert.equal(Cps.getChannel(cp, 2).name, 'ALPHA');
  assert.deepEqual(Cps.zonesOf(cp).map(z => z.members), [[3], [2]]);
  Cps.clearChannel(cp, 2);                                    // ALPHA goes: its zone does not keep it
  assert.deepEqual(Cps.zonesOf(cp).map(z => z.members), [[3], []]);
  Cps.compact(cp);                                            // ZULU moves to 1
  assert.deepEqual(Cps.zonesOf(cp).map(z => z.members), [[0], []]);
});

test('a swap moves both zones with their channels', () => {
  const cp = Cps.blankCodeplug();
  Cps.setChannel(cp, 4, Cps.newChannel({ rx: 14550000, name: 'A' }));
  Cps.setChannel(cp, 5, Cps.newChannel({ rx: 14560000, name: 'B' }));
  Cps.setZones(cp, [{ name: 'A', members: [4] }, { name: 'B', members: [5] }]);
  Cps.remapZones(cp, [[4, 5], [5, 4]]);
  assert.deepEqual(Cps.zonesOf(cp).map(z => z.members), [[5], [4]]);
  assert.equal(Cps.getChannel(cp, 4).name, 'A', 'the channels themselves did not move here');
});

test('a channel can be in several zones, and setZoneMember says when it is already', () => {
  const cp = Cps.blankCodeplug();
  Cps.setZones(cp, [{ name: 'A', members: [1, 2] }, { name: 'B', members: [2] }]);
  assert.deepEqual(Cps.zoneIndex(cp).get(2), [0, 1]);
  assert.equal(Cps.zoneIndex(cp).has(0), false);
  assert.equal(Cps.setZoneMember(cp, 0, 2, true), false, 'already in it');
  assert.equal(Cps.setZoneMember(cp, 1, 2, false), true);
  assert.deepEqual(Cps.zonesOf(cp).map(z => z.members), [[1, 2], []]);
  assert.equal(Cps.decodeZones(cp.zones).damaged, false, 'the CRC is still the table\'s');
});

test('a damaged table is left as it is by a move', () => {
  const cp = Cps.blankCodeplug();
  cp.zones.fill(0x11);
  const before = cp.zones.slice();
  Cps.setChannel(cp, 1, Cps.newChannel({ rx: 14550000, name: 'A' }));
  Cps.remapZones(cp, [[0, 1], [1, 0]]);
  assert.deepEqual([...cp.zones], [...before]);
  assert.deepEqual(Cps.zonesOf(cp), []);
});

test('the change summary mentions zones', () => {
  const cp = zonedCodeplug();
  const edited = Cps.cloneCodeplug(cp);
  Cps.setZones(edited, [{ name: 'HOME', members: [0, 1, 2] }, { name: 'NEW', members: [2, 3] }]);
  const s = Cps.changeSummary(cp, edited);
  assert.equal(s.zones, 1);
  assert.match(Cps.summaryText(s), /1 zone changed/);
  const none = Cps.changeSummary(cp, Cps.cloneCodeplug(cp));
  assert.equal(none.zones, 0);
});

test('a backup without a zone table still loads, as no zones', () => {
  const cp = zonedCodeplug();
  const obj = Cps.toBackup(cp);
  assert.equal(typeof obj.areas.zones, 'string');
  delete obj.areas.zones;
  const back = Cps.fromBackup(obj);
  assert.equal(back.zones.length, 4096);
  assert.ok(back.zones.every(v => v === 0xFF));
  assert.deepEqual(Cps.zonesOf(back), []);
});

/* ---------------------------------------------------------------------------------------------------- the cable */
console.log('the cable session');

await atest('reading the whole codeplug gets every area back', async () => {
  const radio = new FakeRadio();
  const cp = memoryCodeplug();
  for (const [k, area] of Object.entries(Cps.AREAS)) radio.mem.set(cp[k], area.addr);
  const got = await Cps.readCodeplug(radio);
  for (const [k, area] of Object.entries(Cps.AREAS)) {
    assert.deepEqual([...got[k]], [...cp[k]], k);
    assert.equal(got[k].length, area.len);
  }
  assert.equal(Cps.getChannel(got, 2).name, 'RPT');
  await Cps.end(radio);
  assert.equal(radio.ended, true);
});

await atest('a read never asks for an address the page may not touch', async () => {
  const radio = new FakeRadio();
  const asks = [];
  const spy = { read: (ms) => radio.read(ms), write: (b) => { if (b[0] === 0x52) asks.push((b[1] << 8) | b[2]); return radio.write(b); } };
  let progress = 0;
  await Cps.readCodeplug(spy, { progress: value => { progress = value; } });
  assert.equal(progress, 1, 'legacy read completes progress without a suffix area');
  for (const a of asks) {
    assert.ok(a < 0x7D00 || a === 0x8000 || a === 0x9000 || (a >= 0xA000 && a < 0xA1C0)
      || a === 0x9044 || (a >= 0xC000 && a < 0xD000), 'read at 0x' + a.toString(16));
  }
});

await atest('only the block that changed is written, and read back', async () => {
  const radio = new FakeRadio();
  const cp = memoryCodeplug();
  for (const [k, area] of Object.entries(Cps.AREAS)) radio.mem.set(cp[k], area.addr);
  const edited = Cps.cloneCodeplug(cp);
  Cps.setChannel(edited, 1, { ...Cps.getChannel(edited, 1), name: 'NEW' });   // slot 1: bytes 32-63, block 0
  const changes = Cps.changedBlocks(cp, edited);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].addr, 0);
  assert.equal(changes[0].data.length, 64);
  await Cps.hello(radio);
  assert.equal(await Cps.writeChanges(radio, changes), 1);
  assert.equal(radio.writes.length, 1);
  assert.equal(radio.writes[0].addr, changes[0].addr);
  assert.equal(Cps.getChannel({ channels: radio.mem.subarray(0, 0x7D00) }, 1).name, 'NEW');
});

await atest('a settings byte writes the whole 0x9000 block, once', async () => {
  const radio = new FakeRadio();
  const cp = memoryCodeplug();
  for (const [k, area] of Object.entries(Cps.AREAS)) radio.mem.set(cp[k], area.addr);
  const edited = Cps.cloneCodeplug(cp);
  edited.settings[0x00] = 7;
  const changes = Cps.changedBlocks(cp, edited);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].addr, 0x9000);
  assert.equal(changes[0].data.length, 64);
  await Cps.hello(radio);
  await Cps.writeChanges(radio, changes);
  assert.deepEqual(radio.writes, [{ addr: 0x9000, len: 64 }]);
  assert.equal(radio.mem[0x9000], 7);
});

await atest('nothing is written when nothing changed', async () => {
  const radio = new FakeRadio();
  const cp = memoryCodeplug();
  for (const [k, area] of Object.entries(Cps.AREAS)) radio.mem.set(cp[k], area.addr);
  assert.equal(Cps.changedBlocks(cp, Cps.cloneCodeplug(cp)).length, 0);
  await Cps.hello(radio);
  assert.equal(await Cps.writeChanges(radio, []), 0);
  assert.equal(radio.writes.length, 0);
});

await atest('the calibration and everything above 0xA1BF is left alone', async () => {
  const radio = new FakeRadio();
  const cp = memoryCodeplug();
  for (const [k, area] of Object.entries(Cps.AREAS)) radio.mem.set(cp[k], area.addr);
  const before = radio.mem.slice(0xA1C0);
  const edited = Cps.blankCodeplug();
  edited.channels.fill(0x00);                 // every block differs
  edited.vfo.fill(0x01); edited.settings.fill(0x02); edited.dtmf.fill(0x03);
  const changes = Cps.changedBlocks(cp, edited);
  await Cps.hello(radio);
  await Cps.writeChanges(radio, changes, { readBack: false });
  assert.deepEqual([...radio.mem.subarray(0xA1C0)], [...before], 'nothing above the DTMF block');
  assert.equal(radio.mem[0xF000], UNCAL, 'calibration');
});

await atest('a write outside the five areas is refused before it is sent', async () => {
  const radio = new FakeRadio();
  await Cps.hello(radio);
  for (const addr of [0xB000, 0xBFC0, 0xD000, 0x7D00, 0xF000, 0x9000 + 32]) {
    await assert.rejects(() => Cps.writeBlock(radio, addr, new Uint8Array(64)), /refusing/);
  }
  await assert.rejects(() => Cps.writeBlock(radio, 0xCFC0, new Uint8Array(128)), /refusing/);
  await assert.rejects(() => Cps.writeBlock(radio, 0x9000, new Uint8Array(128)), /refusing/);
  assert.equal(radio.mem[0xF000], UNCAL);
});

await atest('a channel change alone writes no zone block', async () => {
  const cp = zonedCodeplug();
  const edited = Cps.cloneCodeplug(cp);
  Cps.setChannel(edited, 1, { ...Cps.getChannel(edited, 1), name: 'NEW' });
  assert.deepEqual(Cps.changedBlocks(cp, edited).filter(c => c.area === 'zones'), []);
});

await atest('the zone table goes last and as a whole, header first, and the sector ends up exactly it', async () => {
  const radio = new FakeRadio();
  const cp = zonedCodeplug();
  for (const [k, area] of Object.entries(Cps.AREAS)) radio.mem.set(cp[k], area.addr);
  const edited = Cps.cloneCodeplug(cp);
  Cps.setChannel(edited, 0, { ...Cps.getChannel(edited, 0), name: 'NEW' });
  Cps.setZones(edited, [{ name: 'HOME', members: [0, 1, 2] }, { name: 'AWAY', members: [2, 3] }]);
  const changes = Cps.changedBlocks(cp, edited);
  const zoneBlocks = changes.filter(c => c.area === 'zones');
  const want = [];
  for (let off = 0; off < 4096; off += 64) {
    if (off === 0 || !edited.zones.subarray(off, off + 64).every(v => v === 0xFF)) want.push(0xC000 + off);
  }
  assert.deepEqual(zoneBlocks.map(c => c.addr), want, 'every block of the new table that holds something');
  assert.deepEqual(changes.slice(changes.length - zoneBlocks.length).map(c => c.addr), want, 'after every other area');
  for (const c of zoneBlocks) assert.equal(c.data.length, 64);
  await Cps.hello(radio);
  await Cps.writeChanges(radio, changes);
  assert.deepEqual([...radio.mem.subarray(0xC000, 0xD000)], [...edited.zones], 'the emptied sector holds the new table');
  assert.deepEqual(Cps.decodeZones(radio.mem.subarray(0xC000, 0xD000)).zones, Cps.zonesOf(edited));
  assert.equal(Cps.getChannel({ channels: radio.mem.subarray(0, 0x7D00) }, 0).name, 'NEW');
  assert.equal(radio.writes[radio.writes.length - 1].addr, want[want.length - 1], 'the zone blocks come last');
  assert.ok(radio.writes.some(w => w.addr === 0x0000) && radio.writes.findIndex(w => w.addr === 0xC000)
    > radio.writes.findIndex(w => w.addr === 0x0000), 'and the header block after the channels');
});

await atest('a radio whose firmware has no zones says so', async () => {
  const radio = new FakeRadio();
  const no = { read: (ms) => radio.read(ms), write: (b) => {
    if (b[0] === 0x57) { radio.reply(new Uint8Array([0x15])); return Promise.resolve(); }
    return radio.write(b);
  } };
  await Cps.hello(no);
  await assert.rejects(() => Cps.writeBlock(no, 0xC000, new Uint8Array(64)), /has no zones[\s\S]*Update the system/);
});

await atest('a block the radio refuses stops the write', async () => {
  const radio = new FakeRadio();
  const no = { read: (ms) => radio.read(ms), write: (b) => { if (b[0] === 0x57) { radio.reply(new Uint8Array([0x15])); return Promise.resolve(); } return radio.write(b); } };
  await Cps.hello(no);
  await assert.rejects(() => Cps.writeBlock(no, 0x0000, new Uint8Array(64)), /refused/);
  await assert.rejects(() => Cps.writeChanges(no, [{ addr: 0, data: new Uint8Array(64) }]), /refused/);
});

await atest('the scramble is its own inverse and skips the bytes the radio skips', async () => {
  const b = new Uint8Array([0x00, 0xFF, 0x43, 0xBC, 0x20, 0x12, 0x34]);
  const once = Cps.scramble(b);
  assert.deepEqual([...once], [0x00, 0xFF, 0x43, 0xBC ^ 0x37, 0x20 ^ 0x43, 0x12 ^ 0x4F, 0x34]);
  assert.deepEqual([...Cps.scramble(once)], [...b]);
});

await atest('the change summary counts channels and blocks', async () => {
  const cp = memoryCodeplug();
  const edited = Cps.cloneCodeplug(cp);
  Cps.setChannel(edited, 1, Cps.newChannel({ rx: 14560000, name: 'EX FRS' }));
  Cps.setChannel(edited, 5, Cps.newChannel({ rx: 14570000, name: 'ADDED' }));
  Cps.clearChannel(edited, 2);
  const s = Cps.changeSummary(cp, edited);
  assert.equal(s.added, 1);
  assert.equal(s.changed, 1);
  assert.equal(s.removed, 1);
  assert.equal(s.blocks, 3);
  assert.match(Cps.summaryText(s), /1 channel added, 1 changed, 1 removed/);
});

await atest('the hello is retried and then refused plainly', async () => {
  const deaf = { read: async () => new Uint8Array(0), write: async () => {} };
  await assert.rejects(() => Cps.hello(deaf), /did not answer/);
});

/* -------------------------------------------------------------------------------------------------- borrowed link */
console.log('borrowed link');

// The page's line link (SerialRemote in the browser) over the fake radio: what the CPS borrows in remote.js.
class LendableLink extends LineLink {
  constructor(radio) { super(); this.radio = radio; }
  async write(b) {
    await this.radio.write(b);
    const got = await this.radio.read(0);
    if (got.length) this.onBytes(got);
    return b.length;
  }
}

await atest('the lent link takes the bytes and the lines come back after release', async () => {
  const link = new LendableLink(new FakeRadio());
  const lines = [];
  link.onLine = l => lines.push(l);
  link.onBytes(new TextEncoder().encode('@ok\r\npar'));      // a half line stays in the buffer
  assert.deepEqual(lines, ['@ok']);
  const raw = link.lend();
  await assert.rejects(() => link.cmd('state'), /CPS has/);
  await assert.rejects(() => link.send('state'), /CPS has/);
  link.onBytes(new Uint8Array([0x52, 0x00, 0x10, 0x02, 0xAA, 0xBB]));
  assert.deepEqual([...await raw.read(10)], [0x52, 0x00, 0x10, 0x02, 0xAA, 0xBB]);
  assert.deepEqual(lines, ['@ok'], 'nothing became a line while the CPS had the link');
  raw.release();
  link.onBytes(new TextEncoder().encode('@ok\r\n'));
  assert.deepEqual(lines, ['@ok', '@ok'], 'the line protocol is back');
  assert.equal(link.lent, null);
  assert.equal(link.buf, '', 'the half line from before the borrow is dropped');
});

await atest('a read on the lent link answers when the radio does, and release wakes it', async () => {
  const link = new LendableLink(new FakeRadio());
  const raw = link.lend();
  const p = raw.read(500);
  setTimeout(() => link.onBytes(new Uint8Array([0x06])), 10);
  assert.deepEqual([...await p], [0x06]);
  const waiting = raw.read(5000), t0 = Date.now();
  raw.release();
  assert.equal((await waiting).length, 0, 'nothing rather than a wait to the timeout');
  assert.ok(Date.now() - t0 < 1000, 'release woke the read');
  await assert.rejects(() => raw.read(1), /no longer lent/);
  await assert.rejects(() => raw.write(new Uint8Array([0])), /no longer lent/);
});

await atest('a codeplug is read over the lent link, and the radio is untouched', async () => {
  const radio = new FakeRadio();
  const cp = memoryCodeplug();
  for (const [k, area] of Object.entries(Cps.AREAS)) radio.mem.set(cp[k], area.addr);
  const link = new LendableLink(radio);
  const lines = [];
  link.onLine = l => lines.push(l);
  const raw = link.lend();
  const got = await Cps.readCodeplug(raw);
  await Cps.end(raw);
  raw.release();
  assert.equal(Cps.getChannel(got, 0).name, 'CALL 2M');
  assert.equal(Cps.getChannel(got, 2).rxTone, 885);
  assert.deepEqual([...got.settings], [...cp.settings]);
  assert.equal(radio.writes.length, 0, 'nothing was written');
  assert.equal(radio.mem[0xF000], UNCAL, 'calibration');
  link.onBytes(new TextEncoder().encode('@ok\r\n'));
  assert.deepEqual(lines, ['@ok'], 'the line protocol is back');
});


console.log('Extended names');
test('C and JavaScript decode the same long-name record and CRC', () => {
  const v = new Uint8Array(Buffer.from('00206514002065140000000000000004000003594142434445464748494a4b4c4d4e4f50a8685f08', 'hex'));
  const cp = Cps.blankCodeplug(); cp.channels.set(v.subarray(0,32)); cp.names.set(v.subarray(32));
  assert.equal(Cps.getChannel(cp,0).name, 'ABCDEFGHIJKLMNOP');
  const again = Cps.cloneCodeplug(cp); Cps.setChannel(again,0,Cps.getChannel(cp,0));
  assert.deepEqual(again.names,cp.names);
  for(let bit=0;bit<64;bit++) {
    const bad=Cps.cloneCodeplug(cp);bad.names[bit>>3]^=1<<(bit&7);
    assert.equal(Cps.getChannel(bad,0).name,'ABCDEFGHIJKL');
  }
});
test('long names survive CSV, backup, sorting, compaction and edits', () => {
  const cp=Cps.blankCodeplug();
  Cps.setChannel(cp,998,Cps.newChannel({rx:14652000,tx:14652000,name:'NORTH COUNTY RPT'}));
  Cps.setChannel(cp,4,Cps.newChannel({rx:14500000,tx:14500000,name:'SOUTH COUNTY RPT'}));
  const imported=Cps.blankCodeplug();Cps.applyCsv(imported,Cps.channelsFromCsv(Cps.csvFromCodeplug(cp)));
  assert.equal(Cps.getChannel(imported,998).name,'NORTH COUNTY RPT');
  const copy=Cps.fromBackup(Cps.toBackup(cp));assert(Cps.sameCodeplug(cp,copy));
  Cps.sortSlots(copy,[4,998],'name');assert.equal(Cps.getChannel(copy,4).name,'NORTH COUNTY RPT');
  Cps.compact(copy);assert.equal(Cps.getChannel(copy,0).name,'NORTH COUNTY RPT');
  const edited=Cps.cloneCodeplug(copy), ch=Cps.getChannel(edited,0);ch.name='NORTH COUNTY XYZ';Cps.setChannel(edited,0,ch);
  assert.equal(Cps.changeSummary(copy,edited).changed,1);
  ch.name='NORTH COUNTY';Cps.setChannel(edited,0,ch);assert.equal(Cps.getChannel(edited,0).name,'NORTH COUNTY');
  assert.throws(()=>Cps.setChannel(edited,0,{...ch,name:'ABCDEFGHIJKLMNOPQ'}),/16/);
  Cps.clearChannel(edited,1);assert(edited.names.subarray(8,16).every(x=>x===255));
});
await atest('legacy firmware refuses long-name upload before any channel write', async () => {
  const radio=new FakeRadio(), before=Cps.blankCodeplug(), after=Cps.cloneCodeplug(before);
  Cps.setChannel(after,0,Cps.newChannel({rx:14652000,name:'ABCDEFGHIJKLMNOP'}));
  await assert.rejects(()=>Cps.writeChanges(radio,Cps.changedBlocks(before,after)),/does not support/);
  assert.equal(radio.writes.length,0);
});
await atest('Enabled firmware reads, writes and verifies the name extension', async () => {
  const radio=new FakeRadio(true), before=Cps.blankCodeplug();
  for(const [k,a] of Object.entries(Cps.AREAS)) radio.mem.set(before[k],a.addr);
  const after=Cps.cloneCodeplug(before);Cps.setChannel(after,998,Cps.newChannel({rx:14652000,name:'ABCDEFGHIJKLMNOP'}));
  await Cps.writeChanges(radio,Cps.changedBlocks(before,after));
  await Cps.end(radio);let progress=0;const back=await Cps.readCodeplug(radio,{progress:value=>{progress=value;}});
  assert.equal(progress,1);
  assert.equal(Cps.getChannel(back,998).name,'ABCDEFGHIJKLMNOP');assert.equal(radio.mem[0xF000],UNCAL);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
