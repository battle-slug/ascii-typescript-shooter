// The rifle's drain, the out-of-ammo signal and the refill on the built page
// (requirement R24, at the user's request: "show a clear 'out of ammo'
// signal", and "add a slow ammo refill at 0 (add 5 ammo after 5 seconds of
// being out of ammo)"), at 1280x720 CSS px and dpr 1, ?agent=1&lockstep=1.
// From Start the first tick is idle (or Shift+I's), then the agent's fire,
// held, drains the rifle: a round every RIFLE_PERIOD_TICKS from tick 2.
// - Tick 266 (5 rounds left, LAUNCHER_AMMO): LOW AMMO / 2 needs 5 at the
//   view's bottom left, over the kill counter (#glyph-ammo), and its status
//   line says so once; nothing shows at 6 rounds.
// - Tick 296, the last round's: on that frame, the shot's kick and trace
//   drawn, OUT OF AMMO / +5 in 5s / 3 fist, and one status write.
// - The wait: the rifle stays whole and at rest on every tick from tick 302
//   (its cooldown out), and the countdown is the whole seconds of sim time to
//   the refill: +5 in 4s from 60 ticks after the last round.
// - Esc on tick 400: ten reads, each at least 50 ms of the page's time and 3
//   animation frames apart, the clock refusing a tick between them, leave the
//   tick, the ammo and the label as they were; resumed, the count runs on.
// - Tick 596, REFILL_TICKS after the last round: 5 rounds, and the box turns
//   from OUT to LOW AMMO / 2 needs 5 in place (it is never hidden), with no
//   status write.
// - Fire held on, the refill's rounds go, and OUT again on tick 621 writes
//   nothing: the same dry spell.
// - Mortal, the player dies on tick 683 at 0 rounds: the box hides, and the
//   status line says nothing.
// Immortal mode (Shift+I on tick 1): the same ticks, health and armor never
// lowered; then, fire held on past tick 683, the player lives at full health,
// and the box shows on every tick, counting down to the next refill
// (REFILL_TICKS after out again), with nothing more said.
// The box's place and colours are checked on each state's frame (low, out,
// the countdown on tick 400, the refill, out again, and immortal past tick
// 683): it never meets the weapon's rectangle, and it is never red, its
// computed colours and its pixels on screen greys (R, G and B within 8 of each
// other). Every frame of the waits checks its text, and the kill counter's
// KILLS 0. The state is the twin's at each change, and the frames there too.

import { describe, expect, it } from 'vitest';
import type { TickIntent } from '../../src/core/sim/input.ts';
import { LAUNCHER_AMMO, PLAYER_MAX_HEALTH, PLAYER_START_AMMO, REFILL_AMMO, REFILL_TICKS, RIFLE_AMMO, RIFLE_PERIOD_TICKS, TICK_HZ } from '../../src/core/tuning.ts';
import { AMMO_ID } from '../../src/web/ui/status.ts';
import { intent } from './keys.ts';
import { boxOf, expectNeutralColours, expectNeutralOnScreen, labels, meets, watchWrites, weaponBox, writes } from './labels.ts';
import { expectShot, framesPass, stateOf, useBrowser, type Game, type Look } from './page.ts';
import { expectWeaponAtRest, expectWeaponDrawn } from './weapon-art.ts';

const FIRE = intent({ fire: 1 });
const TOGGLE = intent({ toggleImmortal: 1 });

/** Round k of the drain goes on this tick: one every RIFLE_PERIOD_TICKS from tick 2. */
const roundTick = (k: number): number => 2 + RIFLE_PERIOD_TICKS * (k - 1);
/** LAUNCHER_AMMO rounds left: low. */
const LOW = roundTick((PLAYER_START_AMMO - LAUNCHER_AMMO) / RIFLE_AMMO);
/** The last round: out. */
const OUT = roundTick(PLAYER_START_AMMO / RIFLE_AMMO);
/** The refill: REFILL_TICKS ticks after the last round, REFILL_AMMO rounds. */
const REFILL = OUT + REFILL_TICKS;
/** Fire held on: the refill's rounds, from the tick after it, the last of them out again. */
const OUT_AGAIN = REFILL + 1 + RIFLE_PERIOD_TICKS * (REFILL_AMMO / RIFLE_AMMO - 1);
/** The tick the wait's rifle is at rest from: the last round's cooldown out. */
const AT_REST = OUT + RIFLE_PERIOD_TICKS;
/** Esc. */
const PAUSE_AT = 400;
/** The tick the mortal player dies on, at 0 rounds; immortal, the drain runs on PAST_DEATH ticks beyond it. */
const MORTAL_DEATH = 683;
const PAST_DEATH = 30;

