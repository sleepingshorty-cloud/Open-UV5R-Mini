// The parts of a firmware.bin (system, app modules) and system patches, as tools/mkpatch.py makes them
// (src/patch/patch.h, docs/PATCH-UPDATE.md; tests/patch_host.py runs both through the radio's own copier).

export const BASE = 0x01E00100;
export const SYSTEM = 0x01E06000, SYSTEM_END = 0x01E52000;
export const MODULES = 0x01E52000, MODULES_END = 0x01E69000;
export const RUN = 0x01E56000, RUN_END = 0x01E5A000;   // where an app of the external flash runs (src/module/map.h)
export const STAGE_LEN = 0x36000;   // the patch waits in the external flash (src/module/map.h MAP_XSTAGE)
export const SECTOR = 0x1000, UNIT = 0x800;
// Layout 3 radios and versions stay usable: the same page serves both. The names above are the newest layout's.
const L3 = { sysEnd: 0x01E39000, mods: 0x01E39000, modsEnd: 0x01E52000, run: 0x01E42000, runEnd: 0x01E46000, big: 0x01E54000, stage: 0x23000 };
const L4 = { sysEnd: SYSTEM_END, mods: MODULES, modsEnd: MODULES_END, run: RUN, runEnd: RUN_END, big: 0x01E6B000, stage: STAGE_LEN };
export const layoutOf = n => n && n < 4 ? L3 : L4;
export const SYS_LEN = SYSTEM_END - SYSTEM;
const WINDOW = 8192;

