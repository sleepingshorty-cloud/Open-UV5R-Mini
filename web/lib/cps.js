// A codeplug: the radio's channels, VFOs, settings, DTMF and ANI as its external flash keeps them, plus the cable
// session that reads and writes them (src/app/program.c). Pure data, no DOM, so Node can test it (tests/cps_host.mjs).
//
// Where each layout comes from:
//   channels  src/store/channels.h (32 bytes a slot, 999 slots from 0x0000)
//   tones     src/radio/tones.h and tones.c (u16: 0 none, 1..105 DCS, 106..210 DCS inverted, >=600 CTCSS in 0.1 Hz)
//   VFO       src/store/settings.h and settings.c (0x8000, 64 bytes: A, B)
//   settings  src/store/settings.h and the SET_ITEMS table in src/app/app.c (0x9000, 64 bytes)
//   DTMF/ANI  src/store/settings.h and src/radio/dtmfseq.h (0xA000, 0xA180, 0xA190)
//   zones     src/store/zones.h (MM9PDY's MMZ1 table at 0xC000: 64-byte header with a CRC-16/XMODEM over bytes 0-61
//             and the zones, 24 names of 16 bytes, 24 bitmaps of 128 bytes)
//
// Physical 0xB000 and 0xD000 onward are not written. Extended names use a capability-gated virtual name window at D000-EFFF
// backed by physical BE000-BFFFF. The zone table's own sector at 0xC000 is writable, and
// writing its first block empties the sector on the radio (src/app/program.c), so the whole table goes at once.
// Calibration sits at 0xF000 (AGENTS.md rule 6).

export const PROG_BAUD = 115200;
export const HELLO_TEXT = 'PROGRAMCOLORPROU';
export const BLOCK = 64;
export const CHANNEL_COUNT = 999;
export const CHANNEL_SIZE = 32;

// The base areas and optional virtual long-name area the page may write. 0x7D00 covers the 999 records (0x7CE0) in whole 64-byte blocks and stops
// before the VFO block at 0x8000. The zone table is last: its blocks follow every other area (changedBlocks).
export const AREAS = {
  channels: { addr: 0x0000, len: 0x7D00, name: 'Channels' },
  vfo: { addr: 0x8000, len: 64, name: 'VFO' },
  settings: { addr: 0x9000, len: 64, name: 'Settings' },
  dtmf: { addr: 0xA000, len: 0x1C0, name: 'DTMF' },
  zones: { addr: 0xC000, len: 0x1000, name: 'Zones' },
  names: { addr: 0xD000, len: 0x2000, name: 'Long names' }, // virtual, never physical calibration/zone-extension memory
};

// The radio's own limits (src/radio/radio.h): receive 18-1300 MHz, no 660-840 MHz; a record holds 8 BCD digits.
export const FREQ_MIN = 1800000;
export const FREQ_MAX = 130000000;
export const FREQ_GAP_LO = 66000000;
export const FREQ_GAP_HI = 84000000;
export const FREQ_SAVED_MAX = 99999999;
// Amateur bands this radio transmits in (src/radio/txlock.h, the widest regions).
export const HAM_BANDS = [[14400000, 14800000], [42000000, 45000000]];

export const STEPS = [250, 500, 625, 1000, 1250, 2000, 2500, 5000, 10000];   // src/radio/radio.c RADIO_Steps
export const MODULATION = ['Auto', 'FM', 'AM', 'USB'];
export const PTT_ID = ['Off', 'At start', 'At end', 'Both'];

/* ---------------------------------------------------------------------------------------------- bytes */

export function u16(b, at) { return b[at] | (b[at + 1] << 8); }
export function put16(b, at, v) { b[at] = v & 0xFF; b[at + 1] = (v >> 8) & 0xFF; }

export function bcdFreq(b, at = 0) {          // -1 when a nibble is not a digit
  let v = 0;
  for (let i = 3; i >= 0; i--) {
    const hi = b[at + i] >> 4, lo = b[at + i] & 15;
    if (hi > 9 || lo > 9) return -1;
    v = v * 100 + hi * 10 + lo;
  }
  return v;
}

export function putBcdFreq(b, at, v) {
  for (let i = 0; i < 4; i++) {
    const two = v % 100;
    b[at + i] = (((two / 10) | 0) << 4) | (two % 10);
    v = Math.floor(v / 100);
  }
}

// 10 Hz units as MHz, three to five decimals: 145.500, 462.5625, 162.400.
export function freqText(v) {
  if (!v) return '';
  const whole = Math.floor(v / 100000);
  let frac = String(v % 100000).padStart(5, '0');
  while (frac.length > 3 && frac.endsWith('0')) frac = frac.slice(0, -1);
  return whole + '.' + frac;
}

// "145.5", "145.50000", "462.5625" or "145,5" as 10 Hz units; 0 for empty, -1 for text that is not a frequency.
export function parseFreq(text) {
  const t = String(text ?? '').trim().replace(',', '.');
  if (!t) return 0;
  if (!/^\d+(\.\d*)?$/.test(t)) return -1;
  return Math.round(parseFloat(t) * 1e5);
}

/* ---------------------------------------------------------------------------------------------- tones */

export const CTCSS = [
  630, 670, 693, 719, 744, 770, 797, 825, 854, 885, 915, 948, 974, 1000, 1035, 1072, 1109,
  1148, 1188, 1230, 1273, 1318, 1365, 1413, 1462, 1514, 1567, 1598, 1622, 1655, 1679, 1713,
  1738, 1773, 1799, 1835, 1862, 1899, 1928, 1966, 1995, 2035, 2065, 2107, 2181, 2257, 2291,
  2336, 2418, 2503, 2541,
];

// TONE_DcsCodes in src/radio/tones.c (octal there: D023 = 023 = 19), in the same order.
export const DCS = [
  19, 21, 22, 25, 26, 30, 35, 39, 41, 43, 44, 53, 57, 58, 59, 60, 76, 77, 78, 82, 85, 89, 90, 92,
  99, 101, 106, 109, 110, 114, 117, 122, 124, 133, 138, 147, 149, 150, 163, 164, 165, 166, 169, 170,
  173, 177, 179, 181, 182, 185, 188, 198, 201, 205, 213, 217, 218, 227, 230, 233, 238, 244, 245, 249,
  265, 266, 267, 275, 281, 282, 293, 294, 298, 300, 301, 306, 308, 309, 310, 323, 326, 334, 339, 342,
  346, 358, 373, 390, 394, 404, 407, 409, 410, 421, 428, 434, 436, 451, 458, 467, 473, 474, 476, 483,
  492,
];

export const TONE_NONE = 0, TONE_CTCSS = 1, TONE_DCS_N = 2, TONE_DCS_I = 3;

export function toneKind(t) {
  if (!t || t === 0xFFFF) return TONE_NONE;
  if (t >= 600) return t <= 3000 ? TONE_CTCSS : TONE_NONE;
  if (t <= DCS.length) return TONE_DCS_N;
  if (t <= 2 * DCS.length) return TONE_DCS_I;
  return TONE_NONE;
}

export function toneNormalise(t) { return toneKind(t) === TONE_NONE ? 0 : t; }

export function toneCode(t) {
  const k = toneKind(t);
  if (k === TONE_DCS_N) return DCS[t - 1];
  if (k === TONE_DCS_I) return DCS[t - 1 - DCS.length];
  return 0;
}

// "Off", "88.5", "D023N", "D023I" as src/radio/tones.c TONE_Format writes them.
export function toneText(t) {
  const k = toneKind(t);
  if (k === TONE_NONE) return 'Off';
  if (k === TONE_CTCSS) return (t / 10).toFixed(1);
  const c = toneCode(t);
  return 'D' + ((c >> 6) & 7) + ((c >> 3) & 7) + (c & 7) + (k === TONE_DCS_I ? 'I' : 'N');
}

// Every tone the radio holds, as {value, label}: what a select lists.
export function toneOptions() {
  const out = [{ value: 0, label: 'Off' }];
  for (const t of CTCSS) out.push({ value: t, label: (t / 10).toFixed(1) });
  DCS.forEach((c, i) => {
    const label = 'D' + ((c >> 6) & 7) + ((c >> 3) & 7) + (c & 7);
    out.push({ value: i + 1, label: label + 'N' });
    out.push({ value: i + 1 + DCS.length, label: label + 'I' });
  });
  return out;
}

