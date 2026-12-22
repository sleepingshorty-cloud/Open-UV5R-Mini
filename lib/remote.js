// The radio's remote-control monitor (src/app/monitor.c) from the browser: the same text protocol as
// tools/radiomon.py and tools/radio_mcp.py. Commands are "!..." lines; replies are "@..." lines ending with "@ok" or
// "@err ..."; unasked "#..." lines are events. Two links: the K1 cable (Web Serial, 115200) and Bluetooth LE (Web
// Bluetooth, the radio's Nordic UART Service, while BT SERIAL is open or BLUETOOTH is on in its menu).

export const NUS = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
const NUS_RX = '6e400002-b5a3-f393-e0a9-e50e24dcca9e';   // we write
const NUS_TX = '6e400003-b5a3-f393-e0a9-e50e24dcca9e';   // the radio notifies
const enc = new TextEncoder(), dec = new TextDecoder();

export class LineLink {
  constructor() { this.buf = ''; this.waiting = null; this.closed = false; this.onEvent = () => {}; this.onLine = () => {}; this.onReply = () => {}; this.onPic = null; this.onAudio = null; this.busy = Promise.resolve(); this.lent = null; }
  // The bytes as they come off the link. While the CPS has them lent (lend) they go to it instead of becoming lines.
  onBytes(b) {
    if (this.lent) { this.lent.arrive(b); return; }
    this.gotText(dec.decode(b, { stream: true }));
  }
  gotText(t) {
    this.buf += t;
    let i;
    while ((i = this.buf.search(/\r?\n/)) >= 0) {
      const line = this.buf.slice(0, i); this.buf = this.buf.slice(i + (this.buf[i] === '\r' ? 2 : 1));
      if (!line) continue;
      this.onLine(line);
      if (line[0] === '~') { this.onPic?.(line.slice(1)); continue; }   // the picture's changes, unasked (!pic s)
      if (line[0] === '%') { this.onAudio?.(line.slice(1)); continue; }   // what the radio hears (AUDIO LINK, lib/audio.js)
      if (line[0] === '#') { this.onEvent(line.slice(1)); continue; }
      if (line[0] !== '@') continue;
      if (!this.waiting) { this.onReply(line.slice(1)); continue; }
      if (line === '@ok' || line.startsWith('@err')) {
        const w = this.waiting; this.waiting = null; clearTimeout(w.t);
        line === '@ok' ? w.res(w.lines) : w.rej(Object.assign(new Error(line.slice(1)), { lines: w.lines }));
      } else this.waiting.lines.push(line.slice(1));
    }
  }
  // one command at a time; the radio's first command after a pause is sometimes lost, so one retry on a timeout
  cmd(c, ms = 3000) {
    const run = async () => {
      if (this.lent) throw new Error('the CPS has the link');
      for (let tryN = 0; ; tryN++) {
        if (this.closed) throw new Error('the link was closed');
        try {
          return await new Promise((res, rej) => {
            this.waiting = { res, rej, lines: [], t: setTimeout(() => { this.waiting = null; rej(new Error('no reply')); }, ms) };
            this.write(enc.encode('!' + c + '\r\n')).catch(e => {
              if (this.waiting) { clearTimeout(this.waiting.t); this.waiting = null; }
              rej(this.closed ? new Error('the link was closed') : e);
            });
          });
        } catch (e) { if (tryN || e.message !== 'no reply') throw e; }
      }
    };
    return this.exclusive(run);
  }
  // fn alone on the link; inside it, send() lines and take the answers with onReply
  exclusive(fn) {
    const p = this.busy.then(fn, fn);
    this.busy = p.catch(() => {});
    return p;
  }
  send(c) {
    if (this.lent) return Promise.reject(new Error('the CPS has the link'));
    return this.write(enc.encode('!' + c + '\r\n'));
  }
  // Hand the raw bytes to the CPS (lib/cps.js speaks the radio's programming protocol) for a while, and take them back
  // with release(). The port stays open. Nothing else may send in the meantime: cmd() and send() refuse, and the page
  // stops its polling.
  lend() {
    if (this.closed) throw new Error('the link was closed');
    if (this.lent) throw new Error('the CPS already has the link');
    this.buf = '';
    this.lent = new RawLink(this);
    return this.lent;
  }
  unlend(raw) {
    if (this.lent !== raw) return;
    this.lent = null;
    this.buf = '';
  }
}

