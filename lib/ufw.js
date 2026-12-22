// The .ufw tools for the web flasher, ported from our Python ones (same rules, same checks):
//   tools/jl_ufw_unpack.py  jl_crypt
//   tools/ufwpatch.py       applyPatch (MM9PDY's to-stock patch: stock .ufw -> flashable base with the loader)
//   tools/mkufw.py          mkufw (our app into the base's app slot; refuses an app without an update mode)
//   tools/ufwcheck.py       ufwcheck (every CRC)
//   tools/uv5r_flasher.py   updateModeStatus, checkImage (what must pass before anything is sent to a radio)
// Runs in the browser and in Node (tests). Nothing here talks to a radio.

// The two kinds of radio. Everything that differs between them on the page is in here; no file of one kind passes for
// the other (its stock file, loader, app window and the update mode's marker are all checked against its own kind).
export const KINDS = {
  nrf: {
    kind: 1, label: 'NRF', stockName: 'V0.27', stockFile: 'stock-nrf-v0.27-hw1.7.ufw', base: 'nrf-v0.27', vm: 0x94000,
    stockSha: '811b4b37253e0685c7efbd3ff0a24aac2bcad223e5453d95b5bfc3f42c089128',
    windows: [[0x4100, 0x7BBC8], [0x4000, 0x4004], [0x4020, 0x4024]],
    loaders: {
      '957bb486bb1d8cb5c971e366cd5c45a6da3c64fe611203096b56bb799ab02372': 'L2 (1.1.0)',
      '1e6c3e0d563a50f38caa2972c773ccdff99aa875c1e9098cc923be1cb5b6193e': 'L2-v2',
    },
    writes: [[0x1000, 0x7C000], [0xFA000, 0xFE000]], goal: 'all', loaderText: 'L2 1.1.0',
  },
  nrfb: {
    kind: 2, label: 'NRFB', stockName: 'V0.04', stockFile: 'stock-nrfb-v0.04-hw1.7.ufw', base: 'nrfb-v0.04', vm: 0x95000,
    stockSha: '02419efb44081227faeccf1525bca0e6b0340c9d988ab80b2141c2ee48a7f74e',
    windows: [[0x4100, 0x7BE1C], [0x4000, 0x4004], [0x4020, 0x4024]],
    loaders: { 'b314ace5106ed3b5ec67846b38d7bf8e65415824343b24650622efb8bdc604dd': 'L1-v2 (1.0.0)' },
    writes: [[0x1000, 0x7C000], [0xF9000, 0xFD000]], goal: 'nrfb', loaderText: 'L1-v2 1.0.0',
  },
  // NRFB shipped with V0.05: the same layout and firmware as V0.04, another loader (tools/uv5r_flasher.py KINDS).
  // The radio says the same kind (2) as nrfb, so what is found by that number is nrfb; only the cable page differs.
  nrfb05: {
    kind: 2, label: 'NRFB', stockName: 'V0.05', stockFile: 'stock-nrfb-v0.05-hw1.7.ufw', base: 'nrfb-v0.05', vm: 0x95000,
    stockSha: '054bddccd181b615b6f367179fada95f67b4f1b8611153e4f3d2836b86222772',
    windows: [[0x4100, 0x7BE4C], [0x4000, 0x4004], [0x4020, 0x4024]],
    loaders: { 'bb3e038cde0412127992206cb1461b6ce7bc5e21273c1f2b0d2a09a46ca649da': 'NRFB V0.05 (1.1.2)' },
    writes: [[0x1000, 0x7C000], [0xF9000, 0xFD000]], goal: 'nrfb', loaderText: '1.1.2',
  },
};
// NRF radios of hardware V1.0: their own V0.26 file, with the loader of the V0.27 patch (applyPatch).
export const APP_LEN_V026 = 0x77A48, V026_APP_SHA = '9b463bf86b2c27c59f362920e7c453c22960c9be911aa3b9aa96020400ba01bf';
const V026_RESULT_SHA = '4fcabc1cad0b3f07d0d955ca53771adf0b25f077f19be807ad38a6f26ac8ef05';
KINDS.nrfhw10 = {
  ...KINDS.nrf, stockName: 'V0.26', stockFile: 'stock-nrf-v0.26-hw1.0.ufw', v026: true,
  stockSha: '6374eecbdbff950f874c80b828f5b4e5c79ca17e35b18ed97647ee39536198f1',
};
export const FLASH_SOC = 0x1000;
export const AREA_START = 0x4000, AREA_END = 0x7C000;
export const APP_AREA = 0x3000, CHIP_KEY = 0xB50F, APP_BIN_OFFSET = 0x100, APP_BASE = 0x01E00100;
const STOCK_UPDATE_CODE = [
  [0x01E492C0, 0x01E4948C], [0x01E4917A, 0x01E491C2], [0x01E42AF2, 0x01E42D30], [0x01E42EE4, 0x01E42F6C],
  [0x01E43206, 0x01E432E6], [0x01E431A2, 0x01E431EE], [0x01E433C8, 0x01E43426], [0x01E43590, 0x01E43676],
  [0x01E59374, 0x01E59546], [0x01E68F1A, 0x01E693FC], [0x01E6AAAC, 0x01E6AAAC + 53492],
];
const OUR_MARKER = enc('OPENUV5R-UPDATE-MODE/1 writes=');
export const RESCUE_WARNING =
  "WARNING: this image's cable update mode has not been proven on a radio. If it does not work, this radio can NOT " +
  'be flashed again over the cable. The only way back is to open the case and use the ROM USB rescue mode: wires ' +
  'soldered to the G, M and P pads, a USB key sender (an ESP32 with tools/jl_usbkey) and a full backup of this ' +
  "radio's flash made beforehand (docs/TESTING.md, roadmap 1.8). Without all of that, do not continue.";
