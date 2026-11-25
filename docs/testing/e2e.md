# End-to-end tests and the e2e mutants

The e2e tests check every control the way a player uses it: real key presses on the built preview page, under its CSP, in Chromium and WebKit. They answer the user's "Check that controls work as intended, for this build tests" (plan, Phase 1 status, "Immortal mode, the weapon view, the aim mark and shot trace, and e2e control tests"). The browser tests (`tests/gl/*.browser.test.ts`) wire single modules on a test page; only these run the real `main.ts`, the bundle and its policy. How the hooks they read work is in `docs/agents.md`, "End-to-end tests (the built page)".

## Running them

Install the two engines once, as for the browser tests: `npx playwright install chromium webkit`.

| Command | What it runs |
|---|---|
| `npm run test:e2e` | every `tests/e2e/*.e2e.test.ts`, in the `e2e-chromium` project, then in `e2e-webkit` |
| `npm run test:e2e:chromium`, `npm run test:e2e:webkit` | one engine |
| `npm run test:e2e:chromium -- tests/e2e/weapon.e2e.test.ts` | one file |
| `npm run test:e2e:chromium -- tests/e2e/weapon.e2e.test.ts -t "<title>"` | one test, by its exact title |
| `npm run e2e:mutants` | the e2e mutants (below), in Chromium |

`npm test` never runs them, and `npm run test:browser` neither. The whole suite, both engines, takes about four minutes: 228 tests in 26 files locally, 146 s in Chromium and 107 s in WebKit with other work running (2026-11-25, after the two hit-cue files arrived; it was 214 tests in 22 files, 80 s and 88 s). Each project runs one file at a time.

**What a run does.** `tests/e2e/setup.ts`, the projects' `globalSetup`, builds the preview page into a fresh temporary directory (`tools/lib/preview-server.ts buildPreview`: `vite build --mode preview`, then the CSP stamp of `tools/csp.ts`, as `npm run build:preview` does; nothing is written into the repo). It serves that directory on 127.0.0.1 with the headers of `public/_headers` (`serveDir`), as the host does, and removes it afterwards. With `GLYPH_E2E_URL=<url>` it builds nothing and tests that URL instead: the mutant tool uses it, and so can you, for a preview build you serve yourself with its headers.

**Each test** (`tests/e2e/page.ts`) opens its own browser context and page at 1280x720 CSS px and dpr 1, with no `?layout=`, so the grid is the one the page measures. Each test but `frame-loop` (below) opens it on `?agent=1&lockstep=1` and steps it only through the agent's clock, mostly `advance(n, 'keys')`, which feeds the real keyboard into the ticks. Every test reads the page only through `__glyph.read()`, `frameText()`, `layout()` and the Session's getters. A Node twin, a Session on the page's level, seed 0 and layout stepped through the same intents, gives the expected state, hash and frames. After every test the page must have logged no CSP violation and no uncaught error, counted from before the boot.

**One test runs the real loop.** `frame-loop` opens the page without lockstep (`open({ lockstep: false })`, `?agent=1` alone), so from Start main.ts's own rAF loop runs the ticks, as in play, and the agent's clock runs none. `advance(n, 'keys')` shares the keyboard tick with that loop but not the loop's own flag that gives a frame's first tick the latched presses (`keyboardTick(i === 0)` in `frame()`), so only this test covers it. With real keys it waits on the page's state (`expect.poll` over `read()`, no sleeps): Shift+I turns immortal mode on and the `IMMORTAL` label and status line show it, 2 selects the launcher, and a tap of Space (down and up back to back) fires it. Its mutant, `frame-first`, turns that flag into `false`; the immortal check kills it in Chromium and WebKit, and the weapon check would too, while the tap alone might not (a frame can run between its keydown and keyup, and a held key fires on any tick).

## What they cover

