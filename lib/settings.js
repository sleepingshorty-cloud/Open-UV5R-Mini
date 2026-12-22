// The radio's settings and power-on picture over the remote link (src/app/remset.h). The radio lists what it has, so
// this knows no setting by name: a new one in the firmware, or one that isn't there, needs nothing here.
// link: lib/remote.js's SerialRemote or BleRemote.
import { PIC_BYTES } from './radio.js';
import { parseFontHeader } from './fontpack.js';

const LINE = 96;                         // picture bytes a line
const FONT_SLOT = 2048, FONT_LINE = 96;  // a channel-name font's slot, and a 'font w' line (src/ui/userfont.h)
export class NoSettings extends Error {}

async function cmd(link, line, ms = 5000) {
  try { return await link.cmd(line, ms); } catch (e) { throw new Error(e.message.replace(/^err /, '')); }
}

export async function readConf(link) {
  let lines;
  try { lines = await link.cmd('set'); } catch (e) {
    if (e.message.startsWith('err')) throw new NoSettings('this firmware does not list its settings');
    throw e;
  }
  const c = { save: false, boot: 0, font: 0, sections: [] };
  for (const l of lines) {
    const w = l.split(' ');
    if (w[0] === 'conf') for (const kv of w.slice(1)) {
      const [k, v] = kv.split('=');
      if (k === 'save') c.save = v === '1'; else if (k === 'boot') c.boot = +v; else if (k === 'font') c.font = +v;
    } else if (w[0] === 'sec') c.sections.push({ id: +w[1], name: w.slice(3).join(' '), rows: [] });
  }
  return c;
}

export function parseRow(l) {
  const m = /^set (\d+) (\w+) (-?\d+) (-?\d+) ([^|]*)\|(.*)$/.exec(l);
  return m && { id: +m[1], kind: m[2], a: +m[3], b: +m[4], name: m[5], value: m[6] };
}

export async function readSection(link, id) {
  const rows = [];
  for (let more = true; more;) {
    const lines = await cmd(link, `set sec ${id} ${rows.length}`), n = rows.length;
    more = lines[lines.length - 1] === 'more';
    for (const l of lines) { const r = parseRow(l); if (r) rows.push(r); }
    if (more && rows.length === n) break;
  }
  return rows;
}

export async function readOptions(link, row) {
  const out = [];
  while (out.length < row.a) {
    const lines = await cmd(link, `set opt ${row.id} ${out.length}`), n = out.length;
    for (const l of lines) if (l.startsWith('opt ')) out.push(...l.slice(4).split('|'));
    if (out.length === n) break;
  }
  return out;
}

// the row as the radio has it now
export async function putSetting(link, id, value) {
  const lines = await cmd(link, `set put ${id} ${value}`);
  return parseRow(lines[lines.length - 1] || '');
}

const b64 = b => btoa(String.fromCharCode(...b));

export async function readBoot(link, { progress = () => {} } = {}) {
  const out = new Uint8Array(PIC_BYTES), many = link.ble ? 2 : 4;
  for (let off = 0; off < PIC_BYTES;) {
    const start = off;
    for (const l of await cmd(link, `boot r ${off} ${many}`)) {
      const w = l.split(' ');
      if (w[0] !== 'd' || +w[1] !== off) continue;
      const d = Uint8Array.from(atob(w[2]), c => c.charCodeAt(0));
      out.set(d.subarray(0, PIC_BYTES - off), off);
      off += d.length;
    }
    if (off === start) throw new Error('no picture data at ' + off);
    progress(Math.min(1, off / PIC_BYTES));
  }
  return out;
}

// 'font get': the channel name's slot, the two slots' names ('-' for an empty one) and, from a system with the
// third field, the system font's slot. The sizes come from the slots' headers, one short read each, so the page can
// say what is in them.
async function fontSlot(link, n) {
  const out = new Uint8Array(FONT_LINE);
  for (const l of await cmd(link, `font r ${n} 0 1`)) {
    const w = l.split(' ');
    if (w[0] !== 'd' || +w[1] !== 0 || !w[2]) continue;
    const d = Uint8Array.from(atob(w[2]), c => c.charCodeAt(0));
    out.set(d.subarray(0, FONT_LINE), 0);
  }
  return parseFontHeader(out);
}

