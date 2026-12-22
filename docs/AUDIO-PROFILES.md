# FM audio profiles

| Microphone | Speaker | Receiver filters |
| --- | --- | --- |
| ![MIC EQ with Clear selected](screenshots/rxtuner_mic_clear.png) | ![RX EQ with Soft selected](screenshots/rxtuner_rx_soft.png) | ![RX TUNER in DX mode](screenshots/rxtuner_dx.png) |
| [MIC EQ](../tools/miceq.c) adjusts speech sent over FM. | [RX EQ](../tools/rxeq.c) adjusts received speech. | [RX TUNER](#rx-tuner) adjusts the receiver itself. |

These are emulator screens. Install just the editors you want. The system applies each
saved profile on both sides and all channels, including after a restart. The defaults
are unchanged until an editor has a saved selection. Existing 1.0 records work too.

## Install and save

1. Install the matching experimental system. Open the fork's
   [Apps page](https://sleepingshorty-cloud.github.io/Open-UV5R-Mini/remote.html#apps).
2. Select MIC EQ, RX EQ or RX TUNER and follow the installer prompts.
   Keep the editors installed. Each one owns its saved settings.
3. Open an editor under **MENU → APPS**. Choose a preset and press **MENU**. Wait
   for **SAVED**, then press **EXIT**. If the editor asks you to retry, wait five seconds.
   An unsaved preview ends on EXIT. **1 ORIGINAL → MENU → EXIT** disables that profile.
4. To start once without loading the profiles, hold EXIT at power-on.

On unmodified Open 1.0.26, the editors remember settings for their next launch.
MIC EQ and RX TUNER preview while open. RX EQ can keep running if the background
slot is free. Persistent operation and the fade delay need the firmware in this branch.
Older EQ editors show EXIT KEEP or EXIT OFF. With this firmware the saved selection
takes precedence outside the editor and the background slot remains free.

## Voice controls

| Key | MIC EQ | RX EQ |
| --- | --- | --- |
| 1 | Original microphone path | Original receive path |
| 2 | Clear, less bass and more treble | Clear, less bass and more treble |
| 3 | Punch, mild compression and +1 dB trim | Soft, less treble and −1 dB trim |
| 4 | Custom | Custom |
| 5 | Mic trim | Audio gain |
| 6, 7 | Bass at 300 Hz, treble at 3 kHz | Same |
| 8 | Pre-emphasis | De-emphasis |
| 9 | Compression | Expansion |
| 0 | | 300 Hz high-pass filter |

Use UP and DOWN to edit a row. A change copies the current preset to CUSTOM.
Trim covers ±3 dB in half-dB steps. Bass covers −3 to +4 dB and treble −1 to +4 dB.
Actual gain depends on the radio's settings and the chip limits.

MIC EQ applies to speech PTT and VOX. Both PTT keys on the main screen keep their
usual sides. Inside MIC EQ both normally use the selected side. Check the transmit
frequency first. Start with CLEAR. PUNCH can distort. Compare deviation and sound on
a dummy load and a suitable monitor. The peak indicator has no calibrated unit.

RX EQ and RX TUNER apply to the radio chip's analog FM path. Start at low volume.
Turn expansion off when evaluating weak speech. Compare the same signal, antenna
and bandwidth on one side. Try squelch 0 first to separate noise from a closed squelch.

## RX TUNER

| Key | Profile | Starting values |
| --- | --- | --- |
| 1 | ORIGINAL | Use the radio's settings. |
| 2 | DX | Automatic gain, weak-signal filter 2 kHz narrow or 4 kHz wide, RSSI thresholds −2 dB, fade delay 200 ms. |
| 3 | CITY | Fixed gain with LNA 4, mixer 3 and PGA 6. Try if strong nearby signals cause problems. |
| 4 | NARROW | Normal filter 2.5 kHz narrow or 5 kHz wide, weak-signal filter 1.7 or 3.4 kHz. |
| 5 | CUSTOM | The last edited profile. Starts with radio filter widths and automatic gain. |

The filter numbers refer to the chip's nominal response points. The existing channel
mode stays in effect. The presets are experiments. None has a measured sensitivity gain.

**0** switches pages. Select a row with **6**, **7**, **8**, **9** or **\***, then use
UP or DOWN. Editing a preset copies the result to CUSTOM. The title shows AGC or FIX.

| Key | Filter page | Gain page |
| --- | --- | --- |
| 6 | IF BW, normal filter width | Automatic or fixed gain |
| 7 | WEAK BW, weak-signal filter width | LNA, 0–7 |
| 8 | AFC, automatic frequency correction | Mixer, 0–3 |
| 9 | SQL TRIM, −6 to +6 dB in half-dB steps | PGA, 0–7 |
| * | FADE, 30–300 ms until audio cuts during a sustained dip | |

<img src="screenshots/rxtuner_gain.png" alt="RX TUNER manual gain controls" width="240">

An equals sign marks a width inherited from the channel. The gain numbers are **manual codes**.
Changing one enables fixed gain. With AGC selected, they do not track the chip's instantaneous gain.
Fixed gain can overload the receiver or hide weak stations.

The live line shows **R** for approximate RSSI in dBm, **N** for the noise indicator and **G**
for the glitch indicator. Compare signals at the same gain. SQL TRIM moves both calibrated
RSSI thresholds together on AUTO. A [manual level](TX-LIGHT-SQUELCH.md) takes precedence
once the editor closes. Squelch 0 stays open. Noise and glitch thresholds are unchanged.
FADE applies after saving and leaving. It changes how long a drop of 8 dB is tolerated while
the chip still reports a signal. It does not extend the squelch after a transmission ends.

## Checking microphone deviation

Use a rated load and an FM deviation meter. Keep the input tone, level and base
mic gain the same for each comparison. Test ORIGINAL, CLEAR and PUNCH on WIDE
and NARROW. For CUSTOM record the actual settings, including compressor state.
Record the larger absolute peak in either direction and the audio test conditions.

| Channel setting | Spacing assumed | Peak deviation target |
| --- | ---: | ---: |
| WIDE | 25 kHz | at most 5.0 kHz |
| NARROW | 12.5 kHz | at most 2.5 kHz |

These bench limits use [ETSI EN 300 086 V2.1.2, section 7.4.3.1, table 3](https://www.etsi.org/deliver/etsi_EN/300001_300099/300086/02.01.02_60/en_300086v020102p.pdf#page=22)
as a reference for analogue speech. Actual deviation is unmeasured. Use the limits
for the intended channel if they are tighter.

## Implementation and tests

The system identifies editors on the app shelf by their exact names, `MIC EQ`, `RX EQ`
and `RX TUNER`. A renamed editor is ignored. Any app with a matching name is treated
as that editor. Two matches disable that profile. The record key, length, CRC, preset
and parameter ranges must still pass validation.

The system loads the records into RAM at startup and when an editor opens or closes.
The radio needs these values after the editor exits, including on retune and at the
start of voice TX. This leaves the background app slot free and avoids reading flash
on PTT or in the receive loop.
See [register notes](RE-NOTES.md#nrfb-radios-set-up-as-stock-v004-and-v005).

Run `make check`, `python tests/radio_host.py` and `python tests/appdata_host.py`.
With a debug build and the web toolchain, generate the app file and run
`node tests/rxtuner_emu.mjs` to test all three together. Use `--editors DIR` to check older EQ files.
The test boots a simulated radio twice and checks saved settings,
both PTT inputs and restoration. Add `--lcd` for PNGs in build/ui, `--4819` for that chip ID or
`--dir DIR` for another debug image. See the [radio checklist](../testing.md#fm-audio-profiles).