/** The signal's lines, as the player reads them: low, and out with a gun in hand, `s` whole seconds to the refill. */
const LOW_TEXT = `LOW AMMO\n2 needs ${LAUNCHER_AMMO}`;
const outText = (s: number): string => `OUT OF AMMO\n+${REFILL_AMMO} in ${s}s\n3 fist`;
/** What its status line says, once each in a dry spell: the low, and the spell's first out. */
const SAYS_LOW = `Low ammo: 2 needs ${LAUNCHER_AMMO}.`;
const SAYS_OUT = `Out of ammo. ${REFILL_AMMO} more in ${REFILL_TICKS / TICK_HZ} seconds; 3 is the fist; kills drop ammo.`;
/** The countdown on tick t of a wait: the whole seconds of sim time to its refill (the first's by default). */
const secondsAt = (t: number, refill = REFILL): number => Math.ceil((refill - t) / TICK_HZ);

/** The box shows `text` on this frame, clear of the weapon's rectangle and grey, on screen too. */
async function expectSignal(g: Game, v: Look, text: string, what: string): Promise<void> {
  expect(v.labels.ammo, `${what}: the signal`).toBe(text);
  const box = await boxOf(g, AMMO_ID);
  if (box === null) throw new Error(`${what}: the signal has no box`);
  const weapon = weaponBox(g, stateOf(v).player.weapon);
  expect(meets(box, weapon), `${what}: the signal ${JSON.stringify(box)} clear of the weapon ${JSON.stringify(weapon)}`).toBe(false);
  await expectNeutralColours(g, AMMO_ID, what);
  await expectNeutralOnScreen(g, AMMO_ID, what);
}

/** advance(n, intent) and the look at its last tick, which must be `tick`. */
async function to(g: Game, tick: number, x: TickIntent): Promise<Look> {
  const n = tick - stateOf(await g.look(`before tick ${tick}`)).tick;
  const v = await g.advanceLook(n, x);
  expect(v.read.tick, 'the tick').toBe(tick);
  return v;
}

