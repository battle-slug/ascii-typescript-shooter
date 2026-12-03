---
module: Sim World (doors and lifts)
date: 2026-11-16
problem_type: logic_error
component: service_object
symptoms:
  - "Player walks onto a lowered lift (x=3.54, z=0); after 300 idle ticks the lift floor reaches 8 but body.z stays 0"
  - "Player left below a raised lift floor cannot move: 20 ticks of move=1 give dx=0.0000 because fitHeight sees top - z = 8 > STEP_HEIGHT (6) in every reachable cell (permanent soft-lock)"
  - "The eye renders below the lift floor while the player is stuck under it"
  - "Player standing on a lowering lift floats at the old height, then drops all at once on the first move"
  - "The world test 'carries a body up to the platform' passed only because it set b.z = floorUnder(...) by hand after each tickWorld, which stepSim never does"
root_cause: logic_error
resolution_type: code_fix
severity: high
related_components:
  - testing_framework
tags: [lift, moving-floor, body-z, tick-world, collision, soft-lock, test-masking, deterministic-sim]
---

# Troubleshooting: A moving lift floor didn't carry bodies, so the player got stuck under a raised lift

## Problem

In the deterministic sim, a lift moved its floor (`grid.floorH`), but nothing moved the bodies standing on it. A player riding a rising lift stayed at the old height. They ended up more than `STEP_HEIGHT` below every cell they could reach, and were stuck there for good. A player on a lowering lift floated in the air until they moved.

## Environment

- **Project:** glyph, an original first-person shooter for the browser, drawn in text characters. The deterministic sim and renderer live in `src/core`.
- **Branch:** `feat/glyph-typesetter`, Phase 0 foundations.
- **Stack:** TypeScript 7.0.2, Vitest 5.1.0, Vite 8.3.8, Node 22.21.1.
- **Affected component:** `src/core/sim/world.ts` (`tickWorld`, `returnBlocked`, `moveBody`, `floorUnder`) and `src/core/sim/state.ts` (`stepSim`). Note that the schema's `component` enum is Rails-centric; `service_object` is the closest match to a module of pure domain functions.
- **Found by:** the Phase 0 adversarial code review on 2026-11-16, finding `sim-session-1` (high). A separate verifier confirmed it was real.
- **Fixed in:** commit `9d4beae`, "fix(sim): carry bodies on a moving lift" (2026-11-16).

## Symptoms

The bug was reproduced with `createSim` and `stepSim` on the `LIFT` test level from `tests/sim/world.test.ts`, with the player starting at (2.5, 1.5):

1. **Lower the lift and step on.** Use the lift, wait 40 ticks for its floor to reach 0, then walk onto it. The player ends at `x=3.54, z=0`.
2. **The lift rises without the player.** Idle for 300 ticks while the lift rises back. The floor reaches 8, but the player's `z` stays at 0.
3. **The player is stuck for good.** 20 ticks of `move=1` give `dx=0.0000`. Everywhere the circle can reach, `fitHeight` sees `top - z = 8 > STEP_HEIGHT (6)` and rejects the move.
4. **The view breaks.** The eye renders below the floor, because it is drawn from the stale `z`.
5. **The reverse case.** A player standing on a lowering lift floats at the old height until they move, then drops all at once.
6. **The real level is affected too.** The lift in `levels/typesetter-test.txt` (span 16) shows the same behavior.

## What Didn't Work

**A test that synced `z` by hand gave a false signal of correctness.** The world test "carries a body up to the platform" in `tests/sim/world.test.ts` appeared to prove that a lift carries a body, and it passed. But it wrote `b.z` itself after every tick:

```ts
for (let i = 0; i < LIFT_WAIT_TICKS + 2 * Math.ceil(top / LIFT_SPEED); i++) {
  tickWorld(w, [b]);
  b.z = floorUnder(w, b.x, b.y, b.radius); // the sync the real tick path never does
}
expect(b.z).toBe(top);
```

`stepSim` never performs that sync. So the test was checking its own manual workaround, and the real gap (nothing in the tick path updates `z` when a floor moves) never showed. The same assumption was built into the design: `body.z` was written only inside `moveBody` and its collision helpers, so a body was assumed to sit at the right height until it moved.

**`returnBlocked` was not enough.** It stops a returning lift from rising into a body, but it only checks ceiling headroom (`ceilH - floor < b.height`). It never raises the body's `z` to the new floor, so a lift with enough headroom rose straight past a body standing on it.

## Solution

A new `carryBodies` helper in `src/core/sim/world.ts` runs after every lift step, rising or lowering. It sets each body over the lift to the floor now under it.

**Before:** `tickWorld` moved the floor and left the bodies alone.

