// Compile the actual app, then run its register and storage tests on the host.
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { buildCode } from './userbuild.mjs';

import { forShelf } from '../web/lib/userapp.js';

const code = readFileSync('tools/filtertest.c', 'utf8');
const app = await buildCode(code);
const shelf = { run: 0x1e56000, len: 16384, big: 0x1e6b000, blen: 49152, free: 251, max: 64 };
writeFileSync('build/filtertest.bin', forShelf(app.data, { all: [], ext: [], shelf }, app.name, code).data);
const exe = 'build/filtertest_host' + (process.platform === 'win32' ? '.exe' : '');
execFileSync('gcc', ['-std=c11', '-DSPLIT_IMAGE=1', '-DSETTINGS_ENABLE_SAVE=1', '-Itools', '-Isrc', 'tests/filtertest_host.c', 'src/app/appdata.c',
  'src/module/shelf.c', 'src/radio/dualwatch.c', 'src/patch/patch.c', '-o', exe], { stdio: 'inherit' });
execFileSync(exe, [], { stdio: 'inherit' });
