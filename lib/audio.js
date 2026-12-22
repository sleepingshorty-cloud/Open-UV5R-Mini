// What the radio hears, played here: the lines "%..." of AUDIO LINK (src/app/audiolink.h). Each line: a counter digit, 4
// characters of the decoder's state (predictor 16 bits, step index 8), then 80 characters of IMA ADPCM, six bits each as
// '0' + v, little end first: 120 samples at 6 kHz, low nibble first.
export const RATE = 6000;
const STEP = [7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118,
  130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060,
  1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484,
  7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767];
const MOVE = [-1, -1, -1, -1, 2, 4, 6, 8];

// one line (without the '%') -> { seq, samples: Float32Array of 120 in -1..1 }, or null if it is not one
export function decodeLine(line) {
  if (line.length !== 85) return null;
  const v6 = i => line.charCodeAt(i) - 48, word = i => v6(i) | v6(i + 1) << 6 | v6(i + 2) << 12 | v6(i + 3) << 18;
  for (let i = 1; i < 85; i++) if (v6(i) < 0 || v6(i) > 63) return null;
  const st = word(1);
  let pred = (st & 0xFFFF) << 16 >> 16, index = Math.min(88, st >> 16 & 0xFF);
  const out = new Float32Array(120);
  let n = 0;
  for (let i = 5; i < 85; i += 4) {
    const w = word(i);
    for (let b = 0; b < 3; b++) {
      const byte = w >> (8 * b) & 0xFF;
      for (const c of [byte & 15, byte >> 4]) {
        const step = STEP[index];
        let diff = step >> 3;
        if (c & 4) diff += step;
        if (c & 2) diff += step >> 1;
        if (c & 1) diff += step >> 2;
        pred = Math.max(-32768, Math.min(32767, pred + (c & 8 ? -diff : diff)));
        index = Math.max(0, Math.min(88, index + MOVE[c & 7]));
        out[n++] = pred / 32768;
      }
    }
  }
  return { seq: line[0], samples: out };
}

// plays the lines as they come, about 150 ms behind so that the link's bumps don't break it up
export class Player {
  constructor(ctx = null) { this.ctx = ctx; this.at = 0; this.lines = 0; this.lost = 0; this.last = null; }
  start() {
    if (!this.ctx) this.ctx = new AudioContext();
    this.ctx.resume?.();
    this.at = 0;
  }
  stop() { this.ctx?.close?.(); this.ctx = null; }
  feed(line) {
    const d = decodeLine(line);
    if (!d) return;
    this.lines++;
    if (this.last !== null && parseInt(d.seq, 16) !== ((parseInt(this.last, 16) + 1) & 15)) this.lost++;
    this.last = d.seq;
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (this.at < now + 0.05 || this.at > now + 0.6) this.at = now + 0.15;   // started, a gap, or too far behind
    const b = this.ctx.createBuffer(1, d.samples.length, RATE);
    b.copyToChannel(d.samples, 0);
    const s = this.ctx.createBufferSource();
    s.buffer = b;
    s.connect(this.ctx.destination);
    s.start(this.at);
    this.at += d.samples.length / RATE;
  }
}
