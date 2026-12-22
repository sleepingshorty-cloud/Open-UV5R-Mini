#!/usr/bin/env python3
"""tests/cw_chain_host.c: the real app/rf.c over the real radio/radio.c with radio_host's stand-in drivers, one CW run
through both layers: grant, prepare, sidetone, a mark, a gap, the next mark, release, and the core's refusal text.
The seam the two layer tests stub: neither rf_host nor radio_host can see the other side.

    python tests/cw_chain_host.py
"""
import os
import subprocess

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def main():
    out = os.path.join(ROOT, 'build', 'host')
    os.makedirs(out, exist_ok=True)
    env = dict(os.environ, TMPDIR=out, TEMP=out, TMP=out)
    rc = 0
    for variant in ('nrf', 'nrfb'):
        rc |= run(out, env, variant)
    return rc


def run(out, env, variant):
    exe = os.path.join(out, f'cw_chain_host_{variant}' + ('.exe' if os.name == 'nt' else ''))
    r = subprocess.run(['gcc', '-std=c11', '-O1', '-Wall', '-Wextra', '-Werror', '-DRADIO_ENABLE_TX=1',
                        '-I', os.path.join(ROOT, 'tests', 'stubs'), '-I', os.path.join(ROOT, 'src'),
                        os.path.join(ROOT, 'tests', 'cw_chain_host.c'),
                        os.path.join(ROOT, 'src', 'app', 'rf.c'),
                        os.path.join(ROOT, 'src', 'radio', 'radio.c'), os.path.join(ROOT, 'src', 'radio', 'txlock.c'),
                        os.path.join(ROOT, 'src', 'radio', 'voice.c'),
                        os.path.join(ROOT, 'src', 'variant', f'{variant}.c'), os.path.join(ROOT, 'src', 'store', 'calib.c'),
                        os.path.join(ROOT, 'src', 'store', 'channels.c'), os.path.join(ROOT, 'src', 'radio', 'tones.c'),
                        os.path.join(ROOT, 'src', 'app', 'battery.c'), os.path.join(ROOT, 'src', 'radio', 'scan.c'),
                        os.path.join(ROOT, 'src', 'radio', 'dualwatch.c'), os.path.join(ROOT, 'src', 'radio', 'vox.c'),
                        os.path.join(ROOT, 'src', 'radio', 'dtmfseq.c'), os.path.join(ROOT, 'src', 'radio', 'ax25.c'),
                        '-DCHANNELS_HOST_TEST', '-o', exe], env=env, capture_output=True, text=True)
    if r.returncode:
        print(r.stdout + r.stderr)
        print('FAIL tests/cw_chain_host.c builds')
        return 1
    r = subprocess.run([exe], env=env, capture_output=True, text=True)
    print(r.stdout, end='')
    return r.returncode


if __name__ == '__main__':
    raise SystemExit(main())