// The CTCSS tone nearest a frequency in MHz, 0 if there is none within 0.05 Hz (src/radio/tones.c TONE_FromCtcss).
export function ctcssFromHz(hz) {
  const tenths = Math.round(hz * 10);
  let best = 0, bestD = 1e9;
  for (const t of CTCSS) {
    const d = Math.abs(t - tenths);
    if (d < bestD) { bestD = d; best = t; }
  }
  return bestD <= 5 ? best : 0;
}

/* ---------------------------------------------------------------------------------------------- channels */

function sum8(b, at) { return (b[at] + b[at + 1] + b[at + 2]) & 0xFF; }

export function decodeChannel(rec) {
  if (!rec || rec.length < CHANNEL_SIZE || rec[0] === 0xFF) return null;
  const rx = bcdFreq(rec);
  if (rx <= 0) return null;
  let tx = bcdFreq(rec, 4);
  if ((rec[4] & rec[5] & rec[6] & rec[7]) === 0xFF || tx < 0) tx = 0;
  else if (tx === 0) tx = rx;
  const hasExt = ((0x5A ^ sum8(rec, 16)) & 0xFF) === rec[19];
  let name = '';
  for (let i = 0; i < 12 && rec[20 + i] && rec[20 + i] !== 0xFF; i++) {
    const c = rec[20 + i];
    name += String.fromCharCode(c >= 0x20 && c < 0x7F ? c : 0x3F);
  }
  name = name.replace(/\s+$/, '');
  return {
    raw: rec.slice(0, CHANNEL_SIZE),
    rx, tx,
    rxTone: toneNormalise(u16(rec, 8)),
    txTone: toneNormalise(u16(rec, 10)),
    lowPower: (rec[14] & 3) !== 0,
    pttId: rec[13] & 3,
    narrow: (rec[15] & 0x40) !== 0,
    scan: (rec[15] & 0x04) !== 0,
    signal: rec[12],
    hasExt,
    mode: hasExt ? rec[16] : 0,
    mod: hasExt ? rec[17] & 3 : 0,
    modeIdx: hasExt ? (rec[17] >> 2) & 3 : 0,
    step: hasExt ? rec[17] >> 4 : 0,
    squelch: hasExt ? rec[18] & 15 : 0,
    name,
  };
}

// ch over old, as src/store/channels.c CHANNEL_Encode: a byte it does not model keeps its old value, and bytes
// 16-19 keep their old values except for Open fields and stale TX POWER+ selections.
export function encodeChannel(ch, old) {
  const rec = new Uint8Array(CHANNEL_SIZE);
  if (old && old.length >= CHANNEL_SIZE && old[0] !== 0xFF) rec.set(old.slice(0, CHANNEL_SIZE));
  putBcdFreq(rec, 0, ch.rx >>> 0);
  if (ch.tx) putBcdFreq(rec, 4, ch.tx >>> 0);
  else rec.fill(0xFF, 4, 8);
  put16(rec, 8, (ch.rxTone | 0) & 0xFFFF);
  put16(rec, 10, (ch.txTone | 0) & 0xFFFF);
  rec[13] = (rec[13] & ~3) | (ch.pttId & 3);
  rec[14] = (rec[14] & ~3) | (ch.lowPower ? 1 : 0);
  rec[15] = (rec[15] & ~0x44) | (ch.narrow ? 0x40 : 0) | (ch.scan ? 0x04 : 0);
  if (ch.hasExt) {
    rec[16] = ch.mode & 0xFF;
    rec[17] = ((ch.mod & 3) | ((ch.modeIdx & 3) << 2) | ((ch.step & 15) << 4)) & 0xFF;
    rec[18] = ch.squelch & 15;
  }
  // Also clear stale slots when a replacement channel has no extension.
  const prev = decodeChannel(old);
  const tag = prev?.hasExt ? old[18] >> 4 : 0;
  if (tag >= 9) {
    const keep = prev.rx === ch.rx && prev.tx === ch.tx && ch.tx && prev.lowPower === ch.lowPower;
    rec[18] = (rec[18] & 15) | (keep ? tag << 4 : 0);
  }
  if (ch.hasExt || tag >= 9) {
    rec[19] = (0x5A ^ sum8(rec, 16)) & 0xFF;
  }
  for (let i = 0; i < 12; i++) {
    const c = i < ch.name.length ? ch.name.charCodeAt(i) : 0;
    rec[20 + i] = c >= 0x20 && c < 0x7F ? c : 0;
    if (!rec[20 + i]) {
      for (let j = i + 1; j < 12; j++) rec[20 + j] = 0;
      break;
    }
  }
  return rec;
}

export function newChannel(over = {}) {
  return {
    rx: 0, tx: 0, rxTone: 0, txTone: 0, lowPower: false, pttId: 0, narrow: false, scan: true,
    signal: 0, hasExt: false, mode: 0, mod: 0, modeIdx: 0, step: 4, squelch: 0, name: '', ...over,
  };
}

export function channelAt(cp, slot) {
  if (slot < 0 || slot >= CHANNEL_COUNT) return null;
  return cp.channels.subarray(slot * CHANNEL_SIZE, (slot + 1) * CHANNEL_SIZE);
}


// The extension stores the extra four ASCII characters separately, bound to RX and the exact 12-byte stock prefix.
function nameCrc(rec, tail) {
  let crc = 0x55494E31;
  for (let i = 0; i < 20; i++) {
    crc ^= i < 4 ? rec[i] : i < 16 ? rec[16 + i] : tail[i - 16];
    for (let b = 0; b < 8; b++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xEDB88320 : 0);
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}
function fullName(rec, ext, fallback) {
  if (!ext || ext.length !== 8 || !ext[0]) return fallback;
  if (!rec.subarray(20, 32).every(v => v >= 32 && v <= 126)) return fallback;
  let ended = false;
  for (const c of ext.subarray(0, 4)) {
    if (!c) ended = true;
    else if (ended || c < 32 || c > 126) return fallback;
  }
  const want = new DataView(ext.buffer, ext.byteOffset, 8).getUint32(4, true);
  if (nameCrc(rec, ext) !== want) return fallback;
  return String.fromCharCode(...rec.subarray(20, 32), ...ext.subarray(0, 4)).replace(/\0.*$/, '');
}
function nameExtension(rec, name) {
  const ext = new Uint8Array(8).fill(0xFF);
  if (name.length <= 12) return ext;
  ext.fill(0);
  for (let i = 12; i < name.length && i < 16; i++) ext[i - 12] = name.charCodeAt(i);
  new DataView(ext.buffer).setUint32(4, nameCrc(rec, ext), true);
  return ext;
}

export function getChannel(cp, slot) {
  const rec = channelAt(cp, slot), ch = decodeChannel(rec);
  if (ch) ch.name = fullName(rec, cp.names?.subarray(slot * 8, slot * 8 + 8), ch.name);
  return ch;
}

export function setChannel(cp, slot, ch) {
  if (slot < 0 || slot >= CHANNEL_COUNT) return false;
  if (ch.name.length > 16 || /[^\x20-\x7E]/.test(ch.name)) throw new Error('Channel names hold up to 16 ASCII characters.');
  const rec = encodeChannel(ch, channelAt(cp, slot));
  cp.channels.set(rec, slot * CHANNEL_SIZE);
  cp.names.set(nameExtension(rec, ch.name), slot * 8);
  return true;
}

export function clearChannel(cp, slot) {
  if (slot < 0 || slot >= CHANNEL_COUNT) return false;
  cp.channels.fill(0xFF, slot * CHANNEL_SIZE, (slot + 1) * CHANNEL_SIZE);
  cp.names.fill(0xFF, slot * 8, slot * 8 + 8);
  dropZones(cp, [slot]);
  return true;
}

// Every filled slot in order: [{slot, ch}].
export function channelList(cp) {
  const out = [];
  for (let i = 0; i < CHANNEL_COUNT; i++) {
    const ch = getChannel(cp, i);
    if (ch) out.push({ slot: i, ch });
  }
  return out;
}

export function firstFreeSlot(cp, from = 0) {
  for (let i = Math.max(0, from); i < CHANNEL_COUNT; i++) if (channelAt(cp, i)[0] === 0xFF) return i;
  return -1;
}

/* ---------------------------------------------------------------------------------------------------------- zones */

// The layout is MM9PDY's MMZ1 version 1 (src/store/zones.h), so one table serves both firmwares. Offsets are those of
// the area, which starts at 0xC000: the header, 24 name records of 16 bytes, then 24 bitmaps of 128 bytes.
export const ZONE_MAX = 24;
export const ZONE_NAME_LEN = 12;
export const ZONE_MAP_LEN = 128;
const ZONE_NAMES_AT = 0x200;
const ZONE_MAPS_AT = 0x400;

// CRC-16/XMODEM, the same as src/store/zones.c crc16 and tests/zones_host.py.
export function crc16(bytes, crc = 0) {
  for (const b of bytes) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xFFFF : (crc << 1) & 0xFFFF;
  }
  return crc & 0xFFFF;
}