const T = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
export function crc32(b, from = 0, to = b.length) {
  let c = 0xFFFFFFFF;
  for (let i = from; i < to; i++) c = T[(c ^ b[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
const u32 = (b, o) => (b[o] | b[o + 1] << 8 | b[o + 2] << 16 | b[o + 3] << 24) >>> 0;
const text = (b, o, n) => { let s = ''; for (let i = o; i < o + n && b[i]; i++) s += String.fromCharCode(b[i]); return s; };

// the system area of a firmware.bin as the radio has it (0xFF after the image), or null for a build from before patches
export function systemOf(image) {
  if (image.length <= SYSTEM - BASE + 8) return null;
  const L = layoutOf(u32(image, SYSTEM - BASE + 4)), s = new Uint8Array(L.sysEnd - SYSTEM).fill(0xFF);
  s.set(image.subarray(SYSTEM - BASE, L.sysEnd - BASE));
  return text(s, 0, 4) === 'OUS1' ? s : null;
}
export function headOf(sys) {
  return { layout: u32(sys, 4), kind: u32(sys, 8), entry: u32(sys, 12), end: u32(sys, 16), api: u32(sys, 20), build: text(sys, 24, 40) };
}
// one module at address `at` in image bytes b (starting at address base), or null
export function moduleAt(b, base, at) {
  const o = at - base;
  if (o < 0 || o + 64 > b.length || text(b, o, 4) !== 'MOD1') return null;
  const size = u32(b, o + 12), def = u32(b, o + 8);
  if (size < 64 || o + size > b.length) return null;
  const data = b.slice(o, o + size);
  return { at, id: data[32], flags: data[33], room: data[34] * (u32(data, 36) > 1 ? UNIT : SECTOR), size, crc: crc32(data), api: (data[4] | data[5] << 8) * 65536 + (data[6] | data[7] << 8),
    ver: data[40] | data[41] << 8,        // its version, 0x0102 = 1.2; 0: from before there were any
    name: text(data, u32(data, def - at) - at, 24), data };
}
// the flash an app of this size takes: 2 KB, or whole 4 KB sectors
export const roomOf = size => size <= UNIT ? UNIT : Math.ceil(size / SECTOR) * SECTOR;
export const verText = v => v ? `${v >> 8}.${v & 255}` : '';
export function modulesOf(image) {
  const out = [], L = layoutOf(systemOf(image) && headOf(systemOf(image)).layout);
  for (let at = L.mods; at < L.modsEnd;) {
    const m = moduleAt(image, BASE, at);
    if (m) out.push(m);
    at += m ? m.room : UNIT;
  }
  return out;
}

// PATCH_Sum: the CRC32 of the sectors' CRC32s
export function sectorSum(sys) {
  const n = sys.length / SECTOR, b = new Uint8Array(4 * n);
  for (let s = 0; s < n; s++) {
    const c = crc32(sys, s * SECTOR, (s + 1) * SECTOR);
    b[4 * s] = c; b[4 * s + 1] = c >>> 8; b[4 * s + 2] = c >>> 16; b[4 * s + 3] = c >>> 24;
  }
  return crc32(b);
}

// ---- the steps
class Out {
  constructor() { this.b = new Uint8Array(65536); this.n = 0; }
  room(k) { if (this.n + k > this.b.length) { const c = new Uint8Array((this.n + k) * 2); c.set(this.b.subarray(0, this.n)); this.b = c; } }
  byte(v) { this.room(1); this.b[this.n++] = v; }
  bytes(a) { this.room(a.length); this.b.set(a, this.n); this.n += a.length; }
  varint(v) { while (v > 0x7F) { this.byte(v & 0x7F | 0x80); v = Math.floor(v / 128); } this.byte(v); }
  done() { return this.b.slice(0, this.n); }
}
const K = 8;
const key = (b, p) => (Math.imul(u32(b, p), 0x9E3779B1) ^ Math.imul(u32(b, p + 4), 0x85EBCA6B)) >>> 0;
function indexOf(old) {
  const m = new Map();
  for (let p = 0; p + K <= old.length; p++) {
    const a = u32(old, p), b = u32(old, p + 4);
    if (a === b && (a === 0 || a === 0xFFFFFFFF)) continue;
    const k = key(old, p), l = m.get(k);
    if (!l) m.set(k, [p]); else if (l.length < 24) l.push(p);
  }
  return m;
}
function steps(old, neu, idx, order) {
  const out = new Out(), ok = new Uint8Array(neu.length / SECTOR + 1).fill(1);
  ok[neu.length / SECTOR] = 0;
  for (const sec of order) {
    const base = sec * SECTOR;
    let j = 0, lit = 0, cur = 0, said = 0;
    out.byte(sec & 255); out.byte(sec >> 8);
    const literals = upto => { if (upto > lit) { out.varint((upto - lit - 1) * 4); out.bytes(neu.subarray(base + lit, base + upto)); } };
    while (j < SECTOR) {
      let bs0 = 0, bl0 = 0, bd = 0;
      if (idx) {
        const list = base + j + K <= neu.length ? idx.get(key(neu, base + j)) || [] : [];
        for (let c = -1; c < list.length; c++) {
          const d = c < 0 ? cur : list[c] - (base + j), src = base + j + d;
          if (src < 0 || src >= neu.length || (c >= 0 && d === cur)) continue;
          let n = 0, sc = 0, bs = 0, bl = 0;
          while (n < SECTOR - j) {
            const q = src + n;
            if (q >= neu.length || !ok[q >> 12]) break;
            sc += old[q] === neu[base + j + n] ? 1 : -1;
            n++;
            if (sc > bs) { bs = sc; bl = n; } else if (sc < bs - 24) break;
          }
          if (bs > bs0 + (c < 0 ? 0 : 8)) { bs0 = bs; bl0 = bl; bd = d; }
        }
      }
      if (bs0 >= 12 || (bl0 && j + bl0 === SECTOR && bs0 > 4)) {
        literals(j);
        const diff = new Uint8Array(bl0);
        let any = 0;
        for (let k = 0; k < bl0; k++) any |= diff[k] = neu[base + j + k] - old[base + j + bd + k];
        const z = bd - said;
        out.varint((bl0 - 1) * 4 + (any ? 2 : 1));
        out.varint(z >= 0 ? z * 2 : -z * 2 - 1);
        if (any) out.bytes(diff);
        said = cur = bd;
        j += bl0; lit = j;
      } else j++;
    }
    literals(SECTOR);
    ok[sec] = 0;
  }
  return out.done();
}

// ---- deflate (RFC 1951) with an 8 KB window: the browser's own CompressionStream always uses 32 KB, more than the
// radio's unpacker keeps
const LB = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LX = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DB = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145];
const DX = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11];
const symOf = (tab, v) => { let i = tab.length - 1; while (tab[i] > v) i--; return i; };

// code lengths of at most `max` bits for these counts (Huffman, then shortened the simple way)
function lengths(freq, max) {
  const n = freq.length, len = new Uint8Array(n);
  let f = freq.slice();
  for (;;) {
    const nodes = [];
    f.forEach((v, i) => { if (v) nodes.push({ v, i }); });
    if (nodes.length === 0) return len;
    if (nodes.length === 1) { len[nodes[0].i] = 1; return len; }
    const heap = nodes.sort((a, b) => a.v - b.v);
    const q = []; let h = 0, t = 0;
    const pop = () => (t < q.length && (h >= heap.length || q[t].v < heap[h].v)) ? q[t++] : heap[h++];
    for (let k = nodes.length - 1; k > 0; k--) { const a = pop(), b = pop(); q.push({ v: a.v + b.v, a, b }); }
    let deep = 0;
    const walk = (x, d) => { if (x.a) { walk(x.a, d + 1); walk(x.b, d + 1); } else { len[x.i] = d; deep = Math.max(deep, d); } };
    walk(q[q.length - 1], 0);
    if (deep <= max) return len;
    f = f.map(v => v ? (v >> 1) + 1 : 0);          // flatter counts make a shallower tree
    len.fill(0);
  }
}
function codes(len) {
  const count = new Uint16Array(16), next = new Uint16Array(16), out = new Uint16Array(len.length);
  for (const l of len) count[l]++;
  count[0] = 0;
  for (let i = 1, c = 0; i < 16; i++) { c = (c + count[i - 1]) << 1; next[i] = c; }
  len.forEach((l, i) => {
    if (!l) return;
    let c = next[l]++, r = 0;
    for (let k = 0; k < l; k++) { r = r << 1 | c & 1; c >>= 1; }
    out[i] = r;                                   // bit-reversed: deflate sends codes from the top bit
  });
  return out;
}
// how often each code is used by tokens at..end: [literals and lengths, distances]
function counts(toks, dist, at = 0, end = toks.length) {
  const lf = new Array(286).fill(0), df = new Array(30).fill(0);
  for (let i = at; i < end; i++) {
    if (toks[i] < 256) lf[toks[i]]++;
    else { lf[257 + symOf(LB, toks[i] - 256)]++; df[symOf(DB, dist[i])]++; }
  }
  lf[256] = 1;
  if (!df.some(v => v)) df[0] = 1;
  return [lf, df];
}
// where to start a new block (with code lengths of its own) so that the whole gets smallest: ends, in tokens
function split(toks, dist) {
  const STEP = 400, n = toks.length, grid = [];
  for (let i = 0; i < n; i += STEP) grid.push(i);
  grid.push(n);
  const m = grid.length, sums = [[new Float64Array(286), new Float64Array(30)]];
  for (let g = 1; g < m; g++) {
    const [lf, df] = counts(toks, dist, grid[g - 1], grid[g]), L = sums[g - 1][0].slice(), D = sums[g - 1][1].slice();
    lf[256] = 0;
    if (df[0] === 1 && !dist.slice(grid[g - 1], grid[g]).some(d => d)) df[0] = 0;
    lf.forEach((v, i) => { L[i] += v; }); df.forEach((v, i) => { D[i] += v; });
    sums.push([L, D]);
  }
  const size = (from, to) => {
    const lf = Array.from(sums[to][0], (v, i) => v - sums[from][0][i]), df = Array.from(sums[to][1], (v, i) => v - sums[from][1][i]);
    lf[256] = 1;
    if (!df.some(v => v)) df[0] = 1;
    const ll = lengths(lf, 15), dl = lengths(df, 15);
    let bits = 17 + 60;
    lf.forEach((v, i) => { bits += v * (ll[i] + (i > 256 ? LX[i - 257] : 0)) + (ll[i] ? 3.6 : 0.4); });
    df.forEach((v, i) => { bits += v * (dl[i] + (DX[i] || 0)) + (dl[i] ? 3 : 0.3); });
    return bits;
  };
  const best = new Float64Array(m).fill(1e15), from = new Int32Array(m);
  best[0] = 0;
  for (let to = 1; to < m; to++)
    for (let f = Math.max(0, to - 100); f < to; f++) {
      const c = best[f] + size(f, to);
      if (c < best[to]) { best[to] = c; from[to] = f; }
    }
  const ends = [];
  for (let g = m - 1; g > 0; g = from[g]) ends.unshift(grid[g]);
  return ends;
}
// the cheapest way through b by the code lengths of the way before (as zopfli does it): some seconds, 3 % smaller
function cheapest(b, toks, dist) {
  const n = b.length, HS = 1 << 15, head = new Int32Array(HS).fill(-1), prev = new Int32Array(n), at = new Array(n);
  for (let p = 0; p + 3 <= n; p++) {             // for each place: the lengths there are, each with its nearest distance
    const h = ((b[p] << 10 ^ b[p + 1] << 5 ^ b[p + 2]) * 2654435761 >>> 17) & (HS - 1), max = Math.min(258, n - p), found = [];
    let bl = 2;
    for (let q = head[h], k = 0; q >= 0 && p - q <= WINDOW && k < 2000 && bl < max; q = prev[q], k++) {
      if (b[q + bl] !== b[p + bl]) continue;
      let l = 0;
      while (l < max && b[q + l] === b[p + l]) l++;
      if (l > bl) { found.push(l, p - q); bl = l; }
    }
    at[p] = found;
    prev[p] = head[h]; head[h] = p;
  }
  let ends = [toks.length];
  for (let pass = 0; pass < 12; pass++) {
    const sets = [], upto = [];                   // each block's costs, and where it ends in b
    let t = 0, pos = 0;
    for (const e of ends) {
      const [lf, df] = counts(toks, dist, t, e), cost = (f, max) => { const len = lengths(f, max); return f.map((v, i) => len[i] || 13); };
      const lc = cost(lf, 15), dc = cost(df, 15), lenCost = new Float64Array(259);
      for (let l = 3; l <= 258; l++) { const s = symOf(LB, l); lenCost[l] = lc[257 + s] + LX[s]; }
      sets.push({ lc, dc, lenCost });
      for (; t < e; t++) pos += toks[t] < 256 ? 1 : toks[t] - 256;
      upto.push(pos);
    }
    const best = new Float64Array(n + 1).fill(1e12), len = new Uint16Array(n + 1), from = new Uint16Array(n + 1);
    best[0] = 0;
    for (let p = 0, k = 0; p < n; p++) {
      while (p >= upto[k] && k + 1 < sets.length) k++;
      const { lc, dc, lenCost } = sets[k], c = best[p] + lc[b[p]], f = at[p] || [];
      if (c < best[p + 1]) { best[p + 1] = c; len[p + 1] = 1; }
      for (let i = 0, l = 3; i < f.length; i += 2) {
        const d = symOf(DB, f[i + 1]), base = best[p] + dc[d] + DX[d];
        for (; l <= f[i]; l++) if (base + lenCost[l] < best[p + l]) { best[p + l] = base + lenCost[l]; len[p + l] = l; from[p + l] = f[i + 1]; }
      }
    }
    toks = []; dist = [];
    for (let p = n; p > 0; p -= len[p]) {
      if (len[p] === 1) { toks.push(b[p - 1]); dist.push(0); } else { toks.push(256 + len[p]); dist.push(from[p]); }
    }
    toks.reverse(); dist.reverse();
    if (pass % 4 === 3) ends = split(toks, dist);
  }
  return [toks, dist, ends];
}
export function deflate(b, hard = false) {
  const out = new Out();
  let acc = 0, nb = 0;
  const put = (v, n) => { acc += v * 2 ** nb; nb += n; while (nb >= 8) { out.byte(acc & 255); acc = Math.floor(acc / 256); nb -= 8; } };
  // matches: hash chains, one step of lazy matching
  const HS = 1 << 15, head = new Int32Array(HS).fill(-1), prev = new Int32Array(b.length);
  const hash = p => ((b[p] << 10 ^ b[p + 1] << 5 ^ b[p + 2]) * 2654435761 >>> 17) & (HS - 1);
  const add = p => { if (p + 3 <= b.length) { const h = hash(p); prev[p] = head[h]; head[h] = p; } };
  const find = p => {
    let bl = 0, bd = 0;
    if (p + 3 > b.length) return [0, 0];
    const max = Math.min(258, b.length - p);
    for (let q = head[hash(p)], n = 0; q >= 0 && p - q <= WINDOW && n < 400; q = prev[q], n++) {
      if (bl && b[q + bl] !== b[p + bl]) continue;
      let l = 0;
      while (l < max && b[q + l] === b[p + l]) l++;
      if (l > bl) { bl = l; bd = p - q; if (l === max) break; }
    }
    return bl >= 4 || (bl === 3 && bd < 4096) ? [bl, bd] : [0, 0];
  };
  let toks = [];                                  // literal, or 256 + len (3..258) with the distance in dist
  let dist = [];
  let p = 0, m = find(0);
  while (p < b.length) {
    const here = m;
    add(p);
    const then = p + 1 < b.length ? find(p + 1) : [0, 0];
    if (here[0] && here[0] >= then[0]) {
      toks.push(256 + here[0]); dist.push(here[1]);
      for (let k = 1; k < here[0]; k++) add(p + k);
      p += here[0];
      m = p < b.length ? find(p) : [0, 0];
    } else { toks.push(b[p]); dist.push(0); p++; m = then; }
  }
  let ends = null;
  if (hard) [toks, dist, ends] = cheapest(b, toks, dist);
  for (let at = 0, end; at < toks.length || at === 0; at = end) {
    end = ends ? ends.find(e => e > at) ?? toks.length : Math.min(toks.length, at + 24000);
    const [lf, df] = counts(toks, dist, at, end);
    const ll = lengths(lf, 15), dl = lengths(df, 15);
    let nl = 286, nd = 30;
    while (nl > 257 && !ll[nl - 1]) nl--;
    while (nd > 1 && !dl[nd - 1]) nd--;
    const all = [...ll.subarray(0, nl), ...dl.subarray(0, nd)], rle = [];
    for (let i = 0; i < all.length;) {
      let n = 1;
      while (i + n < all.length && all[i + n] === all[i]) n++;
      if (all[i] === 0 && n >= 3) { const k = Math.min(n, 138); rle.push(k <= 10 ? [17, k - 3, 3] : [18, k - 11, 7]); i += k; continue; }
      rle.push([all[i], 0, 0]);
      i++; n--;
      while (n >= 3) { const k = Math.min(n, 6); if (!all[i - 1] && all[i - 1] !== all[i]) break; rle.push([16, k - 3, 2]); i += k; n -= k; }
    }
    const cf = new Array(19).fill(0);
    for (const r of rle) cf[r[0]]++;
    const cl = lengths(cf, 7), ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
    let nc = 19;
    while (nc > 4 && !cl[ORDER[nc - 1]]) nc--;
    put(end >= toks.length ? 1 : 0, 1); put(2, 2);
    put(nl - 257, 5); put(nd - 1, 5); put(nc - 4, 4);
    for (let i = 0; i < nc; i++) put(cl[ORDER[i]], 3);
    const cc = codes(cl), lc = codes(ll), dc = codes(dl);
    for (const r of rle) { put(cc[r[0]], cl[r[0]]); if (r[2]) put(r[1], r[2]); }
    for (let i = at; i < end; i++) {
      if (toks[i] < 256) { put(lc[toks[i]], ll[toks[i]]); continue; }
      const l = toks[i] - 256, s = symOf(LB, l), d = symOf(DB, dist[i]);
      put(lc[257 + s], ll[257 + s]);
      if (LX[s]) put(l - LB[s], LX[s]);
      put(dc[d], dl[d]);
      if (DX[d]) put(dist[i] - DB[d], DX[d]);
    }
    put(lc[256], ll[256]);
    if (end >= toks.length) break;
  }
  if (nb) out.byte(acc & 255);
  return out.done();
}

// old, neu: system areas. full: new bytes only (no need to know the old one but for its sum, oldSum)
// -> {data, crc, old, new, steps, kind, layout, build}
export function makePatch(old, neu, full = false, oldSum = null) {
  const hn = headOf(neu), n = neu.length / SECTOR, room = layoutOf(hn.layout).stage;
  let order = [];
  if (old) {
    const ho = headOf(old);
    if (ho.kind !== hn.kind) throw new Error('two kinds of radio (NRF / NRFB)');
    if (ho.layout !== hn.layout) throw new Error('another flash layout: do a full cable update');
    for (let s = 0; s < n; s++) {
      let k = s * SECTOR;
      while (k < (s + 1) * SECTOR && old[k] === neu[k]) k++;
      if (k < (s + 1) * SECTOR) order.push(s);
    }
    if (!order.length) throw new Error('nothing to change');
  } else order = Array.from({ length: n }, (_, s) => s);
  const idx = full || !old ? null : indexOf(old);
  const tries = (idx ? [order.slice().reverse(), order] : [order]).map(o => deflate(steps(old || neu, neu, idx, o)));
  let data = tries.reduce((a, b) => b.length < a.length ? b : a);
  if (data.length > room) data = deflate(steps(old || neu, neu, idx, order), true);
  if (data.length > room) throw new Error('too big for a patch: do a full cable update');
  return { data, crc: crc32(data), old: old ? sectorSum(old) : oldSum, new: sectorSum(neu), steps: order.length, kind: hn.kind, layout: hn.layout, build: hn.build };
}
