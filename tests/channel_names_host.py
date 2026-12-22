"""Exercise production long-name storage on simulated NOR, including write failures."""
from pathlib import Path
import subprocess
import sys

# MSYS2 UCRT GCC has no libasan or libubsan. Run the same assertions on Windows.
sanitizers = [] if sys.platform == "win32" else ["-fsanitize=address,undefined"]
root=Path(__file__).resolve().parents[1]
subprocess.run(['gcc','-std=c11', '-DCHANNEL_NAMES16=1','-Wall','-Wextra','-Werror',*sanitizers,'-DCHANNELS_HOST_TEST','-DSETTINGS_ENABLE_SAVE=1','-Isrc','tests/channel_names_host.c','src/store/channels.c','src/radio/tones.c','-o','build/channel_names_host'],cwd=root,check=True)
subprocess.run(['build/channel_names_host'],cwd=root,check=True)

subprocess.run(['gcc','-std=c11','-Wall','-Wextra','-Werror',*sanitizers,'-DSETTINGS_ENABLE_SAVE=1','-Isrc','tests/channel_names_off_host.c','src/store/channels.c','src/radio/tones.c','-o','build/channel_names_off_host'],cwd=root,check=True)
subprocess.run(['build/channel_names_off_host'],cwd=root,check=True)
