# Typesetter playtest protocol

The playtest run at each stage gate. It measures the origin's Success Criteria the way the plan's Success Metrics define them. Device perf runs and the font acceptance trials are in [../testing/device-protocol.md](../testing/device-protocol.md). The target look is in [reference-stills/](reference-stills/).

## Who and where

- **Testers:** at least 3 per gate, at least 2 of them not the developer. Ideally one has a color-vision deficiency by Stage 2. They test remotely through the access-gated preview deploy ([../testing/preview-deploy.md](../testing/preview-deploy.md)), or in person.
- **Blocks:** every tester plays every block. One block is the route list below, played once.
  1. **Portrait phone:** the iPhone 11 or SE 2020 is the binding device. A tester without one uses the closest phone and notes it.
  2. **Landscape phone:** the same device.
  3. **Desktop:** the keyboard, 1366×768 or larger.
  4. **Monochrome:** the portrait block again with `?mono=1`.
  5. **CVD simulation** (at least one tester per gate): `?cvd=d`, then `?cvd=t`, portrait.
- **Build:** the preview build of the gate commit. Write the commit hash on the sheet. Its key legend strip also lists the dev keys, and N with `?record=1`, so its 3D view is a little smaller than production's: at the preset sizes, 1 or 2 grid rows shorter on a portrait phone, the binding device included (the plan's Phase 1 status, "Changes requested before Stage 2" and the follow-up "The smaller grid in the device procedures").

## Reproducible conditions

- **Distance:** 30–40 cm, measured with a tape at the start and checked halfway through. If it is under 30 cm, repeat one block at 40 cm.
- **Display:** brightness fixed at 50% on iOS (or the equivalent), auto-brightness, True Tone and Night Shift off, not in Low Power Mode or Battery Saver. Indoor light with no glare on the screen.
- **Acuity:** note each tester's glasses or contacts, and the 1 M near-acuity line read at 40 cm before starting.
- **Binding device:** the iPhone 11 or SE 2020 in portrait.
- **Recording:** the screen and the tester's voice, for the whole session (the phone's screen recorder plus a microphone, or a video call recording). The game records the session with `?record=1`, so every failed trial can cite `replay + tick`. A failure that reproduces from its replay becomes a regression replay in `tests/replays/`.
- **Controls:** the keyboard only, on every device (origin R22's stand-in until #4's controls land). A phone needs a paired hardware keyboard (Bluetooth or USB), with the phone in a stand at the measured distance so both hands are free.
  - The page opens on the start dialog: press Enter or Space, or tap Start. The keys are listed on that dialog and, for the whole session, in the strip below the 3D view: W/Up forward, S/Down back, A/D strafe, Left/Right turn, Shift (held) fast, Space fire, E use, 1/2 weapon, 3 fist, 4 bomb, Shift+I immortal, Shift+C copy, Esc pause.
  - **Turning and strafing have two rates** (revised before Stage 2, on 2026-11-26, at the user's request). Without Shift a turn starts fine (4°/s for its first 8 ticks), speeds up over 24 ticks and cruises at 40°/s, and the strafe is half a walk (2.4 cells/s); with either Shift key held both run at the full rates, 120°/s and 4.8 cells/s. W, S, Up and Down never change. Esc pauses with Shift held too. While Shift is held, C alone copies and I alone toggles immortal mode, since they are then Shift+C and Shift+I.
  - **Windows' Shift shortcuts.** Holding the right Shift for 8 s brings up Windows' Filter Keys question, and five Shift presses its Sticky Keys question; either pauses the game through the blur. Answer No. If Filter Keys came on anyway, turn it off (Settings, Accessibility, Keyboard): it ignores the short taps the slow turn aims with. The left Shift has no such shortcut.
  - **Immortal mode** (Shift+I) is off at every start, and while it is on `IMMORTAL` shows at the top right of the 3D view. It is how a tester turns player damage off, as the hitscan trials need (below).
  - Esc pauses, and Esc, Enter, Space or Resume resumes. Leaving the page pauses too.
  - The keys are physical positions, named for a US layout: on AZERTY, the keys the legend calls W and A are marked Z and Q.
- **Keyboard ghosting:** some laptop keyboards drop a key from a three-key chord, such as Up+Left+Space (move, turn and fire) or A+Right+Space (circle-strafe and fire). Before the first block, hold each chord in the lit room and check that the view moves, turns and fires at once (the top line, top left, shows the ammo `AM` dropping; revised before Stage 2, on 2026-12-04, at the user's request: this was the preview build's debug readout). If a key drops, use another keyboard, and note which one on the sheet.

## Harness status

These exist:
- the test level and its scenes (`levels/typesetter-test.txt`);
- `?record=1` session recording (preview builds);
- the `?mono=1` view (every build) and the `?cvd=d` and `?cvd=t` simulations (preview builds);
- the Stage 1 creatures, alert states, hitscan warnings and projectiles;
- the creatures' art at its six sizes and five poses, the red hit, the dying hold and the red frame border (revised before Stage 2, on 2026-11-24, at the user's request);
- ammo's own look (`{=}`), the kills' drops, the out-of-ammo signal, the automatic switch, the slow refill, the fist and the kill counter (revised before Stage 2, on 2026-11-26, at the user's request);
- the map in the view's lower-right corner, heading-up, two rooms deep, with the out-of-ammo signal moved to the bottom left above the kill counter (revised before Stage 2, on 2026-11-28, at the user's request);
- the doors, locked doors, switches and lifts drawn apart from the wall, each door framed and each locked door showing its key's sign in its key's colour (revised before Stage 2, on 2026-11-28, at the user's request);
- doors that stay open once opened, for the rest of the session, and a locked door's key used up by the use that opens it (revised before Stage 2, on 2026-12-03, at the user's request).