// An empty name, one over 12, or a character outside plain ASCII: the radio refuses a table with one.
export function zoneNameProblem(name) {
  const s = String(name ?? '');
  if (!s) return 'give the zone a name';
  if (s.length > ZONE_NAME_LEN) return `the name holds ${ZONE_NAME_LEN} characters`;
  if (/[^\x20-\x7E]/.test(s)) return 'the name is plain ASCII only';
  return '';
}

// The name in a 12-byte record, or null when it is not the printable ASCII then zeros the radio requires.
function zoneNameAt(a, at) {
  let n = 0;
  while (n < ZONE_NAME_LEN && a[at + n] >= 0x20 && a[at + n] <= 0x7E) n++;
  if (!n) return null;
  for (let i = n; i < ZONE_NAME_LEN; i++) if (a[at + i]) return null;
  let s = '';
  for (let i = 0; i < n; i++) s += String.fromCharCode(a[at + i]);
  return s;
}

// A zone area as {zones, damaged}: zones is a list of {name, members} with members sorted and 0-based, damaged says a
// table is there (MMZ1) but the radio would refuse it. A blank area is no table, not a damaged one.
export function decodeZones(area) {
  const a = area || new Uint8Array(AREAS.zones.len).fill(0xFF);
  const none = { zones: [], damaged: false }, bad = { zones: [], damaged: true };
  if (a.length < AREAS.zones.len) return bad;
  if (a[0] !== 0x4D || a[1] !== 0x4D || a[2] !== 0x5A || a[3] !== 0x31) return none;
  const count = a[5];
  if (a[4] !== 1 || count > ZONE_MAX || a[6] || u16(a, 8) !== CHANNEL_COUNT) return bad;
  let crc = crc16(a.subarray(0, 62));
  const zones = [];
  for (let z = 0; z < count; z++) {
    const name = zoneNameAt(a, ZONE_NAMES_AT + 16 * z);
    if (!name) return bad;
    crc = crc16(a.subarray(ZONE_NAMES_AT + 16 * z, ZONE_NAMES_AT + 16 * z + 16), crc);
    zones.push({ name, members: [] });
  }
  for (let z = 0; z < count; z++) {
    const base = ZONE_MAPS_AT + ZONE_MAP_LEN * z;
    // channel 999 has no bit of its own, and three spare bytes follow it
    if ((a[base + 124] & 0x80) || a[base + 125] || a[base + 126] || a[base + 127]) return bad;
    for (let n = 0; n < CHANNEL_COUNT; n++) if ((a[base + (n >> 3)] >> (n & 7)) & 1) zones[z].members.push(n);
    crc = crc16(a.subarray(base, base + ZONE_MAP_LEN), crc);
  }
  if (crc !== u16(a, 62)) return bad;
  return { zones, damaged: false };
}

function zonesNormal(list) {
  const all = list || [];
  if (all.length > ZONE_MAX) throw new Error(`the table holds ${ZONE_MAX} zones`);
  const out = [];
  for (const z of all) {
    const name = String(z.name ?? '');
    const problem = zoneNameProblem(name);
    if (problem) throw new Error(`zone ${out.length + 1}: ${problem}`);
    const members = [...new Set(z.members || [])]
      .filter(n => Number.isInteger(n) && n >= 0 && n < CHANNEL_COUNT)
      .sort((x, y) => x - y);
    out.push({ name, members });
  }
  return out;
}

function sameZoneList(a, b) {
  return a.length === b.length && a.every((z, i) => z.name === b[i].name && z.members.length === b[i].members.length
    && z.members.every((n, k) => n === b[i].members[k]));
}

// The area for a list of zones: header, member counts, CRC-16/XMODEM over header bytes 0-61, the names and the bitmaps,
// FF everywhere else. When oldArea holds the same list, it comes back byte for byte.
export function encodeZones(list, oldArea) {
  const zones = zonesNormal(list);
  if (oldArea && oldArea.length === AREAS.zones.len) {
    const old = decodeZones(oldArea);
    if (!old.damaged && sameZoneList(old.zones, zones)) return new Uint8Array(oldArea);
  }
  const out = new Uint8Array(AREAS.zones.len);
  out[0] = 0x4D; out[1] = 0x4D; out[2] = 0x5A; out[3] = 0x31;      // "MMZ1"
  out[4] = 1;                                                     // version
  out[5] = zones.length;
  out[6] = out[7] = 0;                                            // flags
  put16(out, 8, CHANNEL_COUNT);
  zones.forEach((z, i) => {
    const at = ZONE_NAMES_AT + 16 * i;
    for (let k = 0; k < ZONE_NAME_LEN && k < z.name.length; k++) out[at + k] = z.name.charCodeAt(k);
    put16(out, at + 12, z.members.length);
    const base = ZONE_MAPS_AT + ZONE_MAP_LEN * i;
    for (const n of z.members) out[base + (n >> 3)] |= 1 << (n & 7);
  });
  let crc = crc16(out.subarray(0, 62));
  crc = crc16(out.subarray(ZONE_NAMES_AT, ZONE_NAMES_AT + 16 * zones.length), crc);
  crc = crc16(out.subarray(ZONE_MAPS_AT, ZONE_MAPS_AT + ZONE_MAP_LEN * zones.length), crc);
  put16(out, 62, crc);
  out.fill(0xFF, 64, ZONE_NAMES_AT);
  out.fill(0xFF, ZONE_NAMES_AT + 16 * zones.length, ZONE_MAPS_AT);
  out.fill(0xFF, ZONE_MAPS_AT + ZONE_MAP_LEN * zones.length);
  return out;
}

// The zones of a codeplug, as a list of {name, members}. A blank or damaged table is an empty list.
export function zonesOf(cp) { return decodeZones(cp.zones).zones; }

// Replace the table in a codeplug. The bytes stay as they were when the list is the one the area already holds.
export function setZones(cp, list) {
  const out = encodeZones(list, cp.zones);
  if (out.length === cp.zones.length) cp.zones.set(out); else cp.zones = out;
  return out;
}

// Put a channel in a zone or take it out; false when nothing changed.
export function setZoneMember(cp, z, slot, on) {
  const zones = zonesOf(cp);
  if (z < 0 || z >= zones.length || slot < 0 || slot >= CHANNEL_COUNT) return false;
  const members = zones[z].members, has = members.includes(slot);
  if (has === !!on) return false;
  zones[z].members = on ? [...members, slot].sort((a, b) => a - b) : members.filter(n => n !== slot);
  setZones(cp, zones);
  return true;
}

// Channel n is in which zones: a Map from slot to the zone numbers, for a list to show.
export function zoneIndex(cp) {
  const out = new Map();
  zonesOf(cp).forEach((z, i) => {
    for (const n of z.members) {
      if (!out.has(n)) out.set(n, []);
      out.get(n).push(i);
    }
  });
  return out;
}

// Membership follows the channel record: pairs are [from, to], with to null for a channel that is gone. A table that
// does not check out is left as it is.
export function remapZones(cp, pairs) {
  if (!pairs.length) return false;
  const { zones, damaged } = decodeZones(cp.zones);
  if (damaged || !zones.length) return false;
  const map = new Map(pairs);
  let touched = false;
  for (const zone of zones) {
    const next = [];
    for (const n of zone.members) {
      if (!map.has(n)) { next.push(n); continue; }
      touched = true;
      const to = map.get(n);
      if (to != null) next.push(to);
    }
    zone.members = [...new Set(next)].sort((a, b) => a - b);
  }
  if (touched) setZones(cp, zones);
  return touched;
}

