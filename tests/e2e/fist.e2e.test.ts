// The fist on the built page (requirements R9 and R24, at the user's request:
// "a melee attack (use a fist, moving during a strike)"), real keys and the
// agent's clock at 1280x720 CSS px and dpr 1, ?agent=1&lockstep=1, where the
// fist is drawn at its medium size, 8 rows at the bottom centre:
// - the key legend strip and the start dialog list `3 fist` beside
//   `1/2 weapon`, the dialog's list the strip's;
// - 3 selects the fist: its art at rest, its knuckles (`(_)(_)(_)(_)`) one row
//   below the top of its footprint in the frame text (the rim above them an
//   opaque blank), the same on screen against the twin's mirror; with Digit3
//   eaten at the DOM, the rifle stays (the control);
// - Space strikes: on the strike's tick and the 7 after it the knuckles are at
//   the footprint's top (the blow), on the next 4 two rows below it (the
//   recoil), then one below it again (rest), in the frame text and the overlay;
//   no round spent and no trace (tests/e2e/page.ts checks every strike); these
//   rows are the test's own, not the twin's;
// - with W and ArrowLeft held through a strike, without Shift, the player walks
//   0.08 a tick and turns on every tick of it at the keyboard's default rate
//   (the fine start, then the ramp: sim/input.ts keyTurnBam), as the twin does;
// - the agent's scripted intents steer at gunner 1 with the fist, fire held: two
//   blows FIST_PERIOD_TICKS apart take its health from 20 to 10 to 0. The first
//   turns its cells red for HURT_TICKS ticks (tests/e2e/creature.ts, R9's cue),
//   then none until the second, its kill, on whose frame the counter
//   reads KILLS 1, and it is held red where it fell until M, the first multiple
//   of SIZE_EPOCH_TICKS at or after the kill + HURT_TICKS, and is gone from M;
//   walking on, the drop it left is taken, AMMO_DROP rounds.

import { describe, expect, it } from 'vitest';
import { createSession } from '../../src/core/dev-formats.ts';
import { BAM_TURN } from '../../src/core/math/angle.ts';
import { HURT_TICKS } from '../../src/core/render/hit-record.ts';
import { keyTurnBam, type TickIntent } from '../../src/core/sim/input.ts';
import { AMMO_DROP, FIST_DAMAGE, FIST_PERIOD_TICKS, GUNNER_HEALTH, KEY_TURN_BAM_PER_TICK as K, PLAYER_START_AMMO, PLAYER_WALK_PER_TICK as WALK } from '../../src/core/tuning.ts';
import { SIZE_EPOCH_TICKS } from '../../src/core/typeset/creature-art.ts';
import { DIALOG_ID } from '../../src/web/ui/dialog.ts';
import { anyRed, entityCells, expectRed, GUNNER, gunnerOf } from './creature.ts';
import { idle, intent, moves, startAndSetup } from './keys.ts';
import { LEVEL, stateOf, useBrowser, type Game, type Look } from './page.ts';
import { expectWeaponAtRest, expectWeaponDrawn, pieceOn, weaponOnScreen } from './weapon-art.ts';

const FIRE = intent({ fire: 1 });
const FIST = intent({ weapon: 3 });
/** The fist's knuckles, as the frame text shows them. */
const KNUCKLES = '(_)(_)(_)(_)';
/**
 * Rows below its footprint's top the fist's art is drawn, by ticks since a strike (its tick is 0): the blow at the
 * top for 8 ticks, the recoil 2 rows down for 4; then rest, 1 row down. The test's own numbers.
 */
const POSE = [0, 0, 0, 0, 0, 0, 0, 0, 2, 2, 2, 2] as const;
const REST = 1;
const poseAt = (since: number): number => POSE[since] ?? REST;

/** The frame text's rows that show the knuckles, centred under the aim (columns (cols − 12) >> 1 on). */
function knuckleRows(v: Look): number[] {
  const c = (v.cols - KNUCKLES.length) >> 1;
  return v.text.split('\n').flatMap((line, i) => (line.slice(c, c + KNUCKLES.length) === KNUCKLES ? [i + v.viewRow0] : []));
}

