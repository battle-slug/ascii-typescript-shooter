---
module: Flash Safety (checker, area threshold and governor)
date: 2026-11-23
problem_type: logic_error
component: testing_framework
symptoms:
  - "Task 1.8 judged every layout against one threshold, N_THR_MIN = 19 cells, in the 57 x 22-cell window of a 6 x 12 CSS cell: a threshold exact only for desktop-2560's CSS cell (whose own window is 15 x 6 cells), and 7 to 16 times stricter than WCAG 2.3.1 on phones, whose own N_thr is 131 to 304"
  - "The governed stress replay's every-cell check FAILed at iphone11-landscape, iphone11-landscape-safe and a51-landscape-nav on the crowd's motion, so the stress gate was narrowed to surface cells and ignored actors and the overlay"
  - "Three strips at 1.5 Hz, a third of a period apart in one 10-degree window (9 transitions a second; FAIL is above 6), gave PASS with 0 transitions under the per-cell rate gate"
  - "A 1 s full-view burst at 4, 5 or 6 Hz gave WARN, not FAIL, because the rate gate never counted a burst's first six transitions, and a WARN passes the gate"
  - "A 10 Hz full-view edge from 0 to about 0.16 luminance, split by counter-steps of about 0.015, registered no transition, because the accumulator restarted its run at every sign change"
root_cause: logic_error
resolution_type: code_fix
severity: high
related_components:
  - tooling
  - service_object
tags: [flash-safety, photosensitivity, wcag-2-3-1, area-threshold, device-pixel-ratio, rate-gate, motion-exclusion, test-masking]
---

# Troubleshooting: The flash gate judged every layout by one threshold, and its workarounds let real flashes through

## Problem

Stage 1's photosensitive-flash gate (`npm run flash`, task 1.8) first judged every screen layout against one area threshold, `N_THR_MIN` = 19 cells. That number, the plan's, matches WCAG 2.3.1's "25% of any 10 degree visual field on the screen" only in `desktop-2560`'s 24 × 48 CSS cell, and it is 7 to 16 times too strict on phones. It turned crowd motion into FAILs. Two workarounds silenced them: a per-cell rate gate, which let real flashes through, and a stress gate on surface cells only, which could not see an actor, overlay or reverse-video flash. An accumulator that jitter could split, and counts that restarted at every layout change, let flashes through too. The render-side governor had matching gaps.

## Environment

- **Project:** glyph, an original first-person shooter for the browser, drawn in text characters. `src/core` has no DOM and is deterministic. Branch `feat/glyph-typesetter`; TypeScript 7.0.2, Vitest 5.1.0, Node 22.21.1.
- **Code:**
  - `src/core/layout/flash-area.ts`: the area math (`flashArea`, `windowCellsFor`, `N_THR_MIN`, `governorNThr`).
  - `src/core/layout/presets.ts`: each preset's `dpr`.
  - `src/core/replay/flash-check.ts`: the checker. `tools/flash-check.ts` is its CLI (`npm run flash`), and `tools/gate.ts` runs it as the gate's `flash-check` step.
  - `src/core/render/flash-governor.ts`: the governor. `src/core/session.ts` gives it the live layout's threshold.
  - `src/core/tuning.ts`: the WCAG constants and the governor's timings.
- **Commits** (2026-11-22 and 2026-11-23):
  - `f1ddf06`, task 1.8: the checker, the governor and the stress replay, all against one threshold. Its message lists three deviations: the per-cell rate gate, the headroom gain, and the stress replay gated on surfaces.
  - `1edb522`, 26 minutes later: each layout is judged against its own threshold, on every cell. The single threshold becomes an advisory `strict` verdict.
  - `ebd761c`: corrects the bound in the WARN_MAX area test.
  - `55235de`: fixes the governor (review findings flash-3, flash-5, flash-6 and flash-8).
  - `021ca77`: fixes the checker (flash-1, flash-2, flash-4 and flash-7).
  - `cc642cc` follows on. It fixes a restore into another grid, and it also bumps `SNAPSHOT_VERSION` to 4, because `55235de` grew the governor's snapshot bytes.
- **How it was found:**
  - The threshold, right after task 1.8, when its results were reviewed. `f1ddf06` ticks task 1.8 done with the single threshold in place, and `1edb522`, the first commit of the next batch, replaced it 26 minutes later. The code and the plan mark the change "revised in Stage 1 execution".
  - The counting and the governor, in the adversarial review of Stage 1. It rated flash-1 and flash-2 high; flash-3, flash-4 and flash-5 medium; and flash-6, flash-7 and flash-8 low.

## Symptoms

1. **Phones were judged 7 to 16 times stricter than WCAG:** 19 cells, against their own N_thr of 131 to 304 (see the table below).
2. **The governed stress replay FAILed on crowd motion.** Its every-cell check FAILed at three landscape presets on the crowd's "shimmer" (`f1ddf06`'s message). So task 1.8 judged that replay on surface cells only (`cells: 'surfaces'`) and only reported the every-cell verdict. `npm run flash` passed with WARN.
3. **flash-1.** Three strips at 1.5 Hz, a third of a period apart in one 10° window, make 9 transitions a second, and FAIL is above 6. The checker said PASS, with 0 transitions.
4. **flash-2.** A 1 s full-view burst at 4, 5 or 6 Hz came out WARN, not FAIL, and a WARN passes the gate.
5. **flash-4.** A 10 Hz full-view edge from 0 to about 0.16 luminance, split by counter-steps of about 0.015 (0, 0.090, 0.075, 0.161, 0.075, 0.090, repeating), registered no transition: PASS, with 0 transitions. Every step is under `FLASH_DELTA` (0.1), but the swing is over it.
6. **flash-7.** A change of flash area, or a rotation, restarted every count. Flashes on either side of it never counted in the same second.
7. **The governor (`55235de`):**
   - Its predicted area ignored the light pass's round-half-up, so it could be too small (flash-3).
   - It classified against 19 on every layout, but a 4K monitor at DPR 1 has an N_thr of 9 (flash-5).
   - It summed small rises within one typeset only, while the checker treats changes within ±2 ticks as concurrent (flash-6).
   - It let falls pass at once, so on/off timing could put more than 6 large changes in one second (flash-8).

## What Didn't Work

**(a) One threshold for every layout.** This was the plan's rule (item 4, "Area, with one threshold"), and `f1ddf06` implemented it. The plan's reasoning, which `f1ddf06`'s code repeats, was "A smaller threshold is always stricter, so one threshold covers every layout". The presets had no DPR, so task 1.8 sized the window in the smallest CSS cell, a deviation of its own. The code thus paired the largest CSS cell's threshold (19) with the smallest CSS cell's window (57 × 22 cells), a pairing no device has:
- In an iPhone's 6 × 12 CSS cell, the window is right and the threshold is 16 times too small.
- On `desktop-2560`, the threshold is right and the window is 1,368 × 1,056 CSS px, about 16.5 times the 10° field.

Being too strict was not safe. It turned crowd motion into FAILs, and each workaround for those FAILs, (b) and (c), made the gate blind somewhere.

**(b) The per-cell rate gate** (`f1ddf06`; it survived `1edb522`, and `021ca77` removed it). It was meant as a motion filter: "A creature or a projectile moving across a cell changes it once each way, which is not a flash". A cell counted towards a window only after it had made k transitions of its own in the last second:
```ts
// f1ddf06:src/core/replay/flash-check.ts:193
const GATE_K = Int32Array.of(FLASH_FAIL_TRANSITIONS + 1, FLASH_WARN_TRANSITIONS, FLASH_SUSTAINED_TRANSITIONS + 1);
```
That is k = 7 for FAIL, 4 for WARN and 5 for the 5-second rule. WCAG counts the flashes in a window, not each cell's, so the gate hid two kinds of flash:
- *Flashes spread over several cells never added up.* Each strip at 1.5 Hz makes 3 transitions a second, under every k, so a window that saw 9 a second counted none (flash-1).
- *Every burst lost its first six transitions.* At the FAIL gate a burst of n transitions counted n − 6. A 1 s burst therefore FAILed only from 13 transitions (6.5 Hz), where the gate's own rule fails at 7 (more than 6 transitions, or three flashes), and a burst at 4 to 6 Hz (8 to 12 transitions) came out WARN (flash-2).

