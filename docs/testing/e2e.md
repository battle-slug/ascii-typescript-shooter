# End-to-end tests and the e2e mutants

The e2e tests check every control the way a player uses it: real key presses on the built preview page, under its CSP, in Chromium and WebKit, and on the production page players get (revised before Stage 2, on 2026-11-26, at the user's request: `prod`, below). They answer the user's "Check that controls work as intended, for this build tests" (plan, Phase 1 status, "Immortal mode, the weapon view, the aim mark and shot trace, and e2e control tests"). The browser tests (`tests/gl/*.browser.test.ts`) wire single modules on a test page; only these run the real `main.ts`, the bundle and its policy. How the hooks they read work is in `docs/agents.md`, "End-to-end tests (the built page)".

## Running them

Install the two engines once, as for the browser tests: `npx playwright install chromium webkit`.

| Command | What it runs |
|---|---|
| `npm run test:e2e` | every `tests/e2e/*.e2e.test.ts`, in the `e2e-chromium` project, then in `e2e-webkit` |
| `npm run test:e2e:chromium`, `npm run test:e2e:webkit` | one engine |
| `npm run test:e2e:chromium -- tests/e2e/weapon.e2e.test.ts` | one file |
| `npm run test:e2e:chromium -- tests/e2e/weapon.e2e.test.ts -t "<title>"` | one test, by its exact title |
| `npm run e2e:mutants` | the e2e mutants (below), in Chromium |

`npm test` never runs them, and `npm run test:browser` neither. The whole suite, both engines, takes about seven and a half minutes: 386 tests in 46 files, 456 s with other work running (revised before Stage 2, on 2026-12-03, at the user's request, after the bomb's cases arrived; 362 tests in 42 files, 440 s, after the cases of the doors' rule arrived: a door, once opened, stays open, and a locked door's use takes its key; it was 348 tests in 42 files, 375 s, on 2026-11-28, after the map's and the doors' files, 316 tests in 38 files on 2026-11-26, 228 in 26 on 2026-11-25, and 214 in 22 before the hit cues). Each project runs one file at a time.

**What a run does.** `tests/e2e/setup.ts`, the projects' `globalSetup`, builds the preview page and the production page, each into a fresh temporary directory (`tools/lib/preview-server.ts buildPage`: `vite build --mode preview` or `vite build`, then the CSP stamp of `tools/csp.ts`, as `npm run build:preview` and `npm run build` do; nothing is written into the repo; revised before Stage 2, on 2026-11-26, at the user's request). It serves each on 127.0.0.1 with the headers of `public/_headers` (`serveDir`), as the host does, provides their URLs to the tests (`e2eUrl`, `e2eProdUrl`), and removes both afterwards. With `GLYPH_E2E_URL=<url>` and `GLYPH_E2E_PROD_URL=<url>` it builds nothing and tests those URLs instead, '' for one not given: the mutant tool uses them, giving the mutated build of the one page a mutant breaks, or the baseline's both. So can you, for builds you serve yourself with their headers; but give both, since `prod`'s tests fail on an empty production URL (with `GLYPH_E2E_URL` alone, its failures blame the mutant tool, `tests/e2e/page.ts`).

**Each test** (`tests/e2e/page.ts`) opens its own browser context and page at 1280x720 CSS px and dpr 1, with no `?layout=`, so the grid is the one the page measures: 106x28 at scale 2 on the preview page, its map 8 rows by 16 columns from row 20 at column 90, and 106x29 on the production page, its map from row 21 (revised before Stage 2, on 2026-11-28, at the user's request). Each test but those of `frame-loop`, `prod` and `rates`' two real-loop tests (below) opens it on `?agent=1&lockstep=1` and steps it only through the agent's clock, mostly `advance(n, 'keys')`, which feeds the real keyboard into the ticks. `openProduction()` (revised before Stage 2, on 2026-11-26, at the user's request) opens the production build the same way; it has no dev tools, so no `window.__glyph` and no lockstep clock, and main.ts's own rAF loop runs the ticks from Start. A `prod` test reads only the DOM and the clipboard (copy as text, Shift+C), with real keys, and waits on the DOM, never a sleep. `openProduction({ pump: true })` adds a frame pump to the page's init scripts: its `requestAnimationFrame` only queues a callback, and `pump(n)` runs the queued callbacks n times, each frame 1000/60 ms of the page's time after the one before, so main.ts's own `frame()`, `pace()` and keyboard tick run one 60 Hz tick a frame, which a Node twin can match exactly. The key-eater's keyup-only form, `eatUp`, stops a key's keyup alone, so the key goes up where the page never sees it, as a Shift keyup lost to the OS or another window. Every test reads the page only through `__glyph.read()`, `frameText()`, `layout()` and the Session's getters. A Node twin, a Session on the page's level, seed 0 and layout stepped through the same intents, gives the expected state, hash and frames. After every test the page must have logged no CSP violation and no uncaught error, counted from before the boot.

