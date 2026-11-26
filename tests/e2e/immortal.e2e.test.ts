// Immortal mode on the built page with real keys (the user's "immortal mode key
// combination"), and its stats in the IMMORTAL label (requirement R22's
// immortal mode, at the user's request: "in immortal mode the alternative
// stats should be shown with number of hits taken and health going negative
// accordingly", "where the indicator of immortal mode is shown, not shown in
// the normal mode"), at ?agent=1&lockstep=1: every tick is a frame, so every
// number here is exact.
// - Shift+I turns the mode on at the next tick: the label (#glyph-immortal)
//   shows IMMORTAL over its stats (#glyph-immortal-stats), HITS 0 over HP 100,
//   and the status line says "Immortal mode on". At idle gunner 1's hit on
//   tick 16 lands (state().hits) and lowers nothing, health staying 100, and
//   the box reads HITS 1 / HP 94: the health a mortal player has there (the
//   controls below), as state().player's ledger fields say. Shift+I again
//   turns it off: hidden, its stats cleared, the ledger 0 and the real health
//   100, the switch-on's. On again: HITS 0 / HP 100.
// - Below 0: on from tick 1 to tick 683, the tick a mortal player dies on:
//   HITS 15 / HP -4, the health of a mortal Node Session on the same level and
//   seed at that tick; each of the 15 hits writes the stats once, on its own
//   frame, with that mortal player's health after the hit (16 writes in 683
//   frames, the switch-on's first). The real health stays 100, and the player
//   lives on.
// - The edge ticks: on exactly on tick 16 counts that tick's hit, the first
//   reading HITS 1 / HP 94 with the real health 100; off exactly on tick 74 is
//   mortal from its start, the spit taking the real health to 92, the box
//   hidden and cleared; on again on tick 76 starts there, HITS 0 / HP 92, and
//   tick 106's hit reads HITS 1 / HP 86.
// - MutationObservers count the DOM writes apart: the box's own (its hidden
//   attribute, IMMORTAL), its stats, and the status line: the box and the
//   status line once a toggle, the stats once a change of a number and once,
//   cleared, at the switch-off; nothing per frame. Every live region in the
//   page (tests/e2e/labels.ts watchWrites) hears the toggles only, never a
//   hit: the box is read on demand.
// - The box's pixels on screen, and its computed colours, are greys: never
//   red. The stats are drawn, not only in the page: on the switch-on's frame
//   and below 0, a box of their own inside the label's, below IMMORTAL's
//   line, with their text's light pixels on screen (tests/e2e/labels.ts
//   expectStatsDrawn).
// - No step in immortal mode brings the player within reach of a health or
//   armor pickup (sim/actors.ts takePickups), so no number here leans on the
//   rule that leaves them on the floor while the mode is on (tested in Node,
//   tests/sim/immortal.test.ts).
// - The page's state and sim hash are a Node twin's throughout.
//
// Controls: KeyQ, plain I and Ctrl+Shift+I toggle nothing (no box, no stats
// written, and the hit on tick 16 lowers health to 94); a held Shift+I's key
// repeat toggles nothing more; under the key-eater for KeyI, Shift+I does
// nothing. tools/e2e-mutants.ts removes the stats' write, the ledger's health,
// its reset at the switch-off and the sim's damage sum, one at a time: the
// first test catches each.

import { describe, expect, it } from 'vitest';
import { createSession } from '../../src/core/dev-formats.ts';
import { IMMORTAL_LABEL, immortalMessage } from '../../src/core/input/immortal.ts';
import { IDLE_INTENT } from '../../src/core/sim/input.ts';
import { GUNNER_DAMAGE, PICKUP_RADIUS, PLAYER_MAX_HEALTH, PLAYER_RADIUS, SPIT_DAMAGE } from '../../src/core/tuning.ts';
import { IMMORTAL_ID, IMMORTAL_STATS_ID, IMMORTAL_STATUS_ID } from '../../src/web/ui/immortal.ts';
import { idle, intent, startAndSetup } from './keys.ts';
import { expectNeutralColours, expectNeutralOnScreen, expectStatsDrawn, watchWrites, writes } from './labels.ts';
import { LEVEL, stateOf, useBrowser, type Game, type Look } from './page.ts';

