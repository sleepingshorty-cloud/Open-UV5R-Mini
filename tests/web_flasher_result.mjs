// A result after all 960 reads and one after a repeated block. No stock files or serial port.
import assert from 'node:assert/strict';
import { jlCrypt } from '../web/lib/ufw.js';
import { flashRadio, frame, CMD_BAUD, CMD_LENGTH, CMD_DATA, CMD_RESULT, RECOVER } from '../web/lib/flasher.js';

const image = new Uint8Array(0x7b200);
const hdr = Buffer.alloc(0x40), rec = Buffer.alloc(0x50);
hdr.writeUInt16LE(1, 8);
rec.writeUInt32LE(0x200, 8);
rec.writeUInt32LE(0x7b000, 12);
rec.write('flash.bin', 0x40);
image.set(jlCrypt(hdr));
image.set(jlCrypt(rec), 0x40);

for (const complete of [true, false]) {
  const packets = [frame(CMD_BAUD), frame(CMD_LENGTH, [0, 0x80, 7, 0])];
  for (let off = 0x7b000; off >= 0x3200; off -= 512) {
    const read = Buffer.alloc(8);
    read.writeUInt32LE(!complete && off === 0x3200 ? 0x7b000 : off);
    read.writeUInt32LE(512, 4);
    packets.push(frame(CMD_DATA, read));
  }
  const result = frame(CMD_RESULT, [0x88]);
  packets.push(result);
  let last;
  const link = { read: () => packets.shift(), write: b => { last = b; }, setBaud: () => {} };
  const [ok, msg] = await flashRadio(link, image, { replyDelay: 0 });
  assert.equal(ok, false);
  assert.deepEqual(last, result);
  assert.equal(msg.includes('retained resources'), complete);
  assert.equal(msg.includes(RECOVER), !complete);
}
console.log('Web flasher 0x88 with complete and incomplete transfers: OK');
