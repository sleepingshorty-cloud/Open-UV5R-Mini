// The channel-name font's slot in the page's hands (src/ui/userfont.h is the contract): a font packed into the slot's
// 2048 bytes, and a slot read back. No DOM, so node imports it (tests/fontpack_host.mjs, tests/fontpack_c_host.py).
//
//   +0   'F' 'N' 'T' '1'   magic            +10  bytes per column, ceil(height / 8): 1 or 2
//   +4   width 1..15                       +11  three zero bytes
//   +5   height 1..14                      +14  name, 16 bytes 0x20..0x7E, zero padded
//   +6   first character 0x20 (uint16)     +30  CRC16/XMODEM of the 30 bytes before it and the glyphs, little endian
//   +8   count 64 (uint16, 0x20..0x5F)
// The glyphs follow, 64 one after the other, each width columns of bpc bytes. Bit 0 of a column's first byte is the
// top row, bit 7 row 8, bit 0 of the second byte row 9. Everything after the glyphs is 0xFF, as a blank flash is.

export const SLOT_BYTES = 2048, HEADER_BYTES = 32, GLYPH_COUNT = 64, FIRST_CHAR = 0x20, NAME_BYTES = 16;
export const GLYPH_MAX_W = 15, GLYPH_MAX_H = 14;

export const bpcOf = height => Math.ceil(height / 8);

// CRC16/XMODEM: the poly 0x1021, no reflection, the register starting at 0.
export function crc16(bytes, crc = 0) {
  for (const b of bytes) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1;
    crc &= 0xffff;
  }
  return crc;
}

// {width, height, name, glyphs} -> the 2048 bytes of a slot. glyphs: 64 arrays, each width x bytes per column, in
// glyphsFromAlpha's layout. Throws what is wrong with the font.
export function packFont({ width, height, name, glyphs }) {
  if (!Number.isInteger(width) || width < 1 || width > GLYPH_MAX_W) throw new Error(`a glyph is 1 to ${GLYPH_MAX_W} columns, not ${width}`);
  if (!Number.isInteger(height) || height < 1 || height > GLYPH_MAX_H) throw new Error(`a glyph is 1 to ${GLYPH_MAX_H} rows, not ${height}`);
  if (!Array.isArray(glyphs) || glyphs.length !== GLYPH_COUNT) throw new Error(`a font has ${GLYPH_COUNT} glyphs`);
  const text = String(name ?? '');
  const chars = Array.from(text, c => c.codePointAt(0));
  if (chars.length > NAME_BYTES - 1) throw new Error(`the name is ${NAME_BYTES - 1} characters at most`);
  if (chars.some(c => c < 0x20 || c > 0x7e)) throw new Error('the name is printable ASCII only');
  const bpc = bpcOf(height), stride = width * bpc, out = new Uint8Array(SLOT_BYTES).fill(0xff);
  out.set([0x46, 0x4e, 0x54, 0x31], 0);           // 'F' 'N' 'T' '1'
  out[4] = width;
  out[5] = height;
  out[6] = FIRST_CHAR & 0xff;
  out[7] = FIRST_CHAR >> 8;
  out[8] = GLYPH_COUNT & 0xff;
  out[9] = GLYPH_COUNT >> 8;
  out[10] = bpc;
  out.fill(0, 11, 30);                            // three zero bytes, then the name's own zeroes
  for (let i = 0; i < chars.length; i++) out[14 + i] = chars[i];
  for (let g = 0; g < GLYPH_COUNT; g++) {
    const one = glyphs[g];
    if (!one || one.length !== stride) throw new Error(`glyph ${g} is ${stride} bytes, not ${one?.length}`);
    out.set(one, HEADER_BYTES + g * stride);
  }
  const crc = crc16(out.subarray(HEADER_BYTES, HEADER_BYTES + stride * GLYPH_COUNT), crc16(out.subarray(0, 30)));
  out[30] = crc & 0xff;
  out[31] = crc >> 8;
  return out;
}

// A slot's bytes -> {ok: true, width, height, name, bpc, glyphs} or {ok: false, why}. Everything the radio checks,
// and the three bytes before the name too.
export function parseFont(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const no = why => ({ ok: false, why });
  if (b.length !== SLOT_BYTES) return no(`a slot is ${SLOT_BYTES} bytes, not ${b.length}`);
  const hdr = parseFontHeader(b);
  if (!hdr) return no(headerWhy(b));
  const { width, height, bpc, name } = hdr;
  const stride = width * bpc, end = HEADER_BYTES + stride * GLYPH_COUNT;
  if (crc16(b.subarray(HEADER_BYTES, end), crc16(b.subarray(0, 30))) !== (b[30] | b[31] << 8))
    return no('the CRC does not match the header and the glyphs');
  const glyphs = [];
  for (let g = 0; g < GLYPH_COUNT; g++) glyphs.push(b.slice(HEADER_BYTES + g * stride, HEADER_BYTES + (g + 1) * stride));
  return { ok: true, width, height, bpc, name, glyphs, end };
}

