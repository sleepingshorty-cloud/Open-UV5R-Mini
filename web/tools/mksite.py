#!/usr/bin/env python3
"""Make the web builder and flasher site (docs/WEB-FLASHER.md) in build/site/, ready to serve or publish.

  python web/tools/mksite.py [--toolchain-wasm DIR] [--sdk build/sdk] [--builtins PATH] [-o build/site]

What goes in (all of it may be published; nothing from Baofeng):
  web/                    the page and its scripts (ours)
  fonts/                  assets/fonts/uploadable/*.fnt and index.json: the fonts the Tools page offers
  versions/               the firmware sources of the checked-out test build, read from git
  sdk/                    JieLi's cpu.a, media.a, btctrler.a and their LICENSE (Apache-2.0; docs/THIRD-PARTY.md)
  apps/                   the five test apps from tools/ and their screenshots
  market/                 our apps, built from those sources (index.json, <sha>/<id>.bin; web/tools/mkmarket.mjs)
  toolchain/              llvm.wasm (pi32v2-llvm's clang + ld.lld + llvm-objcopy, web/toolchain/build-wasm.sh),
                          the compiler's headers and compiler-rt's builtins, with LLVM's LICENSE.TXT
The page includes the licensed MM9PDY patches. Users provide their own stock .ufw.
"""
import argparse
from pathlib import Path
import glob
import gzip
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def parse_features(path):
    """features.mk -> [{name, default, help, values?}] in file order; help = the comment block above the switch."""
    out, comment = [], []
    for line in open(path, encoding='utf-8'):
        s = line.rstrip('\n')
        m = re.match(r'^([A-Z_][A-Z0-9_]*)\s*\?=\s*(\d+)', s)
        if m:
            if comment and comment[0].startswith('Apps (MENU'):     # the Apps section's intro, not this switch's
                ends = [i for i, c in enumerate(comment) if 'section itself goes' in c]
                comment = comment[ends[0] + 1:] if ends else comment
            help_ = ' '.join(comment)
            item = {'name': m.group(1), 'default': int(m.group(2)), 'help': help_}
            if item['name'] == 'REGION':
                item['values'] = {'0': 'chosen in the menu', '1': 'US', '2': 'EU/UK', '3': 'AU'}
            out.append(item)
            comment = []
        elif s.startswith('#'):
            t = s.lstrip('#').strip()
            if t:
                comment.append(t)
            else:
                comment = []
        elif not s.strip():
            comment = []
    return out


# What a build needs from a commit: the Makefile and the .mk files at the top, the sources and the linker script
BUILD_EXT = ('.c', '.h', '.S', '.s', '.ld', '.inc', '.mk')


def is_build_file(path):
    if '/' not in path:
        return path == 'Makefile' or path.endswith('.mk')
    return path.startswith('src/') and path.endswith(BUILD_EXT)


def git(*args, **kw):
    return subprocess.run(['git'] + list(args), cwd=ROOT, capture_output=True, check=True, **kw).stdout


def commit_files(sha):
    """{path: text} of the build files at a commit."""
    paths = []
    for line in git('ls-tree', '-r', sha).decode('utf-8', 'replace').splitlines():
        meta, path = line.split('\t', 1)
        mode, kind, obj = meta.split()
        if kind == 'blob' and mode != '120000' and is_build_file(path):
            paths.append((path, obj))
    data = git('cat-file', '--batch', input=''.join(o + '\n' for _, o in paths).encode())
    files, i = {}, 0
    for path, obj in paths:
        nl = data.index(b'\n', i)
        size = int(data[i:nl].split()[2])
        files[path] = data[nl + 1:nl + 1 + size].decode('utf-8', 'replace')
        i = nl + 1 + size + 1
    return files


def features_of(files):
    """parse_features of a commit's features.mk text ([] without one)."""
    text = files.get('features.mk')
    if text is None:
        return []
    tmp = os.path.join(ROOT, 'build', 'features-%d.mk' % os.getpid())
    os.makedirs(os.path.dirname(tmp), exist_ok=True)
    with open(tmp, 'w', encoding='utf-8', newline='') as f:
        f.write(text)
    try:
        return parse_features(tmp)
    finally:
        os.unlink(tmp)