const TOGGLE = intent({ toggleImmortal: 1 });
/** The tick a mortal idle player dies on, on typesetter-test at seed 0 (tests/e2e/death.e2e.test.ts). */
const DEATH_TICK = 683;

interface Indicator {
  readonly hidden: boolean;
  /** The box's text: IMMORTAL, a line feed, then its stats (empty while the mode is off). */
  readonly text: string;
  /** The stats' own text, or null when #glyph-immortal-stats is not inside the box. */
  readonly stats: string | null;
  readonly status: string;
  /** Mutation records since watch(): on the box (its attributes and its text outside the stats), on the stats, on the status line. */
  readonly labelWrites: number;
  readonly statsWrites: number;
  readonly statusWrites: number;
  /** The texts the stats were given since watch(), in order, one a write ('' for a clear). */
  readonly statsSaid: readonly string[];
}

interface WriteCounts {
  readonly label: number;
  readonly stats: number;
  readonly status: number;
  readonly said: readonly string[];
}

/** Starts counting the DOM writes to the box (apart from its stats), to its stats and to the status line: a MutationObserver over the box and one over the status line, their records kept. */
async function watch(g: Game): Promise<void> {
  await g.page.evaluate(
    ({ label, stats, status }) => {
      const l = document.getElementById(label);
      const t = document.getElementById(stats);
      const s = document.getElementById(status);
      if (l === null || t === null || s === null || !l.contains(t)) throw new Error('no immortal label with its stats inside, or no status line');
      const counts = { label: 0, stats: 0, status: 0 };
      const said: string[] = [];
      const take = (records: readonly MutationRecord[]): void => {
        for (const r of records) {
          if (!t.contains(r.target)) {
            counts.label++;
            continue;
          }
          counts.stats++;
          if (r.type === 'childList') said.push([...r.addedNodes].map((n) => n.textContent ?? '').join(''));
        }
      };
      const ol = new MutationObserver(take);
      const os = new MutationObserver((records) => (counts.status += records.length));
      const opts = { attributes: true, childList: true, characterData: true, subtree: true };
      ol.observe(l, opts);
      os.observe(s, opts);
      Object.defineProperty(window, '__writes', {
        value: (): WriteCounts => {
          take(ol.takeRecords());
          counts.status += os.takeRecords().length;
          return { ...counts, said: said.slice() };
        },
      });
    },
    { label: IMMORTAL_ID, stats: IMMORTAL_STATS_ID, status: IMMORTAL_STATUS_ID },
  );
}

async function indicator(g: Game): Promise<Indicator> {
  return g.page.evaluate(
    ({ label, stats, status }) => {
      const l = document.getElementById(label);
      const t = document.getElementById(stats);
      const s = document.getElementById(status);
      const w = (window as unknown as { __writes?: () => WriteCounts }).__writes?.() ?? { label: -1, stats: -1, status: -1, said: [] };
      return {
        hidden: l?.hidden === true,
        text: l?.textContent ?? '',
        stats: l !== null && t !== null && l.contains(t) ? (t.textContent ?? '') : null,
        status: s?.textContent ?? '',
        labelWrites: w.label,
        statsWrites: w.stats,
        statusWrites: w.status,
        statsSaid: w.said,
      };
    },
    { label: IMMORTAL_ID, stats: IMMORTAL_STATS_ID, status: IMMORTAL_STATUS_ID },
  );
}

/** The box's text while the mode is on: IMMORTAL over `stats`. */
const shows = (stats: string): string => `${IMMORTAL_LABEL}\n${stats}`;
/** The box's text while the mode is off: IMMORTAL, its stats cleared. */
const OFF_TEXT = `${IMMORTAL_LABEL}\n`;

