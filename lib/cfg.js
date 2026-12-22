// The build-settings code: which switch values an image was made with, short enough to sit in its build name
// (docs/PATCH-UPDATE.md). One bit per switch of features.mk, in its order, two bits for REGION (0-3), as hex.
// The Makefile computes the same code for a build made with make (CFG_HEX; tests/web_make_host.py checks the two
// agree), so a page can rebuild a radio's exact system in any browser, not only the one that flashed it.

// switches that take more than 0 and 1: REGION (0 chosen in the menu, 1 US, 2 EU/UK, 3 AU)
const width = f => (f.values ? 2 : 1);

export function cfgBits(features) { return features.reduce((n, f) => n + width(f), 0); }

// features: a version's switches; switches: {name: value}, a missing one at the version's default -> hex, no leading 0
export function cfgCode(features, switches = {}) {
  if (!features.length) return '';
  let bits = '';
  for (const f of features) {
    const v = +(switches[f.name] ?? f.default);
    bits += width(f) === 2 ? String((v >> 1) & 1) + String(v & 1) : v ? '1' : '0';
  }
  return BigInt('0b' + bits).toString(16);
}

// hex -> {name: value} with all of the version's switches; null when the code is not one this version's switches make
export function cfgSwitches(features, code) {
  const bits = cfgBits(features);
  if (!features.length || !/^[0-9a-f]{1,16}$/.test(code || '')) return null;
  if (BigInt('0x' + code) >= (1n << BigInt(bits))) return null;
  const all = BigInt('0x' + code).toString(2).padStart(bits, '0'), out = {};
  let at = 0;
  for (const f of features) {
    if (width(f) === 2) { out[f.name] = (all[at] === '1' ? 2 : 0) + (all[at + 1] === '1' ? 1 : 0); at += 2; }
    else out[f.name] = all[at++] === '1' ? 1 : 0;
  }
  return out;
}
