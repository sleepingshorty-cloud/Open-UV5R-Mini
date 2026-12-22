// Simulated V0.05 loader. No serial port or radio.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { makeRecovery } from '../web/lib/recovery.js';
import { jlCrypt, needsRescueWarning, updateModeStatus } from '../web/lib/ufw.js';
import { flashRadio, frame, CMD_BAUD, CMD_LENGTH, CMD_DATA, CMD_RESULT } from '../web/lib/flasher.js';

// The warning depends on the detected Open marker, even if its description changes.
const encoder = new TextEncoder();
const stockApp = encoder.encode('stock');
for (const [kind, ranges] of [['nrf', 'A000-7B000,FA000-FE000'], ['nrfb05', 'A000-7B000,F9000-FD000']]) {
  const [mode, detail] = updateModeStatus(encoder.encode('OPENUV5R-UPDATE-MODE/1 writes=' + ranges + ';'), stockApp, kind);
  assert.equal(mode, 'ours');
  assert.equal(needsRescueWarning([['Update mode', true, detail]]), true);
  const [stockMode, stockDetail] = updateModeStatus(stockApp, stockApp, kind);
  assert.equal(stockMode, 'stock');
  assert.equal(needsRescueWarning([['Update mode', true, stockDetail]]), false);
  assert.equal(updateModeStatus(encoder.encode('OPENUV5R-UPDATE-MODE/1 writes=0-FFFFF;'), stockApp, kind)[0], 'none');
}

const image = new Uint8Array(0x7b200);
const hdr = Buffer.alloc(0x40), rec = Buffer.alloc(0x50);
hdr.writeUInt16LE(1, 8);
rec.writeUInt32LE(0x200, 8);
rec.writeUInt32LE(0x7b000, 12);
rec.write('flash.bin', 0x40);
image.set(jlCrypt(hdr));
image.set(jlCrypt(rec), 0x40);
const read = off => {
  const request = Buffer.alloc(8);
  request.writeUInt32LE(off);
  request.writeUInt32LE(512, 4);
  return frame(CMD_DATA, request);
};
const length = frame(CMD_LENGTH, [0, 0x80, 7, 0]);
const hello = frame(CMD_BAUD), done = frame(CMD_RESULT, [0]);
const start = [hello, read(0), read(0x3200)];
let clock = 0;
Object.defineProperty(globalThis, 'performance', { value: { now: () => clock } });
async function attempt(packets, success, writes) {
  const sent = [];
  const link = {
    read(ms) { clock += ms; return packets.shift() || new Uint8Array(); },
    write(b) { sent.push(b[4]); },
    setBaud() { assert.fail('loader recovery must stay at 9600'); }
  };
  const [ok, message, offer] = await flashRadio(link, image, { recovery: true, replyDelay: 0 });
  assert.equal(ok, success, message);
  assert.ok(!offer, 'never suggest a second recovery');
  assert.equal(sent.length, writes);
}
await attempt([], false, 0);
await attempt([hello, length], false, 1);
await attempt([...start, frame(CMD_LENGTH, [0, 0, 7, 0])], false, 3);
await attempt([...start, length, read(0x7b000), done], false, 6);
const blocks = Array.from({ length: 960 }, (_, i) => read(0x7b000 - 512 * i));
await attempt([...start, length, ...blocks, frame(CMD_RESULT, [0x88])], false, 965);
// An impossible inbound length must not stall parsing of the next valid frame.
await attempt([Uint8Array.of(0xaa, 0x55, 0xff, 0xff), ...start, length, ...blocks, done], true, 965);
console.log('Recovery session, input resynchronisation and refusal cases passed.');

if (process.argv.length > 2) {
  const [, , stockPath, openPath, expectedPath] = process.argv;
  const bytes = p => Uint8Array.from(readFileSync(p));
  const stock = bytes(stockPath), normal = bytes(openPath);
  const patch = JSON.parse(readFileSync('web/vendor/mm9pdy/uv5rmini-fw-to-stock-nrfb-v0.05-hw1.7-1.1.2.patch.json'));
  const recovered = await makeRecovery(stock, patch, normal);
  assert.deepEqual(normal, bytes(openPath));
  assert.deepEqual(stock, bytes(stockPath));
  assert.ok(Buffer.from(recovered).equals(readFileSync(expectedPath)));
  await assert.rejects(makeRecovery(stock, patch, recovered));
  await assert.rejects(makeRecovery(stock, patch, stock));
  normal[0x3200] ^= 1;
  await assert.rejects(makeRecovery(stock, patch, normal));
  await assert.rejects(makeRecovery(new Uint8Array(512), patch, normal));
  console.log('Matches Python byte for byte. Original inputs intact. Invalid files refused.');
}
