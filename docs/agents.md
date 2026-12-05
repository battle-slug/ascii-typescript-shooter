# Driving glyph as an agent

Everything that plays the game goes through one DOM-free entry point,
`src/core/session.ts`: the browser (`src/web/main.ts`), the frame goldens, the
replay hashes, `tools/play.ts`, `tools/bench.ts`, `tools/alloc-check.ts`, the
browser test harness (`src/web/harness.ts`) and `window.__glyph`. If you can
drive a Session, you can drive every one of them, and a frame you see in Node is
byte-for-byte the frame the browser shows in lockstep.

## The Session

```ts
import { createLockstepClock } from './src/core/session.ts';
import { createSession } from './src/core/dev-formats.ts';   // a Session with the dev formats (below)

const s = createSession({ level: levelText, seed: 42, layout: 'pixel4a-portrait', name: 'my-run' });
s.step({ move: 1, strafe: 0, turnBam: 0, fire: 0, use: 0, weapon: 0 });   // one tick, then a typeset
s.step(intents, { render: 'every' });  // 'last' (default) | 'every' | 'none'
s.frame('text');       // copy text: the 3D view band, ASCII only
s.frame('annotated');  // JSON: text rows, fg as family.shade, reverse cells, entities
s.frame('golden');     // golden frame v1 (header, glyph, fg and semantic planes)
s.frame('cells');      // the CellView (typed arrays)
s.state();             // debug truth: player (health, armor, ammo, weapon, keys, immortal, fireCooldown, refill,
                       // shot, struck, kills, immortalHits, wouldHealth, wouldArmor), doors and lifts, creatures,
                       // projectiles, pickups (the drops among them), hitscan warnings, the warn queue and this
                       // tick's hits
s.immortal;            // immortal mode is on (a getter that allocates nothing, unlike state())
s.hurtBorder;          // the frame border shows a player hit (BORDER_TICKS from the last; allocates nothing)
s.kills;               // the creatures killed, every one the player's (allocates nothing)
s.ammoState;           // the out-of-ammo signal's state (core/input/status.ts; allocates nothing)
s.health; s.armor;     // the top line's health, never below 0, and armor, frozen while immortal (allocate nothing)
s.ammo; s.weapon;      // its rounds, 0 to 200, and the weapon in hand, 1 to 4 (allocate nothing)
s.keys;                // its keys: the Tag.key1..3 bits held, 8, 16 and 32 (allocates nothing)
s.immortalHits;        // immortal mode's hits since the switch-on, 0 while off (allocates nothing)
s.wouldHealth;         // the health at the switch-on less what those hits would have taken (allocates nothing)
s.map;                 // the map in the view's lower-right corner: its plate, its square and the room kinds (below, The map)
s.setOptions({ mono: true, degradeStep: 1 });     // render only; never touches the sim
s.setLayout('pixel4a-landscape');                 // or { devW, devH } in device pixels
const snap = s.snapshot(); s.restore(snap);       // deterministic bytes: sim + render state (below)
s.simHash(); s.planeHashes();                     // what replay/run.ts records per tick, beside mapHash(s.map.plate)
```

- **Lockstep.** Nothing happens between calls: a Session has no clock. `step()`
  runs one sim tick per intent and typesets once (at the last tick by default).
  `createLockstepClock(session, next, onFrame)` is the manual clock: `advance(n)`
  runs n ticks with one typeset each, and does nothing while paused. Each tick
  takes `next(first)`, `first` true only for the call's first tick, as a
  frame's first tick takes the keyboard's latched presses.
- **Errors.** A bad level, layout, option, intent or snapshot throws
  `SessionError` and changes nothing.
