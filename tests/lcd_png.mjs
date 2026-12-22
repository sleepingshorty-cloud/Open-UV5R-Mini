// Encode the 128 x 128 RGB565 framebuffer returned by boot_chain.py --lcd.
// Use integer scaling so every LCD pixel occupies exactly four by four pixels.
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { crc32 } from '../web/lib/patch.js';

function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}

function chunk(name, bytes) {
  const block = Buffer.concat([Buffer.from(name), bytes]);
  return Buffer.concat([u32(bytes.length), block, u32(crc32(block))]);
}

export function lcdPng(path, hex) {
  const pixels = Buffer.from(hex, 'hex');
  if (pixels.length !== 128 * 128 * 2) throw Error('Incomplete LCD frame');
  const scale = 4, side = 128 * scale;
  const rows = Buffer.alloc(side * (1 + side * 3));
  let at = 0;
  for (let y = 0; y < side; y++) {
    at++;  // PNG row filter 0
    for (let x = 0; x < side; x++) {
      const c = pixels.readUInt16BE((Math.floor(y / scale) * 128 + Math.floor(x / scale)) * 2);
      rows[at++] = (c >> 11) * 255 / 31;
      rows[at++] = (c >> 5 & 63) * 255 / 63;
      rows[at++] = (c & 31) * 255 / 31;
    }
  }
  const header = Buffer.concat([u32(side), u32(side), Buffer.from([8, 2, 0, 0, 0])]);
  writeFileSync(path, Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]));
}
