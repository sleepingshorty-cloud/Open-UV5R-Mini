# TX power on 2 m and 70 cm

**Hold 6 on the main screen** to cycle L, M, H and P. The firmware includes both bands. No app or initial setup is needed. A memory channel saves the selection. In VFO mode it is temporary.

The transmit frequency selects the band, including any repeater shift. The ranges are 144 to below 146 MHz and 430 to below 440 MHz. For example, 439.025 MHz RX with a -7.600 MHz shift uses the 70 cm values at 431.425 MHz TX.

L, M and H are approximate targets of 100 mW, 500 mW and 2.5 W. Output varies by radio. P uses calibrated HIGH at the actual TX frequency. Selecting a preset can exceed the channel's original LOW output.

Check output power and unwanted emissions on your own radio into a rated 50 ohm load before using L, M or H on air. The [spectrum captures, setup and measurement limits](TX-POWER-RF.md) describe one UV-5R Mini with saved profiles. At 435 MHz, none of the L captures met the reference criteria. The two plotted M packets each measured 12.6 dBm at the fundamental.

The main screen marks presets with a star (`L*`, `M*`, `H*`, `P*`). Ordinary LOW and HIGH show `L` and `H`. Hold LAMP on CHANNEL > TX POWER for help.

F then 6 and the mapped POWER action do the same thing. In memory mode you can also use CHANNEL > TX POWER. Select ordinary HIGH or LOW there to clear a preset. OFF disables TX. Outside the two ranges the normal HIGH/LOW shortcut remains available without an active preset.

## Where the defaults came from

The following readings are from one 5RMINI NRFB (original V0.05, hardware V1.7), using the 1.0.25 TXP4 prototype with editor 1.1. The firmware uses the drive codes in this table as its built-in presets.

| TX MHz | Channel | Slot | Bias | Gain 1 | Gain 2 | Measured dBm | Approx. output |
|---|---|---|---:|---:|---:|---:|---:|
| 145.000 | HIGH | 1 L | 1 | 0 | 1 | 19.0 | 79 mW |
| 145.000 | HIGH | 2 M | 1 | 0 | 5 | 26.5 | 447 mW |
| 145.000 | HIGH | 3 H | 205 | 7 | 7 | 34.0 | 2.51 W |
| 145.000 | HIGH | 4 P | channel | channel | channel | 35.0 | 3.16 W |
| 435.000 | HIGH | 1 L | 88 | 0 | 1 | 20.3 | 107 mW |
| 435.000 | HIGH | 2 M | 120 | 0 | 5 | 27.3 | 537 mW |
| 435.000 | HIGH | 3 H | 205 | 7 | 7 | 34.3 | 2.69 W |
| 435.000 | HIGH | 4 P | channel | channel | channel | 35.3 | 3.39 W |

The table combines the TXP4 repeat measurements on VHF with UHF measurements taken during adjustment. The original 145 MHz L and M settings produced readings of -65 and -54.8 dBm at 435 MHz. The cause of those low readings was not established. The UHF checks below kept Gain 1 at 0.

| UHF target | Gain 2 | Bias and displayed dBm |
|---|---:|---|
| L | 1 | 50 = -65.3, 85 = 18.8, 88 = 20.3, 95 = 22.3, 100 = 23.3 |
| M | 5 | 100 = 23.8, 120 = 27.3 |

## Original TXP3 measurements at 145 MHz

The operator keyed the radio manually. A tinySA Ultra measured the carrier through a nominal 40 dB attenuator. The operator reported about 41 dB path loss at 145 MHz on a NanoVNA and used attenuation compensation on the analyzer. The tables use the displayed readings without a second correction. A 1 dB difference in compensation alone changes the inferred power by a factor of 1.26.

### Initial settings on HIGH

