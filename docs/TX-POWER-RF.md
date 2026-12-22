# TX power measurements on one UV-5R Mini

These are conducted measurements on one radio. They cover short FSK packets at 145 and 435 MHz. They do not establish maximum peak envelope power (PEP), performance in voice FM or compliance with emission limits.

## Measurement effort

The operator estimates over four hours across several sessions, including the initial power checks, troubleshooting the RF path, repeating measurements and checking the recorded values against the plots. The six series in the [capture log](tx-power/checks.csv) span 1 hour 43 minutes from the first to the last capture on 19 December.

| TX frequency | Captures with usable cycles | Usable four-window cycles | Distinct bias and gain combinations |
|---|---:|---:|---:|
| 145 MHz | 83 | 216 | 46 |
| 435 MHz | 27 | 57 | 9 |

The counts include temporary settings. P uses the radio's calibration and is excluded from the combination count. To check how the analyzer affected the readings, the operator varied internal attenuation from 4 to 26 dB and used resolution bandwidths of 10, 30 and 100 kHz across the series.

## Setup

- **Radio.** UV-5R Mini, NRFB, hardware V1.7, tested on 19 December 2026 with build `069b59a-web-9269a36c-cbeadbe`. TX POWER+ 1.5 showed saved profiles matching all six [L, M and H drive codes](../src/radio/txpower.h). Operation on the current build with an empty app shelf remains to be measured.
- **Signal.** A PC selected the level over Bluetooth. TEXT+ 1.3 sent one short 1200-baud FSK packet per capture on simplex VFO A, NARROW, channel HIGH.
- **RF path.** On this amateur radio bench, the antenna port fed a tinySA Ultra (v1.4-192) through coax and a nominal 40 dB, 10 W attenuator. There was no external rejection filter. The analyzer applied 40 dB of compensation. The tables and plots subtract 0.1 dB from the displayed readings, using a reported NanoVNA reading of about 39.9 dB as a flat path loss estimate. There is no calibration record for this path at each measured frequency.

## Preset measurements

The two numbers in each cell are window peaks in dBm from separate packets, in plot order. H2 to H4 denote windows at two to four times the TX frequency. A dash means the pair did not meet the reporting criteria below. It does not imply zero output.

| TX MHz | Level | Bias/G1/G2 | Fundamental | H2 | H3 | H4 |
|---:|:---:|:---:|---:|---:|---:|
| 145 | L | 1/0/1 | 19.3 / 19.3 | -14.9 / -14.9 | -30.0 / -30.5 | -43.4 / -42.4 |
| 145 | M | 1/0/5 | 29.3 / 29.8 | -17.4 / -16.9 | -24.5 / -26.0 | -30.9 / -30.9 |
| 145 | H | 205/7/7 | 33.8 / 34.3 | -26.5 / -26.4 | -24.0 / -22.0 | -30.4 / -29.9 |
| 435 | L | 88/0/1 | - | - | - | - |
| 435 | M | 120/0/5 | 12.6 / 12.6 | -45.3 / -47.8 | - | - |
| 435 | H | 205/7/7 | 34.6 / 34.6 | - | - | - |

![145 MHz FSK captures for L, M and H, with idle traces in gray.](tx-power/145.png)

**145 MHz.** The 290 MHz peak was about 11.5 dB higher on L than on H. In a separate check on L at 30 kHz resolution bandwidth (RBW), the 290 MHz peaks were -15.3, -14.8 and -15.3 dBm at 6, 16 and 26 dB of internal attenuation.

![435 MHz FSK captures. The L traces show two cycles excluded from the table.](tx-power/435.png)

**435 MHz.** On L, the two plotted cycles changed by +48 and -52 dB between readings of the fundamental. No L cycle met the reference criteria. The cause is undetermined. On M, the plots use 4 and 10 dB of internal attenuation because the first pair lacked sensitivity. On H, the 870 MHz window peaked at -28.3 dBm with 15 dB of internal attenuation and at -40.3 and -42.7 dBm with 20 dB. The last reading was only 6.7 dB above the idle reference.

## Measurement limits

The [tinySA harmonic measurement guide](https://tinysa.org/wiki/pmwiki.php?n=Main.IMD) recommends a fundamental at the input of at most -20 dBm, preferably below -30 dBm. At a radio output of 35 dBm, the nominal 40 dB path puts about -5 dBm at the analyzer connector. A 60 dB path would give about -25 dBm. The 60 dB figure is a calculation only. Internal attenuation was varied separately. Input linearity was not independently verified. Compression or harmonics generated inside the analyzer may affect the readings. More attenuation also reduces sensitivity to weak signals.

The [Ultra specifications](https://tinysa.org/wiki/pmwiki.php?n=TinySA4.Specification) list 0.5 dB detector resolution and ±2 dB absolute level accuracy after calibration. These specifications do not quantify uncertainty for the complete setup. A common error in path loss shifts all absolute levels equally. Differences in loss or analyzer response between frequencies also affect harmonic ratios. Decimal places preserve the recorded differences.

## Data and method

- [Plotted values](tx-power/spectra.csv) cover 17 points per window at 5 kHz intervals and 10 kHz RBW. The PC scanned the four windows sequentially over USB and then rechecked the fundamental. Both reference peaks had to exceed 0 dBm and agree within 5 dB. Each trace uses the higher value at each frequency from two qualifying cycles. The 435 MHz L traces show one excluded cycle per packet. Gray lines show the median of three idle scans before and two after each packet.
- The table includes a harmonic only when both peaks were within 15 kHz of center and at least 10 dB above the 95th percentile of idle samples in that window. Both the absolute peaks and their ratios to the fundamental had to agree within 3 dB across the pair. These criteria apply to these captures only.
- The log has 122 four-window captures. Each row is identified by series and capture ID. For example, the first 145 MHz L trace is `preset,145-LA`. The PC recorded capture starts with one-second resolution. `start_s` is elapsed time from the first capture, including gaps between series. For rows without a preset letter, use the three drive fields.

The log includes 110 captures with at least one qualifying cycle. Each reports window maxima, frequency offsets and margins above the idle reference. It retains peaks near the noise floor. Six captures marked `reference` had no qualifying cycle. Six marked `incomplete` had incomplete or malformed data. The scans sampled different frequencies at different times and did not integrate channel power.

At 145 MHz the temporary codes 72/0/0 and 98/0/0 gave fundamental peaks of 20.0 and 27.0 dBm with 290 MHz peaks of -16.3 dBm at 12 dB internal attenuation. At 435 MHz, changing 120/0/5 to 120/1/5 changed the fundamental from 13.2 to 25.2 dBm at the same attenuation. These trials left the [presets](TX-POWER.md) unchanged.

## Independent measurements

Reports from other units are welcome. Please include the model printed on the case, hardware and firmware versions, battery state, TX frequency, signal type, drive codes and whether a saved profile was active. Include the load rating, path loss at each frequency, analyzer settings, idle traces and repeated readings.

Useful checks include a second analyzer, a characterized rejection filter after the rated attenuator, and measurements of maximum PEP and voice FM. Account for filter loss at each harmonic. Keep results from different units separate.
