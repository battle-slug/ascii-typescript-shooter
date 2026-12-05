# Device matrix

The reference devices, what each one is for, and the numbers task 0.11 must log. How to run on them is in [device-protocol.md](device-protocol.md). How to reach them over HTTPS is in [preview-deploy.md](preview-deploy.md).

## Devices

| Device | Role | Browser | DPR | Perf profile | Font acceptance distance | Playtests |
|---|---|---|---|---|---|---|
| iPhone 11 or SE 2020 | **Binding device** for legibility (portrait); mid tier | Safari (current iOS), Web Inspector from a Mac | 2 | `mid` (tier 60) | 40 cm, taped | yes, binding |
| Pixel 4a, or Galaxy A51 | Mid tier, 3× scale | Chrome (current) | 2.75 / 2.625 (scale 3 by the solver) | `mid` (tier 60) | 30 cm | yes |
| Moto G7 Play, or Galaxy A10 (used) | **Floor** performance device | Chrome (current) | 2 | `floor` (`?tier=30`) | 40 cm, taped | optional |
| Desktop: 1366×768, 1920×1080, 2560×1440 | Desktop layouts, keyboard only | Chrome, Firefox, Safari | 1–2 | none (no desktop gate) | none | yes (desktop block) |

The exact floor device is chosen in task 0.11. Whichever is chosen, record its model and OS here.

**Keyboard only, on every device** (origin R22's stand-in until #4's controls land): a phone needs a paired hardware keyboard (Bluetooth or USB) to play. The start and pause dialog's button also takes a tap or a click. The keys are listed on the dialog and in the key legend strip below the 3D view.

## Expected grids

From `solveLayout` on the `LAYOUT_PRESETS` sizes (device px, before HUD, deck, key legend and browser chrome). `tests/layout/solve.test.ts` holds the same table. On a device, the solver's `(s, cols, rows)` for the **logged** size must equal the formula (Phase 0 exit criterion). The logged size is the stage's, smaller than these because of browser chrome and the key legend strip below the stage. Production's strip costs the grid at most 3 rows on every preset. The week-one log below runs a preview build, because the stage's `data-layout` readout, which gives the logged device px and the shown grid, is dev and preview only. A preview build's strip also lists the dev keys. In the log's run it costs at most 5 rows on every preset, and at each portrait phone preset's size 1 or 2 more than production's (`tests/gl/legend.browser.test.ts`). So the logged grid is smaller than production's would be on the same screen. The solver check is unaffected, since it compares the solver with the page on the same logged size.

| Preset | Device px | s | cols × rows |
|---|---|---|---|
| `iphone11-portrait` | 828×1792 | 2 | 69 × 74 |
| `iphone11-landscape` | 1792×828 | 2 | 149 × 34 |
| `iphone11-landscape-safe` | 1600×828 | 2 | 133 × 34 |
| `iphonese2-portrait` | 750×1334 | 2 | 62 × 55 |
| `iphonese2-landscape` | 1334×750 | 2 | 111 × 31 |
| `pixel4a-portrait` | 1080×2340 | 3 | 60 × 65 |
| `pixel4a-landscape` | 2340×1080 | 3 | 130 × 30 |
| `a51-portrait` | 1080×2400 | 3 | 60 × 66 |
| `a51-landscape` | 2400×1080 | 4 | 100 × 22 |
| `a51-landscape-nav` | 2399×1080 | 3 | 133 × 30 |
| `motog7play-portrait` | 720×1512 | 2 | 60 × 63 |
| `motog7play-landscape` | 1512×720 | 2 | 126 × 30 |
| `a10-portrait` | 720×1520 | 2 | 60 × 63 |
| `a10-landscape` | 1520×720 | 2 | 126 × 30 |
| `desktop-1366` | 1366×768 | 2 | 113 × 32 |
| `desktop-1920` | 1920×1080 | 3 | 106 × 30 |
| `desktop-2560` | 2560×1440 | 4 | 106 × 30 |

## Legibility at the reference distances

Spleen 6x12: cap height 8 px, x-height 6 px, 1-px stroke. From the plan's legibility budget:

| Device (scale) | 1 font px | Cap @30/40 cm | x-height @30/40 cm |
|---|---|---|---|
| iPhone 11 / SE 2020 (2×, 326 ppi) | 0.156 mm | 14.3′ / 10.7′ | 10.7′ / 8.0′ |
| Pixel 4a (3×, 443 ppi) | 0.172 mm | 15.8′ / 11.8′ | 11.8′ / 8.9′ |
| Galaxy A51 (3×, ~405 ppi) | 0.188 mm | 17.2′ / 12.9′ | 12.9′ / 9.7′ |
| Moto G7 Play (2×, ~294 ppi) | 0.173 mm | 15.8′ / 11.9′ | 11.9′ / 8.9′ |

The iPhone in portrait at 40 cm has the smallest glyphs, which is why it binds.

## Week-one log (task 0.11, to fill in on the devices)

One row per device and orientation. "Solver" is `solveLayout` on the logged device-pixel size; it must match what the page shows.

| Device | Orientation | OS / browser | DPR | `innerWidth` × `innerHeight` | device px (logged) | Solver `(s, cols, rows)` | Shown grid | Match |
|---|---|---|---|---|---|---|---|---|
| | portrait | | | | | | | |
| | landscape | | | | | | | |

Floor device calibration (plan: Performance, closure rule):

| Measurement | Portrait | Landscape | Notes |
|---|---|---|---|
| Burst: ns/sample, 0 lights | | | 50 frames per task, 20 repeats |
| Burst: ns/sample, 4 lights | | | > 1.5× the 0-light case → per-cell light becomes the floor default |
| Burst: ns/cell, 0 lights | | | |
| Burst: ns/cell, 4 lights | | | |
| Floor total incl. reserve (worst-case counts) | | | > 22 ms → Stage 1 waits for a caster change |
| `timerGranularityMs` | | | from the run header |
| `crossOriginIsolated` | | | preview deploy vs `localhost` |
| Upload p99, one texture per layer | | | contingency trigger |
| Integer textures work | | | contingency trigger (else RGBA8 UNORM path) |
| `MAX_TEXTURE_SIZE` | | | |
| Fullscreen fill time | | | contingency trigger (half-resolution mode) |
| `R_device` for `bench.ts` | | | device ns ÷ Node ns on the same replay |
| WebKit: `keydown` grants clipboard activation | | | iPhone |
| ~~iOS Safari: the 20 px edge-swipe guard holds~~ | | | removed with touch input (before Stage 2) |
| A paired keyboard drives every key on the legend | | | each phone; the bindings read `KeyboardEvent.code` |

## Firefox by hand: the start and pause dialog

