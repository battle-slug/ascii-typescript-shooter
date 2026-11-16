# Device protocol

How device runs are done, so every result is comparable across devices, days and people. Two protocols: the **10-minute perf run** (origin R20, plan "Performance") and the **font acceptance trials** (task 0.3). Devices and their roles are in [device-matrix.md](device-matrix.md); deploys in [preview-deploy.md](preview-deploy.md). Playtests have their own protocol in [../playtests/typesetter-protocol.md](../playtests/typesetter-protocol.md).

The verdict rules below are implemented once, in `src/core/perf/stats.ts`. The page's recorder and `tools/perf-report.ts` both call it, so they cannot disagree. This document describes them; if the two ever differ, the code is right and this file is the bug.

## 1. The 10-minute perf run

### Build and URL

- A **preview build** (`npm run build:preview`), from the Pages preview or `npm run preview` on `localhost`. A `vite dev` run is INVALID.
- Mid-tier devices: `?perf=1`. Requested tier 60; there is no tier parameter.
- Floor device: `?perf=1&tier=30`. The floor gate always runs the 30 Hz pacing tier, entered by this parameter, never by the degradation latch. A floor-profile run without `?tier=30` is INVALID.
- Open the page as the top-level document (not in an iframe or an in-app browser view). A framed run is INVALID.

### Pacing tier

| Profile | Requested tier | P (median rAF delta over the 2 s warm-up) | On time | Headroom | Tier rule |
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

1. Load the page. With `?perf=1` the recorder starts with the page and measures P over the first 2 s; do not touch the page during that warm-up.
2. Play the **perf route** from `docs/playtests/typesetter-protocol.md` (start → corridor → crowd pen → stress arena) on a loop with continuous movement and turning, using the debug touch scheme (or keyboard and mouse on desktop). The stress arena is the worst case; stay in it for at least half of the run.
3. Keep the page visible for the whole 10 minutes: no app switch, no notification shade, no lock screen, no rotation, no pinch zoom, no address-bar collapse that changes the viewport size. Any visibility, DPR or size change mid-run makes it INVALID, so restart rather than continue.
4. At 10 minutes (a little over is fine), export the JSON with **save perf** (a file download) or **copy perf** (the clipboard). There is no upload endpoint. The recorder's ring holds 10 minutes at 120 Hz, so nothing is lost at 60 or 30 Hz.

### Validity rules

A run is **INVALID** (it is neither a pass nor a fail; repeat it) if any of these hold. `tools/perf-report.ts` exits 4 for INVALID:

- P ≈ 33 ms while work p50 is under 16 ms **and the requested tier is 60**. The device ran at half rate for a reason that is not our work: Low Power Mode, aggressive thermal mitigation, an untouched iframe, or Energy Saver. A self-paced tier-30 run is never rejected by this rule.
- `top !== self` (the page ran in a frame).
- Any visibility change, DPR change or size change during the run.
- It is a dev-server build (`vite dev`).
- The profile and the requested tier disagree (`floor` without `?tier=30`, or `mid` with it).

**Timer granularity.** At boot the recorder measures `timerGranularityMs`: the smallest positive difference over 2,000 back-to-back `performance.now()` calls. If it is ≥ 0.5 ms, per-phase results are reported only as means over ≥ 600 frames. Total work and rAF deltas keep their percentile gates. `crossOriginIsolated` (true on the Pages preview, which sends COOP and COEP; false on `localhost`) usually decides which case applies.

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