// { active: 0..2, sys: 0..2 or null (an older system has no third field), slots: [{name, width, height}, null] }
export async function readFonts(link) {
  const lines = await cmd(link, 'font get');
  const l = lines.find(x => x.startsWith('font '));
  if (!l) throw new Error('the radio did not answer with its font slots');
  const w = l.split(' '), names = (w[2] || '-|-').split('|');
  const sys = w.length > 3 && /^\d+$/.test(w[3]) ? +w[3] : null;   // no third field: a system from before the menu font
  const slots = [];
  for (let i = 0; i < 2; i++) {
    const name = names[i] && names[i] !== '-' ? names[i] : '';
    if (!name) { slots.push(null); continue; }
    let hdr = null;
    try { hdr = await fontSlot(link, i + 1); } catch { /* the name alone still lists it */ }
    slots.push({ name: hdr?.name || name, width: hdr?.width || 0, height: hdr?.height || 0 });
  }
  return { active: +w[1] || 0, sys, slots };
}

// A whole slot back: 96 bytes a line, as readBoot does for the picture.
export async function readFontSlot(link, slot) {
  const out = new Uint8Array(FONT_SLOT), many = link.ble ? 2 : 4;
  for (let off = 0; off < FONT_SLOT;) {
    const start = off;
    for (const l of await cmd(link, `font r ${slot} ${off} ${many}`, 10000)) {
      const w = l.split(' ');
      if (w[0] !== 'd' || +w[1] !== off) continue;
      const d = Uint8Array.from(atob(w[2]), c => c.charCodeAt(0));
      out.set(d.subarray(0, FONT_SLOT - off), off);
      off += d.length;
    }
    if (off === start) throw new Error('no font data at byte ' + off);
  }
  return out;
}

// The slot's 2048 bytes in 96-byte lines, then 'font end', then the slot read back and compared.
export async function writeFont(link, slot, bytes, { progress = () => {} } = {}) {
  if (slot !== 1 && slot !== 2) throw new Error('a font goes into slot 1 or 2');
  if (bytes.length !== FONT_SLOT) throw new Error('a font slot is ' + FONT_SLOT + ' bytes');
  for (let off = 0; off < FONT_SLOT; off += FONT_LINE) {
    await cmd(link, `font w ${slot} ${off} ${b64(bytes.subarray(off, off + FONT_LINE))}`, 10000);
    progress(0.8 * off / FONT_SLOT);
  }
  await cmd(link, 'font end', 10000);
  const back = await readFontSlot(link, slot);
  for (let i = 0; i < FONT_SLOT; i++) if (back[i] !== bytes[i]) throw new Error('read back differs at byte ' + i);
  progress(1);
}

// 'font use N': 0 the built-in font, 1 or 2 a slot. target is 'name' (the channel name) or 'sys' (every screen's
// text). Throws the radio's own reason (an empty slot, one too big for the 6 x 8 menu cell, the write gap).
export async function useFont(link, n, target = 'name') {
  await cmd(link, `font use ${n}${target === 'sys' ? ' sys' : ''}`);
}

export async function writeBoot(link, pix, { progress = () => {} } = {}) {
  if (pix.length !== PIC_BYTES) throw new Error('a picture is ' + PIC_BYTES + ' bytes');
  for (let off = 0; off < PIC_BYTES; off += LINE) {
    await cmd(link, `boot w ${off} ${b64(pix.subarray(off, off + LINE))}`);
    progress(off / PIC_BYTES / 2);
  }
  await cmd(link, 'boot end');
  const back = await readBoot(link, { progress: p => progress(0.5 + p / 2) });
  for (let i = 0; i < PIC_BYTES; i++) if (back[i] !== pix[i]) throw new Error('read back differs at byte ' + i);
}
