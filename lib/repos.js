// Apps from other people's GitHub repositories: what a pasted link means, and the apps found there. An app is one .c or .cpp file with a
// USER_APP line, or a folder whose manifest.json lists several files (docs/MAKE-APPS.md); there is no list to keep. Used by sources.js and tests/repos_host.mjs.
import { nameOf, versionOf, authorOf, AUTHOR } from './userapp.js';
import { splitFiles, joinFiles, mainOf, checkNames, isCode } from './appfiles.js';

export const MAX_FILES = 60, MAX_CODE = 200000;

// "owner/repo", "https://github.com/owner/repo", ".../tree/branch/folder" -> {owner, name, ref, path}; throws
export function parseRepo(text) {
  let t = text.trim().replace(/^git@github\.com:/i, '').replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, '');
  if (/^[a-z]+:\/\//i.test(t)) throw new Error('only GitHub repositories work');
  t = t.replace(/[?#].*$/, '').replace(/\/+$/, '');
  const w = t.split('/');
  const owner = w[0], name = (w[1] || '').replace(/\.git$/i, '');
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(owner || '') || !/^[\w.-]{1,100}$/.test(name) || name === '.' || name === '..') throw new Error('paste a link like https://github.com/someone/apps');
  let ref = '', path = '';
  if (w[2] === 'tree' || w[2] === 'blob') { ref = w[3] || ''; path = w.slice(4).join('/'); }
  else if (w.length > 2) throw new Error('paste the repository\'s own link, or one of its folders');
  if (ref && !/^[\w.-]{1,100}$/.test(ref)) throw new Error('that branch name does not work here');
  if (path.split('/').includes('..')) throw new Error('that folder does not work here');
  return { owner, name, ref, path: decodeURI(path) };
}
export const repoName = r => `${r.owner}/${r.name}` + (r.ref ? ` (${r.ref}${r.path ? ', ' + r.path : ''})` : '');
export const repoUrl = r => `https://github.com/${r.owner}/${r.name}` + (r.ref ? `/tree/${r.ref}${r.path ? '/' + r.path : ''}` : '');
export const sameRepo = (a, b) => repoUrl(a).toLowerCase() === repoUrl(b).toLowerCase();

// An app's manifest.json (its name, version and what its card says), as the lines an app without one has in its source. They go to the
// end, so that the compiler's line numbers stay. Throws when it is not one
export function applyManifest(code, man) {
  const m = typeof man === 'string' ? JSON.parse(man) : man, s = v => `"${String(v).replace(/["\\\n\r]/g, "'")}"`;
  if (!m || typeof m !== 'object' || !m.name || !m.version) throw new Error('manifest.json: name and version are missing');
  if (m.name !== nameOf(code)) throw new Error(`manifest.json says ${m.name}, the source ${nameOf(code)}`);
  if (m.author !== undefined && !AUTHOR.test(String(m.author))) throw new Error('manifest.json: author is one GitHub username with an @, like "@octocat"');
  const out = [['VERSION', s(m.version)]];
  for (const [k, w] of [['title', 'TITLE'], ['category', 'CATEGORY'], ['description', 'ABOUT'], ['news', 'NEWS'], ['needs', 'NEEDS'], ['system', 'SYSTEM'], ['warning', 'WARN'], ['mod', 'MOD'], ['modTried', 'MOD_TRIED'], ['author', 'AUTHOR']]) if (m[k]) out.push([w, s(m[k])]);
  if (m.id) out.push(['ID', String(+m.id)]);
  if (m.quiet) out.push(['QUIET', '1']);
  const add = '\n/* from manifest.json */\n' + out.map(([w, v]) => `#define APP_${w} ${v}\n`).join(''), files = splitFiles(code), main = mainOf(files);
  return joinFiles(files.map(f => f === main ? { name: f.name, text: f.text.replace(/\s*$/, '\n') + add } : f));
}

// manifest.json's "sources": ["one.cpp", "two.cpp", "two.h"], null: it has none. Throws when they are not right
export function sourceList(man) {
  const m = typeof man === 'string' ? JSON.parse(man) : man;
  if (m?.sources === undefined) return null;
  if (!Array.isArray(m.sources) || !m.sources.every(n => typeof n === 'string')) throw new Error('manifest.json: sources is a list of file names');
  checkNames(m.sources);
  if (!isCode(m.sources[0])) throw new Error('manifest.json: the first of sources is the file with USER_APP');
  return m.sources;
}

// the first comment, without the app's name in front of it: what the card says
export function aboutOf(code, name) {
  const own = /^[ \t]*#[ \t]*define[ \t]+APP_ABOUT[ \t]+"([^"\n]{1,600})/m.exec(code);
  if (own) return own[1];
  code = mainOf(splitFiles(code)).text;
  const m = /^\s*(?:\/\/[ \t]*([^\n]*)|\/\*+([\s\S]*?)\*\/)/.exec(code);
  if (!m) return '';
  let t = (m[1] ?? m[2]).replace(/^[ \t]*\*+/gm, ' ').replace(/\s+/g, ' ').trim();
  if (t.toUpperCase().startsWith(name + ':')) t = t.slice(name.length + 1).trim();
  return t.length > 600 ? t.slice(0, 599).trim() + '…' : t;
}

async function api(get, path) {
  const r = await get('https://api.github.com/repos/' + path, { cache: 'no-cache', headers: { Accept: 'application/vnd.github+json' } });
  if (r.status === 404 || r.status === 409 || r.status === 422) throw new Error('GitHub has no such repository or branch, or it is empty or private');
  if (r.status === 403 || r.status === 429) {
    const reset = +r.headers.get('x-ratelimit-reset');
    throw new Error('GitHub\'s limit for pages like this one (60 requests an hour) is used up.' + (reset ? ' Try again after ' + new Date(reset * 1000).toLocaleTimeString() + '.' : ''));
  }
  if (!r.ok) throw new Error(`GitHub: ${r.status}`);
  return r.json();
}

// Two requests to GitHub's counted API, one to its file server for each file.
// -> {sha, time, date, apps: [{name, ver, author, about, path, code}], skipped: [{path, why}]}
// known: commits whose files are here already: for one of those only {sha, same: true}
export async function fetchRepo(repo, get = (u, o) => fetch(u, o), known = [], max = MAX_FILES) {
  const head = `${repo.owner}/${repo.name}`;
  const c = await api(get, `${head}/commits/${encodeURIComponent(repo.ref || 'HEAD')}`);
  const time = Date.parse(c.commit?.committer?.date || '') / 1000 || 0;
  if (known.includes(c.sha)) return { sha: c.sha, same: true };
  const tree = await api(get, `${head}/git/trees/${c.sha}?recursive=1`);
  const under = repo.path ? repo.path + (isCode(repo.path) ? '' : '/') : '';
  const blobs = tree.tree.filter(t => t.type === 'blob' && t.mode !== '120000' && t.path.startsWith(under));
  let list = blobs.filter(t => isCode(t.path)), skipped = [];
  const dir = p => p.slice(0, p.lastIndexOf('/') + 1), mans = new Map(blobs.filter(t => /(^|\/)manifest\.json$/.test(t.path) && t.size < 20000).map(t => [dir(t.path), t.path]));
  for (const t of list.filter(x => x.size > MAX_CODE)) skipped.push({ path: t.path, why: 'too long' });
  list = list.filter(x => x.size <= MAX_CODE);
  if (list.length > max) { skipped.push({ path: `${list.length - max} files`, why: `at most ${max} are looked at` }); list = list.slice(0, max); }
  const codes = new Array(list.length), raw = async path => {
    const r = await get(`https://raw.githubusercontent.com/${head}/${c.sha}/${path.split('/').map(encodeURIComponent).join('/')}`);
    if (!r.ok) throw new Error(`${path}: ${r.status}`);
    return (await r.text()).replace(/\r/g, '');
  };
  let next = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < list.length) {
      const i = next++;
      codes[i] = await raw(list[i].path);
      const m = nameOf(codes[i]) && mans.get(dir(list[i].path));     // only files with a USER_APP line
      if (m) try {
        const man = await raw(m), names = sourceList(man), at = dir(list[i].path), here = list[i].path.slice(at.length);
        if (names) {                                   // a folder of several files
          if (!names.includes(here)) { codes[i] = ''; continue; }
          const size = n => blobs.find(b => b.path === at + n)?.size;
          for (const n of names) if (size(n) === undefined) throw new Error(`manifest.json: there is no ${n}`);
          if (names.reduce((a, n) => a + size(n), 0) > MAX_CODE) throw new Error('too long');
          const texts = await Promise.all(names.map(n => n === here ? codes[i] : raw(at + n)));
          codes[i] = joinFiles(names.map((name, k) => ({ name, text: texts[k] })));
          if (mainOf(splitFiles(codes[i])).name !== here) { codes[i] = ''; continue; }   // it is there once, with its own file's path
        } else if (!here.endsWith('.c')) codes[i] = joinFiles([{ name: here, text: codes[i] }]);
        codes[i] = applyManifest(codes[i], man);
      } catch (e) { skipped.push({ path: list[i].path, why: e.message }); codes[i] = ''; }
      else if (nameOf(codes[i]) && !list[i].path.endsWith('.c')) codes[i] = joinFiles([{ name: list[i].path.replace(/^.*\//, ''), text: codes[i] }]);
    }
  }));
  const apps = [];
  list.forEach((t, i) => {
    const name = nameOf(codes[i]);
    if (!name) return;                              // some other C file
    if (apps.some(a => a.name === name)) { skipped.push({ path: t.path, why: `there is a ${name} already` }); return; }
    try { apps.push({ name, ver: versionOf(codes[i]), author: authorOf(codes[i]), about: aboutOf(codes[i], name), path: t.path, code: codes[i] }); }
    catch (e) { skipped.push({ path: t.path, why: e.message }); }
  });
  apps.sort((a, b) => a.name < b.name ? -1 : 1);
  if (tree.truncated) skipped.push({ path: 'some files', why: 'GitHub sent only part of the list' });
  return { sha: c.sha, time, date: (c.commit?.committer?.date || '').slice(0, 10), apps, skipped };
}

// the state of an app of a repository: mods: the radio's apps, or null. 'available' | 'installed' | 'update' | 'taken'
export function stateOf(app, mods, siteNames) {
  if (siteNames.includes(app.name)) return { state: 'taken', mod: null };
  const mod = (mods || []).find(m => m.name === app.name && m.id >= 30) || null;
  return { state: !mod ? 'available' : mod.ver < app.ver ? 'update' : 'installed', mod };
}