- **Scene:** the `bakeoff` scene of `levels/typesetter-test.txt`. It has 3 fixed views, each with 5 letter slots 12 cells away at 0°, ±2° and ±4° from a fixed reticle: view 1 alone, view 2 inside brick flankers, view 3 inside tone flankers. Every creature letter has its 1-cell dark outline.
- **Reveal:** a debug key shows the view for 15 ticks (250 ms), then blanks it. The tester fixates the reticle before each reveal. One glyph is shown per reveal, in the slot the trial names.
- **Build:** a preview build in portrait, `?layout=` unset (the device's own grid).
- **Font:** in preview builds `?font=<id>` swaps the atlas (Spleen is the default). The size gate measures only the production font.
- **Harness status:** the scene and its views exist. The `?font=` swap, the reveal key and the per-trial glyph assignment are **not built yet**. They are the remaining tooling for this task and must exist before the first trial.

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

Per device, the 40 trials below, in this fixed order. The same order is used for every tester and device, so results compare directly.
- **32 identity-letter trials:** each of the 16 candidates (`a b d e f g h j k m n p q r t y`) once in each case. One case of each letter is at 0°, the other off-centre. The tester says the letter **and its case** ("big P", "small p"). A trial is correct only when both are right.
- **8 reserved-glyph trials:** a reserved glyph or its shared look-alike is shown (`{`/`(`, `!`/`|`, `=`/`+`, `^`/`"`, `~`/`-`, `@`/`#`, `&`/`%`, `*`/`+`). The tester says which of the two it is.
- **Eccentricity:** 20 trials at 0° (16 letters, 4 reserved), 10 at ±2°, 10 at ±4°.
- **Flankers:** 15 alone, 13 brick, 12 tone, balanced within each eccentricity.

**Pass bar:** ≥ 95% correct at 0° on the iPhone at 40 cm, which is at least 19 of the 20 trials at 0°. The ±2° and ±4° scores and the other devices are recorded and inform the identity set and the `letter-screen` gate recalibration in task 1.1; they do not gate the font.

### Recording sheet

Device: ______  Tester: ______  Distance (start / mid): ____ / ____ cm  Acuity (1 M at 40 cm): ______  Correction: ______  Font: ______  Date: ______

| # | Eccentricity | Flanker | Shown | Tester names | Answer | Correct |
|---|---|---|---|---|---|---|
| 1 | 0° | alone | `n` | letter + case | | |
| 2 | +4° | tone | `E` | letter + case | | |
| 3 | -2° | alone | `N` | letter + case | | |
| 4 | 0° | alone | `B` | letter + case | | |
| 5 | 0° | brick | `&` | which of `&` or `%` | | |
| 6 | 0° | tone | `(` | which of `{` or `(` | | |
| 7 | 0° | tone | `-` | which of `~` or `-` | | |
| 8 | -2° | tone | `g` | letter + case | | |
| 9 | 0° | tone | `d` | letter + case | | |
| 10 | +4° | brick | `Y` | letter + case | | |
| 11 | +4° | alone | `p` | letter + case | | |
| 12 | 0° | brick | `k` | letter + case | | |
| 13 | 0° | alone | `F` | letter + case | | |
| 14 | 0° | alone | `M` | letter + case | | |
| 15 | +2° | tone | `h` | letter + case | | |
| 16 | 0° | brick | `+` | which of `*` or `+` | | |
| 17 | -2° | alone | `a` | letter + case | | |
| 18 | +2° | brick | `J` | letter + case | | |
| 19 | 0° | brick | `A` | letter + case | | |
| 20 | -4° | tone | `R` | letter + case | | |
| 21 | +4° | brick | `D` | letter + case | | |
| 22 | 0° | alone | `H` | letter + case | | |
| 23 | 0° | alone | `y` | letter + case | | |
| 24 | +2° | brick | `b` | letter + case | | |
| 25 | 0° | brick | `j` | letter + case | | |
| 26 | 0° | alone | `G` | letter + case | | |
| 27 | -2° | tone | `Q` | letter + case | | |
| 28 | -4° | brick | `K` | letter + case | | |
| 29 | -4° | alone | `f` | letter + case | | |
| 30 | 0° | brick | `q` | letter + case | | |
| 31 | +2° | alone | `@` | which of `@` or `#` | | |
| 32 | 0° | tone | `T` | letter + case | | |
| 33 | -4° | tone | `m` | letter + case | | |
| 34 | +4° | alone | `\|` | which of `!` or `\|` | | |
| 35 | -4° | alone | `+` | which of `=` or `+` | | |
| 36 | -2° | brick | `"` | which of `^` or `"` | | |
| 37 | 0° | brick | `P` | letter + case | | |
| 38 | +2° | alone | `t` | letter + case | | |
| 39 | 0° | tone | `r` | letter + case | | |
| 40 | 0° | tone | `e` | letter + case | | |

**Totals:** 0°: ___ / 20 (pass ≥ 19). ±2°: ___ / 10. ±4°: ___ / 10. Case errors (right letter, wrong case): ___. Confusions (shown → named): __________.

Record the per-device totals and confusions in `docs/architecture/typesetter.md`, under "Font acceptance scores".
