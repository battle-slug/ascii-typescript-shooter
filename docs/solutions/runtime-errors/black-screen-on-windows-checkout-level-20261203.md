---
module: Level Parser and Page Boot (line endings)
date: 2026-12-03
problem_type: runtime_error
component: service_object
symptoms:
  - "On a Windows checkout the page shows the start dialog over a black stage, nothing else ever draws, and the console shows no error"
  - "parseLevel refuses levels/typesetter-test.txt at line 1, column 36 (levels/bakeoff.txt at column 28): 'non-printable or non-ASCII character', the CR at the end of the header line"
  - "createSession throws a SessionError at the first layout, and its message goes into #app, under #shell, where nobody sees it"
root_cause: config_error
resolution_type: code_fix
severity: high
related_components:
  - development_workflow
  - testing_framework
tags: [crlf, line-endings, gitattributes, git-for-windows, level-parser, vite-raw-import, text-screen, silent-failure]
---

# Troubleshooting: A Windows checkout showed a black screen, because its levels had CRLF line ends

## Problem

A friend checked the repo out on Windows and saw only a black screen: the game never started. A clone made with `core.autocrlf=true` shows it as the start dialog over a black stage. Git for Windows had checked every text file out with CRLF line ends. The level parser refused the levels because of the CRs, and the page had nowhere visible to say so.

## Environment

- **Project:** glyph, an original first-person shooter for the browser, drawn in text characters. TypeScript 7.0.2, Vite 8.3.8, Vitest 5.1.0, Node 22.21.1.
- **Checkout:** Git for Windows, whose default is `core.autocrlf=true`. `.gitattributes` had one rule, `vendor/** -text`.
- **Reproduced** without Windows: a clone of `9dd5ddd` made with `git clone -c core.autocrlf=true`, its dev server loaded in headless Chromium.
- **Fixed in** `4513e7b` (tests), `ca6437c` (parser), `e83a5b0` (`.gitattributes`) and `f49b223` (text screen). After review: `e35ca64` and `86de2b4` (the size limit before the line ends are read), `9e808ce` (no byte-order mark), and `0c67036` and `4509017` (the bakeoff harness's text screen).

## Symptoms

- The start dialog shows over a black stage, and nothing else ever draws. The console shows no error.
- `parseLevel` returns `{ ok: false, line: 1, col: 36, reason: 'non-printable or non-ASCII character' }` for `levels/typesetter-test.txt`, and column 28 for `levels/bakeoff.txt`. The column is one past the header line's last character, where its CR is.
- With only those two files turned back to LF, the same checkout draws the world, the debug line and the map behind the dialog.

## Root cause

Four things lined up:

1. **Git.** No `text` attribute applied to most files, so Git for Windows' `core.autocrlf=true` checked every file it took for text out with CRLF.
2. **Vite's `?raw`.** `src/web/main.ts` imports `levels/typesetter-test.txt` and `levels/bakeoff.txt` raw, so the game gets the bytes on disk, CRs included.
3. **The parser.** `parseOrReject` (`src/core/level/format.ts`) split lines on LF only. The CR left at the end of every line failed the printable-ASCII check on line 1. That was meant: a test, 'rejects non-ASCII, control characters and CR line ends', expected a level with CRLF line ends to be refused.
4. **The page.** `createSession` threw a `SessionError`, and `applyLayout` in `main.ts` wrote its message into `#app`. `#app` comes after `#shell`, which is fixed over the whole window, so the message was never seen.

## Solution

- **Checkout** (`e83a5b0`): `.gitattributes` starts with `* text=auto eol=lf`, so every text file is stored and checked out with LF, whatever `core.autocrlf` says. `vendor/** -text` stays after it, so the vendored files keep their hashed bytes. `git add --renormalize .` changed no other file.
- **Parser** (`ca6437c`): `parseOrReject` turns each CRLF into LF before the size limit and the line split. A level with CRLF line ends parses exactly as with LF, and a bad one is refused at the same line and column. A lone CR is still refused as a non-printable character. The format's doc comment says that lines end with LF or CRLF. An input over twice `LEVEL_MAX_CHARS` is refused before the conversion, without reading it (`86de2b4`): a CRLF read as LF at most halves the text, so such an input never fits, and the conversion's copy made it cost time in proportion to its length (284 ms for 16 Mi characters, where a parse gets 50 ms).
- **Page** (`f49b223`): when `createSession` fails at the first layout, the page shows the text screen, as it does without WebGL2. The dialog goes, `#shell` is hidden, and `#app` reads `glyph could not start.` and the error. The page stops measuring the stage first, because hiding it inside the measurer's callback left a resize undelivered (a "ResizeObserver loop" error event). With `?bakeoff=1` (dev and preview builds), a bakeoff scene that `createBakeoff` refuses gets the same text screen at boot (`4509017`), where it threw out of the import and left a blank page.
- **Tests:** in `tests/level/format.test.ts`, every committed level parses the same with CRLF and with mixed line ends, the size limit counts the text as LF, a bad level is refused at the same position, a lone CR is still refused, an input over twice the limit is refused within 50 ms, and a byte-order mark is refused at 1:1. `tests/gl/main-start-failure.browser.test.ts` mocks `createSession` to hand on a level the parser refuses, and `tests/gl/main-bakeoff-failure.browser.test.ts` does the same to `createBakeoff` with `?bakeoff=1`; both check that the text screen is seen.

## Prevention

- **Check a Windows checkout without Windows:** `git clone -c core.autocrlf=true <repo> <dir>`, then `file levels/*.txt index.html` (no "CRLF" in the output), `npm ci` and `npm run dev`.
- **Check the attributes:** `git ls-files --eol` shows `i/lf w/lf attr/text=auto eol=lf` for each text file and `attr/-text` under `vendor/`. A file that must keep CRLF needs its own rule after the `*` one.
- **Refresh a clone made before the fix, once.** `.gitattributes` applies to the files Git writes, and a pull writes only the files it changes, so a Windows clone made before `e83a5b0` keeps CRLF in all the others, over 500 files, with `git status` clean. The game starts after a plain pull, because the parser reads CRLF. The Node tests that read the replays fail there (`tests/input/keys-to-sim.test.ts`: 'non-printable or non-ASCII character'), and `npm run gen:check` reports five generated files stale. Commit or stash any changes, then run `git rm -r --cached -q .` and `git checkout HEAD -- .`, or clone again: every text file is then LF, `git status` is clean, and both pass.
- **Say which line ends a format takes.** The level format now takes LF and CRLF. It takes no byte-order mark: a level saved as "UTF-8 with BOM" is refused at 1:1, and the text screen says so. The replay format (`src/core/replay/format.ts`) and the golden frames (`src/core/cells/text.ts`) still take LF only: for them, `.gitattributes` is the only guard, and only in a checkout made or checked out again after it.
- **Put a failure before the first frame where it is seen.** Use the text screen, never an element that something else covers.

## Related Issues

- **Plan:** [the staged plan](../../plans/2026-11-16-001-feat-glyph-typesetter-staged-plan.md), "Error & Failure Propagation": a level that fails to parse should show an error screen.
- **Vendored inputs:** [docs/architecture/typesetter.md](../../architecture/typesetter.md) says why `vendor/**` is `-text`.
