"""Make one self-contained C file for the web app builder."""
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def pack():
    source = (ROOT / 'tools/rxtuner.c').read_text(encoding='utf-8')
    shared = (ROOT / 'src/radio/rxtune.h').read_text(encoding='utf-8')
    name = '#include "radio/rxtune.h"'
    if source.count(name) != 1:
        raise ValueError('RX TUNER needs the shared receiver controls')
    return source.replace(name, shared)


if __name__ == '__main__':
    target = ROOT / 'build/rxtuner.c'
    target.parent.mkdir(exist_ok=True)
    target.write_text(pack(), encoding='utf-8', newline='\n')
    print(target)