// A link lent to the CPS: the interface lib/cps.js expects, read(ms) and write(bytes), over the same open port.
// release() gives the line protocol back, also after an error or a cancel.
export class RawLink {
  constructor(link) { this.link = link; this.parts = []; this.waiters = []; this.done = false; }
  arrive(b) {
    if (this.done || !b || !b.length) return;
    this.parts.push(new Uint8Array(b));
    this.waiters.splice(0).forEach(w => w());
  }
  async read(ms) {
    if (this.done) throw new Error('the link is no longer lent to the CPS');
    if (!this.parts.length && ms > 0) {
      await new Promise(res => { const t = setTimeout(res, ms); this.waiters.push(() => { clearTimeout(t); res(); }); });
    }
    const parts = this.parts.splice(0);
    let n = 0;
    for (const p of parts) n += p.length;
    const out = new Uint8Array(n);
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  }
  async write(b) {
    if (this.done) throw new Error('the link is no longer lent to the CPS');
    return this.link.write(b);
  }
  release() {
    if (this.done) return;
    this.done = true;
    this.parts.length = 0;
    this.waiters.splice(0).forEach(w => w());      // a read still waiting is answered with nothing
    this.link.unlend(this);
  }
}

export class SerialRemote extends LineLink {
  async open(port = null) {
    this.port = port || await navigator.serial.requestPort();
    await this.port.open({ baudRate: 115200 });
    try { await this.port.setSignals({ dataTerminalReady: false, requestToSend: false }); } catch { /* */ }
    this.writer = this.port.writable.getWriter();
    this.reader = this.port.readable.getReader();
    this.loop = (async () => {
      // a noise byte (framing, overrun, break) ends the stream but not the port: read on from its new one
      while (!this.closed && this.port.readable) {
        try {
          if (!this.reader) this.reader = this.port.readable.getReader();
          for (;;) { const { value, done } = await this.reader.read(); if (done) break; this.onBytes(value); }
          break;
        } catch { /* */ }
        try { this.reader.releaseLock(); } catch { /* */ }
        this.reader = null;
      }
    })();
    this.name = 'cable';
  }
  async write(b) {
    if (this.closed) throw new Error('the link was closed');
    if (!this.port.writable) throw new Error('the cable is gone: plug it in again and connect');
    await this.writer.write(b);
  }
  async close() {                       // each step by itself: one that fails must not leave the port open
    this.closed = true;
    try { await this.reader?.cancel(); } catch { /* */ }
    await this.loop;
    try { this.reader?.releaseLock(); } catch { /* */ }
    try { this.writer.releaseLock(); } catch { /* */ }
    try { await this.port.close(); } catch { /* */ }
  }
}

function within(ms, p) {
  let t;
  return Promise.race([p, new Promise((_, rej) => { t = setTimeout(() => rej(new Error('no reply')), ms); })]).finally(() => clearTimeout(t));
}

export class BleRemote extends LineLink {
  // a radio this page may already use (after a reload; not every browser tells)
  static async known(id) {
    try { return (await navigator.bluetooth.getDevices()).find(d => d.id === id) || null; } catch { return null; }
  }
  async open(dev = null) {
    this.dev = dev || await navigator.bluetooth.requestDevice({ filters: [{ services: [NUS] }], optionalServices: [NUS] })
      .catch(() => navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: [NUS] }));
    this.onGone = () => { if (this.closed || this.hold) return; this.closed = true; this.onEvent('Bluetooth link closed'); this.onClosed?.(); };
    this.dev.addEventListener('gattserverdisconnected', this.onGone);
    let gatt;
    try { gatt = await this.dev.gatt.connect(); } catch (e) {     // one remembered from before a refresh has to be heard first
      if (!dev?.watchAdvertisements) throw e;
      const stop = new AbortController();
      await new Promise((res, rej) => {
        const t = setTimeout(() => rej(e), 12000);
        dev.addEventListener('advertisementreceived', () => { clearTimeout(t); res(); }, { once: true });
        dev.watchAdvertisements({ signal: stop.signal }).catch(() => rej(e));
      }).finally(() => stop.abort());
      gatt = await this.dev.gatt.connect();
    }
    await this.attach(gatt);
    this.ble = true;
    this.name = this.dev.name || 'Bluetooth';
  }
  async attach(gatt) {
    const svc = await gatt.getPrimaryService(NUS);
    this.rx = await svc.getCharacteristic(NUS_RX);
    this.tx = await svc.getCharacteristic(NUS_TX);
    this.tx.addEventListener('characteristicvaluechanged', e => {
      const v = e.target.value;          // a DataView: as bytes
      this.onBytes(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
    });
    await this.tx.startNotifications();
  }
  // Links can stop in the middle of much data, some with the browser none the wiser: a new one to the same radio. hold: one that
  // closes by itself meanwhile is not the end (lib/updater.js).
  async revive() {
    for (let n = 0; n < 2 && !this.closed; n++) {
      try { this.dev.gatt.disconnect(); } catch { /* */ }
      await new Promise(r => setTimeout(r, 700));
      try {
        await within(5000, (async () => this.attach(await this.dev.gatt.connect()))());
        this.buf = '';
        return;
      } catch { /* */ }
    }
    this.hold = false;
    this.onGone();
    throw new Error('the Bluetooth link was lost');
  }
  async write(b) {                      // 20 bytes a write (the default ATT MTU)
    for (let i = 0; i < b.length; i += 20) await within(3000, this.rx.writeValueWithoutResponse(b.subarray(i, i + 20)));
  }
  async close() {
    this.closed = true;
    this.dev?.removeEventListener('gattserverdisconnected', this.onGone);
    try { this.dev.gatt.disconnect(); } catch { /* */ }
  }
}

