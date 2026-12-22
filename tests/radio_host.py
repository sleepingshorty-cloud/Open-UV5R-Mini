#!/usr/bin/env python3
r"""Build and run tests/radio_host.c (src/radio/radio.c with stand-in drivers) three times: transmit compiled off, and
on, and on with the NRFB variant file.

    python tests/radio_host.py

Needs a host gcc (MSYS2 mingw64 on Windows: put C:\msys64\mingw64\bin on PATH).
"""
import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def main():
    out = os.path.join(ROOT, 'build', 'host')
    os.makedirs(out, exist_ok=True)
    rc = 0
    for tx, kind in ((0, 'nrf'), (1, 'nrf'), (1, 'nrfb')):
        exe = os.path.join(out, 'radio_host_tx%d%s%s' % (tx, '_nrfb' if kind == 'nrfb' else '',
              '.exe' if os.name == 'nt' else ''))
        subprocess.run(['gcc', '-std=c11', '-O1', '-Wall', '-Wextra', '-Werror', '-DRADIO_ENABLE_TX=%d' % tx] +
              (['-DKIND_NRFB'] if kind == 'nrfb' else []) + [
                        '-I', os.path.join(ROOT, 'tests', 'stubs'), '-I', os.path.join(ROOT, 'src'),
                        os.path.join(ROOT, 'tests', 'radio_host.c'), os.path.join(ROOT, 'src', 'radio', 'radio.c'),
                        os.path.join(ROOT, 'src', 'radio', 'voice.c'),
                        os.path.join(ROOT, 'src', 'radio', 'txlock.c'), os.path.join(ROOT, 'src', 'variant', kind + '.c'),
                        os.path.join(ROOT, 'src', 'store', 'calib.c'), os.path.join(ROOT, 'src', 'store', 'channels.c'),
                        os.path.join(ROOT, 'src', 'radio', 'tones.c'), os.path.join(ROOT, 'src', 'app', 'battery.c'),
                        os.path.join(ROOT, 'src', 'radio', 'scan.c'), os.path.join(ROOT, 'src', 'radio', 'dualwatch.c'),
                        os.path.join(ROOT, 'src', 'radio', 'vox.c'), os.path.join(ROOT, 'src', 'radio', 'dtmfseq.c'),
                        os.path.join(ROOT, 'src', 'radio', 'ax25.c'), '-DCHANNELS_HOST_TEST',
                        '-o', exe], check=True)
        rc |= subprocess.run([exe]).returncode
    return rc


if __name__ == '__main__':
    sys.exit(main())
