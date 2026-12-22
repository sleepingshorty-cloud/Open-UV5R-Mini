# Third-party code

Code we did not write is allowed when its licence lets us use it, change it where needed, and redistribute it, in
this repo and in the images we build. That can be open source or proprietary (a chip vendor's SDK or libraries).

Before adding any:

1. Read its licence. No licence, an unclear one, or "internal use only" / "evaluation only" means no.
2. Check it fits with the other code in the image (for example, GPL code can't be linked with proprietary libraries).
3. Keep its copyright headers, licence file and NOTICE; put them next to the code.
4. Add a row below.

Never in this group: Baofeng's stock firmware or anything derived from it (no licence is granted; AGENTS.md rule 1).

| Code | Where in the repo | Licence | Source | Used for |
| --- | --- | --- | --- | --- |
| pi32v2-llvm (clang, ld.lld, llvm-objcopy) built as WebAssembly, its C headers and compiler-rt builtins | not in the repo: `web/toolchain/build-wasm.sh` builds it; published on the web builder site (`build/site/toolchain/`, with `LICENSE.TXT`) | Apache-2.0 with LLVM Exceptions | [jvitkauskas/pi32v2-llvm](https://github.com/jvitkauskas/pi32v2-llvm) tag `pi32v2-23.1.6-2`, plus [YoWASP](https://github.com/YoWASP/llvm-project) commit 97196c8 (WASI patch, downloaded by the script) and our fix-ups in `web/toolchain/*.pl` | the in-browser build ([WEB-FLASHER.md](WEB-FLASHER.md)). The JieLi libraries below are also published on that site, with their `LICENSE` |
| MM9PDY's to-stock patches for NRF V0.27 (update loader 1.1.0), NRFB V0.04 (1.0.0) and NRFB V0.05 (1.1.2) | `web/vendor/mm9pdy/` (the `.patch.json` byte for byte, SHA-256 pinned in `web/lib/fetchstock.js`, with `LICENSE.md`); served on the web builder site | MM9PDY's release-patch terms: may be copied and redistributed unmodified, with the notice (`LICENSE.md`) | [pskillen/mm9pdy-firmware](https://github.com/pskillen/mm9pdy-firmware) commit 6f23730 (V0.05: 6e0811e) | the web page adds the update loader to each user's own stock file (as `make ufw` does with the copy in `firmware/`). Must not be modified; `.gitattributes` keeps its bytes |
| JieLi BR23 libraries `cpu.a` (FM receiver: `fm_inside_api`, `fm_init`, `fm_rf`, `fm_scan`, `fm_digital_set`, `fm_global_dat`, `fm_dem`; helpers `clock`, `efuse`, `p33`) and `media.a` (`audio_dac`) | not in the repo: `tools/sdk/fm_libs.sh` copies them from your SDK clone into `build/sdk/` with the SDK's `LICENSE`; linked into images built with `ENABLE_APP_FM` | Apache-2.0 (the SDK's `LICENSE`) | [fw-AC63_BT_SDK](https://github.com/Jieli-Tech/fw-AC63_BT_SDK) `cpu/br23/liba/`, tested at commit fdc018d | the FM radio (ROADMAP 3.9). Unchanged; our own glue around them in `src/platform/jl_sdk/` |
| JieLi BR23 library `btctrler.a` (the Bluetooth controller: BLE link layer, RF, analog) | not in the repo: `tools/sdk/fm_libs.sh` copies it from your SDK clone into `build/sdk/` with the SDK's `LICENSE`; linked into images built with `ENABLE_BT_LE` (only the BLE parts stay after link-time optimisation, about 25 KB) | Apache-2.0 (the SDK's `LICENSE`) | [fw-AC63_BT_SDK](https://github.com/Jieli-Tech/fw-AC63_BT_SDK) `cpu/br23/liba/`, tested at commit fdc018d | BLE scanning, advertising and one connection for the serial link (ROADMAP 5.5). Unchanged; our own glue in `src/platform/jl_sdk/bt_le.c`, `bt_glue.c`; the GATT server on top is our own (`src/bt/gatt.c`) |

**TA1JS's UV-K5 APRS firmware** (checked 2026-11-28): <https://github.com/bcanata/uv-k5-firmware-ta1js>, Apache-2.0. Register
values for receiving APRS with the BK4819's modem and how its messages behave were learned from it (RE-NOTES, `src/radio/fskrx.c`,
`src/app/aprs.c`); no code of it is copied.

**egzumer's UV-K5 firmware** (checked 2026-11-29): <https://github.com/egzumer/uv-k5-firmware-custom>, Apache-2.0; its AM fix is by OneOfEleven, Apache-2.0.
Which BK4819 registers USB and AM FIX need, what the gain bits are in dB and the level AM begins to distort at were learned from it
(`src/radio/radio.c`); no code of it is copied.

**Bitchat** (checked 2026-11-29): <https://github.com/permissionlesstech/bitchat>, Unlicense (public domain). The protocol of
BITCHAT (`bitchat/` in UV-5R-Mini-Apps) was worked out from its source ([BITCHAT.md](BITCHAT.md)); no code of it is copied. The Android app is GPL-3.0
and was not used.

**JieLi fw-AC63_BT_SDK** (checked 2026-11-23): <https://github.com/Jieli-Tech/fw-AC63_BT_SDK>. The repository's only licence is Apache-2.0 (`LICENSE`,
copyright line not filled in); its README says the sources "must be combined with lib.a" and sets no other terms for the binaries. So the libraries may be
used and redistributed under Apache-2.0 (keep `LICENSE`, state changes). We link the ones in the table, unchanged; from the rest only register facts (RE-NOTES). `tools/sdk/`
builds the SDK itself from a clone outside this repo; `tools/sdk/libc/` is our own code. The libraries are closed binaries, so an image that contains
them is not fully open source, and Bluetooth products may need qualification where they are sold.