| File | Controls |
|---|---|
| `boot` | the page boots under its CSP (a planted blocked image is caught), reading never steps it, and the strip's player keys are the dialog's, `Shift+I immortal` among them, in `start` and `paused` |
| `start` | Enter and Space on the focused button and with the dialog blurred, a real click; the first tick is idle; KeyQ does nothing |
| `pause` | Esc; held keys released and latched ones kept; nothing latches while paused; the resume drops it all; Space, Enter and NumpadEnter resume; Shift+Esc and a repeat do not pause |
| `move`, `chords` | W, S, A, D, the arrows; W+D, W+Up, W+Left+Space, the five-key tick; W+S, A+D and Left+Right, which cancel |
| `fire-use` | Space's shots, the hit on gunner 1, a wall shot, frame by frame; E at the mech-room door |
| `weapon` | 1 and 2; the launcher's art; the rifle lowered after a launcher shot, rising, and firing 40 ticks after it (the shared cooldown); each weapon's pixels on screen against the CPU mirror of the twin's frame |
| `immortal` | Shift+I, the `IMMORTAL` label and its status line, one DOM write per toggle; plain I, Ctrl+Shift+I and a repeat do nothing |
| `death` | the at-rest rifle and the aim mark stay after the player dies, behind the pause dialog and after the resume |
| `copy` | Shift+C writes the frame text; a rejected write opens the fallback, whose Escape closes only it |
| `frame-loop` | without lockstep, the page's own rAF loop: Shift+I and its label, 2 and a tap of Space, each taken by a frame's first tick |
| `hurt-border` | the frame border on a player hit (revised before Stage 2, on 2026-11-24, at the user's request): idle, black through tick 15, red from gunner 1's hit on tick 16, black again on tick 32, `BORDER_TICKS` after it; with immortal mode on, the same hit lowers nothing and the band is red; paused on tick 20, the band stays red under the dialog's backdrop, unchanged across 10 screenshots, and resumed the count runs on; dead on tick 683, the killing hit's band ends 16 ticks later and no later tick turns it red |
| `hurt-creature` | a creature hit turns red (revised before Stage 2, on 2026-11-24, at the user's request): ArrowLeft for 7 ticks and a tap of Space hit gunner 1 on tick 8; it is red for `HURT_TICKS` ticks, in its attack pose while it winds up, then its pain pose, its warning letter in a hit warning's ink, its body's pixels on screen at least 30 redder (R − G) than on tick 7, and back on tick 20; Space held kills it on tick 26, and it stays drawn red and in pain in tick 25's cells, those of its last live typeset, on every typeset before M (40), and is gone from M; in mono (`?mono=1`) the hit darkens its body to the tint's grey and its warning's ink to a hit warning's grey |

In every test the aim mark is checked at every step (in `start`, `paused` and after every advance), and after every keyboard tick that fires, the next frame must hold that shot: a rifle trace from the muzzle cell up, or the launcher's streak to its shell.

**The hit cues' checks** compare the screen with the CPU mirror of the twin's frame (`render/frag-mirror.ts`), as the weapon's do. `hurt-border` screenshots four strips along the canvas's edges: every pixel the page's UI does not cover must match the mirror's frame drawn with the border off, black and ink alike, while the border is off; while it shows, the band's black pixels read red (R ≥ 90, R − G ≥ 40, R − B ≥ 40), its ink pixels keep their ink, and nothing outside the band and the letterbox changes. The ticks that must show it come from the idle stream's own hits, a Node Session's `state().hits` and health drops, not from the hit record, and the Look's `hurtBorder` is read through the hook's Session getter. `hurt-creature` finds the creature's cells through the frame's entity plane and its ink pixels through the mirror's mapping of the twin's frame.

**The one CSP violation a test may log: a WebKit screenshot's.** Playwright's `page.screenshot` appends `<style>body {}</style>` to the page in WebKit, then removes it, to sync the page's animations before it captures (its `inPagePrepareForScreenshots`, whatever the screenshot's options). The page's CSP admits only hashed styles, so WebKit logs one `style-src-elem` violation of an inline style for each screenshot: Playwright's, not the page's, and Chromium logs none. The weapon test's on-screen check needs the screenshot (it compares the composited pixels, not the canvas), so `inkAt` in `tests/e2e/page.ts` vouches for exactly that one: after each WebKit screenshot it waits for the log to gain exactly `{ directive: 'style-src-elem', blocked: 'inline', sample: '' }`, one entry, and allows only it. Any other violation, or a second one, still fails the test in the check after it, so the allowance cannot hide a violation of the page's own.

**Every test fails when its control is broken.** Each binding's case also runs with KeyQ, which no rule binds (the idle twin, and its effect fails), and under a key-eater: a capture listener added before the page's own that stops the key's events, so its positive assertion fails. A control case that passes is a broken test.

## The e2e mutants

`npm run e2e:mutants` (`tools/e2e-mutants.ts`) breaks the code itself, one exact string at a time: 34 mutants, from a swapped binding and the Shift+I rule to the immortal guard, the keyboard tick and frame()'s first-tick flag, the pause gate, the dialog's click, the copy key, the launcher's art, the rifle's lowering, the shot record, the weapon and the aim mark when dead, the wall walk, the aim pass and the `IMMORTAL` label.

The last nine (revised before Stage 2, on 2026-11-24, at the user's request) break the two hit cues, and each of the seven hit-cue tests catches one at least:

| Mutant | What it breaks | The test that kills it |
|---|---|---|
| `border-off`, `border-on` | `Session.hurtBorder` returns false, or true | `hurt-border`'s idle test; its dead test, whose border never ends |
| `border-unset` | main.ts's uploadCurrent sets the renderer's border to false | `hurt-border`'s paused test: no red under the backdrop |
| `band-over-ink` | in `web/gl/shader.ts`, ink keeps the band's ground inside the band while it shows (`!reverse` alone would blank every glyph, not paint the band over ink) | `hurt-border`'s idle test: the band covers glyphs |
| `no-hurt` | `damagePlayer` never counts a landed hit | `hurt-border`'s idle test |
| `immortal-unhurt` | it counts one only outside immortal mode | `hurt-border`'s immortal test: the hit lands, and the border must show |
| `no-hits` | `tick()` never records the hits | `hurt-creature`'s mono test, which checks the screen's dimming before the twin's frame |
| `tint-species` | a hit creature drawn in its species' colour | `hurt-creature`'s colour test |
| `no-dying` | the actor pass skips the dying rows | `hurt-creature`'s kill test |

- For each, a transform plugin builds a preview of its own with the string replaced. The build fails unless the string occurs exactly once in its module and the module is in the bundle, so a mutant whose code has moved is never a silent no-op.
- The tool serves that build and runs the one e2e test named for the mutant, by its file and exact title, with `GLYPH_E2E_URL`. That test must fail.
- First the unmutated baseline must pass every named test, and each title must select exactly one test.
- Options: `-- --only id,id` runs some mutants; `-- --engine webkit` runs them in WebKit; `-- --json` prints one JSON line per mutant and a summary.
- Exit codes: 0 when the baseline passed and every mutant was killed; 1 when a mutant survived or the baseline failed; 2 for a usage error, a failed build, or a test that did not run as named.
- About three minutes in Chromium locally (169 s for the 34, the baseline's 23 named tests taking 72 s of it) and two in WebKit (118 s), with other work running (2026-11-25). `tests/tools/e2e-mutants.test.ts`, in `npm test`, checks every find string against its module without building.

**Adding one:** an entry in `MUTANTS` with its module, its exact `find` and `replace`, what it `breaks`, and the test that must catch it (`T`, its file and exact title). If no test fails, the e2e test is missing an assertion: add it to the test, not a weaker mutant.

## In CI

The chromium job runs `npm run test:e2e:chromium` right after its browser tests, then `npm run e2e:mutants -- --json`; the webkit job runs `npm run test:e2e:webkit` after its own (`tests/build/ci-workflow.test.ts` requires the three steps). Firefox is in neither, so Shift+I, the weapon, the aim mark and the trace are checked there by hand (`docs/testing/device-matrix.md`, "Firefox by hand").

## When one fails

- The message names the step, and the twin comparison prints both values. A frame mismatch compares `frameText()` with the twin's frame text.
- A test that times out waiting for the page usually means the build or the page's boot failed: run `npm run build:preview` and look for its error, and read the uncaught page errors the test reports.
- On a loaded machine a test can hit its 60 s timeout; rerun that file alone before treating it as a failure.
- The tests are typechecked by `tsconfig.tests-e2e.json` (DOM and Node types), apart from the other tests.