// Deleted channels leave their zones.
export function dropZones(cp, slots) {
  const { zones, damaged } = decodeZones(cp.zones);
  if (damaged || !zones.length) return false;
  const gone = new Set(slots);
  let touched = false;
  for (const zone of zones) {
    const next = zone.members.filter(n => !gone.has(n));
    if (next.length !== zone.members.length) { zone.members = next; touched = true; }
  }
  if (touched) setZones(cp, zones);
  return touched;
}

/* ---------------------------------------------------------------------------------------------- validation */

export function freqProblem(f) {
  if (!f) return 'no frequency';
  if (f < FREQ_MIN) return 'below 18 MHz';
  if (f > FREQ_MAX) return 'above 1300 MHz';
  if (f > FREQ_GAP_LO && f < FREQ_GAP_HI) return 'in the gap between 660 and 840 MHz';
  if (f > FREQ_SAVED_MAX) return 'above 999.99999 MHz, which a channel cannot hold';
  return '';
}

export function inHamBand(f) {
  return HAM_BANDS.some(([lo, hi]) => f >= lo && f <= hi);
}

// Why the radio would refuse to transmit this channel, or '' if it would not (src/radio/txlock.c TXLOCK_Check).
// lock is what the radio shows in its menu: {mode: 'HAM', region: 'US'}. Without it nothing is claimed.
export function txBlock(ch, lock) {
  if (!lock || !ch.tx) return '';
  const f = ch.tx, { mode } = lock;
  if (mode === 'UNLOCKED') return '';
  if (mode === 'LOCKED') return 'all transmit is off';
  // a build with one fixed region does not list REGION: the local service's name still tells it
  const region = lock.region || (/GMRS/.test(mode) ? 'US' : /PMR/.test(mode) ? 'EU/UK' : /CB/.test(mode) ? 'AU' : '');
  const wide = region === 'US' || region === 'AU';
  // region unknown: only claim a block outside the widest bands
  const bands = wide || !region ? [[14400000, 14800000], [42000000, 45000000]] : [[14400000, 14600000], [43000000, 44000000]];
  const ham = bands.some(([lo, hi]) => f >= lo && f < hi);
  if (mode === 'HAM') return ham ? '' : 'not in an amateur band';
  if (mode.startsWith('HAM+') && ham) return '';
  const grid = (base, step, n) => f >= base && (f - base) % step === 0 && (f - base) / step < n;
  const needs = () => (!ch.lowPower ? 'it needs low power' : !ch.narrow ? 'it needs narrow' : '');
  const not = what => (mode.startsWith('HAM+') ? `not in an amateur band or on a ${what} channel` : `not a ${what} channel`);
  if (region === 'US') {
    if (grid(46256250, 2500, 7) || grid(46255000, 2500, 8) || grid(46755000, 2500, 8)) return '';
    return grid(46756250, 2500, 7) ? needs() : not('GMRS');
  }
  if (region === 'EU/UK') return grid(44600625, 1250, 16) ? needs() : not('PMR446');
  if (region === 'AU') {
    if (!grid(47642500, 1250, 80)) return not('UHF CB');
    if (f >= 47693750 && f <= 47698750) return 'that UHF CB channel is for data only';
    return ch.narrow ? '' : 'it needs narrow';
  }
  return '';
}

// src/app/program.c answers 0x9040 with 'T', the TxLock_t and the Region_t. Older firmware sends FF: null, no warning.
export async function readTxLock(link) {
  const d = await readBlock(link, 0x9040, 4);
  const region = ['ITU', 'US', 'EU/UK', 'AU'][d[2]];
  if (d[0] !== 0x54 || !region || d[1] > 4) return null;
  const local = { US: 'GMRS', 'EU/UK': 'PMR446', AU: 'UHF CB' }[region] || '-';
  return { mode: ['LOCKED', 'HAM', local, 'HAM+' + local, 'UNLOCKED'][d[1]], region };
}

export function validateChannel(ch, lock) {
  const errors = [], warnings = [];
  const p = freqProblem(ch.rx);
  if (p) errors.push('Receive: ' + p + '.');
  if (ch.tx) {
    const q = freqProblem(ch.tx);
    if (q) errors.push('Transmit: ' + q + '.');
    else {
      const why = txBlock(ch, lock);
      if (why) warnings.push(`Saved, but the radio will not transmit here: ${why} (its TX lock is ${lock.mode}).`);
    }
  }
  if (ch.name.length > 16) errors.push('The name holds 16 characters.');
  if (/[^\x20-\x7E]/.test(ch.name)) errors.push('The name is plain ASCII only.');
  if (toneKind(ch.rxTone) === TONE_NONE && ch.rxTone) errors.push('The receive tone is not one the radio has.');
  if (toneKind(ch.txTone) === TONE_NONE && ch.txTone) errors.push('The transmit tone is not one the radio has.');
  if (ch.step > 8) errors.push('The step is not one the radio has.');
  if (ch.squelch > 9) errors.push('The squelch is 0 to 9.');
  return { errors, warnings };
}

/* ---------------------------------------------------------------------------------------------- settings */

// Only settings whose byte and value list this page can confirm from src/app/app.c (SET_ITEMS) and
// src/store/settings.h. Everything else in the 64 bytes is left exactly as it is.
const onOff = ['Off', 'On'];
export const SETTINGS = [
  { off: 0x00, name: 'Squelch', kind: 'number', min: 0, max: 9 },
  { off: 0x01, name: 'Battery save', kind: 'list', options: onOff },
  { off: 0x03, name: 'Backlight', kind: 'list', options: ['Always', '5 s', '10 s', '15 s', '20 s', '30 s', '1 min', '2 min', '5 min'] },
  { off: 0x04, name: 'Dual watch', kind: 'list', options: onOff },
  { off: 0x05, name: 'TX timeout', kind: 'list', options: ['Off', '15 s', '30 s', '45 s', '60 s', '75 s', '90 s', '105 s', '120 s', '135 s', '150 s', '165 s', '180 s'] },
  { off: 0x06, name: 'Beep', kind: 'list', options: onOff },
  { off: 0x09, name: 'Sidetone', kind: 'list', options: ['Off', 'Keys', 'PTT ID', 'Both'] },
  { off: 0x0A, name: 'Scan mode', kind: 'list', options: ['Time', 'Carrier', 'Search'] },
  { off: 0x0B, name: 'PTT ID (VFO)', kind: 'list', options: ['Off', 'At start', 'At end', 'Both'] },
  // Byte values retain stock's order; order controls only the menu presentation.
  { off: 0x0D, name: 'Show A as', kind: 'list', options: ['Name', 'Freq', 'CH #'], order: [0, 2, 1] },
  { off: 0x0E, name: 'Show B as', kind: 'list', options: ['Name', 'Freq', 'CH #'], order: [0, 2, 1] },
  { off: 0x0F, name: 'Busy lock', kind: 'list', options: onOff },
  { off: 0x10, name: 'Auto lock', kind: 'list', options: onOff },
  { off: 0x14, name: 'Tail elimination', kind: 'list', options: onOff },
  { off: 0x15, name: 'Repeater tail', kind: 'list', options: ['0 ms', '100 ms', '200 ms', '300 ms', '400 ms', '500 ms', '600 ms', '700 ms', '800 ms', '900 ms', '1000 ms'] },
  { off: 0x17, name: 'Roger beep', kind: 'list', options: onOff },
  { off: 0x18, name: 'Active side', kind: 'list', options: ['A', 'B'] },
  { off: 0x1B, name: 'Key lock', kind: 'list', options: onOff },
  { off: 0x3A, name: 'VOX', kind: 'list', options: onOff },
  { off: 0x02, name: 'VOX level', kind: 'list', options: ['1', '2', '3', '4', '5', '6', '7', '8', '9'] },
  { off: 0x20, name: 'VOX delay', kind: 'list', options: ['500 ms', '600 ms', '700 ms', '800 ms', '900 ms', '1000 ms', '1100 ms', '1200 ms', '1300 ms', '1400 ms', '1500 ms', '1600 ms', '1700 ms', '1800 ms', '1900 ms', '2000 ms'] },
  { off: 0x39, name: 'DTMF hold', kind: 'list', options: ['3 s', '4 s', '5 s', '6 s', '7 s', '8 s', '9 s', '10 s'] },
  { off: 0x21, name: 'Menu exit', kind: 'list', options: ['5 s', '10 s', '15 s', '20 s', '25 s', '30 s', '35 s', '40 s', '45 s', '50 s', '60 s'] },
];

