// A font file (.otf, .ttf, .woff, .woff2) into the radio's 64 glyphs (web/lib/fontpack.js packs them into a slot).
// The browser part: the FontFace API draws the characters, the radio's own rules (uppercase only, a fixed cell, one
// bit a pixel) do the rest. glyphsFromAlpha is separate from the canvas so node tests it with made-up pixels
// (tests/fontpack_host.mjs).
//
// The characters are 0x20 to 0x5F: the signs, the digits and the capitals. Lowercase is drawn as uppercase by the
// radio, so the font file's lowercase is not used.

import { GLYPH_COUNT, FIRST_CHAR, bpcOf, glyphsFromAlpha as packAlpha } from './fontpack.js';

export const CELL_MIN = 6, CELL_MAX = 14, WIDTH_MIN = 4, WIDTH_MAX = 15, SHIFT_MAX = 3;
// A font used for the menus is drawn in the radio's 6 x 8 cell (src/ui/userfont.h, UFONT_SYS_W/UFONT_SYS_H), so its
// own cell is at most that.
export const MENU_W_MIN = 4, MENU_W_MAX = 6, MENU_H_MIN = 6, MENU_H_MAX = 8;

let s_seq = 0;

function surface(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

// Alpha pixels (0..255, one a pixel, the top row first) for each of the 64 characters, in the fixed cell.
function planesOf(ctx, cellW, cellH, size, baseline, bold, measure) {
  const planes = [], chars = [];
  for (let i = 0; i < GLYPH_COUNT; i++) {
    const ch = String.fromCharCode(FIRST_CHAR + i);
    chars.push(ch);
    ctx.clearRect(0, 0, cellW, cellH);
    ctx.fillStyle = '#fff';
    const adv = measure(ch);
    const x = Math.round((cellW - adv) / 2);
    ctx.fillText(ch, x, baseline);
    const d = ctx.getImageData(0, 0, cellW, cellH).data, a = new Uint8Array(cellW * cellH);
    for (let p = 0; p < a.length; p++) a[p] = d[p * 4 + 3];
    planes.push(a);
  }
  return planes;
}

// A font file into {width, height, glyphs, preview}. options: height (the cell, 6..14), width ('auto' or 4..15),
// threshold (1..254 of the alpha channel), bold, baselineShift (-3..3).
export async function fontToGlyphs(source, options = {}) {
  const cellH = options.height ?? 12, want = options.width ?? 'auto', threshold = options.threshold ?? 128;
  const bold = !!options.bold, shift = options.baselineShift ?? 0;
  if (!(cellH >= CELL_MIN && cellH <= CELL_MAX)) throw new Error(`the cell is ${CELL_MIN} to ${CELL_MAX} pixels high`);
  if (want !== 'auto' && !(want >= WIDTH_MIN && want <= WIDTH_MAX)) throw new Error(`the width is auto, or ${WIDTH_MIN} to ${WIDTH_MAX} columns`);
  if (!(threshold >= 1 && threshold <= 254)) throw new Error('the threshold is 1 to 254');
  if (!(shift >= -SHIFT_MAX && shift <= SHIFT_MAX)) throw new Error(`the baseline is ${-SHIFT_MAX} to ${SHIFT_MAX}`);
  if (typeof FontFace === 'undefined' || !document?.fonts) throw new Error('this browser cannot open fonts');

  const family = `uv5rfont-${++s_seq}-${Date.now().toString(36)}`, face = new FontFace(family, source);
  await face.load();
  document.fonts.add(face);
  try {
    const measure = surface(8, 8).getContext('2d', { willReadFrequently: true });
    const use = (size, weight) => { measure.font = `${weight ? 'bold ' : ''}${size}px "${family}"`; };
    const metrics = size => {
      use(size, false);
      const t = measure.measureText('Mg');
      return { asc: t.fontBoundingBoxAscent ?? size * 0.8, desc: t.fontBoundingBoxDescent ?? size * 0.2 };
    };
    const widest = size => {
      use(size, false);
      let w = 0;
      for (let i = 0; i < GLYPH_COUNT; i++) w = Math.max(w, measure.measureText(String.fromCharCode(FIRST_CHAR + i)).width);
      return Math.ceil(w);
    };
    // the pixel size: the line's ascent and descent fit the cell, and, in 'auto', the widest glyph fits 15 columns
    let size = cellH, w = want === 'auto' ? 0 : want, met = metrics(size);
    for (;;) {
      if (met.asc + met.desc > cellH && size > 1) {
        size--;
        met = metrics(size);
        continue;
      }
      if (!w) w = Math.max(1, widest(size));
      if (w <= WIDTH_MAX || size <= 1) break;
      w = 0;                                 // too wide for the cell: smaller, and measure again
      size--;
      met = metrics(size);
    }
    w = Math.min(WIDTH_MAX, Math.max(1, w));

    const cell = surface(w, cellH), ctx = cell.getContext('2d', { willReadFrequently: true });
    const font = weight => `${weight ? 'bold ' : ''}${size}px "${family}"`;
    const baseline = Math.round((cellH - (met.asc + met.desc)) / 2 + met.asc + shift);
    const render = weight => {
      ctx.font = font(weight);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      return planesOf(ctx, w, cellH, size, baseline, weight, ch => measure.measureText(ch).width);
    };
    // a font without a bold face draws the same pixels for bold: 1 pixel wider, to the right, says bold there
    let smear = false;
    if (bold) {
      const plain = render(false), heavy = render(true);
      smear = heavy.every((p, i) => p.length === plain[i].length && p.every((v, k) => v === plain[i][k]));
    }
    const planes = render(bold);
    const glyphs = packAlpha(planes, { width: w, height: cellH, threshold, smear });
    return { width: w, height: cellH, glyphs, preview: { size, ascent: met.asc, descent: met.desc, baseline, bold, smear } };
  } finally {
    document.fonts.delete(face);
  }
}

// The preview the Tools page draws: the sample line at 4x, then the 64 characters, on the radio's black. The
// canvas is sized here. text: the sample, drawn as the radio draws it (uppercase, anything else '?').
export function drawPreview(canvas, { width, height, glyphs }, text = 'FRS1 CALL 12') {
  const pad = 4, wide = Math.max(384, Math.min(640, Math.round(16 * width * 4)));
  const scale = Math.max(1, Math.min(4, Math.floor((wide - 2 * pad) / (Math.max(text.length, 1) * width))));
  const small = Math.max(1, Math.min(4, Math.floor((wide - 2 * pad) / (32 * width))));
  const h = pad + height * scale + pad + height * small * 2 + pad;
  canvas.width = wide;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, wide, h);
  ctx.fillStyle = '#fff';
  const put = (ch, x, y, s) => {
    let c = ch.toUpperCase().charCodeAt(0);
    if (c < FIRST_CHAR || c >= FIRST_CHAR + GLYPH_COUNT) c = '?'.charCodeAt(0);
    const g = glyphs[c - FIRST_CHAR], bpc = bpcOf(height);
    for (let col = 0; col < width; col++)
      for (let row = 0; row < height; row++)
        if ((g[col * bpc + (row >> 3)] >> (row & 7)) & 1) ctx.fillRect(x + col * s, y + row * s, s, s);
  };
  for (let i = 0; i < text.length; i++) put(text[i], pad + i * width * scale, pad, scale);
  for (let r = 0; r < 2; r++)
    for (let i = 0; i < 32; i++)
      put(String.fromCharCode(FIRST_CHAR + r * 32 + i), pad + i * width * small, pad + height * scale + pad + r * height * small, small);
}