// The first 32 bytes only: a slot's name and size, without the CRC (the Tools page's list of the two slots). null
// when the header is not a font's.
export function parseFontHeader(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length < HEADER_BYTES) return null;
  if (!(b[0] === 0x46 && b[1] === 0x4e && b[2] === 0x54 && b[3] === 0x31)) return null;
  const width = b[4], height = b[5];
  if (width < 1 || width > GLYPH_MAX_W || height < 1 || height > GLYPH_MAX_H) return null;
  if ((b[6] | b[7] << 8) !== FIRST_CHAR || (b[8] | b[9] << 8) !== GLYPH_COUNT) return null;
  const bpc = bpcOf(height);
  if (b[10] !== bpc || b[11] || b[12] || b[13]) return null;
  let n = 0;
  while (n < NAME_BYTES && b[14 + n]) n++;
  if (n === NAME_BYTES) return null;
  for (let i = 0; i < n; i++) if (b[14 + i] < 0x20 || b[14 + i] > 0x7e) return null;
  for (let i = n; i < NAME_BYTES; i++) if (b[14 + i]) return null;
  return { width, height, bpc, name: String.fromCharCode(...b.subarray(14, 14 + n)) };
}

// Alpha pixels to a font's glyphs: planes is 64 arrays (the characters 0x20..0x5F in order) of width x height alpha
// values, the top row first. A pixel is lit at threshold or above; smear lights it when the one to its left is, for a
// font with no bold face. Returns 64 arrays of width x bytes-per-column, bit 0 of a column's first byte the top row.
export function glyphsFromAlpha(planes, { width, height, threshold = 128, smear = false }) {
  if (!Number.isInteger(width) || width < 1 || width > GLYPH_MAX_W) throw new Error(`a glyph is 1 to ${GLYPH_MAX_W} columns, not ${width}`);
  if (!Number.isInteger(height) || height < 1 || height > GLYPH_MAX_H) throw new Error(`a glyph is 1 to ${GLYPH_MAX_H} rows, not ${height}`);
  if (!Array.isArray(planes) || planes.length !== GLYPH_COUNT) throw new Error(`a font has ${GLYPH_COUNT} glyphs`);
  const bpc = bpcOf(height), n = width * bpc, out = [];
  for (let g = 0; g < GLYPH_COUNT; g++) {
    const p = planes[g];
    if (!p || p.length !== width * height) throw new Error(`glyph ${g} is not ${width} x ${height} pixels`);
    const one = new Uint8Array(n);
    for (let row = 0; row < height; row++)
      for (let col = 0; col < width; col++) {
        const lit = p[row * width + col] >= threshold || (smear && col > 0 && p[row * width + col - 1] >= threshold);
        if (lit) one[col * bpc + (row >> 3)] |= 1 << (row & 7);
      }
    out.push(one);
  }
  return out;
}

function headerWhy(b) {
  if (b.length < HEADER_BYTES) return 'the header is cut short';
  if (!(b[0] === 0x46 && b[1] === 0x4e && b[2] === 0x54 && b[3] === 0x31)) return 'the magic is not FNT1';
  const width = b[4], height = b[5];
  if (width < 1 || width > GLYPH_MAX_W) return `the width is ${width}, not 1 to ${GLYPH_MAX_W}`;
  if (height < 1 || height > GLYPH_MAX_H) return `the height is ${height}, not 1 to ${GLYPH_MAX_H}`;
  if ((b[6] | b[7] << 8) !== FIRST_CHAR) return 'the first character is not 0x20';
  if ((b[8] | b[9] << 8) !== GLYPH_COUNT) return 'the count is not 64';
  if (b[10] !== bpcOf(height)) return `bytes per column is not ${bpcOf(height)}`;
  if (b[11] || b[12] || b[13]) return 'the three bytes before the name are not zero';
  let n = 0;
  while (n < NAME_BYTES && b[14 + n]) n++;
  if (n === NAME_BYTES) return 'the name has no zero at its end';
  for (let i = 0; i < n; i++) if (b[14 + i] < 0x20 || b[14 + i] > 0x7e) return 'the name is not printable ASCII';
  for (let i = n; i < NAME_BYTES; i++) if (b[14 + i]) return 'there is more after the end of the name';
  return 'the header is not a font\'s';
}