REPO = 'sleepingshorty-cloud/Open-UV5R-Mini'


def toolchain_id(wasm):
    """A short id for a compiler build (llvm.wasm's SHA-256): the page puts it in every build name it makes, so a build
    can say which compiler made it (web/lib/versions.js buildName)."""
    h = hashlib.sha256()
    with open(wasm, 'rb') as f:
        for b in iter(lambda: f.read(1 << 20), b''):
            h.update(b)
    return h.hexdigest()[:8]


def make_versions(out, toolchain='', toolchains=()):
    """Publish only HEAD. A developer checkout may have unrelated branches and tags."""
    vd = Path(out, 'versions')
    vd.mkdir()
    head, date, time, subject = git('log', '-1', '--format=%H%x00%cs%x00%ct%x00%s',
                                    text=True).strip().split('\x00', 3)
    files = commit_files(head)
    features = features_of(files)
    row = {'sha': head, 'date': date, 'time': int(time), 'subject': subject,
           'branches': ['main'], 'tips': ['main'], 'switches': len(features),
           'fw': hashlib.sha256(json.dumps(files, sort_keys=True).encode()).hexdigest()[:16]}
    body = {'sha': head, 'files': files, 'features': features}
    (vd / (head + '.json')).write_text(json.dumps(body), encoding='utf-8')
    index = {'repo': REPO, 'head': head, 'built': head[:7], 'toolchain': toolchain,
             'toolchains': list(toolchains), 'releases': [], 'branches': ['main'], 'commits': [row]}
    (vd / 'index.json').write_text(json.dumps(index, indent=1), encoding='utf-8')
    return index


# The test catalog is deliberately independent of the upstream apps repository.
CATALOG = [
    ('miceq', 'MIC EQ', 'rxtuner_mic_clear', 'Adjust the microphone audio for FM voice. MENU saves the profile.'),
    ('rxeq', 'RX EQ', 'rxtuner_rx_soft', 'Set speaker audio for FM reception. MENU saves the profile.'),
    ('rxtuner', 'RX TUNER', 'rxtuner_dx', 'Compare receiver bandwidth, gain and squelch trim.'),
    ('filtertest', 'FILTERTEST+', None, 'Compare FM receive filters. Save one profile for FM+FILTER mode.'),
    ('txplus', 'TX POWER+', None, 'Optional editor for the three reduced levels. Key 6 works without this app.'),
]


def make_apps(out, index):
    root, ad = Path(ROOT), Path(out, 'apps')
    pictures = ad / 'pictures'
    pictures.mkdir(parents=True)
    apps, pics = [], []
    for key, name, picture, about in CATALOG:
        code = (root / 'tools' / (key + '.c')).read_text(encoding='utf-8')
        if key == 'rxtuner':
            code = code.replace('#include "radio/rxtune.h"', (root / 'src/radio/rxtune.h').read_text(encoding='utf-8'))
        version = re.search(r'^#define APP_VERSION\s+"(\d+\.\d+)"', code, re.M).group(1)
        manifest = {'name': name, 'version': version, 'category': 'Tools', 'description': about}
        apps.append({'path': key + '/' + key + '.c', 'code': code, 'manifest': manifest})
        if picture:
            pics.append(key + '.png')
            shutil.copy(root / 'docs/screenshots' / (picture + '.png'), pictures / pics[-1])
    for key in ('power_L', 'tx_light', 'sql_custom'):
        shutil.copy(root / 'docs/screenshots' / (key + '.png'), pictures)
    catalog = {'sha': index['head'], 'time': index['commits'][0]['time'], 'pictures': pics, 'apps': apps}
    (ad / 'index.json').write_text(json.dumps(catalog), encoding='utf-8')