/** The drain, from Start: the first tick idle, or Shift+I's with `immortal`; then the agent's fire, held through the refill and out again. */
async function drain(g: Game, immortal: boolean): Promise<void> {
  const mode = immortal ? 'immortal' : 'mortal';
  const kept = (v: Look, what: string): void => {
    const p = stateOf(v).player;
    expect({ immortal: p.immortal, alive: p.alive }, `${what}: ${mode}, alive`).toEqual({ immortal, alive: true });
    if (immortal) expect([p.health, p.armor], `${what}: no hit lowers health or armor`).toEqual([PLAYER_MAX_HEALTH, 0]);
  };
  await watchWrites(g);
  if (immortal) await g.press('Shift+KeyI');
  const first = await g.advanceKeys(immortal ? TOGGLE : intent({}));
  expect(first.read.tick).toBe(1);
  kept(first, 'tick 1');
  expect(first.labels, 'tick 1: KILLS 0, no signal').toEqual({ kills: 'KILLS 0', ammo: null, status: '' });

  // To LAUNCHER_AMMO + 1 rounds: nothing shows.
  const six = await to(g, LOW - 1, FIRE);
  expect(stateOf(six).player.ammo, `tick ${LOW - 1}`).toBe(LAUNCHER_AMMO + RIFLE_AMMO);
  expect(six.labels.ammo, `tick ${LOW - 1}: ${LAUNCHER_AMMO + RIFLE_AMMO} rounds, no signal`).toBeNull();
  expect(await writes(g), `tick ${LOW - 1}: no write yet`).toMatchObject({ ammo: { text: 0, attr: 0 }, said: [] });

  // Low: LAUNCHER_AMMO rounds.
  const low = await to(g, LOW, FIRE);
  kept(low, `tick ${LOW}`);
  expect(stateOf(low).player.ammo, `tick ${LOW}: ${LAUNCHER_AMMO} rounds`).toBe(LAUNCHER_AMMO);
  await expectSignal(g, low, LOW_TEXT, `tick ${LOW}: low`);
  expect((await writes(g)).said, `tick ${LOW}: the status line, once`).toEqual([SAYS_LOW]);
  await g.expectTwinFrame(`tick ${LOW}: low`);

  // The last round, on its frame: its kick and trace, and out.
  await to(g, OUT - 1, FIRE);
  const out = await to(g, OUT, FIRE);
  kept(out, `tick ${OUT}`);
  expect(stateOf(out).player).toMatchObject({ ammo: 0, shot: 1, weapon: 1, refill: 1 });
  expectShot(out, 1, `tick ${OUT}: the last round's trace`);
  expectWeaponDrawn(out, 1, 1, `tick ${OUT}: the last round's kick, a row down`, { trace: true });
  await expectSignal(g, out, outText(5), `tick ${OUT}: out`);
  expect((await writes(g)).said, `tick ${OUT}: the status line, once more`).toEqual([SAYS_LOW, SAYS_OUT]);
  await g.expectTwinFrame(`tick ${OUT}: out`);

  // The wait, to the pause: the rifle whole and at rest from its cooldown's end, and the countdown.
  const wait = async (from: number, until: number): Promise<void> => {
    for (let t = from; t <= until; t++) {
      const v = await g.advanceLook(1, FIRE);
      expect(v.read.tick).toBe(t);
      const p = stateOf(v).player;
      expect({ ammo: p.ammo, weapon: p.weapon, shot: p.shot }, `tick ${t}: dry, the rifle in hand, no shot`).toEqual({ ammo: 0, weapon: 1, shot: 0 });
      if (t >= AT_REST) expectWeaponAtRest(v, 1, `tick ${t}: the wait`);
      expect([v.labels.ammo, v.labels.kills], `tick ${t}: the countdown, and no kill`).toEqual([outText(secondsAt(t)), 'KILLS 0']);
    }
  };
  await wait(OUT + 1, PAUSE_AT);
  const at400 = await g.look(`tick ${PAUSE_AT}`);
  kept(at400, `tick ${PAUSE_AT}`);
  expect(secondsAt(OUT + TICK_HZ), `${TICK_HZ} ticks after the last round`).toBe(4);
  await expectSignal(g, at400, outText(secondsAt(PAUSE_AT)), `tick ${PAUSE_AT}`);
  await g.expectTwin(`tick ${PAUSE_AT}`);

  // Paused: real time passes, the clock refuses every tick, and nothing moves.
  await g.press('Escape');
  await g.expectDialog('paused');
  const still = async (): Promise<unknown> => {
    const r = await g.read();
    return { tick: r.tick, ammo: r.state?.player.ammo, refill: r.state?.player.refill, label: (await labels(g)).ammo };
  };
  const held = await still();
  expect(held, 'paused').toEqual({ tick: PAUSE_AT, ammo: 0, refill: PAUSE_AT - OUT + 1, label: outText(secondsAt(PAUSE_AT)) });
  for (let n = 1; n < 10; n++) {
    await framesPass(g, 3, 50);
    expect(await g.advance(1), `paused, read ${n + 1}: no tick runs`).toBe(0);
    expect(await still(), `paused, read ${n + 1}`).toEqual(held);
  }
  await g.press('Escape');
  await g.expectDialog(null);
  await wait(PAUSE_AT + 1, REFILL - 1);

  // The refill: the box turns from OUT to LOW in place, and says nothing.
  const refill = await to(g, REFILL, FIRE);
  kept(refill, `tick ${REFILL}`);
  expect(stateOf(refill).player, `tick ${REFILL}: ${REFILL_AMMO} rounds, ${REFILL_TICKS} ticks after the last round`).toMatchObject({ ammo: REFILL_AMMO, refill: 0 });
  await expectSignal(g, refill, LOW_TEXT, `tick ${REFILL}: the refill`);
  expect(await writes(g), `tick ${REFILL}: shown since tick ${LOW}, never hidden, and nothing more said`).toMatchObject({ ammo: { hidden: 1 }, said: [SAYS_LOW, SAYS_OUT] });
  await g.expectTwinFrame(`tick ${REFILL}: the refill`);

  // Fire held on: out again, in the same dry spell.
  await to(g, OUT_AGAIN - 1, FIRE);
  const again = await to(g, OUT_AGAIN, FIRE);
  kept(again, `tick ${OUT_AGAIN}`);
  expect(stateOf(again).player, `tick ${OUT_AGAIN}: out again`).toMatchObject({ ammo: 0, shot: 1, refill: 1 });
  await expectSignal(g, again, outText(5), `tick ${OUT_AGAIN}: out again`);
  expect(await writes(g), `tick ${OUT_AGAIN}: never hidden, nothing more said`).toMatchObject({ ammo: { hidden: 1 }, said: [SAYS_LOW, SAYS_OUT] });
  expect(again.labels.kills, 'no kill').toBe('KILLS 0');
  await g.expectTwinFrame(`tick ${OUT_AGAIN}: out again`);
}