| App key | TXP4 shortcut | Bias | Gain 1 | Gain 2 | Expected REG_36 | Display | Approx. power |
|---|---|---:|---:|---:|---|---:|---:|
| 1 | L, Low | 1 | 0 | 1 | 0x01C1 | 20.0 dBm | 100 mW |
| 2 | M, Mid | 1 | 0 | 5 | 0x01C5 | 27.0 dBm | 501 mW |
| 3 | H, High | 205 | 7 | 7 | 0xCDFF | 34.0 dBm | 2.51 W |
| 4 | P, Power | 250 | 7 | 7 | 0xFAFF | 35.8 dBm | 3.80 W |

Key 4 clears the override. The last row is the measured HIGH ceiling setting on this unit. The later TXP4 shortcut readings appear at the top. On a LOW channel, 4 restores LOW. Register words are calculated from the code. Power in mW is 10^(dBm/10).

TXP4 displays these letters after a shortcut selection. The app shows target labels. No other radio, frequency, battery condition, modulation quality or harmonic level is qualified by these readings. The displayed battery level was about half during the later tests.

### What changed the carrier level at 145 MHz

| Bias | Gain 1 | Gain 2 | Display (dBm) |
|---:|---:|---:|---:|
| 1 | 0 | 0 | 8.9 |
| 1 | 0 | 1 | 20.0 |
| 1 | 0 | 3, 4 | 26.5 each |
| 1 | 0 | 5 | 27.0 |
| 1 | 0 | 7 | 27.4 |
| 1 | 7 | 0, 7 | 27.9 each |
| 75 | 7 | 7 | 27.9 |
| 150 | 7 | 7 | 30.4 to 30.9 |
| 205 | 7 | 7 | 34.0 |
| 215 | 7 | 7 | 34.5 |
| 250 | 7 | 7 | 35.8 |
| 250 | 4, 2, 0 | 7 | 35.3 each |
| 250 | 0 | 5, 3, 2, 1, 0 | 35.4 each |

- **Bias** sets the PA bias code. At gains 7/7, codes 1 and 75 gave the same reading. Above 150 the measured points rose with bias. A bias-only slider missed the 100 mW target.
- **Gain 1** changed output by 19 dB from 0 to 7 at bias 1 and Gain 2 at 0. With Gain 2 at 7 the same change gave only 0.5 dB.
- **Gain 2** provided the two low settings with bias 1 and Gain 1 at 0. Its first step raised the reading by 11.1 dB. At bias 250 and Gain 1 at 0 the entire measured spread was 0.1 dB.

These controls interact. There is no constant dB per step in this sweep. The small differences at high bias could include measurement variation. The sweep cannot establish the internal circuit topology or prove saturation.

## Optional adjustments

[TX POWER+](../tools/txplus.c) is an external editor for this branch. Existing 1.1 installations can stay in place. Removing or replacing an editor can erase its data. Each nonzero slot in a valid HIGH record overrides the corresponding built-in value on the next selection. EMPTY means no user value for that slot.

Open the editor on HIGH for the band you want to adjust. Version 1.4 uses the same storage key throughout the band. With 1.1, edit at exactly 145.000 or 435.000 MHz. LOW records are separate and only used for manual tests. Keys 1 to 3 recall a saved value or select an empty slot. Key 4 clears the manual override.

Select a slot, press 5, then choose 1 for bias, 2 for Gain 1 or 3 for Gain 2. UP/DOWN changes one step. Keys 7/9 change bias by ten. MENU applies the setting for testing. After measuring, press 0 in the editor to save that active setting. If PTT closed the app, reopen it and check the slot and values before saving. Selecting an occupied slot recalls its old values. EXIT does not clear an applied profile. A reboot clears a manual override. A memory channel then loads its saved selection. Use the channel menu to change that selection permanently.

## Code path and rationale

