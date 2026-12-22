"""Compile the two standalone EQ editors and the system profiles against simulated registers."""
from pathlib import Path
import os
import subprocess

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'build' / 'host'


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    for name in ('miceq', 'rxeq', 'voice'):
        exe = OUT / (name + '_host' + ('.exe' if os.name == 'nt' else ''))
        sources = [f'tests/{name}_host.c']
        if name == 'voice':
            sources.append('src/radio/voice.c')
        subprocess.run([os.environ.get('CC', 'gcc'), '-std=c11', '-O2', '-Wall', '-Wextra',
                        '-Werror', '-Isrc', *sources, '-o', str(exe)], cwd=ROOT, check=True)
        subprocess.run([str(exe)], cwd=ROOT, check=True)


if __name__ == '__main__':
    main()
