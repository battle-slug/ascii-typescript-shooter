# Device protocol

How device runs are done, so every result is comparable across devices, days and people. Two protocols: the **10-minute perf run** (origin R20, plan "Performance") and the **font acceptance trials** (task 0.3). Devices and their roles are in [device-matrix.md](device-matrix.md); deploys in [preview-deploy.md](preview-deploy.md). Playtests have their own protocol in [../playtests/typesetter-protocol.md](../playtests/typesetter-protocol.md).

The verdict rules below are implemented once, in `src/core/perf/stats.ts`. The page's recorder and `tools/perf-report.ts` both call it, so they cannot disagree. This document describes them; if the two ever differ, the code is right and this file is the bug.

## 1. The 10-minute perf run

### Build and URL

- A **preview build** (`npm run build:preview`), from the Pages preview or `npm run preview` on `localhost`. A `vite dev` run is INVALID.
  - **Its grid is production's.** A preview build's key legend strip also lists the dev keys (F6 to F10 and Shift+L), which would take 1 or 2 more grid rows than production's on a portrait phone at the preset sizes, 1 to 4% of the cells. A `?perf=1` run leaves them out: its strip lists the player's keys only, as production's does, so the run measures production's grid and its work numbers carry no such bias (`tests/gl/main-perf.browser.test.ts`). The header's `devW` and `devH` are the stage it drew in, and `solveLayout` gives its grid.
- Mid-tier devices: `?perf=1`. Requested tier 60; there is no tier parameter.
- Floor device: `?perf=1&tier=30`. The floor gate always runs the 30 Hz pacing tier, entered by this parameter, never by the degradation latch. A floor-profile run without `?tier=30` is INVALID.
- Open the page as the top-level document (not in an iframe or an in-app browser view). A framed run is INVALID.

### Pacing tier

| Profile | Requested tier | P (median rAF delta over the 2 s warm-up after Start) | On time | Headroom | Tier rule |
|---|---|---|---|---|---|
| `mid` | 60 | 16.7 ms | `round(delta/P) − 1 == 0` for ≥ 95% of frames | work p95 ≤ 11 ms | dropping to tier 30 (the latch exhausting its levers) FAILs the run |
| `floor` | 30 (`?tier=30`) | 33.3 ms | ≥ 99% of frames | work p99 ≤ 22 ms per presented frame (2 ticks included) | self-paced tier 30 is the intended state |

"Work" is the total CPU time of a rAF callback (sim, cast, typeset, upload, draw submit). The warm-up frames are excluded from every gate. **Every 1-minute window** of the run must pass both the on-time and the headroom gate, not just the whole run.

### Device preparation (the thermal protocol)

The run is 10 minutes because thermal throttling on phones usually appears after 3–6 minutes. The preparation makes the starting temperature and power state repeatable:

1. **Cool down:** the device has been idle, screen off, out of a case, for at least 15 minutes at room temperature (20–25 °C). Note the room temperature.
2. **Power:** battery at 50% or more, **unplugged** (charging adds heat and changes clocks). Low Power Mode (iOS), Battery Saver (Android) and any game booster or performance mode are **off**.
3. **Display:** brightness fixed at 50% (or the equivalent), auto-brightness off, True Tone and Night Shift off (iOS), refresh rate at the device's default. Do-not-disturb on, so no notification covers the page.
4. **Apps:** close all other apps and browser tabs. Reboot if the device has been running for days.
5. **Orientation:** lock rotation before loading the page. One run is one orientation. Run portrait and landscape as separate runs, each after its own cool-down.

### During the run