describe('the drain, the out-of-ammo signal and the refill, on the built page', () => {
  const browser = useBrowser();

  it("the agent's fire drains the rifle: LOW AMMO at 5 rounds and OUT OF AMMO on the last round's frame, each said once; the rifle whole and at rest through the wait, its countdown in sim time, frozen by a pause; the refill's 5 rounds turn the box to LOW in place, OUT again says nothing, and the death at 0 hides it silently", async () => {
    const g = await browser.open();
    await g.press('Enter');
    await g.expectDialog(null);
    await drain(g, false);
    // On, fire held, to the death at 0 rounds: the box hides, and nothing is said.
    let v = await g.look('after out again');
    while (stateOf(v).player.alive) {
      expect(stateOf(v).tick, 'the death within 200 ticks').toBeLessThan(OUT_AGAIN + 200);
      v = await g.advanceLook(1, FIRE);
    }
    const p = stateOf(v).player;
    expect({ ammo: p.ammo, tick: v.read.tick }, `dead at 0 rounds, on tick ${MORTAL_DEATH}`).toEqual({ ammo: 0, tick: MORTAL_DEATH });
    expect(v.labels, 'dead: the box hidden').toMatchObject({ ammo: null, kills: 'KILLS 0' });
    expect(await writes(g), 'dead: hidden once, and nothing said').toMatchObject({ ammo: { hidden: 2 }, said: [SAYS_LOW, SAYS_OUT] });
    await g.expectTwin('dead');
  });

  it(`immortal mode (Shift+I on tick 1): the same ticks, no hit lowering health or armor; fire held on past tick ${MORTAL_DEATH}, where the mortal player dies, alive at full health, the box shown and counting down to the next refill, nothing more said`, async () => {
    const g = await browser.open();
    await g.press('Enter');
    await g.expectDialog(null);
    await drain(g, true);
    // On past the mortal player's death: the next refill is REFILL_TICKS after out again.
    const next = OUT_AGAIN + REFILL_TICKS;
    const end = MORTAL_DEATH + PAST_DEATH;
    expect(end, 'past the death, before the next refill').toBeLessThan(next);
    for (let t = OUT_AGAIN + 1; t <= end; t++) {
      const v = await g.advanceLook(1, FIRE);
      expect(v.read.tick).toBe(t);
      const p = stateOf(v).player;
      expect({ alive: p.alive, immortal: p.immortal, health: p.health, armor: p.armor, ammo: p.ammo, weapon: p.weapon }, `tick ${t}: alive, nothing lowered, dry`).toEqual({
        alive: true,
        immortal: true,
        health: PLAYER_MAX_HEALTH,
        armor: 0,
        ammo: 0,
        weapon: 1,
      });
      expect([v.labels.ammo, v.labels.kills], `tick ${t}: the countdown to the next refill, and no kill`).toEqual([outText(secondsAt(t, next)), 'KILLS 0']);
    }
    const past = await g.look(`tick ${end}`);
    await expectSignal(g, past, outText(secondsAt(end, next)), `tick ${end}: immortal, past the mortal death`);
    expect(await writes(g), `tick ${end}: never hidden, nothing more said`).toMatchObject({ ammo: { hidden: 1 }, said: [SAYS_LOW, SAYS_OUT] });
    await g.expectTwin('immortal, past the mortal death');
  });
});