Browser CI runs Chromium and WebKit only, where `tests/gl/dialog.browser.test.ts` presses the dialog's keys for real. In Firefox they are checked by hand, before each stage gate and after any change to `src/web/ui/dialog.ts` or `src/core/input/dialog.ts`. Any build on the desktop will do: the top line at the view's top left shows the ammo (`AM`) in every build (revised before Stage 2, on 2026-12-04, at the user's request: this asked for a dev or preview build, whose debug readout showed it).

- [ ] The page opens on the start dialog (title `glyph`, the key list, Start), and nothing moves behind it. Esc does nothing, and Tab or Shift+Tab never moves the focus off Start.
- [ ] Enter starts the game. Reload: Space starts it without firing (`AM` does not drop). Reload: a click on Start starts it.
- [ ] While playing, Esc opens the dialog as `Paused`. Esc, Enter, Space and a click on Resume each resume the game.
- [ ] Switching to another window pauses the game, and it stays paused when you come back.
- [ ] With the copy fallback open (on a page with no Clipboard API: docs/testing/copy-as-text.md), switching to another window and back leaves the text box on top, its text still selected; Escape closes it, and the game stays paused under the `Paused` dialog.
- [ ] With the dialog up, Shift+C copies the frame behind it (the copy message appears at the top).

## Firefox by hand: immortal mode, the weapon, the aim mark, the trace and the hit cues

Browser and e2e CI run Chromium and WebKit only (`tests/e2e/`, `docs/testing/e2e.md`). In Firefox these are checked by hand, before each stage gate and after any change to `src/core/input/controls.ts`, `src/web/ui/immortal.ts` or the overlay passes (`src/core/typeset/weapon.ts`, `aim.ts`, `shots.ts`). Any build on the desktop, as above.

- [ ] Shift+I while playing shows `IMMORTAL` at the top right of the 3D view, clear of the top line at the top left (revised before Stage 2, on 2026-12-04, at the user's request: it was the debug readout); Shift+I again hides it. Plain I does nothing, and Ctrl+Shift+I opens the browser's DevTools, not the mode. Behind the pause dialog Shift+I does nothing.
- [ ] With immortal mode on, the lit-room gunner's shots land and the top line's `HP` stays put while the box's `HP` falls by 6 at its hit; with it off, the next hit lowers the line's.
- [ ] Immortal mode's stats (revised before Stage 2, on 2026-11-26, at the user's request): the box holds three lines (`IMMORTAL`, `HITS n`, `HP n`), one line in a window under 300 px tall; `HP -n` shows in the same grey below 0; the box stays clear of the top line; Shift+I hides it. A health pack walked over in immortal mode stays on the floor and is taken at the switch-off (the playtest protocol's route: a hit, Shift+I, key1, the `!` door, the pack, Shift+I).
- [ ] The rifle is at the bottom centre from the first frame, behind the start dialog too. 2 shows the launcher on the next frame, and 1 the rifle again.
- [ ] Each Space press kicks the weapon once; after a launcher shot, 1 shows the rifle lowered, rising to rest, and held Space fires it only once it is at rest.
- [ ] The aim mark's two cells sit either side of the view's centre on every frame, playing, paused, behind the dialog and after the player dies, and a creature's body passing behind them never hides them (a creature's letter, a projectile or a pickup on a mark cell still shows there).
- [ ] Every Space press that fires shows a trace from the weapon's top towards where the shot went, then a small impact mark at a wall or beside the creature hit (a far shot, with no hit or wall within 40 cells, fades out and leaves none); a launcher shot shows a streak to its shell all through its flight.
- [ ] Shift+C copies a frame holding the weapon and the aim mark.

Revised before Stage 2, on 2026-11-24, at the user's request: the creatures' art and the two hit cues, also checked in Firefox by hand, and after any change to `src/core/typeset/actor-pass.ts`, `src/core/render/hit-record.ts`, `src/web/gl/shader.ts` or `src/web/gl/renderer.ts`:

- [ ] Walking up to the lit-room gunner, it grows from its letter alone into a figure with a head (its letter), arms and legs, and its legs alternate while it walks.
- [ ] A rifle hit turns the creature red for a moment, in its pain pose, near and far (a far one's letter turns red); a launcher kill stays where it fell, red, for a moment, then vanishes.
- [ ] With immortal mode on, each hit the player takes turns the black edge of the view and the margins dark red for a moment, never over a glyph; the top line's `HP` stays put, and the line stays grey where the red band runs under it.

Revised before Stage 2, on 2026-11-26, at the user's request: ammo's look, the drops, the out-of-ammo signal, the switch, the refill, the fist and the kill counter, also checked in Firefox by hand, and after any change to `src/web/ui/status.ts`, `src/core/input/status.ts`, `src/core/sim/actors.ts` or `src/core/typeset/weapon.ts`:

- [ ] `KILLS 0` shows at the bottom left from the first frame, behind the start dialog too, and counts each kill.
- [ ] With immortal mode on, held Space with the rifle runs the ammo down: `LOW AMMO` / `2 needs 5` at 5 rounds, then `OUT OF AMMO` / `+5 in 5s` / `3 fist`, stacked above `KILLS n` at the bottom left and left-aligned with it (revised before Stage 2, on 2026-11-28, at the user's request: it was at the bottom right, where the map is now), counting down a second at a time; 5 s later the 5 rounds turn it to `LOW AMMO` in place, never hidden in between. 2 does nothing then.
- [ ] 3 shows the fist resting one row low; Space strikes, the fist rising and falling back inside its place, and two blows kill a gunner within reach, whose 10 rounds lie where it fell as `{=}` (or `$` far off) and are taken by walking onto them.
- [ ] The level's ammo pickup draws `{=}` near, health and armor `{+}`.

Revised before Stage 2, on 2026-11-26, at the user's request: the keyboard turns and strafes slower without Shift, and Shift held gives the full rates, also checked in Firefox by hand, and after any change to `src/web/input/devices.ts` (the other browsers and the devices are in the next section):

- [ ] Firefox by hand, both rates: Left held turns slowly, starting fine and speeding up; with Shift held it turns at the full rate at once, and A or D strafe half as far without Shift. W, S, Up and Down move the same with Shift and without.

Revised before Stage 2, on 2026-11-28, at the user's request: the map in the view's lower-right corner and the doors drawn apart from their walls, also checked in Firefox by hand, and after any change to `src/core/render/map-*.ts`, `src/core/render/door-look.ts`, `src/web/gl/shader.ts`, `src/web/gl/renderer.ts` or `src/web/ui/status.ts`:

- [ ] The map, round, at the lower right of the view, turns as Left and Right turn the view, slowly and with Shift, its white arrowhead fixed at the centre pointing up, and slides as W walks; walking from the lit room into the corridor changes the rooms it draws.
- [ ] On it: a shut door's brown block (the mech-room door, before it is first opened), a locked door's sign between two bars in its key's colour (the keys room, before that door is opened), each enemy a dot that goes at its kill, and each key's sign that goes when the key is taken. An opened door is a gap for the rest of the session (revised before Stage 2, on 2026-12-03, at the user's request: a door, once opened, stays open).
- [ ] Behind the pause dialog the map is dimmed with the view, and Shift+C's copied text holds no map: in its corner the copy holds the 3D view's cells.
- [ ] The doors on the wall: the mech-room door from the corridor a field of `=` framed by `[ ]`, with no lintel on that side, the keys room's three a framed field each of `&`, `?` and `!` from left to right facing south, each in its key's colour; E at the mech-room door opens it, the leaf rising out of the view while the frame stays, and it stays open: from the mech room its frame and a `_` lintel stand round the open gap (revised before Stage 2, on 2026-12-03, at the user's request: a door, once opened, stays open for the session, so the mech-room door's shut face shows only from the corridor, before its first opening or after a reload, as only that door leads into the mech room); the switch's face `^` and the lift's `~`.

Note the Firefox version and the OS in the stage gate notes.

## Every phone: the map

Revised before Stage 2, on 2026-11-28, at the user's request (origin R25). Browser and e2e CI draw the map in Chromium and WebKit on a desktop page, so on each phone in the matrix, with its paired keyboard, upright and sideways, through the preview deploy ([preview-deploy.md](preview-deploy.md)):

- [ ] The map is round, at the lower right of the view, above the key strip and right of the gun, clear of the rounded corners, the notch and the home indicator; on the iPhone sideways, inside the safe area too.
- [ ] The arrowhead stays put while ArrowLeft and ArrowRight turn the view, slowly and with Shift; walking slides the map; rotating the phone moves the map to the new corner on the next frame.
- [ ] At arm's length the enemy dots and the pickup marks are seen at all (the playtest protocol's map items judge them).
- [ ] The out-of-ammo signal, when it shows, sits at the bottom left above `KILLS n`, clear of the map and the gun.

## Firefox by hand: the dead card and Play again

Revised before Stage 2, on 2026-12-03, at the user's request: the friend's report, "My friend says the game freezes at certain point: the enemies don't advance, the player doesn't move.", was a death that nothing on screen showed; the user answered "ok" to the dead card, its keys, the `HP n AR n` counter and Play again in the page (the counter is the top line since 2026-12-04, `HP h AR a AM m Wn K123`: revised before Stage 2, on 2026-12-04, at the user's request). Browser and e2e CI run Chromium and WebKit only (`tests/gl/restart.browser.test.ts`, `tests/e2e/restart.e2e.test.ts`); in Firefox, on the production build, by hand, before each stage gate and after any change to the dialog, the top line or `main.ts`'s restart:

- [ ] Idle from Start, without Shift+I: the top line, `HP 100 AR 0 AM 50 W1 K---` at the view's top left, falls with the hits, and the card (`You died`, the line, the keys, `Press Enter, or click Play again.`, the focused `Play again` button) opens about 11 s in, over the frame of the death, with `HP 0 AR 0 AM 50 W1 K---` on the top line.
- [ ] On the card, Space and Esc do nothing, held or tapped; releasing Space over the focused button does not play again (Firefox may activate a focused button on Space's keyup).
- [ ] Enter plays again at once, with no start dialog: `HP 100 AR 0 AM 50 W1 K---`, `KILLS 0`, the creatures at their spawn points, the mech-room door shut again after it was opened.
- [ ] After a second death, a click on Play again does the same.
- [ ] The top line (revised before Stage 2, on 2026-12-04, at the user's request) is one line, grey on black in a grey border, in a window 1366 px wide and in one 1920 px wide: each rifle shot lowers `AM` by 1, 1 to 4 show `W1` to `W4`, key 2 taken shows `K-2-`, and E at the `?` door shows `K---` on the frame the door starts to rise.

## Firefox by hand: the bomb and its BOOM balloon

Revised before Stage 2, on 2026-12-03, at the user's request: "Design explosive weapon, when thrown it explodes when hits the floor, and then it draws a baloon saying BOOM, and all creatures are wiped in a reasonable distance"; the user answered "ok" to every recommendation of the preview (the requirements, R22's eleventh revision). Browser and e2e CI run Chromium and WebKit only, so in Firefox by hand, before each stage gate and after any change to `src/core/render/boom-look.ts`, `src/core/art/balloon.ts`, `src/core/sim/actors.ts` or `src/core/input/controls.ts`:

- [ ] The strip and the start dialog list `4 bomb` right after `3 fist`; 4 shows the bomb in the hand, resting one row low, and Space throws it, the hand swinging as the fist's blow, 20 rounds gone.
- [ ] Thrown from the start without turning, the bomb bursts on the floor about 8 cells ahead: the lit room's gunner and spitter turn red and die, `KILLS 2`, and a balloon saying BOOM, white edges and an orange word, stands over the burst for about a second, then is gone; no flash, no light, no shake.
- [ ] Walked into a wall and thrown at it, the balloon stands whole at the top centre for a second, and the player's `HP` does not fall from the burst.
- [ ] After two throws from the start's 50 rounds the rifle is back in hand with 10, and 4 does nothing.

## Every browser and device: the two keyboard rates and Shift

Revised before Stage 2, on 2026-11-26, at the user's request: the keyboard turns and strafes slower without Shift, and Shift held gives the full rates. Browser and e2e CI press Shift only in Chromium and WebKit, with Playwright's synthetic key presses, which pass through no OS and no hardware keyboard, so what an OS, a browser or a keyboard does with Shift is checked by hand on each browser and device named below, before each stage gate and after any change to `src/core/input/controls.ts` or `src/web/input/devices.ts`. Use a dev or preview build: on the desktop as above, and on a phone or a tablet through the preview deploy ([preview-deploy.md](preview-deploy.md)) with a hardware keyboard.

- [ ] Shift+Esc while playing pauses, in Chrome on Windows, Linux and ChromeOS and in Firefox on every desktop. Record whether the browser's own task manager (Chrome's window, Firefox's about:processes tab) also opens: expected not, since the page takes the key during play. This record confirms or corrects what the docs say is expected.
- [ ] Windows: five Shift presses (Sticky Keys) and the right Shift held 8 s (Filter Keys) pause the game through the OS question and resume cleanly; record which answer Space gives while the question has focus. With Filter Keys on, record whether a 50 ms tap of Left still turns (expected: ignored), then turn it off again (Settings, Accessibility, Keyboard). With Sticky Keys on, a latched Shift then Left turns fast.
- [ ] Every desktop browser: both Shift keys held, then one released: at most a brief slow-down. The turn is slow until the next key event that reports Shift (a key press, or a held key's auto-repeat a few hundredths of a second later); with both released it is slow at once.
- [ ] Linux, X11 and Wayland, Chrome and Firefox: hold ArrowLeft, press Shift: the turn speeds up at once; release it: the turn slows at once. The release checks the platform, not the page, which clears the fast rates on a Shift key's own keyup whatever it reports; the press checks the keydown direction, which has no such guard.
- [ ] Tablets with a hardware keyboard (iPadOS Safari, Android Chrome): Shift held then Left turns fast; Shift pressed and released mid-turn speeds up and slows at once; Shift+I toggles once; Esc with Shift pauses.
- [ ] macOS: a Shift released while Cmd is held does not leave the turn fast.
- [ ] Every device: the slow turn shows no stepping (origin R12), and Shift with two or three other keys reaches the game (keyboard ghosting).

Note each browser's version, the OS and the keyboard in the stage gate notes.
