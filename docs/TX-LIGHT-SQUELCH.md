# TX light and squelch

| TX LIGHT | SQL LEVELS | SQUELCH |
| --- | --- | --- |
| ![TX LIGHT set to OFF](screenshots/tx_light.png) | ![SQL LEVELS in the channel menu](screenshots/sql_parent.png) | ![Level 3 with a custom threshold of -117 dBm](screenshots/sql_custom.png) |
| Dim the backlight or turn it off during transmit. | Set the thresholds for levels 1 to 9. | Choose a level for the channel or VFO. |

These emulator screens show the system menus. The same settings are available over the
remote link. They start at NORMAL and AUTO. No app is needed.

## TRANSMIT > TX LIGHT

NORMAL follows SYSTEM > BRIGHTNESS. Choose 50%, 25% or 10% to limit brightness during
transmit, or OFF to blank the backlight. A limit never increases the current brightness.
It follows the radio's transmit state, including VOX and the end tone. A refused PTT
leaves the message visible. The red LED and the LCD controller keep working.

The backlight timer continues to run. When transmission ends, normal brightness returns
if the timer is still active. Otherwise a key or an incoming signal wakes the screen.

## CHANNEL > SQL LEVELS

A channel or VFO still selects a number under CHANNEL > SQUELCH. SQL LEVELS opens at that
number. Pick any level from 1 to 9 and press MENU to edit it. A change applies to **all
channels and both VFOs using that level**, across bands. Choose an unused level for a trial.
Other levels keep their settings. Level 0 and monitor still open the audio.

| Set the opening level | Set the closing gap |
| --- | --- |
| <img src="screenshots/sql_edit.png" alt="SQL 3 opens at -117 dBm" width="240"> | <img src="screenshots/sql_gap.png" alt="Manual levels share a 1.5 dB closing gap" width="240"> |
| Press **2** while editing SQL 3 for −117 dBm. | A 1.5 dB gap puts the closing threshold at −118.5 dBm. |

| Key while editing | Opening threshold |
| --- | --- |
| 0 | AUTO, the original calibration or fallback and any saved RX TUNER trim |
| 1 | -122 dBm |
| 2 | -117 dBm |
| 3 | -112 dBm |
| Up / Down | Raise / lower by 0.5 dB between -130 and -75 dBm |

Press MENU to finish and let the radio save. EXIT also ends an edit with its current
value. The SQUELCH row shows CUSTOM and the threshold when a manual level is selected.

SQL GAP sets how far the signal must fall below the opening level to close again.
All manual levels share the gap, from 0.5 to 6 dB in half-dB steps. The default is
3 dB. The values are nominal RSSI thresholds. Noise, glitches and receive tones still affect the result.
Check reception outside the [RX TUNER editor](AUDIO-PROFILES.md#rx-tuner), which
previews its own trim while open.

## Implementation and checks

- `src/app/app.c` holds the settings and defers the save while editing. The 32-byte
  record for SQL LEVELS at external `0xA960` has the bytes S, Q and version 1, nine indices, a gap
  index and the complements of the ten indices. Invalid data keeps the defaults.
  In MODE_REC at `0xA900`, byte 29 holds NAME + FREQ in bits 0 and 1 and TX LIGHT
  in bits 2 to 4. Byte 30 holds its complement and byte 31 the D marker. Earlier
  records marked L are read on startup.
- `src/driver/backlight.c` caps the requested PWM level. `src/radio/radio.c` uses the
  same underlying RSSI pair for register 0x78 and the software comparisons.
  `src/radio/voice.c` skips the saved SQL TRIM for manual thresholds.
- Run `python tests/radio_host.py` and `node tests/txlight_sql_emu.mjs` with a debug
  build. The emulator checks PB7 and the timer during a timed PTT, menu navigation,
  register values, a restart and invalid records. Use `--lcd` for screen captures.
  Real brightness, current draw and RF thresholds need measurements on hardware.