def make_fonts(out, src):
    """fonts/: the ready-made .fnt files (one font slot each) and index.json, their names."""
    fd = os.path.join(out, 'fonts')
    os.makedirs(fd)
    names = []
    for p in sorted(glob.glob(os.path.join(src, '*.fnt'))):
        if os.path.getsize(p) != 2048:                  # a font slot (src/ui/userfont.h)
            sys.exit('%s is not a 2048-byte font' % p)
        names.append(os.path.basename(p))
        shutil.copy(p, os.path.join(fd, names[-1]))
    with open(os.path.join(fd, 'index.json'), 'w', encoding='utf-8') as f:
        json.dump(names, f)
    print('fonts: %d' % len(names))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('-o', '--out', default=os.path.join(ROOT, 'build', 'site'))
    ap.add_argument('--toolchain-wasm', default=os.path.expanduser('~/wasm/out'),
                    help='folder with llvm.wasm and clang-include/ (web/toolchain/build-wasm.sh)')
    ap.add_argument('--sdk', default=os.path.join(ROOT, 'build', 'sdk'))
    ap.add_argument('--builtins', help='pi32v2 libclang_rt.builtins.a (default: from --llvm-release)')
    ap.add_argument('--llvm-release', default='E:/toolchains/pi32v2-llvm',
                    help='an unpacked pi32v2-llvm release (for the builtins and LICENSE.TXT)')
    ap.add_argument('--toolchain-keep', action='append', default=[], metavar='DIR',
                    help='an older compiler (a --toolchain-wasm folder, e.g. a kept ~/wasm/out): copied to '
                         'toolchain/<id>/ so the page can rebuild the radios it built')
    ap.add_argument('--no-market', action='store_true', help='leave the ready-built apps out (they need node)')
    # The inherited Pages workflow passes --apps. Keep that invocation local to this fork's catalog.
    ap.add_argument('--apps', help=argparse.SUPPRESS)
    a = ap.parse_args()
    out = a.out
    if os.path.isdir(out):
        shutil.rmtree(out)
    os.makedirs(out)

    # the page
    for p in glob.glob(os.path.join(ROOT, 'web', '**', '*'), recursive=True):
        rel = os.path.relpath(p, os.path.join(ROOT, 'web'))
        if os.path.isfile(p) and not rel.startswith(('tools' + os.sep, 'toolchain' + os.sep)):
            os.makedirs(os.path.dirname(os.path.join(out, rel)), exist_ok=True)
            shutil.copy(p, os.path.join(out, rel))

    for name in ('LICENSE.md', 'docs/THIRD-PARTY.md'):
        shutil.copy(os.path.join(ROOT, name), out)

    # the files the page keeps for offline use (web/sw.js SHELL): a missing one is a broken site
    for rel in ('remote.html', 'style.css', 'app.webmanifest', 'cps.js', 'lib/cps.js', 'img/app-192.png'):
        if not os.path.exists(os.path.join(out, rel)):
            sys.exit('the page is missing %s' % rel)

    make_fonts(out, os.path.join(ROOT, 'assets', 'fonts', 'uploadable'))


    # the compiler's id, in every build name the page makes, and the older ones kept for rebuilding old radios
    wasm = os.path.join(a.toolchain_wasm, 'llvm.wasm')
    if not os.path.exists(wasm):
        sys.exit('missing %s (sh web/toolchain/build-wasm.sh)' % wasm)
    tc_id = toolchain_id(wasm)
    keep_tc = []
    for d in a.toolchain_keep:
        w = os.path.join(d, 'llvm.wasm')
        if not os.path.exists(w):
            sys.exit('--toolchain-keep %s: no llvm.wasm in it (a --toolchain-wasm folder)' % d)
        keep_tc.append((toolchain_id(w), w))

    # the firmware sources of each version (from git: commits, not uncommitted changes)
    index = make_versions(out, tc_id, [tc_id] + [k for k, _ in keep_tc if k != tc_id])
    meta = {'build': index['built'], 'repo': index['repo'], 'head': index['head']}
    json.dump(meta, open(os.path.join(out, 'meta.json'), 'w', encoding='utf-8'), indent=1)

    make_apps(out, index)

    # JieLi's libraries with their licence
    os.makedirs(os.path.join(out, 'sdk'))
    for n in ('cpu.a', 'media.a', 'btctrler.a', 'LICENSE.jieli', 'VERSION.txt'):
        src = os.path.join(a.sdk, n)
        if not os.path.exists(src):
            sys.exit('missing %s (sh tools/sdk/fm_libs.sh <sdk clone>)' % src)
        shutil.copy(src, os.path.join(out, 'sdk', n))

    # the toolchain
    tc = os.path.join(out, 'toolchain')
    os.makedirs(tc)
    wasm = os.path.join(a.toolchain_wasm, 'llvm.wasm')
    if not os.path.exists(wasm):
        sys.exit('missing %s (sh web/toolchain/build-wasm.sh)' % wasm)
    with open(wasm, 'rb') as fi, gzip.open(os.path.join(tc, 'llvm.wasm.gz'), 'wb', 9) as fo:
        shutil.copyfileobj(fi, fo)
    hdrs = {}
    inc = os.path.join(a.toolchain_wasm, 'clang-include')
    # only the target-independent C headers (the rest are CUDA, OpenCL and other CPUs' intrinsics)
    keep = re.compile(r'^(__stddef_\w+|__stdarg_\w+|std\w+|float|limits|iso646|inttypes|varargs)\.h$')
    for p in sorted(glob.glob(os.path.join(inc, '*.h'))):
        if not keep.match(os.path.basename(p)):
            continue
        hdrs[os.path.relpath(p, inc).replace('\\', '/')] = open(p, encoding='utf-8', newline='').read()
    json.dump(hdrs, open(os.path.join(tc, 'clang-include.json'), 'w', encoding='utf-8'))
    bl = a.builtins or (glob.glob(os.path.join(a.llvm_release, 'lib', 'clang', '*', 'lib', 'pi32v2',
                                               'libclang_rt.builtins.a')) or [None])[0]
    if not bl:
        sys.exit('no pi32v2 libclang_rt.builtins.a found (--builtins)')
    shutil.copy(bl, os.path.join(tc, 'libclang_rt.builtins.a'))
    shutil.copy(os.path.join(a.llvm_release, 'LICENSE.TXT'), os.path.join(tc, 'LICENSE.TXT'))
    # the older compilers, by id: the page fetches toolchain/<id>/ to rebuild a radio one of them built
    for tid, w in keep_tc:
        if tid == tc_id:
            continue
        od = os.path.join(tc, tid)
        os.makedirs(od)
        with open(w, 'rb') as fi, gzip.open(os.path.join(od, 'llvm.wasm.gz'), 'wb', 9) as fo:
            shutil.copyfileobj(fi, fo)
        shutil.copy(os.path.join(tc, 'clang-include.json'), os.path.join(od, 'clang-include.json'))
        shutil.copy(os.path.join(tc, 'libclang_rt.builtins.a'), os.path.join(od, 'libclang_rt.builtins.a'))
    # the ready-built apps (market/): every app of the newest commit and of each release that has app modules
    node = shutil.which('node')
    if a.no_market or not node:
        print('no market/%s: the Apps page has nothing to install' % ('' if a.no_market else ' (no node)'))
    else:
        # tried three times: node's own JIT sometimes dies on GitHub's runners ("Check failed: jit_page", SIGTRAP)
        for tries in range(3):
            r = subprocess.run([node, os.path.join(ROOT, 'web', 'tools', 'mkmarket.mjs'), out])
            if r.returncode == 0:
                break
            print('mkmarket.mjs ended with %d%s' % (r.returncode, ', again' if tries < 2 else ''))
        else:
            sys.exit('mkmarket.mjs failed three times')
        market = json.loads(Path(out, 'market/index.json').read_text(encoding='utf-8'))['versions']
        if len(market) != 1 or {a['name'] for a in market[0]['extra']} != {x[1] for x in CATALOG}:
            sys.exit('unexpected app catalog for this test build')
    open(os.path.join(out, '.nojekyll'), 'w').close()
    print('site in %s (build %s, %d compiler headers, llvm.wasm.gz %.1f MB)' % (
        out, meta['build'], len(hdrs), os.path.getsize(os.path.join(tc, 'llvm.wasm.gz')) / 1e6))


if __name__ == '__main__':
    main()