export function setSetting(cp, def, value) {
  const v = Math.max(0, Math.min(255, value | 0));
  cp.settings[def.off] = v;
}

export function settingText(def, value) {
  if (def.kind === 'number') return value <= def.max ? String(value) : `Unknown (${value})`;
  return value < def.options.length ? def.options[value] : `Unknown (${value})`;
}

/* ---------------------------------------------------------------------------------------------- DTMF, ANI */

export const DTMF_CODES = '0123456789ABCD*#';
export const SEPARATORS = ['A', 'B', 'C', 'D', '*', '#'];
export const GROUP_CODES = ['None', 'A', 'B', 'C', 'D', '*', '#'];
export const DTMF_TIMES = ['50 ms', '100 ms', '200 ms', '300 ms', '400 ms', '500 ms'];   // radio/dtmfseq.h

// A code list holds 0-15 (0-9, A-D, *, #), 0xFF ending (radio/dtmfseq.h), the ID at 0xA000 as the two lists at
// 0xA180 and 0xA190 (store/settings.h).
function codeList(b, at, n) {
  let s = '';
  for (let i = 0; i < n && b[at + i] !== 0xFF; i++) {
    const k = b[at + i];
    s += k < DTMF_CODES.length ? DTMF_CODES[k] : '?';
  }
  return s;
}

export function decodeAni(buf) {
  return {
    id: codeList(buf, 0, 5),
    pttUp: (buf[6] & 1) !== 0,
    pttDown: (buf[6] & 2) !== 0,
    codeTime: buf[7] <= 5 ? buf[7] : 0,
    gapTime: buf[8] <= 5 ? buf[8] : 0,
    separator: buf[9] <= 5 ? buf[9] : 0,
    group: buf[10] <= 6 ? buf[10] : 0,
    up: codeList(buf, 0x180, 16),
    down: codeList(buf, 0x190, 16),
  };
}

// Writes only the bytes this page models: 0-4 the ID codes, 6 the PTT-ID bits, 7-10 the times and codes, and the
// two code lists at 0x180 and 0x190. Byte 5 of the ANI block is not traced (settings.h), so it is kept.
export function encodeAni(ani, buf) {
  const out = buf.slice();
  for (const [at, s, n] of [[0, ani.id, 5], [0x180, ani.up, 16], [0x190, ani.down, 16]]) {
    out.fill(0xFF, at, at + n);
    for (let i = 0; i < n && i < s.length; i++) {
      const k = DTMF_CODES.indexOf(s[i]);
      if (k >= 0) out[at + i] = k;
    }
  }
  out[6] = (out[6] & ~3) | (ani.pttUp ? 1 : 0) | (ani.pttDown ? 2 : 0);
  out[7] = ani.codeTime & 7;
  out[8] = ani.gapTime & 7;
  out[9] = ani.separator & 7;
  out[10] = ani.group & 7;
  return out;
}

/* ---------------------------------------------------------------------------------------------- VFOs */

export function decodeVfo(rec) {
  const v = { freq: 0, offset: 0, shift: 0, rxTone: 0, txTone: 0, power: 0, narrow: false, step: 4, squelch: 0xFF };
  let f = 0;
  for (let i = 0; i < 8; i++) {
    if (rec[i] > 9) return null;
    f = f * 10 + rec[i];
  }
  if (!f) return null;
  v.freq = f;
  let off = 0, ok = true;
  for (let i = 0; i < 7; i++) {
    if (rec[20 + i] > 9) { ok = false; break; }
    off = off * 10 + rec[20 + i];
  }
  v.offset = ok ? off * 10 : 0;
  const sh = (rec[14] >> 5) & 3;
  v.shift = sh === 1 ? 1 : sh === 2 ? -1 : 0;
  v.rxTone = toneNormalise(u16(rec, 8));
  v.txTone = toneNormalise(u16(rec, 10));
  v.power = rec[16] ? 1 : 0;
  v.narrow = (rec[17] & 0x40) !== 0;
  v.step = rec[19] <= 8 ? rec[19] : 4;
  v.squelch = (rec[31] & 0xF0) === 0xA0 && (rec[31] & 0x0F) <= 9 ? rec[31] & 0x0F : 0xFF;
  return v;
}

function putDigits(b, at, n, v) {
  for (let i = n - 1; i >= 0; i--) { b[at + i] = v % 10; v = Math.floor(v / 10); }
}

// Byte 18 is not traced (settings.h): kept while the frequency is unchanged; else 4 on airband, 0 elsewhere.
export function encodeVfo(rec, v) {
  const out = rec.slice();
  const old = decodeVfo(rec);
  out[18] = old && old.freq === v.freq ? rec[18] : v.freq >= 10800000 && v.freq < 13600000 ? 4 : 0;
  putDigits(out, 0, 8, v.freq);
  put16(out, 8, v.rxTone | 0);
  put16(out, 10, v.txTone | 0);
  out[14] = (out[14] & ~0x60) | (v.shift > 0 ? 0x20 : v.shift < 0 ? 0x40 : 0);
  out[16] = v.power ? 1 : 0;
  out[17] = (out[17] & ~0x40) | (v.narrow ? 0x40 : 0);
  out[19] = v.step & 15;
  if (v.squelch <= 9) out[31] = 0xA0 | v.squelch;
  putDigits(out, 20, 7, Math.floor(v.offset / 10));
  return out;
}

/* ---------------------------------------------------------------------------------------------- codeplug */

export function blankCodeplug() {
  return {
    channels: new Uint8Array(AREAS.channels.len).fill(0xFF),
    vfo: new Uint8Array(AREAS.vfo.len),
    settings: new Uint8Array(AREAS.settings.len),
    dtmf: new Uint8Array(AREAS.dtmf.len).fill(0xFF),
    zones: new Uint8Array(AREAS.zones.len).fill(0xFF),
    names: new Uint8Array(AREAS.names.len).fill(0xFF),
    source: '',
  };
}

export function cloneCodeplug(cp) {
  return {
    channels: cp.channels.slice(), vfo: cp.vfo.slice(), settings: cp.settings.slice(), dtmf: cp.dtmf.slice(),
    zones: cp.zones.slice(), names: cp.names.slice(), source: cp.source || '',
  };
}

export function sameCodeplug(a, b) {
  if (!a || !b) return false;
  return Object.keys(AREAS).every(k => a[k].length === b[k].length && a[k].every((v, i) => v === b[k][i]));
}

/* ---------------------------------------------------------------------------------------------- changes */

function writeAllowed(addr, len) {
  for (const area of Object.values(AREAS)) {
    if (addr >= area.addr && addr + len <= area.addr + area.len) return true;
  }
  return false;
}

function allFF(b, off, n) {
  for (let i = 0; i < n; i++) if (b[off + i] !== 0xFF) return false;
  return true;
}

function differs(a, b) {
  if (!a || !b || a.length !== b.length) return true;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return true;
  return false;
}

// The 64-byte blocks that differ between two codeplugs: the other areas in address order, then the zone table.
export function changedBlocks(radio, edited) {
  const out = [];
  for (const [name, area] of Object.entries(AREAS)) {
    if (name === 'zones') continue;
    const a = radio[name], b = edited[name];
    if (!a || !b) continue;
    for (let off = 0; off < area.len; off += BLOCK) {
      const n = Math.min(BLOCK, area.len - off);
      let diff = false;
      for (let i = 0; i < n; i++) if (a[off + i] !== b[off + i]) { diff = true; break; }
      if (!diff) continue;
      const data = new Uint8Array(n);
      data.set(b.subarray(off, off + n));
      out.push({ area: name, addr: area.addr + off, data });
    }
  }
  // Writing 0xC000 empties the whole sector on the radio (src/app/program.c), so a changed table goes as a whole:
  // every block of it that holds something, the header block first even when it is blank, after all other areas.
  const zs = AREAS.zones;
  if (differs(radio.zones, edited.zones)) {
    for (let off = 0; off < zs.len; off += BLOCK) {
      const n = Math.min(BLOCK, zs.len - off);
      if (off && allFF(edited.zones, off, n)) continue;
      const data = new Uint8Array(n);
      data.set(edited.zones.subarray(off, off + n));
      out.push({ area: 'zones', addr: zs.addr + off, data });
    }
  }
  return out;
}

