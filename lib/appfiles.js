// An app of several files (C and C++, docs/MAKE-APPS.md) as one text, which is how the rest of the page keeps and passes on an app's
// code: each file after a line "//@file name". An app of one C file is just that file, with no such line.
const MARK = /^\/\/@file[ \t]+(\S+)[ \t]*$/;
export const NAME_OK = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,30}\.(?:c|cpp|h|hpp)$/;
export const MAX_FILES = 24, MAX_TEXT = 200000;
export const isCode = name => /\.(c|cpp)$/.test(name);
export const isCpp = name => /\.cpp$/.test(name);

// -> [{name, text}]; throws when a name is not right or there twice
export function splitFiles(code) {
  const rows = code.replace(/\r/g, '').split('\n'), out = [];
  let cur = null;
  for (const r of rows) {
    const m = MARK.exec(r);
    if (m) { out.push(cur = { name: m[1], rows: [] }); continue; }
    if (!cur) {
      if (!rows.some(x => MARK.test(x))) return [{ name: 'app.c', text: code.replace(/\r/g, '') }];
      if (r.trim()) throw new Error('there is something before the first //@file line');
      continue;
    }
    cur.rows.push(r);
  }
  const files = out.map(f => ({ name: f.name, text: f.rows.join('\n').replace(/\n*$/, '\n') }));
  checkNames(files.map(f => f.name));
  return files;
}

// what is wrong with a list of file names, as an error
export function checkNames(names) {
  const seen = new Set();
  for (const n of names) {
    if (!NAME_OK.test(n)) throw new Error(`the file name ${n}: letters, digits, _ and -, then .c, .cpp, .h or .hpp`);
    if (seen.has(n.toLowerCase())) throw new Error(`two files are called ${n}`);
    seen.add(n.toLowerCase());
  }
  const objs = names.filter(isCode).map(n => n.replace(/\.\w+$/, '').toLowerCase());
  for (const o of objs) if (objs.filter(x => x === o).length > 1) throw new Error(`${o}.c and ${o}.cpp can't be in one app`);
  if (names.length > MAX_FILES) throw new Error(`an app has at most ${MAX_FILES} files`);
  if (!names.some(isCode)) throw new Error('an app has a .c or .cpp file');
}

// one C file called app.c: without a line of its own, as it always was
export function joinFiles(files) {
  if (files.length === 1 && files[0].name === 'app.c') return files[0].text;
  return files.map(f => `//@file ${f.name}\n${f.text.replace(/\n*$/, '\n')}`).join('');
}

// the file with the USER_APP line, or the first
const plain = t => t.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
export const mainOf = files => files.find(f => isCode(f.name) && /\bUSER_APP(?:_RX)?\s*\(/.test(plain(f.text))) || files.find(f => isCode(f.name));

// What C++ needs of the header, whatever version of it there is. new and delete are not there: there is no heap for apps
export const CXX = 'src/user/_cxx.hpp';
const CXX_TEXT = `extern "C" {
#include "app/userapp.h"
extern const AppDef_t APP_USER;
__attribute__((weak)) void __cxa_pure_virtual(void) { for (;;) { } }
}
__attribute__((weak)) void operator delete(void *) noexcept { }
__attribute__((weak)) void operator delete(void *, __SIZE_TYPE__) noexcept { }
`;
// where they are for the compiler: {path: text}
export function sourcesOf(code) {
  const out = {};
  for (const f of splitFiles(code)) out['src/user/' + f.name] = f.text;
  out[CXX] = CXX_TEXT;
  return out;
}

// clang's arguments for C++ instead of C
export const cxxArgs = args => ['-x', 'c++', '-std=c++17', '-fno-exceptions', '-fno-rtti', '-fno-threadsafe-statics', '-fno-use-cxa-atexit', '-Wglobal-constructors', '-Werror=global-constructors',
  '-Wexit-time-destructors', '-Werror=exit-time-destructors', '-include', CXX, ...args.filter(a => !a.startsWith('-std='))];