1. Load the page. It opens on the start dialog, and nothing runs until Start. **Press Start:** Enter or Space on the keyboard, or a tap or click on the button. With `?perf=1` the recorder and its bar start at Start, so nothing before it counts against the run, and P is measured over the 2 s after Start. Do not press any key during that warm-up.
2. Play the **perf route** from `docs/playtests/typesetter-protocol.md` (start → corridor → crowd pen → stress arena) on a loop with continuous movement and turning. Use the keyboard: it is the only control on every device, so **a phone needs a paired hardware keyboard** (Bluetooth or USB). The keys are listed on the dialog and in the strip below the view. The stress arena is the worst case; stay in it for at least half of the run. After the 2 s warm-up, turn immortal mode on (Shift+I) (revised before Stage 2, on 2026-12-03, at the user's request): a death opens the dead card, a pause, which makes the run INVALID.
3. Keep the page visible and the game running for the whole 10 minutes: no app switch, no notification shade, no lock screen, no rotation, no pinch zoom, no address-bar collapse that changes the viewport size. Any visibility, DPR or size change mid-run makes it INVALID. **So does a pause**, which logs a `pause` event: Esc, a window blur (the focus leaving the page) or a hidden page opens the pause dialog; the copy fallback (a failed Shift+C) and a lost WebGL context pause the game too. Restart rather than continue.
4. At 10 minutes (a little over is fine), export the JSON with **save perf** (a file download) or **copy perf** (the clipboard). There is no upload endpoint. The recorder's ring holds 10 minutes at 120 Hz, so nothing is lost at 60 or 30 Hz. **Export before you pause or leave the page.** The recorder keeps logging after the 10 minutes, and the verdict counts every pause, visibility, DPR or size change logged before the export, whenever it came. So Esc, a blur, a hidden page, the copy fallback or a lost context at any time before the export makes the run INVALID, even after the 10 minutes.

### Validity rules

A run is **INVALID** (it is neither a pass nor a fail; repeat it) if any of these hold. `tools/perf-report.ts` exits 4 for INVALID:

- P ≈ 33 ms while work p50 is under 16 ms **and the requested tier is 60**. The device ran at half rate for a reason that is not our work: Low Power Mode, aggressive thermal mitigation, an untouched iframe, or Energy Saver. A self-paced tier-30 run is never rejected by this rule.
- `top !== self` (the page ran in a frame).
- Any visibility change, DPR change or size change between Start and the export.
- A pause between Start and the export, which logs a `pause` event: Esc, a window blur or a hidden page opens the pause dialog, a death opens the dead card (revised before Stage 2, on 2026-12-03, at the user's request), and the copy fallback and a lost WebGL context pause the game too (`tests/gl/main-perf.browser.test.ts`). Neither rule looks at the event's time, so one after the 10 minutes counts too (`tests/perf/stats.test.ts`).
- It is a dev-server build (`vite dev`).
- The profile and the requested tier disagree (`floor` without `?tier=30`, or `mid` with it).

**Timer granularity.** At Start, when it is created, the recorder measures `timerGranularityMs`: the smallest positive difference over 2,000 back-to-back `performance.now()` calls. If it is ≥ 0.5 ms, per-phase results are reported only as means over ≥ 600 frames. Total work and rAF deltas keep their percentile gates. `crossOriginIsolated` (true on the Pages preview, which sends COOP and COEP; false on `localhost`) usually decides which case applies.

### What is collected

For each run, keep:

- **The exported JSON** (`perf-v1`): the header (`build`, `requestedTier`, `timerGranularityMs`, `crossOriginIsolated`, `topIsSelf`, `dpr`, `devW`, `devH`, `layout`, `userAgent`), the mid-run events, and per-frame columns (`t`, `delta`, `work`, `sim`, `cast`, `typeset`, `upload`, `submit`, `ticks`, `dropped`, `tier`).
- **The verdict:** `node tools/perf-report.ts <run.json> --profile mid|floor` (add `--json` for the machine form). Exit 0 PASS, 1 FAIL, 4 INVALID.
- **The run sheet** below, one row per run.
- Name the file `YYYY-MM-DD-<device>-<portrait|landscape>-<tier>.json`, and attach it to the gate PR (or commit it under `docs/testing/runs/` if it is small).

| Date | Device, OS, browser | Build (commit) | Orientation | Profile | Room °C | Battery % at start / end | Cool-down min | Felt hot? | Verdict | Worst 1-min window | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| | | | | | | | | | | | |

## 2. Font acceptance trials (task 0.3)

The candidate font is Spleen 6x12 only. Tamzen 6x12, then misc-fixed 6x12, are imported only if Spleen fails, after their licenses are verified. `tools/letter-screen.ts` gives the bitmap distances (recorded in `docs/architecture/typesetter.md`); these trials decide what actually reads.

### Setup

- **Scene:** `levels/bakeoff.txt` (its own level, so the `typesetter-test` replays and hashes never churn; the older `bakeoff` rectangle in `levels/typesetter-test.txt` is inert and unused). It has 3 fixed views that share the player's start and differ only in facing: view 1 (east) **alone**, an unlit open floor behind the slots, so nothing flanks a letter; view 2 (south) **brick**, a brick wall 1.5 cells behind; view 3 (north) **tone**, a tone wall 1.5 cells behind. Each view has 5 letter slots 12 cells ahead at 0°, ±2° and ±4° from a fixed reticle (the level's `letter` things mark them; they draw nothing). The reticle is `>` `<` two rows above and two rows below the 0° slot. One glyph is shown per reveal, in the slot the trial names, at eye height. A letter has its 1-cell dark outline, as every creature letter does. Every glyph is drawn in one colour (a lit unaware creature's), so neither the case nor a reserved glyph against its look-alike can be told by colour.
- **Harness:** `src/core/trial/bakeoff.ts` (the probe, the reveal, the trial log) and `src/core/trial/trials.ts` (the trial assignment), with the page side in `src/web/font-trial.ts`. All of it is dev and preview only; a production build ignores every parameter below and compiles the harness out (`tests/build/dist.test.ts`, `tools/dist-check.ts`).
- **Start first:** the page opens on the start dialog, and R, T and the trial bar wait for Start (Enter, or a tap on Start). A phone needs no keyboard for the trials: the bar's buttons do what R and T do.
- **Reveal:** key **R** (or the **reveal** button) shows the view for 15 ticks (`BAKEOFF_REVEAL_TICKS`, 250 ms), then blanks it to the reticle alone. The window is in sim ticks, so a slow frame cannot stretch it. The tester fixates the reticle before each reveal. Key **T** (or **next trial**) selects the next trial and turns to its view while the screen stays blank. Repeat a reveal only if the tester blinked or looked away; every reveal is logged.
- **Trial assignment:** each trial's glyph, case, eccentricity and flanker are drawn deterministically from a seed (`generateTrials`), under the quotas below. Every tester and device uses the default seed (`DEFAULT_TRIAL_SEED`), so the sheet below is printed once; `tests/trial/trials.test.ts` fails if the sheet and the generator disagree.
- **Trial log:** **save log** (a `.json` download) or **copy log** exports `font-trial-v1` JSON: the seed, the font id, the layout, and per trial its number, the glyph shown, its eccentricity, flanker and slot position (`x`, `y` in cells), the font id and the tick of each reveal. The tester's answers go on the printed sheet, not in the page. Attach the log to the sheet.
- **Font:** `?font=<id>` swaps the glyph atlas for a font in the registry (`src/core/font/registry.ts`). Only `spleen-6x12` (the default) is registered today; Tamzen 6x12 and misc-fixed 6x12 are added there only if Spleen fails. The size gate measures only the production font.
- **Build and URL:** a preview build in portrait, `?layout=` unset (the device's own grid):

  ```text
  /?bakeoff=1                       Spleen, the default trial order
  /?bakeoff=1&font=<id>             another registered font
  /?bakeoff=1&trials=<seed>         another trial order (not for the scored trials)
  ```

  Locally: `npm run build:preview && npm run preview -- --host`, then open the printed LAN address on the phone. On the Pages preview, add the parameters to the preview URL.

### Conditions

| Device | Distance | Notes |
|---|---|---|
| iPhone 11 or SE 2020 (2×) | 40 cm, taped | **Pass device** |
| Moto G7 Play (2×) | 40 cm, taped | |
| Pixel 4a (3×) | 30 cm | |

- **Distance:** a tape from the eye position to the screen, fixed with a chin rest or a marked chair and table. Measure at the start and check halfway through.
- **Display:** brightness 50% (or equivalent), auto-brightness off, True Tone and Night Shift off, not in Low Power Mode. Room lighting: ordinary indoor light, no glare on the screen.
- **Tester:** note glasses or contacts, and read a 1 M near-acuity line at 40 cm before starting. The tester has seen a printed card of every glyph that can appear, but not the trial list.

### The 40 trials

Per device, the 40 trials below, in this fixed order (seed 1, the default). The same order is used for every tester and device, so results compare directly.
- **32 identity-letter trials:** each of the 16 candidates (`a b d e f g h j k m n p q r t y`) once in each case. One case of each letter is at 0°, the other off-centre. The tester says the letter **and its case** ("big P", "small p"). A trial is correct only when both are right.
- **8 reserved-glyph trials:** a reserved glyph or its shared look-alike is shown (`{`/`(`, `!`/`|`, `=`/`+`, `^`/`"`, `~`/`-`, `@`/`#`, `&`/`%`, `*`/`+`), which of the two drawn from the seed. The tester says which of the two it is.
- **Eccentricity:** 20 trials at 0° (16 letters, 4 reserved), 10 at ±2°, 10 at ±4° (5 at each of −4°, −2°, +2° and +4°).
- **Flankers:** 15 alone, 13 brick, 12 tone, balanced within each eccentricity: 7/7/6 at 0°, 4/3/3 at ±2° and 4/3/3 at ±4°.

**Pass bar:** ≥ 95% correct at 0° on the iPhone at 40 cm, which is at least 19 of the 20 trials at 0°. The ±2° and ±4° scores and the other devices are recorded and inform the identity set and the `letter-screen` gate recalibration in task 1.1; they do not gate the font.

### Recording sheet

Device: ______  Tester: ______  Distance (start / mid): ____ / ____ cm  Acuity (1 M at 40 cm): ______  Correction: ______  Font: ______  Date: ______

| # | Eccentricity | Flanker | Shown | Tester names | Answer | Correct |
|---|---|---|---|---|---|---|
| 1 | 0° | brick | `-` | which of `~` or `-` | | |
| 2 | 0° | tone | `T` | letter + case | | |
| 3 | 0° | alone | `r` | letter + case | | |
| 4 | -4° | brick | `m` | letter + case | | |
| 5 | 0° | alone | `K` | letter + case | | |
| 6 | 0° | alone | `Y` | letter + case | | |
| 7 | 0° | brick | `J` | letter + case | | |
| 8 | 0° | brick | `=` | which of `=` or `+` | | |
| 9 | -4° | alone | `P` | letter + case | | |
| 10 | +2° | alone | `"` | which of `^` or `"` | | |
| 11 | 0° | alone | `H` | letter + case | | |
| 12 | 0° | tone | `*` | which of `*` or `+` | | |
| 13 | -2° | alone | `\|` | which of `!` or `\|` | | |
| 14 | 0° | tone | `A` | letter + case | | |
| 15 | +2° | tone | `h` | letter + case | | |
| 16 | 0° | tone | `B` | letter + case | | |
| 17 | +2° | tone | `j` | letter + case | | |
| 18 | 0° | tone | `E` | letter + case | | |
| 19 | +2° | brick | `y` | letter + case | | |
| 20 | -4° | alone | `Q` | letter + case | | |
| 21 | 0° | brick | `q` | letter + case | | |
| 22 | -2° | alone | `d` | letter + case | | |
| 23 | +4° | tone | `N` | letter + case | | |
| 24 | -4° | alone | `k` | letter + case | | |
| 25 | 0° | brick | `F` | letter + case | | |
| 26 | 0° | alone | `g` | letter + case | | |
| 27 | -2° | brick | `#` | which of `@` or `#` | | |
| 28 | +4° | brick | `t` | letter + case | | |
| 29 | +4° | brick | `&` | which of `&` or `%` | | |
| 30 | -4° | tone | `e` | letter + case | | |
| 31 | +2° | tone | `b` | letter + case | | |
| 32 | 0° | tone | `D` | letter + case | | |
| 33 | +4° | tone | `f` | letter + case | | |
| 34 | -2° | brick | `G` | letter + case | | |
| 35 | -2° | alone | `a` | letter + case | | |
| 36 | 0° | brick | `n` | letter + case | | |
| 37 | 0° | alone | `(` | which of `{` or `(` | | |
| 38 | 0° | alone | `M` | letter + case | | |
| 39 | +4° | alone | `R` | letter + case | | |
| 40 | 0° | brick | `p` | letter + case | | |

**Totals:** 0°: ___ / 20 (pass ≥ 19). ±2°: ___ / 10. ±4°: ___ / 10. Case errors (right letter, wrong case): ___. Confusions (shown → named): __________.

Record the per-device totals and confusions in `docs/architecture/typesetter.md`, under "Font acceptance scores".
