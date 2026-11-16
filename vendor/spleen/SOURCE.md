# Spleen 6x12 (vendored)

- Upstream: Spleen by Frederic Cambus, https://github.com/fcambus/spleen
- Tag: `2.2.0`
- Release tarball: https://github.com/fcambus/spleen/releases/download/2.2.0/spleen-2.2.0.tar.gz
  (sha256 `ec42925c6b56d2138c862b2f97147c872e472f674bf03423417d827a08d69a89`)
- Files taken verbatim from the tarball's `spleen-2.2.0/` directory:
  - `spleen-6x12.bdf`
  - `LICENSE`
- Cross-checked against the tagged raw files, which are byte-identical:
  - https://raw.githubusercontent.com/fcambus/spleen/2.2.0/spleen-6x12.bdf
  - https://raw.githubusercontent.com/fcambus/spleen/2.2.0/LICENSE
- Retrieved: 2026-11-16
- License: BSD-2-Clause (the BDF header carries `SPDX-License-Identifier: BSD-2-Clause`;
  `LICENSE` is the two-clause text, copyright 2018-2026 Frederic Cambus).

`SHA256SUMS` holds the sha256 of both files (`shasum -a 256` format).
`tools/font-import.ts` verifies the BDF against it on every import and never
fetches from the network. The shipped glyphs are modified at import by
`tools/font-patches.ts`; these vendored files are never edited.

To check by hand: `cd vendor/spleen && shasum -a 256 -c SHA256SUMS`.
