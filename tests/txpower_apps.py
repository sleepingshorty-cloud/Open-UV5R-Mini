"""Exercise the TX POWER+ editor against mock storage."""
import os
from pathlib import Path
import subprocess

root = Path(__file__).resolve().parents[1]
out = root / "build" / "host"
out.mkdir(parents=True, exist_ok=True)
exe = out / ("txplus_host.exe" if os.name == "nt" else "txplus_host")
subprocess.run(["gcc", "-std=c11", "-Isrc", "tests/txplus_host.c", "-o", str(exe)],
               cwd=root, check=True)
subprocess.run([str(exe)], check=True)
