// Talking to a radio that runs our firmware (normal mode, not the update mode), over the K1 cable at 115200:
// the programming protocol of src/app/program.c (CHIRP's, plus our "P"/"Q" for the power-on picture).
// link: WebSerialLink (lib/flasher.js) or anything with read(ms), write(bytes), close().

export const PROG_BAUD = 115200;
export const PIC_W = 128, PIC_H = 128, PIC_BYTES = PIC_W * PIC_H * 2;
const HELLO = new TextEncoder().encode('PROGRAMCOLORPROU');
const BLOCK = 0x80, ACK = 0x06;

async function readN(link, n, ms) {
  const end = performance.now() + ms;
  let buf = new Uint8Array(0);
  while (buf.length < n && performance.now() < end) {
    const got = await link.read(Math.max(1, end - performance.now()));
    if (got.length) { const b = new Uint8Array(buf.length + got.length); b.set(buf); b.set(got, buf.length); buf = b; }
  }
  return buf;
}

// The radio looks for the hello in its main loop (any screen but an open app that holds the cable).
export async function hello(link, log = () => {}) {
  for (let i = 0; i < 4; i++) {
    await link.read(0);                            // drop anything old
    await link.write(HELLO);
    const r = await readN(link, 1, 1500);
    if (r.length && r[r.length - 1] === ACK) return true;
    log(`no answer to the hello (try ${i + 1} of 4)`);
  }
  throw new Error('The radio did not answer. It must be on, running Open-UV5R-Mini (not the update mode), on its ' +
    'main screen, with the cable in. Another program may hold the port.');
}

export async function end(link) { try { await link.write(new Uint8Array([0x45])); } catch { /* */ } }   // "E"

export async function writePicture(link, pix, { progress = () => {}, log = () => {}, cancelled = () => false } = {}) {
  if (pix.length !== PIC_BYTES) throw new Error('a picture is ' + PIC_BYTES + ' bytes');
  await hello(link, log);
  for (let off = 0; off < PIC_BYTES; off += BLOCK) {
    if (cancelled()) { await end(link); throw new Error('cancelled'); }
    const f = new Uint8Array(4 + BLOCK);
    f.set([0x50, off >> 8, off & 0xFF, BLOCK]); f.set(pix.subarray(off, off + BLOCK), 4);
    await link.write(f);
    const r = await readN(link, 1, 3000);
    if (!r.length || r[0] !== ACK) {
      await end(link);
      throw new Error(r.length ? `the radio refused the block at ${off} (0x${r[0].toString(16)}): built without saving?`
        : `no answer for the block at ${off}`);
    }
    progress((off + BLOCK) / PIC_BYTES / 2);
  }
  const back = await readBlocks(link, p => progress(0.5 + p / 2));
  await end(link);
  for (let i = 0; i < PIC_BYTES; i++) if (back[i] !== pix[i]) throw new Error('read back differs at byte ' + i);
  log('Written and read back: the radio shows it at the next power-on.');
}

async function readBlocks(link, progress) {
  const out = new Uint8Array(PIC_BYTES);
  for (let off = 0; off < PIC_BYTES; off += BLOCK) {
    await link.write(new Uint8Array([0x51, off >> 8, off & 0xFF, BLOCK]));
    const r = await readN(link, 4 + BLOCK, 3000);
    if (r.length < 4 + BLOCK || r[0] !== 0x51 || ((r[1] << 8) | r[2]) !== off) throw new Error('no picture data at ' + off);
    out.set(r.subarray(4), off);
    progress((off + BLOCK) / PIC_BYTES);
  }
  return out;
}

export async function readPicture(link, { progress = () => {}, log = () => {} } = {}) {
  await hello(link, log);
  const pix = await readBlocks(link, progress);
  await end(link);
  return pix;
}

// Any image -> 128x128 RGB565, low byte first (what app.c's splash draws), filling the square (cropped to fit).
export async function pictureFrom(file, fit = 'cover') {
  const bmp = await createImageBitmap(file);
  const c = document.createElement('canvas'); c.width = PIC_W; c.height = PIC_H;
  const g = c.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, PIC_W, PIC_H);
  const s = fit === 'cover' ? Math.max(PIC_W / bmp.width, PIC_H / bmp.height) : Math.min(PIC_W / bmp.width, PIC_H / bmp.height);
  const w = bmp.width * s, h = bmp.height * s;
  g.imageSmoothingQuality = 'high';
  g.drawImage(bmp, (PIC_W - w) / 2, (PIC_H - h) / 2, w, h);
  return toRgb565(g.getImageData(0, 0, PIC_W, PIC_H).data);
}

export function toRgb565(rgba) {
  const out = new Uint8Array(PIC_BYTES);
  for (let i = 0, o = 0; o < PIC_BYTES; i += 4, o += 2) {
    const v = ((rgba[i] >> 3) << 11) | ((rgba[i + 1] >> 2) << 5) | (rgba[i + 2] >> 3);
    out[o] = v & 0xFF; out[o + 1] = v >> 8;
  }
  return out;
}

export function drawRgb565(canvas, pix) {
  const g = canvas.getContext('2d'), img = g.createImageData(PIC_W, PIC_H);
  for (let i = 0, o = 0; i < PIC_BYTES; i += 2, o += 4) {
    const v = pix[i] | (pix[i + 1] << 8);
    img.data[o] = ((v >> 11) & 31) * 255 / 31; img.data[o + 1] = ((v >> 5) & 63) * 255 / 63;
    img.data[o + 2] = (v & 31) * 255 / 31; img.data[o + 3] = 255;
  }
  g.putImageData(img, 0, 0);
}

export const BLANK_PICTURE = () => new Uint8Array(PIC_BYTES).fill(0xFF);   // all FF: no picture (app.c skips it)