// The picture from "!pic" lines (src/app/monpic.h): "pRRRRGGGG..." the palette (RGB565), "t IIC ..." / "t IIPPPP<base64>"
// 8x8 tiles. Keeps the tiles; draw() paints the whole 128x128.
export class Picture {
  constructor() { this.pal = [0]; this.tiles = Array.from({ length: 256 }, () => ({ p: [0, 0, 0, 0], b: new Uint8Array(16) })); }
  feed(lines) {
    let seen = false;
    for (const l of lines) {
      if (l[0] === 'p') this.pal = (l.slice(1).match(/.{4}/g) || []).map(h => parseInt(h, 16));
      else if (l[0] === 't') for (const w of l.split(' ').slice(1)) {
        const t = this.tiles[parseInt(w.slice(0, 2), 16)];
        if (!t) continue;
        seen = true;
        if (w.length === 15) {               // two colours, one bit a pixel
          t.p = [parseInt(w[3], 16), parseInt(w[2], 16), 0, 0];
          const one = atob(w.slice(4));
          for (let r = 0; r < 8; r++) {
            let v = one.charCodeAt(r), o = 0;
            for (let x = 0; x < 8; x++) o |= (v >> x & 1) << 2 * x;
            t.b[2 * r] = o & 255; t.b[2 * r + 1] = o >> 8;
          }
        } else if (w.length === 3) { t.p = Array(4).fill(parseInt(w[2], 16)); t.b = new Uint8Array(16); }
        else if (w.length === 28) {
          const v = parseInt(w.slice(2, 6), 16);
          t.p = [v & 15, v >> 4 & 15, v >> 8 & 15, v >> 12];
          t.b = Uint8Array.from(atob(w.slice(6)), c => c.charCodeAt(0));
        }
      }
    }
    return seen;
  }
  pixel(x, y) {
    const t = this.tiles[(y >> 3) * 16 + (x >> 3)];
    return this.pal[t.p[t.b[(y & 7) * 2 + (x >> 2 & 1)] >> (x & 3) * 2 & 3]] || 0;
  }
  draw(canvas) {
    const g = canvas.getContext('2d'), img = g.createImageData(128, 128);
    for (let y = 0, o = 0; y < 128; y++) for (let x = 0; x < 128; x++, o += 4) {
      const v = this.pixel(x, y);
      img.data[o] = (v >> 11) * 255 / 31; img.data[o + 1] = (v >> 5 & 63) * 255 / 63; img.data[o + 2] = (v & 31) * 255 / 31;
      img.data[o + 3] = 255;
    }
    if (canvas.width !== 128) canvas.width = canvas.height = 128;
    g.putImageData(img, 0, 0);
  }
}

// "!screen" lines: "RR|text of 21 columns|" with RR the pixel row in hex
export function parseScreen(lines) {
  const rows = [];
  for (const l of lines) {
    const m = /^([0-9A-F]{2})\|(.*)\|$/.exec(l);
    if (m) rows.push({ y: parseInt(m[1], 16), text: m[2] });
  }
  return rows;
}