None of task 1.8's FAIL fixtures could see this. Each one flashed every one of its cells at 4 Hz or more, so at least 8 transitions a second, which clears every k.

**(c) Gating the stress replay on surface cells only** (`f1ddf06`). This kept the gate green while the crowd FAILed every-cell checks. `cells: 'surfaces'` counted only cells that show a surface on both frames: "everything scene lighting can do, and nothing an actor coming or going does". It ignored actors and the overlay, so no creature, warning or reverse-video cell could fail the stress gate, and its negative control was surfaces-only too. The "shimmer" was in fact motion. Once an identity rule excluded motion (Solution, part 2), even the strict verdict on the stress replay stopped FAILing.

**(d) Restarting a run at any counter-step.** Task 1.8's accumulator started a new sum whenever a change had the other sign (`f1ddf06:src/core/replay/flash-check.ts:419`). A jittered edge then split into two halves, each too small to count (flash-4).

**(e) Restarting at layout changes.** At a rotation, task 1.8 restarted the per-cell runs, "never inventing transitions", and it also threw away every window's counted ticks. `resize` reallocated `wCounted` and `wRing`, so only the run's maxima carried over, although its comment says it "keeps the second-by-second count". `1edb522`'s `setFlashArea` did the same at a change of flash area (flash-7).

**(f) Governor shortcuts.**
- It let falls pass at once (flash-8).
- It classified every layout against `N_THR_MIN`, as "the lower bound of every layout's own threshold … so this only ever dims more". That holds for the presets, but not for a large monitor at DPR 1 (flash-5).
- Its reach stopped one whole light level before rounding (flash-3).
- Small rises added up within one typeset only (flash-6).

**(g) A test looser than the plan.** The WARN_MAX check compared the warnings' area with the whole flash area, not with half of it as the plan requires. A WARN_MAX of up to 18 would have passed (`ebd761c`).

## Solution

### 1. Each layout is judged in its own CSS cells (`1edb522`)

Each preset carries its device's DPR from `docs/testing/device-matrix.md`:
- 2 for the iPhones and the floor phones;
- 2.75 for the Pixel 4a, and 2.625 for the Galaxy A51;
- 1 for desktops. That is the conservative end of the matrix's 1–2, because it gives the largest CSS cell and so the strictest threshold.

A layout's CSS cell is its device cell divided by its DPR, and N_thr comes from that cell (`src/core/layout/flash-area.ts:42-52`):
```ts
export function flashArea(L: { readonly cellW: number; readonly cellH: number }, dpr: number): FlashArea {
  const d = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  return Object.freeze({
    cellW: L.cellW,
    cellH: L.cellH,
    dpr: d,
    cssCellW: L.cellW / d,
    cssCellH: L.cellH / d,
    nThr: ceilish((FLASH_AREA_CSS_PX2 * d * d) / (L.cellW * L.cellH)),
  });
}
```
- `windowCellsFor` gives the 10° window in those cells: ceil(341·dpr / cellW) × ceil(256·dpr / cellH), clipped to the grid.
- `runFlashCheck` judges each frame in the session's layout at its preset's DPR, and again after every `setLayout`. A layout that is not a preset is taken at DPR 1, the strictest case.
- The old threshold survives as `STRICT_FLASH_AREA`. It is reported as an advisory `strict` verdict that never sets the exit code.
- No gate judges surface cells alone. `--cells surfaces` remains as a diagnostic.

### 2. Every large transition in a window counts, and an identity rule excludes motion (`021ca77`)

The window test lost its k. Before (`f1ddf06:src/core/replay/flash-check.ts:362`):
```ts
      if (c.lastSign[i] === sign && (c.lastTick[i] ?? NEVER) >= since && (c.recent[i] ?? 0) >= k) run++;
```
After (`src/core/replay/flash-check.ts:475`):
```ts
      if (c.lastSign[i] === sign && (c.lastTick[i] ?? NEVER) >= since) run++;
```
A cell now counts towards a window if its last transition has the window's sign and came in the last `FLASH_CONCURRENT_TICKS` + 1 ticks, so any two transitions within ±2 ticks are concurrent, however few transitions the cell has made itself. The window counts every large transition in it, whichever cells made it, and one count serves FAIL, WARN and the 5-second rule.

