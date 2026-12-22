# MM9PDY's to-stock patches (UV-5R Mini: NRF V0.27, loader 1.1.0; NRFB V0.04, 1.0.0; NRFB V0.05, 1.1.2)

The NRFB V0.05 patch (`uv5rmini-fw-to-stock-nrfb-v0.05-hw1.7-1.1.2.patch.json`, SHA-256 `bbc7b4af…ffc016`) is an
unmodified copy from the same folder at commit `6e0811e1`, under the same terms (`LICENSE.md` is unchanged there).

The NRFB patch (`uv5rmini-fw-to-stock-nrfb-v0.04-hw1.7-1.0.0.patch.json`, SHA-256 `55de0166…9c3fefe`) is an unmodified copy
from the same folder and commit as the NRF one, under the same terms.

The NRF patch is an unmodified copy of `releases/baofeng-uv5rmini/to-stock/uv5rmini-fw-to-stock-nrf-v0.27-hw1.7-1.1.0.patch.json`
from [pskillen/mm9pdy-firmware](https://github.com/pskillen/mm9pdy-firmware) at commit `6f23730a`, with that
repository's `LICENSE.md` (which allows redistributing release patches unmodified, with the notice). SHA-256
`dd515ff9…0cdd30`. The web page loads it from here, falling back to MM9PDY's repo. It holds MM9PDY's update loader,
not Baofeng's firmware: the patch is applied to each user's own stock file.
