// The two outside files, fetched by the user's browser and checked like hand-loaded ones.
// This site never holds the stock file: it comes from its MEGA link (decrypted here with the key in the link, as
// MEGA's own page does). The loader patch comes from this site's own copy (web/vendor/mm9pdy, redistributed
// unmodified under its licence), else from MM9PDY's GitHub repo at a pinned commit. Each is then checked
// against its pinned SHA-256, so a changed or wrong file is refused like a hand-loaded one.
import { KINDS, sha256 } from './ufw.js';

const PATCH_LOCAL = 'vendor/mm9pdy/';
// the V0.05 patch is from a later commit than the other two; it is served from this site's copy
const PATCH_URL = 'https://raw.githubusercontent.com/pskillen/mm9pdy-firmware/' +
  '6f23730a1edbcbce603252edcfa84ebb44760330/releases/baofeng-uv5rmini/to-stock/';
export const SOURCES = {
  nrf: {
    stock: 'https://mega.nz/folder/R25ngQJK/file/FuQhUBwL#5_nxDESoOMmW6Vc4zpP_Ftjr_Q-b1UES9LES8SkTKcU',
    patch: 'uv5rmini-fw-to-stock-nrf-v0.27-hw1.7-1.1.0.patch.json',
    patchSha: 'dd515ff91cd8372671c531327939cf846751b861f21221d919def91c2d0cdd30',
  },
  nrfb: {
    stock: 'https://mega.nz/folder/R25ngQJK/file/ErYzTbAD#AcG51vs_3wGTTN7wqGJ6IsWmR8CI0JLzQBI4EQQbnaM',
    patch: 'uv5rmini-fw-to-stock-nrfb-v0.04-hw1.7-1.0.0.patch.json',
    patchSha: '55de01669b514a17eeee4062024ca5a5dccc8fc625e892b671298fa7e9c3fefe',
  },
  nrfb05: {
    stock: 'https://mega.nz/folder/R25ngQJK/file/13YDGLRQ#oPs4u2qXENajkLgQFLoP6Yuk9AASLBjZTHAddY52w24',
    patch: 'uv5rmini-fw-to-stock-nrfb-v0.05-hw1.7-1.1.2.patch.json',
    patchSha: 'bbc7b4afcaa76a688af016cdd76fb7ce68de532ec89a4f1e6c3347cf4cffc016',
  },
};
// hardware V1.0: a V0.26 file we assembled from a flash dump (Baofeng publishes none that we know of), one file of the
// public folder https://mega.nz/folder/R25ngQJK#OpOpTyoHMnsCIPoTMHCykw: folder id, file id, the file's own key.
SOURCES.nrfhw10 = { ...SOURCES.nrf, stock: 'https://mega.nz/folder/R25ngQJK/file/A7AHwZha#qlzkMvQQcuZwSNYTJK30R5-Qx68ZO6bsUq6R0Rvw7eM' };

function b64url(s) {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(b, c => c.charCodeAt(0));
}

// a public MEGA file link -> its bytes. progress(got, total)
export async function fetchMega(link, progress = () => {}) {
  const m = link.match(/mega\.nz\/(?:folder\/([\w-]+)\/)?file\/([\w-]+)#([\w-]+)/);
  if (!m) throw new Error('not a MEGA file link');
  const [, folder, id, keyStr] = m;
  const r = await fetch('https://g.api.mega.co.nz/cs?id=' + Date.now() + (folder ? '&n=' + folder : ''), {
    method: 'POST', body: JSON.stringify([{ a: 'g', g: 1, ssl: 2, [folder ? 'n' : 'p']: id }]),
  });
  if (!r.ok) throw new Error('MEGA: ' + r.status);
  const [info] = await r.json();
  if (typeof info === 'number' || !info.g) throw new Error('MEGA refused the link (error ' + JSON.stringify(info) + ')');
  // the link's key: 32 bytes; the AES key is its two halves XORed, the counter starts at bytes 16..23
  const k = b64url(keyStr);
  if (k.length !== 32) throw new Error('MEGA link key has the wrong length');
  const aes = new Uint8Array(16), ctr = new Uint8Array(16);
  for (let i = 0; i < 16; i++) aes[i] = k[i] ^ k[i + 16];
  ctr.set(k.subarray(16, 24));
  const d = await fetch(info.g);
  if (!d.ok) throw new Error('MEGA download: ' + d.status);
  const parts = []; let got = 0;
  const reader = d.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); got += value.length; progress(got, info.s);
  }
  const enc = new Uint8Array(got); let o = 0;
  for (const p of parts) { enc.set(p, o); o += p.length; }
  const key = await crypto.subtle.importKey('raw', aes, 'AES-CTR', false, ['decrypt']);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-CTR', counter: ctr, length: 64 }, key, enc));
}

export async function fetchStock(kind, progress) {
  const b = await fetchMega(SOURCES[kind].stock, progress);
  if (await sha256(b) !== KINDS[kind].stockSha) throw new Error(`the downloaded stock file is not ${KINDS[kind].stockFile} (SHA-256 differs)`);
  return b;
}

// base: the site's address. Tries the site's copy, then MM9PDY's repo; either must match the pinned SHA-256.
export async function fetchPatch(kind, base = '') {
  const P = SOURCES[kind];
  let last;
  const upstream = kind === 'nrfb05' ? PATCH_URL.replace(/6f23730a[0-9a-f]+/, '6e0811e105083ccaa83e396a855abccba5f1d356') : PATCH_URL;
  for (const url of [base + PATCH_LOCAL + P.patch, upstream + P.patch]) {
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`${url}: ${r.status}`);
      const bytes = new Uint8Array(await r.arrayBuffer());
      if (await sha256(bytes) !== P.patchSha) throw new Error(`${url}: not the pinned file (SHA-256 differs)`);
      return JSON.parse(new TextDecoder().decode(bytes));
    } catch (e) { last = e; }
  }
  throw last;
}
