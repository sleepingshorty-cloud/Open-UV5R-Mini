"""Check the staged test site before publishing it. No network or radio."""
from pathlib import Path
import gzip
import hashlib
import json
import re
import subprocess
import sys
import zlib

site = Path(sys.argv[1] if len(sys.argv) > 1 else 'build/site')
head = subprocess.check_output(['git', 'rev-parse', 'HEAD'], text=True).strip()


def read(path):
    return json.loads((site / path).read_bytes())


meta = read('meta.json')
index = read('versions/index.json')
assert meta['repo'] == index['repo'] == 'sleepingshorty-cloud/Open-UV5R-Mini'
assert meta['head'] == index['head'] == head
assert [v['sha'] for v in index['commits']] == [head] and not index['releases']
assert {p.name for p in (site / 'versions').iterdir()} == {'index.json', head + '.json'}
assert hashlib.sha256(gzip.decompress((site / 'toolchain/llvm.wasm.gz').read_bytes())).hexdigest()[:8] == index['toolchain']

market, = read('market/index.json')['versions']
catalog = read('apps/index.json')
assert market['sha'] == catalog['sha'] == head
tools = {'MIC EQ', 'RX EQ', 'RX TUNER', 'TX POWER+', 'FILTERTEST+'}
assert {a['manifest']['name'] for a in catalog['apps']} == tools
assert {a['name'] for a in market['extra']} == tools
assert {a['name'] for a in market['apps']} == {'WEATHER', 'HEARD', 'SYSTEM INFO', 'TASK MANAGER', 'FM RADIO'}
allowed = set()
for app in market['apps'] + market['extra']:
    name = app['file'] if 'file' in app else str(app['id']) + '.bin'
    binary = site / 'market' / head / name
    data = binary.read_bytes()
    assert len(data) == app['size'] and zlib.crc32(data) == app['crc'], name
    allowed.add(binary)
assert set(site.rglob('*.bin')) == allowed
assert 'newerOurs(' not in (site / 'apps.js').read_text(encoding='utf-8')
for page in ('index.html', 'flash.html', 'remote.html'):
    text = (site / page).read_text(encoding='utf-8')
    assert 'github.com/MegaTheLEGEND/Open-UV5R-Mini' in text and meta['repo'] + '/issues' in text
    for pr in (85, 139, 141):
        assert f'https://github.com/MegaTheLEGEND/Open-UV5R-Mini/pull/{pr}"' in text, (page, pr)
    for target in re.findall(r'(?:href|src)="([^"#?]+)', text):
        if not target.startswith('https://'):
            assert (site / target).is_file(), target
for file in site.rglob('*'):
    assert not file.is_symlink() and file.suffix.lower() not in {'.ufw', '.log', '.zip', '.exe', '.elf', '.key', '.pem'}, file
    assert file.name not in {'.git', 'build', 'firmware', '.env'}, file
for path in ('LICENSE.md', 'vendor/mm9pdy/LICENSE.md', 'toolchain/LICENSE.TXT', 'sdk/LICENSE.jieli', '.nojekyll'):
    assert (site / path).is_file(), path
print('Test site OK', head[:7], 'one firmware version, five system modules and five optional tools')
