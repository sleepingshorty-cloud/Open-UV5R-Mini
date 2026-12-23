# Open UV-5R Mini · Experimental fork

**[MegaTheLEGEND/Open-UV5R-Mini](https://github.com/MegaTheLEGEND/Open-UV5R-Mini) is the primary project.**
All credit for creating and maintaining Open UV-5R Mini, its firmware and its browser tools goes to MegaTheLEGEND and the contributors.
For regular builds, use the [original flasher](https://megathelegend.github.io/Open-UV5R-Mini/flash.html) and follow the [main project documentation](https://github.com/MegaTheLEGEND/Open-UV5R-Mini#readme).

This highly experimental fork lets volunteers test proposed changes together. The main project maintainer decides which changes to adopt.

The goal of this fork is to support upstream development through real-world testing, not to establish a competing firmware project.

[Feature overview](https://sleepingshorty-cloud.github.io/Open-UV5R-Mini/) · [Experimental flasher](https://sleepingshorty-cloud.github.io/Open-UV5R-Mini/flash.html) · [Test apps](https://sleepingshorty-cloud.github.io/Open-UV5R-Mini/remote.html#apps) · [Feedback](https://github.com/sleepingshorty-cloud/Open-UV5R-Mini/issues)

> **Flashing can leave your radio unusable.** This combined version has been tested on a PC and in emulation. Recovery can require opening the radio and using a full backup. Read [testing and recovery risks](docs/TESTING.md) before deciding whether to try it.

## What is included

| Microphone | Speaker | Receiver |
| --- | --- | --- |
| ![MIC EQ](docs/screenshots/rxtuner_mic_clear.png) | ![RX EQ](docs/screenshots/rxtuner_rx_soft.png) | ![RX TUNER](docs/screenshots/rxtuner_dx.png) |
| **MIC EQ** adjusts transmitted speech. | **RX EQ** adjusts received audio. | **RX TUNER** adjusts bandwidth, gain and squelch trim. |
| ![Custom squelch](docs/screenshots/sql_custom.png) | ![TX light](docs/screenshots/tx_light.png) | ![Power selection](docs/screenshots/power_L.png) |
| **SQL LEVELS** adjusts levels 1–9 globally in 0.5 dB steps. | **TX LIGHT** dims or blanks the backlight during TX. | **Hold 6** to cycle L, M, H and P by transmit frequency. |

Screens are from the emulator. [Squelch and TX light](docs/TX-LIGHT-SQUELCH.md) and the [power presets](docs/TX-POWER.md) are built into the system.
Install only the optional editors you want from the [Apps page](https://sleepingshorty-cloud.github.io/Open-UV5R-Mini/remote.html#apps).

- **MIC EQ, RX EQ and RX TUNER** save profiles with MENU. The system reapplies them at startup. Keep the corresponding editors installed. See [audio profiles](docs/AUDIO-PROFILES.md).
- **[FILTERTEST+](tools/filtertest.c)** lets you compare FM receive filters. Start at low volume. In the German menu use Up/Down to select, MENU to toggle, 5 to save and 0 to reset the preview. FM+FILTER pauses dual watch.
- **TX POWER+** adjusts the three reduced presets. P uses calibrated HIGH. A preset can exceed a channel's stored LOW setting.

**RF measurements.** Check output and unwanted emissions into a rated load before on-air use. On one UV-5R Mini, the second harmonic at 145 MHz was stronger on L than on H. Lower presets at 435 MHz gave inconsistent results. Read the [bench report and limitations](docs/TX-POWER-RF.md). The numbers are observations on one radio.

## Which radio

Check the hardware, identifier and original stock version against the [main project's radio guide](https://github.com/MegaTheLEGEND/Open-UV5R-Mini#which-radio). Never interchange NRF and NRFB files.
Use desktop Chrome or Edge with a K1 programming cable. The browser builds the firmware locally. Stock firmware and radio backups are excluded from this repository and its Pages deployment.

### Recovery after 0x88

On an **original NRFB V0.05, HW V1.7**, the flasher can offer **Retry with recovery** when a checked Open build fails with 0x88 after all 960 blocks. Leave the radio powered and connected. One click authorizes one recovery attempt with the same files and cable port. Close dismisses the offer. If the failure happened earlier, see the [manual recovery option in step 4](docs/NRFB05-RECOVERY.md#browser). The workaround changes verification coverage and leaves the retained resources in place.

**Check the cable first** adds an optional [link test before recovery](docs/NRFB05-RECOVERY.md#optional-cable-check-in-the-browser). It takes about 2–5 minutes. A failed or cancelled check stops before any firmware data is sent. This browser test has only run in simulation.

## Feedback and development

If you tested a proposed change, share a short result on the relevant upstream pull request. Mention that you used this combined fork and include the build ID.

| What you tested | Upstream discussion |
| --- | --- |
| NRFB V0.05 recovery after 0x88 | [PR #85 · Cable recovery](https://github.com/MegaTheLEGEND/Open-UV5R-Mini/pull/85) |
| L, M, H and P on 2 m and 70 cm | [PR #139 · TX power levels](https://github.com/MegaTheLEGEND/Open-UV5R-Mini/pull/139) |
| MIC EQ, RX EQ, RX TUNER, SQL LEVELS or TX LIGHT | [PR #141 · Audio, squelch and display controls](https://github.com/MegaTheLEGEND/Open-UV5R-Mini/pull/141) |

For FILTERTEST+, the browser retry prompt, or problems specific to the combined build, [open a report in this fork](https://github.com/sleepingshorty-cloud/Open-UV5R-Mini/issues/new/choose). Include the model, original firmware, hardware revision, build ID, settings, steps and actual result. Remove identifying information from logs. Never upload stock firmware or a radio backup.

The [hardware checklist](testing.md#experimental-fork) tracks what remains to be verified on this combined build.

[Build instructions](docs/BUILDING.md) · [Publishing this test site](docs/TEST-SITE.md) · [Third-party credits](docs/THIRD-PARTY.md) · [Licence and credit conditions](LICENSE.md)