/** No health or armor pickup within the player's reach (sim/actors.ts takePickups: its radius and PICKUP_RADIUS), none taken: the rule that leaves them on the floor while immortal never acts here. */
function expectNoPackInReach(v: Look, where: string): void {
  const s = stateOf(v);
  const r = PLAYER_RADIUS + PICKUP_RADIUS;
  const packs = s.pickups.filter((p) => p.kind === 'health' || p.kind === 'armor');
  expect(packs.length, `${where}: the level's health and armor pickups`).toBeGreaterThan(0);
  const near = packs.filter((p) => p.taken || (p.x - s.player.x) ** 2 + (p.y - s.player.y) ** 2 < r * r);
  expect(near, `${where}: no health or armor pickup in reach, none taken`).toEqual([]);
}

/** A mortal idle player on the page's level and seed (a Node Session, render 'none'): its health after each tick it was hit on, to `ticks`. */
function mortalIdle(ticks: number): { readonly hits: readonly (readonly [number, number])[]; readonly death: number } {
  const s = createSession({ level: LEVEL, seed: 0, layout: 'desktop-1920' });
  const hits: [number, number][] = [];
  let death = 0;
  let health = s.state().player.health;
  for (let t = 1; t <= ticks; t++) {
    s.step(IDLE_INTENT, { render: 'none' });
    const p = s.state().player;
    expect([p.armor, p.immortal], `the mortal player, tick ${t}: no armor, mortal`).toEqual([0, false]);
    if (p.health < health) hits.push([t, p.health]);
    if (death === 0 && !p.alive) death = t;
    health = p.health;
  }
  return { hits, death };
}