- **The dev formats** (revised before Stage 2, on 2026-11-26, and for the
  snapshot codec on 2026-11-27, at the user's request; the plan's page-size
  follow-up): the golden and annotated frames, `planeHashes()`, `state()`'s
  summary and the snapshot codec behind `snapshot()`, `restore()` and
  `simHash()` live in `src/core/dev-formats.ts` (`DEV_FORMATS`), which
  `SessionConfig.devFormats` hands the Session. Its `createSession` is
  `session.ts`'s with them, and every test, tool and helper that reads them
  makes its Session through it (`replay/run.ts`, `tools/play.ts`, the bots,
  `web/harness.ts`); `main.ts` passes them only behind `__DEV_TOOLS__`, so the
  dev and preview builds have the whole API, `window.__glyph.session`'s
  included, and production bundles none of their code
  (`tests/build/dist.test.ts`; `tools/dist-check.ts DEV_FORMAT_MARKS`, and
  `SNAPSHOT_CODEC_MARKS` for the codec's refusals). The production page calls
  none of the seven: it reads the frame as `'cells'`, copy reads `'text'`, and
  nothing in it snapshots, restores or hashes the sim. The codec reaches the
  Session's state through one `SessionIO` object
  (`session.ts`), which only a Session given the formats builds, the one path
  from them into its private state: the sim, the flash governor, the actor
  pass's render state, the shot and hit records and the grid's projection,
  the option bits, the degrade step and the untypeset ticks, a restore's
  `set()` (the options from their bits, the degrade step and the untypeset
  ticks, the `options` getter's object rebuilt on its next read) and the
  Session's typeset. The snapshot's bytes are the same wherever the codec
  lives. Without the formats `frame('golden')`, `frame('annotated')`,
  `planeHashes()`, `state()`, `snapshot()`, `restore()` and `simHash()` throw
  `SessionError`, naming the call and the dev formats, and change nothing; the
  copy text, the cells and every getter are the same either way
  (`tests/session/dev-formats.test.ts`).
- **Layouts** are the presets in `src/core/layout/presets.ts` (one per device row
  of the plan's layout table), or a size the solver turns into a grid, or a
  solved `Layout` (the browser's). A layout object must pass
  `layout/solve.ts layoutError` (integer sizes, a 6s × 12s cell, 1..maxCols
  columns, 1..`LAYOUT_MAX_ROWS` rows); `setLayout` builds the new caster and
  buffers before it replaces anything, so a failed call leaves the session as
  it was.
- **Snapshots** (version `SNAPSHOT_VERSION`, 7) hold the sim, the options, the
  degrade step, the flash governor, the actor pass's render state (the crowd's
  sticky offsets, the approach-cue and pickup-form latches and the creature
  art's size list, `typeset/actor-pass.ts encodeActorRender`, behind the grid
  they were typeset on), the shot record (below, 5,953 bytes) and, last, the
  hit record (`src/core/render/hit-record.ts`: each creature's and the
  player's last hit tick, then immortal mode's ledger, the hits since the
  switch-on and the health and armor the mode kept off them; 20 + 4n bytes for
  n creatures, the ledger last; revised before Stage 2, on 2026-11-26, at the
  user's request). A restore re-renders
  the frame of the snapshot tick, and the run on from it is the uninterrupted
  run's, frame for frame (`tests/session/snapshot.test.ts`). Restored into
  another grid, whatever the session held before, the snapshot is a layout
  change at its tick: its latches carry, the sticky offsets and the size list
  start afresh, the restore's typeset latches them on the new grid as the
  layout change's typeset does, and the session keeps all that typeset leaves,
  the flash governor advanced by the snapshot's untypeset ticks too, so the run
  on from it is the layout change's, byte for byte but for its frames'
  `layoutId` (`cells/buffer.ts FrameMeta`), which counts each session's own
  layouts (`tests/session/restore-grid.test.ts`); the shot record (world points) and
  the hit record (ticks and counts) are kept. Another version, versions 4, 5
  and 6 included, is rejected (`'unsupported snapshot version'`, naming both
  versions), and so is a bad shot record (`'snapshot has a bad shot record'`)
  or hit record (`'snapshot has a bad hit record'`: another length, another
  creature count than the level's, or a ledger the snapshot's own sim, its
  immortal mode and armor, cannot hold). `snapshot()`, `restore()` and
  `simHash()` are dev formats (above): a Session made without them refuses
  each.
- **The shot record** (`src/core/render/shot-record.ts`): the player's last 96
  shots, the fewest that keep a launcher shot, under continuous rifle fire
  after it, through its shell's longest flight (its time-out, about 180 cells
  out) and its burst's impact mark: render state the Session keeps from the
  sim's shot report (`sim/actors.ts`: this tick's shot, its aim target and
  where autoaim aimed, and the stops of the player's shells; derived and never
  encoded, so `simHash` and every hash file are unchanged), read after every
  sim tick on every `step()` path, so a list or `render: 'none'` misses no
  shot. A rifle hit ends where autoaim aimed (the target's distance along the
  aim, at its mid-height); a miss at the first cell that blocks the aim at eye
  height, or 40 cells out (far; a hit beyond 40 is far too); a launcher shot
  is a launch until its shell stops, then a burst at the stop point. A throw
  of the bomb (revised before Stage 2, on 2026-12-03, at the user's request) is a toss (kind 6) until the bomb
  stops, then a boom (kind 7) at its burst: an impact at ages 0-7 and a
  `ShotKind.boom` row at ages 0 to `BOOM_TICKS` − 1 (60, a second), which the
  page's balloon pass draws (below, The BOOM balloon); it draws no trace.
  `fillShotView` turns it into a typeset's `ShotView` (`render/contracts.ts`):
  traces at ages 0-3, impacts at 0-7, which the overlay draws (below, the shot
  trace).
- **The hit record** (`src/core/render/hit-record.ts`; revised before Stage 2,
  on 2026-11-24, at the user's request): render state the Session keeps for
  the two hit cues, each creature's and the player's last hit tick (mod 2^32,
  0 for none). Around every sim tick on every `step()` path, `hitBeforeTick`
  copies the creatures' health and `recordHits` stamps each creature whose
  health fell (only the player's rifle, shells, fist and bombs' blasts lower
  it, so a dead creature's stamp is its kill) and the player when the sim's `hurtN` counted
  a hit. `ActorState.hurtN` (`sim/actors.ts damagePlayer`) counts this tick's
  hits that landed on the live player, a gunner's shot, a spit or a spawner's
  shell, immortal mode's included and none after death; it is derived and
  never encoded, so `simHash` and every hash file are unchanged. Beside it
  `ActorState.hurtDamage` and `.hurtAbsorb` sum the same hits' damage and the
  share of it armor would take (each hit's `floor(damage /
  ARMOR_ABSORB_DIVISOR)`), derived and never encoded too. From them
  `recordHits` keeps immortal mode's ledger (revised before Stage 2, on 2026-11-26, at the user's request): while the mode is on, the
  hits landed since the switch-on (`immHits`) and the health and armor the
  mode kept off them (`keptHealth`, `keptArmor`), armor taking a tick's share,
  `min(hurtAbsorb, the would-be armor)`, while it lasts and health the rest.
  Nothing changes the real health or armor then, so the would-be health is
  the real health less `keptHealth`: the health at the switch-on less what the
  hits would have taken, below 0 too, with no pickup moving it. Every tick
  that ends with the mode off zeroes the ledger, so each switch-on starts at 0
  with its own tick's hits counted, and the switch-off tick's hits are mortal.
  The hits and the health kept saturate at `LEDGER_MAX` (999,999).
  `Session.immortalHits` and `Session.wouldHealth` read it without
  allocating (the real health while the mode is off), and so do
  `state().player.immortalHits`, `.wouldHealth` and `.wouldArmor`. Before every
  typeset `fillHurtView` fills the frame's `HurtView` (`render/contracts.ts`):
  each live creature's ticks since its last hit while under `HURT_TICKS` (12),
  by entity id (`HURT_NONE` otherwise), and the dying rows, each killed
  creature where it fell, on every typeset at a tick t < M, M the first
  multiple of `SIZE_EPOCH_TICKS` (20) at or after the kill + `HURT_TICKS`.
  `Session.hurtBorder` is true for `BORDER_TICKS` (16) ticks from the
  player's last hit; main.ts gives it to the renderer with every frame it
  uploads (below, the frame border).
- **Options** (`src/core/options.ts`, `OPTION_DEFS`) are `mono`, `reducedFlash`,
  `reducedMotion` (booleans), `threatPreset` (`'default'`, `'deutan'`,
  `'protan'`, `'tritan'`: palette row 2) and `cvd` (`null`, `'p'`, `'d'`, `'t'`:
  the `?cvd=` view, palette row 3). Each has one URL key, URL policy, debug key,
  value list (the first is the default) and `FrameMeta.options` bit field
  (mono 1, reducedFlash 2, reducedMotion 4, threatPreset bits 3–4, cvd bits
  5–6, each the value's index). They are render-only: on the CPU they change
  nothing but `meta.options` (the GPU sink picks the palette row and rows 2
  and 3 from them), never `simHash`. In Stage 1 `reducedFlash` and
  `reducedMotion` have no effect of their own yet (task 2.6 dims the muzzle
  light, task 3.3 turns off bob and shake); their goldens are
  `tests/golden/session/stress-arena.reduced-*.frame.txt`. The creature art and
  both hit cues read no option, so their cells are the same under every option
  set, and reduced-flash keeps them, since neither is a flash (revised before
  Stage 2, on 2026-11-24, at the user's request); the mono and `?cvd=` rows
  draw the hurt family as they draw every entry, and no threat preset changes
  it. A bad option throws `SessionError`. There is no `weapon` option (show, lower, hide) yet (plan
  task 2.5): the weapon and the aim mark are drawn under every option.
  The degrade step names levers in order: step 1 engages
  `degrade.rangeCut`, step 2 also `degrade.cellLight`. The browser's latch is off
  in a Session, so you set the step yourself.

## TickIntent

`{ move, strafe, turnBam, fire, use, weapon, toggleImmortal? }` (`src/core/sim/input.ts`):

| field | values | meaning |
|---|---|---|
| `move` | −1, 0, 1 | back, stop, forward (`PLAYER_WALK_PER_TICK` cells a tick) |
| `strafe` | a multiple of 1/8 from −1 to 1 | the step screen-right this tick (negative: left), as a fraction of `PLAYER_WALK_PER_TICK`: −1 and 1 a walk left or right, 0 none, 0.5 half a walk. The keyboard strafes half a walk (`KEY_STRAFE_SLOW`) without Shift and a whole walk with either Shift key held; `Session.step` rejects anything else (a string, NaN, 0.3, 1/16, 2). A replay with a fractional strafe is written `intent=v4` |
| `turnBam` | Int32 | turn this tick in BAM, 2^32 per full turn; positive turns right (screen-right). The keyboard turns `KEY_TURN_BAM_PER_TICK` = 23,860,929 a tick (120°/s) with either Shift key held (revised before Stage 2, on 2026-11-26, at the user's request). Without Shift a held turn key starts fine and speeds up, by the ticks it has been held (`src/core/sim/input.ts keyTurnBam`): `KEY_FINE_TURN_BAM_PER_TICK` = 795,364 a tick (4°/s) for its first `KEY_FINE_TURN_TICKS` (8) ticks, then a straight ramp over `KEY_TURN_RAMP_TICKS` (24) ticks to `KEY_SLOW_TURN_BAM_PER_TICK` = 7,953,643 (40°/s), which it keeps: 90° in 2.55 s. A quarter turn is 1,073,741,824 |
| `fire` | 0, 1 | fire the selected weapon while held (weapon 1 every `RIFLE_PERIOD_TICKS`, 6, for 1 ammo; weapon 2 every `LAUNCHER_PERIOD_TICKS`, 40, for 5), if there is ammo; with weapon 3 strike with the fist every `FIST_PERIOD_TICKS` (20) at any ammo (revised before Stage 2, on 2026-11-26, at the user's request): the blow lands at once on the creature the rifle would hit (`aimTarget`: the nearest live one in front whose centre lies within its radius of the aim ray) when it stands within `FIST_REACH` (1 cell) along the aim, for `FIST_DAMAGE` (10), so 2 blows kill a gunner and 3 a spitter. A strike spends no ammo and is no shot: no shot report, trace, muzzle light or noise (a creature it hurts is alerted). The player walks and turns through it, as through any shot. With weapon 4 throw the bomb every `BOMB_PERIOD_TICKS` (60) for `BOMB_AMMO` (20) rounds (revised before Stage 2, on 2026-12-03, at the user's request): a projectile of the player's (`fromPlayer` 2) from the eye along the aim at `BOMB_SPEED` (0.2 cells a tick), falling `BOMB_FALL` faster every tick and never rising, so with the rifle's aim target in reach it lands at that creature's feet, and else about 7.9 cells out on level ground (short of a target farther off, or up on a raised floor). A wall, a shut door, a riser or the grid's edge in its way drops it at that foot; it bursts only on a floor, and every live creature within `BOMB_RADIUS` (4 cells) of the burst dies, whatever stands between, through `damageCreature`, so its drop, its red hit and `KILLS` follow; never the player. A throw reports shot 4 and makes a noise, as the burst does, but lights no muzzle. One cooldown serves every weapon, so a switch never skips the recovery of the shot just fired: after a launcher shot the rifle first fires 40 ticks later (the weapon view draws it lowered meanwhile). A launcher shot that finds all `MAX_PROJECTILES` (64) projectile slots in use is not fired: no ammo is spent, no cooldown starts, and there is no muzzle light, kick or shot report; a held fire tries again on the next tick |
| `use` | 0, 1 | use, edge-triggered: a tick with 1 after a tick with 0 uses the first door, lift or switch within `USE_REACH` ahead. A use at a locked door opens it only while its key is held, and that use takes the key, on its own tick; a door, once opened, stays open for the rest of the session, so a use at an open door, like a refused one, does nothing and takes nothing; a switch drives every door or lift linked to it, needs no key and takes none (revised before Stage 2, on 2026-12-03, at the user's request; below, Doors and keys) |
| `weapon` | 0, 1, 2, 3, 4 | weapon select (0 = no change): 1 the rapid-fire hitscan, 2 the projectile launcher, 3 the fist (revised before Stage 2, on 2026-11-26, at the user's request), 4 the bomb (revised before Stage 2, on 2026-12-03, at the user's request). 2 under `LAUNCHER_AMMO` (5) rounds is refused, and 4 under `BOMB_AMMO` (20), with nothing on screen to say so, and the weapon in hand stays; a launcher left under 5 rounds by its shot, or a bomb under 20 by its throw, becomes the rifle on the next live tick (`sim/actors.ts selectWeapon`), lowered and rising as after any swap. Nothing switches back, and nothing selects the fist but 3, nor the bomb but 4 |
| `toggleImmortal` | 0, 1, or absent (0) | immortal mode's toggle, edge-triggered like `use`: a tick with 1 after a tick with 0 turns the mode on or off, first in its tick, so a hit or a pickup later in the same tick already sees it. While on, nothing changes health or armor (revised before Stage 2, on 2026-11-26, at the user's request), so the player cannot die and leaves the mode with the health and armor it entered with. No hit lowers them, but every shot still lands (a projectile is consumed, a gunner's hit is in `state().hits`). No health or armor pickup is taken: it stays on the floor, as a health pickup does at full health and an armor pickup at full armor (`state().pickups` lists it as not taken), and the switch-off tick, mortal from its start, takes one the player stands on. Ammo pickups, keys and drops are taken as usual. Turning it off leaves health and armor as they are. Off at every session start; a dead player's toggle does nothing. Each switch-on starts the hit count and the would-be health of the label's stats again, from the health at that switch-on (the hit record's ledger). A batch that repeats one intent (`step` with a list, `advance(n)`, a replay's `xN`) toggles once: two toggles need a tick with 0 between them |

The sim runs at 60 ticks a second. Yaw 0 faces east (+x); y grows south.
`toggleImmortal` is optional, so an intent written before it is still valid;
`Session.step` rejects any value but 0, 1 or absent.

**Doors and keys** (revised before Stage 2, on 2026-12-03, at the user's
request; origin R24; `sim/world.ts`, step 2 of `sim/state.ts`'s tick,
`sim/actors.ts takePickups`):
- **A door, once opened, stays open** for the rest of the session, until the
  page reloads or closes or Play again makes a new Session (revised before Stage 2, on 2026-12-03, at the user's request),
  whether a use or a switch opened it and whether or
  not anyone went through it. In `state().movers` a door's phases are
  `rest`, `active` (rising `DOOR_SPEED` a tick) and `open`, which it enters at
  its full travel and never leaves: an open door does nothing on any later
  tick, and a use or a switch leaves it as it is. A lift's are `rest`,
  `active`, `wait` and `returning`, as before: it waits `LIFT_WAIT_TICKS` at
  its bottom, a use re-arms the wait, and it lowers again rather than rise
  into a body. Only the player opens a door (creatures, projectiles and the
  map never do), and only a reload, a close or Play again ends a session.
- **The use that opens a locked door takes its key**: `useCell` returns the
  key bits held after the use and `stepSim` stores them in `sim.keys`, in
  step 2 of the tick of the press, before step 4 raises the door and step 9
  takes the pickups. So the state after that tick holds the key gone from
  `state().player.keys` (`Tag.key1` 8, `key2` 16, `key3` 32) and the door
  `active` at `DOOR_SPEED`. A refused press, a press at a door already rising
  or open, a plain door, a lift and a switch take no key. Every build shows
  the keys held on the top line (below, Input and pause; `Session.keys`):
  `K-2-` becomes `K---` on the frame of the press's own tick (revised before
  Stage 2, on 2026-12-04, at the user's request: production showed no held
  key, and dev and preview builds a used key in their debug line,
  `web/debug-hud.ts`, within 6 ticks).
- **A key of a kind already held stays on the floor** (`takePickups`), in
  normal and in immortal mode, until the held one has been used; it is taken
  then, so no key is lost and each key pickup opens one door. Every committed
  level has a key of its own, within reach, for each locked door
  (`tests/level/keys.test.ts`).
- **1,000 openings a run allocate nothing** (`tests/sim/door-open-calls.ts`,
  three in four of them locked doors opened with their keys, run by
  `tests/sim/world.test.ts` in a process of its own with its control): no
  alloc-check case presses use in its measured window, so this is the
  openings' allocation check.

**Drops, the refill and the kill count** (revised before Stage 2, on 2026-11-26, at the user's request;
`sim/actors.ts`, steps 9 and 9b of `sim/state.ts`'s tick; the switch is the
`weapon` row's, above):
- **Every creature that dies leaves `AMMO_DROP` (10) rounds where it fell,**
  whoever killed it: the rifle, a shell (one that lands after the player
  died included), the fist or a bomb's blast. Only the player's weapons
  lower a creature's health (`tests/sim/only-the-player-kills.test.ts`). The drop can be taken
  from the kill's own tick, never expires and is taken as an ammo pickup is:
  within 0.5 cells of the player's centre (its radius plus `PICKUP_RADIUS`),
  in 2D, after the level's pickups and in creature order, left on the floor
  at `AMMO_MAX` (200) and clamped to it below. No door shuts over a drop,
  since an opened door stays open (revised before Stage 2, on 2026-12-03, at
  the user's request; above, Doors and keys): only a restored state can hold
  one under a shut door, which keeps it until the door opens. The drop is the
  dead creature's own slot: it
  exists while the creature is dead and its taken byte is 0, at the death
  point (`ActorState.dX`, `dY`, derived from the body and never encoded). It
  joins `state().pickups` and the `PickupView` (entity `pickupId(a, nPickups +
  k)` for creature k), drawn as level ammo is. On the shipped level all 26
  creatures can die, so drops add at most 260 rounds there, but the crowd
  pen's 7 stand behind a sill no shot and no thrown bomb crosses: only a
  bomb's blast, which reaches through walls within `BOMB_RADIUS`, kills
  them, and their 70 rounds lie where the player can never go.
  `tests/level/drop-reach.test.ts` keeps every creature the player can hurt
  along a line of fire dying where its drop can be taken, and every thrown
  bomb bursting where the player can walk, on every level.
- **The slow refill** (`stepRefill`, after the pickups): a live player out of
  ammo counts the ticks, the last round's own tick counting 1, and
  `REFILL_TICKS` (300, 5 s of sim time) ticks after ammo first read 0 gets
  `REFILL_AMMO` (5) rounds; while it stays dry the count starts again. Any
  ammo (a pickup, a drop, the refill itself) ends the count, a dead player's
  stops where it was, and paused time runs no ticks. On the shipped level,
  fire held from tick 2 leaves 0 rounds on tick 296 and the refill lands on
  596.
- **The kill count** (`Session.kills`, `sim/actors.ts killCount`) is the
  creatures in state dead, from the encoded sim, so a restore restores it.

The new facts sit in bytes that stay 0 in every committed stream but the dry
run: the actor header's u16 @18 (the refill count in bits 0-8, the strike bit
at bit 9, bits 10-15 reserved and 0) and each creature's u8 @37 (its drop
taken, 1 only on a dead creature). `checkActors` refuses any other value, and
a state from before them restores with no count, no strike and every dead
creature's drop on the floor. So `SIM_STATE_VERSION` stays 3, and every
committed hash file's tick and sim columns are unchanged
(`tests/sim/combat-bytes.test.ts`).

Immortal mode is sim state
(the sim header's byte 54, the last tick's toggle, and the actor header's byte
17, the mode), 0 in a stream that never toggles: every committed hash and the
sim state version (`SIM_STATE_VERSION`, 3) stay as they were. A sim state with
health over `PLAYER_MAX_HEALTH`, armor outside 0 to `ARMOR_MAX`, or immortal
mode on a dead player is a bad combat state, which `decodeSimInto` (so every
restore) refuses: no tick can reach one (revised before Stage 2, on 2026-11-26, at the user's request). A snapshot from
before it (version 4) is refused all the same, since the shot record, the hit
record and then immortal mode's ledger moved snapshots on (The Session,
above).

The doors' rule (revised before Stage 2, on 2026-12-03, at the user's
request; above, Doors and keys) adds no byte either. `open` is the value 4
in a mover record's phase byte (byte 16 of its 24), and a used key clears
its bit in the header's byte 53, the keys held. `decodeSimInto` (so every
restore) refuses, as `bad mover k` with the sim untouched, a mover record no
tick can give: a phase over 4, a lift at 4, a door waiting or returning (2
or 3), a door with a timer, a door open short of its full travel, a mover at
rest with travel, a travel outside 0 to its span, or a cell whose restored
height is not the one its travel gives. An open door never writes its cells
again, so one restored shut would stay shut. A snapshot from before doors
stayed open that holds a waiting or closing door is refused for it. A sim
state from before doors stayed open whose doors are at rest or rising
restores, and a rising door latches open; a build from before refuses a
state with an open door. So `SIM_STATE_VERSION` stays 3 and
`SNAPSHOT_VERSION` 7, but the sim column of door-use, lift-ride and
key-doors moved (below, Replays).

## Replays

Plain text in `tests/replays/*.replay.txt`, parsed by `src/core/replay/format.ts`:

```text
#replay format=v1 intent=v1 level=typesetter-test seed=42 layout=pixel4a-portrait options=mono:0,reducedFlash:0,reducedMotion:0
# move strafe turnBam fire use weapon  [xN repeats]
1 0 0 0 0 0 x44
# mark face south
0 0 1073741824 0 0 0
```

- Six fields per line, integers but for a v4 strafe (below), and an optional
  `xN` (N ≤ 216,000); `#` comments; a
  `# mark <note>` line marks the current tick. At most 128 characters a line,
  216,000 ticks in all. `format=` must match and `intent=` be `v1`, `v2`, `v3`
  or `v4`;
  `build=` is informational. `options=` takes each option's value index
  (`threatPreset:N` and `cvd:N` are written only when not 0) and
  `degradeStep:N`.
- `intent=v2` adds a seventh field, `toggleImmortal`, before the `xN`: ` 1` on
  a tick that toggles immortal mode, left out at 0 (`0 0 0 0 0 0 1 x60` is
  sixty ticks of it, one toggle: the sim flips the mode on its rising edge).
  Under `v1` a seventh field fails its line, as it always did. A stream is
  written `v2`, with the columns comment
  `# move strafe turnBam fire use weapon [toggleImmortal]  [xN repeats]`, only
  when some tick toggles; every other stream is written `v1`, byte for byte as
  before, so every committed replay is unchanged and an older build rejects a
  toggling file at line 1 (`unsupported intent version`), never silently. A
  `#` comment never carries a toggle.
- `intent=v3` (revised before Stage 2, on 2026-11-26, at the user's request) is v2 plus weapon 3, the fist: the weapon field takes 0
  to 3, and under v1 and v2 a line that selects 3 fails (`weapon 3 needs
  intent=v3`). The seventh field is allowed under v2, v3 and v4 alike, and a
  v3 stream is written with v2's columns comment. The writer picks the lowest
  version that holds the stream (v3 only when some tick selects the fist, else
  v2 when some tick toggles, else v1), so every other stream stays as it was,
  and a build that reads only v1 and v2 rejects a fist file at line 1.
- `intent=v4` (revised before Stage 2, on 2026-11-26, at the user's request) is v3 plus a fractional strafe: the strafe field is an
  amount (`TickIntent.strafe`, a multiple of 1/8 of a walk), written as an
  integer, `-1`, `0` or `1` as before, or as the canonical decimal of an
  eighth strictly between −1 and 1, the one a number prints as (`0.5`,
  `-0.125`). Outside v4 such a decimal fails its line (`a fractional strafe
  needs intent=v4`), and inside it unless it is canonical and an eighth
  (`strafe must be a multiple of 1/8, written canonically`), so `0.50`, `0.0`
  and `0.3` never parse; a decimal in another field fails the line's grammar.
  The writer says v4, with v2's columns comment, only when some tick strafes a
  fraction of a walk, as the keyboard does without Shift, so `?record=1` and
  `tools/play.ts --record` write a slow strafe in eighths and every other
  stream stays as it was; a build that reads only v1 to v3 rejects such a file
  at line 1.
- `intent=v5` (revised before Stage 2, on 2026-12-03, at the user's request) is v4 plus weapon 4, the bomb: the
  weapon field takes 0 to 4, and under v1 to v4 a line that selects 4 fails
  (`weapon 4 needs intent=v5`). The writer says v5, with v2's columns comment,
  only when some tick selects the bomb, so every other stream stays as it
  was, and a build that reads only v1 to v4 rejects such a file at line 1.
- Committed replays: `turn-sweep` (turning in place), `walk-route` (lit room to
  the corridor), `door-use` (the mech-room door, open from tick 202 to the
  end: revised before Stage 2, on 2026-12-03, at the user's request),
  `lift-ride` (through the door, ride the mech-room lift up, walk off at z
  16), `key-doors` (revised before Stage 2, on 2026-11-28, at the user's
  request; `intent=v2`, 1,701 ticks, recorded by `tools/bots/key-doors.ts`:
  immortal from tick 1, down the corridor into the keys room, key 2 taken on
  tick 708, a use at the `!` door refused on 853 with key 1 not held, the `?`
  door opened on 944 by a use that takes key 2, into its closet and out, a
  full turn at the keyboard's Shift rate beside the doors, backwards north
  facing them, and a last sweep: the one committed run with a key door, a
  key taken, and a key used up at its door, which then stays open, open
  from 959 to the end; revised before Stage 2, on 2026-12-03, at the user's
  request: until doors stayed open the `?` door shut fully during the turn),
  `warn-at-tick-100` (the
  dim-room gunner's warning begins at tick 100, its shot lands at 115),
  `crowd-alert` (fight to the crowd pen, then one shot alerts all 7 penned
  creatures on one tick; 1,080 ticks, recorded by an aim-and-walk script),
  `stress-arena` (the flash-safety stress replay, on `levels/stress-arena.txt`:
  12 creatures, 20 projectile spawners, 4 point lights, rapid fire held for
  seconds, then bursts, taps and pauses; 900 ticks; it never selects a weapon,
  so the headroom flash check never sees a swap) and `weapon-switch` (both
  weapons fired and swapped: 5 rifle shots at the lit-room gunner, 2 launcher
  shots, the rifle drawn lowered after them, rising and firing once, the
  launcher again, then a turn to the spitter closing in; 230 ticks, written by
  hand) and `dry-run` (revised before Stage 2, on 2026-11-26, at the user's
  request; `intent=v3`, 1,061 ticks, recorded by `tools/bots/dry-run.ts`:
  every path the ammo and fist requests added. Immortal mode on at tick 1;
  three rifle shots, then the launcher, whose first shell kills the lit-room
  spitter on tick 39, the first committed shell hit; the rifle taking over
  at 2 rounds on tick 341; 2 refused at 0 rounds; the fist striking as the
  player walks, its two blows killing the dim-room gunner, whose drop is
  taken on the kill tick; ten rifle rounds to 0 on tick 674; the refill on
  974, exactly 300 ticks later; 4 kills in all) and `bomb-throw` (revised before Stage 2, on 2026-12-03, at the user's request);
  `intent=v5`, 360 ticks at seed 42 on `pixel4a-landscape`, written by hand:
  the one committed stream that throws. Standing at the start, facing east, 4
  and Space: the bomb bursts on tick 41, 7.9 cells out, killing the lit room's
  gunner and spitter, and its boom wakes the dim room's pair; Space again on
  240 leaves 10 rounds, the rifle in hand from 241, and the burst on 279 kills
  that pair in the doorway). A replay runs on the level its header names.
  Their per-tick hashes are in
  `tests/golden/hashes/<replay>.json`, one tick per line:
  `[tick, sim, glyph, fg, semantic, entity, depth, map]`, the file's
  `"format"` `replay-hashes-v2` (revised before Stage 2, on 2026-11-28, at the
  user's request: the eighth column is the map's hash, below, The map; a
  `replay-hashes-v1` file, the seven columns before it, is refused with a
  message naming v2, and `npm run golden:accept` rewrites one). On a mismatch
  the test names the first divergence (tick and layer, `map` after the planes)
  and writes the frames there to `tests/.out/`.
- **Where doors stay open** (revised before Stage 2, on 2026-12-03, at the
  user's request; above, Doors and keys), three hash files moved, in two
  re-blesses, each with a scripted check that printed nothing (the latch's,
  then the key's): door-use's and lift-ride's sim column alone, 268 rows
  (ticks 202-469) and 314 (202-515), since their door, open from 202, never
  moved after 202 before either (a body reopened it on the tick it turned
  to close); and key-doors', its sim column from 944, where key 2 is used up
  (758 rows), its glyph, fg and semantic columns on 391 rows (1113-1166,
  1231-1529 and 1613-1650), where its open `?` doorway is in view, and its
  map column from 1125 (577 rows), where that door used to rest shut. The
  four session goldens' `tuning=` line moved once, since `DOOR_WAIT_TICKS`
  left `TUNING`; the rule moved no other hash file, replay intent or golden.
- `src/core/replay/run.ts` runs a replay: `runReplay(replay, levelText, { to, onTick })`.

## tools/play.ts

```sh
# A replay's frame at a tick (text by default; annotated or golden; --json wraps it).
node tools/play.ts --replay tests/replays/door-use.replay.txt --to 200
node tools/play.ts --replay tests/replays/door-use.replay.txt --to 200 --frame annotated --json

# A JSON-lines REPL: one command per line in, one answer per line out.
node tools/play.ts --repl --level typesetter-test --seed 42 --layout pixel4a-portrait --record me.replay.txt
```

REPL commands (an optional `"id"` is echoed back; missing intent fields are 0):

```json
{"id":1,"cmd":"step","intent":{"move":1},"repeat":30}
{"id":2,"cmd":"step","intents":[{"turnBam":1073741824},{"use":1}],"render":"every"}
{"id":9,"cmd":"step","intent":{"toggleImmortal":1}}
{"id":3,"cmd":"frame","format":"text"}
{"id":4,"cmd":"state"}
{"id":5,"cmd":"options","options":{"mono":true}}
{"id":6,"cmd":"layout","layout":"pixel4a-landscape"}
{"id":7,"cmd":"snapshot"}
{"id":8,"cmd":"restore","snapshot":"<base64 from snapshot>"}
```

Answers are `{"ok":true,"tick":N,...}` or `{"ok":false,"error":"..."}`; a bad
command never ends the REPL. `--replay <file> --to <tick>` starts the REPL from a
replay. `--record` writes every tick taken (from tick 0) as a replay when stdin
closes (`intent=v5` if a tick selected the bomb, else `intent=v4` if a tick
strafed a fraction of a walk, else `intent=v3` if a tick selected the fist,
else `intent=v2` if a tick toggled immortal mode); a `restore` takes the
recording back to the intents taken up to its snapshot, across branches, and
with `--record` only a snapshot this REPL took can be restored (any other has
unknown intents before it).

## The --json tools

Every tool but two prints one JSON object with `--json`
(`{"ok":false,"reason":...}` on a usage or input error) and has distinct exit
codes. 2 always means usage or unreadable input. The exceptions are
`tools/e2e-mutants.ts`, whose `--json` output is JSON lines: one object for
the baseline, one per mutant and a summary (its usage errors are still one
`{"ok":false,...}` object), and `tools/vitest-ci.ts`, which hands all its
arguments to Vitest (revised before Stage 2, on 2026-12-03, at the user's
request).

| tool | npm script | exit codes |
|---|---|---|
| `tools/play.ts` | `play` | 0 ok; 1 bad replay or level; 2 usage, or a bad REPL command |
| `tools/frame-diff.ts a b` | `frame-diff` | 0 equal; 1 different (side by side, `^` under changed cells); 2 |
| `tools/size.ts` | `size` | 0 within budget; 1 over budget, a node_modules module, or a `src/core/render/map-*`, `src/core/render/door-look`, `src/core/render/boom-look` or `src/core/art/balloon` module in the typeset library (the map, the door look and the BOOM balloon are the page's; revised before Stage 2, on 2026-11-28 and on 2026-12-03, at the user's request); 2 |
| `tools/dist-check.ts` | `dist-check` | 0 clean; 1 a dev-only string (the Session's dev formats among them, `DEV_FORMAT_MARKS`, and the snapshot codec's refusals, `SNAPSHOT_CODEC_MARKS`), a string no page may ship (pointer lock, `movementX`, a hidden cursor, or "doom" in any case), a missing font notice or label (`REQUIRED`: the kill counter's and the out-of-ammo signal's ids and words, immortal mode's stats and the start dialog's Shift sentence), or a CSP mismatch (the sha256 of every inline script and style, recomputed from the page, must be exactly its policy's, one policy meta before them, no `'unsafe-*'`); 2 |
| `tools/bots/crowd-alert.ts`, `tools/bots/stress-arena.ts`, `tools/bots/dry-run.ts`, `tools/bots/key-doors.ts` `[--out f] [--check]` | | 0 written, or identical to the committed replay; 1 `--check` and different; 2 |
| `tools/alloc-check.ts [--replay f] [--layout id] [--tier 60\|120\|30] [--warmup N] [--frames N]` | `alloc-check` (no `--replay`, `--tier` or `--layout`: the CI matrix) | 0 every case passes; 1 a minor GC or heap growth over 64 KB in a case; 2 (needs `--expose-gc`) |
| `tools/alloc-typeset.ts [--warmup N] [--typesets N] [--inject-bytes N]` | none: `tests/tools/bench-alloc.test.ts` runs it with `--expose-gc` | 0 the case passes; 1 a minor GC or heap growth over 64 KB; 2 (needs `--expose-gc`) |
| `tools/bench.ts` | `bench` | 0 (advisory); 1 only with `--strict` and a regression; 2 |
| `tools/perf-report.ts run.json` | `perf-report` | 0 valid PASS; 1 FAIL; 4 INVALID; 2 |
| `tools/generated.ts check` | `gen:check` | 0 up to date; 1 drift; 2 |
| `tools/flash-check.ts [--replay f]... [--layout id] [--mode color\|mono\|reduced] [--cells all\|surfaces] [--headroom] [--no-governor]` | `flash` (no `--replay`: the gate, below) | 0 PASS; 1 FAIL, or a negative control that passed; 3 WARN; 2 |
| `tools/letter-screen.ts [--letters set \| --chosen]` | `letter-screen`, `letter-screen:gate` (`--chosen`: the shipped identity letters, `typeset/classes.ts`) | 0 report (and the chosen set passes the provisional gates); 1 the chosen set fails a gate; 2 usage or a non-candidate letter |
| `tools/gate.ts <stage> [--only id,id] [--negative-control]` | `gate:stage1` (below) | 0 every scriptable check passes (the gate itself still waits on `pending_human`); 1 a check failed; 2 usage (no or unknown stage, unknown check or flag); 3 a stage not built yet |
| `tools/vitest-ci.ts [vitest run arguments]` | `test`, `test:browser`, `test:e2e`, `test:e2e:chromium`, `test:e2e:webkit` (below, Browser tests) | Vitest's, 130 and 143 among them: its own after a SIGINT or a SIGTERM (Ctrl+C reaches Vitest itself; on POSIX the tool passes on a signal sent to it alone, as npm passes its own); 1 a signal ended Vitest; 2 Vitest cannot start |
| `tools/e2e-mutants.ts [--only id,id] [--engine chromium\|webkit]` | `e2e:mutants` (below, End-to-end tests; `--json` gives JSON lines) | 0 the baseline passed and every mutant was killed; 1 a mutant survived or the baseline failed; 2 usage, a failed build, or a test that did not run as named |

`tools/dist-check.ts`'s `REQUIRED` also holds `DEATH_MARKS`, the dead card's
title and the top line's id (`You died`, `glyph-health`): a production page
without them, the dead state or the line's mount left behind
`__DEV_TOOLS__`, fails (revised before Stage 2, on 2026-12-04, at the user's
request).

`gate:stage2` and `gate:stage3` still print "not yet implemented" (exit 3).

## The replay-recording bots (tools/bots/)

Four committed replays were recorded by scripts, not by hand; each bot prints
its replay (or writes it with `--out`), and `--check` compares it byte for byte
with the committed file (`tests/tools/bots.test.ts` does both, with negative
controls). To change one of these replays, change its bot and re-record.

- `crowd-alert.ts` (`CROWD_BOT`): the bare sim on the test level, seed 42.
  Each tick it aims at the nearest awake creature in line of sight (40 cells
  while west of x 40, else 14, never one in the crowd pen) and fires; with
  none it walks to the next waypoint ((7, 6.5), (7, 14.6), (58.5, 14.6),
  (58.5, 17)); then it faces south over the pen sill, waits 29 ticks and
  fires once. 1,080 ticks, the two marks at the turn and the shot.
- `stress-arena.ts` (`STRESS_BOT`): a Session on `levels/stress-arena.txt`.
  Standing still, it locks on one creature (awake ones first, by bearing,
  distance, gunners and attackers first), turns by 0.35 of the bearing error a
  tick, at most twice `KEY_TURN_BAM_PER_TICK` (the replay's comment says the
  keyboard rate; `turnFactor` 1 does not reproduce it; that constant is the
  keyboard's full rate, with Shift held, and the bots keep it), and holds fire; with
  all dead it fires bursts, taps, pauses, then holds fire. 900 ticks.
- `dry-run.ts` (revised before Stage 2, on 2026-11-26, at the user's
  request): the bare sim on the test level, seed 42, immortal from tick 1:
  the rifle and the launcher at the lit-room spitter, the switch, 2 refused,
  the fist walked to the dim-room gunner and its two blows, the drop, then
  rifle rounds at creatures at least `POINT_BLANK` (2) cells off, the refill
  and five rounds more; it turns immortal mode off on its last ticks, so the
  stream looped (`tools/alloc-check.ts`) turns it on again. 1,061 ticks.
- `key-doors.ts` (revised before Stage 2, on 2026-11-28, at the user's
  request): the bare sim on the test level, seed 42, immortal from the first
  tick: out of the lit room, down the corridor into the keys room, onto key
  2, facing the three locked doors, a use at the `!` door (refused, key 1 not
  held), a use at the `?` door, which opens and takes key 2, into its closet
  (its ammo taken) and out, a full turn at `KEY_TURN_BAM_PER_TICK` beside the
  doors, the `?` door open, backwards north, and a last sweep (revised before
  Stage 2, on 2026-12-03, at the user's request: the `?` door, open from 959,
  stays open to the end, where it shut fully during the turn before). Its
  intents are the same under both rules. Each walk is a
  snap turn to the next point and up to 10 ticks straight at it, planned from
  the sim's own state. 1,701 ticks.

## Input and pause (the page)

- **Keyboard only**, on every device (`src/core/input/controls.ts`, wired by
  `src/web/input/devices.ts`): W S A D move and strafe, the arrows turn (Up
  and Down move), Space fires (or strikes, with the fist, or throws, with the
  bomb), E uses, 1 and 2 pick a gun, 3 the fist and 4 the bomb, and Shift+I
  (`IMMORTAL_KEY`) toggles immortal mode, by `KeyboardEvent.code`. Nothing
  captures or hides the cursor, and page buttons take clicks and taps as
  usual.
  - Shift+I latches one toggle for the next tick (`toggleImmortal: 1`); two
    presses before a tick cancel. Plain I latches nothing but is a game key,
    so its default is prevented while playing. A repeat does nothing, and
    with Ctrl, Meta or Alt it is the browser's (Ctrl+Shift+I opens its
    DevTools). While Shift is held for speed, I alone toggles and C alone
    copies, since they are then Shift+I and Shift+C.
  - **Shift, either key, turns and strafes at the full rates** (revised before
    Stage 2, on 2026-11-26, at the user's request): `KEY_TURN_BAM_PER_TICK`
    a tick and a whole walk. Without it the turn starts fine and speeds up
    (the `turnBam` row above) and the strafe is half a walk. Shift changes no
    other key: Shift+W moves like W, and W, S, Up and Down step the same with
    and without it, alone or in a chord.
  - Shift is a level, not a game key (`controls.ts FAST_KEYS`, `syncShift`,
    `shiftUp`): every keydown the game takes sets it from its `shiftKey`,
    Shift's own and repeats included, and a keyup, in any state, clears it
    when it reports no Shift or is a Shift key's own, whatever it reports. So
    a Shift held through Start or a pause counts from the next key, a lost
    Shift keyup heals on the next key event that reports no Shift, and with
    both Shift keys held, releasing one turns slow until the next key event
    that reports Shift (a press, or a held key's repeat). It is read at each
    tick, never latched: a Shift tap between two ticks changes nothing.
    Releasing Shift mid-turn falls back to the slow rate for the hold's length
    (the cruise after about half a second), not to the fine start.
    While Shift's level is set (above: either Shift key down as the last key
    event the game took reported it), `read().controls.held` carries
    `Button.Fast` (256), never `pressed` or `keys`. Shift's own events keep their defaults.
  - The labels name US key positions: on Dvorak the KeyI key prints C. A
    screen reader's browse mode (NVDA, JAWS) takes Shift+I before the page,
    as it already takes W, A, S, D, E, 1 and 2.
- **Immortal mode's indicator** (`src/web/ui/immortal.ts`, its text
  `src/core/input/immortal.ts`), in every build: while the mode is on,
  `IMMORTAL` in a black box at the top right of the 3D view
  (`#glyph-immortal`, a plain element a screen reader reads on demand,
  neither aria-hidden nor a live region; revised before Stage 2, on
  2026-11-26, at the user's request), with its stats under it
  (`#glyph-immortal-stats`): `HITS n` over `HP n`, the hits taken since
  the switch-on (`Session.immortalHits`) and the health at the switch-on less
  what they would have taken (`Session.wouldHealth`), below 0 with no death,
  as `HP -4`; each line at most 11 characters, since the ledger stops at
  `LEDGER_MAX`. A screen reader finds `IMMORTAL HITS n HP n` in browse mode
  and never hears it per hit. The stats are written only when a number
  changes while the mode is on, and cleared at the switch-off, so no stint's
  numbers stay in the hidden box. `IMMORTAL` is 12 px, and from 1600 CSS px
  wide the labels' size (16 px, 20 px from 2400); the stats are the labels'
  size (9 px under 360 CSS px, 10 px to 599, 12 px) up to 16 px, where they
  stop. Three lines from a viewport 300 CSS px tall, one below it
  (`--status-ws`); the text is left-aligned in a box anchored at the right, so
  as the numbers gain digits the box widens to the left. On each change a visually hidden
  `role=status` line (`#glyph-immortal-status`) says `Immortal mode on` or
  `Immortal mode off`. main.ts shows the Session's mode and stats (`Session.immortal`,
  `.immortalHits` and `.wouldHealth`) on every frame it uploads and writes
  the DOM only on a change, so the label
  follows the sim, never the keydown: a toggle dropped at a resume, cancelled
  by a second press, or pressed by a dead player shows nothing. It is page
  DOM, never cells: not in the copy text, the goldens or the hashes. At the
  top right it never meets the top line (top left, below) from 254 CSS px
  wide, both at their widest (73.3 CSS px apart in Chromium and 67.0 in
  WebKit at 320 px, 33.3 and 27.0 on the folded Fold, 280 px wide); under
  254 px, while the mode is on, the widest line may reach into it, the
  measured exception R22 records (revised before Stage 2, on 2026-12-04, at
  the user's request: this read the dev HUD, from 320 CSS px wide, 21.7 and
  13.7 px apart there); it is under the dialog, the bottom
  dev bars and the copy fallback, and a `?perf=1` run's bar, one row of two
  buttons, covers its first line, so the stats show below the bar in a perf
  run with the mode on.
- **The kill counter and the out-of-ammo signal** (`src/web/ui/status.ts`,
  their text, state and status rule `src/core/input/status.ts`; revised before Stage 2, on 2026-11-26, at the user's request), in
  every build: two labels at the 3D view's bottom left (revised before Stage 2,
  on 2026-11-28, at the user's request: the signal was at the bottom right,
  where the map now is, below, The map), IMMORTAL's
  style (`#ccc` and white on black, R = G = B, so never red), at
  `index.html`'s `--status-font` (9 px under 360 CSS px wide, 10 px under
  600, 12 px, 16 px from 1600 and 20 px from 2400). main.ts shows
  `Session.kills` and `Session.ammoState` on every frame it uploads, and
  `show()` writes the DOM only when one changed.
  - `#glyph-kills`, bottom left: `KILLS n`, mounted as `KILLS 0`, a plain
    element a screen reader reads on demand, never announced.
  - `#glyph-ammo`, stacked above the counter, left-aligned with it and 4 px
    over its top (its `bottom` the counter's plus its one line, two borders
    and the 4 px), bold white in a white border, aria-hidden:
    `LOW AMMO` / `2 needs 5` at 1 to 5 rounds (`LAUNCHER_AMMO`), where 2 is
    refused; at 0 `OUT OF AMMO` / `+5 in Ns` / `3 fist` with a gun in hand, the
    last line left out with the fist, N the whole seconds to the refill, 5 on
    the last round's own tick down to 1; hidden from 6 rounds and while dead.
    So the refill's 5 rounds turn OUT into LOW in place, and with fire held the
    box never blinks off. Under 300 CSS px tall `--status-ws` makes it one
    line. The keys and numbers come from the bindings and `tuning.ts`.
  - `#glyph-ammo-status` (role=status, visually hidden) speaks by dry spell, a
    spell lasting from the signal's first showing to 6 rounds or a death:
    `Low ammo: 2 needs 5.` once on entering low, `Out of ammo. 5 more in 5
    seconds; 3 is the fist; kills drop ammo.` on the spell's first out, and
    `Ammo back.` on reaching 6 rounds after an out. Nothing else speaks: the
    refill, a later out, a swap at 0, the countdown or a death.
  - Both sit 4 px in from the left, lifted together above `#hint` while it
    shows (a ResizeObserver on it sets `--status-bottom`, which both
    `bottom`s read), at z-index 15 with IMMORTAL, under the dialog, the
    bottom dev bars and the copy UI. They are page DOM, never cells: not in
    the copy text, the goldens or the hashes. Measured at every preset, the
    pins and on 9- and 10-row grids, they never meet the centre, the aim
    mark, the weapon, the map's square or each other, the signal stays above
    the counter and left-aligned with it, and on grids of 9 rows or more they
    meet no edge mark but on the 9-row grids at scale 1 (stages 108 to 119 px
    tall), where the signal's top reaches into the last warn slot's mark cell
    in column 0, at most 8 px with 12 px text (640x144, the worst; 5 px at
    640x150) and 3 px with 10 px (`tests/gl/status.browser.test.ts`, at ten
    widths from 360 to 1199 px, every such height; revised before Stage 2, on
    2026-12-03, at the user's request: this named 106x9 alone). Out of that
    sweep's scope: views under 360 px, and the 9-row grids under 452 px wide,
    where the one-line signal meets the weapons' footprints. They can sit
    over a few cells of the view's bottom left: measured over every tick of
    the 10 committed replays on the 29 measured pages' grids, under the
    counter creature bodies (feet),
    a pickup, a projectile or a trace, a creature's letter in 14 cells (14
    frames, Chromium's geometry; 15 in WebKit's), and door, lift and key-door
    cells; the signal shows only in the dry run, over bodies and in 10 cells
    a letter (16), only on the scale-1 9- and 10-row grids and a 39-column
    view; never a warning, the weapon, the aim mark or an edge mark.
- **The top line** (`src/web/ui/status.ts`, its text `src/core/input/status.ts
  lineText`; revised before Stage 2, on 2026-12-04, at the user's request: it
  replaced the `HP n AR n` counter and the dev and preview builds' debug line,
  `web/debug-hud.ts`), in every build: `#glyph-health` at the 3D view's top
  left, 4 px in and 4 px down, `HP h AR a AM m Wn K123` from
  `Session.health` (never below 0), `.armor`, `.ammo`, `.weapon` (1 rifle, 2
  launcher, 3 fist, 4 bomb) and `.keys`, each key's number while it is held,
  else `-`: `HP 100 AR 0 AM 50 W1 K---` behind the start dialog and after
  Play again, `HP 0 AR 0 AM 50 W1 K---` at an idle death, and at most
  `HP 100 AR 100 AM 200 W4 K123`, 28 characters. The kill counter's look
  (`#ccc` on black in a 1 px `#ccc` border, so never red), the same in every
  palette row; `--status-font` up to 16 px, where it stops, as the `IMMORTAL`
  box's stats do (9 px under 360 CSS px wide, 10 px under 600, 12 px, and 16
  px from 1600). main.ts shows the five numbers on every frame it uploads, and
  `showLine()` writes the text only when one changed, so a change shows on
  its own tick's frame. A plain element, read on demand and never announced.
  While immortal mode is on it keeps the real health and armor, frozen,
  beside the box's would-be `HP`. At its widest it is one line at every
  preset and pin and meets no map, weapon, aim mark, centre, edge mark,
  `#hint`, counter, signal or `IMMORTAL` box (`tests/gl/status.browser.test.ts`),
  but under 254 CSS px wide with the mode on, where it may reach into the box:
  by 16.98 px in WebKit and 10.66 in Chromium at 236x420 (39 columns), a
  measured exception the user accepted (R22), the test allowing 17 px at
  most. Narrower than 236 px, where `#hint` asks to rotate or enlarge, the
  reach grows by 1 px for each CSS px narrower (about 23 px in WebKit and
  16.7 in Chromium at 230x420), and from 234 px wide in WebKit (about 228 in
  Chromium) even the start text meets the box. Its box is up to 216 × 17
  CSS px at 12 px and 283 × 22 at 16 px (Chromium; WebKit about 3% wider),
  and can lie over the top edge of a near burst's BOOM balloon (below, The
  BOOM balloon).
- **Game keys count only while the game runs:** while the pause mask
  (`src/core/sim/pause.ts`) is 0, and for keys not aimed at a form field or a
  button. Otherwise a key latches nothing and keeps its default, so the copy
  fallback's textarea keeps its arrows. A keyup always releases its key. The
  dev bars' buttons blur after a click, so they give the keys back.
- **Every pause releases the held keys and Shift, and every resume (the mask
  back to 0) drops all queued input** (`controls.ts dropControls`): the held
  keys and Shift, the latched edges, the weapon, the immortal toggle and the
  turn key's hold. Nothing pressed before or during a pause reaches the first
  tick after it, and a key still down must be pressed again, but for Shift
  (revised before Stage 2, on 2026-11-26, at the user's request): it counts
  again from the next key that reports it. Blur and hide release the held
  keys and Shift too.
- **The start and pause dialog** (`src/web/ui/dialog.ts`, rules and text in
  `src/core/input/dialog.ts`) owns `Pause.user`. The page opens on it in
  `start` (title `glyph`, button Start), so no tick and no rAF runs before
  Start; the tick-0 frame shows behind it, and a layout change, an option
  change or a context restore re-presents it with no tick. Start is a resume
  like any other: P is measured over the 2 s after it.
  - **Pause:** while playing, Esc (`PAUSE_KEY_CODE`, with no Ctrl, Meta or
    Alt (Shift may be held), not a repeat) opens it in `paused` (button
    Resume); so do a window blur and a hidden page (`visibilitychange`,
    `pagehide`), except in `?lockstep=1`, and the game stays paused when the
    page is back. Esc pauses and resumes with Shift held too, since players
    hold Shift through play for the full turn and strafe rates, and during
    play the page takes it, Shift held or not, its default prevented as the
    dialog's own keys' are (revised before Stage 2, on 2026-11-26, at the
    user's request). So a browser's own Shift+Esc (Chrome's task manager on
    Windows and Linux) is expected not to open from the game page during
    play; until `docs/testing/device-matrix.md` records it for each browser,
    that is expected, not verified.
    `Pause.hidden` works as before, alongside it.
  - **Keys while it is open** (a window keydown listener in the capture
    phase, before every other one): Enter or Space starts or resumes, Escape
    resumes when paused and does nothing at the start, and Tab keeps focus on
    the button. It consumes those four (`preventDefault` and
    `stopImmediatePropagation`), repeats and Ctrl, Meta or Alt chords
    included, so the key that starts the game never reaches the sim and a key
    held into the pause never resumes it. Every other key passes: Shift+C
    copies the frame behind it, and the dev keys work. A click or a tap on
    the button starts or resumes too.
  - **The copy fallback comes first:** while it is open (`Pause.modal`), the
    dialog leaves every key to it, so the fallback's Escape closes the
    fallback only. A blur or a hidden page still opens the dialog then, in
    `paused` under the fallback, which keeps the focus: so the game stays
    paused when the fallback closes, even by itself, when a slow write
    succeeds late with nobody there. However the fallback closes over the
    start or pause dialog (its Escape, its button or that late success), the
    dialog's button then takes the focus back (`DialogUi.focus`, called from
    main.ts's copy modal hook), not the page's body.
  - **It lists the keys** in both states, between its intro and its prompt:
    the key legend strip's player entries (`ui/legend.ts playerEntries`),
    rendered by the strip's own function, so the two never disagree, and
    never the dev keys.
  - It is an overlay in `#view` (over the 3D view, never the key legend below
    it; under the dev bars, the copy fallback and its status line), not a
    native `<dialog>`: Chromium's close watcher lets Esc, or Android back,
    dismiss a modal `<dialog>` before any user activation. Its text is
    printable ASCII (`tests/input/dialog.test.ts`), and its box, button
    included, fits without scrolling in the view of every layout preset at
    its CSS size, less the strip (`tests/gl/dialog.browser.test.ts`, with real
    keys and clicks through Vitest's `userEvent`). Below the presets, in a
    viewport under 300 CSS px tall (a 568x270 phone under Safari's bars), its
    spacing is tighter (`index.html` sets `--dialog-inset`, `--dialog-pad`
    and `--dialog-gap`), so it still fits there.
- **The key legend** (`src/web/ui/legend.ts`, its table
  `src/core/input/legend.ts`) is `#legend`, a strip below `#view` in `#shell`,
  for the whole session, thirteen entries: `W/Up forward`, `S/Down back`,
  `A/D strafe`, `Left/Right turn`, `Shift fast`, `Space fire`, `E use`,
  `1/2 weapon`, `3 fist`, `4 bomb`, `Shift+I immortal`, `Shift+C copy` (the
  view as text), `Esc pause`. `Shift fast` (revised before Stage 2, on 2026-11-26,
  at the user's request) comes right after the turn it speeds: both Shift
  keys, `ShiftLeft` and `ShiftRight` (`controls.ts FAST_KEYS`), shown as one
  `Shift` box, and the start dialog's intro says "Hold Shift to turn and
  strafe fast." (`legend.ts FAST_HINT`, after "Keyboard only."; production's
  page must ship it, `tools/dist-check.ts`). `3 fist`
  (revised before Stage 2, on 2026-11-26, at the user's request) names the
  melee attack before the ammo runs out; `4 bomb` (revised before Stage 2, on 2026-12-03, at the user's request)
  comes right after it; they and `1/2 weapon` take their keys from
  `KEY_WEAPONS`, so a rebinding moves them.
  - The table is generated from the bindings (`controls.ts KEY_BUTTONS`,
    `FAST_KEYS`, `KEY_WEAPONS` and `IMMORTAL_KEY`, `copy.ts COPY_KEY_CODE` with Shift,
    `dialog.ts PAUSE_KEY_CODE`), so it never lists a key the page does not
    bind nor misses one it does (`tests/input/legend.test.ts`, whose
    discovery test presses every letter, digit, arrow and function key, with
    and without Shift, and the Shift keys themselves). Labels are printable
    ASCII and name physical keys (`KeyboardEvent.code`), as the bindings do.
    `?bakeoff=1` leaves Shift+I and Shift fast out with the other game keys.
  - It is static: built once at boot, before the stage is first measured, so
    it is in the first layout, with no DOM write after it. A list labelled
    `Controls` of `kbd` keys, `user-select: none`, nothing focusable; a key
    and its action never split across lines.
  - It is always in sight: the dialog, the copy fallback, `#hint` and the
    bottom dev bars (the `?record=1` and `?bakeoff=1` bars) sit in `#view`,
    above it. Only the text screen hides it, with the shell.
  - **Production's strip** costs the measured grid at most 3 rows on every
    layout preset, whatever the browser's chrome leaves of the screen
    (`tests/gl/legend.browser.test.ts`): 1 on a desktop (one line), 1 to 3 on
    a landscape phone (two lines of 12 px text), and 3 on a portrait phone.
    Under 600 CSS px wide (`index.html`) its text is 10 px in compact lines:
    line-height 1.1, no row gap, 1 px vertical padding and key boxes with side
    borders only (`--legend-gap`, `--legend-pad` and `--legend-key-border`,
    which the strip's inline styles read), so its thirteen entries take three
    lines, 35 CSS px, and no key box's top or bottom edge crosses into the
    next line. The breakpoint is 599 px, not 479 as first designed (a view
    480 to 503 CSS px wide then took three lines of 12 px, 53 px), nor 559,
    so the 568x320 phone at scale 1 (below) takes two compact lines. No
    layout preset is 560 to 599 CSS px wide (the landscape presets start at
    667 px, the portrait presets end at 414 px); a desktop window 480 to 599
    px wide gets the compact strip too, its 10 px above the 9 px floor. On a
    320 px phone, narrower than the device matrix (the iPhone SE of 2016, or
    an iPhone in Display Zoom), its text is 9 px in key boxes with no side
    padding (under 360 px): three compact lines, 31.67 CSS px, and at most 3
    rows at dpr 2 and 3. The dialog's list keeps full key boxes and its row
    gap. The presets and the goldens are unchanged.
  - **A dev or preview build's strip**, with the dev keys below, costs at most
    5 rows on every layout preset: on a portrait phone 1 or 2 more than
    production's (the same as production's with `?bakeoff=1`, which leaves out
    the game keys), on a landscape phone 0 to 2 more.
  - **Off the presets** the bound is in CSS px: production's strip is at most
    36 CSS px tall on any view 320 CSS px wide or more (two lines of 12 px, or
    three compact lines of 10 px), and from 280 CSS px (the folded Fold, the
    bound's floor) to 319 px at most 4 lines and 48 px; its text is never
    under 9 px, the one bound below 280 px (the test sweeps every width from
    200 to 1100 CSS px). With the thirteen entries it takes 1 line from 1118
    CSS px wide in Chromium (1149 in WebKit), two from 487 px (500: compact
    lines of 10 px under 600 px, lines of 12 px, 36 px, from 600), three from
    300 px (308), four from 225 px (231), five from 210 px (215) and six below
    that (measured 2026-12-04; with twelve, measured 2026-11-26, 1 line from
    1063 px (1093), two from 485 px (498), five below 225 px (231) and six
    below 206 px in WebKit alone; each
    added entry moved these widths: with eleven, a window 925 to 979 px wide
    in Chromium, 951 to 1006 in WebKit, took two lines of 12 px, 36 px, where
    ten took one, and one 253 to 264 px wide, 260 to 271 in WebKit, four
    lines, 41.56 px, where ten took three). The rows that costs follow from the row height: where a
    grid row is under 12 CSS px it costs more than 3 rows, reported for the
    user's sign-off.
    - The scale-1 class. On a 2x landscape phone under about 600 CSS px wide
      (the 568x320 iPhone SE of 2016) the grid is at scale 1 with rows of 6
      CSS px, so 3 rows are 18 px, and the entries take two lines there
      even at 9 px: its two compact lines of 10 px (24 px) cost 4 rows (6
      while the breakpoint was 559 px). On a 1.5-dpr phone the grid is at
      scale 1 with rows of 8 CSS px: 320x569 (three compact lines, 31.67 px)
      costs 4 rows, 360x640 (three, 35 px) 5, and 640x360 (two lines of 12
      px, 36 px) 5. A folded Galaxy Fold (280x653 at dpr 3) has rows of 8 CSS
      px at scale 2: its four compact lines of 9 px (41.56 px, with the
      thirteen entries as with twelve; three, 31.67 px, with ten) cost 5.
    - No one-line strip of 9 px fits a 1.5-dpr landscape phone: with ten
      entries one 9 px line was already 711 to 730 CSS px wide, over a 640 px
      view, and 8 px is under the 9 px floor. So there is no such rule.
  - Dev and preview builds add the dev keys after the player's: F6 to F10
    (`OPTION_DEFS`), Shift+L and, with `?record=1`, N (`src/web/dev-keys.ts`,
    which main.ts's handler reads too), and with `?bakeoff=1` R and T
    (`TRIAL_KEYS`). `?bakeoff=1` leaves the game keys out (the harness turns
    the view and the keys drive nothing): copy and pause stay. Production
    compiles the dev group out (`tools/dist-check.ts` forbids its `context
    loss`). A `?perf=1` run shows no dev group either, so its strip, and the
    grid it measures, are production's (`src/core/input/legend.ts
    legendGroupsWith`).
  - Copy as text never includes it (below).

## In the browser: window.__glyph

Dev (`npm run dev`) and preview (`npm run build:preview`) builds only; the
production build compiles it out (`tests/build/dist.test.ts` checks).

- `?agent=1` installs `window.__glyph`: `session`, `start()`, `clock` (`pause`,
  `resume`, `advance(ticks, intent?)`, `paused`), `read()`, `frameText()`,
  `copy()` (ui/copy.ts), `loseContext()`, `restoreContext()`, `layout()`,
  `perf()`.
- **`__glyph.start()` first.** The page opens on the start dialog, and while
  it is up `clock.paused` is true and `advance()` returns 0. `start()` is the
  dialog's button, the same path as a click: Start, Resume after a pause
  (Esc pauses in every run), or Play again after a death (revised before Stage 2, on 2026-12-03, at the user's request).
  It may come before the first layout (wait for `__glyph.session` to read the
  frame).
- **The dead card** (revised before Stage 2, on 2026-12-03, at the user's request): on the page's own loop
  (`?agent=1` alone, and production), the frame of a death opens the dialog
  in `'dead'` (`read().dialog`), `You died` with Play again; Enter or a
  click plays again, and Space and Esc do nothing there. It never opens in
  lockstep: an agent's clock sees a dead player as before. Play again makes
  a new Session at the layout, the options and the degrade step in force, so
  read `__glyph.session` again after it; the top line (`#glyph-health`)
  reads `Session.health`, `.armor`, `.ammo`, `.weapon` and `.keys` (revised
  before Stage 2, on 2026-12-04, at the user's request: this was the
  `HP n AR n` counter, which read `.health` and `.armor`).
- `?agent=1&lockstep=1&layout=<preset>`, then `__glyph.start()`: the rAF loop
  runs no ticks; only `__glyph.clock.advance()` does, one typeset per tick,
  and the frames are byte-equal to a Node Session with the same level, seed
  (0 in the browser), layout and intents. `advance` returns 0 while the page
  is paused (the dialog up, the page hidden, or the WebGL context lost). In
  lockstep a blur or a hidden page does not open the dialog.
- `__glyph.clock.advance(n, 'keys')` takes each tick's intent from the
  keyboard instead, through the frame loop's own keyboard tick
  (`src/web/main.ts keyboardTick`), so real key presses reach the sim in
  lockstep. The call's first tick takes the presses latched since the last
  first tick (a key pressed and released in between counts once), the weapon
  and the immortal toggle; later ticks take the held keys only. So
  `advance(1, 'keys')` is one 60 Hz frame and `advance(2, 'keys')` one 30 Hz
  frame. `advance(n)` and `advance(n, intent)` never take the keyboard: what
  it queued waits for the next `'keys'` call, unless a resume drops it first
  (every resume drops queued input). Like the other form it returns 0 while
  paused, and `?record=1` records its ticks. Its turn depends on how long the
  turn key has been held, which is the page's input state, not the Session's
  (revised before Stage 2, on 2026-11-26, at the user's request). A restore
  keeps the keyboard's state, including how long a turn key has been held:
  release the keys, or use explicit intents, for a reproducible run.
- `__glyph.read()` is the page's state, a fresh JSON-safe object on each call
  that never steps or renders, and changing it changes nothing on the page:
  `{ tick, mask, pause: { user, modal, hidden, ctxLost }, dialog, controls:
  { keys, held, pressed, weapon, immortal }, state }`. `mask` is the pause
  mask (`src/core/sim/pause.ts Pause`, 0 while playing) and `pause` its
  reasons, one flag each: the dialog, the copy fallback, a hidden page, a
  lost WebGL context. `dialog` is `'start'` or `'paused'` while the dialog is
  up, else null. `controls` is the keyboard's input queued for the next tick
  (`src/core/input/controls.ts`): the game keys held, in press order, the
  `Button` bits they hold (`src/core/sim/input.ts`), the buttons pressed since
  the last first tick, the latched weapon and the latched immortal toggle.
  `state` is `session.state()` (null before the first layout). Both are
  checked on the real page in `tests/gl/agent-hook.browser.test.ts`.
- `?perf=1` records every frame (delta, work, sim, cast, typeset, upload, submit,
  ticks, dropped ticks, tier) into preallocated rings, with copy and save buttons
  for the JSON. `tools/perf-report.ts` gives the same verdict as the page. Perf
  runs use preview builds; a dev-server run is INVALID. The recorder and its
  bar start at Start, not at load, so nothing while the dialog is up voids the
  run: a row grow held meanwhile is applied first, and the header's `devW` and
  `devH` are the layout at Start. Its key legend strip is production's (the
  player's keys, no dev group), so the grid it measures is production's too
  (`tests/gl/main-perf.browser.test.ts`). Every pause mid-run logs a `pause`
  event, valued by its reason's bit (`Pause`), which makes the run INVALID, as
  a visibility change does (`stats.ts PERF_EVENT_KINDS`): the dialog (Esc, a
  blur, a hidden page), the copy fallback, a lost WebGL context and the hidden
  page itself. Those events have slots of their own in the recorder, so a full
  hitch log never drops one. Per warning id it also logs the frames presented
  while the warning was active and whether its shot
  landed (`src/core/perf/warn-log.ts`, a ring keyed by id, fed from
  `Session.firedWarnIds` after every tick and `Session.warnIds` every frame),
  exported as the run's `warnings` (`id`, `presented`, `fired`); a fired
  warning presented on fewer than `WARN_MIN_PRESENTED` frames FAILs the run
  (`stats.ts shortWarnings`, `verdict.warnings`).
- Dev keys: Shift+L loses or restores the WebGL context; F6, F7 and F8 toggle
  `mono`, `reducedFlash` and `reducedMotion`; F9 steps `threatPreset` and F10
  `cvd` through their values. A change shows on the next frame, no reload. The
  key legend lists them, with N and R and T in the runs that have them.
- `?cvd=p|d|t` draws every frame with palette row 3: the colour palette under a
  protan, deutan or tritan simulation (`src/core/typeset/palette.ts`);
  `?threatPreset=deutan|protan|tritan` draws with row 2.
- `?record=1` records every tick's intent from tick 0 (`src/core/replay/recorder.ts`)
  and shows `copy replay` and `save replay` buttons with the run as
  `.replay.txt` (the header has the level, seed 0, `?layout=` or
  `pixel4a-portrait` for a measured grid, the options in force at Start, and
  `build=dev|preview`); key N adds a `# mark n<k>` at the current tick. No
  tick runs before Start, so the first recorded tick is still tick 0. A run
  that strafes without Shift records its half strafes as eighths, so it is
  written `intent=v4` (revised before Stage 2, on 2026-11-26, at the user's
  request).
- `?tier=30` starts in the 30 Hz pacing tier (the floor gate protocol).
- **The URL** (`src/core/url-params.ts`, read by `src/web/url.ts`): the first
  256 characters, raw text against fixed allowlists. In every build
  `?mono=1`, `?reducedFlash=1` and `?reducedMotion=1` turn an option on, and
  nothing turns one off. Every other param (`cvd`, `threatPreset`, `layout`,
  `tier`, `record`, `agent`, `lockstep`, `perf`, `font`, `bakeoff`, `trials`)
  is read only in dev and preview builds. `prefers-reduced-motion: reduce` turns `reducedMotion` on, at
  boot and when the media query changes (off again without it, unless the URL
  turned it on).

## The font-trial harness (task 0.3)

Dev and preview builds only; production ignores the params and compiles it out
(`tools/dist-check.ts` forbids `glyph-trial-ui`, `font-trial-v1` and the
bakeoff level). How to run the trials is in `docs/testing/device-protocol.md`
section 2.

- `?font=<id>` draws with a font from `src/core/font/registry.ts` (only
  `spleen-6x12` today): the GPU atlas only (`createRenderer(..., fontRows)`,
  `buildAtlas(rows)`), never a frame, hash or the sim. A test-only second
  font, `tests/font/fixture-font.ts`, proves the swap (`tests/gl/font.browser.test.ts`).
- `?bakeoff=1` runs `levels/bakeoff.txt` through `src/core/trial/bakeoff.ts`:
  3 views (alone, brick, tone) at the player start, 5 slots each, 12 cells
  ahead at 0°, ±2°, ±4°. In Node: `const b = createBakeoff(text, { seed, font,
  layout })`, `createSession({ level: text, seed: 0, layout, probe: b.probe })`,
  then `b.select(i)` or `b.show({ glyph, ecc, flanker })`, step `b.intent()`
  (it turns to the view), and `b.reveal(s.tick)` shows the view on the next
  `BAKEOFF_REVEAL_TICKS` (15) ticks; otherwise the view is blank but for the
  `>` `<` reticle. `b.log()` / `b.logText()` is the `font-trial-v1` log. In
  the page, R reveals, T selects the next trial, and a bar copies or saves the log;
  the keys and the bar wait for Start (the start dialog is up until then).
- `?trials=<seed>` reseeds the trial order (`src/core/trial/trials.ts`
  `generateTrials`); the sheet in the protocol is `DEFAULT_TRIAL_SEED`'s.
- The probe (`render/contracts.ts ProbeView`, `SessionConfig.probe`) is a
  render-only typesetter input; a Session without one is unchanged.

## The palette

`src/core/typeset/palette.spec.ts` is the palette in OKLCH (16 families × 4
shades, `fg = family·4 + shade`); `tools/gen-palette.ts` (part of `npm run gen`)
writes the runtime rows to `src/core/typeset/palette.gen.ts` and the test
metadata to `tests/palette/palette.meta.gen.ts`. The rules live in
`tests/palette/*.test.ts`: change a value in the spec, run `npm run gen`, and
the tests say which rule it broke. Texture rows: 0 colour, 1 mono, 2 threat
preset, 3 `?cvd=`. A reverse-video cell (a warning) fills with `SIGNAL_WHITE`
and draws its glyph in `fg`.
- Family 9 (fg 36-39) is `hurt`, the hit cues' family (revised before Stage
  2, on 2026-11-24, at the user's request: it was threatC, which no species
  drew). Each shade has one job, named in the spec (`HURT_BORDER_SHADE`,
  `HURT_WARN_SHADE`, `HURT_TINT_SHADE`), and the generator writes each job's
  fg into `palette.gen.ts` as it writes `SIGNAL_WHITE`: `BORDER_FG` 36 (shade
  0, the frame border, #813939), `HURT_WARN` 37 (shade 1, a hit warning's ink,
  #b96559) and `HURT_TINT` 39 (shade 3, the tint, #ff9181); shade 2
  (#ff8272) has no job and only keeps L rising by shade. The species are
  threatA and threatB, and every threat preset lists hurt as row 0 does.
- `src/web/harness.ts` is the same lockstep loop for browser tests
  (`createHarness(canvas, { level, seed, layout })`, then `stepTicks(n)`).

## Browser tests

`npm test` is Node only (the `unit` and `determinism-node` Vitest projects).
The test scripts run `vitest run` through `tools/vitest-ci.ts`, which sets
CI=1: a missing golden or snapshot fails instead of being written, `test.only`
fails the run, and the browsers run headless. A script never starts with
`CI=1` or quotes an argument in single quotes: npm runs it through cmd.exe on
Windows, which takes `CI=1` for a command and keeps single quotes
(`tests/build/scripts.test.ts`; revised before Stage 2, on 2026-12-03, at the
user's request).
`npm run test:browser` runs the `browser` project headless in Chromium and
WebKit through Playwright (`-- --browser=chromium` or `-- --browser=webkit` for
one; `npx playwright install chromium webkit` once):

- `tests/gl/backend.browser.test.ts` runs first and fails if WebGL2 is missing;
  the renderer string is a test annotation (`--reporter=verbose` prints it).
- `tests/determinism/*.shared.test.ts` run in Node and both browsers against the
  one committed hash set. Only Node writes it (`golden:accept`); a browser
  mismatch fails with `<engine>: first divergence: tick T, layer L`.
- `tests/gl/sink.browser.test.ts` compares the real shader with
  `render/frag-mirror.ts` at zero tolerance through `Renderer.renderAndRead`
  (a dev-only readPixels seam); a mismatch writes both buffers as PNGs to `tests/.out/`.
- `tests/gl/layout.browser.test.ts` (the `devicePixels()` adapter per device row)
  and `tests/gl/harness.browser.test.ts` (lockstep ticks, context loss, and
  Integration Scenario 2: `warn-at-tick-100` fed to tick 105, the context lost
  for 30 no-op `stepTicks` calls with the warning frozen, the restored frame
  equal to the pre-loss one as text and pixels, and the shot at `WARN_TICKS`;
  then the loss during the boot compile, where the first frame presented after
  the restore is the tick-0 frame, and the loss while the page is hidden, in
  both orders of unhide and restore). The harness gates `stepTicks` with the
  product's pause mask (`pauseMask`: `Pause.ctxLost`, and `Pause.hidden` from
  `src/web/visibility.ts`, as in main.ts); a test hides the page by defining
  `document.hidden` and dispatching `visibilitychange`.
- `tests/gl/boot-loss.browser.test.ts`: a context lost during `createRenderer`
  (in front of its shader compile, link or first texture upload, through
  `loseDuringBoot` in `tests/gl/util.ts`) gives a sink with `isLost()` true and
  no event from inside `createRenderer`; nothing is drawn until the restore,
  which finishes the build. A compile error on a live context still fails.
- `tests/gl/devices.browser.test.ts` (keyboard only: no mouse, pen or touch
  input; no keys while paused or aimed at a form field or a button) and
  `tests/gl/dialog.browser.test.ts` (the start and pause dialog, wired as in
  main.ts). The dialog's key tests use real input, `userEvent` from
  `vitest/browser`: a synthetic `KeyboardEvent` never activates a native
  button, nor the browser's own Escape handling. Firefox is not in browser CI.
- `tests/gl/legend.browser.test.ts`: the key legend on the page's own layout
  (`index.html`'s style and `#shell`, imported raw, at a set viewport size,
  wired as in main.ts): in sight for a whole session and unchanged in the DOM;
  production's strip at most 3 grid rows on every layout preset and on a 320
  px phone at dpr 2 and 3, and off the presets at most 36 CSS px from 320 px
  wide (4 lines and 48 px from 280 px; 4 rows at scale 1 on a 2x phone), a dev or
  preview build's at most 5 rows on the presets; the dev group per run; and
  copy as text never taking it.
  `tests/gl/dev-bars.browser.test.ts`: the dev bars give the keys back after a
  click, and the bottom ones sit in `#view`, usable over the open dialog.
- `tests/gl/status.browser.test.ts` (revised before Stage 2, on 2026-11-26, at the user's request): the kill counter and the
  out-of-ammo signal on the page's own layout at every preset, the pins and
  9- and 10-row grids: their rects clear of the centre, the aim mark, the
  weapon, the map's square and each other, the signal stacked above the
  counter and left-aligned with it (revised before Stage 2, on 2026-11-28, at
  the user's request), lifted above `#hint` (a re-wrap included), their text
  written once a change, never red in any palette or CVD row, and the box
  shown through a refill with fire held; and (revised before Stage 2, on
  2026-12-04, at the user's request) the top line, 4 px in and 4 px down in
  every build, written once a change of any of its five numbers, its font
  stopping at 16 px, at its widest one line and clear of all of those and of
  `IMMORTAL` at every view, but for the measured exception under 254 px
  wide, which it pins; each view's rects, the cells under them and each font
  step's worst 10° window go to `tests/.out/status-geometry.<engine>.json`.
- `tests/gl/map-sink.browser.test.ts` (revised before Stage 2, on 2026-11-28,
  at the user's request): the real shader equals the mirror byte for byte
  with the map's plate, over Session frames on three grids, both margins,
  three pans, colour and mono, the frame border off and on; a synthetic plate
  over scene cells of every role and flag set lets only a warning and a
  projectile head through; a context loss and restore keep the map. Every
  other test that compares the presented frame with the mirror or a bare
  sink gives it the Session's map (`harness.browser`, `options.browser`,
  `frame-border-page.browser`, `boot-loss.browser`, `frame-border.browser`,
  and `tests/e2e/hurt-border.e2e.test.ts`).
- `tests/gl/frame-border.browser.test.ts` (revised before Stage 2, on
  2026-11-24): the shader equals the mirror at zero tolerance with the frame
  border on and off, in every palette row, at even and odd margins; a context
  loss keeps `setBorder`'s state. `tests/gl/frame-border-page.browser.test.ts`
  boots main.ts with `?agent=1&lockstep=1` and holds every presented frame to
  the mirror of the Session's frame, the border shown exactly while
  `hurtBorder` holds: off through tick 15 of the idle stream, on from 16
  (gunner 1's hit) through 31, off at 32, through layout changes, mono, a
  threat preset, `?cvd=p`, a pause, a context loss and a canvas replacement.
- `tests/gl/main.browser.test.ts` boots `src/web/main.ts` itself, once, on
  `index.html`'s own `#shell` with `?record=1&bakeoff=1`: the strip is in the
  first layout, the start dialog lists the strip's player entries and none of
  its dev ones, and the copy fallback and both bottom dev bars open in `#view`.
  The other browser tests wire the modules as main.ts does; this one checks
  main.ts's own wiring. `tests/gl/main-perf.browser.test.ts` boots it with
  `?perf=1` at a portrait phone preset's CSS size: the strip is production's,
  so its first layout is the grid production's strip leaves.
  `tests/gl/main-start-failure.browser.test.ts` boots it on a level the parser
  refuses (the test mocks `createSession` to pass it on with a lone CR): the
  text screen reads `glyph could not start.` and the error, the shell hidden
  and the dialog gone. `tests/gl/main-bakeoff-failure.browser.test.ts` boots
  it with `?bakeoff=1` on a bakeoff level the parser refuses (the test mocks
  `createBakeoff` the same way): the same text screen, at boot, before any
  dialog is mounted.
- **End-to-end tests** (`npm run test:e2e`; `test:e2e:chromium` or
  `test:e2e:webkit` for one engine): see the next section.
- **The iOS Safari replay-hash spot check** (a stage-gate sign-off,
  `ios-replay-hashes`) runs on a real iPhone, through `window.__glyph` on the
  preview deploy, with `?agent=1&lockstep=1&layout=<preset>`. Call
  `__glyph.start()` first: until then the start dialog holds the clock, and
  `__glyph.clock.advance()` returns 0.

## End-to-end tests (the built page)

`npm run test:e2e` runs `tests/e2e/*.e2e.test.ts` in the `e2e-chromium` and
`e2e-webkit` Vitest projects, one engine after the other, one file at a time
(`npm run test:e2e:chromium` or `test:e2e:webkit` for one; `npm test` never
runs them). They are Node tests that drive the built page through the
`playwright` library, so they run what the browser tests cannot: the real
`main.ts`, the bundle and its CSP.

- **The page.** `tests/e2e/setup.ts` (the projects' `globalSetup`) builds the
  preview page and the production page (revised before Stage 2, on 2026-11-26, at the user's request), each into a fresh temporary
  directory (`tools/lib/preview-server.ts buildPage`: `vite build --mode
  preview` or `vite build`, then the CSP stamp, as `npm run build:preview` and
  `npm run build` do; the module lists land beside them, never in the repo)
  and serves each on 127.0.0.1 with `public/_headers`' headers (`serveDir`),
  as the host does. With `GLYPH_E2E_URL` and `GLYPH_E2E_PROD_URL` set it
  builds nothing and tests those URLs ('' for one not given, so give both:
  `prod`'s tests fail without the second). `tests/e2e/page.ts
  openProduction()` opens the production page, which has no dev tools, so its
  tests read only the DOM, copy as text (Shift+C's clipboard write, or, for
  the fist's blow, the page's copy event) and screenshots, with real keys,
  while main.ts's own loop runs the ticks; with `{ pump: true }` the page's animation frames
  are pumped one 60 Hz tick a frame, so a Node twin matches them exactly. The
  key-eater's `eatUp` form stops a key's keyup alone, as a Shift keyup lost
  to the OS.
- **Each test** opens its own context and page (`tests/e2e/page.ts`): 1280x720
  CSS px at dpr 1, `?agent=1&lockstep=1` and no `?layout=`, so the grid is the
  measured one. `frame-loop` and two `rates` tests open `?agent=1` alone, so
  main.ts's own rAF loop runs their ticks, as in play, and `prod` opens the
  production page (above). Init scripts, which run before the page's and are exempt from
  its CSP, record every `securitypolicyviolation` and every
  `navigator.clipboard.writeText` text (resolving, or rejecting on request:
  WebKit grants no clipboard permission). After each test the page must have
  logged no CSP violation and no uncaught error (a planted blocked image is
  the control). A WebKit `page.screenshot` logs one, Playwright's own: it
  toggles a `<style>` in the page to sync animations, which the CSP blocks;
  the screenshot helper allows exactly that one.
- Tests read only through `__glyph.read()`, `frameText()`, `layout()` and the
  Session's getters, and the lockstep ones step only through the agent's
  clock. Their sim is
  checked against a Node twin: a Session on the page's level, seed 0 and
  layout, stepped through the same intents one typeset a tick, as lockstep
  steps it, so its state, hash and frames are the page's.
- **Every control, with real keys** (`page.keyboard`, into `main.ts` through
  `__glyph.clock.advance(n, 'keys')`): `start` (Enter and Space on the focused
  button and with the dialog blurred by a click on its backdrop, and a real
  click: the first tick is idle), `pause` (Esc; held keys released and
  latched presses kept; nothing latches while paused, blurred or on the
  button; the resume drops it all; Space, Enter and NumpadEnter resume;
  a repeat does not pause; Shift+Esc does), `move` (WASD and the arrows),
  `fire-use` (Space's shots, the hit on gunner 1 and a wall shot frame by
  frame, E at the mech-room door; and, revised before Stage 2, on 2026-12-03,
  at the user's request, the doors' rule: E at the mech-room door and 200
  idle ticks, the door open at its full travel from its 16th tick to the
  last and its leaf never back in the view; E at the `?` door holding key 2,
  `state().player.keys` from 16 to 0 on that tick, the top line `K-2-`
  before and `K---` from E's own frame on (revised before Stage 2, on
  2026-12-04, at the user's request: the debug line's, within 6 ticks), and
  E again at the open door changing nothing), `chords`, `weapon` (1 and 2; the rifle
  lowered after a launcher shot, rising to rest, firing 40 ticks after it: the
  shared cooldown), `immortal` (Shift+I, its label and status line, one DOM
  write a toggle, and its stats: `HITS 1` / `HP 94` at gunner 1's hit,
  `HITS 15` / `HP -4` at the mortal death tick, the edge ticks, the stats
  drawn), `death` (the rifle and the aim mark stay), `copy`
  (Shift+C, the fallback on a rejected write), `frame-loop` (no lockstep:
  frame()'s own first tick takes Shift+I and its label, 2 and a tap of Space,
  waiting on `read()`, with no sleeps) and, revised before Stage 2, on 2026-11-26, at the user's request, `economy` (the rifle's
  drain, LOW at 5 rounds, OUT with its countdown, the refill exactly 300 ticks
  later, the death; immortal, the drain past tick 683), `switch` (2 refused
  under 5 rounds; the rifle taking over the launcher), `fist` (3, the strike
  inside its footprint, walking and turning through it, two blows, the kill
  and the drop), `kills` (`KILLS 1` on the kill's frame, one write, never
  announced), `rates` (timed turn and strafe holds with and without Shift,
  Shift as a level, the legend's `Shift fast` and the dialog's sentence),
  `bomb` (revised before Stage 2, on 2026-12-03, at the user's request: `4 bomb` after `3 fist`; 4, its control
  eaten at the DOM; the throw's blow, its rounds and no trace; the burst on
  tick 41 killing the lit room's pair, `KILLS 2` written once and never
  announced; the balloon's 118 cells for 60 frames, on screen the twin's
  mirror; the rifle back after a second throw; a throw down from the mech
  room's platform, its balloon kept over the aim mark's row) and `prod` (the
  production page: the labels, the signal and the refill, the fist, the stats
  as relations, both rates through the pump, the BOOM balloon, and the top
  line through a death and Play again, revised before Stage 2, on 2026-12-04,
  at the user's request). `move`,
  `chords`, `fire-use`, `hurt-creature` and `kills` hold Shift where they rely
  on the full turn or strafe, and `pause` checks that Shift+Esc pauses.
- **The hit cues on screen** (revised before Stage 2, on 2026-11-24):
  `hurt-border` holds the canvas's edge strips to the CPU mirror of the twin's
  frame drawn with the border off, so the band reads red only on its black
  pixels while `hurtBorder` holds (idle, immortal mode, paused under the
  dialog, and dead), with ink kept and nothing else changed, and the top line,
  whose box reaches into the band, grey on screen while the band around it is
  red (revised before Stage 2, on 2026-12-04, at the user's request); `hurt-creature`
  checks gunner 1, hit on tick 8, red and in its attack then pain pose for
  `HURT_TICKS`, its pixels redder on screen (darker in mono), and killed on
  tick 26, held in its last live typeset's cells (tick 25's) until M (40).
  The Look's `hurtBorder` is read through the hook's Session getter.
- **The map on screen** (revised before Stage 2, on 2026-11-28, at the
  user's request): `map` holds every pixel of the map's square to the CPU
  mirror of the twin's frame with its map (`MirrorInput.map`), behind the
  start dialog (exactly the mirror's channels halved by the backdrop) and
  after Start, while Shift+ArrowLeft turns it 30 ticks (the arrowhead on the
  same device pixels), on walk-route's path where the drawn rooms change at
  the corridor's mouth (read from `Session.map`'s depths), on door-use's
  path where the door's block goes on the frame its cell opens, on a walk
  into the keys room (the locked doors' marks while shut, key 1's sign gone
  on the frame it is taken), and in mono (F6); `prod` holds the production
  build's square to the mirror of a Node twin's frame at the canvas's
  backing-store size, while the page's own pumped loop turns it.
- **The doors on screen** (revised before Stage 2, on 2026-11-28, at the
  user's request): `doors` holds the twin's frame on key-doors' path to tick
  680 (every locked door's sign its key's at its key's map entry, the `?`
  door 12 cells or more framed by `[` `]` with its lintel) and on door-use's
  to tick 100 (the mech-room door from the corridor, 40 `=` cells or more,
  two post columns, no lintel), each against a twin with `doors: false` that
  draws no door cell; E at the mech-room door with real keys, the leaf rising
  out of the view while both posts keep their cells (with KeyQ and under a
  key-eater the door stays shut); and the doors' region and the map's square
  on screen equal to the CPU mirror in colour, mono and `?cvd=p`. `prod`
  walks the production build's pumped loop to the mech-room door by real
  keys: the door framed, its region and the map's square the mirror of a
  Node twin's frame, and E opening it, every frame the twin's; and (revised
  before Stage 2, on 2026-12-03, at the user's request) 200 frames from E
  the door's region still differs from its shut look and is the twin's,
  its door open.
- **At every step** the aim mark is checked (in `start`, `paused` and after
  every advance: both cells hold it, and the text shows it where it wins the
  composite), and after every keyboard tick that fires, the next frame holds
  the shot: a rifle trace from the muzzle cell up with `'` there, or the
  launcher's streak to its shell's `*`. A test advances one tick at a time
  around a shot, so every shot's first frame is checked.
- **Every test fails when its control is broken.** Each binding's case runs as
  written, with KeyQ (no rule binds it: the idle twin, and the effect fails)
  and under a key-eater for its keys (capture listeners added before the
  page's stop the key's events and default: the positive assertion fails).
  The weapon's pixels on screen (a `page.screenshot` of its rectangle,
  decoded in the page) match the CPU mirror of the twin's frame
  (`render/frag-mirror.ts`), ink against black; under the Digit2 key-eater the
  launcher's do not.
- **The mutants** (`npm run e2e:mutants`, `tools/e2e-mutants.ts`; `-- --only
  id,id`, `-- --engine webkit`, `-- --json`): 91 source mutants (82 before
  the bomb's 9: revised before Stage 2, on 2026-12-03, at the user's
  request), each one
  exact string replaced in one module (a binding swapped, the Shift+I rule,
  the immortal guard, main.ts's resume drop, its shared keyboard tick and
  frame()'s own first-tick flag, the pause gate, the pause key, the dialog's click and its
  `stopImmediatePropagation`, the copy key's Shift, the launcher's art, the
  rifle's lowering, the shot record, the weapon and the aim mark when dead, a
  hit's end height, the wall walk, the aim pass, the IMMORTAL label; and,
  revised before Stage 2 on 2026-11-24, the hit cues: `hurtBorder` always
  false or always true, uploadCurrent's border set to false, the band painted
  over ink, `damagePlayer` counting no hit or none in immortal mode, `tick()`
  recording no hit, the tint in the species' colour, the dying rows skipped,
  and on 2026-11-26 the dying row moved off its body); revised before Stage 2, on 2026-11-26, at the user's request, the economy,
  the fist and the labels (the kill count at 0, the labels unshown, no
  refill, no switch, no refusal of 2, a harmless fist, 3 picking the rifle, a
  drop never taken, a blank signal, the fist at rest at its blow's height,
  the legend without the fist, the labels behind `__DEV_TOOLS__`), the stats
  (no damage summed, no health kept, the ledger never reset, the stats never
  written, the stats behind `__DEV_TOOLS__`) and the two rates (Shift held
  slow, no fine start, a hold that never ends, a whole strafe without Shift,
  no keydown or no keyup setting Shift's level, the legend without Shift or
  with both Shift keys, the dialog without its sentence, Shift+Esc not
  pausing, Shift's level behind `__DEV_TOOLS__`); and, revised before Stage
  2, on 2026-11-28, at the user's request, the map (the Session never drawing
  it, the page never uploading it, the rooms two away cut short, the yaw's
  sine negated, the shut test inverted, a 20% share, the upload behind
  `__DEV_TOOLS__`) and the doors (the door look never run, key 2's sign in
  door brown, no posts, the open height from the live grid); and, revised
  before Stage 2, on 2026-12-03, at the user's request, the doors' rule (an
  opened door turning back at its full travel, and the use that opens a
  locked door keeping its key, both in `sim/world.ts`), and the dead card
  (main.ts's death check removed or also run in lockstep, Space closing the
  card, Play again resuming the dead game, the degrade step dropped, the top
  line never written: revised before Stage 2, on 2026-12-04, at the user's
  request, this was the HP counter); and, revised before
  Stage 2, on 2026-12-03, at the user's request, the bomb (4 unbound, the
  legend without the bomb, 4 refused at any ammo, a free throw, a harmless
  blast, the balloon never drawn, the balloon without its clamp over the aim
  mark's row, the bomb at rest at its throw's height, the balloon behind
  `__DEV_TOOLS__`). Each is
  built into a preview of its own, or a production page for the five
  behind `__DEV_TOOLS__`, by a transform plugin that fails the build
  unless the string occurs exactly once in its module, served, and the one e2e
  test named for it (its file and exact title) must fail; the unmutated
  baseline must first pass all of them. Exit 0 when every mutant is killed, 1
  when one survives or the baseline fails, 2 for a build error or a test that
  did not run as named. `tests/tools/e2e-mutants.test.ts` checks the strings
  without building. CI runs all 91 in Chromium, in the e2e-mutants job (next
  bullet). A local run of the 91 took 389 s in Chromium and 226 s in WebKit
  when the bomb's nine arrived, with other work running, and 465 s in
  Chromium later on the same code, the baseline 230 s of it, on a machine
  busy with other test runs (revised before Stage 2, on 2026-12-03, at the
  user's request; 340 s and 192 s for the 76; `docs/testing/e2e.md`).
- **CI**: the chromium job runs `test:e2e:chromium` right after its browser
  tests, and the webkit job runs `test:e2e:webkit` after its own; the
  e2e-mutants job, a job of its own, runs `e2e:mutants -- --json` in Chromium
  (`tests/build/ci-workflow.test.ts` requires the three steps). Firefox is in
  none of them.

## Allocation check

`npm run alloc-check` is a blocking CI step. It drives the frame path the way
`main.ts` does, through `pace()` from pre-made rAF timestamps (the browser hands
them over already boxed): per tick a Session step with `render: 'none'`, per
typeset `render()`, `options`, the cell and overlay texels and the degrade
latch, per present the pan. The matrix is `stress-arena` and `crowd-alert`
(looped) at the 60, 120 and 30 tiers; `weapon-range` at 60, a stream outside
`tests/replays` (`tests/fixtures/alloc/weapon-range.replay.txt`, `AllocCase.file`)
on the creature-free `levels/alloc-range.txt`, whose measured window holds
every kind of shot (both replays' own shots fall in the warm-up): a far, a wall
and a launcher shot every 480 ticks, the swaps, the lowered rifle, and every
phase of their traces and impact marks; `dry-arena` at 60
(`tests/fixtures/alloc/dry-arena.replay.txt`, revised before Stage 2, on 2026-11-26, at the user's request), on the stress arena
with its creatures dead before the window and their 12 drops on the floor,
its player still and immortal, striking with the fist, swapping, and firing
the refill's rounds as they land; `walk-route-mixed` at 30
(`tests/fixtures/alloc/walk-route-mixed.replay.txt`, `intent=v4`; revised
before Stage 2, on 2026-11-26, at the user's request), walk-route with every
other strafe tick half a walk, so the step's intent check reads whole and
half strafes in one stream; `key-doors` at 60 (revised before Stage 2, on
2026-11-28, at the user's request), whose first pass, in the warm-up, draws
the doors and the map through a key, a refused use and the `?` door opening,
open from then on (revised before Stage 2, on 2026-12-03, at the user's
request: it shut again before doors stayed open), and whose looped second
pass turns immortal mode off, so its player dies before the window, which
then shows no door (the door pass's allocation check is
`tests/render/door-look.test.ts`'s 30,000 `drawDoors` calls, and the
openings' `tests/sim/door-open-calls.ts`, above); and `stress-arena`
with a layout change to the tallest preset during the warm-up. The refill puts rifle shots
into stress-arena's windows too (dry from tick 1,004 of the looped stream).
Per typeset the tool reads what main.ts reads, `hurtBorder`, `immortal`,
`kills`, `ammoState`, `immortalHits`, `wouldHealth` and the top line's
`health`, `armor`, `ammo`, `weapon` and `keys` among them (the line's revised
before Stage 2, on 2026-12-04, at the user's request), and the map
the Session draws on every typeset, `session.map`'s plate (revised before Stage
2, on 2026-11-28, at the user's request; `tests/tools/bench-alloc.test.ts` pins
the list). Each case runs 4,500 warm-up typesets,
`gc()`, then 3,000 typesets with no minor GC and at most 64 KB of heap growth.
It lowers V8's tier-up thresholds (`V8_FLAGS` in the tool): the check is about
the optimized steady state, which the once-a-frame functions reach only after
a few minutes of play at the defaults. `--inject-bytes N` is the negative
control (N bytes of garbage per typeset; it must fail).

The creature art and the hit cues have a case of their own,
`tools/alloc-typeset.ts` (revised before Stage 2, on 2026-11-24), since no
replay's measured window holds one creature at every size, or a hit: at
`pixel4a-portrait` an alerted gunner walks from 12 cells to 0.7 and back,
drawn as its letter alone and at every slot, its size latch moving on the
size epochs, while a scripted `HurtView` turns the tint, a hit warning and a
dying row on and off. It measures with alloc-check's own `measureAlloc`
(the warm-up, both criteria, the same V8 flags), 4,500 warm-up and 20,000
measured typesets. `tests/tools/bench-alloc.test.ts` runs it in a child
process: it must pass, and fail with `--inject-bytes 256`.

Keeping it green, in `src/core` code that runs every frame or tick:
- no objects, closures, arrays or strings; reuse one (the FrameMeta, the
  RenderYaw slot and the pose are rewritten in place);
- no double, and no uint32 above 2^30 (a yaw, a hash), passed to or returned
  from a function: the JIT boxes it whenever it does not inline the call, and
  whether it does depends on the caller's inlining budget. Pass doubles in a
  `Float64Array` scratch (`ActorPass.f`, `Walk.f`, `LightPass.p`, `pl.sc`, the
  flash governor's light-area estimate `cellsAt`, the pickup rows' floor
  height `world.ts floorUnderIn`), read
  them from their holder (`renderYawInto(player)`, `emitLights(l, sim, body)`),
  or return an integer (`mix3`, `p95Top`);
- size per-entity arrays for the views when the Session builds the typesetter.
`?perf=1` injects a clock, and `performance.now()` returns a fresh number each
call, so the recorder's timings allocate; the default path does not.

## The stand-in content (task 1.6)

`src/core/sim/actors.ts`: two species, the hitscan gunner (letter `m`) and the
projectile spitter (`p`), from the level's `gunner` and `spitter` things. A
creature is unaware until it sees the player (heightfield line of sight,
`sim/los.ts`, in its front half-plane), is hurt, or hears a shot within
`NOISE_RANGE`; then it attacks with line of sight (the gunner's wind-up is
`WARN_TICKS`, then its shot lands; the spitter throws a dodgeable projectile)
and chases through the shared flow field (`sim/flow.ts`, rebuilt every
`FLOW_REFRESH_TICKS`), kept apart by separation. Since the lit-room pair sees the
player at the start, every replay on the test level has creatures chasing and
shooting. `state().actors` lists every creature by id (its entity id in
`frame('annotated').entities`), with its letter, state and wind-up tick;
`state().projectiles` and `state().pickups` the rest. Health, ammo, armor and
the three keys are pickups, and a killed creature's drop is one more ammo
pickup where it fell; a dead player stops moving, using and firing. Four
weapons (revised before Stage 2, on 2026-11-26, at the user's request: the fist is the third; and on 2026-12-03, at the user's
request: the bomb is the fourth): the rifle, the launcher and the bomb draw
on one ammo pool, and the fist needs none.

Every build shows the player's health, armor, ammo, weapon and keys on the
top line at the view's top left (`src/web/ui/status.ts`, `#glyph-health`;
above, Input and pause). (Revised before Stage 2, on 2026-12-04, at the
user's request: dev and preview builds showed a debug health readout over the
stage, `src/web/debug-hud.ts`, compiled out of production, which is gone.)

## The creatures' art and the hit cues (revised before Stage 2)

Revised before Stage 2, on 2026-11-24, at the user's request: creatures with
heads, arms and legs, red for a moment when the player's shot hits them, and
the frame's border red for a moment when the player is hit.

- **The art** (`src/core/art/creatures/gunner.ts` and `spitter.ts`, original
  and traced from no game's sprites), compiled once at load by
  `src/core/typeset/creature-art.ts` into `CREATURE_ART[species][slot]`. Six
  slots, `SLOT_ROWS` 2, 3, 5, 8, 12 and 16 rows: both species are 3, 5, 7, 11
  and 15 columns wide at 2 to 12 rows, and at 16 rows the gunner is 21 and the
  spitter 19. Five poses each (`Pose`: stand, walkA, walkB, attack, pain). The
  identity letter is the face, on one cell in the top row's centre column;
  every pose of a slot has the same cells and that same letter cell, and every
  other cell is one of the ink band `_ - " + | / \ % ( )`, which is
  `ROLE_RULES.creatureBody.glyphs` (R3). `tests/art/creatures.test.ts` holds
  the rules on all 60 frames.
- **Its size** (`typeset/actor-pass.ts`, the size latch). Under `SLOT_ROWS[0]`
  (2) projected rows a creature is its letter alone (`tuning.ts`
  `FOOTPRINT_LETTER_ROWS`, which a test pins to it); otherwise it takes the
  largest slot no taller than its projection and the grid's rows (`slotFor`). The latch holds each creature's size (0 the
  letter alone, 1 to 6 a slot): a creature not latched on the last typeset
  takes that choice at once; a latched one keeps its size but on a size epoch,
  a tick t with t mod `SIZE_EPOCH_TICKS` (20) < `SIZE_EPOCH_WINDOW` (2), one
  typeset in each window at either 30 Hz phase. There it grows once its rows
  reach the next slot × (1 + `SIZE_BAND`, 0.08) and shrinks once they fall
  under its own × (1 − 0.08). The latch is render state in the snapshot's size
  list; a layout change, or a restore into another grid, starts it afresh.
- **Placement.** The letter column sits on the centre ray's column, so the
  figure is bearing-locked like the walls, and the bottom row on the projected
  feet row; with the feet below the grid the art stands on its bottom row, but
  never above the true head. An art cell is drawn when any of its 8 samples
  lies beyond the creature, so nothing shows through walls. The letter goes in
  its art cell when that cell is visible in the window, else in the nearest
  visible cell of the art or of the projected footprint (window cells before
  the spare columns, rows counted double, ties to the lower index), so a
  creature with any part of its projected box in view keeps its letter.
- **The pose**, the first match: a dying row, pain; attacking (the gunner's
  warning, the spitter's wind-up), attack; hit, pain; alerted, walkA or walkB
  by the parity of floor(x / `STRIDE`) + floor(y / `STRIDE`), `STRIDE` 0.4
  cells; unaware, stand. Every pose of a slot has the same cells, so a pose
  never moves one.
- **The red hit.** A creature whose `HurtView` age is not `HURT_NONE` is drawn
  alerted (uppercase), every cell it claims, its letter included, in
  `HURT_TINT` (fg 39, hurt shade 3: #ff9181, #b4b4b4 in mono), whatever its
  light. A hit warning keeps its reverse video and `warnPriority`, its ink
  `HURT_WARN` (fg 37, hurt shade 1: #b96559, grey 128 in mono against threat
  shade 0's 166).
- **The dying hold.** Each dying row is drawn after the live creatures, where
  it fell, alerted, in pain and the tint, at its latched size. Every one of its
  cells claims at body priority, its letter included, and its letter never
  joins the crowd spread: a live letter, a warning or a projectile always wins
  a cell from it, and a live body wins where it is nearer.
- **The frame border** (R15's margins). While it shows, every pixel of the
  letterbox and of the grid's outer `BORDER_FONT_PX` (3) font px (·s device
  px; `render/pixel-map.ts inBorder`) that the fragment shader would leave
  black takes `BORDER_FG` (fg 36, hurt shade 0: #813939, #525252 in mono) in
  the frame's palette row; ink and reverse-video grounds are never touched.
  `web/gl/shader.ts` (`uBorder`) and `render/frag-mirror.ts`
  (`MirrorInput.border`) do it line for line. `renderer.setBorder(on)` keeps
  it as CPU state, so a context restore keeps it, and main.ts's uploadCurrent
  calls `renderer.setBorder(session.hurtBorder)` on every upload, beside the
  immortal label. `RenderShot.border` sets it for the dev `renderAndRead`
  seam. It is drawn outside the cells, so copy text, the frame goldens, plane
  hashes and the flash checker never see it; the pixel goldens render it off
  but for the three `-border` cases (`tests/golden/render/s1-pan0-border`,
  `s1-shake-border` and `s2-overlay-border.pixels.txt`, `border=1`).
- **The tests:** `tests/typeset/creature-placement.test.ts`,
  `size-latch.test.ts` and `hit-cues.test.ts`; `tests/sim/player-hits.test.ts`;
  `tests/render/hit-record.test.ts` and `frame-border.test.ts`;
  `tests/session/hit-red.test.ts` and `hurt-border.test.ts`;
  `tests/gl/frame-border.browser.test.ts` and
  `frame-border-page.browser.test.ts`; `tests/e2e/hurt-border.e2e.test.ts`
  and `hurt-creature.e2e.test.ts` (below, End-to-end tests).

## Combat readability (task 1.5)

- **Hitscan warnings** (`src/core/sim/warn.ts`): a gunner that sees the player
  asks for one of `WARN_MAX` warn slots and waits, chasing, in a FIFO. A granted
  warning lasts exactly `WARN_TICKS`, then the shot lands. Losing sight or dying
  cancels it, with no shot, and the attacker may not ask again for
  `REWARN_COOLDOWN` ticks. `state().warnings` lists the warnings in progress
  (`id`, `attacker`, `ticks`, `slot`), `state().warnQueue` the queue, and
  `state().hits` this tick's hitscan hits. The attacker's letter cell alone draws
  in reverse video (`frame('annotated').reverse`): `SIGNAL_WHITE` ground and
  threat shade-0 ink, the brightest cell on screen; while its creature is hit,
  `HURT_WARN` ink (revised before Stage 2: above, the red hit). `Session.activeWarnings` is
  the browser degrade latch's hold input.
- **The debug edge mark** (`src/core/typeset/edge-mark.ts`, every build): a
  warning whose letter is not drawn in a fully visible column (behind the
  player, beside or above the view, or in a spare column, the one the
  sub-cell pan shows in part) puts `<` in overlay column 0 or `>` in column
  `cols − 1`, on the side of the attacker's bearing, role `marker`, marker
  shade 3, flags overlay | debug, on row `edgeMarkRow(rows, slot)` of its warn
  slot, from the grant tick's typeset until the cancel or the shot. The overlay
  never pans; an actor in the scene cell below shows through. Copy text,
  goldens and the flash checker include it. #4's bearing ring replaces it.
- **The unwarned-hit detector** (`src/core/replay/warn-check.ts`): feed it each
  tick's warnings and hits; a hit whose attacker was not warning for all of the
  `WARN_TICKS` ticks before it counts as unwarned. `createSim(level, seed, {
  warnTicks: 0 })` plants unwarned shots (its negative control).
- **Projectiles**: one head cell, `*`, or `@` while it closes with lateral screen
  motion under `APPROACH_ENTER_CELLS_PER_S` (back to `*` above
  `APPROACH_EXIT_CELLS_PER_S`). Its trail is `- | / \` strokes through its
  world-space history. Self-lit, depth-clipped, never drawn inside the player's
  radius. `ProjectileView.fromPlayer` is 1 for the player's shells (the
  launcher's), 2 for the player's bomb (revised before Stage 2, on 2026-12-03, at the user's request), which
  is drawn as any projectile (its head and trail, a trail that follows its
  fall) and draws no streak from the muzzle, and 0 for the creatures'
  projectiles.
- **Pickups**: their symbol in braces once wide enough (`PICKUP_FORM_ENTER_COLS`),
  else `$` for every kind, with hysteresis: `{+}` for health and armor, `{=}`
  for ammo, a killed creature's drop included (revised before Stage 2, on 2026-11-26, at the user's request: the door's `=`, inside
  braces only, the pickup's second sanctioned share, `{:}` its fallback as
  one constant, `typeset/actor-pass.ts AMMO_MID`), and key pickups their door
  glyph, `{!}` `{?}` `{&}`, in key colour.

## The weapon, the aim mark and the shot trace

All three are overlay texels the Session draws on every typeset, in every
build; the overlay passes run the weapon, then the shots, then the aim mark,
each over the last, and then the debug edge marks
(`src/core/typeset/typesetter.ts typesetFrame`). The BOOM balloon is no
typesetter pass: the Session draws it into the overlay after them, page-only
(below, The BOOM balloon). The weapon and the mark are
there alive or dead, paused or behind the dialog; a Session with a probe view
(the dev bakeoff) draws neither. They read only sim state that is already
encoded (the weapon, the shared fire cooldown, the muzzle count, the strike
bit, health) and the shot record (in the snapshot), so a re-render,
`setLayout` and a restore draw them the same, and no option changes them.

- **The weapon** (`src/core/typeset/weapon.ts`; art in `src/core/art/weapons/`):
  the selected weapon at the bottom centre of the 3D view, its barrel on the aim
  column, at the first of large (12 rows), medium (8), small (6) and tiny (4)
  within a third of the rows and 2/5 of the columns; tiny on 9-11 rows; none
  under 9 rows or under `#hint`. The six portrait presets get large, the
  landscape phones and desktops medium, `a51-landscape` small. After its own
  shot it kicks inside its fixed footprint (the rifle 1 row for 2 frames, the
  launcher 2, 2, 1, 1), never for a dead player. The fist (revised before Stage 2, on 2026-11-26, at the user's request; art in
  `art/weapons/fist.ts`, knuckles over a seamed sleeve in the wood family, at
  the guns' four sizes and inside their size boxes) rests 1 row down
  (`WEAPON_REST`), the top cell of each column an opaque blank above its
  knuckles; a strike raises it to the footprint's top for 8 frames, then its
  recoil drops it 2 rows for 4 (`WEAPON_KICK[3]`), so it moves inside its
  fixed footprint on every strike, blow first, the blow on the hit's own
  frame. The strike bit (the actor header's bit 9 at @18) marks the last
  attack as the fist's, so a launcher's cooldown never plays a phantom punch.
  The bomb (revised before Stage 2, on 2026-12-03, at the user's request; art in `art/weapons/bomb.ts`, a round
  bomb with a lit fuse gripped in the fist's own hand, in the stone family, at
  the four sizes inside the guns' size boxes) rests 1 row down, as the fist
  does, and a throw plays the fist's blow (`WEAPON_KICK[4]` is the fist's
  table) with the bomb still in the hand, on the throw's own frame, with no
  muzzle light. `BOMB_PERIOD_TICKS` is the longest period, more than the
  blow's 12 frames past any other, so no other weapon's cooldown plays a
  throw, and the bomb is never drawn lowered; after a throw that leaves under
  `BOMB_AMMO` rounds the rifle is drawn lowered and rises, as after the
  launcher.
  A gun with no round is drawn as it is with rounds, whole. The fire cooldown is shared, so
  after a launcher shot a selected rifle is drawn lowered while the cooldown is
  above its period and rises a row a tick to rest, then fires in its own
  rhythm. A swap shows on the first frame after the selecting tick. Every scene
  actor shows through it. Role `weapon` (15); `frame('text')` and the goldens
  include it.
- **The aim mark** (`src/core/typeset/aim.ts`): `-` on a grid with an odd row
  count, `_` on an even one, on row `(rows − 1) >> 1`, one cell either side of
  the aim cells (columns `((cols − 1) >> 1) − 1` and `(cols >> 1) + 1`), never on
  them; role `aim` (16), marker white. It is the scene and overlay
  composite's one exception (`cells/buffer.ts OVERLAY_OVER_ACTOR`): it beats a
  creature body, while a letter, a warning, a projectile, the lock-on marker and
  a pickup show through it, as everywhere the layers are composited (copy,
  goldens, plane hashes, the shader and its mirror, the flash checker). The map
  in the lower-right corner, drawn over that composite, is origin R5's second
  exception, with a table of its own (below, The map; revised before Stage 2,
  on 2026-11-28, at the user's request).
- **The shot trace and impact marks** (`src/core/typeset/shots.ts`), from the
  shot record's `ShotView` and the player's shells: each rifle shot's trace at
  ages 0-3 (4 ticks, so each shot of a 10/s burst shows its own; 2 typesets at
  30 Hz), a line of `'` from the muzzle (the drawn art's top in column
  `cols >> 1`, lowered with it) to where the shot went, its last third `.` for a far
  shot (no hit or wall within 40 cells), which leaves no mark; a streak of `'`
  to each of the player's shells in flight; and an impact, `:` over `"`, at a
  hit's, a wall's or a shell's stop for 8 ticks (a kill's too). End points are
  projected each frame from the frame's pose, so a trace moves with the world
  after a turn or a step, and one whose end point is beside or behind the eye
  (after a turn of any size) runs from the muzzle to the edge on that point's
  side; only an end point within `PLAYER_RADIUS` of the eye draws nothing.
  A shot cell covers the weapon only at a rifle trace's
  first cell, the muzzle cell, and never columns 0 and `cols − 1`. While the
  art is drawn no other shot cell takes the muzzle cell (no impact or streak
  replaces the trace's `'` there), and none takes the aim mark's two cells
  (`typeset/shot-cells.ts shotKept`). A hit's impact moves when either of its
  cells is blocked, by a scene actor (the body over it) or by a cell the
  overlay keeps (the art, the muzzle cell, the aim mark), to the nearest
  columns where neither is, left first (`shotBlocked`, which the move and its
  condition share); a wall's or a shell's keeps its column. So every rifle
  shot shows a trace or impact cell in each of its frames at ages 0-3 on every
  grid that draws the weapon, the 9-row ones included, where the tiny art's
  top row lies right under the aim mark's
  (`tests/determinism/onscreen.shared.test.ts` at `a51-landscape` and 113x9).
  There, a shell's
  streak may find no free cell as it nears the aim point; its own `*` head
  shows its flight, and its impact where it stops. Every scene actor, creature
  bodies included, shows through them, and the aim mark is drawn over them.
  Roles `shotTrace` and `shotImpact` (17, 18), marker white: at most 0.0833,
  below the flash threshold in every palette row, so at gain 1 they can never
  flash, on any display. They have no headroom, though, at N_thr 3 or below,
  which only DPR-1 displays with huge cells reach (7680×4320 has 3; 15360×8640
  and 11520×2160 have 1): at the headroom gain they raise runs there that
  already WARN or FAIL. A change that brightens surfaces re-checks them there
  (below, Flash safety).

## The doors, switches and lifts (revised before Stage 2)

Revised before Stage 2, on 2026-11-28, at the user's request (origin R7, with
R1's door frames): every door, locked door, switch and lift is told from the
plain wall beside it, and a locked door shows which key opens it.

- **Session.render's order:** the cast, `typesetFrame` (the light pass, the
  dense pass, the actor pass, then the overlay passes), then the door look,
  `render/door-look.ts drawDoors`, over the scene buffer the typesetter wrote,
  from the same cast, the live grid's tags and the pristine level's ceilings
  (each door's open height; doors are stored open), then the map
  (`drawMap`, below). Its scratch is made per layout with the caster. It is
  page-only: the size-gated typeset library bundles none of it
  (`tools/size.ts`).
- **What it draws** (only over cells still drawn as architecture with ink,
  so every actor, outline and pickup keeps its cells, and the overlay
  composites over a door as over a wall):
  - a door's leaf, below its open height, a field of its sign: `=` in wood on
    a plain door (role `door`, 2); on a locked door its key's sign, `!` in
    keyA 3, `?` in keyB 0 or `&` in keyC 0 (role `keyDoor`, 5), the symbol
    its key pickup shows in braces, at `MAP_KEY`'s entries;
  - the frame (role `door`, wood): `[` and `]` on a plain wall face beside a
    door, in the door's plane, on the one ray whose hit lies within a ray step
    of the edge it shares with the door, where the door's own face on that
    side is exposed, while the step is at most `POST_STEP` (1/8 cell: the door
    spans 4 columns or more), only below the door's open height; and `_`, the
    lintel, on the lowest header cell of each of the door's columns. A post's
    column draws no sign and no lintel; under 4 columns a door is its sign
    with its lintel; a door with no wall beside it in its plane has no post;
  - a switch's face a field of `^` (role `switch`, 3, tech), a lift's riser and
    top `~` (role `lift`, 4, metal); a lift's top is a floor span of its own,
    since the caster never merges a lift's floor with a floor that is not a
    lift's (`render/caster.ts`);
  - each in the shade the cell's tone glyph picks (` . :` 0, `;` 1, `+ %` 2,
    `#` 3), so they dim with their wall, but for the key signs, which keep
    their entries in every light; a cell the tone left blank stays blank.
- **So roles 2 to 5 appear in frames** (the semantic plane, `frame('annotated')`,
  the hash files' glyph, fg and semantic columns), and copy as text includes
  the doors' glyphs, as it includes every cell of the 3D view.
- **Once opened, open** (revised before Stage 2, on 2026-12-03, at the
  user's request; above, Doors and keys): a door stays open for the rest of
  the session, so its leaf, a locked door's sign among them, never comes
  back, and its frame stands round the gap from then on.
- **No state:** the look is a function of the cast, the live grid and the
  pristine heights, so a door mid-opening leaves no residue and a restore at
  any tick draws the same doors (`tests/session/doors.test.ts`, every tick
  of door-use, lift-ride and crowd-alert, and `snapshot-key-doors.test.ts`,
  every tick of key-doors). `SNAPSHOT_VERSION` stays 7.
- **The re-bless,** one commit, glyph, fg and semantic only: 1,150 rows of 6
  hash files (crowd-alert 102, door-use 393, lift-ride 412, turn-sweep 76,
  walk-route 107, weapon-switch 60), each holding a door cell in its logical
  window; the tick, sim, entity, depth and map columns byte-identical; the
  dry run, stress-arena and warn-at-tick-100 show no door and kept every
  row; run with `doors: false` every file reproduced its rows from before.
  No golden changed. `key-doors.json` (1,702 rows) came with its replay.
- **The R7 lint** (`tests/lint/r7.test.ts`, its recount `tests/lint/r7.ts`;
  plan task 2.3's "plain walls never produce interactive glyphs"): on every
  tick of every committed replay at its header's layout, and at every preset
  in a gate run (`GLYPH_GATE=1`, the gate's `r7-lint` check), a recount of
  each cell from its column's two rays, R7's rule written out rather than
  imported, must equal the frame: door, switch and lift cells exactly where
  the cast puts them, each as its class, every other cell the typesetter's;
  and every key door's sign in its key's family, no door, switch or lift cell
  in a key's.
- **The tests:** `tests/render/door-look.test.ts`, `tests/font/door-glyphs.test.ts`
  (each door glyph's distance from its look-alikes, pinned),
  `tests/palette/palette.test.ts` (every door cell under `FLASH_DELTA` in all
  8 rows), `tests/render/caster.test.ts` (the lift's top),
  `tests/session/doors.test.ts`, `tests/lint/r7.test.ts`,
  `tests/replay/flash-check.test.ts` (the DPR-1 runs),
  `tests/render/map-plate.test.ts` (the wall's key entries are the map's),
  and `tests/e2e/doors.e2e.test.ts` and `prod.e2e.test.ts` (below,
  End-to-end tests).

## The BOOM balloon (revised before Stage 2, on 2026-12-03, at the user's request)

The request (verbatim): "Design explosive weapon, when thrown it explodes when
hits the floor, and then it draws a baloon saying BOOM, and all creatures are
wiped in a reasonable distance". A bomb's burst draws a comic speech balloon
saying BOOM for a second (R9, R14).

- **The art** (`src/core/art/balloon.ts`): 24 by 6 cells, the word in strokes
  (`|_)` B, `/ \` over `\_/` O, `|\/|` M), so no letter is drawn and R3 stands
  (letters are the creatures'); `.`, `-`, `'` and its blanks in the marker
  white (`SHOT_FG`), the strokes, sides and tail in fresh splatter's orange
  (`BOOM_FG`), every glyph a shared one, in `Role.boom` (19, the overlay
  tier, R5a). The blanks are drawn black over the scene.
- **The pass** (`src/core/render/boom-look.ts drawBooms`): `session.ts render()`
  runs it after `typesetFrame` and the door look, page-only like the door look:
  `tools/size.ts` rule 5 fails a library that holds it. Each `ShotView` row of
  kind boom (`render/shot-record.ts`, ages 0 to `BOOM_TICKS` − 1) draws one:
  its tail's tip a cell over the burst point, the whole balloon kept inside
  the grid (at the edge on the side of a burst out of view) and in the rows
  over the aim mark's row, `(rows − 1) >> 1`, so on a grid of 13 rows or more
  the weapon art, its muzzle cell and the aim mark never cut it (a burst that
  projects lower, thrown down from a ledge, gets it just over that row, its
  tail down towards the burst). A grid under 13 rows has no room for it
  there: it stands at the top, where the aim mark and the weapon art keep
  their cells, up to 4 of its 118 on 9 rows and 2 on 10, as many at the top
  centre (`tests/render/boom-look.test.ts` pins those two), and up to 1 on
  11 or 12; on 6 to 8 rows, which draw no weapon, the aim mark takes 2 in the
  rows of its word, and under 6 rows the grid cuts its bottom rows. A burst
  within `PLAYER_RADIUS` of the eye (thrown at the wall or the shut door the
  player stands against) puts it at the top centre. Past
  `MAX_RANGE` none is drawn, as no impact mark is. It shows through walls, as
  a sound carries; every scene actor shows through it; it is written by the
  shot pass's rules (never in the edge columns, never on a kept cell, listed
  in the shot pass's written list) and cleared with the shot marks before the
  next frame. It allocates nothing per frame. Kept at the grid's top left
  after a near burst out of view to the left, its top edge can lie partly
  under the top line, page text over the view (above, Input and pause;
  revised before Stage 2, on 2026-12-04, at the user's request): up to 17 of
  its 118 cells at 1536x864 and 15 at 1920x1080, never its word (the plan's
  bomb follow-ups).
- **Light and motion:** the burst has no light, flash or shake; only the
  burst's floor mark, the balloon and the creatures turning red as they die.
  Each balloon cell is under `FLASH_DELTA` in every palette row (below, Flash
  safety), and reduced-flash, reduced-motion and mono draw the same cells;
  mono reads it by shape (R11 needs no new exception).
- **The tests:** `tests/render/boom-look.test.ts` (its place at point blank, on
  level ground and thrown down from the balcony on all 17 presets, its cells,
  colours and role, actors through it, the edges, the short grids, and 10,000
  calls with no allocation), `tests/replay/flash-check.test.ts`,
  `tests/tools/size.test.ts` (rule 5), and `tests/e2e/bomb.e2e.test.ts` and
  `prod.e2e.test.ts` (End-to-end tests, above).

## The map (revised before Stage 2)

Revised before Stage 2, on 2026-11-28, at the user's request (origin R25): a
map of the level in the 3D view's lower-right corner, heading-up, of the
player's room and the rooms within two doorways of it, with their enemies as
dots and their pickups and keys as marks. The Session draws it on every
typeset, in every build; the GPU sink draws it over the cells. **Read it as
`session.map`:** it is in no cell, so `frame('cells')`, `frame('text')` and
copy, the frame goldens, the plane hashes and the R3 lint never see it.

- **`Session.map`** (`render/map-plate.ts MapView`), the same object on every
  read, allocating nothing:
  - `rect`, the square in cells: 2h columns by h rows from column `c0`, row
    `r0`, flush with the grid's lower-right corner. `mapRect` makes h 30% of
    the rows, floored (`rows * 0.3`), at least `MAP_ROWS_MIN` (3) and at most
    `MAP_ROWS_MAX` (12), its top row under the last edge-mark row (the edge
    marks' rows straddle the aim mark's) and its left column a column right
    of the widest weapon's footprint at its size (the fist fits inside the
    guns'). h is 0, no map, with no weapon (under 9 rows, under `#hint`'s 40
    columns, or with a probe view, the dev bakeoff) or when fewer than 3 rows
    fit. On the e2e page's 106x28 grid it is 8 rows from row 20 at column 90,
    on 106x29 from row 21.
  - `plate`: `size`, the side in font px, 12 a map row (0 with no map; at
    most `MAP_MAX`, 144), and `px`, the pixels, row-major with stride `size`,
    the first size² bytes of a `MAP_MAX²` array: 0 black, where the sink
    keeps its ground (black, or the frame border's band), else a palette
    entry + 1, drawn in the frame's palette row as a glyph's `fg` is. Beside
    them `depth`, each level cell's depth in rooms from cell `at`, the
    player's at the last typeset.
  - `kinds`, one `RoomKind` a level cell (`render/map-rooms.ts roomKinds`,
    once per session, on the pristine level, every door open): 0 `solid`
    (rock), 1 `room` (a room's core or one of its nooks), 2 `corridor`, 3
    `doorway` (a gap or a door, shut or open). A free cell inside a fully free
    3×3 block (`CORE`) is a room's core and touching cores are one room; each
    4-connected set of the other free cells is a gap if it is at most `SHORT`
    (3) long and touches two rooms or more, a nook of its room if it touches
    one, and a corridor otherwise, whatever its bends; door cells are
    doorways. Two touching cells of one kind are in one room or corridor, so
    no room ids are kept. Every step is symmetric in x and y.
- **The depths** (`roomDepths`, run again only when the player's cell
  changes, a pure function of that cell): 0 the player's room (in a doorway,
  the doorway and every room it joins), 1 and 2 the rooms one and two
  doorways or corridor mouths away, 3 each whole doorway out of a depth-2
  room, `UNREACHED` (255) the rest, rock included.
- **The raster** (`drawMap`, on every typeset, after the typesetter and the
  door look; allocation-free, its doubles through `plate.sc`):
  - a disc of radius `mapRadius(size)`, size/2 − `BORDER_FONT_PX` − 1 font
    px, inside a 1-px rim in metal shade 1, so nothing lies in the frame
    border's band; the square's corners are black. `MAP_K` (3) font px a
    world cell, `MAP_K_SMALL` (2) on a plate under 72 px (a map under 6
    rows);
  - heading-up: a world point (dx, dy) from the player at yaw θ (x east,
    y south) is the plate point u = c + k·(dy·cosθ − dx·sinθ), t = c −
    k·(dx·cosθ + dy·sinθ), c = size/2, the sine and cosine from
    `math/detrig.ts`, so ahead is up and the player's right is right;
  - over every cell at depth 3 or less: each side that faces rock in the
    pristine level as a 1-px line in stone shade 2, and a shut door (its
    ceiling at its floor in the live grid) filled in wood shade 2, its sides
    and lines 1/(2k) of a cell apart, then every pixel still black whose
    centre, taken back to the world, lies inside the turned cell (revised
    before Stage 2, on 2026-12-03, at the user's request: from some spots and
    headings a pixel between two lines stayed black); an open door is a gap,
    for good once opened;
  - then, each upright in a 1-px black halo and each later one clipping the
    earlier where they meet: the untaken pickups at depth 2 or less (`+`
    health, `=` ammo, a drop too, a shield armor, in pickup shade 1; keys 1-3
    as `!` `?` `&` in keyA 3, keyB 0 and keyC 0); each shut locked door at
    depth 3 or less, two wood-2 bars and then its key's sign in its key's
    entry; the live creatures at depth 2 or less, 2×2 dots in threatA 0 (the
    gunner) or threatB 0 (the spitter); last the notched arrowhead, marker
    white, at the centre, pointing up;
  - the cap: a plate cell (the 6 × 12 font px over a grid cell) whose
    values weigh `BUDGET` (7,100) per mille or more, each value its colour's
    relative luminance in the brightest of the 8 palette rows, rounded up
    (`MAP_WEIGHTS`: walls 112, doors 113, pickups 338, the keys 311, 674 and
    372, the dots 395 and 409; the rim and the arrowhead never change and
    weigh 0), loses its wall and door pixels, then its marks' pixels in scan
    order, until it is under it. So no plate cell can move by `FLASH_DELTA`.
    On the committed replays it acts only on key-doors, on a plate cell that
    holds the `?` or the `&` door's sign, its bars and its closet's pickup,
    and there it drops only door bars and wall pixels: on 25 ticks between
    662 and 1224 at the replays' header layout, `pixel4a-portrait`'s 108-px
    map (12 more of the 17 presets have it), and on the same 25 at 132 px
    (`iphone11-portrait`); on 31 between 634 and 1623 at 120 px
    (`iphone11-landscape` and `iphone11-landscape-safe`); on 12 between 772
    and 1147 at 72 px (`a51-landscape`); and never on the 1366×216 stage's
    36 px. The heaviest cell it leaves alone is 0.0985 at each of the four
    sizes it acts on.
- **What shows through** (`render/map-pierce.ts`, which imports only
  `cells/roles.ts`): `MAP_PIERCE`, `[Role.creatureLetter, Flag.reverse]` (a
  hitscan warning) and `[Role.projectileHead, 0]`. In the map's square the
  plate wins over the scene and the overlay, but where the scene cell's role
  and flags match a row. The shader takes `mapPierceMacro()`'s `MAP_PIERCES`
  after `glslDefines()`, and the CPU mirror and the flash checker call
  `mapPierces`, so the three agree, and a sweep over every scene role and
  flag set holds them to it.
- **The sink.** main.ts's uploadCurrent and the harness call
  `renderer.upload(cells, overlay, session.map.plate)`; the renderer keeps it
  in an R8UI 144×144 texture on unit 4 (one `texSubImage2D` of size² bytes),
  sets `uMapH`, the map's rows, and keeps the last plate for a context
  restore. `render/frag-mirror.ts` takes it as `MirrorInput.map`, and
  `tests/gl/map-sink.browser.test.ts` holds the real shader to the mirror
  byte for byte with the map, in Chromium and WebKit.
- **The hash column.** `replay/run.ts` records `mapHash(session.map.plate)`
  after the five planes on every tick: fnv1a32 of the plate's side, one
  byte, then its size² bytes (with no map, of the side 0 alone). The hash
  files are `replay-hashes-v2` (above, Replays), so every replay compares the
  map on every tick in Node, Chromium and WebKit.
- **The map's goldens** (`tests/golden/map/<scene>.map.txt`, written by
  `golden:accept` in Node with `dev-formats.ts mapGolden`, compared in Node
  and both browsers): `map-format=1`, then `replay=<name> tick=<n>
  layout=<preset, or custom for a stage size> size=<side> k=<font px a
  world cell, '-' with no map>`, then `size` lines of `size` characters, `.`
  black and else the base-64 digit of the palette entry. Eight scenes:
  `start.pixel4a-portrait` and `-landscape` (turn-sweep at tick 0),
  `stress-arena.reduced-flash` and `-motion` (tick 60),
  `turn-sweep.tick-100`, `crowd-alert.tick-930`, `door-use.tick-205` (the
  door open) and `door-use.tick-150.1366x216` (revised before Stage 2, on
  2026-12-03, at the user's request: the 1366x216 stage's 9-row grid, its
  36-px map at 2 font px a world cell, the mech-room door shut ahead, its
  header's layout `custom`). Beside them
  `tests/golden/map/rooms-<level>.txt` pictures each committed level's kinds
  (`map-rooms-format=1`), and `tests/golden/render/map.pixels.txt` draws a
  plate of every mark through the mirror at 2× and 3×.
- **The flash checker** (`replay/flash-check.ts`; `observeFlashFrame(c,
  view, overlay, map)`, which `runFlashCheck` gives `session.map`): in the
  map's square a cell's luminance is the mean of its plate cell's 72 font px
  in the frame's palette row, with no surface gain, unless `mapPierces` lets
  the scene cell through; and it keeps the identity of the scene cell under
  it (its entity and role when it is an actor or an outline, else 0), so a
  creature letter that turns into a warning under the map changes in place
  and counts as it does anywhere. Since the cap keeps every plate cell under
  `FLASH_DELTA`, the identity never excuses a change of the plate.
- **No options, no state.** The map reads no render option (it keeps
  turning under reduced motion; the palette row recolours it), and it is a
  pure function of encoded sim state (the live grid's doors, the player's
  position and yaw, the `ActorView`, the `PickupView`), the pristine level
  and the layout: nothing of it is in the snapshot (`SNAPSHOT_VERSION` stays
  7). A twin restored at every tick draws the uninterrupted run's plate, so
  does a fresh Session restored at the last, and a restore into another grid
  draws the layout change's (`tests/session/map.test.ts`).
- **The tests:** `tests/render/map-rooms.test.ts` (the kinds on every
  committed level and on 3,000 random plans, the same under transposition
  and mirroring, and the depths equal to a room-graph search from every open
  cell), `tests/render/map-plate.test.ts` (the square on every layout, the
  marks, the halo, the stamp order, the cap's fixtures, the colours'
  weights, and the wall's door entries equal to the map's),
  `tests/session/map.test.ts`, `tests/gl/map-sink.browser.test.ts`,
  `tests/determinism/hashes.shared.test.ts` and `map-goldens.shared.test.ts`,
  `tests/replay/flash-check.test.ts`, and `tests/e2e/map.e2e.test.ts` and
  `prod.e2e.test.ts` (below, End-to-end tests).

## Flash safety (task 1.8)

- **The checker** (`src/core/replay/flash-check.ts`, CLI `tools/flash-check.ts`):
  per-cell linear luminance from glyph coverage and the palette row (colour or
  mono; reverse video on `SIGNAL_WHITE`), transitions per cell from extreme to
  extreme with hysteresis (a small counter-step never splits an edge),
  summed-area tables over every 10° window and per-window counts over every
  sliding second, of every large transition in the window whichever cells made
  it: FAIL above 6, WARN from 4 or on the 5-second rule (a WARN passes the
  gate). Motion is not a flash: a change where an actor (or its outline) came,
  went or gave way to another restarts that cell's run; an actor flashing in
  place counts. A layout change carries each window's count.
- **Per-layout thresholds** (`src/core/layout/flash-area.ts`). Each
  `LAYOUT_PRESETS` entry has its device's `dpr` (the device matrix; desktop 1).
  A layout is judged in its own CSS cells (device cell / dpr): the window is
  341 × 256 CSS px in those cells, and `N_thr(L) = ceil(21,824 / CSS cell
  area)`, e.g. 304 on an iPhone, 19 on `desktop-2560` (`presetFlashArea(id)`;
  a non-preset layout counts as dpr 1). `N_THR_MIN` (19, the largest CSS cell
  of any preset) is the lower bound of every preset's `N_thr`; a display that
  is not a preset can go lower (a 4K monitor at dpr 1: 9), so the governor
  classifies against `governorNThr` (below). Each run also reports
  `strict`: `N_THR_MIN` in a 6 × 12 cell's window, task 1.8's single threshold.
  It is advisory and never sets the exit code. A bare `createFlashCheck()` uses
  the strict area; `runFlashCheck` sets the layout's own (again after a
  `setLayout`).
- **Two gains.** With the shipped palette no surface cell can move by 0.1
  (the brightest is about 0.05), so `runFlashCheck` judges every run twice: at
  gain 1 and at `headroomGain`, as if the brightest lit surface were white.
- **`cells: 'surfaces'`** counts only changes of a cell that shows a surface
  on both frames (scene lighting). A diagnostic: no gate uses it.
- **The overlay passes are flash-safe as drawn.** Measured as
  `tests/typeset/weapon.test.ts` measures them (glyph coverage times the
  row's luminance of the cell's colour), the weapon's brightest cell, the
  rifle's `[` (metal, shade 3), is 0.0414 in colour and in the threat-preset
  rows, 0.0410 in mono, and at most 0.0424 in any row (under `?cvd=p`); the
  aim mark is 0.0694 and the shot marks at most 0.0833 (`"`) in every row; the
  fist's brightest cell, its `(` (wood, shade 3), is 0.0306 in colour, 0.0307
  in mono and at most 0.0313 in any row (under `?cvd=d`; revised before Stage 2, on 2026-11-26, at the user's request); the
  bomb's, its `(`, at most 0.0311 (under `?cvd=p`); and the BOOM balloon's
  (revised before Stage 2, on 2026-12-03, at the user's request) at most 0.0694, its white `-` in colour, its
  orange strokes at most 0.0343 (`(` under `?cvd=d`). So
  all are below `FLASH_DELTA`, and so is every cell they cover or reveal: the
  brightest surface cell is 0.0552 in colour, 0.0560 in mono, and at most
  0.0571 in any row (under `?cvd=d`), and a door cell at most 0.0980 (revised
  before Stage 2, on 2026-11-28, at the user's request; below). No cell they touch can make a gain-1
  transition on any display (`tests/typeset/weapon.test.ts`, `aim.test.ts`
  and `shots.test.ts` pin it below `FLASH_DELTA`).
  The weapon's footprint is fixed through a kick and through the fist's
  strike, so the headroom check never counts one. `tests/replay/flash-check.test.ts` runs the stress replay with its
  traces at 3840×2160, 7680×4320 and 15360×8640 at DPR 1 (N_thr 9, 3 and 1):
  it PASSes at gain 1, and FAILs with every shot cell a reverse-video `#`.
  The balloon (revised before Stage 2, on 2026-12-03, at the user's request) on the same monitors and at its
  header preset, in `bomb-throw` and the point-blank fixture
  (`tests/fixtures/flash/point-blank.replay.txt`): each PASSes at gain 1
  and counts what its twin with every balloon cell taken out counts, on the
  same ticks; with each balloon cell a reverse-video `#` it counts hundreds
  of transitions and still PASSes (it shows once, for a second), and blinked
  at 7.5 Hz it FAILs at N_thr 9, 3 and 1.
  At the headroom gain the traces have no margin at N_thr 3 or below, so a
  palette, light or texture change that brightens surfaces re-checks them
  there.
- **Creature cells are flash-safe in place by construction** (revised before
  Stage 2, on 2026-11-24, at the user's request): each slot has one footprint
  and one letter cell, bodies draw only the ink band, and the hit tint is one
  shade at every light. So no pose, walk frame, tint or light step moves a
  creature cell by `FLASH_DELTA` in place, in any palette row: the largest
  swing is 0.0927, the gunner's alerted `M` under `?cvd=p`.
  `tests/art/creatures.test.ts` bounds it from the art and the palette, and
  `tests/replay/flash-check.test.ts` runs it on the real checker at
  15360×8640 at DPR 1 (N_thr 1) in all 8 palette rows, from data and through
  the typesetter, with the identity rule on and with
  `FlashCheckOptions.identity: 'none'` (test-only: every cell has identity 0,
  so no change passes as motion; no gate sets it): PASS, and its controls
  FAIL. Every run PASSes with 0 transitions but the states run, which counts
  the gunner's `m` to `M` alert step: 18 transitions, 1 a second, in every
  row with either identity (the spitter's makes none), and 0 from the first
  alerted frame. The identity rule covers genuine motion and the size
  epochs. It never excuses the alert step or warnings: both are counted, and
  bounded by rate, the step once per creature and the warnings by `WARN_MAX`.
- **A drop is bounded by count** (revised before Stage 2, on 2026-11-26, at the user's request). Its `{` and `}` are at most 0.0920
  and its `=` at most 0.0657, but its far `$` is 0.1301 to 0.1512, over
  `FLASH_DELTA`: its appearance and its take are real transitions in its cell,
  and the identity rule does not excuse them. In place a drop cell rises once,
  when the drop appears (on the kill tick in the dying figure's holes, or as
  the figure leaves at M), and falls once, when it is taken; drops at one
  point share one look and one step takes them all. So drops give a cell at
  most one flash a session, but where the dying creature's size latch lags and
  a size epoch falls inside its hold: there the re-sized figure covers a drop
  cell that has shown since the kill and uncovers it at M, a second rise and
  fall on epoch typesets, which rests on the epochs' rate (at most 3 a second
  for the whole frame). Every other change of a drop's cells is motion, and
  the form switch moves no cell by `FLASH_DELTA`. Sustained punching has its
  in-place fixture in `tests/replay/flash-check.test.ts`: a 16-row figure
  struck every 20 ticks at 15360×8640 at DPR 1 in all 8 palette rows PASSes
  with 0 transitions, and its dark-red control WARNs at 6 a second (3 blows a
  second, each an onset and an end, so it cannot FAIL).
- **The labels over the view** (`IMMORTAL` and its stats, the kill counter,
  the out-of-ammo signal and the top line; revised before Stage 2, on
  2026-11-26, and for the top line on 2026-12-04, at the user's request) are
  page DOM, so the checker never sees them, and neutral (R = G = B), so never
  red. They are bounded by area: their largest summed area in any 341 × 256
  CSS px window stays under 21,824 CSS px² at every breakpoint
  (`tests/gl/status.browser.test.ts`; at most 20,006, 91.7%, in WebKit and
  19,703 in Chromium, at 2560 × 262 with the top line, which stops at 16 px
  for this bound; revised before Stage 2, on 2026-12-04, at the user's
  request: with the `HP n AR n` counter, at 20 px, it was 20,442 (WebKit,
  2400 × 300), and before that counter 15,724 in WebKit and 15,313 in
  Chromium, the signal stacked above the kill counter at 20 px; revised before Stage 2, on
  2026-11-28, at the user's request: with the signal at the bottom right it
  was 20,801, both one-line boxes of a view 2560 or 3840 px wide and under
  300 px tall, a pair no window holds now), and a label appears or goes only
  on an edge-triggered event (Shift+I, a dry spell's start or end); the top
  line never does, and a change of its numbers rewrites a few grey glyphs.
  The flash solution's gap 8 has the steps and the
  accepted gap: the bound reserves nothing for the cells' own flashes.
- **The map is flash-safe by construction** (revised before Stage 2, on
  2026-11-28, at the user's request; above, The map): its cap keeps every
  plate cell's mean, the checker's model of a covered cell, under
  `FLASH_DELTA` in every palette row, and its square is fixed per layout, so
  the headroom gain never applies to it. Its fixtures (`tests/render/map-plate.test.ts`,
  `tests/replay/flash-check.test.ts`): a crowd of 30 within 2 cells and a
  door checkerboard (uncapped, cells of 0.1179 and 0.1116) stay under
  `BUDGET` in every cell at every size, 72 headings and all 8 rows; the
  crowd under the map at N_thr 1 makes 0 transitions in all 8 rows, and its
  white twin (every changing plate pixel white, no cap) FAILs in all 8; a
  warning toggling under the map counts its 20 transitions as it does
  outside; and on the DPR-1 monitors the map adds no transition to the
  stress, dry, crowd and turn replays, whose white twins FAIL at N_thr 1 (8
  to 16 a second). With the checker compositing the map, `npm run flash`
  keeps every verdict; six headroom runs are calmer.
- **The frame border is never a flash per pixel** (revised before Stage 2, on
  2026-11-24): every pixel it changes goes from black to `BORDER_FG`, whose Y
  is at most 0.0890 in every palette row (under `?cvd=d`), under
  `FLASH_DELTA`, with a red ratio of at most 0.728, under the palette lint's
  0.75 for splatter and hurt. It never changes an ink pixel, so it can only
  shrink a swing. The checker judges cells and never sees it.
- **The doors' cells are flash-safe as drawn** (revised before Stage 2, on
  2026-11-28, at the user's request; below, The doors): in all 8 palette rows
  (`tests/palette/palette.test.ts`'s row model) the brightest is a locked
  door's `&` at keyC 0, 0.0980 in mono, `?` at keyB 0 at most 0.0935, the
  posts 0.0418 and every other door glyph under 0.03. That is over
  `IN_PLACE_MAX` (0.095), the creature cells' in-place margin, and under
  `FLASH_DELTA`, which the door cells are held to: a door changes in place
  once per opening. On the DPR-1 monitors at gain 1
  (`tests/replay/flash-check.test.ts`) door-use, lift-ride and key-doors
  PASS at N_thr 9, 3 and 1 with 0, 0 and 26, 11 and 64 transitions, the map
  adding none and no door cell moving by `FLASH_DELTA` in place: the same
  frames with the doors off but for door-use's at N_thr 1, 26 against 25,
  where on tick 238 the lift's top `~`, darker than the wall's `%` it
  replaces, completes a fall from the extreme a warning's edge mark left in
  that cell from tick 58. Their control, each door cell a reverse-video `#`,
  FAILs key-doors at 12, 12 and 14 a second (N_thr 9, 3 and 1; revised
  before Stage 2, on 2026-12-03, at the user's request: at N_thr 1 on tick
  1635 of the last sweep, where the `?` doorway, open for good, crosses the
  view as its posts and lintel; 12 a second, on tick 1545, when that door
  shut again).
- **The gate** (`npm run flash`): every committed replay (the dry run among
  them since 2026-11-25, key-doors since 2026-11-28, bomb-throw since
  2026-12-03: 561 runs) on every preset in
  colour, mono and reduced-flash, every cell (scene and overlay) against the
  layout's own threshold, at gain 1, and the stress replay at the headroom gain
  too; and the negative control, the stress replay with no governor, which must
  FAIL at the headroom gain at every preset. `--json` has each run's
  `threshold` (`nThr`, `window`, `cssCell`, `dpr`) and `strict` report, the
  top-level `thresholds` per preset, `strictThreshold` and `negativeControls`.
- **The governor** (`src/core/render/flash-governor.ts`): the Session keeps one
  per session and runs it before every typeset, so the light pass sees governed
  LightEvents. Changes are classified by predicted area against the smaller of
  `N_THR_MIN` and the live layout's own `N_thr` (`governorNThr`); small ones
  of one sign add up over ±2 ticks (the area budget). Large rises take one
  global token, 24 ticks apart (30 after 5 s of them); large falls are
  `FALL_GAP_TICKS` (20) apart, so no second holds more than 6 large changes;
  sustained fire is a held firing glow; a
  re-render after `setLayout` or `setOptions` advances nothing. Its state is in
  the snapshot. `createSession({ governor: false })` turns it off for the
  negative control only; no option, key or URL can. Beside it,
  `createSession({ doors: false })` (and `runReplay`'s `doors: false`; revised
  before Stage 2, on 2026-11-28, at the user's request) leaves the door look
  out, for the doors' re-bless check and the tests' twins only, read once when
  the Session is made; the page never passes it.
- **Spawners** (`sim/actors.ts stepSpawners`): each `spawner` thing throws a
  creature-side projectile along its facing every `SPAWNER_PERIOD_TICKS` while
  it sees the live player within `SPAWNER_RANGE`. They hold no state.

## Copy as text (task 1.10)

- **The text** is `s.frame('text')` (`cells/text.ts toClipboardText`): the
  scene and overlay composite of the 3D view band, `viewRows` lines of `cols`
  characters joined by `\n`, through the 95-entry `GLYPH_CHARS` table, so it
  matches `/^[\x20-\x7E\n]*$/`. Whole logical columns (the pan is ignored),
  no spare columns, no HUD band; the overlay (the weapon, the aim mark, the shot
  trace and impact marks, and the debug edge marks) is included. Reading
  it changes nothing. `copyTextOfGolden(golden)` is the same text from a golden
  frame (its view-band glyph rows without `¦`); in lockstep the two are equal
  (`tests/session/copy.test.ts`).
- **The page** (`src/web/ui/copy.ts`, rules in `src/core/input/copy.ts`):
  Shift+C copies the frame on screen (`e.repeat`, Ctrl/Meta/Alt chords and form
  fields are ignored), calling `navigator.clipboard.writeText` synchronously in
  the handler. Ctrl/Cmd+C with a collapsed selection, outside the fallback and
  form fields, supplies the same text through the copy event; with a selection
  it is left alone. A rejected write, no Clipboard API, or a write still pending
  at `COPY_GIVE_UP_MS` (3000) opens a readonly textarea over the 3D view
  (`#view`) with the text selected and sets `PAUSE_MODAL`; Escape or its close
  button closes it and clears
  `PAUSE_MODAL`, and a late success closes it too. That Escape closes the
  fallback only: while the fallback is open the start and pause dialog leaves
  every key to it. A blur or a hidden page meanwhile opens the pause dialog
  under it, so the game stays paused when the fallback closes, a late success
  included, and the dialog's button takes the focus back
  (`tests/gl/dialog.browser.test.ts`, `tests/gl/main.browser.test.ts`).
  Shift+C works behind the dialog too (before Start it copies the tick-0
  frame). A `role=status`
  message (`#glyph-copy-status`) says which, within `COPY_FEEDBACK_DEADLINE_MS`
  (200); a write still pending at `COPY_PENDING_MS` shows a pending message and
  opens nothing, so a slow write that succeeds never pauses the game.
  `__glyph.copy()` takes the same path.
- **Copy as text never includes the key legend** or the labels over the view
  (IMMORTAL, the kill counter, the out-of-ammo signal and the top line, the
  last revised before Stage 2, on 2026-12-04, at the user's request): the
  text is the frame, and they are page DOM outside it. Nor the map in the view's
  lower-right corner (revised before Stage 2, on 2026-11-28, at the user's
  request; above, The map): the sink draws it over the cells, so in its corner
  the copy holds the 3D view's cells under it. The legend is `user-select: none`, so a
  stray double-click on it selects nothing and Ctrl/Cmd+C still copies the
  frame, not a key name (`tests/gl/legend.browser.test.ts`).
- The manual paste checks (Discord, Slack, VS Code, TextEdit) are
  `docs/testing/copy-as-text.md`.

## The stage gate (task 1.12)

`npm run gate:stage1` (`tools/gate.ts 1`) runs Stage 1's scriptable checks,
reusing the tests and tools above, and lists what people still have to sign
off. About 16 minutes locally (revised before Stage 2, on 2026-11-28, at the
user's request: 989 s, measured with the doors' `r7-lint` check, the
longest at 987 s, beside `options-render-only` at 825 s, the R3 lint at
732 s, vanish at 689 s and the flash runs at 610 s, all running at once);
`--only id,id` runs a subset (with what it depends on: `size` brings
`build`).

- **The Vitest checks** run in one `--project unit` Vitest run with
  `GLYPH_GATE=1`. `tests/gate-matrix.ts` (`GATE`, `gateLayouts`,
  `gateOptionSets`, `gateTimeout`) then widens the property tests from their
  short lists to every layout preset and every option combination (the full
  product of `OPTION_DEFS`, 128): `turn-shift` (`tests/render/turn.property.test.ts`:
  the caster and Session turn property, a rotation into every preset, and
  layout-independent `simHash`), `r2-r3-lints` (the R3 lint on every tick of
  every replay at every preset, every golden plane; the R2 guard), `r7-lint`
  (revised before Stage 2, on 2026-11-28, at the user's request: the R7 lint
  of the doors on every tick of every replay at every preset, above),
  `actors-never-vanish` (below; with the actor-pass, claim and visibility
  tests), `unwarned-hits` (sim-level, so layout-independent; with the warning
  lifecycle and presented-frames tests), `copy-equals-frame` and
  `options-render-only` (every combination, set mid-run at every preset,
  leaves the gpu, entity, depth and overlay arrays as the defaults' and
  `simHash` alone: so the per-frame checks run at the default options hold for
  all of them). `npm test` runs the same files with the short lists.
- **The tools**: `flash-check` (the gate; exit 3, WARN, passes), `build` then
  `size`, `alloc`, `letter-screen` (`--chosen`), `gen-check`, and `bench`
  (advisory: status `advisory`, reported with its exit code, never failing).
  They run concurrently; `bench` runs alone at the end.
- **`--json`**: `{ ok, stage, scriptable, gate, exitCode, durationMs, checks,
  pending_human, notRun }`. Each check has `id`, `title`, `status` (`pass`, `warn`,
  `fail`, `advisory`, or `skipped` when a check it needs failed), `advisory`,
  `exitCode`, `durationMs` and `details` (test counts and the first failures
  for a Vitest check; a summary of the tool's own `--json` for a tool).
  `gate` is `pending_human` when every scriptable check passes and `fail`
  otherwise, never `pass`: `pending_human` (`id`, `title`, `ref`) is always
  there. A `--only` run is partial: `notRun` lists the checks it left out, and
  when the ones it ran pass, `scriptable` is `partial` and `gate` `incomplete`
  (still exit 0). Stage 1's: the device R20 runs (`device-r20`), the readability
  playtest in colour and mono with the CVD pass, the Look check against the
  reference stills, the 0.3 font trials, the manual copy-paste checks, the
  iOS Safari replay-hash spot check and the 0.10 preview deploy.
- **The negative control**: `--negative-control` adds `planted-failure`, a
  check that always fails, and the run must exit 1 (`tests/tools/gate.test.ts`).
- **Actors never vanish** (`src/core/replay/vanish-check.ts`): fed each
  frame's cells and the creatures alerted (or attacking) on its tick, it
  counts a blink when an alerted creature on screen goes off screen for 1 to
  `VANISH_MAX_GAP` (6) frames, alerted throughout, and comes back. Longer
  absences are leaving the view; an unaware creature may vanish in the dark
  (R8). `observed` (alerted creature-frames on screen) shows a run is not vacuous.
- CI runs it as the `gate-stage1` job and uploads `gate.json`.

## What is not here yet

The `gate:stage2` and `gate:stage3` scripts.