**Some tests run the real loop.** `frame-loop` opens the page without lockstep (`open({ lockstep: false })`, `?agent=1` alone), so from Start main.ts's own rAF loop runs the ticks, as in play, and the agent's clock runs none; `rates`' two real-loop tests do the same, and `prod` runs the production page's own loop (above). `advance(n, 'keys')` shares the keyboard tick with that loop but not the loop's own flag that gives a frame's first tick the latched presses (`keyboardTick(i === 0)` in `frame()`), so only this test covers it. With real keys it waits on the page's state (`expect.poll` over `read()`, no sleeps): Shift+I turns immortal mode on and the `IMMORTAL` label and status line show it, 2 selects the launcher, and a tap of Space (down and up back to back) fires it. Its mutant, `frame-first`, turns that flag into `false`; the immortal check kills it in Chromium and WebKit, and the weapon check would too, while the tap alone might not (a frame can run between its keydown and keyup, and a held key fires on any tick).

## What they cover

| File | Controls |
|---|---|
| `boot` | the page boots under its CSP (a planted blocked image is caught), reading never steps it, holding Shift writes nothing a screen reader reads (revised before Stage 2, on 2026-11-26, at the user's request), and the strip's player keys are the dialog's, `Shift+I immortal` among them, in `start` and `paused` |
| `start` | Enter and Space on the focused button and with the dialog blurred, a real click; the first tick is idle; KeyQ does nothing |
| `pause` | Esc; held keys released and latched ones kept; nothing latches while paused; the resume drops it all; Space, Enter and NumpadEnter resume; Shift+Esc pauses and resumes too, either Shift key held (revised before Stage 2, on 2026-11-26, at the user's request); Ctrl, Meta or Alt with Esc, and a repeat, do not pause |
| `move`, `chords` | W, S, A, D, the arrows, at the full rates with Shift held and, without it, at the slow rates (the strafe `KEY_STRAFE_SLOW` of a walk); W+D, W+Up, W+Left+Space, the five-key tick; W+S, A+D and Left+Right, which cancel |
| `fire-use` | Space's shots, the hit on gunner 1, a wall shot, frame by frame; E at the mech-room door. The doors' rule (revised before Stage 2, on 2026-12-03, at the user's request: "The door once opened by a player should never close. After opening the door the key should not be with the player anymore."): E at the mech-room door (door-use's first 186 ticks), then 200 idle ticks, the door rising `DOOR_SPEED` a tick and open at its full travel from its 16th tick to the last, its leaf, in the view while it was shut, out of it from that tick on, the frames of the 16th and the last the twin's; and E at the `?` door holding key 2 (key-doors' first 943 ticks), `state().player.keys` going from 16 to 0 on that tick and the door rising `DOOR_SPEED`, the debug line (`web/debug-hud.ts`) reading `K-2-` before E and `K---` within 6 ticks, and E again at the open door changing nothing, the state a run's without that E. Each runs with KeyQ and under its key-eater too |
| `weapon` | 1 and 2; the launcher's art; the rifle lowered after a launcher shot, rising, and firing 40 ticks after it (the shared cooldown); each weapon's pixels on screen against the CPU mirror of the twin's frame |
| `immortal` | Shift+I, the `IMMORTAL` label and its status line, one DOM write per toggle; plain I, Ctrl+Shift+I and a repeat do nothing. The label's stats (revised before Stage 2, on 2026-11-26, at the user's request): `HITS 0` over `HP 100` at the switch-on, gunner 1's hit on tick 16 lowering nothing and reading `HITS 1` / `HP 94`, each change written once, cleared at the switch-off; on from tick 1 to the mortal player's death tick, 683, `HITS 15` / `HP -4`, the mortal Node twin's health there, every write against the twin's ledger; the edge ticks (on exactly on a hit's tick counts it; off exactly on one is mortal); the stats drawn, light pixels inside their own box below `IMMORTAL`'s line, not only in the DOM |
| `death` | the at-rest rifle and the aim mark stay after the player dies, behind the pause dialog and after the resume |
| `copy` | Shift+C writes the frame text; a rejected write opens the fallback, whose Escape closes only it |
| `frame-loop` | without lockstep, the page's own rAF loop: Shift+I and its label, 2 and a tap of Space, each taken by a frame's first tick |
| `hurt-border` | the frame border on a player hit (revised before Stage 2, on 2026-11-24, at the user's request): idle, black through tick 15, red from gunner 1's hit on tick 16, black again on tick 32, `BORDER_TICKS` after it; with immortal mode on, the same hit lowers nothing and the band is red; paused on tick 20, the band stays red under the dialog's backdrop, unchanged across 10 screenshots, and resumed the count runs on; dead on tick 683, the killing hit's band ends 16 ticks later and no later tick turns it red |
| `hurt-creature` | a creature hit turns red (revised before Stage 2, on 2026-11-24, at the user's request): Shift+ArrowLeft for 7 ticks (the full turn rate) and a tap of Space hit gunner 1 on tick 8; it is red for `HURT_TICKS` ticks, in its attack pose while it winds up, then its pain pose, its warning letter in a hit warning's ink, its body's pixels on screen at least 30 redder (R − G) than on tick 7, and back on tick 20; Space held kills it on tick 26, and it stays drawn red and in pain in tick 25's cells, those of its last live typeset, on every typeset before M (40), and is gone from M; in mono (`?mono=1`) the hit darkens its body to the tint's grey and its warning's ink to a hit warning's grey |
| `map` | (revised before Stage 2, on 2026-11-28, at the user's request) the map in the view's lower-right corner, every pixel of its square held to the CPU mirror of the twin's frame with its map: behind the start dialog (exactly the mirror's channels halved by the backdrop) and after Start, on tick 0 and on tick 16 with R15's band red over its edges, the arrowhead at its centre; Shift+ArrowLeft held 30 ticks, the plate turning under the arrowhead, which keeps its device pixels (a twin that never turned differs on every frame); walk-route's path, the drawn rooms changing on the frame the player's cell crosses into the corridor's mouth, as the twin's do, read in `Session.map`'s depths, the twin's on both sides, with the square the twin's mirror there (revised before Stage 2, on 2026-12-03, at the user's request: on this page's map no cell that changes there lies inside the disc, so the screen itself shows no change at that step); door-use's path, the mech-room door's block drawn while it is shut and gone on the frame its cell opens (a twin that never used it still draws it); a walk into the keys room, the wall's locked doors' signs in their keys' map entries between door-brown posts, each locked door's mark on the map while shut, and key 1's sign gone on the frame it is taken; F6, the square in the mono palette row |
| `doors` | (revised before Stage 2, on 2026-11-28, at the user's request) the doors on the wall, against the twin and a twin with `doors: false`, which draws no door cell: key-doors' path to tick 680, no key held, every locked door's sign in its key's map entry and the rest of every door door brown, the `?` door 12 cells or more framed `[ ]` with its lintel; door-use's path to tick 100, the mech-room door from the corridor's side, 40 `=` cells or more, two post columns, no lintel and no key's sign; E at that door with real keys (door-use's first 164 ticks: 0.86 cells from it), the leaf rising out of the view from the floor up within its 16 ticks while both posts keep their cells, every frame the twin's, with KeyQ and under a key-eater the door staying shut; and the doors' region and the map's square on screen equal to the CPU mirror in colour, mono and `?cvd=p`, another row's mirror differing |
| `economy` | (revised before Stage 2, on 2026-11-26, at the user's request) the agent's fire drains the rifle: `LOW AMMO` / `2 needs 5` at 5 rounds (tick 266) and `OUT OF AMMO` / `+5 in 5s` / `3 fist` on the last round's frame (tick 296), the status line saying each once; the rifle whole and at rest through the wait; the countdown in sim time, frozen by a pause; the refill exactly 300 ticks after ammo first reads 0 (tick 596), turning the box to LOW in place; the mortal player's death on tick 683 hides it and says nothing; with immortal mode on the same ticks, the drain run on past 683, alive at full health, the box still counting down; on each state's frame the box never meets the weapon's rectangle and is never red (its computed colours and its pixels on screen greys), and `KILLS 0` holds on every frame of the waits |
| `switch` | (revised before Stage 2, on 2026-11-26, at the user's request) spent to 5 rounds: `LOW AMMO` / `2 needs 5`, and 2 still selects the launcher; at 4, after 1, 2 is refused and the rifle stays in hand at rest; from 50 rounds, 2 and Space held: the launcher to its tenth shell (tick 361, its kick drawn), the rifle from the next tick, lowered by the shared cooldown and rising a row a tick to rest, `OUT OF AMMO` from the tenth shell |
| `fist` | (revised before Stage 2, on 2026-11-26, at the user's request) the strip and the start dialog list `3 fist` beside `1/2 weapon`; 3 selects the fist at rest, its knuckles one row below its footprint's top, the twin frame, the same on screen; a tap of Space strikes, the knuckles at the top for 8 ticks, two rows below it for 4, then one below again, no round spent, no trace; W and ArrowLeft held through a strike, without Shift: the player walks and turns on every tick of it; the agent's scripted steering at gunner 1, fire held: two blows (ticks 81 and 101) take it from 20 to 10 to 0, each turning it red, the second on the kill frame with `KILLS 1`, held where it fell until M, then its drop taken; the control: Digit3 eaten, the rifle stays |
| `bomb` | (revised before Stage 2, on 2026-12-03, at the user's request) the strip and the start dialog list `4 bomb` right after `3 fist`; 4 selects the bomb at rest, one row below its footprint's top, the twin frame, the same on screen, and with Digit4 eaten the rifle stays; Space throws: 20 rounds, the cooldown, the report's weapon 4, the blow at the footprint's top for 8 ticks and two rows below it for 4, no trace; the burst on tick 41 kills the lit room's gunner and spitter, gunner 1 red, `KILLS 2` from that frame, written once, no live region; the balloon's 118 cells over the aim mark's row for 60 frames, gone on the 61st, its region on screen the CPU mirror of the twin's frame, where a twin that never threw differs; a second throw leaves 10 rounds and the rifle, and a third 4 does nothing; thrown down from the mech room's platform (lift-ride's path and a half turn south), its balloon kept whole over the aim mark's row, its bottom row the one right over it |
| `kills` | (revised before Stage 2, on 2026-11-26, at the user's request) the fire test's hit path kills gunner 1 on tick 26: `KILLS 0` until then and `KILLS 1` on that frame, the dead count of `state().actors` on every frame, one text write and no live region written; `KILLS 0` behind the start dialog, a plain element the dialog covers (hit-tested at the counter itself); idle, the player dies on tick 683 and the counter still reads `KILLS 0`, unwritten |
| `rates` | (revised before Stage 2, on 2026-11-26, at the user's request) the strip lists `Shift fast` right after `Left/Right turn`, one Shift key box for either Shift key, the dialog's list the strip's, and its intro says to hold Shift; timed holds: ArrowLeft 60 ticks without Shift turns the slow profile (`keyTurnBam`: the fine start, the ramp, the cruise), with ShiftLeft `KEY_TURN_BAM_PER_TICK` a tick, ArrowRight with ShiftRight the same; Shift mid-hold (the profile, then the full rate, then the profile's value for the hold's age: Shift never resets it); D 10 ticks without Shift `KEY_STRAFE_SLOW` of a walk a tick, A with ShiftLeft a whole walk, W+D the same forward step either way; Shift a level (a tap between two ticks latches nothing), held through Start and a pause, its keyup lost (`eatUp`) until the next key, Shift alone toggling nothing, and I with Shift held toggling immortal mode; the real rAF loop at both rates; and controls with KeyQ and the keys eaten |
| `prod` | (revised before Stage 2, on 2026-11-26, at the user's request) the production build, as players get it: `KILLS 0` at the bottom left and no signal; Shift+I, then Space held: `LOW AMMO`, then `OUT OF AMMO` counting down a second at a time to the refill's `LOW AMMO`, never hidden, each said once; 3, the fist drawn at rest and striking, no page error; the strip names `3 fist`; Shift+I's stats, asserted as relations, since the loop's ticks follow wall time (the first reading the baseline, every later one more hits and 4 to 8 less health a hit since, cleared at the switch-off); and, through the pump, ArrowLeft, ShiftLeft+ArrowLeft, D and ShiftRight+D held 30 frames, each copied frame the Node twin's at its rate. And (revised before Stage 2, on 2026-11-28, at the user's request) the map: after Start its square the CPU mirror of a Node twin's frame at the canvas's backing-store size, and through the pump ArrowLeft held 30 frames, the plate turning, the arrowhead's pixels staying; and the doors: the route to the mech-room door by real keys on the pumped loop, the door framed, its region and the map's square the twin's mirror, and E opening it, every frame the twin's. And (revised before Stage 2, on 2026-12-03, at the user's request) an opened door stays open: the same route, then E, and 200 frames from E, E's own the first, the door's region still differs from its shut look, the frame before E, and is the CPU mirror of the twin's frame, whose door is open at its full travel (404 frames in all, under the pacing's measuring period plus the degrade window). And (revised before Stage 2, on 2026-12-03, at the user's request) the BOOM balloon on the pumped loop: 4 and Space by real keys, then 39 frames to the burst, where the balloon's region on screen is the CPU mirror of a Node twin's frame, and a twin that never threw differs there; the strip names `4 bomb`. It proves the labels' mount, the signal, the refill, the fist, the stats, the rates, the map, the doors, the door that stays open and the balloon's page-only pass in production, not every economy path: the balloon's burst kills the lit room's pair and leaves their drops, which the case does not check, and no ammo pickup or automatic switch happens there |
| `restart` | (revised before Stage 2, on 2026-12-03, at the user's request: a friend's report, "My friend says the game freezes at certain point: the enemies don't advance, the player doesn't move.", was a death nothing showed) without lockstep, the page's own loop and real keys: behind the start dialog the Session steps through door-use's first 186 ticks, E at the mech-room door and idle ticks to 3 before the death a Node twin finds (tick 466); the card opens on the frame of the death (`You died`, its line, prompt and focused `Play again`), `HP 0 AR 0`, the frame the twin's, which Shift+C copies; Space, Esc and Shift+Space do nothing. Enter plays again at once: every door at rest, `KILLS 0`, `HP 100 AR 0`, degrade step 1 kept, the fresh twin's sim hash; then, paused, the game is restored to tick 0, stepped through crowd-alert's first 33 ticks (a kill on tick 32) to its death on tick 1366 at step 2, and a click on Play again gives `KILLS 0` and step 2 kept. In lockstep, the death opens no card: three of the page's frames after it, the dialog closed, Escape pauses. `prod` checks the production card on the pumped loop: `HP 100 AR 0` at the top left 4 px in, the death on tick 683, Space and Esc, Enter |

In every test the aim mark is checked at every step (in `start`, `paused` and after every advance), and after every keyboard tick that fires, the next frame must hold that shot: a rifle trace from the muzzle cell up, or the launcher's streak to its shell.

**The hit cues' checks** compare the screen with the CPU mirror of the twin's frame (`render/frag-mirror.ts`), as the weapon's do. `hurt-border` screenshots four strips along the canvas's edges: every pixel the page's UI does not cover must match the mirror's frame drawn with the border off, black and ink alike, while the border is off; while it shows, the band's black pixels read red (R ≥ 90, R − G ≥ 40, R − B ≥ 40), its ink pixels keep their ink, and nothing outside the band and the letterbox changes. The ticks that must show it come from the idle stream's own hits, a Node Session's `state().hits` and health drops, not from the hit record, and the Look's `hurtBorder` is read through the hook's Session getter. `hurt-creature` finds the creature's cells through the frame's entity plane and its ink pixels through the mirror's mapping of the twin's frame. Since the map (revised before Stage 2, on 2026-11-28, at the user's request), the mirror is given the twin's map too (`MirrorInput.map`), in `hurt-border` as in every comparison of a presented frame.

**The map's and the doors' checks** (revised before Stage 2, on 2026-11-28, at the user's request) compare the screen with the same mirror: `map` screenshots the map's square and requires every channel of every pixel to be the mirror's (behind the start dialog, the mirror's halved by the backdrop's rgba(0, 0, 0, 0.5)), and `doors` the doors' region and the map's square, in each palette row it opens. The twin is a Session on the page's level, seed 0 and grid, so the rooms the map draws, read from `Session.map`'s depths, and each door cell's glyph, role and fg are checked in its frame first; a twin with `doors: false` or one that never turned or used the door is each test's own control.

**The one CSP violation a test may log: a WebKit screenshot's.** Playwright's `page.screenshot` appends `<style>body {}</style>` to the page in WebKit, then removes it, to sync the page's animations before it captures (its `inPagePrepareForScreenshots`, whatever the screenshot's options). The page's CSP admits only hashed styles, so WebKit logs one `style-src-elem` violation of an inline style for each screenshot: Playwright's, not the page's, and Chromium logs none. The weapon test's on-screen check needs the screenshot (it compares the composited pixels, not the canvas), so `inkAt` in `tests/e2e/page.ts` vouches for exactly that one: after each WebKit screenshot it waits for the log to gain exactly `{ directive: 'style-src-elem', blocked: 'inline', sample: '' }`, one entry, and allows only it. Any other violation, or a second one, still fails the test in the check after it, so the allowance cannot hide a violation of the page's own.

**Every test fails when its control is broken.** Each binding's case also runs with KeyQ, which no rule binds (the idle twin, and its effect fails), and under a key-eater: a capture listener added before the page's own that stops the key's events, so its positive assertion fails. A control case that passes is a broken test.

## The e2e mutants

`npm run e2e:mutants` (`tools/e2e-mutants.ts`) breaks the code itself, one exact string at a time: 91 mutants (`tests/tools/e2e-mutants.test.ts` pins the list; 82 before the bomb's 9, revised before Stage 2, on 2026-12-03, at the user's request; 76 before the dead card's 6, revised before Stage 2, on 2026-12-03, at the user's request; 74 before the doors' rule's 2, revised before Stage 2, on 2026-12-03, at the user's request; 63 before the map's 7 and the doors' 4, revised before Stage 2, on 2026-11-28, at the user's request). The first 25, from a swapped binding and the Shift+I rule to the immortal guard, the keyboard tick and frame()'s first-tick flag, the pause gate, the dialog's click, the copy key, the launcher's art, the rifle's lowering, the shot record, the weapon and the aim mark when dead, the wall walk, the aim pass and the `IMMORTAL` label, came with the controls' tests.

The next ten (revised before Stage 2, on 2026-11-24, at the user's request) break the two hit cues, and each of the hit-cue tests catches one at least:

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
| `dying-moved` (added 2026-11-26) | a killed creature held 0.6 cells east of where it fell | `hurt-creature`'s kill test: on tick 26 the held creature is drawn a column east of tick 25's cells |

Twelve more (revised before Stage 2, on 2026-11-26, at the user's request) break the ammo look's economy, the fist and the labels:

| Mutant | What it breaks | The test that kills it |
|---|---|---|
| `kills-zero` | `Session.kills` reads 0 | `kills`'s kill test |
| `status-unshown` | main.ts never shows the kills and the ammo state | `economy`'s drain |
| `no-refill` | no refill: out stays out | `economy`'s immortal drain |
| `out-blank` | the signal shows a blank box | `economy`'s drain |
| `no-switch` | the launcher kept under `LAUNCHER_AMMO` rounds | `switch`'s tenth-shell test |
| `no-refusal` | 2 selects the launcher under `LAUNCHER_AMMO` rounds | `switch`'s 5-rounds test |
| `fist-harmless` | the fist's blow never lands | `fist`'s steering test |
| `digit3-rifle` | 3 picks the rifle | `fist`'s 3 test |
| `drop-untaken` | a kill's drop is never taken | `fist`'s steering test |
| `fist-rest-top` | the fist rests at its footprint's top, where its blow is | `fist`'s strike test |
| `no-fist-entry` | the legend never names the fist | `fist`'s legend test |
| `labels-dev-only` | the counter and the signal mounted only behind `__DEV_TOOLS__` (built for production) | `prod`'s labels test |

Five (revised before Stage 2, on 2026-11-26, at the user's request) break immortal mode's stats:

| Mutant | What it breaks | The test that kills it |
|---|---|---|
| `hurt-damage` | a landed hit's damage never summed: the box's health never falls | `immortal`'s Shift+I test |
| `ledger-health` | the ledger keeps no health off the hits: HP stays the switch-on's | `immortal`'s Shift+I test |
| `ledger-reset` | the ledger never zeroed while the mode is off: HITS carries over | `immortal`'s Shift+I test |
| `stats-write` | the label never shows its stats | `immortal`'s Shift+I test |
| `stats-dev-only` | the stats appended only behind `__DEV_TOOLS__` (built for production) | `prod`'s stats test |

Eleven (revised before Stage 2, on 2026-11-26, at the user's request) break the keyboard's two rates and Shift:

| Mutant | What it breaks | The test that kills it |
|---|---|---|
| `fast-rate` | Shift held turns at the slow profile | `rates`' timed turn holds |
| `fine-phase` | no fine start: the cruise from the first tick | `rates`' timed turn holds |
| `hold-reset` | a turn key's hold never ends, so the next starts at the cruise | `rates`' timed turn holds |
| `slow-strafe` | the strafe a whole walk without Shift | `rates`' timed strafe holds |
| `shift-level` | no keydown sets Shift's level | `rates`' timed turn holds |
| `shift-keyup` | no keyup clears Shift's level | `rates`' Shift mid-hold test |
| `legend-fast` | the legend never names Shift | `rates`' legend test |
| `shown-keys` | both Shift keys shown: `Shift/Shift fast` | `rates`' legend test |
| `dialog-hint` | the start dialog never says to hold Shift | `rates`' legend test |
| `shift-pause` | Esc with Shift held never pauses | `pause`'s Shift+Esc test |
| `fast-prod` | Shift's level set only behind `__DEV_TOOLS__` (built for production) | `prod`'s pumped rates test |

Seven (revised before Stage 2, on 2026-11-28, at the user's request) break the map in the view's lower-right corner:

| Mutant | What it breaks | The test that kills it |
|---|---|---|
| `map-off` | the Session never draws the map: its square stays black | `map`'s start test |
| `map-upload` | main.ts never uploads the map: its square shows the 3D view | `map`'s start test |
| `map-depth` | the rooms two doorways away keep only the cells the depth search first steps into | `map`'s walk test |
| `map-heading` | the yaw's sine negated: the map turns the other way (the same at the start, facing east) | `map`'s turn test |
| `map-door` | the shut test inverted: a shut door drawn as a gap, an open one filled | `map`'s door test |
| `map-share` | the map takes 20% of the rows, not 30% | `map`'s start test |
| `map-prod` | the map uploaded only behind `__DEV_TOOLS__` (built for production) | `prod`'s map test |

Four (revised before Stage 2, on 2026-11-28, at the user's request) break the doors on the wall:

| Mutant | What it breaks | The test that kills it |
|---|---|---|
| `door-off` | the Session never runs the door look, so no door, switch or lift is told from its wall | `doors`' key-doors test |
| `door-key-colour` | key 2's sign `?` in door brown, not its key's entry | `doors`' key-doors test |
| `door-posts` | no ray step is small enough for a post: no door has its posts (the lintel stays) | `doors`' opening test |
| `door-top` | the open height from the live grid, where a shut door's ceiling is its floor: the whole face header, no sign and no post | `doors`' corridor test |

Two (revised before Stage 2, on 2026-12-03, at the user's request) break the doors' rule, both in `sim/world.ts`:

| Mutant | What it breaks | The test that kills it |
|---|---|---|
| `door-closes` | `tickWorld`'s latch at a door's full travel turns the door back (`returning`) instead of `open`: an opened door closes, unless a body over it sends it up again | `fire-use`'s mech-room door test, then 200 idle ticks: the page's state leaves the twin's (at tick 387); with the twin mutated too, its phase check fails from the door's 16th tick, whatever stands in the doorway |
| `key-kept` | `useCell` returns the keys as they were: the use that opens a locked door keeps its key | `fire-use`'s `?` door test: the page's state leaves the twin's (at tick 960); with the twin mutated too, the keys held stay 16 on E's tick |

Six (revised before Stage 2, on 2026-12-03, at the user's request) break the dead card, all in the preview, each caught by a `restart` test:

| Mutant | What it breaks | The test that kills it |
|---|---|---|
| `death-check` | main.ts's check at the end of `frame()` removed: a death opens no card | `restart`'s card test |
| `death-lockstep` | the check run before lockstep's return as well: an agent's clock meets the card | `restart`'s lockstep test: after the death, three of the page's frames waited for, the dialog must stay closed (`death`'s Escape met the card only when a frame ran first, and in WebKit none did) |
| `dead-space` | Space no longer swallowed in `'dead'`: it closes the card | `restart`'s card test: Space must leave it up |
| `hp-unwritten` | the HP counter never written | `restart`'s card test: `HP 0 AR 0` |
| `no-restart` | the card's close never calls `restart()`: Play again resumes the dead game | `restart`'s Play again test |
| `step-dropped` | `restart()` passes degrade step 0 | `restart`'s Play again test: the step kept |

Nine (revised before Stage 2, on 2026-12-03, at the user's request) break the bomb, each caught by a `bomb` test, but the balloon's pass in production, by `prod`'s:

| Mutant | What it breaks | The test that kills it |
|---|---|---|
| `digit4-unbound` | 4 picks nothing | `bomb`'s 4 test |
| `no-bomb-entry` | the legend never names the bomb | `bomb`'s legend test |
| `bomb-refused` | 4 refused at any ammo | `bomb`'s 4 test |
| `free-throw` | a throw costs no rounds | `bomb`'s throw test (and the per-shot check of `tests/e2e/page.ts`) |
| `harmless-blast` | the blast kills nothing | `bomb`'s burst test |
| `no-balloon` | the Session never draws the balloon | `bomb`'s burst test |
| `balloon-low` | the balloon kept inside the grid only, not over the aim mark's row | `bomb`'s platform test: a burst on level ground never meets that clamp, so only a burst below the aim mark's row, thrown down from the mech room's platform, can catch it |
| `bomb-rest-top` | the bomb rests at its footprint's top, where its throw's blow is | `bomb`'s 4 test |
| `balloon-dev-only` | the balloon's pass run only behind `__DEV_TOOLS__` (built for production) | `prod`'s balloon test |

- For each, a transform plugin builds a preview of its own with the string replaced, or a production page for the five marked so (`build: 'production'`), whose code runs only there: a mutant that moves code behind `__DEV_TOOLS__` changes nothing in a preview build, which every preview test would pass by construction. The build fails unless the string occurs exactly once in its module and the module is in the bundle, so a mutant whose code has moved is never a silent no-op.
- The tool serves that build and runs the one e2e test named for the mutant, by its file and exact title, with `GLYPH_E2E_URL` or `GLYPH_E2E_PROD_URL`. That test must fail.
- First the unmutated baseline, both its builds, must pass every named test (59 of them, 53 before the bomb's six, revised before Stage 2, on 2026-12-03, at the user's request; 50 before the dead card's three, revised before Stage 2, on 2026-12-03, at the user's request; 48 before the doors' rule's two: revised before Stage 2, on 2026-12-03, at the user's request), and each title must select exactly one test.
- Options: `-- --only id,id` runs some mutants; `-- --engine webkit` runs them in WebKit; `-- --json` prints one JSON line per mutant and a summary.
- Exit codes: 0 when the baseline passed and every mutant was killed; 1 when a mutant survived or the baseline failed; 2 for a usage error, a failed build, or a test that did not run as named.
- CI runs all 91 in Chromium, in the e2e-mutants job, a job of its own (In CI, below). A local run of the 91 took 389 s in Chromium and 226 s in WebKit when the bomb's nine arrived, with other work running, and 465 s in Chromium later on the same code, the baseline's 59 named tests in both builds 230 s of it, on a machine busy with other test runs (revised before Stage 2, on 2026-12-03, at the user's request). Before the bomb's nine: about five and a half minutes in Chromium (340 s for the 76, the baseline's 50 named tests in both builds 164 s of it) and three in WebKit (192 s, the baseline 79 s), with other work running (revised before Stage 2, on 2026-12-03, at the user's request; 335 s and 181 s for 74 on 2026-11-28, 221 s and 147 s for 63 on 2026-11-26, 169 s and 118 s for 34 on 2026-11-25). `tests/tools/e2e-mutants.test.ts`, in `npm test`, checks every find string against its module without building.

**Adding one:** an entry in `MUTANTS` with its module, its exact `find` and `replace`, what it `breaks`, and the test that must catch it (`T`, its file and exact title). If no test fails, the e2e test is missing an assertion: add it to the test, not a weaker mutant.

## In CI

The chromium job runs `npm run test:e2e:chromium` right after its browser tests, and the webkit job runs `npm run test:e2e:webkit` after its own; the e2e-mutants job, a job of its own, runs `npm run e2e:mutants -- --json` in Chromium (`tests/build/ci-workflow.test.ts` requires the three steps). Firefox is in none of them, so Shift+I and its stats, the weapon, the aim mark, the trace, the hit cues, the labels, the fist, the two keyboard rates, the map and the doors, and (revised before Stage 2, on 2026-12-03, at the user's request) the dead card and the bomb, are checked there by hand (`docs/testing/device-matrix.md`, "Firefox by hand").

On GitHub's runners every e2e test has at least 5 minutes, where a local run gives it 60 s or the 120 s it sets (revised before Stage 2, on 2026-12-04, at the user's request): the chromium job's Linux runner draws WebGL in software (SwiftShader), about 5 to 6 times slower than a local run, and six tests that take about 10 to 32 s locally ran past 60 s there (runs 47258479318 and 47351632553: `hurt-border`'s dead, `fire-use`'s three key-door cases at 943 ticks, `economy`'s two drains). The webkit job's macos-15 runner, which draws on its GPU, gets 5 minutes too. `tools/lib/e2e-timeout.ts` tells a runner from a local run by `GITHUB_ACTIONS=true`, since `tools/vitest-ci.ts` sets `CI=1` on every run, and a test that sets its own limit passes it through `e2eTimeout`. `tests/build/ci-workflow.test.ts` checks both limits, and that no e2e test sets a bare one. The chromium job's own limit is 60 minutes.

## When one fails

- The message names the step, and the twin comparison prints both values. A frame mismatch compares `frameText()` with the twin's frame text.
- A test that times out waiting for the page usually means the build or the page's boot failed: run `npm run build:preview` and look for its error, and read the uncaught page errors the test reports.
- On a loaded machine a test can hit its time limit, 60 s or the 120 s some tests set (5 minutes on GitHub's runners: In CI, above); rerun that file alone before treating it as a failure.
- The tests are typechecked by `tsconfig.tests-e2e.json` (DOM and Node types), apart from the other tests.