describe('immortal mode, real keys on the built page', () => {
  const browser = useBrowser();

  it("Shift+I: on at the next tick, the label shows IMMORTAL over HITS 0 and HP 100 and the status line says so; gunner 1's hit on tick 16 lands, lowers nothing and reads HITS 1 / HP 94; Shift+I again turns it off and clears the stats; on again, HITS 0 / HP 100; the box and the status line written once a toggle, the stats once a change", async () => {
    const g = await browser.open();
    await startAndSetup(g);
    await watch(g);
    expect(await indicator(g), 'off at Start').toEqual({ hidden: true, text: OFF_TEXT, stats: '', status: '', labelWrites: 0, statsWrites: 0, statusWrites: 0, statsSaid: [] });
    await g.press('Shift+KeyI');
    const on = await g.advanceKeys(TOGGLE);
    expect(stateOf(on).player, 'on from tick 1: no hit yet, the ledger at the real health').toMatchObject({ immortal: true, health: PLAYER_MAX_HEALTH, armor: 0, immortalHits: 0, wouldHealth: PLAYER_MAX_HEALTH, wouldArmor: 0 });
    expect(await indicator(g), 'on: shown, the stats written once, the status line once').toEqual({
      hidden: false,
      text: shows('HITS 0\nHP 100'),
      stats: 'HITS 0\nHP 100',
      status: immortalMessage(true),
      labelWrites: 1,
      statsWrites: 1,
      statusWrites: 1,
      statsSaid: ['HITS 0\nHP 100'],
    });
    expectNoPackInReach(on, 'on');
    await expectStatsDrawn(g, 'on');
    await g.expectTwin('on');

    const hit = await g.advanceKeys(...idle(15));
    expect(hit.read.tick).toBe(16);
    expect(stateOf(hit).hits, "tick 16: gunner 1's hit lands").toEqual([1]);
    expect(stateOf(hit).player, 'it lowers nothing, and the ledger counts it').toMatchObject({
      health: PLAYER_MAX_HEALTH,
      armor: 0,
      immortal: true,
      immortalHits: 1,
      wouldHealth: PLAYER_MAX_HEALTH - GUNNER_DAMAGE,
      wouldArmor: 0,
    });
    expect(await indicator(g), "tick 16: HITS 1 / HP 94, the mortal player's health there; the stats written once in 15 frames, nothing else").toEqual({
      hidden: false,
      text: shows('HITS 1\nHP 94'),
      stats: 'HITS 1\nHP 94',
      status: immortalMessage(true),
      labelWrites: 1,
      statsWrites: 2,
      statusWrites: 1,
      statsSaid: ['HITS 0\nHP 100', 'HITS 1\nHP 94'],
    });
    expectNoPackInReach(hit, 'tick 16');
    await g.expectTwin('a hit');

    await g.press('Shift+KeyI');
    const off = await g.advanceKeys(TOGGLE);
    expect(stateOf(off).player, "off: the switch-on's health and armor, the ledger 0").toMatchObject({ immortal: false, health: PLAYER_MAX_HEALTH, armor: 0, immortalHits: 0, wouldHealth: PLAYER_MAX_HEALTH, wouldArmor: 0 });
    expect(await indicator(g), 'off: hidden, the stats cleared once, the status line once').toEqual({
      hidden: true,
      text: OFF_TEXT,
      stats: '',
      status: immortalMessage(false),
      labelWrites: 2,
      statsWrites: 3,
      statusWrites: 2,
      statsSaid: ['HITS 0\nHP 100', 'HITS 1\nHP 94', ''],
    });
    await g.expectTwin('off');

    // An idle tick first: the toggle is edge-triggered, so on the tick right after one it would toggle nothing.
    expect((await g.advanceKeys(IDLE_INTENT)).read.tick).toBe(18);
    await g.press('Shift+KeyI');
    const again = await g.advanceKeys(TOGGLE);
    expect(again.read.tick).toBe(19);
    expect(stateOf(again).player, 'on again: the count starts at 0, at the real health').toMatchObject({ immortal: true, health: PLAYER_MAX_HEALTH, immortalHits: 0, wouldHealth: PLAYER_MAX_HEALTH, wouldArmor: 0 });
    expect(await indicator(g), 'on again: HITS 0 / HP 100, written once').toEqual({
      hidden: false,
      text: shows('HITS 0\nHP 100'),
      stats: 'HITS 0\nHP 100',
      status: immortalMessage(true),
      labelWrites: 3,
      statsWrites: 4,
      statusWrites: 3,
      statsSaid: ['HITS 0\nHP 100', 'HITS 1\nHP 94', '', 'HITS 0\nHP 100'],
    });
    expectNoPackInReach(again, 'on again');
    await g.expectTwin('on, a hit, off, on again');
  });

  it(`below 0: on from tick 1 to tick ${DEATH_TICK}, where a mortal player dies, HITS 15 / HP -4, that player's health; each hit writes the stats once, on its own frame, with the mortal player's health after it; the real health 100, alive; only the toggle heard, never a hit; the box's pixels greys`, async () => {
    const mortal = mortalIdle(DEATH_TICK);
    expect(mortal.death, 'the mortal player dies on tick 683').toBe(DEATH_TICK);
    expect(mortal.hits.length, "the mortal player's hits to its death").toBe(15);
    expect(mortal.hits.at(-1), 'the killing hit: health -4 on tick 683').toEqual([DEATH_TICK, -4]);
    expect(mortal.hits.slice(0, 2), "gunner 1's 6 on tick 16, then a spit's 8 on tick 74").toEqual([
      [16, PLAYER_MAX_HEALTH - GUNNER_DAMAGE],
      [74, PLAYER_MAX_HEALTH - GUNNER_DAMAGE - SPIT_DAMAGE],
    ]);

    const g = await browser.open();
    await startAndSetup(g);
    await watch(g);
    await watchWrites(g);
    await g.press('Shift+KeyI');
    const on = await g.advanceKeys(TOGGLE);
    expect(stateOf(on).player.immortal, 'on from tick 1').toBe(true);
    expect(await indicator(g), 'on: HITS 0 / HP 100').toMatchObject({ hidden: false, text: shows('HITS 0\nHP 100'), statsWrites: 1 });
    let at = 1;
    for (const [i, [tick, health]] of mortal.hits.entries()) {
      if (tick - 1 > at) {
        const before = await g.advanceKeys(...idle(tick - 1 - at));
        expect([before.read.tick, (await indicator(g)).statsWrites], `to tick ${tick - 1}: no stats write since the last hit`).toEqual([tick - 1, i + 1]);
      }
      const v = await g.advanceKeys(IDLE_INTENT);
      expect(v.read.tick).toBe(tick);
      expect(stateOf(v).player, `tick ${tick}: hit ${i + 1}, nothing lowered`).toMatchObject({ health: PLAYER_MAX_HEALTH, armor: 0, alive: true, immortal: true, immortalHits: i + 1, wouldHealth: health, wouldArmor: 0 });
      const box = await indicator(g);
      expect([box.text, box.statsWrites], `tick ${tick}: the stats written once, on this frame, with the mortal player's health`).toEqual([shows(`HITS ${i + 1}\nHP ${health}`), i + 2]);
      at = tick;
    }

    const end = await g.look('the mortal death tick');
    expect(end.read.tick).toBe(DEATH_TICK);
    expect(stateOf(end).player, 'the real health 100, alive; the box at -4').toMatchObject({ health: PLAYER_MAX_HEALTH, armor: 0, alive: true, immortal: true, immortalHits: 15, wouldHealth: -4, wouldArmor: 0 });
    const box = await indicator(g);
    expect(box, 'HITS 15 / HP -4: 16 stats writes in 683 frames, the box and the status line written once').toEqual({
      hidden: false,
      text: shows('HITS 15\nHP -4'),
      stats: 'HITS 15\nHP -4',
      status: immortalMessage(true),
      labelWrites: 1,
      statsWrites: 16,
      statusWrites: 1,
      statsSaid: ['HITS 0\nHP 100', ...mortal.hits.map(([, h], i) => `HITS ${i + 1}\nHP ${h}`)],
    });
    expect(await writes(g), 'the live regions: the toggle said once, no hit announced').toMatchObject({ live: 1, liveSaid: [immortalMessage(true)] });
    expect(await g.page.evaluate((id) => ['aria-hidden', 'role', 'aria-live'].map((a) => document.getElementById(id)?.getAttribute(a) ?? null), IMMORTAL_ID), 'a plain box, read on demand').toEqual([null, null, null]);
    await expectNeutralColours(g, IMMORTAL_ID, 'below 0');
    await expectNeutralColours(g, IMMORTAL_STATS_ID, 'below 0');
    await expectNeutralOnScreen(g, IMMORTAL_ID, 'below 0');
    await expectStatsDrawn(g, 'below 0');
    expectNoPackInReach(end, 'below 0');
    await g.expectTwin('below 0');
  });

  it("the edge ticks: on exactly on tick 16 counts its hit, the first reading HITS 1 / HP 94 with the real health 100; off exactly on tick 74 is mortal from its start, the spit taking the real health to 92, the box hidden and cleared; on again on tick 76, HITS 0 / HP 92, and tick 106's hit reads HITS 1 / HP 86", async () => {
    const g = await browser.open();
    await startAndSetup(g);
    await watch(g);
    expect((await g.advanceKeys(...idle(15))).read.tick).toBe(15);
    await g.press('Shift+KeyI');
    const on = await g.advanceKeys(TOGGLE);
    expect(on.read.tick).toBe(16);
    expect(stateOf(on).hits, "tick 16: gunner 1's hit lands on the switch-on tick").toEqual([1]);
    expect(stateOf(on).player, 'on exactly on tick 16: its hit counted, nothing lowered').toMatchObject({ immortal: true, health: PLAYER_MAX_HEALTH, armor: 0, immortalHits: 1, wouldHealth: PLAYER_MAX_HEALTH - GUNNER_DAMAGE });
    expect(await indicator(g), 'the first reading is HITS 1 / HP 94, written once').toMatchObject({ hidden: false, text: shows('HITS 1\nHP 94'), statsSaid: ['HITS 1\nHP 94'] });
    expectNoPackInReach(on, 'on at tick 16');

    expect((await g.advanceKeys(...idle(57))).read.tick).toBe(73);
    await g.press('Shift+KeyI');
    const off = await g.advanceKeys(TOGGLE);
    expect(off.read.tick).toBe(74);
    expect(stateOf(off).player, "off exactly on tick 74: mortal from its start, the spit's 8 taken").toMatchObject({
      immortal: false,
      health: PLAYER_MAX_HEALTH - SPIT_DAMAGE,
      armor: 0,
      immortalHits: 0,
      wouldHealth: PLAYER_MAX_HEALTH - SPIT_DAMAGE,
    });
    expect(await indicator(g), 'off: hidden, cleared').toMatchObject({ hidden: true, text: OFF_TEXT, status: immortalMessage(false), statsSaid: ['HITS 1\nHP 94', ''] });

    expect((await g.advanceKeys(IDLE_INTENT)).read.tick).toBe(75);
    await g.press('Shift+KeyI');
    const again = await g.advanceKeys(TOGGLE);
    expect(again.read.tick).toBe(76);
    expect(stateOf(again).player, 'on again on tick 76: from 0, at the real 92').toMatchObject({ immortal: true, health: 92, immortalHits: 0, wouldHealth: 92 });
    expect(await indicator(g), 'HITS 0 / HP 92').toMatchObject({ hidden: false, text: shows('HITS 0\nHP 92') });
    expectNoPackInReach(again, 'on at tick 76');

    const hit = await g.advanceKeys(...idle(30));
    expect(hit.read.tick).toBe(106);
    expect(stateOf(hit).player, "tick 106: a gunner's hit, the real health still 92").toMatchObject({ immortal: true, health: 92, immortalHits: 1, wouldHealth: 92 - GUNNER_DAMAGE });
    expect(await indicator(g), 'HITS 1 / HP 86; the stats written once a change').toMatchObject({
      hidden: false,
      text: shows('HITS 1\nHP 86'),
      labelWrites: 3,
      statusWrites: 3,
      statsSaid: ['HITS 1\nHP 94', '', 'HITS 0\nHP 92', 'HITS 1\nHP 86'],
    });
    expectNoPackInReach(hit, 'tick 106');
    await g.expectTwin('the edge ticks');
  });

  it.each(['KeyQ', 'KeyI', 'Control+Shift+KeyI'])('%s toggles nothing: no label, no stats written, and the hit on tick 16 lowers health to 94', async (key) => {
    const g = await browser.open();
    await startAndSetup(g);
    await watch(g);
    await g.press(key);
    const hit = await g.advanceKeys(...idle(16));
    expect(stateOf(hit).hits).toEqual([1]);
    expect(stateOf(hit).player).toMatchObject({ immortal: false, health: PLAYER_MAX_HEALTH - GUNNER_DAMAGE, immortalHits: 0, wouldHealth: PLAYER_MAX_HEALTH - GUNNER_DAMAGE, wouldArmor: 0 });
    expect(await indicator(g)).toEqual({ hidden: true, text: OFF_TEXT, stats: '', status: '', labelWrites: 0, statsWrites: 0, statusWrites: 0, statsSaid: [] });
    await g.expectTwin(`${key}: idle`);
  });

  it("Shift+I held: its key repeat toggles nothing more (on at the first tick, still on)", async () => {
    const g = await browser.open();
    await startAndSetup(g);
    await g.down('Shift');
    await g.down('KeyI');
    expect(stateOf(await g.advanceKeys(TOGGLE)).player.immortal).toBe(true);
    // A second keydown of a held key is a repeat.
    await g.down('KeyI');
    expect((await g.read()).controls.immortal, 'the repeat latched nothing').toBe(0);
    expect(stateOf(await g.advanceKeys(...idle(1))).player.immortal).toBe(true);
    await g.up('KeyI');
    await g.up('Shift');
    await g.expectTwin('one toggle');
  });

  it('the control: KeyI eaten at the DOM, Shift+I does nothing: no label, no stats written, and the hit on tick 16 lowers health to 94', async () => {
    const g = await browser.open({ eat: ['KeyI'] });
    await startAndSetup(g);
    await watch(g);
    await g.press('Shift+KeyI');
    const v = await g.advanceKeys(...idle(16));
    expect(stateOf(v).player).toMatchObject({ immortal: false, health: PLAYER_MAX_HEALTH - GUNNER_DAMAGE, immortalHits: 0, wouldHealth: PLAYER_MAX_HEALTH - GUNNER_DAMAGE });
    expect(await indicator(g)).toMatchObject({ hidden: true, text: OFF_TEXT, stats: '', labelWrites: 0, statsWrites: 0, statusWrites: 0 });
  });
});