// The menus as the radio draws them: a character is a 6 x 8 cell (6 columns, 8 rows), the glyph in its top left and the
// rest of the cell background. Two sample rows at 3x, the second on the selection's color. Only a font of at most 6 x 8
// can be used this way, so a column is one byte.
export function drawMenuPreview(canvas, { width, height, glyphs }, scale = 3) {
  const cw = 6, ch = 8, pad = 4, rows = ['CHANNEL 1-14', 'SCAN 15-24'], rh = ch * scale + 2;
  canvas.width = pad + 16 * cw * scale + pad;
  canvas.height = pad + rows.length * rh + pad;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  rows.forEach((text, r) => {
    const y = pad + r * rh, sel = r === 1;
    if (sel) {
      ctx.fillStyle = '#2882ff';
      ctx.fillRect(0, y - 1, canvas.width, rh);
    }
    ctx.fillStyle = sel ? '#000' : '#fff';
    for (let i = 0; i < text.length && i < 16; i++) {
      let c = text.charCodeAt(i);
      if (c >= 97 && c <= 122) c -= 32;
      if (c < FIRST_CHAR || c >= FIRST_CHAR + GLYPH_COUNT) c = '?'.charCodeAt(0);
      const g = glyphs[c - FIRST_CHAR];
      for (let col = 0; col < width && col < cw; col++)
        for (let row = 0; row < height && row < ch; row++)
          if ((g[col] >> row) & 1) ctx.fillRect(pad + i * cw * scale + col * scale, y + row * scale, scale, scale);
    }
  });
}
