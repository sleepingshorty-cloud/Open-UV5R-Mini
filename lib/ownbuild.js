// Builds people's own apps on the page (userapp.js with the site's compiler): for make.js and sources.js.
import { loadToolchain, startWorker } from './build.js';
import { loadIndex, loadVersion } from './versions.js';
import { buildUser, hasNeeds, sectorsOf, HEADER } from './userapp.js';
import { sourcesOf } from './appfiles.js';
import { APPS } from './appinfo.js';

const BASE = new URL('..', import.meta.url).href;

async function sources(sha) {
  const index = await loadIndex(BASE);
  const v = await loadVersion(BASE, index, sha || index.head);
  if (!('src/module/map.h' in v.files)) throw new Error('this site has no version to build apps against');
  const files = { ...v.files };
  if (!files[HEADER]) {                            // a version from before there was one: the newest one's does for it
    const n = await loadVersion(BASE, index, index.head);
    if (!n.files[HEADER]) throw new Error('this site can\'t build apps yet');
    files[HEADER] = n.files[HEADER];
  }
  return files;
}

// does a version have what an app asks for (APP_NEEDS)?
export const versionHas = async (sha, code) => hasNeeds(await sources(sha), code);

// code: one app's source; sha: the version to build against; have: what lib/updater.js radioInfo says (null: no radio). -> the module
export async function buildOwn(code, sha, have, log, out = () => {}, taken = APPS.filter(a => !a.moved).map(a => a.name)) {
  const files = await sources(sha), tc = await loadToolchain(BASE, log);
  const w = startWorker(tc, { ...files, ...sourcesOf(code) });
  try {
    await w.ready;
    return await buildUser({ files, code, have, taken, log: l => { out(l); log(l); },
      compile: job => w.call('compile', { job }), link: (plan, objs) => w.call('link', { plan, objs }) });
  } finally { w.stop(); }
}

// the radio as it will be with that one in it
export function withApp(have, m) {
  const it = { ext: m.ext, at: m.at, id: m.id, size: m.size, crc: m.crc, name: m.name, ver: m.ver, sectors: sectorsOf(m.size) };
  const gone = x => x.id === m.id || m.gone?.includes(x);
  const mods = [...have.mods.filter(x => !gone(x)), ...(m.ext ? [] : [it])], ext = [...have.ext.filter(x => x.id !== m.id), ...(m.ext ? [it] : [])];
  const shelf = have.shelf && { ...have.shelf, free: have.shelf.of - ext.reduce((a, x) => a + x.sectors, 0) };
  return { ...have, mods, ext, all: [...mods, ...ext], shelf };
}

// several, one after the other: each gets a place the ones before it leave free
export async function buildAll(codes, sha, have, log, taken = undefined) {
  const made = [];
  let now = have;
  for (const c of codes) {
    const m = await buildOwn(c, sha, now, log, () => {}, taken);
    now = withApp(now, m);
    made.push(m);
  }
  return made;
}