```ts
export function tickWorld(world: World, bodies: readonly Body[]): void {
  // ...
      case MoverPhase.active:
        m.travel = Math.min(m.span, m.travel + speed);
        applyMover(g, m);
        if (m.travel === m.span) {
  // ...
        m.travel = next;
        applyMover(g, m);
        if (m.travel === 0) m.phase = MoverPhase.rest;
```

**After:** the bodies over a lift follow its floor in the same tick.

```ts
/** Sets the standing height of every body over a lift's cells to the floor now under it. */
function carryBodies(world: World, m: Mover, bodies: readonly Body[]): void {
  const g = world.grid;
  for (let bi = 0; bi < bodies.length; bi++) {
    const b = bodies[bi] as Body;
    for (let k = 0; k < m.cells.length; k++) {
      if (!bodyOverlapsCell(b, g.w, m.cells[k] ?? 0)) continue;
      b.z = floorUnder(world, b.x, b.y, b.radius);
      break;
    }
  }
}

export function tickWorld(world: World, bodies: readonly Body[]): void {
  // ...
      case MoverPhase.active:
        m.travel = Math.min(m.span, m.travel + speed);
        applyMover(g, m);
        if (m.kind === 'lift') carryBodies(world, m, bodies);
  // ...
        m.travel = next;
        applyMover(g, m);
        if (m.kind === 'lift') carryBodies(world, m, bodies);
        if (m.travel === 0) m.phase = MoverPhase.rest;
```

`carryBodies` uses indexed loops, like the rest of `tickWorld`, so it allocates nothing per tick. It uses `floorUnder` (the highest floor under the circle), so a body straddling the lift and a neighbouring cell gets the same height `moveBody` would give it.

**The world test no longer syncs `z` by hand.** It now fails without the fix, giving 0 instead of 8:

```ts
expect(b.z).toBe(0);
// tickWorld itself carries the body: no manual z sync.
ticks(w, LIFT_WAIT_TICKS + 2 * Math.ceil(top / LIFT_SPEED), [b]);
expect(b.z).toBe(top);
```

**New end-to-end tests run through `stepSim`** (`tests/sim/state.test.ts`). Both failed before the fix: the player stayed at `z` 0 in the first and at `z` 8 in the second.

```ts
it('rides a rising lift up and can then walk onto the platform', () => {
  const s = createSim(level(LIFT), 1);
  const b = s.player.body;
  useCell(s.world, lift, 0);
  for (let t = 0; t < travel; t++) stepSim(s, IDLE_INTENT);
  expect(s.world.grid.floorH[lift]).toBe(0);
  for (let t = 0; t < 20; t++) stepSim(s, intent({ move: 1 }));
  expect(b.z).toBe(0);
  for (let t = 0; t < LIFT_WAIT_TICKS + travel + 10; t++) stepSim(s, IDLE_INTENT);
  expect(s.world.grid.floorH[lift]).toBe(8);
  expect(b.z).toBe(8); // carried up, not left under the floor
  const x0 = b.x;
  for (let t = 0; t < 20; t++) stepSim(s, intent({ move: 1 }));
  expect(b.x).toBeGreaterThan(Math.max(x0, 4 + b.radius)); // and can walk off the top
});

it('follows a lowering lift down while standing still', () => {
  const s = createSim(level({ ...LIFT, things: ['player 3.5 1.5'] }), 1);
  const b = s.player.body;
  expect(b.z).toBe(8);
  useCell(s.world, lift, 0);
  for (let t = 0; t < travel; t++) {
    stepSim(s, IDLE_INTENT);
    expect(b.z).toBe(s.world.grid.floorH[lift]); // never floats above the moving floor
  }
  expect(b.z).toBe(0);
});
```

The commit also updated the header comments in `world.ts` and `state.ts` to say that a moving lift carries the bodies on it. No goldens changed, because no recorded replay rides a lift. After the fix, typecheck, all 569 tests, `gen:check`, the build and `dist-check` pass.

## Why This Works

**Root cause.** A body's height depended on two pieces of state, and only one was kept current. `tickWorld` changes `grid.floorH` for lift cells through `applyMover`, but `body.z` was written only on the movement path, in `moveBody` and its collision helpers. A body that stood still while the floor under it moved kept its old `z`.

Collision then measured step height against that stale `z`: `fitHeight` rejects any cell where `top - z > STEP_HEIGHT`. A lift that rose 8 units under a player at `z` 0 therefore turned every reachable cell, including the one they stood on, into an 8-unit wall, more than the 6-unit step limit. A lowering lift did the opposite: the player floated until the next move snapped them down.