// What a write would do, for the page to show before it asks.
export function changeSummary(radio, edited) {
  let added = 0, changed = 0, removed = 0;
  for (let i = 0; i < CHANNEL_COUNT; i++) {
    const a = getChannel(radio, i), b = getChannel(edited, i);
    if (!a && b) added++;
    else if (a && !b) removed++;
    else if (a && b) {
      if (a.name !== b.name) { changed++; continue; }
      const x = channelAt(radio, i), y = channelAt(edited, i);
      for (let k = 0; k < CHANNEL_SIZE; k++) if (x[k] !== y[k]) { changed++; break; }
    }
  }
  const bytes = (k) => radio[k].reduce((n, v, i) => n + (v !== edited[k][i] ? 1 : 0), 0);
  const za = decodeZones(radio.zones).zones, zb = decodeZones(edited.zones).zones;
  let zones = 0;
  for (let i = 0; i < Math.max(za.length, zb.length); i++) {
    const x = za[i], y = zb[i];
    if (!x || !y || x.name !== y.name || x.members.length !== y.members.length
        || x.members.some((n, k) => n !== y.members[k])) zones++;
  }
  return {
    added, changed, removed, zones,
    settings: bytes('settings'), vfo: bytes('vfo'), dtmf: bytes('dtmf'),
    blocks: changedBlocks(radio, edited).length,
  };
}

export function summaryText(s) {
  const parts = [`${s.added} channel${s.added === 1 ? '' : 's'} added`,
    `${s.changed} changed`, `${s.removed} removed`];
  if (s.zones) parts.push(`${s.zones} zone${s.zones === 1 ? '' : 's'} changed`);
  if (s.settings) parts.push(`${s.settings} setting byte${s.settings === 1 ? '' : 's'} changed`);
  if (s.vfo) parts.push('the VFOs changed');
  if (s.dtmf) parts.push('DTMF or ANI changed');
  return `${parts.join(', ')}. ${s.blocks} block${s.blocks === 1 ? '' : 's'} written.`;
}

/* ---------------------------------------------------------------------------------------------- the cable */

const KEY = [0x43, 0x4F, 0x20, 0x37];   // "CO 7"
const ACK = 0x06;

// XOR with "CO 7", the key byte cycling, except where the key byte is a space or the data byte is 00, FF, the key
// byte or its inverse. Its own inverse (src/app/program.c scramble).
export function scramble(bytes, base = 0) {
  const out = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    const k = KEY[(base + i) & 3], b = bytes[i];
    out[i] = k !== 0x20 && b !== 0x00 && b !== 0xFF && b !== k && b !== ((~k) & 0xFF) ? b ^ k : b;
  }
  return out;
}

const now = () => (globalThis.performance ? performance.now() : Date.now());
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function readN(link, n, ms) {
  const end = now() + ms;
  let buf = new Uint8Array(0);
  while (buf.length < n && now() < end) {
    const got = await link.read(Math.max(1, Math.min(250, end - now())));
    if (got && got.length) {
      const b = new Uint8Array(buf.length + got.length);
      b.set(buf); b.set(got, buf.length); buf = b;
    } else {
      await sleep(2);
    }
  }
  return buf;
}

async function readAck(link, what, ms = 3000) {
  const r = await readN(link, 1, ms);
  if (!r.length) throw new Error(`no answer ${what}`);
  if (r[0] !== ACK) throw new Error(`the radio refused ${what} (0x${r[0].toString(16)}). Is the radio built with saving?`);
}

// The radio looks for the hello in its main loop (src/app/program.c PROGRAM_Poll).
export async function hello(link, log = () => {}) {
  const text = new TextEncoder().encode(HELLO_TEXT);
  for (let i = 0; i < 4; i++) {
    await link.read(0);
    await link.write(text);
    // A second hello inside a session is read by the radio as commands ("PROG" is a picture read) and answered, so
    // wait long enough for a slow link, and throw away whatever else comes before the first block is asked for.
    const r = await readN(link, 1, link.link?.ble ? 3500 : 1500);
    if (r.includes(ACK)) { await quiet(link); return true; }
    log(`no answer to the hello (try ${i + 1} of 4)`);
  }
  if (link.link?.ble) throw new Error('The radio did not answer over Bluetooth. On the radio open MENU, BLUETOOTH, '
    + 'BT CPS (older copies: BT CHIRP) and leave it open, then try again. Newer firmware answers without it.');
  throw new Error('The radio did not answer. It has to be on and running Open-UV5R-Mini, on its main screen, with ' +
    'the cable in. Another program may hold the cable.');
}

export async function end(link) { try { await link.write(new Uint8Array([0x45])); } catch { /* it ends on quiet too */ } }

export async function readBlock(link, addr, len) {
  if (!((addr === 0x9040 || addr === 0x9044) && len === 4) && (!writeAllowed(addr, len) || addr + len > 0x10000)) throw new Error(`refusing to read 0x${addr.toString(16)}`);
  const head = [0x52, addr >> 8, addr & 0xFF, len];
  let got = new Uint8Array(0);
  for (let tryN = 0; tryN < 3; tryN++) {
    await link.write(new Uint8Array(head));
    // the reply is looked for, not assumed to start the stream: a Bluetooth link can still be delivering other bytes
    const end = now() + 3000;
    got = new Uint8Array(0);
    while (now() < end) {
      for (let i = 0; i + 4 + len <= got.length; i++) {
        if (head.every((v, k) => got[i + k] === v)) return scramble(got.subarray(i + 4, i + 4 + len));
      }
      const more = await link.read(100);
      if (more && more.length) {
        const j = new Uint8Array(got.length + more.length);
        j.set(got); j.set(more, got.length); got = j;
      } else await sleep(2);
    }
    await quiet(link);
  }
  const seen = [...got.subarray(0, 8)].map(v => v.toString(16).padStart(2, '0')).join(' ');
  throw new Error(`no good answer for the read at 0x${addr.toString(16)} (${got.length} bytes came${seen ? ': ' + seen : ''})`);
}

// until nothing has come for 300 ms (3 s at most)
async function quiet(link) {
  const end = now() + 3000;
  let last = now();
  while (now() < end && now() - last < 300) {
    const more = await link.read(50);
    if (more && more.length) last = now(); else await sleep(10);
  }
}

export async function writeBlock(link, addr, data) {
  if (addr >= 0xD000 && addr < 0xF000 && !longNameLinks.has(link) && !await hasLongNames(link))
    throw new Error('refusing long-name write: this radio has no 16-character name extension');
  if (!writeAllowed(addr, data.length)) throw new Error(`refusing to write 0x${addr.toString(16)}`);
  const f = new Uint8Array(4 + data.length);
  f.set([0x57, addr >> 8, addr & 0xFF, data.length]);
  f.set(scramble(data), 4);
  await link.write(f);
  try {
    await readAck(link, `the block at 0x${addr.toString(16)}`);
  } catch (e) {
    const zs = AREAS.zones;
    if (/refused/.test(e.message) && addr >= zs.addr && addr + data.length <= zs.addr + zs.len) {
      throw new Error(`The radio refused the zone block at 0x${addr.toString(16)}: its firmware has no zones. ` +
        'Update the system on the Apps page, then write again.');
    }
    throw e;
  }
}

// Every area, in whole 64-byte blocks. The link is left open (end it with end()).
export async function readCodeplug(link, { progress = () => {}, log = () => {} } = {}) {
  await hello(link, log);
  const cp = blankCodeplug();
  const namesSupported = await hasLongNames(link);
  const total = Object.entries(AREAS).filter(([name]) => name !== 'names' || namesSupported)
    .reduce((n, [, a]) => n + a.len, 0);
  let done = 0;
  for (const [name, area] of Object.entries(AREAS)) {
    if (name === 'names' && !namesSupported) continue;
    for (let off = 0; off < area.len; off += BLOCK) {
      const n = Math.min(BLOCK, area.len - off);
      const data = await readBlock(link, area.addr + off, n);
      cp[name].set(data, off);
      done += n;
      progress(done / total);
    }
  }
  cp.source = 'radio';
  return cp;
}