const MAX_EDITS = 4096, MAX_RESULT = 4 * 1024 * 1024;   // as tools/ufwpatch.py

export class UfwError extends Error {}

function enc(s) { return new TextEncoder().encode(s); }
function latin1(b) { let s = ''; for (const x of b) s += String.fromCharCode(x); return s; }
export function hex(b) { return Array.from(b, x => x.toString(16).padStart(2, '0')).join(''); }
export function unhex(s) {
  if (s.length % 2) throw new UfwError('odd hex length');
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) {
    const v = parseInt(s.substr(i * 2, 2), 16);
    if (Number.isNaN(v)) throw new UfwError('bad hex');
    out[i] = v;
  }
  return out;
}
export async function sha256(b) {
  return hex(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', b)));
}
const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const p16 = (b, o, v) => { b[o] = v & 0xFF; b[o + 1] = (v >> 8) & 0xFF; };
const p32 = (b, o, v) => { b[o] = v & 0xFF; b[o + 1] = (v >>> 8) & 0xFF; b[o + 2] = (v >>> 16) & 0xFF; b[o + 3] = (v >>> 24) & 0xFF; };
function find(hay, needle, from = 0) {
  outer: for (let i = from; i <= hay.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}
function eq(a, b) { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; }
function cstr(b) { const i = b.indexOf(0); return latin1(i < 0 ? b : b.subarray(0, i)); }

// CRC16-CCITT, poly 0x1021, init 0 (XMODEM), table-driven
const CRC_T = new Uint16Array(256);
for (let i = 0; i < 256; i++) {
  let c = i << 8;
  for (let k = 0; k < 8; k++) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xFFFF : (c << 1) & 0xFFFF;
  CRC_T[i] = c;
}
export function crc16(data, crc = 0) {
  for (let i = 0; i < data.length; i++) crc = ((crc << 8) & 0xFFFF) ^ CRC_T[((crc >> 8) ^ data[i]) & 0xFF];
  return crc;
}

// JieLi ENC: XOR with a CRC16-CCITT LFSR keystream
export function jlCrypt(buf, key = 0xFFFF) {
  const out = new Uint8Array(buf.length);
  for (let i = 0; i < buf.length; i++) {
    out[i] = buf[i] ^ (key & 0xFF);
    key = ((key << 1) ^ (key & 0x8000 ? 0x1021 : 0)) & 0xFFFF;
  }
  return out;
}

export function appAreaCrypt(data, start) {
  if (start % 32) throw new Error('start must be a multiple of 32');
  const out = new Uint8Array(data.length);
  for (let s = 0; s < data.length; s += 32) {
    out.set(jlCrypt(data.subarray(s, s + 32), CHIP_KEY ^ (((start + s) >> 2) & 0xFFFF)), s);
  }
  return out;
}

// .ufw container: header, records; {name: {off, len, crc, recOff, rec}}
export function ufwFiles(u) {
  const hdr = jlCrypt(u.subarray(0, 0x40));
  const n = u16(hdr, 8);
  const files = {};
  for (let i = 0; i < n; i++) {
    const recOff = 0x40 + 0x50 * i;
    const r = jlCrypt(u.subarray(recOff, recOff + 0x50));
    files[cstr(r.subarray(0x40))] = { off: u32(r, 8), len: u32(r, 12), crc: u16(r, 4), recOff, rec: r };
  }
  return { hdr, n, files };
}

// --- tools/ufwpatch.py apply
function refreshCrcs(img) {
  const hdr = jlCrypt(img.subarray(0, 0x40));
  const { n, files } = ufwFiles(img);
  const fr = files['flash.bin'];
  p16(fr.rec, 4, crc16(img.subarray(fr.off, fr.off + fr.len)));
  img.set(jlCrypt(fr.rec), fr.recOff);
  p16(hdr, 2, crc16(img.subarray(0x40, 0x40 + 0x50 * n)));
  p16(hdr, 0, crc16(hdr.subarray(2, 0x40)));
  img.set(jlCrypt(hdr), 0);
}

export async function applyPatch(p, stock) {
  if (p.name !== 'baofeng-uv5rmini-firmware' || p.format !== 1) throw new UfwError('not a baofeng-uv5rmini-firmware format 1 patch');
  const st = p.stock['.ufw'], rs = p.result['.ufw'];
  // the V0.26 file has the same container as V0.27's, so the same change applies; its CRCs over flash.bin differ
  const v026 = p.base === 'nrf-v0.27' && await sha256(stock) === KINDS.nrfhw10.stockSha;
  if (!v026 && (stock.length !== st.size || await sha256(stock) !== st.sha256)) throw new UfwError('the stock file does not match the patch');
  const trunc = p.truncate;
  if (trunc > stock.length || p.edits.length > MAX_EDITS) throw new UfwError('patch malformed');
  const out = new Uint8Array(stock);
  let last = 0;
  for (const e of p.edits) {
    const d = unhex(e.hex);
    if (!d.length || e.offset < last || e.offset + d.length > trunc) throw new UfwError('patch malformed: edit at 0x' + e.offset.toString(16));
    out.set(d, e.offset);
    last = e.offset + d.length;
  }
  const app = unhex(p.append);
  const res = new Uint8Array(trunc + app.length);
  res.set(out.subarray(0, trunc));
  res.set(app, trunc);
  if (v026) refreshCrcs(res);
  if (res.length > MAX_RESULT || res.length !== rs.size || await sha256(res) !== (v026 ? V026_RESULT_SHA : rs.sha256)) throw new UfwError('result does not match the patch');
  return res;
}

// --- tools/uv5r_flasher.py update_mode_status: ['stock' | 'ours' | 'none', detail]
export function updateModeStatus(app, stockApp, kind = 'nrf') {
  if (!app || !app.length) return ['none', 'no app'];
  if (stockApp && eq(app, stockApp)) return ['stock', 'the stock app, unchanged'];
  if (kind === 'nrf' && stockApp && STOCK_UPDATE_CODE.every(([lo, hi]) => hi - APP_BASE <= app.length &&
      eq(app.subarray(lo - APP_BASE, hi - APP_BASE), stockApp.subarray(lo - APP_BASE, hi - APP_BASE)))) {
    return ['stock', 'the stock update mode, unchanged'];
  }
  const i = find(app, OUR_MARKER);
  if (i >= 0) {
    const end = app.indexOf(0x3B, i);   // ';'
    const spec = latin1(app.subarray(i + OUR_MARKER.length, end > i ? end : i + 80));
    const wins = [];
    for (const w of spec.split(',').filter(Boolean)) {
      const parts = w.split('-');
      if (!parts.every(x => /^[0-9a-fA-F]+$/.test(x))) return ['none', 'our marker is unreadable'];
      wins.push(parts.map(x => parseInt(x, 16)));
    }
    const bad = wins.filter(w => w.length !== 2 || !KINDS[kind].writes.some(([lo, hi]) => lo <= w[0] && w[0] < w[1] && w[1] <= hi));
    if (!wins.length || bad.length) return ['none', 'its update mode may write outside the app and loader slot: ' + spec];
    return ['ours', 'Open-UV5R update mode (writes ' + spec + '); not proven on a radio'];
  }
  return ['none', 'MISSING: a radio running this could not be flashed again over the cable'];
}

function hasLoader(ufw, files) {
  const r = files['ota.bin'];
  if (!r) return false;
  for (let i = r.off; i < r.off + r.len; i++) if (ufw[i] !== 0xFF) return true;
  return false;
}

// which kind a base is for: its VM area's address, in the app area's directory (tools/mkufw.py base_vm)
function baseKind(ufw, fr) {
  const dir = appAreaCrypt(ufw.subarray(fr.off + APP_AREA, fr.off + APP_AREA + 0x100), 0);
  for (let o = 0; o < 0x100; o += 32) {
    if (cstr(dir.subarray(o + 16, o + 32)) !== 'VM') continue;
    const k = Object.keys(KINDS).find(x => KINDS[x].vm === u32(dir, o + 4));
    if (k) return k;
  }
  throw new UfwError('base .ufw: unknown kind of radio');
}

// --- tools/mkufw.py build. The guard stays: no app without an update mode on a flashable base.
export function mkufw(base, app) {
  const ufw = new Uint8Array(base);
  const hdr = jlCrypt(ufw.subarray(0, 0x40));
  if (crc16(hdr.subarray(2, 0x40)) !== u16(hdr, 0)) throw new UfwError('base .ufw: header CRC mismatch (not a stock UV-5R Mini .ufw?)');
  if (latin1(hdr.subarray(0x10, 0x16)) !== 'AC695N') throw new UfwError('base .ufw: chip is not AC695N');
  const { n: nrec, files } = ufwFiles(ufw);
  const fr = files['flash.bin'];
  if (!fr) throw new UfwError('base .ufw has no flash.bin');
  // the stock screen's text says nothing about an app of ours (its header, or a marker): that needs its own marker
  const isOurs = find(app, enc('OUS1')) >= 0 || find(app, OUR_MARKER) >= 0;
  const hasStockMode = !isOurs && find(app, enc('UPDATE\0')) >= 0;
  const ours = updateModeStatus(app, null, baseKind(ufw, fr))[0] === 'ours';
  if (hasLoader(ufw, files) && !hasStockMode && !ours) {
    throw new UfwError('refusing: this base is flashable (it carries a loader) but the app has no update mode, ' +
      'or one for the other kind of radio, so a radio running it could not be flashed again.');
  }
  const flash = ufw.slice(fr.off, fr.off + fr.len);
  const area = appAreaCrypt(flash.subarray(APP_AREA), 0);
  const head = area.slice(0, 32), ent = area.slice(32, 64);
  if (latin1(head.subarray(16, 29)) !== 'app_area_head' || latin1(ent.subarray(16, 23)) !== 'app.bin') {
    throw new UfwError('base .ufw: unexpected app area layout');
  }
  const areaLen = u32(head, 8);
  const maxApp = areaLen - APP_BIN_OFFSET;
  if (app.length > maxApp) throw new UfwError(`app is ${app.length} bytes, the slot holds ${maxApp}`);
  const padded = new Uint8Array(maxApp).fill(0xFF);
  padded.set(app);
  area.set(padded, APP_BIN_OFFSET);
  p32(ent, 8, padded.length);
  p16(ent, 2, crc16(padded));
  p16(ent, 0, crc16(ent.subarray(2, 32)));
  area.set(ent, 32);
  p32(head, 8, areaLen);
  area.set(head, 0);
  p16(head, 2, crc16(area.subarray(0x20, areaLen)));
  p16(head, 0, crc16(head.subarray(2, 32)));
  area.set(head, 0);
  flash.set(appAreaCrypt(area, 0), APP_AREA);
  ufw.set(flash, fr.off);
  p16(fr.rec, 4, crc16(flash));
  ufw.set(jlCrypt(fr.rec), fr.recOff);
  const tableEnd = 0x40 + 0x50 * nrec;
  p16(hdr, 2, crc16(ufw.subarray(0x40, tableEnd)));
  p16(hdr, 0, crc16(hdr.subarray(2, 0x40)));
  ufw.set(jlCrypt(hdr), 0);
  return ufw;
}

// --- tools/ufwcheck.py: [[what, ok, got, stored]], and whether the slot equals `app`
export function ufwcheck(u, app = null) {
  const res = [];
  const check = (what, got, want) => res.push([what, got === want, got, want]);
  const { hdr, n, files } = ufwFiles(u);
  check('ufw header', crc16(hdr.subarray(2, 0x40)), u16(hdr, 0));
  check('ufw record table', crc16(u.subarray(0x40, 0x40 + 0x50 * n)), u16(hdr, 2));
  let flash = null;
  for (const [name, f] of Object.entries(files)) {
    check('ufw file ' + name, crc16(u.subarray(f.off, f.off + f.len)), f.crc);
    if (name === 'flash.bin') flash = u.subarray(f.off, f.off + f.len);
  }
  const fh = jlCrypt(flash.subarray(0, 32));
  check('flash.bin header', crc16(fh.subarray(2, 32)), u16(fh, 0));
  const area = appAreaCrypt(flash.subarray(APP_AREA), 0);
  const head = area.subarray(0, 32), ent = area.subarray(32, 64);
  const areaLen = u32(head, 8), appLen = u32(ent, 8);
  check('app_area_head entry', crc16(head.subarray(2, 32)), u16(head, 0));
  check('app_area_head data', crc16(area.subarray(0x20, areaLen)), u16(head, 2));
  check('app.bin entry', crc16(ent.subarray(2, 32)), u16(ent, 0));
  const slot = area.subarray(APP_BIN_OFFSET, APP_BIN_OFFSET + appLen);
  check('app.bin data', crc16(slot), u16(ent, 2));
  let ok = res.every(r => r[1]) && areaLen === APP_BIN_OFFSET + appLen;
  if (app) {
    const same = eq(slot.subarray(0, app.length), app) && slot.subarray(app.length).every(x => x === 0xFF);
    res.push(['app.bin slot equals the build', same]);
    ok &&= same;
  }
  return { ok, res };
}

// --- tools/uv5r_flasher.py area_report / check_image
export function areaReport(flash) {
  const bad = [];
  try {
    const ah = appAreaCrypt(flash.subarray(APP_AREA, APP_AREA + 64), 0);
    const head = ah.subarray(0, 32), ent = ah.subarray(32, 64);
    if (latin1(head.subarray(16, 29)) !== 'app_area_head' || latin1(ent.subarray(16, 23)) !== 'app.bin') {
      return [false, null, ['no app area directory (erased or damaged)']];
    }
    const areaLen = u32(head, 8), appLen = u32(ent, 8);
    if (!(APP_BIN_OFFSET <= areaLen && areaLen <= flash.length - APP_AREA && APP_BIN_OFFSET + appLen <= areaLen)) {
      return [false, null, ['app area lengths out of range']];
    }
    const nn = Math.ceil(areaLen / 32) * 32;
    const area = appAreaCrypt(flash.subarray(APP_AREA, APP_AREA + nn), 0);
    const app = area.slice(APP_BIN_OFFSET, APP_BIN_OFFSET + appLen);
    if (crc16(head.subarray(2, 32)) !== u16(head, 0)) bad.push('app_area_head entry CRC');
    if (crc16(area.subarray(0x20, areaLen)) !== u16(head, 2)) bad.push('app area data CRC');
    if (crc16(ent.subarray(2, 32)) !== u16(ent, 0)) bad.push('app.bin entry CRC');
    if (crc16(app) !== u16(ent, 2)) bad.push('app.bin data CRC');
    return [!bad.length, app, bad];
  } catch (e) {
    return [false, null, ['unreadable app area: ' + e.message]];
  }
}

export async function checkImage(img, stock, kind = 'nrf') {
  const K = KINDS[kind], res = [];
  let f, fs, hdr;
  try {
    ({ hdr, files: f } = ufwFiles(img));
    ({ files: fs } = ufwFiles(stock));
  } catch (e) {
    return [['Container', false, 'not a .ufw: ' + e.message]];
  }
  const names = Object.keys(f).sort();
  res.push(['Container', names.join() === 'flash.bin,ota.bin' && Object.values(f).every(x => x.off + x.len <= img.length), names.join(', ')]);
  if (!res[0][1]) return res;
  let crcOk = crc16(hdr.subarray(2, 0x40)) === u16(hdr, 0) &&
    crc16(img.subarray(0x40, 0x40 + 0x50 * names.length)) === u16(hdr, 2) &&
    Object.values(f).every(x => crc16(img.subarray(x.off, x.off + x.len)) === x.crc);
  const fl = img.subarray(f['flash.bin'].off, f['flash.bin'].off + f['flash.bin'].len);
  const fh = jlCrypt(fl.subarray(0, 32));
  crcOk &&= crc16(fh.subarray(2, 32)) === u16(fh, 0);
  const [aOk, app, aBad] = areaReport(fl);
  res.push(['CRCs', crcOk && aOk, crcOk && aOk ? 'all good' : (aBad.join(', ') || 'container CRC')]);
  const ota = img.subarray(f['ota.bin'].off, f['ota.bin'].off + f['ota.bin'].len);
  const lo = u32(ota, 4), ll = u32(ota, 8);
  const lsha = await sha256(ota.subarray(lo, lo + ll));
  res.push(['Loader', latin1(ota.subarray(16, 29)) === 'uart_user.bin' && lsha in K.loaders,
    K.loaders[lsha] || `not a pinned ${K.base} loader: ` + lsha.slice(0, 16)]);
  res.push(['Area', FLASH_SOC + fl.length <= AREA_END, `flash.bin SoC 0x${FLASH_SOC.toString(16)}..0x${(FLASH_SOC + fl.length).toString(16)}`]);
  const sfl = stock.subarray(fs['flash.bin'].off, fs['flash.bin'].off + fs['flash.bin'].len);
  const v026 = K.kind === 1 && !!app && app.length === APP_LEN_V026;
  let out = -1;
  for (let i = 0; i < Math.min(fl.length, sfl.length); i++) {
    if (fl[i] !== sfl[i] && !K.windows.some(([a, b]) => a <= FLASH_SOC + i && FLASH_SOC + i < b)) { out = i; break; }
  }
  res.push(['Stock bytes', fl.length === sfl.length && out < 0,
    out < 0 ? 'only the app window differs' : 'differs at SoC 0x' + (FLASH_SOC + out).toString(16)]);
  const [, sapp] = areaReport(sfl);
  let vmOk = false;
  try { vmOk = KINDS[baseKind(img, f['flash.bin'])]?.vm === K.vm; } catch { /* */ }
  res.push(['Kind', vmOk, vmOk ? K.label : 'not an ' + K.label + ' image']);
  let [mode, detail] = updateModeStatus(app, sapp, kind);
  if (v026 && await sha256(app) === V026_APP_SHA) [mode, detail] = ['stock', "stock V0.26's own app, with its update mode"];
  res.push(['Update mode', mode !== 'none', detail]);
  if (K.v026) res.push(['Layout', v026, v026 ? 'for a radio that came with V0.26' : "made for V0.27's app slot, not V0.26's"]);
  return res;
}

export function needsRescueWarning(checks) {
  return checks.some(([c, ok, d]) => c === 'Update mode' && ok && d.startsWith('Open-UV5R'));
}

// The whole local step: user's stock file + to-stock patch + our app -> checked flashable image.
// Refuses a stock file, patch or app of the other kind.
export async function prepareImage(stock, patch, app, kind = 'nrf') {
  const K = KINDS[kind], s = await sha256(stock);
  if (s !== K.stockSha) {
    const o = Object.values(KINDS).find(x => x.stockSha === s);
    throw new UfwError(`This stock file is not ${K.stockFile}${o ? ` but the one for ${o.label} ${o.stockName} radios` : ''}. ` +
      'A radio must never get another kind\'s image.');
  }
  if (patch.base !== K.base) throw new UfwError(`the patch is for base ${patch.base}, not ${K.base}`);
  const base = await applyPatch(patch, stock);
  const img = mkufw(base, app);
  const crcs = ufwcheck(img, app);
  if (!crcs.ok) throw new UfwError('the combined .ufw failed its CRC check');
  const checks = await checkImage(img, stock, kind);
  // the app slot's size: the stock app area less its 0x100-byte head (what mkufw pads the app to)
  const { files } = ufwFiles(base);
  const fl = base.subarray(files['flash.bin'].off, files['flash.bin'].off + files['flash.bin'].len);
  const head = appAreaCrypt(fl.subarray(APP_AREA, APP_AREA + 32), 0);
  const slot = u32(head, 8) - APP_BIN_OFFSET;
  return { img, crcs, checks, slot };
}
