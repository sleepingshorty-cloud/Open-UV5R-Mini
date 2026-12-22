# Experimental test site

[Open UV-5R Mini](https://github.com/MegaTheLEGEND/Open-UV5R-Mini) is maintained by MegaTheLEGEND and contributors.
The [fork](https://github.com/sleepingshorty-cloud/Open-UV5R-Mini) uses its own GitHub Pages project site.
The flash page is at https://sleepingshorty-cloud.github.io/Open-UV5R-Mini/flash.html.

## Release process

The fork publishes a reviewed static snapshot from the root of `gh-pages`. Source lives on `main`.
Pushing source alone does not update this snapshot. Keep the two checkouts separate.
The inherited upstream Pages workflow expects a different publishing setup.

1. Start with a clean source checkout and the SDK and WebAssembly toolchain described in [WEB-FLASHER](WEB-FLASHER.md).
   The firmware comes from the current Git commit. HTML and the five editor sources come from the working tree.
2. Run the tests and build into an empty output directory. The generator replaces its output directory.
   Never point it at a checkout or at a directory containing files to keep.

```sh
make check
node tests/web_flasher_result.mjs
node tests/web_recovery.mjs
node tests/filtertest_host.mjs
python web/tools/mksite.py --toolchain-wasm /path/to/wasm/out --llvm-release /path/to/pi32v2-llvm -o build/test-site
python tests/test_site_host.py build/test-site
python -m http.server 8000 --bind 127.0.0.1 --directory build/test-site
```

3. Check the home page, the app cards and the browser build on localhost. Confirm the recovery controls
   only appear for NRFB V0.05. Stop before choosing a serial port.
4. Copy only the checked static site, including `.nojekyll` and the licence files, into a separate
   `gh-pages` checkout. Remove obsolete site files there and review the diff. Publish to the personal fork.
   Verify that the deployed `meta.json` points to the source commit and inspect the app list again.

The page builds the firmware in the browser. The licensed compiler, SDK components, loader patches,
source files and compiled Open app modules are public. Keep stock images, builds made with stock files,
device logs, personal settings and backups out of both branches.

## Catalog

`web/tools/mksite.py` packages one revision and a fixed list of optional editors. The Apps tab
reads this list locally and waits for an explicit update choice. It does not import the upstream catalog.
`tests/test_site_host.py` verifies the version, app names, module sizes and checksums, attribution,
links to local assets and licence files. It also checks for unexpected binary images.

The workflow for the main project is described in [WEB-FLASHER](WEB-FLASHER.md).
Use [fork issues](https://github.com/sleepingshorty-cloud/Open-UV5R-Mini/issues) for test results.