**Why the fix addresses it.** The code that moves the floor now also moves the bodies on it, in the same tick. That is the only place where both facts are known.
- `carryBodies` runs straight after each `applyMover` call for a lift, in both the `active` and the `returning` phases. So the floor and `z` can never disagree at the end of a tick.
- It sets `z` through `floorUnder`, the same function the movement path uses. A carried body therefore sits at exactly the height it would have after walking there, and later step checks in `fitHeight` compare against the right baseline.
- A rising lift is safe to carry a body on, because `returnBlocked` has already stopped it from rising into a body that wouldn't fit under the lift cell's ceiling. The one exception is the neighbouring-cell gap described below.

**The underlying issue.** World state that a body depends on (the floor under it) changed outside the code path that maintains the body's derived state (`z`). The suite hid this because a unit test did the missing sync itself: it reproduced the very step production lacked, so it checked its own setup instead of the system.

**Known remaining gap, not fixed in `9d4beae`.** A body can stand on a lift cell while also overlapping a neighbouring cell with a low ceiling. A rising lift can still push that body into the low ceiling, because `returnBlocked` checks only the lift cells' own `ceilH`, not every cell the body overlaps. This is recorded as open in the plan's "Phase 0 status and follow-ups" section (see Prevention §5).

## Prevention

### 1. Test behavior through the real tick pipeline; never sync derived state by hand

- **Drive player-facing tests through `stepSim`.** If a test is about what the player experiences, run it with `stepSim(s, intent)` on a `createSim(...)`. For anything involving timing or rendering, use the Session or `runReplay`.
- **Direct calls are fine for unit tests, with one condition.** Calling `moveBody` or `tickWorld` directly is fine for unit tests of collision or mover phases, but those tests must not then patch fields those functions own.
- **Treat a body's position as owned by the sim.** `z` belongs to `moveBody`, and to `carryBodies` inside `tickWorld`. `x` and `y` belong to `moveBody`. A test may set them only when it builds a body or places the player before the first tick, never between ticks.
- **Review checklist item: "a test asserts its own manual sync".** In a sim test, any assignment to `b.z`, `b.x` or `b.y` inside a tick loop is a red flag. A cheap guard is a lint test next to the existing `tests/lint` fixtures: a pattern scan over `tests/sim/**` for `.x|.y|.z =` inside loop bodies.

### 2. When world state changes, fix what depends on it in the same function

- **Same tick, same function.** Any code that changes `grid.floorH` or `grid.ceilH` (today `applyMover`, called from `tickWorld`) must fix up the bodies that state affects in the same tick. `carryBodies` now does this for lifts in both directions.
- **Document the invariants.** List them in the header comment of `world.ts` (see §3), so that a new mover kind (a crusher, a rising stair, a moving floor) can be checked against the list instead of rediscovering it.

### 3. Check body invariants after every tick with seeded property tests

Phase 0 has no gravity or jumping, so after any `stepSim` every body should satisfy three things:
- it stands exactly on the floor under it;
- it is never inside a solid cell;
- it never has less headroom than its height.

Check this after every tick over long seeded intent streams. Run it on the `LIFT` micro-level and on `levels/typesetter-test.txt` (whose lift is cells (10, 21) and (11, 21), floor 16, span 16). Trigger lifts often so both directions get covered, and place the player on the lift, because random walking rarely ends up there. A seeded generator keeps failures replayable; the project's `sfc32` stream in `src/core/math/rng.ts` can stand in for the small LCG below.

```ts
/** Every invariant a body keeps after a tick (Phase 0: no gravity, no jump). */
function expectBodyInvariants(s: Sim, label: string): void {
  const b = s.player.body;
  const g = s.world.grid;
  expect(b.z, `${label}: z vs floorUnder`).toBe(floorUnder(s.world, b.x, b.y, b.radius));
  for (let cy = Math.floor(b.y - b.radius); cy <= Math.floor(b.y + b.radius); cy++) {
    for (let cx = Math.floor(b.x - b.radius); cx <= Math.floor(b.x + b.radius); cx++) {
      const px = Math.min(Math.max(b.x, cx), cx + 1);
      const py = Math.min(Math.max(b.y, cy), cy + 1);
      if ((b.x - px) ** 2 + (b.y - py) ** 2 >= b.radius ** 2) continue; // touching only
      const i = cy * g.w + cx;
      expect(isClosed(g, i), `${label}: inside solid (${cx}, ${cy})`).toBe(false);
      expect(g.ceilH[i]! - b.z, `${label}: headroom at (${cx}, ${cy})`).toBeGreaterThanOrEqual(b.height);
    }
  }
}

const lcg = (seed: number) => () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);

for (const seed of [1, 2, 3, 42, 9001]) {
  it(`seed ${seed}: random walking while the lift cycles both ways`, () => {
    const s = createSim(level(LIFT), seed);
    const rnd = lcg(seed);
    for (let t = 0; t < 3000; t++) {
      if (t % 150 === 0) useCell(s.world, liftCell, 0); // re-trigger: cover lowering and rising
      stepSim(s, intent({ move: rnd() < 0.6 ? 1 : 0, turnBam: Math.floor((rnd() - 0.5) * 60_000_000) }));
      expectBodyInvariants(s, `seed ${seed} tick ${s.tick}`);
    }
  });
}
```