/** The fist drawn `down` rows below its footprint's top: its knuckles in the frame text on that row, and only there, and its texels so. */
function expectFist(v: Look, down: number, what: string): void {
  const top = v.rows - pieceOn(v, 3).p.h;
  expect(knuckleRows(v), `${what}: the knuckles in the frame text, ${down} row${down === 1 ? '' : 's'} below the footprint's top (row ${top})`).toEqual([top + down]);
  expectWeaponDrawn(v, 3, down, what);
}

/**
 * The scripted steering at gunner 1, from a Node Session on the page's level at seed 0: tick 1 selects the fist; until
 * the gunner is dead each tick turns toward it by up to KEY_TURN_BAM_PER_TICK, walks while it stands more than 0.7
 * cells off with the aim within 2^26 BAM of it, and holds fire; then idle until M; then a walk forward until its drop
 * is taken. With the kill's tick and M.
 */
const STEER = ((): { readonly script: readonly TickIntent[]; readonly kill: number; readonly m: number } => {
  const s = createSession({ level: LEVEL, seed: 0, layout: 'desktop-1920' });
  const script: TickIntent[] = [];
  let kill = 0;
  let m = 0;
  for (let t = 1; t <= 400; t++) {
    const st = s.state();
    const g = gunnerOf(st);
    const p = st.player;
    let x: TickIntent;
    if (kill === 0) {
      const err = (Math.round((Math.atan2(g.y - p.y, g.x - p.x) / (2 * Math.PI)) * BAM_TURN) - p.yaw) | 0;
      const aimed = Math.abs(err) < 2 ** 26;
      x = intent({ weapon: t === 1 ? 3 : 0, turnBam: Math.max(-K, Math.min(K, err)), move: aimed && Math.hypot(g.x - p.x, g.y - p.y) > 0.7 ? 1 : 0, fire: 1 });
    } else x = t < m ? intent({}) : intent({ move: 1 });
    script.push(x);
    s.step(x, { render: 'none' });
    const after = s.state();
    if (kill === 0 && gunnerOf(after).state === 'dead') {
      kill = t;
      m = Math.ceil((kill + HURT_TICKS) / SIZE_EPOCH_TICKS) * SIZE_EPOCH_TICKS;
    }
    if (after.player.ammo > p.ammo) return { script, kill, m };
  }
  throw new Error('the steering never took the drop');
})();