Two things are still missing:
- the preview deploy, which is written up in [../testing/preview-deploy.md](../testing/preview-deploy.md) but not set up yet;
- for the hitscan trials, a preview-only trial trigger that starts the far gunner's warning at a set delay. It is needed before the first gate. Player damage can already be turned off: immortal mode, Shift+I, in every build. While the ten trials run the trigger must also hide the frame border and the `IMMORTAL` box's numbers (revised before Stage 2, on 2026-11-26, at the user's request): each warning's shot lands at its end, 15 ticks (0.25 s) after its first frame, inside the 1.0 s window that counts a "now", and at that moment the border turns red and the box's numbers change, so a tester could answer the hit, not the warning. Nothing in the game changes for it.

## Scenes

From `levels/typesetter-test.txt` (`[scenes]`, in cells; x grows east, y grows south; yaw 0 faces east, 90 south).

| Scene | Cells (x0 y0 x1 y1) | What it checks | From stage |
|---|---|---|---|
| `lit` | 2 2 13 11 | species and alert state in full light; a creature pair | 1 |
| `dim` | 16 2 25 11 | the same in dim light | 1 |
| `dark` | 28 2 37 11 | the visibility rule: alerted shown, unalerted only inside the darkness floor range | 1 |
| `lamp` | 40 2 45 7 | a flickering lamp changes surfaces only, never creatures, projectiles, pickups or warnings | 1 |
| `corridor` | 2 14 77 15 | maximum range; the far hitscan gunner at (76.5, 14.5); fog; strafing | 1 |
| `door`, `switch`, `lift` | 6 16 8 17; 3 28; 10 21 11 21 | the interactive glyphs, a door's frame, a door opening, a lift moving | 1, the door frames too since before Stage 2, on 2026-11-28, at the user's request (other edges 2) |
| `stairs`, `ledge`, `window` | 17 24 24 26; 22 18 25 23; 31 19 33 21 | height steps, a ledge, seeing through a window | 1 (edges 2) |
| `keys`, `pickups` | 33 18 49 28; 36 29 46 31 | the three key doors `! ? &` (from the keys room facing south, `&` on the left and `!` on the right), framed, key pickups, pickup forms | 1 |
| `crowd` | 55 20 62 25 | 7 creatures behind a see-over sill | 1 |
| `stress` | 50 32 77 57 | 12 enemies, 20 projectile spawners, 4 dynamic lights | 1 |
| `bakeoff` | 2 32 30 53 | unused: the font trials run on `levels/bakeoff.txt` (device protocol, section 2) | — |

## Scripted routes

Every tester plays the same routes in the same order, so the recordings compare. The waypoints are cell centres. "Look" means stop and turn across the room for about 2 s, without Shift, at the slow rates (the fine start, then the 40°/s cruise; revised before Stage 2, on 2026-11-26, at the user's request). Where a step says "with Shift", hold either Shift key: the turn is 120°/s and the strafe a whole walk, as the routes were first calibrated.

| Route | Path | Notes |
|---|---|---|
| **R1 Three rooms** | Start (3.5, 6.5), yaw 0. Walk east along y = 6.5 through `lit`, `dim` and `dark` to (36.5, 6.5). Look at the centre of each room: (8, 6.5), (21, 6.5), (33, 6.5). | 2 creatures per room. Call each one as it becomes visible. |
| **R2 Lamp** | From (36.5, 6.5) north-east through the gap at (38.5, 4.5) into `lamp`; stand at (42.5, 4.5) for 5 s; return. | Say whether anything other than walls and floor flickers. |
| **R3 Corridor** | Back west to (6.5, 6.5), south through (6.5, 12.5) to the corridor at (6.5, 14.5); face east; strafe side to side with Shift while walking east to (40.5, 14.5); turn around; return to (6.5, 14.5). | The far gunner is visible when alerted. |
| **R4 Mech** | From (7.5, 15) south through the door (7, 16–17) into the mech room; use the switch at (3, 28); ride the lift at (10.5, 21). | Name the door, switch and lift glyphs when first seen: since before Stage 2 (on 2026-11-28, at the user's request) the door is a field of `=` framed by `[ ]` with a `_` lintel on the room's side, the switch's face a field of `^` and the lift's riser and top fields of `~`. The door stays open behind the player for the rest of the session (revised before Stage 2, on 2026-12-03, at the user's request), so the creatures can follow through it; the lift still goes down and comes back up. |
| **R5 Heights** | From the corridor south through (19.5, 16.5); climb the stairs (17–24, 24–26) to the ledge (23.5, 20.5); look east through the window (32, 20). | |
| **R6 Keys** | From the corridor south through (40.5, 16.5); take the keys at (35.5, 20.5), (39.5, 20.5) and (43.5, 20.5); open the key doors on the south wall (row 28, x = 37, 41, 45); walk over the pickups (36–46, 29–31). | Name each key's door before opening it: since before Stage 2 (on 2026-11-28, at the user's request) each locked door is a framed field of its key's sign, `!`, `?` or `&`, the symbol inside the key's braces, in its key's colour. Each door stays open behind the player for the rest of the session, and opening it uses up its key (revised before Stage 2, on 2026-12-03, at the user's request): a door an earlier item opened is open already, its key gone. |
| **R7 Crowd** | From the corridor south through (58.5, 16.5) to (58.5, 18.5), facing south (yaw 90) over the sill. Look for 5 s, then fire once to alert the pen and look for 5 s more. | Scored separately (below). |
| **R8 Stress** | From the crowd room south through (60.5, 29.5) into `stress`; circle-strafe around (63.5, 44.5) with continuous turning for 60 s, at full speed: with Shift. | Threat calls continue; also the perf route. Holding Shift, a strafe key and the opposite turn key (A with Right, or D with Left) circles the point about 2.3 cells ahead, as before Shift existed; tap the turn key for a wider circle. |

**Perf route** (used by the device protocol's 10-minute run): R3 to (40.5, 14.5), then R7 and R8, looping R8 for the rest of the run.

## Tasks and scoring

### Threat readability (R1, R3, R7, R8, every block)

- **Task:** the tester names the species and alert state of every *visible* enemy ("small t", "big Y") while moving, including while circle-strafing in R8, without losing track. A visible enemy is one that is alerted, lit, or inside the darkness floor range (origin definition).
- **Scoring from the recording:** for each enemy, the time from its first visible tick to the first correct call. Record ω (the turn rate in °/s at that moment, from the replay) as a diagnostic. With the keyboard ω comes from the replay's `turnBam`: 0, the slow profile (4°/s at first, up to the 40°/s cruise) or 120°/s with Shift (revised before Stage 2, on 2026-11-26, at the user's request), so a call made while cruising or with Shift is above the 20°/s limit below.
- **Pass:** every visible enemy is called correctly within about 1 s (≤ 1.2 s) by every tester, in every block, monochrome included.
- If failures cluster above the 20°/s motion-legibility limit, escalate to the user as a criterion question; do not retune glyphs.

### Crowd (R7)

Scored separately: the tester names all 7 creatures (species and alert state), first unalerted, then after the shot. Record accuracy (calls correct out of 7) and the total time. If only the time fails, escalate to the user as a criterion question.

### Hitscan warning: 10 trials (portrait phone)

- **Setup:** the far hitscan gunner in the corridor, at (76.5, 14.5), facing west. That is the farthest point in the test level from which a hitscan enemy can attack. The tester stands at the farthest distance from which it can still hit them: the corridor's west end at (3.5, 14.5), 73 cells away, or closer if the Stage 1 hitscan range is shorter. The tester faces east and strafes side to side across the corridor for the whole trial, with Shift, as the trial was calibrated. Player damage is off: press Shift+I before the first trial, and check that `IMMORTAL` shows. The trial trigger hides the border and the box's numbers during the trials (Harness status).
- **Trial:** the developer starts a trial and says "go". The warning (15 ticks, 250 ms, a single reverse-video letter cell) begins after a fixed delay. Use this delay list, in order, for every tester: 4.2, 6.8, 3.5, 7.4, 5.1, 3.9, 6.2, 7.9, 4.6, 5.7 s. The tester says "now" as soon as they notice a warning.
- **Scoring:** *noticed* = "now" within 1.0 s of the warning's first frame. A "now" with no warning in the previous 1.0 s is a false alarm, recorded but not counted as a notice.
- **Pass:** at least 9 of 10 noticed, for each tester.

### The weapon, the aim mark and the shot trace (all blocks)

Added before Stage 2, when the weapon art, the aim mark, the shot trace and immortal mode arrived (the plan's Phase 1 status). In each block, during R1 and R3, the developer asks and notes the answers:
- **The weapon reads at its size.** Press 1, then 2, then 1: the tester names the weapon each time (rifle or launcher). The portrait block gives the large art; the landscape block the medium or the small (under the browser's bars the SE 2020 gets the small, and so can the iPhone 11 with the preview build's taller strip); the desktop block usually the medium. On the desktop, also lower the window's height until the art steps down to the small size (a grid of 18 to 23 rows), then the tiny one (9 to 17 rows): the tester names both weapons again.
- **The kick reads.** Tap Space once with each weapon: the weapon jumps once for each shot. After a launcher shot, 1 shows the rifle lowered and rising; the tester says whether that reads as "not ready yet".
- **The aim mark reads** against a lit wall (in `lit`), against dark floor and fog (in `dark`, and down the corridor), and in the monochrome block. The tester points out the two cells either side of the view's centre without searching.
- **Each shot shows its own trace.** Hold Space for 2 s down the corridor (10 shots a second): the tester says whether each shot reads as its own line, or as one flicker.
- **Impacts read** on a wall and beside a creature, near (in `lit`) and far (down the corridor).
- **A near hit's muzzle cell reads.** Shoot a creature within about 3 cells: the tester says whether the `'` at the weapon's tip shows on each shot.
- **The `IMMORTAL` label** (once per tester, desktop block): Shift+I shows it at the top right, and Shift+I again hides it. With a screen reader running (VoiceOver or NVDA), each toggle is announced: "Immortal mode on", "Immortal mode off".
- **Immortal mode's stats** (revised before Stage 2, on 2026-11-26, at the user's request; on a phone held upright and on a desktop, in colour and in the monochrome block). With the mode on, the box shows `HITS n` over `HP n`. After the lit-room gunner's next hit (it lands within a second of Start), ask: how many hits, and what health would be left? The tester reads both within about 1 s. Play on until `HP` goes below 0 (the box reads `HP -n`): the tester says whether that reads as "dead, had the mode been off". The top line's `HP` (top left, the real health) stays put throughout (revised before Stage 2, on 2026-12-04, at the user's request: this was the dev readout's).
- **Health stays as it was** (revised before Stage 2, on 2026-11-26, at the user's request; once per tester, desktop block). typesetter-test's only health pack (37.5, 30.5) is in a small room behind the `!` key door, so:
  1. take a hit while mortal (the lit room's gunner lands its first shot within a second of Start), so the health is below 100;
  2. press Shift+I;
  3. take key1 at (35.5, 20.5) (keys are still taken in immortal mode);
  4. in the same room, face the `!` door in its south wall at (37, 28), the framed field of `!` on the right of the three as the room faces south (drawn so since before Stage 2, on 2026-11-28, at the user's request), and press E;
  5. step onto the health pack: it stays on the floor, the top line's `HP` stays put, and the box's `HP` does not rise;
  6. press Shift+I again where you stand: the pack is taken at once.

Pass: every tester names the weapon right at every size, and says yes to the rest. A no gets a note with the replay and tick.

### Creature shapes, the red hit and the red border (all blocks)

Added before Stage 2, on 2026-11-24, when the creatures' art, the red hit and the red frame border arrived at the user's request (the plan's Phase 1 status, "Creature art, the red hit and the red frame border"). In each block the developer asks and notes the answers:
- **Heads, arms and legs at every size.** Walk toward a creature of each kind, the gunner `m` and the spitter `p`, from far to near (in `lit`, and in `stress`), so it grows from its letter alone through its 2-, 3-, 5-, 8-, 12- and 16-row figures. At each size the block shows, the tester names its head, its arms and its legs. In the monochrome block too. In the portrait and landscape blocks, at arm's length (the measured 30–40 cm), the 2- and 3-row figures matter most: they are the sizes players see most in a fight, and a far creature in a big fight on an upright phone is still mostly its letter alone.
- **The poses.** The tester says which pose a creature shows: standing (unaware), walking (the legs alternate), attacking (forearms forward, the spitter's jaw open) or in pain (arms flung, knees buckled).
- **The red hit.** Shoot creatures near and far (in `lit`, and down the corridor): the tester says whether each hit creature turns red for a moment, a far one drawn as its letter alone included. Hit a gunner while it warns (its letter reversed): its ink turns red. In the monochrome block the tester says whether the hit shows at all: a near creature dims and takes its pain pose, and a warning's ink turns a darker grey. Two cases show the hit by a dimming plus the shot's impact mark beside it, the two exceptions the user accepted (origin R11): a far creature drawn as its letter alone, and a near creature hit while it attacks, which keeps its attack pose and dims. Shoot one of each, and the tester says whether the hit shows. The first covers a kill too (revised before Stage 2, on 2026-12-04, at the user's request): a far one a rifle shot kills within 40 cells keeps its dimmed letter after the mark's 8 ticks, until it vanishes, and one a bomb's blast kills gets no mark of its own, the burst's floor mark and the BOOM balloon marking the burst. Each also takes in an older case with no mark at all (revised before Stage 2, on 2026-12-04, at the user's request): a far one a rifle shot hits or kills past 40 cells, and a creature drawn as art that the fist hits while it attacks.
- **A kill holds for a moment.** Kill a creature with the launcher (2): it stays where it fell, red and in pain, for a fifth to half a second (12 to 31 ticks), then vanishes. The tester says whether that reads as the creature dying, and whether it ever hid a live creature.
- **The border's bar** (portrait, landscape and desktop blocks). Turn on immortal mode (Shift+I), so no health drops, and tell the tester only to say "hit" whenever the player is hit, never where a cue appears. Play R8 at arm's length until at least 5 hits have landed. Scoring from the recording: run the session's `?record=1` replay through a Session (`src/core/replay/run.ts runReplay`, reading `Session.hurtBorder` after each tick; `docs/agents.md`) and list the ticks where it turns on; a "hit" within 1.0 s of one counts as noticed. **Pass:** noticed on at least 4 of 5 hits, by every tester, in each of the three blocks.
  - If a phone block fails: the band widens from 3 to 6 font px (`BORDER_FONT_PX`, `src/core/render/pixel-map.ts`, one constant and its tests), which costs nothing in flash safety, and the bar runs again on a new build.
  - If a phone block fails again: the brighter band (#ff8272, the hurt family's shade 2), safe by area instead of per pixel, goes back to the user to decide; it needs a flash budget of its own in the governor and the checker.
- **"For a moment".** After R8, ask: did the red border feel like a moment, or like it was on much of the time? In the four busiest committed replays it is red on 26–36% of the ticks (16 ticks from each hit).
- **Nothing hides an edge mark.** When a warning's attacker is off screen while the border is red, its edge mark (`<` or `>` in the edge column) still reads.

Pass: every tester names the head, arms and legs of both kinds at every size the block shows, the border passes its bar, and the tester says yes to the rest. A no gets a note with the replay and tick.

### Ammo, the drops, the out-of-ammo signal and the fist (all blocks)

Added before Stage 2, on 2026-11-26, when ammo's own look, the kills' drops, the out-of-ammo signal, the automatic switch, the slow refill, the fist and the kill counter arrived at the user's request (the plan's Phase 1 status, "Ammo's own look, drops, an out-of-ammo signal, the automatic switch, a slow refill, a fist and a kill counter"). The level's three pickups each sit in a closet of their own, 3 by 3 cells, behind a key door in the keys room's south wall (R6; the `pickups` scene spans the three closets): health `{+}` at (37.5, 30.5) behind the `!` door at (37, 28), ammo `{=}` at (41.5, 30.5) behind the `?` door at (41, 28), and armor `{+}` at (45.5, 30.5) behind the `&` door at (45, 28). So each is shown alone, through its own door, from a spot of its own in the keys room, one cell north of its door and 3 cells from the pickup, facing south (yaw 90): health from (37.5, 27.5), ammo from (41.5, 27.5) and armor from (45.5, 27.5), 4 cells apart along the wall. At a spot the pickup sits on the view's centre column, below the aim mark, once the door is open, and E there opens the door ahead at its first showing; from then on it stays open for the session, and its key is used up (revised before Stage 2, on 2026-12-03, at the user's request: a door used to start to shut 2.5 s after it had opened, and E opened it again, or kept it open). Take the three keys first (R6), and walk over none of the three pickups until the two items below that show them are done (`tests/docs/playtest-protocol.test.ts` checks the spots on the level, on every portrait preset). In each block the developer asks and notes the answers:
- **Ammo told from health** at a glance, at arm's length on an upright phone, in colour and monochrome, before trial 8 and before the tester is told the looks: at each spot in turn (health, ammo, armor), the developer presses E where the door is still shut (a door opened earlier in the block is open already: revised before Stage 2, on 2026-12-03, at the user's request), and the tester names the kind of the pickup seen through the door. A killed creature's drop (below) looks the same as the level's ammo.
- **`{=}` against `{+}`: trial 8 with braces** (portrait and monochrome blocks; the font protocol's flagged pair, `=` against `+`, which `docs/testing/device-protocol.md` runs as a single glyph, here with its braces, as the game draws a pickup). First tell the tester the two looks: `{+}` is health, `{=}` is ammo. Ten showings in this fixed order, the same for every tester: health, ammo, ammo, health, ammo, health, health, ammo, health, ammo. For each the tester looks away while the developer moves the player to that pickup's spot (above), presses E if its door is still shut, and lines the pickup up under the aim mark; an opened door stays open for the session, so after a door's first showing the showings look through it open (revised before Stage 2, on 2026-12-03, at the user's request: after "Ammo told from health" every door is open already); then the tester looks, the phone upright at arm's length, and says "ammo" or "health". **Pass:** at least 9 of 10 right, in colour and in monochrome, for each tester. If it fails, ammo becomes `{:}` in the next build (`AMMO_MID` in `src/core/typeset/actor-pass.ts`, one constant and its tests; no rule changes), and the trial runs again.
- **The out-of-ammo box is noticed.** Turn immortal mode on (Shift+I), then hold Space with the rifle until the ammo runs out (the top line, top left, shows `AM` in every build; revised before Stage 2, on 2026-12-04, at the user's request: this was the preview build's readout). The tester, not told where the cue appears, says "out" as soon as they see the gun is out of ammo: noticed within about 1 s of the last round (the replay's tick against the call), on a phone held upright at arm's length and on a desktop, in colour and in monochrome. The tester says whether the white box could be taken for a hit (it is never red).
- **The countdown is understood.** With the box showing `OUT OF AMMO`, `+5 in Ns` and `3 fist`, the tester says what will happen and when: 5 rounds come back after the seconds counted down (5 s of play; a pause stops the count), and 3 is the fist. When the 5 rounds land the box turns to `LOW AMMO` / `2 needs 5`: the tester says why 2 does nothing.
- **The fist is found from the legend.** Before the ammo first runs out, ask how to fight without ammo: the tester finds `3 fist` in the strip below the view or on the start dialog, without being shown.
- **A punch reads as a punch** at every size the block shows (on the desktop, lower the window's height as for the weapon above). Press 3 and tap Space: the fist rises, falls back and comes to rest one row low, with a one-cell dark rim above its knuckles at rest; the tester says whether it reads as a punch and whether the rim at rest looks wrong. Then punch a gunner until it dies (2 blows) while walking and turning: the tester says whether moving during a strike feels right.
- **The fist's numbers** (tuning keys, judged here: `FIST_PERIOD_TICKS` 20, a strike every third of a second; `FIST_DAMAGE` 10; `FIST_REACH` 1 cell; the blow lands at once): the tester says whether the fist is too slow or too fast, too weak or too strong, and whether its reach feels like arm's length. A retune is a tuning change bounded by its tests plus the session goldens' `tuning=` re-bless.
- **A drop is seen and taken.** Kill a creature: its 10 rounds lie where it fell, drawn as ammo; walking onto it takes it, and with the box up the box changes (hidden at 6 rounds or more).
- **The kill count reads at a glance.** At any moment, ask how many creatures the tester has killed: they read `KILLS n` at the bottom left without searching.

Pass: trial 8 with braces passes, every tester finds the fist from the legend, and says yes to the rest. A no gets a note with the replay and tick. These items sit beside the red border's bar above, which comes from the previous change.

### The slow turn and strafe, and Shift (all blocks)

Added before Stage 2, on 2026-11-26, when the keyboard's turn and strafe became slower without Shift at the user's request (the plan's Phase 1 status, "A slower keyboard turn and strafe, with Shift for the full rates"). The numbers to judge: the fine phase (4°/s for 8 ticks), the ramp (24 ticks), the cruise (40°/s; the legibility alternative is 20°/s) and the strafe (half a walk; the alternative is three eighths). A retune is a tuning change bounded by its tests plus the session goldens' `tuning=` re-bless; no replay moves, since replays carry their own amounts. The developer asks and notes:
- **Aiming far, by taps** (portrait phone and desktop blocks). From the corridor's west end (3.5, 14.5), facing east, with immortal mode on, the tester puts the aim on the corridor's far gunner (76.5, 14.5) by taps of Left or Right without Shift, firing after each tap, and the developer records the shots and the seconds to the first hit (from the replay). Read the portrait figure against the design's scripted aiming session: 97.3–99.5% of its runs hit within 8 shots with a quarter-column eye, 89.2–97.7% with a half-column eye.
- **A half turn** without Shift and with it: the tester turns 180° each way and says how each feels (about 4.8 s without Shift, 1.5 s with it).
- **Releasing Shift near a target.** The tester sweeps toward a far target with Shift held, releases Shift near it while still holding the turn key, and says whether the turn slows enough to stop on it (the turn goes on at the hold's own slow rate, the cruise after about half a second, not the fine start).
- **The feel:** the tester says whether the start feels too sticky, the cruise too slow or too fast, and the strafe too slow.
- **Shift is found** from the legend or the start dialog without being told.
- **Accidents with Shift held:** note any accidental copy (C) or immortal toggle (I) while the tester holds Shift for speed.
- **Windows** (once per gate, a Windows tester): play a minute holding the right Shift (Controls, above), and note whether the Filter Keys question came up and was answered.

### The map (all blocks)

Added before Stage 2, on 2026-11-28, when the map in the view's lower-right corner arrived at the user's request (origin R25; the plan's Phase 1 status, "A map in the lower-right corner, two rooms deep"). It is heading-up: the white arrowhead at its centre is the player, always pointing the way the player faces, and the rooms turn and slide under it; it shows the player's room and the rooms one or two doorways away, behind shut doors too, every live enemy in them as a dot, seen or not, and every pickup and key as a mark. In each block the developer asks and notes the answers:
- **The nearest enemy, by the map** (portrait and landscape phone blocks, at arm's length; colour and monochrome blocks). In the lit room at the start, and in the crowd room after R7, the tester looks only at the map and says, within about 1 s, which way the nearest enemy dot is from the arrowhead (ahead, left, right, behind), and turns to face it: the turn needed is the dot's angle from straight up.
- **The nearest ammo, by the map.** In the keys room with the doors open (R6), and after a kill with its drop on the floor, the tester finds the nearest `=` on the map and says where it is.
- **Each mark told apart** in colour and monochrome: an enemy (a small solid dot), health (a thin cross `+`), ammo (two bars `=`), armor (a shield), each key (`!`, `?`, `&`), a shut door (a filled block in the wall line), a locked door (its key's sign between two bars, told from the key itself, which has no bars), and the arrowhead. The tester names each the first time it shows, and says whether a locked door reads as a door.
- **The dots are seen at all** on a phone at arm's length: in the lit room and the stress arena (R8) the tester points out each dot. If testers miss them on a phone, the escalation is 3×3 dots at 4 px a world cell, on phones only.
- **Turning and walking with the map.** Turn without Shift (the fine start, then the 40°/s cruise) and with it (120°/s), with reduced motion off and then on (`?reducedMotion=1`; the map keeps turning, as the 3D view does): the tester says whether the map still reads while turning, and whether it causes any discomfort at Shift's rate, where most of its pixels change every tick. Walking slides it; ask the same.
- **Its size and scale** on a phone: whether the map is too small, too large, or shows too little (3 font px a world cell shows the player's room and the near part of its neighbours), and whether the corner hides anything the tester wanted to see in the 3D view.
- **Openings that are not passable:** the window between the stairs room and the keys room (32, 20) and the crowd pen's sill are drawn as openings, since the map draws no heights; the tester says whether either misleads them.
- **The walls' contrast:** in daylight or bright room light (one block, phone), whether the map's dim grey walls still read.
- **Frame time on the floor device** with the map drawn (the device protocol's run): note it beside the run, since the map adds a raster to every frame.

Pass: every tester names each mark in colour and monochrome, finds the nearest dot's direction within about 1 s, and reports no discomfort. A no gets a note with the replay and tick.

### Doors, locked doors, switches and lifts (all blocks)

Added before Stage 2, on 2026-11-28, when the doors arrived at the user's request ("I cannot find the door that the key opens. The doors should be clearly distinguishable on the wall. It should be also distinguishable on the map."; origin R7, R1's door frames; the plan's Phase 1 status, "Doors you can find, on the wall and on the map"). Every door is a field of its reserved sign, framed by door-brown brackets `[ ]` on the wall beside it and a lintel `_` above it where the room is taller: `=` on a plain door, and on a locked door its key's sign, `!`, `?` or `&`, the symbol inside the key pickup's braces, in the key's colour. A switch's face is a field of `^`, a lift's riser and top fields of `~`. On the map a shut door is a door-brown block in the wall's line, a locked door its key's sign between two bars, an open door a gap. Nothing changes once a key is held. In each block the developer asks and notes the answers:
- **Find the key's door** (the user's item; portrait phone and desktop blocks, in colour and in the monochrome block). In the keys room (R6), the tester takes one key, not told which door it opens, then finds its door, first on the wall and then on the map, and says "there" at each. Time each from the take to the call (the replay's ticks against the call), and note a wrong door. Repeat with another key in mono. Run it before that key's door has been opened in the session, or after a reload: an opened door stays open, its sign gone and its frame around the gap (revised before Stage 2, on 2026-12-03, at the user's request).
- **A door reads as a door** near and far, shut, opening and open: R4's mech-room door from the corridor (no lintel on that side, the posts close it) and from the mech room, the keys room's three from the room and from the corridor at about 13 cells (where they are their signs under their lintels, with no brackets), and an open door's frame around the gap. The tester names each: door, locked door (which key), switch, lift. A door is shut only until it is first opened, so the shut views come first in a block, or after a reload (revised before Stage 2, on 2026-12-03, at the user's request): from the mech room, the mech-room door is open.
- **`&` against `#`** (the monochrome block, a phone at arm's length): the `&` door, beside the keys room's lit wall, where the wall draws `#` close up at a grazing angle. The tester says whether the `&` field ever reads as wall. `&` is the reserved glyph the legibility screen rates closest to `#`.
- **`^` and `~` beside their look-alikes:** the switch's `^` field (R4) with a shot's impact mark `"` beside it (fire at the wall next to the switch), and the lift's `~` field with the aim mark's `-` and a projectile trail's `-` near it. The tester says whether either is ever taken for the other. If a playtest finds `&`, `^` or `~` unreadable, the fallback, a 2-cell pattern or a new glyph, is the user's choice; note which and where.
- **A shut door on the map in black-and-white mode** (the monochrome block): door-use's plain door seen on the map from the corridor, before it is first opened (revised before Stage 2, on 2026-12-03, at the user's request: this read "from the corridor and from the mech room", but an opened door stays open, so from the mech room it is a gap). In mono its block is the wall's grey, a filled block in the thin wall line; the tester says whether it reads as a door.
- **A door in a dark room:** no door on the test level stands in a dark room, so this item runs on the first level that has one, and meanwhile on the dimmest door there is. The tester says whether a door in dim light still reads: the frame and a plain door dim with their wall, a locked door's sign keeps its key's colour, and in total darkness a door is blank like its wall.

Pass: every tester finds each key's door on the wall and on the map, in colour and in mono, and names every door kind. A no gets a note with the replay and tick.

### Doors stay open once opened; a key opens one door (all blocks)

Revised before Stage 2, on 2026-12-03, at the user's request: added when doors began to stay open once opened ("The door once opened by a player should never close. After opening the door the key should not be with the player anymore."; origin R24; the plan's Phase 1 status, "A door, once opened, stays open, and a locked door's use takes its key"). A door the player opens, plain or locked, by E or through a switch, never closes again for the rest of the session, until the page reloads or closes, whether or not the player goes through it; opening a locked door uses up its key; and a second key of a kind already held stays on the floor until the held one has been used (no level has one yet). Lifts still go down and come back up. The top line, top left, in every build, ends with the keys held, `K` and then `1`, `2` or `3` for each key held and `-` for each not (`K-2-` with key 2 alone; revised before Stage 2, on 2026-12-04, at the user's request: the normal game showed no held key, and only the preview build's debug readout did). In each block the developer asks and notes:
- **The user's check** (the desktop block, and the user on the dev server): open the mech-room door (R4), walk through, turn round and wait 10 s: it never closes. Open each key door (R6): it stays open, and the top line drops that key as the door starts to open (`K-2-` to `K---` for key 2). Reload the page: every door is shut again and every key back on the floor.
- **The rooms behind the doors** (R4, R6): creatures can follow the player through any door that has been opened, so the mech room and the closets are no refuge once open; the tester says whether that changes how they play.
- **A use that does nothing**: E at an open door, or at a locked door without its key, still shows nothing; note whether a tester expects a cue.

Pass: every opened door stays open, in every block, and the top line drops each key as its door opens. A no gets a note with the replay and tick.

### Turning and strafing (all blocks)

After each block, ask: "Did anything make you uncomfortable, dizzy or tired? Did the walls seem to crawl or shimmer while you strafed? Did the view step or jump while you turned?" Pass: no tester reports discomfort, nobody reports crawling walls, and nobody sees stepping while turning at either keyboard rate, without Shift and with it (origin R12).

### Look check (once per gate)

The developer and one tester compare the game with each still in `reference-stills/`, at the same scene and pose, covering only the elements tagged with stages delivered so far. Each still is approved or gets a note on what differs. Stills 05 and 08 are drawn as a whole 60x22 view, so their rifle has the small size a 60x22 grid gets: on a device compare the weapon's shape and the aim mark's place, not their size (the stills' README, "The overlay in a crop"). No still draws the creature art, which arrived before Stage 2 (2026-11-24): compare a creature's letter, case and outline there, and judge the art with the items above. No still draws the map either (2026-11-28, before Stage 2): the stills are crops of the 3D view's cells, and the map is drawn over them; judge it with its items above.

## Recording sheet

One sheet per tester per gate.

Gate: ____  Commit: ______  Date: ______  Tester: ______  (developer? y / n)
Device and OS: ______  Distance start / mid: ____ / ____ cm  Correction: ______  1 M line at 40 cm: ______  Self-reported CVD: ______
Display set (50%, auto-brightness off, True Tone and Night Shift off, no Low Power Mode): ☐  Screen and voice recording on: ☐  `?record=1`: ☐
Keyboard (model, paired or built in): ______  Chord check (Up+Left+Space, A+Right+Space) passed: ☐

**Threat calls** (one row per enemy per block; failed rows cite the replay and tick)

| Block | Route | Enemy (species, alert) | First visible tick | Called as | Correct | Latency (s) | ω (°/s) | Replay + tick (if failed) |
|---|---|---|---|---|---|---|---|---|
| | | | | | | | | |

**Crowd (R7)**

| Block | Phase | Correct / 7 | Total time (s) | Confusions |
|---|---|---|---|---|
| | unalerted | | | |
| | alerted | | | |

**Hitscan warning** (portrait)

| Trial | Delay (s) | Noticed (≤ 1.0 s) | Reaction (s) | False alarms before it |
|---|---|---|---|---|
| 1 | 4.2 | | | |
| 2 | 6.8 | | | |
| 3 | 3.5 | | | |
| 4 | 7.4 | | | |
| 5 | 5.1 | | | |
| 6 | 3.9 | | | |
| 7 | 6.2 | | | |
| 8 | 7.9 | | | |
| 9 | 4.6 | | | |
| 10 | 5.7 | | | |

Total noticed: ___ / 10 (pass ≥ 9).

**The weapon, the aim mark and the trace** (per block): weapon named at each size: large ☐ medium ☐ small ☐ tiny ☐  kick ☐  rifle lowered reads ☐  aim mark: lit wall ☐ dark floor ☐ mono ☐  a trace per shot ☐  impacts near ☐ far ☐ beside a creature ☐  muzzle cell ☐  `IMMORTAL` shown ☐ announced ☐  stats read ≤ 1 s: phone ☐ desktop ☐ mono ☐  `HP -n` reads as "would be dead" ☐  health pack stays, taken at the switch-off ☐  notes: ______

**Shapes and the red cues** (per block): head, arms and legs named, gunner and spitter, at 2 rows ☐ 3 ☐ 5 ☐ 8 ☐ 12 ☐ 16 ☐  poses ☐  red hit near ☐ far (letter alone) ☐ warning's ink ☐  mono: hit shows ☐  kill held ☐  border noticed ___ / 5 (pass ≥ 4; portrait, landscape, desktop)  missed hits (replay + tick): ______  "a moment"? ______  edge mark reads under the border ☐

**Ammo and the fist** (per block): ammo told from health ☐ mono ☐  trial 8 with braces, colour ___ / 10, mono ___ / 10 (pass ≥ 9; portrait and mono blocks)  out-of-ammo box noticed ☐ (≤ 1 s; replay + tick: ______) mono ☐  never taken for a hit ☐  countdown understood ☐  fist found from the legend ☐  punch reads, at each size: large ☐ medium ☐ small ☐ tiny ☐  rest rim acceptable ☐  fist's numbers: speed ______ damage ______ reach ______  drop seen and taken ☐  kill count read at a glance ☐  notes: ______

**The slow turn and Shift** (per block): far gunner by taps, shots ___ seconds ___ (portrait and desktop)  half turn without Shift ______ with Shift ______  Shift released near a target slows enough ☐  start too sticky? ______ cruise ______ strafe ______  Shift found unprompted ☐  accidental C or I with Shift held: ______  Windows, a minute of right Shift: Filter Keys question? ______

**The map** (per block): nearest dot's direction ≤ 1 s ☐ mono ☐  nearest `=` found ☐  marks named: enemy ☐ health ☐ ammo ☐ armor ☐ keys ☐ shut door ☐ locked door ☐ (told from its key ☐)  dots seen on the phone ☐  reads while turning: slow ☐ Shift ☐ reduced motion ☐  discomfort at Shift's rate? ______  size and scale: ______  corner hides something? ______  window or sill misleading? ______  walls in daylight ☐  floor-device frame time: ______

**The doors** (per block): key's door found on the wall ___ s, on the map ___ s, mono ___ s / ___ s  wrong door? ______  door kinds named near ☐ far ☐ opening ☐ open ☐  `&` against `#` in mono reads ☐  `^` against `"` ☐  `~` against `-` ☐  shut door on the mono map reads ☐  dim-room door reads ☐  notes: ______

**Doors stay open** (per block; revised before Stage 2, on 2026-12-03, at the user's request): the mech-room door stays open ☐  each key door stays open ☐  the top line drops its key ☐  a reload starts over ☐  the rooms behind the doors: ______  a cue expected for a use that does nothing? ______

**Comfort** (per block): discomfort? ______  crawling or shimmering walls? ______  stepping while turning without Shift? ______ with Shift? ______

**Look check** (gate reviewer only): still → approved / note.

| Still | Approved | Note |
|---|---|---|
| 01-lit-room | | |
| 02-dim-room | | |
| 03-dark-room | | |
| 04-crowd | | |
| 05-corridor | | |
| 06-door | | |
| 07-key-doors-pickups | | |
| 08-close-combat | | |