- [tools/txplus.c](../tools/txplus.c) edits three slots at each of 25 points. The key is a frequency in 10 Hz units with bit 31 for LOW. HIGH uses a shared key within each of the two bands.
- [src/app/txprofiles.h](../src/app/txprofiles.h) defines storage format v1 for the editor and firmware. Tag 0x47503131 identifies 25 ten-byte rows. Each row holds the little-endian point, three low bytes and three high bytes.
- [src/module/feature.c](../src/module/feature.c) exposes [TxPowerFeature_t](../src/radio/txpower.h) through SYS_FEATURE_TXPOWER (0xD518, revision 1). TX POWER+ 1.1 already requests this ID. Keeping it lets installed editors find the same two functions. The table is recorded in [tools/api.baseline](../tools/api.baseline). The setting packs bias in bits 7..0, Gain 2 in 10..8 and Gain 1 in 13..11.
- [src/radio/radio.c](../src/radio/radio.c) supplies the channel limits through power_info(). Invalid calibration prevents an override. power_apply() checks each field and rejects changes during TX. tx_refusal() blocks a mismatched point until the operator clears the override, returns to the point or applies a valid replacement. RADIO_StartTx() and RADIO_CwPrepare() use the same override. CW output has not been measured.
- [src/store/calib.c](../src/store/calib.c) CALIB_PaBias() reads frequency and power dependent calibration. CALIB_PaGain() supplies 0xFF for HIGH and 0xD7 for LOW. tx_gain() preserves bits 7..6 and inserts Gain 1 in 5..3 and Gain 2 in 2..0. [BK4819_SetPa()](../src/driver/bk4819.c) writes bias in the high byte of register 0x36 and this gain byte in the low byte. For example, app value 0x0501 becomes 0x01C5. Bias zero in the driver switches the PA off. Clearing an app override restores channel control. Neither operation edits factory calibration.

## Selection and recall

- [TXPOWER_Defaults()](../src/radio/txpower.h) holds the two sets of drive codes. [power_levels()](../src/app/app.c) reads optional overrides on selection. [APPDATA_TxLevels()](../src/app/appdata.c) checks the tag, record length and CRC independently of the app name. Corrupt records or competing editors prevent selection.
- [channels.c](../src/store/channels.c) uses the upper nibble of byte 18 of the checksummed Open extension. Codes 9 to 11 select user slots, 12 selects P and 13 to 15 select built-in L, M or H. This keeps older user selections distinct. The lower nibble holds squelch. The web channel editor keeps a selection on unrelated edits and clears it when RX, TX or ordinary power changes.
- The VFO caches the drive. PTT checks calibration and TX restrictions at the actual transmit frequency without reading app storage. A stored user slot that cannot be loaded shows ! and blocks TX. Restore the editor data or explicitly select another level. A manual override shows C and is tied to one TX point.

## Verification

The operator tested the four TXP4 levels at 145 and 435 MHz on one radio. The revised 435 MHz L and M settings were measured separately, saved and recalled after reopening the app.

The [later RF checks](TX-POWER-RF.md) used short FSK bursts on a UV-5R Mini with saved profiles matching all six built-in drive codes. Recheck the presets on the current build without an editor, including after a cold start. Voice FM, different battery levels and other units still need spectrum checks.

On the earlier app-based 1.0.26 build d61fbd6, the operator tried a repeater about 12 km away. L opened the repeater with unintelligible speech, M was noisy and H gave clear speech. P was not tested. Hardware checks for the built-in defaults are pending.

Run the host checks with GCC and Python from the repository root.

~~~sh
python tests/radio_host.py
python tests/settings_host.py
node tests/cps_host.mjs
python tests/appdata_host.py
python tests/txpower_apps.py
python tests/feature_host.py
python tests/featureoff_host.py
~~~

The radio test checks the PA word and the fixture's own channel limit. The editor test reads an original 435 MHz row. Neither test measures RF output.

With a built firmware image, the emulator, Node.js and the web toolchain in build/site, run the shortcut test.

~~~sh
node tests/txpower_emu.mjs
~~~

The emulator starts with an empty app shelf and exercises both bands. It repeats the checks with a single M override on 70 cm. Channel 023 retains M and channel 024 retains L across a restart. Removing the editor locks the user M and leaves the built-in L available. The test also covers duplicate editors, mapped keys, the underlying LOW bit and the repeater TX frequency.