// Write what changed, then read every written block back and compare (the page's safety rule 3).
// A session ends by itself after 3 s of quiet (program.c), which a confirm box easily takes, and what the radio holds in
// its sector buffer reaches the flash only when the session ends. So: a new session to write, and another to read back.
async function reopen(link, log) {
  await end(link);
  await new Promise(r => setTimeout(r, 400));
  await hello(link, log);
}

const longNameLinks = new WeakSet();
async function hasLongNames(link) {
  const cap = await readBlock(link, 0x9044, 4);
  const supported = cap.every((v, i) => v === [85, 73, 78, 49][i]);
  if (supported) longNameLinks.add(link); else longNameLinks.delete(link);
  return supported;
}

export async function writeChanges(link, changes, { progress = () => {}, readBack = true, log = () => {} } = {}) {
  await reopen(link, log);
  if (changes.some(c => c.addr >= 0xD000 && c.addr < 0xF000) && !await hasLongNames(link))
    throw new Error('This radio does not support 16-character names. Enable the 16-character names option when building its firmware.');
  for (let i = 0; i < changes.length; i++) {
    const c = changes[i];
    await writeBlock(link, c.addr, c.data);
    if (log && i % 25 === 0) log(`written 0x${c.addr.toString(16)}`);
    progress((i + 1) / changes.length);
  }
  if (readBack) {
    await reopen(link, log);
    for (const c of changes) {
      const back = await readBlock(link, c.addr, c.data.length);
      for (let i = 0; i < c.data.length; i++) {
        if (back[i] !== c.data[i]) throw new Error(`the read back differs at 0x${(c.addr + i).toString(16)}`);
      }
    }
  }
  return changes.length;
}

/* ---------------------------------------------------------------------------------------------- CHIRP CSV */

export const CSV_HEAD = ['Location', 'Name', 'Frequency', 'Duplex', 'Offset', 'Tone', 'rToneFreq', 'cToneFreq',
  'DtcsCode', 'DtcsPolarity', 'RxDtcsCode', 'CrossMode', 'Mode', 'TStep', 'Skip', 'Power', 'Comment', 'URCALL',
  'RPT1CALL', 'RPT2CALL', 'DVCODE'];            // chirp_common.Memory.CSV_FORMAT

function csvCell(v) {
  const s = String(v ?? '');
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function csvRows(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.length > 1 || row[0] !== '') rows.push(row);
  return rows;
}

// CHIRP's meaning of its tone columns (chirp_common.split_tone_decode): "Tone" sends rToneFreq, "TSQL" uses cToneFreq
// both ways, "DTCS" one code both ways, and "Cross" names each side: send first, receive after "->". The tone and code
// columns must always hold a value: CHIRP refuses a row with one left empty.
function csvTones(ch) {
  const tx = toneKind(ch.txTone), rx = toneKind(ch.rxTone);
  const dcs = k => k === TONE_DCS_N || k === TONE_DCS_I;
  const code = t => { const c = toneCode(t); return String((c >> 6) & 7) + ((c >> 3) & 7) + (c & 7); };
  const hz = t => (t / 10).toFixed(1);
  const o = { tone: '', r: '88.5', c: '88.5', code: '023', pol: 'NN', rxCode: '023', cross: 'Tone->Tone' };
  o.pol = (tx === TONE_DCS_I ? 'R' : 'N') + (rx === TONE_DCS_I ? 'R' : 'N');
  if (tx === TONE_NONE && rx === TONE_NONE) return o;
  if (tx === TONE_CTCSS && rx === TONE_NONE) return { ...o, tone: 'Tone', r: hz(ch.txTone) };
  if (tx === TONE_CTCSS && rx === TONE_CTCSS && ch.txTone === ch.rxTone) return { ...o, tone: 'TSQL', c: hz(ch.txTone) };
  if (dcs(tx) && dcs(rx) && toneCode(ch.txTone) === toneCode(ch.rxTone)) return { ...o, tone: 'DTCS', code: code(ch.txTone) };
  if (tx === TONE_CTCSS) o.r = hz(ch.txTone);
  if (dcs(tx)) o.code = code(ch.txTone);
  if (rx === TONE_CTCSS) o.c = hz(ch.rxTone);
  if (dcs(rx)) o.rxCode = code(ch.rxTone);
  const side = k => k === TONE_CTCSS ? 'Tone' : dcs(k) ? 'DTCS' : '';
  return { ...o, tone: 'Cross', cross: side(tx) + '->' + side(rx) };
}

export function csvFromCodeplug(cp) {
  const lines = [CSV_HEAD.join(',')];
  let loc = 0;
  for (const { slot, ch } of channelList(cp)) {
    loc++;
    const t = csvTones(ch);
    const offset = ch.tx && ch.tx !== ch.rx ? Math.abs(ch.tx - ch.rx) : 0;
    lines.push([
      slot + 1, ch.name, (ch.rx / 1e5).toFixed(5),
      ch.tx === 0 ? 'off' : ch.tx === ch.rx ? '' : ch.tx > ch.rx ? '+' : '-',
      (offset / 1e5).toFixed(6), t.tone, t.r, t.c, t.code, t.pol, t.rxCode, t.cross,
      ch.narrow ? 'NFM' : 'FM', ((ch.hasExt && STEPS[ch.step]) || 500) / 100 + '',
      ch.scan ? '' : 'S', ch.lowPower ? '1.0W' : '5.0W', '', '', '', '', '',
    ].map(csvCell).join(','));
    if (loc > CHANNEL_COUNT) break;
  }
  return lines.join('\r\n') + '\r\n';
}

function ctcssFromText(text) {
  const v = parseFloat(String(text ?? '').replace(',', '.'));
  return Number.isFinite(v) ? ctcssFromHz(v) : 0;
}

function dcsFromText(code, reversed) {
  const digits = String(code ?? '').trim();
  if (!/^[0-7]{1,3}$/.test(digits)) return 0;
  const n = parseInt(digits, 8);
  const i = DCS.indexOf(n);
  return i < 0 ? 0 : i + 1 + (reversed ? DCS.length : 0);
}

// A CHIRP generic CSV (chirp/drivers, the "Generic CSV" format) as channels: [{slot, ch}]. slot is -1 for a row
// without a usable Location. Cross tones are not imported: the generic CSV has no CrossMode.
export function channelsFromCsv(text) {
  const rows = csvRows(String(text ?? ''));
  if (!rows.length) throw new Error('the file is empty');
  const head = rows.shift().map(h => h.trim().toLowerCase());
  if (!['location', 'name', 'frequency'].every(k => head.includes(k))) {
    throw new Error('this is not a CHIRP CSV file: no Location, Name and Frequency columns');
  }
  const at = k => head.indexOf(k);
  const get = (row, k) => (at(k) >= 0 ? (row[at(k)] ?? '').trim() : '');
  const out = [];
  for (const row of rows) {
    if (!row.some(c => c.trim())) continue;
    const f = parseFreq(get(row, 'frequency'));
    if (f <= 0) continue;
    const duplex = get(row, 'duplex').toLowerCase();
    const offset = parseFreq(get(row, 'offset')) || 0;
    let tx = f;
    if (duplex === 'off') tx = 0;
    else if (duplex === '+') tx = f + offset;
    else if (duplex === '-') tx = f - offset;
    const mode = get(row, 'mode').toUpperCase();
    const pol = (get(row, 'dtcspolarity') || 'NN').toUpperCase();
    const ch = newChannel({
      rx: f, tx,
      name: get(row, 'name'),
      narrow: mode === 'NFM',
      scan: get(row, 'skip').toUpperCase() !== 'S',
      lowPower: false,
      pttId: 0,
      hasExt: false,
    });
    const tone = get(row, 'tone').toLowerCase();
    const rtone = () => ctcssFromText(get(row, 'rtonefreq')), ctone = () => ctcssFromText(get(row, 'ctonefreq'));
    const dtx = () => dcsFromText(get(row, 'dtcscode'), pol[0] === 'R');
    const drx = column => dcsFromText(get(row, column), pol[1] === 'R');
    if (tone === 'tone') ch.txTone = rtone();
    else if (tone === 'tsql') ch.txTone = ch.rxTone = ctone();
    else if (tone === 'tsql-r') ch.txTone = ctone();        // the radio has no reversed squelch
    else if (tone === 'dtcs') { ch.txTone = dtx(); ch.rxTone = drx('dtcscode'); }
    else if (tone === 'dtcs-r') ch.txTone = dtx();
    else if (tone === 'cross') {
      const [t, r] = (get(row, 'crossmode') || 'Tone->Tone').toLowerCase().split('->');
      ch.txTone = t === 'tone' ? rtone() : t === 'dtcs' ? dtx() : 0;
      ch.rxTone = r === 'tone' ? ctone() : r === 'dtcs' ? drx('rxdtcscode') : 0;
    }
    const watts = parseFloat(get(row, 'power'));
    if (Number.isFinite(watts)) ch.lowPower = watts < 3;
    const step = parseFloat(get(row, 'tstep'));
    if (Number.isFinite(step)) {
      const i = STEPS.findIndex(s => Math.abs(s / 100 - step) < 0.01);
      if (i >= 0) { ch.hasExt = true; ch.step = i; ch.mod = 0; ch.squelch = 0; }
    }
    const loc = parseInt(get(row, 'location'), 10);
    out.push({ slot: Number.isFinite(loc) && loc >= 1 && loc <= CHANNEL_COUNT ? loc - 1 : -1, ch });
  }
  return out;
}