Motion is excluded where it happens. Each actor cell has an identity, its entity and role. Every outline cell shares one identity, the outline role, because outline cells carry entity 0. Every other cell has identity 0 (`src/core/replay/flash-check.ts:455`):
```ts
  c.whoNow = src === g && ((flags & Flag.actor) !== 0 || role === OUTLINE_ROLE) ? ((view.entity[ci] ?? 0) * 32 + role + 1) >>> 0 : 0;
```
A change across identities restarts the cell's run instead of feeding it (`src/core/replay/flash-check.ts:540-543`):
```ts
      if (L !== prev) {
        if (wasWho !== c.whoNow || (c.surfacesOnly && (wasSurf === 0 || c.surfNow === 0))) {
          // Motion: an actor (or its outline) came, went or gave way to another; or, surfaces only, not a surface on both frames.
          restart(c, i, L);
```
An actor flashing in place keeps its identity, so it counts. Surfaces and the overlay have identity 0 on both frames, so they always count. A reverse-video cell is a warning's letter cell: it carries `Flag.actor` and the attacker's identity, so a warning that starts or ends in place counts, as an actor flashing in place does, while a letter that moves or gives way restarts the run. The rule is needed even with the right thresholds. Without it, "the crowd's motion FAILs the desktop presets at gain 1" (`021ca77`'s message).

### 3. Edges run from extreme to extreme, with hysteresis (`021ca77`)

A run now extends its extreme, and it reverses only after coming `FLASH_DELTA` (0.1) back from that extreme. It emits once, when it spans `FLASH_DELTA` and its darker end is under `FLASH_DARK_MAX` (0.8). The core (`src/core/replay/flash-check.ts:562-575`):
```ts
          } else if (dir > 0 ? L > ext : L < ext) c.ext[i] = L;
          else if (dir > 0 ? ext - L >= FLASH_DELTA : L - ext >= FLASH_DELTA) {
            c.dir[i] = dir > 0 ? -1 : 1;
            c.base[i] = ext;
            c.ext[i] = L;
            c.emitted[i] = 0;
          }
          const d = c.dir[i] ?? 0;
          const a = (c.ext[i] ?? 0) - (c.base[i] ?? 0);
          if (d !== 0 && c.emitted[i] === 0 && (a >= FLASH_DELTA || a <= -FLASH_DELTA) && Math.min(c.base[i] ?? 0, c.ext[i] ?? 0) < FLASH_DARK_MAX) {
            c.emitted[i] = 1;
            c.lastTick[i] = tick;
            c.lastSign[i] = d;
          }
```
So the jittered edge of symptom 5 counts one transition each way, as a clean edge does.

### 4. Counts carry across layout and area changes (`021ca77`)

- A new flash area keeps the per-cell runs.
- A new grid restarts them, since they have no history on that grid.
- Either way, `relayWindows` gives every new window the counted ticks of the old window that counted the most in the last second, plus the longest sustained run of any old window. The carry is deliberately conservative: a rotation can no longer reset a second.

### 5. The governor never assumes less than the checker sees (`55235de`)

- **Predicted area (flash-3).** The reach loop now breaks at `FALLOFF[i] * delta <= 255 * (FLASH_LIGHT_DELTA - 1)`, where it used to break at `< 255 * FLASH_LIGHT_DELTA`. The light pass rounds half up, so with `FLASH_LIGHT_DELTA` = 1 any falloff above zero can move a sample by one level. A property test compares the prediction with the cells `lightFrame` really changes.
- **Live threshold (flash-5).** `governorNThr(L, dpr)` is the smaller of `N_THR_MIN` and the layout's own N_thr, and at least 1. The Session sets it at creation and on every `setLayout`, and the governor classifies rises and falls against it.
- **Area budget (flash-6).** Small changes of one sign passed in the `FLASH_CONCURRENT_TICKS` ticks before a typeset add up with that typeset's own. Together they can count as large and take the token. The budget is part of the snapshot bytes.
- **Fall spacing (flash-8).** Large falls are spaced like onsets, `FALL_GAP_TICKS` (20) apart. A second therefore holds at most 3 onsets and 3 falls, which is `FLASH_FAIL_TRANSITIONS` (6). A held fall keeps the presented level and later falls straight to the wanted one (`src/core/render/flash-governor.ts:328-343`). The constants (`src/core/render/flash-governor.ts:77-82`):
```ts
/** Onsets the token allows in any TICK_HZ ticks. */
const ONSETS_PER_SECOND = Math.ceil(TICK_HZ / FLASH_ONSET_GAP_TICKS);
/** Typesets with a large fall allowed in any TICK_HZ ticks: with the onsets, FLASH_FAIL_TRANSITIONS large changes a second at most. */
export const LARGE_FALLS_PER_SECOND = FLASH_FAIL_TRANSITIONS - ONSETS_PER_SECOND;
/** The least ticks between typesets with a large fall. */
export const FALL_GAP_TICKS = Math.ceil(TICK_HZ / LARGE_FALLS_PER_SECOND);
```

## N_thr for every layout preset

These values were printed from the code with `presetLayout`, `presetFlashArea` and `windowCellsFor` over `LAYOUT_PRESET_IDS`.

| Preset | dpr | Device cell (px) | CSS cell (px) | CSS cell area (px²) | N_thr | 10° window (cells) | Grid |
|---|---|---|---|---|---|---|---|
| `iphone11-portrait` | 2 | 12 × 24 | 6 × 12 | 72 | 304 | 57 × 22 | 69 × 74 |
| `iphone11-landscape` | 2 | 12 × 24 | 6 × 12 | 72 | 304 | 57 × 22 | 149 × 34 |
| `iphone11-landscape-safe` | 2 | 12 × 24 | 6 × 12 | 72 | 304 | 57 × 22 | 133 × 34 |
| `iphonese2-portrait` | 2 | 12 × 24 | 6 × 12 | 72 | 304 | 57 × 22 | 62 × 55 |
| `iphonese2-landscape` | 2 | 12 × 24 | 6 × 12 | 72 | 304 | 57 × 22 | 111 × 31 |
| `pixel4a-portrait` | 2.75 | 18 × 36 | 6.545 × 13.091 | 85.69 | 255 | 53 × 20 | 60 × 65 |
| `pixel4a-landscape` | 2.75 | 18 × 36 | 6.545 × 13.091 | 85.69 | 255 | 53 × 20 | 130 × 30 |
| `a51-portrait` | 2.625 | 18 × 36 | 6.857 × 13.714 | 94.04 | 233 | 50 × 19 | 60 × 66 |
| `a51-landscape` | 2.625 | 24 × 48 | 9.143 × 18.286 | 167.18 | 131 | 38 × 14 | 100 × 22 |
| `a51-landscape-nav` | 2.625 | 18 × 36 | 6.857 × 13.714 | 94.04 | 233 | 50 × 19 | 133 × 30 |
| `motog7play-portrait` | 2 | 12 × 24 | 6 × 12 | 72 | 304 | 57 × 22 | 60 × 63 |
| `motog7play-landscape` | 2 | 12 × 24 | 6 × 12 | 72 | 304 | 57 × 22 | 126 × 30 |
| `a10-portrait` | 2 | 12 × 24 | 6 × 12 | 72 | 304 | 57 × 22 | 60 × 63 |
| `a10-landscape` | 2 | 12 × 24 | 6 × 12 | 72 | 304 | 57 × 22 | 126 × 30 |
| `desktop-1366` | 1 | 12 × 24 | 12 × 24 | 288 | 76 | 29 × 11 | 113 × 32 |
| `desktop-1920` | 1 | 18 × 36 | 18 × 36 | 648 | 34 | 19 × 8 | 106 × 30 |
| `desktop-2560` | 1 | 24 × 48 | 24 × 48 | 1,152 | 19 | 15 × 6 | 106 × 30 |
| `STRICT_FLASH_AREA` (task 1.8's threshold, now advisory) | 1 | 6 × 12 | 6 × 12 | 72 | 19 | 57 × 22 | any |

- No preset's grid clips its window.
- The governor's threshold is 19 at every preset, because every preset's own N_thr is at least `N_THR_MIN`. Off the presets, a 4K monitor at DPR 1 (a 36 × 72 cell) gets 9.
- Two rows by hand:
  - `iphone11-portrait`: a 12 × 24 device cell at DPR 2 is a 6 × 12 CSS cell of 72 px². 21,824 / 72 = 303.1, so N_thr = 304. The window is ceil(341/6) × ceil(256/12) = 57 × 22 cells, or 1,254, and 304 is about a quarter of it.
  - `desktop-2560`: a 24 × 48 cell at DPR 1 is 1,152 px². 21,824 / 1,152 = 18.94, so N_thr = 19. The window is ceil(341/24) × ceil(256/48) = 15 × 6 cells.

## Where 21,824 comes from

`src/core/tuning.ts:256-259` defines `FLASH_WINDOW_CSS_W = 341`, `FLASH_WINDOW_CSS_H = 256` and `FLASH_AREA_CSS_PX2 = 21824`. The Key Terms of W3C's [Understanding SC 2.3.1](https://www.w3.org/WAI/WCAG22/Understanding/three-flashes-or-below-threshold.html) give the threshold in two passages:
- "the combined area of flashes occurring concurrently occupies no more than a total of .006 steradians within any 10 degree visual field on the screen (25% of any 10 degree visual field on the screen) at typical viewing distance";
- a note measures that field "using a 341 x 256 pixel rectangle anywhere on the displayed screen area when the content is viewed at 1024 x 768 pixels".

341 × 256 = 87,296 px², and 25% of that is 21,824 px². The same page's Intent section reads differently: "the combined area of flashing becomes 341 x 256 CSS pixels, or a flashing area of 87,296 CSS pixels", the whole field. The code follows the definition's 25%, the stricter reading. W3C's technique [G176](https://www.w3.org/WAI/WCAG22/Techniques/general/G176) states it outright: "any single flashing event on a screen (there is no other flashing on screen) that is smaller than a contiguous area of 21,824 sq pixels (any shape), would pass the General and Red Flash Thresholds". No test derives 21,824 from 341 × 256 / 4. The Understanding page also says content "should be analyzed at the largest scale at which a user may view the content". That supports taking desktops, and any layout that is not a preset, at DPR 1.

## The headroom gain

- **What it is.** `surfaceGain` multiplies the luminance of surface cells, clamped at 1. `headroomGain(row) = 1 / maxSurfaceLuminance(row)` makes the brightest surface cell white. That gain is 18.13 in colour and 17.86 in mono, for a brightest surface cell of 0.0552 and 0.0560.
- **Why there are two gains.** With the shipped palette, scene lighting can never move a surface cell by `FLASH_DELTA`, so gain 1 cannot test the governor on surfaces. The headroom gain judges the scene "as if lit surfaces could reach full white". The stress replay's verdict is the worse of its two gains. The gate also fails unless the stress replay without the governor FAILs at the headroom gain at every preset.
- **Only the stress replay is judged at the headroom gain.** On 2026-11-23 the six other replays were measured in colour, 102 runs. At the headroom gain, 20 runs exceed 6 transitions a second, from walking, turning and riding the lift over lit surfaces:
  - turn-sweep reaches 11 on `desktop-1920` and `desktop-2560`, and 7 on `desktop-1366`;
  - walk-route reaches 8 on `desktop-1920` and `desktop-2560`;
  - lift-ride reaches 7 on all eight landscape phone layouts, 8 on `desktop-1366` and 7 on the other two desktops;
  - crowd-alert and door-use reach 7 on `desktop-1920` and `desktop-2560`.

  At gain 1, every one of those runs is 0. The command was `node tools/flash-check.ts --replay tests/replays/<name>.replay.txt … --mode color --headroom --json`. This corrects the Phase 1 status, which gave the figure as 7 a second on two desktops.

  The list was right on its date (`54020a6`). From `b528f69` on, just before the creature art, lift-ride reaches 7 on six of the eight landscape phone layouts (6 on `motog7play-landscape` and `a10-landscape`), so 18 colour runs exceed 6 a second, not 20. Since the creature art (2026-11-24, before Stage 2), turn-sweep reaches 12 on `desktop-1920` and walk-route 7 on the two larger desktops; every other run over 6 a second is as it was at `b528f69` (gap 4 below).

  Since the dry run (`tests/replays/dry-run.replay.txt`, 2026-11-25, when the ammo change's paths arrived before Stage 2 at the user's request), the other replays number eight, `weapon-switch` (2026-11-23) among them: 136 runs in colour. The dry run reaches 7 on `desktop-1920` and `desktop-2560`, so at the headroom gain 20 colour runs exceed 6 a second, the 18 above and those two; `weapon-switch` reaches 4 at most. At gain 1 every one of the 136 is 0 (`npm run flash -- --json`, 2026-11-26).

## Why This Works

WCAG's unit is area in the viewer's visual field. A flash counts when the area flashing together covers 25% of any 10° field (21,824 CSS px²), and more than three flashes, 6 transitions, in any second fail. A threshold in grid cells therefore depends on each layout's CSS cell, its device cell over its DPR: 72 px² and 304 cells on an iPhone, 1,152 px² and 19 cells on `desktop-2560`. With no DPR on the presets, task 1.8 could only bound the threshold. The bound, 19 cells, is exact only for `desktop-2560`, and it was paired with the 6 × 12 cell's 57 × 22-cell window, a pairing no device has.

WCAG also counts every flash in a field, whichever part of the field flashed. Counting per cell misses flashes spread over several cells, and the start of every burst. So each 10° window now counts every large transition inside it. Edges are measured from extreme to extreme, so jitter cannot split them, and window counts survive layout changes, so a rotation cannot reset a second. The governor follows the same rules and is never laxer:
- its predicted area is at least what the light pass changes;
- its threshold is never above the drawn layout's own: it is the smaller of `N_THR_MIN` and the layout's N_thr (19 at every preset, 9 on a 4K monitor at DPR 1);
- its budget spans the checker's ±2 ticks;
- its onsets and falls together stay within 6 a second.

Motion and flashing differ by identity, not by rate. A moving actor changes a cell once as it arrives and once as it leaves, and the cell's occupant changes with it. A flashing actor changes luminance while the same actor stays in the cell. Restarting a cell's run when its occupant changes excludes actor motion at any speed. It still counts an actor flashing in place, a warning's reverse-video letter among them, and every surface and overlay cell. It does not exclude camera motion over surfaces, whose cells keep identity 0 (gap 4 below). The rate gate and the surfaces-only gate were crude stand-ins for this rule, one filtering by rate and the other by role.

## Prevention

### Practices

1. **Derive each threshold from the standard's unit, for every output configuration, and test the table.**
   - Convert 21,824 CSS px² through each configuration's device cell and DPR. Test one row per preset (`tests/replay/flash-check.test.ts:100`) and the solver's open range (`tests/layout/flash-area.test.ts:13, 25`).
   - Never assemble a threshold from the strictest value of each factor, because no configuration has that combination. Here it was wrong both ways: 7 to 16 times too strict on phones, while the governor's 19 was too lax for a 4K monitor at DPR 1, whose N_thr is 9.
   - ~~*Stage 2:* the damage ring (task 2.6) must stay under the threshold in every 10° window, not in total. By the window arithmetic, a full one-cell border ring puts 15 + 6 − 1 = 20 cells into `desktop-2560`'s corner window (N_thr 19), and 13 cells into a 4K monitor's 10 × 4 window (N_thr 9). Test the ring's worst window against each layout's own N_thr, and test the reduced-flash indicator that replaces it the same way.~~
   - *Superseded before Stage 2, on 2026-11-24, at the user's request:* the ring became the frame border, a dark-red band (`BORDER_FG`, hurt shade 0, #813939) that the shader paints only on pixels it would leave black, in the letterbox and the grid's outer 3 font px, and never in a cell. Every pixel it changes goes from black to a Y of at most 0.0890 in every palette row, under `FLASH_DELTA`, so it is never a flash per pixel, at any area, rate or display, and needs no window test (`tests/render/frame-border.test.ts` holds the rule on every pixel). A brighter band, safe by area instead of per pixel, was offered to the user as the alternative; if it is ever picked, it needs exactly this window test, with its CSS-px cap on large DPR-1 monitors.
2. **Never narrow a gate to silence a false positive. Name the cause, give it a rule of its own, and test the rule both ways.**
   - The model is `tests/replay/flash-check.test.ts:227`: an actor block moving across the view PASSes, and the same actor cells blinking in place FAIL.
   - Keep the gate's whole scope. `cells: 'surfaces'` survives only as a diagnostic.
   - One narrowing remains: only the stress replay is judged at the headroom gain (see above). Stage 2's pain frames and glitch (2.2) and debris (2.4), and Stage 3's textures (3.1), will each raise "is this a flash?". Answer each with a named rule and fixtures both ways, never by leaving out a role or a replay. The pain frames arrived before Stage 2 (2026-11-24, with the creature art) and answered it by construction, with fixtures both ways and the identity rule switched off (gap 1 below); the glitch, debris and textures still will.
3. **Count in the unit the standard counts in.**
   - That unit is opposing changes of at least 0.1 whose darker side is under 0.8, in any one-second period, over the area flashing concurrently in any 10° field. The checker takes changes within ±2 ticks (`FLASH_CONCURRENT_TICKS`) as concurrent; that number is the plan's, not WCAG's.
   - A heuristic that changes the unit (per cell, per step, per layout segment, onsets only) is a deviation, and it needs a fixture built to defeat it.
   - State a limiter's rate in transitions, both edges counted. The ring's "at most once per 30 ticks" is 4 transitions a second, which is already `FLASH_WARN_TRANSITIONS`. That limiter went with the ring before Stage 2 (2026-11-24): the frame border that replaced it is never a flash, so it shows for `BORDER_TICKS` (16) from each hit with no limiter and no governor token.
4. **Make the gate prove it can fail against the likely wrong implementations, not only against a stub.**
   - What worked: task 1.8 wrote its fixtures red against a stub that always said PASS, and the gate fails if a negative control passes.
   - What that missed: every FAIL fixture flashed every cell at 4 Hz or more, which the rate gate also passed. The ungoverned stress replay FAILs with the rate gate and without it, so it could not tell the two counters apart either.
   - For each counting rule, add a fixture just over the line that a named simplification gets wrong:
     - out-of-phase strips defeat per-cell counting;
     - a short burst defeats a warm-up;
     - a split edge defeats step counting;
     - area flips and rotations defeat count resets;
     - N_thr(L) − 1 cells against N_thr(L) cells defeats a wrong threshold.
   - Report the margin as well as the verdict. The gate's JSON lists only the names of the first 10 WARN runs, with no counts, so it cannot show that `desktop-2560` sits at 6 of 6: its colour stress run is listed, but only as a WARN. `npm run flash -- --json` gives each run's `maxPerSecond`.
5. **A governor that shares the checker's assumptions shares its blind spots.**
   - Test it against the real light pass: the property test over random poses (`tests/render/flash-governor.test.ts:153`). Mirror the checker's ±2 ticks, and limit falls as well as rises.
   - Still blind:
     - The governor reads only `LightEvent`s, so Stage 2's muzzle art (2.5), the ring (2.6) and debris (2.4) need a budget of their own or a route through the token. The ring no longer does: its replacement, the frame border (before Stage 2, 2026-11-24), is never a flash per pixel. Only the brighter, area-safe band, if the user ever picks it, would need exactly that budget, and the checker, which never sees the border, would have to model it.
     - The property test lights with `perCell` false only.
     - `maxSurfaceLuminance`, and with it the headroom gain, reads only the tone ramp's densest glyph. Re-derive both over the edge glyphs (2.1) and the textures (3.1).

### The fixtures that guard each failure

The `021ca77` fixtures were written red first. All of these run in `npm test`.

| Failure | Test | Where |
|---|---|---|
| One threshold for all layouts | `%s: its own CSS cell (device cell / DPR), its own 10° window and N_thr = ceil(FLASH_AREA_CSS_PX2 / CSS cell area)` | `tests/replay/flash-check.test.ts:100` |
| | `%s: N_thr(L) − 1 cells at 10 Hz PASS; N_thr(L) cells FAIL (the negative control)` | `tests/replay/flash-check.test.ts:269` |
| | `the intended change: a near creature body (6 × 8 cells) blinking at 5 Hz FAILs the old single threshold, and PASSes a phone layout under its own; on desktop-2560 it still FAILs` | `tests/replay/flash-check.test.ts:280` |
| | `%s: a full-view flash at 4 Hz FAILs under its own threshold; at 2.5 Hz it does not` | `tests/replay/flash-check.test.ts:294` |
| The strict verdict deciding | `judges each frame against its layout preset's own threshold, reports the strict verdict too, and never lets the strict verdict decide` | `tests/replay/flash-check.test.ts:323` |
| The gate narrowed to surfaces | `%s: no FAIL at gain 1 or at the headroom gain` (every cell) | `tests/replay/flash-stress.ts:23` |
| | `%s: FAILs at the headroom gain` (the governor off, every preset) | `tests/replay/flash-stress-control.test.ts:10` |
| Motion, named | `actor motion is not a flash (an actor came, went or gave way to another); the same actor cells flashing in place at 5 Hz FAIL` | `tests/replay/flash-check.test.ts:227` |
| flash-1 | `phase-interleaved strips FAIL: %s` (2 × 2 Hz, 3 × 1.5 Hz, 4 × 1 Hz) | `tests/replay/flash-check.test.ts:191` |
| flash-2 | `a 1 s full-view burst at %s Hz after half a second of dark FAILs` (4, 5, 6) | `tests/replay/flash-check.test.ts:202` |
| flash-4 | `a 10 Hz full-view edge split by small counter-steps still counts, as a clean edge does (extreme to extreme)` | `tests/replay/flash-check.test.ts:209` |
| flash-7 | `a 4 Hz full-view strobe FAILs although the flash area changes every 30 ticks`, and the same with the grid rotating | `tests/replay/flash-check.test.ts:304, 312` |
| WARN_MAX bound | `WARN_MAX hitscan warnings, even in the largest CSS cell, stay under half the flash area (the plan’s bound)` | `tests/replay/flash-check.test.ts:122` |
| flash-3 | `never underestimates the cells a lamp or point light changes (random poses and lights, the real lamp levels)` | `tests/render/flash-governor.test.ts:153` |
| flash-5 | `classifies against the live layout's own N_thr when it is under N_THR_MIN (a 4K monitor at DPR 1: 9)` | `tests/render/flash-governor.test.ts:266` |
| | `a 4K, an ultrawide and a 5K-wide monitor at DPR 1 have their own N_thr under N_THR_MIN, and the governor uses it` | `tests/layout/flash-area.test.ts:13` |
| flash-6 | `small rises a tick apart that add up to N_THR_MIN within ±FLASH_CONCURRENT_TICKS count as large: they take the token` | `tests/render/flash-governor.test.ts:285` |
| flash-8 | `adversarial on/off timing never puts more than FLASH_FAIL_TRANSITIONS large changes in any second` | `tests/render/flash-governor.test.ts:316` |
| The CLI contract | `the governed stress replay passes the gate (0 or 3); ungoverned at the headroom gain it FAILs (1)` | `tests/tools/flash-check.test.ts:24` |

### Gaps that remain

These are the flash follow-ups in the plan's Phase 1 status, with a way to close each.

1. **Blinking by vanishing counts as motion.** Any change of identity restarts a cell's run, including an actor that vanishes and then reappears in place.
   - *To close:* treat a change as motion only when the entity's footprint moved between frames.
   - *Fixture:* the block from `tests/replay/flash-check.test.ts:227`, with entity 0 on its off frames at 5 Hz, should FAIL (it passes today).
   - *Hit first by:* task 2.2's pain frames and glitch, which act on creature bodies.
   - *Creature cells no longer rely on the rule* (revised before Stage 2, on 2026-11-24, when the creature art, its pain frames and the red hit arrived at the user's request). They are flash-safe in place by construction, so no in-place change of a creature's own cells needs the identity rule's motion argument:
     - each slot has one footprint and one letter cell, so a pose or a walk frame never adds or removes a cell;
     - bodies draw only the ink band (`_ - " + | / \ % ( )`, 5 to 12 ink px), so a glyph change in a cell is small;
     - the hit tint is one shade, hurt shade 3, at every light, and is matched to the species' shades, so no light step moves a tinted cell.

     Together no in-place change reaches `FLASH_DELTA` in any palette row: an alerted letter spans at most 0.0927 (the gunner's `M` under `?cvd=p`) over the set it can pass through, {species shade 2, species shade 3, the tint}, in any order. A bound over same-shade pairs alone misses the light step: a tint drawn at the light's own shade (hurt shade 3 lit, 2 dim) lets a cell run from species shade 3 through the tint to hurt shade 2, which spans 0.1086 under `?cvd=p`, and the checker FAILs it at N_thr 1 (the fixtures' control).
   - *The fixtures* (`tests/replay/flash-check.test.ts`) run the real checker at 15360×8640 at DPR 1 (N_thr 1) in all 8 palette rows with the identity rule on and with `FlashCheckOptions.identity: 'none'`, a test-only option that gives every cell identity 0, so no change passes as motion (no gate sets it, and a test holds that no `createFlashCheck` call in `src/` or `tools/` does). From data, every figure cycles its poses and its colour through every order of that set; through the typesetter, the walk frames flip on a stride line, the states cycle, the tint toggles while the light and the fog step, and a dying creature is held while the player walks away. All PASS, with 0 transitions but in the states run, which counts the gunner's `m` to `M` alert step: 18 transitions, 1 a second, in every row and with either identity (the spitter's step makes none), and 0 from the first alerted frame, as the test asserts. Their controls FAIL: the tint at the light's own shade (under `?cvd=p`), the tint in hurt shade 0, `#` and `.` swapped into the bodies, and a pose with a footprint of its own (with identity `'none'`).
   - *What the old placeholder hid:* the Stage 1 placeholder body, a projected rectangle of `( # )` and `|`, PASSed its walk under the identity rule (0/s) and FAILed it with identity `'none'` at 16/s (12,960 transitions) in every row: the wiggle moved its box's edge cells in place, which the rule passed as motion. The art does not.
   - *Still on the rule:* genuine motion (a creature or the camera moving, entering or leaving) and the size epochs (at most 3 a second for the whole frame). The letter's alert step and warnings are not excused by it: the checker counts both, and they are bounded by rate, the step once per creature and the warnings by `WARN_MAX`. The gate's identity rule is unchanged; a footprint-anchored rule (above) is still the way to close this gap for the glitch effect, debris and any effect sprite.
2. **A transition on the first frame after a grid change goes unseen.**
   - *To close:* seed the new grid's runs from the old frame, resampled, instead of restarting them.
   - *Fixture:* a 4 Hz strobe whose grid rotates on its rises, at t % 30 = 0. It should FAIL; today it reaches 6, a WARN. The existing fixture rotates between transitions on purpose.
   - *Hit first by:* task 2.5, whose weapon art changes size with orientation. The art arrived before Stage 2 (2026-11-23), but every weapon cell is below `FLASH_DELTA` (its brightest, the rifle's `[`, is 0.0414 in colour, 0.0410 in mono and at most 0.0424 in any palette row), so a size change on a grid change cannot make a transition; its muzzle frames, still in 2.5, can.
3. **There is no margin at `desktop-2560`'s headroom.** By construction, 3 onsets and 3 falls a second make exactly 6.
   - *To close:* derive the onset and fall gaps from a named budget below the line, such as 5. Assert that the stress replay's headroom maxPerSecond stays within it; today `tests/replay/flash-stress.ts` asserts only "not FAIL".
   - *Trade-off:* 2 falls a second means 30 ticks between fade steps, which makes fades feel worse (gap 5).
   - *Hit first by:* task 2.5's muzzle frames, which are overlay transitions the governor does not count.
4. **Camera motion at the headroom gain** reaches up to 12 a second (measured above).
   - *To close:* a surface cell that changes because the camera moved, so that it now shows a different surface sample, restarts its run, as the actor rule does. A light change on the same sample still counts.
   - *Fixtures:* a textured wall panning under steady light should PASS, and a still camera with a lamp at 4 Hz should FAIL. Then judge every replay at both gains.
   - *A tripwire to add now:* assert that `maxSurfaceLuminance` stays under `FLASH_DELTA` in colour and in mono.
   - *Hit first by:* task 2.1, since edge glyphs move with the camera. It is hardest at 3.1.
   - *The creature art made it a little worse* (2026-11-24, before Stage 2; off the gate). More lit wall shows through the figures' holes and between their limbs than through the placeholder's solid block, so turn-sweep's headroom maxima rose: from 1 or 2 to 3 a second at every phone preset (still PASS), and from 11 to 12 at `desktop-1920` (it already FAILed); `desktop-1366` (7) and `desktop-2560` (11) are unchanged. Elsewhere they fell: door-use's from 4 to 2 or 3 at five landscape phone presets (WARN to PASS) and from 3 to 2 at two more, walk-route's from 8 to 7 at `desktop-1920` and `desktop-2560`. At gain 1 every run is still 0, and every judged verdict and maximum is as it was (`npm run flash -- --json`, each run's `headroom` against the commit before the art).
5. **Spaced falls may feel stepped.** Large falls, such as the muzzle glow's and a near lamp's, now come at most every 20 ticks (`FALL_GAP_TICKS`); small ones still pass at once.
   - *To close:* add a fade item to `docs/playtests/typesetter-protocol.md` for the 2.7 gate: a burst's glow tail and a lamp dimming, in colour and in reduced-flash.
6. **The shot trace has no headroom at N_thr 3 or below** (added 2026-11-23, when the weapon view, the aim mark and the shot trace arrived before Stage 2).
   - *Why it is safe today:* every cell the overlay passes draw is below `FLASH_DELTA` in every palette row the checker judges (the weapon's brightest cell 0.0414 in colour, 0.0410 in mono and at most 0.0424 in any row; the fist's, its `(`, 0.0306 in colour, 0.0307 in mono and at most 0.0313 in any row, under `?cvd=d`, revised before Stage 2, on 2026-11-26, at the user's request; the aim mark 0.0694 and the shot marks at most 0.0833 in every row), and so is every non-actor cell they cover or reveal (a surface, its brightest 0.0552 in colour, 0.0560 in mono and at most 0.0571 in any row; since before Stage 2, on 2026-11-28, at the user's request, a door cell, at most 0.0980, gap 10; the weapon; their own; empty). So none of them can make a gain-1 transition on any display at any N_thr, with no area or identity argument. `tests/typeset/shots.test.ts`, `aim.test.ts` and `weapon.test.ts` pin the bound; `tests/replay/flash-check.test.ts` runs the stress replay with its traces at 3840×2160, 7680×4320 and 15360×8640 at DPR 1 (N_thr 9, 3 and 1): PASS at gain 1, and FAIL with every shot cell a reverse-video `#`.
   - *The gap:* the headroom gain multiplies surface cells only, never the overlay. So where lit surfaces count as if they could reach white, a trace drawn over one and gone 4 ticks later swaps an amplified surface for a dim mark and back, a large change in each of its cells. On a phone or a desktop preset that takes hundreds or dozens of cells in a window; on a DPR-1 monitor whose N_thr is 3 or 1, a few cells are enough. There the traces worsen runs that already fail or warn: on the design's prototype, stress-arena at 7680×4320 went from FAIL 7 to 12 a second; at N_thr 1, stress-arena from FAIL 10 to 16, crowd-alert from FAIL 8 to 16, and weapon-switch from WARN 4 to as much as FAIL 11. The gate judges the headroom gain on the presets only, whose N_thr is 19 or more: there the stress replay's verdicts and maxima are unchanged.
   - *To close:* before any change that brightens surfaces (task 2.1's edges, 3.1's textures, a palette or light change), run the traces at the headroom gain on the DPR-1 monitors down to N_thr 1, and keep the gain-1 bound pinned.
   - *Hit first by:* task 2.1, then 3.1.
   - *The fist is under the same rule* (revised before Stage 2, on 2026-11-26, at the user's request). Its cells are at most 0.0313, so no fist cell, and no cell it covers or reveals, can make a gain-1 transition on any display at any N_thr. It moves inside a fixed footprint, the whole art at rest 1 row down, raised for its blow and dropped for its recoil, so the headroom gain never counts a strike either: the only footprint changes left are swaps, the rifle taking over the launcher among them, which the headroom-judged stress replay never makes (it selects no weapon). Sustained punching has its own in-place fixture (`tests/replay/flash-check.test.ts`): a 16-row figure struck every 20 ticks at 15360×8640 at DPR 1 (N_thr 1), in all 8 palette rows, with the identity rule on and off, PASSes with 0 transitions. Its control, the tint in hurt shade 0, WARNs at 6 a second: blows 20 ticks apart are 3 a second, an onset and an end each, so the control can reach 6 but never FAIL.
7. **A drop's far `$` is a real transition, bounded by count, not by the identity rule** (added 2026-11-26, when the kills' drops arrived before Stage 2 at the user's request).
   - *What is new:* a drop's `{` and `}` are at most 0.0920 and its `=` at most 0.0657, under `FLASH_DELTA`, but its far form `$` is 0.1301 to 0.1512, over it. So a far drop's appearance and its take are real transitions in its cell, and the form switch `$` to `{=}` moves the middle cell by at most 0.0855 and the side cells by at most 0.0920.
   - *The bound:* in place a drop cell rises once, when the drop appears (on the kill tick in the dying figure's holes, or as the figure leaves at M), and falls once, when it is taken. Drops stacked at one point share one look, and one step takes them all. So drops give a cell at most one flash a session; every other change of their cells is motion, which the identity rule is for. With drops drawn, `npm run flash` kept every verdict and maximum (against `e5a272e`; only `desktop-2560`'s advisory headroom transition count moved), and one DPR-1 count was re-pinned: the bright-shot control at 7680×4320 went from 12 to 11 a second, since a drop, an actor, hides the control's `#` in the shot cells it covers.
   - *The gap:* where the dying creature's size latch lags and a size epoch falls inside its dying hold, the epoch re-sizes the held figure, which then covers a drop cell that has shown since the kill tick; it shows again at M. That cell rises and falls twice in the session, the extra pair on epoch typesets, so the bound there rests on the size epochs' rate (at most 3 a second for the whole frame), not on the count.
   - *To close:* draw a drop only from its creature's M (prototyped: about +168 B and a Session dependency on the hit record), or latch the dying figure's size at the kill.
8. **The labels over the view are DOM, judged by area and rate, never by the checker** (added 2026-11-26, when the kill counter, the out-of-ammo signal and immortal mode's stats arrived before Stage 2 at the user's request).
   - *What they are:* `IMMORTAL` with its stats at the top right (`src/web/ui/immortal.ts`), `KILLS n` at the bottom left and the out-of-ammo signal stacked above it, left-aligned with it (`src/web/ui/status.ts`; at the bottom right until the map took that corner, revised before Stage 2, on 2026-11-28, at the user's request), page text over the canvas, so no cell, golden or checker run sees them. Their colours are neutral (`#ccc` and white on black, R = G = B), so none is red under any palette row or CVD simulation, and the frame border stays the only red cue at the view's edge.
   - *Area, per 10° window:* the bound is G176's single event, 21,824 CSS px² inside any 341 × 256 CSS px window, and `tests/gl/status.browser.test.ts` computes the labels' largest summed area in any such window exactly, over their boxes at every breakpoint (the plain sum of all three would overstate it: 24,405 CSS px² in Chromium and 24,994 in WebKit at `desktop-2560`, the control). Step by step, as measured since the map's change (revised before Stage 2, on 2026-11-28, at the user's request; WebKit's figures, the larger, from `tests/.out/status-geometry.webkit.json`): under 1600 CSS px wide every label is at most 12 px, and the worst window holds at most 6,282 CSS px², on the landscape phones (4,586 on the upright phones, 5,609 on a 9- or 10-row grid, 4,335 at 568 × 270); from 1600 px the labels are 16 px and the stats stop at 16 px, the worst 10,471 at `desktop-1920`; from 2400 px, where the signal is 20 px (12,008 at `desktop-2560` alone, in three lines), the worst is the stacked pair at the bottom left, 15,724 at `desktop-2560` and on every 20-px view 300 CSS px tall or more, since both of its boxes fit in one window: 72.0% of the bound. Under 300 CSS px tall the signal is one line, and 2560 × 262 and 3840 × 262 hold 13,605 (13,481 in Chromium). `IMMORTAL`'s box, at the top right, is over 1,300 px from both labels from 1600 px wide, so no window holds it with either. Before the map, with the signal at the bottom right beside the box, the worst was the box and the signal together: a stacked box with the three-line signal at most 9,271.4 + 12,008 = 21,279.4 CSS px² whatever the geometry, so at most 21,280 (the box 122.8 × 75.5 = 9,271.4; measured at most 19,190 at 2560 × 300), and under 300 CSS px tall the one-line pair at most 341 × (32 + 29) = 20,801, which 2560 × 262 and 3840 × 262 reached exactly in WebKit (20,526 in Chromium): 95.3% of the bound. Uncapped stats (20 px at a 1.5 line pitch) beside the signal put back at the bottom right, the pair the cap was made for, would make 23,258 at 2560 × 300, the test's second control.
   - *Rate:* a label's whole area appears or goes only on an edge-triggered event: Shift+I for the box, a dry spell's start and end for the signal (its refill turns OUT into LOW in place, so with fire held it never blinks off), never per frame. Between them only digits and words change, in at most two line boxes.
   - *The gap, accepted:* the labels' bound reserves nothing for the cells' own governed flashes in the same window. A box toggle that coincides with a governed light flash could exceed 21,824 together. That needs a key press to coincide with the flash, so it is accepted as the class the labels' design accepted, and named here.
   - *To close:* reserve part of the area for the labels in the governor's budget, or keep the labels out of any window the cells flash in.
9. **The map is flash-safe by a cap of its own, and the checker composites it** (added 2026-11-28, when the map in the view's lower-right corner arrived before Stage 2 at the user's request; origin R25).
   - *What it is:* a plate of font pixels the sink draws over both cell layers in its square, `src/core/render/map-plate.ts`; it turns and slides with the player and changes on every tick of a turn, by design.
   - *The construction, beside the overlay's per-cell bounds:* the checker's model of a covered cell is the mean of the plate's 72 font px over it in the frame's palette row (`luminanceAt`), so the bound is per cell, as the weapon's and the trace's are, but a sum rather than one glyph. The rim and the arrowhead never change and weigh 0; every other value weighs its colour's relative luminance in the brightest of the 8 rows, per mille, rounded up (`MAP_WEIGHTS`, pinned against the palette); after each raster a cell whose weights reach `BUDGET` (7,100: a mean of 0.0986) loses its wall and door pixels, then its marks' pixels in scan order. So no map cell can move by `FLASH_DELTA` at any rate, N_thr, palette row, level or crowd, and since the square is fixed per layout no cell switches between the plate and a lit surface, nor does the headroom gain ever apply to it. No area or identity argument is needed.
   - *The identity under the plate:* a covered cell keeps the identity of the scene cell under it (its entity and role when it is an actor or an outline, else 0), so a creature letter that turns into a warning there changes in place and counts: a warning toggling every 6 ticks for 2 s at N_thr 1 counts 20 large transitions under the map, as outside it (the identity 0 for every covered cell, the control, counts 0). A hitscan warning and a projectile head show through the map (`render/map-pierce.ts`), and a head's cell keeps its luminance (0.3333) and identity as with no map (the plate's luminance, 0.1099, without the head's row, the control). Since the plate cannot move a cell by the step, the identity never excuses a change of the plate.
   - *Measured:* a crowd of 30 within 2 cells and a door checkerboard stay under `BUDGET` in every cell at every size, 72 headings and all 8 rows (uncapped, their heaviest cells 0.1179 and 0.1116); the crowd under the map at N_thr 1 makes 0 transitions in all 8 rows, its white twin (every changing plate pixel white, no cap) FAILs in all 8. On the DPR-1 monitors (N_thr 9, 3 and 1) the map adds no transition to the stress, dry, crowd and turn replays, and their white twins FAIL at N_thr 1 (8 to 16 a second), so no pin moved. `npm run flash` with the checker compositing the map kept all 459 verdicts of the time (432 PASS, 27 WARN), every gain-1 run at 0 and the 17 controls' FAILs; six headroom runs grew calmer, and the headroom transitions over all runs fell 2.2%. On the committed replays the cap acts only on key-doors, on a plate cell that holds the `?` or the `&` door's sign, its bars and its closet's pickup, and drops only door bars and wall pixels there, at each map size the flash gate's presets give: on 25 ticks at the replays' header layout, `pixel4a-portrait`'s 108 px (13 of the 17 presets), and on the same 25 at 132 px (`iphone11-portrait`); on 31 at 120 px (the two `iphone11-landscape` presets); on 12 at 72 px (`a51-landscape`). It never acts on the 1366 × 216 stage's 36 px, and the heaviest cell it leaves is 0.0985 at each size it acts on.
   - *What it costs:* where the cap acts, a wall or a door's bar goes missing for a tick or more; a denser future level would see it drop walls, then marks, visibly. The fixtures show that degradation, and a playtest would see it first in the keys room.
10. **Door cells are under the flash step as drawn** (added 2026-11-28, when the doors, locked doors, switches and lifts arrived before Stage 2 at the user's request; origin R7).
   - *The bound, beside the weapon's and the trace's per-cell bounds:* every cell the door pass draws (`src/core/render/door-look.ts`) is under `FLASH_DELTA` in all 8 palette rows, by coverage × Y (`tests/palette/palette.test.ts`'s row model, its margins in `tests/.out/door-cells-report.txt`): the brightest is a locked door's `&` at keyC 0, 0.0980 in mono (0.0954 in colour); `?` at keyB 0 at most 0.0935 (under `?cvd=p`); `!` at keyA 3 0.0259; the posts `[ ]` at most 0.0418 (wood 3); `=` 0.0261, `_` 0.0131, `^` 0.0137 and `~` 0.0133. The key signs take shade 0 of keyB and keyC because only those keep `?` and `&` under the step (`?` at keyB 1 is 0.1006, the row model's control). So surfaces are at most 0.0571 and door cells 0.0980, and no change between door cells, surfaces, the weapon (0.0424) or the fist (0.0313) can span 0.1, at any area, rate or display: the weapon's argument (gap 6), not the identity rule's.
   - *`IN_PLACE_MAX` is the creature cells' margin:* `&`'s 0.0980 is over it (0.095) and under the step. The palette tests hold creature cells to `IN_PLACE_MAX`, because a creature cell changes in place at a hit's or a light step's rate; a door cell changes in place once per opening, and the checker computes coverage × Y in Float64 from the same 8-bit rows, with no rounding of its own, so the door cells are held to `FLASH_DELTA` itself, as the test beside the constant says.
   - *Measured:* `npm run flash` with the doors drawn kept every verdict, every gain-1 report and every strict report (459 runs: 432 PASS, 27 WARN; the 17 controls FAIL); only unjudged headroom figures moved, all for the better (lift-ride FAIL to PASS 15, WARN to PASS 15, FAIL to WARN 6; turn-sweep FAIL to WARN 3). The key-doors replay's own 51 runs PASS with 0 transitions.
   - *The DPR-1 monitors* (`tests/replay/flash-check.test.ts`, gain 1, N_thr 9, 3 and 1, the map included): door-use 0, 0 and 26 transitions, lift-ride 0, 0 and 11, key-doors 0, 0 and 64, every run PASS at 2 a second at most and no door cell moving by `FLASH_DELTA` in place. The counts are those of the same frames with the doors off but one: door-use at N_thr 1 has 26 against 25. On tick 238, at cell (0, 12) of the 102 × 28 grid that 15360 × 8640 solves to, the lift's top `~` (metal, 0.0077) replaces the wall's `%` (0.0183) and completes a fall of 0.103 from the 0.1111 extreme that a warning's edge mark `<` (marker white) left on that cell from tick 58; the wall alone falls only 0.093 and never completes it. The verdict and the maximum are the doors-off run's. It is pinned with that reason. The control, every door cell a reverse-video `#`, FAILs key-doors at all three monitors (12, 12 and 14 a second at N_thr 9, 3 and 1); door-use's only WARNs at N_thr 3 and 1, so the control runs on key-doors.

### Checklist

- **Changing the palette, the glyph ramps or the surface art:**
  - Re-derive `maxSurfaceLuminance` and `headroomGain`.
  - Rerun the `FLASH_LIGHT_DELTA` test in colour and mono.
  - If a surface can reach `FLASH_DELTA` at gain 1, build gap 4's rule first.
  - Re-check the shot traces at the headroom gain on DPR-1 monitors down to N_thr 1 (gap 6), and keep every overlay pass's cells under `FLASH_DELTA`.
  - Keep every door cell under `FLASH_DELTA` in all 8 rows, the key signs at the shades that keep them there (gap 10; since before Stage 2, 2026-11-28).
- **Changing the creature art, its colours or the hit cues** (since before Stage 2, 2026-11-24):
  - Keep every pose of a slot on one footprint and one letter cell, the bodies in the ink band, and the tint one shade at every light (`tests/art/creatures.test.ts` holds the art's rules and its cell bound in every palette row).
  - Rerun the in-place fixtures with `identity: 'none'`, from data and through the typesetter, and their controls (gap 1).
  - Keep the frame border on black pixels only, under `FLASH_DELTA` in every row (`tests/render/frame-border.test.ts`).
- **Changing the map's colours, marks, scale or cap** (since before Stage 2, 2026-11-28):
  - Keep `MAP_WEIGHTS` at or above every value's luminance in all 8 palette rows, and the cap after every raster (`tests/render/map-plate.test.ts`).
  - Rerun the crowd and checkerboard fixtures, the warning and head cases under the map, and the white-plate controls on the DPR-1 monitors (`tests/replay/flash-check.test.ts`).
  - Keep `MAP_PIERCE` the one table the shader, the mirror and the checker read.
- **Changing the lights, their reach or the light pass's rounding:**
  - Every dynamic light must go through the governor.
  - Extend the predicted-area property test, with `perCell` both ways.
  - Rerun the adversarial on/off test, and check that all 17 negative controls still FAIL.
- **Adding or changing a layout preset:**
  - Take its `dpr` from `docs/testing/device-matrix.md`.
  - A larger CSS cell lowers `N_THR_MIN`. That moves the governor's threshold, the strict area and the WARN_MAX bound, so check all three.
- **Changing the checker or the governor:**
  - Ship each counting change with a fixture that defeats its simplification, written red first.
  - Exclude nothing from scope without a named rule and fixtures both ways.
  - Keep `strict` advisory and keep the negative controls in the gate.
  - Read each run's maxPerSecond and its margin, not only the verdict.

## Verification

The last full verification ran at `c48b006`; HEAD `b3d0bf7` changes only the plan.
- **`npm run flash`**, run as the gate's `flash-check` step: WARN, exit 3, which the gate treats as a pass with a warning.
  - 357 runs (7 replays × 17 presets × 3 modes), with no FAIL.
  - All 17 negative controls FAILed, as they must.
  - Every WARN in the gate's list (capped at 10) is a stress-arena run.
- **`npm test`:** 105 files, 1,276 tests.

## Related Issues

- See also [moving-lift-floor-not-carrying-bodies-sim-20261116.md](./moving-lift-floor-not-carrying-bodies-sim-20261116.md). The root cause is different but the shape is the same: a check was green because it carried a workaround. There, a test synced `z` by hand; here, a rate gate and a surfaces-only gate. Task 1.8's own follow-up, `1edb522`, dropped the surfaces-only gate. As with the lift, an adversarial review caught the rate gate, and its fix, `021ca77`, removed it and added red fixtures in the hidden shape.
- **The same Stage 1 review found more gates that could not fail, or that measured the wrong thing:**
  - `3098eb1`: the CI gate job stayed green when the gate failed. GitHub's bash ran `gate:stage1 --json | tee gate.json` without `pipefail`.
  - `4c9b1f8`: a partial `--only` gate run reported the scriptable pass.
  - `23068d3`: `?perf=1` runs measured the debug HUD, which production does not run.
- **Plan:** [the staged plan](../../plans/2026-11-16-001-feat-glyph-typesetter-staged-plan.md):
  - "Flash safety (origin R14)" holds the checker's rules, the fixture table and the governor;
  - "Phase 1 status and follow-ups" holds the review fixes and the open flash items.
- **Agent guide:** [docs/agents.md](../../agents.md), "Flash safety (task 1.8)".
- **W3C:**
  - [Understanding SC 2.3.1: Three Flashes or Below Threshold](https://www.w3.org/WAI/WCAG22/Understanding/three-flashes-or-below-threshold.html);
  - [G176: Keeping the flashing area small enough](https://www.w3.org/WAI/WCAG22/Techniques/general/G176).
