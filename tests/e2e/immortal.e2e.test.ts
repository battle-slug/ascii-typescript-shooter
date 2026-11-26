// Immortal mode on the built page with real keys (the user's "immortal mode key
// combination"): Shift+I turns it on at the next tick, the IMMORTAL label
// shows (#glyph-immortal, its first line IMMORTAL) and the status line says
// "Immortal mode on"; at idle gunner 1's hit on tick 16 lands (state().hits)
// and health stays 100. Shift+I again turns it off. A MutationObserver counts
// the DOM writes: one write to the label's box and one status write per
// toggle, none per frame. The label's stats (#glyph-immortal-stats, inside the
// box) are written on their own, and counted apart from the box.
//
// Controls: KeyQ, plain I and Ctrl+Shift+I toggle nothing (the hit on tick 16
// lowers health to 94); a held Shift+I's key repeat toggles nothing more; under
// the key-eater for KeyI, Shift+I does nothing.

import { describe, expect, it } from 'vitest';
import { IMMORTAL_LABEL, immortalMessage } from '../../src/core/input/immortal.ts';
import { GUNNER_DAMAGE, PLAYER_MAX_HEALTH } from '../../src/core/tuning.ts';
import { IMMORTAL_ID, IMMORTAL_STATS_ID, IMMORTAL_STATUS_ID } from '../../src/web/ui/immortal.ts';
import { idle, intent, startAndSetup } from './keys.ts';
import { stateOf, useBrowser, type Game } from './page.ts';

const TOGGLE = intent({ toggleImmortal: 1 });

interface Indicator {
  readonly hidden: boolean;
  /** The label's first line: IMMORTAL. */
  readonly label: string;
  readonly status: string;
  /** Mutation records on the label's box (its attributes and its text outside the stats) and on the status line since watch(). */
  readonly labelWrites: number;
  readonly statusWrites: number;
}

/** Starts counting the DOM writes to the label's box, apart from its stats, and to the status line (a MutationObserver over each, its records kept). */
async function watch(g: Game): Promise<void> {
  await g.page.evaluate(
    ({ label, stats, status }) => {
      const counts = { label: 0, status: 0 };
      const l = document.getElementById(label);
      const t = document.getElementById(stats);
      const s = document.getElementById(status);
      if (l === null || t === null || s === null) throw new Error('no immortal label, stats or status line');
      const box = (records: MutationRecord[]): number => records.filter((r) => !t.contains(r.target)).length;
      const ol = new MutationObserver((records) => (counts.label += box(records)));
      const os = new MutationObserver((records) => (counts.status += records.length));
      const opts = { attributes: true, childList: true, characterData: true, subtree: true };
      ol.observe(l, opts);
      os.observe(s, opts);
      Object.defineProperty(window, '__writes', { value: () => ({ label: counts.label + box(ol.takeRecords()), status: counts.status + os.takeRecords().length }) });
    },
    { label: IMMORTAL_ID, stats: IMMORTAL_STATS_ID, status: IMMORTAL_STATUS_ID },
  );
}

async function indicator(g: Game): Promise<Indicator> {
  return g.page.evaluate(
    ({ label, status }) => {
      const l = document.getElementById(label);
      const s = document.getElementById(status);
      const writes = (window as unknown as { __writes?: () => { label: number; status: number } }).__writes?.() ?? { label: -1, status: -1 };
      return { hidden: l?.hidden === true, label: (l?.textContent ?? '').split('\n')[0] ?? '', status: s?.textContent ?? '', labelWrites: writes.label, statusWrites: writes.status };
    },
    { label: IMMORTAL_ID, status: IMMORTAL_STATUS_ID },
  );
}

describe('immortal mode, real keys on the built page', () => {
  const browser = useBrowser();

  it("Shift+I: on at the next tick, the label and the status line say so, gunner 1's hit on tick 16 lands and lowers nothing; Shift+I again turns it off; one write each per toggle", async () => {
    const g = await browser.open();
    await startAndSetup(g);
    await watch(g);
    expect(await indicator(g), 'off at Start').toMatchObject({ hidden: true, labelWrites: 0, statusWrites: 0 });
    await g.press('Shift+KeyI');
    const on = await g.advanceKeys(TOGGLE);
    expect(stateOf(on).player.immortal).toBe(true);
    expect(await indicator(g)).toEqual({ hidden: false, label: IMMORTAL_LABEL, status: immortalMessage(true), labelWrites: 1, statusWrites: 1 });
    const hit = await g.advanceKeys(...idle(15));
    expect(stateOf(hit).hits, "tick 16: gunner 1's hit lands").toEqual([1]);
    expect(stateOf(hit).player).toMatchObject({ health: PLAYER_MAX_HEALTH, armor: 0, immortal: true });
    expect(await indicator(g), 'no write per frame').toMatchObject({ hidden: false, labelWrites: 1, statusWrites: 1 });
    await g.press('Shift+KeyI');
    const off = await g.advanceKeys(TOGGLE);
    expect(stateOf(off).player).toMatchObject({ immortal: false, health: PLAYER_MAX_HEALTH });
    expect(await indicator(g)).toEqual({ hidden: true, label: IMMORTAL_LABEL, status: immortalMessage(false), labelWrites: 2, statusWrites: 2 });
    await g.expectTwin('on, a hit, off');
  });

  it.each(['KeyQ', 'KeyI', 'Control+Shift+KeyI'])('%s toggles nothing: no label, and the hit on tick 16 lowers health', async (key) => {
    const g = await browser.open();
    await startAndSetup(g);
    await watch(g);
    await g.press(key);
    const hit = await g.advanceKeys(...idle(16));
    expect(stateOf(hit).hits).toEqual([1]);
    expect(stateOf(hit).player).toMatchObject({ immortal: false, health: PLAYER_MAX_HEALTH - GUNNER_DAMAGE });
    expect(await indicator(g)).toMatchObject({ hidden: true, labelWrites: 0, statusWrites: 0 });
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

  it('the control: KeyI eaten at the DOM, Shift+I does nothing', async () => {
    const g = await browser.open({ eat: ['KeyI'] });
    await startAndSetup(g);
    await watch(g);
    await g.press('Shift+KeyI');
    const v = await g.advanceKeys(...idle(16));
    expect(stateOf(v).player).toMatchObject({ immortal: false, health: PLAYER_MAX_HEALTH - GUNNER_DAMAGE });
    expect(await indicator(g)).toMatchObject({ hidden: true, labelWrites: 0 });
  });
});