// Put imported channels into a codeplug: each where its Location says, the others (and occupied places) in the
// first free slots.
export function applyCsv(cp, rows) {
  let placed = 0, moved = 0;
  for (const { slot, ch } of rows) {
    let at = slot >= 0 && channelAt(cp, slot)[0] === 0xFF ? slot : firstFreeSlot(cp);
    if (at < 0) break;
    if (slot >= 0 && at !== slot) moved++;
    setChannel(cp, at, ch);
    placed++;
  }
  return { placed, moved };
}

/* ---------------------------------------------------------------------------------------------- backup file */

function b64encode(bytes) {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function b64decode(text) {
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(String(text), 'base64'));
  const s = atob(String(text));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export const BACKUP_FORMAT = 'open-uv5r-mini-cps';

// The page's own file: the five areas as they are, base64, so nothing is lost (safety rule 4).
export function toBackup(cp, note = '') {
  const areas = {};
  for (const k of Object.keys(AREAS)) areas[k] = b64encode(cp[k]);
  return { format: BACKUP_FORMAT, version: 2, saved: new Date().toISOString(), note, areas };
}

export function fromBackup(obj) {
  if (!obj || obj.format !== BACKUP_FORMAT) throw new Error('this is not a CPS backup file');
  if (obj.version !== 1 && obj.version !== 2) throw new Error(`a backup of version ${obj.version}, not 1 or 2`);
  const cp = blankCodeplug();
  for (const [k, area] of Object.entries(AREAS)) {
    // a backup from before the zone table opened: no zones (FF) rather than a file that will not load
    if (typeof obj.areas?.[k] !== 'string' && (k === 'zones' || (k === 'names' && obj.version === 1))) continue;
    if (typeof obj.areas?.[k] !== 'string') throw new Error(`the backup has no ${k}`);
    const b = b64decode(obj.areas[k]);
    if (b.length !== area.len) throw new Error(`the backup's ${k} is ${b.length} bytes, not ${area.len}`);
    cp[k] = b;
  }
  cp.source = obj.note || 'file';
  return cp;
}

/* ---------------------------------------------------------------------------------------------- presets */

// Receive-only where the public may not transmit: NOAA, FRS, GMRS by default, MURS by default, marine.
export const PRESETS = [
  { id: 'noaa', name: 'NOAA weather (receive only)', rxOnly: true, note: 'Seven weather channels, receive only.',
    channels: [['WX1', 16240000], ['WX2', 16242500], ['WX3', 16245000], ['WX4', 16247500], ['WX5', 16250000],
      ['WX6', 16252500], ['WX7', 16255000]] },
  { id: 'call', name: '2 m and 70 cm calling', rxOnly: false, note: 'The national simplex calling frequencies.',
    channels: [['CALL 2M', 14652000], ['CALL 70', 44600000]] },
  { id: 'frs', name: 'FRS (receive only)', rxOnly: true, note: 'The 22 US FRS channels, receive only.',
    channels: [46256250, 46258750, 46261250, 46263750, 46266250, 46268750, 46271250, 46756250, 46758750, 46761250,
      46763750, 46766250, 46768750, 46771250, 46255000, 46257500, 46260000, 46262500, 46265000, 46267500, 46270000,
      46272500].map((f, i) => ['FRS ' + (i + 1), f]) },
  { id: 'gmrs', name: 'GMRS (receive only)', rxOnly: true, note: 'The 16 US GMRS channels, receive only.',
    channels: [46255000, 46257500, 46260000, 46262500, 46265000, 46267500, 46270000, 46272500, 46755000, 46757500,
      46760000, 46762500, 46765000, 46767500, 46770000, 46772500].map((f, i) => ['GMRS ' + (i + 1), f]) },
  { id: 'murs', name: 'MURS (receive only)', rxOnly: true, note: 'The 5 US MURS channels, receive only.',
    channels: [15182000, 15188000, 15194000, 15457000, 15460000].map((f, i) => ['MURS ' + (i + 1), f]) },
  { id: 'marine', name: 'Marine VHF (receive only)', rxOnly: true, note: 'Channels 1 to 17, receive only.',
    channels: [15605000, 15610000, 15615000, 15620000, 15625000, 15630000, 15635000, 15640000, 15645000, 15650000,
      15655000, 15660000, 15665000, 15670000, 15675000, 15680000, 15685000].map((f, i) => ['MAR ' + (i + 1), f]) },
];

export function presetChannels(preset, rxOnly = preset.rxOnly) {
  return preset.channels.map(([name, f]) => newChannel({ rx: f, tx: rxOnly ? 0 : f, name, scan: true }));
}

export function insertPreset(cp, preset, rxOnly) {
  const list = presetChannels(preset, rxOnly);
  let n = 0;
  for (const ch of list) {
    const at = firstFreeSlot(cp);
    if (at < 0) break;
    setChannel(cp, at, ch);
    n++;
  }
  return n;
}

/* ---------------------------------------------------------------------------------------------- sorting */

// Put the given slots' channels back in a new order, in the same slots. key: 'freq' or 'name'. The 32-byte records
// move as they are, so every byte the page does not model goes with its channel.
export function sortSlots(cp, slots, key) {
  const items = slots.map(slot => ({ slot, rec: channelAt(cp, slot).slice(), ext: cp.names.slice(slot * 8, slot * 8 + 8), ch: getChannel(cp, slot) })).filter(x => x.ch);
  items.sort((a, b) => key === 'name'
    ? (a.ch.name || '').localeCompare(b.ch.name || '', undefined, { sensitivity: 'base' }) || a.ch.rx - b.ch.rx
    : a.ch.rx - b.ch.rx || (a.ch.name || '').localeCompare(b.ch.name || ''));
  const pairs = [];
  items.forEach((x, i) => { if (x.slot !== slots[i]) pairs.push([x.slot, slots[i]]); });
  items.forEach((x, i) => { cp.channels.set(x.rec, slots[i] * CHANNEL_SIZE); cp.names.set(x.ext, slots[i] * 8); });
  remapZones(cp, pairs);                          // a channel keeps its zones where it goes
  return items.length;
}

// Move every used channel to the lowest free slots, in order, records as they are.
export function compact(cp) {
  const recs = channelList(cp).map(x => ({ slot: x.slot, rec: channelAt(cp, x.slot).slice(), ext: cp.names.slice(x.slot * 8, x.slot * 8 + 8) }));
  cp.channels.fill(0xFF);
  cp.names.fill(0xFF);
  const pairs = [];
  recs.forEach((x, i) => {
    cp.channels.set(x.rec, i * CHANNEL_SIZE);
    cp.names.set(x.ext, i * 8);
    if (x.slot !== i) pairs.push([x.slot, i]);
  });
  remapZones(cp, pairs);
  return recs.length;
}