describe('the fist, on the built page', () => {
  const browser = useBrowser();

  it("the key legend strip and the start dialog list 3 fist beside 1/2 weapon, the dialog's list the strip's", async () => {
    const g = await browser.open();
    const items = await g.page.evaluate((id) => {
      const list = (q: string): { text: string; keys: string[] }[] => [...document.querySelectorAll(q)].map((li) => ({ text: li.textContent ?? '', keys: [...li.querySelectorAll('kbd')].map((k) => k.textContent ?? '') }));
      return { strip: list('#legend li[data-group="player"]'), dialog: list(`#${id} li`) };
    }, DIALOG_ID);
    expect(items.strip.find((i) => i.text.endsWith(' fist')), 'the strip: 3 fist').toEqual({ text: '3 fist', keys: ['3'] });
    expect(items.strip.find((i) => i.text.endsWith(' weapon')), 'the strip: 1/2 weapon').toEqual({ text: '1/2 weapon', keys: ['1', '2'] });
    expect(items.dialog, "the start dialog's list is the strip's").toEqual(items.strip);
    expect((await g.read()).dialog).toBe('start');
  });

  it("3 selects the fist: at rest, its knuckles one row below its footprint's top in the frame text, the twin frame, the same on screen", async () => {
    const g = await browser.open();
    await startAndSetup(g);
    await g.press('Digit3');
    const v = await g.advanceKeys(FIST);
    expect(stateOf(v).player.weapon).toBe(3);
    expectFist(v, REST, '3');
    expectWeaponAtRest(v, 3, '3');
    await g.expectTwinFrame('the fist selected');
    const onScreen = await weaponOnScreen(g, 3);
    expect(onScreen, 'the fist on screen').toMatchObject({ differ: 0 });
    // Not a blank rectangle: its art's ink is there (a twentieth of its pixels or more; the knuckles and sleeve are sparser than a gun).
    expect(onScreen.ink, 'ink on screen').toBeGreaterThan(onScreen.pixels / 20);
  });

  it('the control: Digit3 eaten at the DOM, the rifle stays and the fist is not drawn', async () => {
    const g = await browser.open({ eat: ['Digit3'] });
    await startAndSetup(g);
    await g.press('Digit3');
    const v = await g.advanceKeys(FIST);
    expect(stateOf(v).player.weapon, 'still the rifle').toBe(1);
    expect(() => expectFist(v, REST, '3 eaten'), 'no fist drawn').toThrow();
    expectWeaponAtRest(v, 1, '3 eaten');
  });

  it("a tap of Space strikes: the knuckles at the footprint's top for 8 ticks, two rows below it for 4, then one below again; no round spent, no trace", async () => {
    const g = await browser.open();
    await startAndSetup(g);
    await g.press('Digit3');
    await g.advanceKeys(FIST);
    await g.press('Space');
    const looks: Look[] = [await g.advanceKeys(FIRE)];
    // Each pose's first frame, to hold against the twin's.
    const captures = [await g.capture()];
    for (let since = 1; since <= FIST_PERIOD_TICKS + 2; since++) {
      looks.push(await g.advanceKeys(...idle(1)));
      if (poseAt(since) !== poseAt(since - 1)) captures.push(await g.capture());
    }
    const strike = stateOf(looks[0] as Look).player;
    expect(strike, 'the strike: its cooldown, its bit, no round spent').toMatchObject({ weapon: 3, fireCooldown: FIST_PERIOD_TICKS, struck: true, shot: 0, ammo: PLAYER_START_AMMO });
    looks.forEach((v, since) => expectFist(v, poseAt(since), `${since} ticks after the strike`));
    expect(looks.map(knuckleRows).map(([r]) => (r ?? -1) - (g.layout.rows - pieceOn(g.layout, 3).p.h)), 'the knuckles row by row: the blow, the recoil, rest').toEqual([
      ...Array<number>(8).fill(0),
      ...Array<number>(4).fill(2),
      ...Array<number>(FIST_PERIOD_TICKS + 3 - 12).fill(1),
    ]);
    expect(stateOf(looks.at(-1) as Look).player.ammo, 'no round spent').toBe(PLAYER_START_AMMO);
    expect(captures.map((c) => c.tick), "the blow's, the recoil's and rest's first frames").toEqual([2, 10, 14]);
    g.expectCaptures(captures, 'the strike');
    await g.expectTwinFrame('after the strike');
  });

  it("W and ArrowLeft held through a strike, without Shift: the player walks 0.08 and turns on every tick of it at the keyboard's default rate, the fine start and then the ramp, as the twin does", async () => {
    const g = await browser.open();
    await startAndSetup(g);
    await g.press('Digit3');
    const s0 = stateOf(await g.advanceKeys(FIST));
    for (const k of ['KeyW', 'ArrowLeft', 'Space']) await g.down(k);
    const looks: Look[] = [];
    for (let t = 1; t <= FIST_PERIOD_TICKS; t++) looks.push(await g.advanceKeys(intent({ move: 1, turnBam: -keyTurnBam(t, false), fire: 1 })));
    for (const k of ['KeyW', 'ArrowLeft', 'Space']) await g.up(k);
    expect(stateOf(looks[0] as Look).player, 'the strike on the first tick').toMatchObject({ struck: true, fireCooldown: FIST_PERIOD_TICKS });
    expect(moves(looks, s0).map(([dx, dy]) => Math.hypot(dx, dy)), 'a step of 0.08 on every tick').toEqual(Array(looks.length).fill(expect.closeTo(WALK, 9)));
    let yaw = s0.player.yaw;
    expect(looks.map((v) => stateOf(v).player.yaw), 'a turn on every tick, the profile tick by tick').toEqual(looks.map((_, i) => (yaw = (yaw - keyTurnBam(i + 1, false) + BAM_TURN) % BAM_TURN)));
    looks.forEach((v, since) => expectFist(v, poseAt(since), `walking and turning, ${since} ticks after the strike`));
    await g.expectTwin('walking and turning through a strike');
    await g.expectTwinFrame('walking and turning through a strike');
  });

  it("the agent's scripted steering at gunner 1, fire held: two blows take it from 20 to 10 to 0, each turning it red, the second on the kill frame with KILLS 1; held red where it fell until M, gone from M; walking on takes its drop, 10 rounds", async () => {
    const g = await browser.open();
    await startAndSetup(g);
    const { script, kill, m } = STEER;
    const looks: Look[] = [];
    for (const x of script) looks.push(await g.advanceLook(1, x));
    const at = (t: number): Look => looks[t - 1] as Look;
    // The blows: the ticks gunner 1's health fell.
    const health = looks.map((v) => gunnerOf(stateOf(v)).health);
    const blows = looks.map((v, i) => i).filter((i) => (health[i] ?? 0) < (i === 0 ? GUNNER_HEALTH : (health[i - 1] ?? 0))).map((i) => i + 1);
    expect(blows.length, `two blows, on ticks ${blows.join(', ')}`).toBe(2);
    const [first = 0, second = 0] = blows;
    expect([health[first - 2], health[first - 1], health[second - 1]], 'its health: 20, 10 after the first blow, 0 after the second').toEqual([GUNNER_HEALTH, GUNNER_HEALTH - FIST_DAMAGE, 0]);
    expect(second - first, 'FIST_PERIOD_TICKS apart').toBe(FIST_PERIOD_TICKS);
    expect(second, 'the second blow kills').toBe(kill);
    expect(gunnerOf(stateOf(at(kill))).state).toBe('dead');
    for (const t of blows) expect(stateOf(at(t)).player, `tick ${t}: the fist's strike, no round spent`).toMatchObject({ weapon: 3, struck: true, fireCooldown: FIST_PERIOD_TICKS, ammo: PLAYER_START_AMMO });
    // Red for HURT_TICKS ticks after the first blow, not between, red again from the kill to M.
    for (let t = first; t < first + HURT_TICKS; t++) expectRed(at(t), `tick ${t}, the first blow's`);
    for (let t = first + HURT_TICKS; t < kill; t++) expect(anyRed(at(t)), `tick ${t}: no cell red between the blows`).toBe(false);
    const fell = entityCells(at(kill), GUNNER).at;
    for (let t = kill; t < m; t++) {
      expectRed(at(t), `tick ${t}, dying`);
      if (t > kill) expect(entityCells(at(t), GUNNER).at, `tick ${t}: held where it fell (the player idle)`).toEqual(fell);
    }
    expect(entityCells(at(m), GUNNER).at, `tick ${m}: gone from M`).toEqual([]);
    // The counter: KILLS 1 on the kill's frame, KILLS 0 before it.
    expect(looks.map((v) => v.labels.kills), 'the kill counter').toEqual(looks.map((_, i) => (i + 1 < kill ? 'KILLS 0' : 'KILLS 1')));
    // Its drop, from the kill tick, taken by the walk on: AMMO_DROP rounds.
    const drop = (v: Look): unknown => stateOf(v).pickups.filter((q) => q.from === GUNNER).map((q) => q.kind);
    expect([drop(at(kill - 1)), drop(at(kill)), drop(at(script.length - 1))], 'its drop lies where it fell from the kill tick').toEqual([[], ['ammo'], ['ammo']]);
    const last = at(script.length);
    expect({ ammo: stateOf(last).player.ammo, drop: drop(last) }, 'walking on: the drop taken').toEqual({ ammo: PLAYER_START_AMMO + AMMO_DROP, drop: [] });
    await g.expectTwin('the drop taken');
    await g.expectTwinFrame('the drop taken');
  });
});
