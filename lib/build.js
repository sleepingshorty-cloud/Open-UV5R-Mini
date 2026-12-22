// The in-browser build: fetch the toolchain and sources (cached by the browser), compile every file in a pool of
// Web Workers, link, and hand back firmware.bin. The steps are the chosen version's own Makefile's (plan.js, make.js;
// tests/web_make_host.py checks them against GNU make).
import { makePlan, SDK_LIBS, BUILTINS } from './plan.js';

const cache = {};
async function fetchBytes(url, progress) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  const total = +r.headers.get('content-length') || 0;
  if (!r.body || !progress) return new Uint8Array(await r.arrayBuffer());
  const reader = r.body.getReader();
  const parts = []; let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); got += value.length;
    progress(got, total);
  }
  const out = new Uint8Array(got); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// Gunzip with the browser's own DecompressionStream (llvm.wasm.gz: GitHub Pages does not compress .wasm).
async function gunzip(bytes) {
  const s = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

// id: '' for the site's compiler (toolchain/), else one it keeps for older builds (toolchain/<id>/), so a radio built
// by an earlier compiler can still be rebuilt exactly (index.toolchains lists the ones the site has).
export async function loadToolchain(base, log, id = '') {
  if (cache[id]) return cache[id];
  const dir = 'toolchain/' + (id ? id + '/' : '');
  log(`Downloading the compiler${id ? ' ' + id : ''} (once; the browser keeps it)...`);
  let last = 0;
  const gz = await fetchBytes(base + dir + 'llvm.wasm.gz', (g, t) => {
    const p = t ? Math.floor(g * 100 / t) : Math.floor(g / 1e6);
    if (p >= last + 10) { last = p; log(t ? `  ${p}%` : `  ${p} MB`); }
  });
  log('Starting the compiler...');
  const module = await WebAssembly.compile(await gunzip(gz));
  const [inc, cpu, media, btc, rt] = await Promise.all([
    fetch(base + dir + 'clang-include.json').then(r => r.json()),
    fetchBytes(base + 'sdk/cpu.a'), fetchBytes(base + 'sdk/media.a'), fetchBytes(base + 'sdk/btctrler.a'),
    fetchBytes(base + dir + 'libclang_rt.builtins.a'),
  ]);
  const files = { [SDK_LIBS[0]]: cpu, [SDK_LIBS[1]]: media, [SDK_LIBS[2]]: btc, [BUILTINS]: rt };
  cache[id] = { module, files, clangInclude: inc };
  return cache[id];
}

export function startWorker(tc, files) {
  const w = new Worker(new URL('./build-worker.js', import.meta.url), { type: 'module' });
  const pending = new Map(); let next = 1;
  const ready = new Promise((res, rej) => {
    w.onmessage = e => {
      if (e.data.type === 'ready') return res();
      const p = pending.get(e.data.id); pending.delete(e.data.id); p(e.data);
    };
    w.onerror = e => rej(new Error('worker: ' + e.message));
  });
  w.postMessage({ type: 'init', module: tc.module, files: { ...files, ...tc.files }, clangInclude: tc.clangInclude });
  const call = (type, msg) => new Promise(res => { const id = next++; pending.set(id, res); w.postMessage({ type, id, ...msg }); });
  return { ready, call, stop: () => w.terminate() };
}

// version: from versions.js; switches: {ENABLE_x: 0|1, REGION: n}; build: the FW_BUILD name.
// goal: 'all' (NRF) or 'nrfb': a target of the Makefile (KINDS in ufw.js). Returns {bin, plan, seconds, build}
export async function buildFirmware(base, version, switches, build, log, goal = 'all', toolchain = '') {
  const plan = makePlan(version.files, switches, build, goal);   // first: a Makefile this page can't read stops here
  for (const n of plan.notes) log('Note: ' + n);
  const tc = await loadToolchain(base, log, toolchain);
  const t0 = performance.now();
  const n = Math.max(1, Math.min(navigator.hardwareConcurrency || 4, 8, plan.compile.length));
  log(`Compiling ${plan.compile.length} files with ${n} workers...`);
  const workers = Array.from({ length: n }, () => startWorker(tc, version.files));
  try {
    await Promise.all(workers.map(w => w.ready));
    const queue = plan.compile.slice();
    const objs = {}; let failed = null, done = 0;
    await Promise.all(workers.map(async w => {
      while (queue.length && !failed) {
        const job = queue.shift();
        const r = await w.call('compile', { job });
        for (const l of r.log) log('  ' + l);
        if (r.code) { failed = `${job.src}: the compiler stopped (exit ${r.code})`; break; }
        objs[job.obj] = r.obj;
        if (++done % 10 === 0) log(`  ${done}/${plan.compile.length}`);
      }
    }));
    if (failed) throw new Error(failed);
    log('Linking (with JieLi\'s libraries, link-time optimised)...');
    const r = await workers[0].call('link', { plan, objs });
    for (const l of r.log) log('  ' + l);
    if (r.code || !r.bin) throw new Error(`the linker stopped (exit ${r.code})`);
    const seconds = (performance.now() - t0) / 1000;
    log(`Built firmware.bin: ${r.bin.length} bytes in ${seconds.toFixed(1)} s (build ${build}).`);
    return { bin: r.bin, plan, seconds, build };
  } finally {
    workers.forEach(w => w.stop());
  }
}