On a level that has the open neighbouring-ceiling gap (§5), the headroom assertion correctly fails. Keep that geometry out of the random levels until the follow-up lands, or use it as the follow-up's red test.

### 4. Commit a replay that rides a lift

None of the committed replays (`door-use`, `turn-sweep`, `walk-route`) goes near a lift, which is also why no goldens changed with the fix. A hash golden alone would have recorded the wrong behavior faithfully. The protection comes from behavior assertions written *before* the hashes are recorded.

Add `tests/replays/lift-ride.replay.txt` on `typesetter-test`, following this route:
1. Walk to the lift and use it.
2. Wait for it to bottom out, then step on.
3. Idle through the rise.
4. Walk off onto the upper floor.

Then assert in `tests/determinism/replays.shared.test.ts` that:
- the lift passes through `rest → active → wait → returning → rest`;
- the player's `z` equals the lift floor (`16 - travel`) on every tick of the ride;
- the player walks off at `z` 16.

### 5. Open follow-up, not done: the rise headroom (crush) check ignores neighbouring cells

`returnBlocked` stops a rising lift only if `g.ceilH[i] - floor < b.height` for the lift's own cells. A body that overlaps both a lift cell and a neighbouring open cell with a lower ceiling is still carried up by `carryBodies`, ending inside geometry.

The fix should check every cell the body overlaps (the same 3×3 scan `fitHeight` does), at the `z` the body would have after the step, without allocating. The same check is the natural home for a future crusher mover. Until then, keep a red test documenting the gap: Vitest's `it.fails` passes while the bug exists and goes red when it is fixed.

```ts
// OPEN FOLLOW-UP: returnBlocked checks only the lift cells' own ceilings.
// Switch it.fails to it once the rise check scans every cell the body overlaps.
it.fails('a lift never rises a body into a lower ceiling on a neighbouring cell', () => {
  const lowNeighbour = { ...LIFT, ceil: ['0000000', '0848cc0', '0888880', '0000000'] };
  const w = createWorld(level(lowNeighbour));
  const lift = cellAt(w, 3, 1);
  useCell(w, lift, 0);
  ticks(w, Math.ceil(top / LIFT_SPEED));
  const b = body(2.5, 1.5);
  moveBody(w, b, 0.6, 0); // straddle the lift (3, 1) and the low-ceiling cell (2, 1)
  ticks(w, LIFT_WAIT_TICKS + 200, [b]);
  expect(w.grid.ceilH[cellAt(w, 2, 1)]! - b.z).toBeGreaterThanOrEqual(PLAYER_HEIGHT);
});
```

### 6. Checklist for any new world mover or geometry change

- If it changes `floorH` or `ceilH`, which `Body` fields does that make stale, and where in the same tick are they fixed?
- Does at least one test drive it through `stepSim` or the Session, in **both** directions of travel?
- Does the invariant sweep (§3) include a level where the player stands on it?
- Does a committed replay exercise it, with behavior assertions written before its hashes are recorded?
- Is the check that stops it moving into a body made against every cell the body overlaps, not only the mover's own cells?

## Related Issues

This is the first doc in `docs/solutions/`; there are no earlier solutions to link. Related project docs:

- **[Staged plan](../../plans/2026-11-16-001-feat-glyph-typesetter-staged-plan.md).** The "Phase 0 status and follow-ups" section records this fix (`9d4beae`) and the open lift-headroom follow-up. The world-model sections describe the heightfield `WorldGrid`, where doors and lifts are animated whole-cell heights.
- **[Agent guide](../../agents.md).** Documents the `use` intent that starts a lift, which the reproduction uses.
- **[Typesetter playtest protocol](../../playtests/typesetter-protocol.md).** Route R4 has testers ride the lift at (10.5, 21): the manual path that would have hit this bug.
- **Sibling review finding.** The same Phase 0 review fixed `d5a81e7`, which stops floor and ceiling spans merging across a `staticLight` change in the caster. It is unrelated to lifts and not yet documented; link the two here if it gets a doc.

No `ce:compound-refresh` is needed. Nothing older is superseded, and the plan and code comments already reflect the fix.
