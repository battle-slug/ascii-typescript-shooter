// The kill counter on the built page (requirement R24, at the user's request:
// "Add a counter of monsters killed"), real keys and the agent's clock at
// 1280x720 CSS px and dpr 1, ?agent=1&lockstep=1: #glyph-kills at the view's
// bottom left, KILLS n, n the creatures in state dead.
// - The fire test's hit path, 7 ticks of ArrowLeft with Shift held (ShiftLeft:
//   the keyboard's full turn, KEY_TURN_BAM_PER_TICK a tick) and then Space
//   held, hits gunner 1 on ticks 8, 14, 20 and 26, and the fourth kills it:
//   the counter reads KILLS 0 to tick 25 and KILLS 1 on tick 26's frame, on
//   every frame the dead count of state().actors; the kill writes its text
//   once, and no live region in the page (role status, alert or log, or
//   aria-live) is written at all: a kill is never announced.
// - Behind the start dialog it reads KILLS 0, a plain element (no role, not
//   live, not aria-hidden) that the dialog covers. Idle, the player dies on
//   tick 683: the counter still reads KILLS 0, unwritten, and the death writes
//   no live region.

import { describe, expect, it } from 'vitest';
import { KEY_TURN_BAM_PER_TICK as K } from '../../src/core/tuning.ts';
import { DIALOG_ID } from '../../src/web/ui/dialog.ts';
import { KILLS_ID } from '../../src/web/ui/status.ts';
import { gunnerOf } from './creature.ts';
import { idle, intent, SHIFT, startAndSetup } from './keys.ts';
import { watchWrites, writes } from './labels.ts';
import { stateOf, useBrowser, type Look } from './page.ts';

const LEFT = intent({ turnBam: -K });
const FIRE = intent({ fire: 1 });
/** The tick the idle player dies on, on typesetter-test at seed 0. */
const DEATH_TICK = 683;

/** The dead creatures in the look's state. */
const dead = (v: Look): number => stateOf(v).actors.filter((a) => a.state === 'dead').length;

describe('the kill counter, on the built page', () => {
  const browser = useBrowser();

  it("the fire test's hit path kills gunner 1 on tick 26: KILLS 0 until then and KILLS 1 on that frame, the dead count of state().actors on every frame; one text write, and no live region written", async () => {
    const g = await browser.open();
    await startAndSetup(g);
    await watchWrites(g);
    await g.down(SHIFT);
    await g.down('ArrowLeft');
    for (let t = 1; t <= 7; t++) await g.advanceKeys(LEFT);
    await g.up('ArrowLeft');
    await g.up(SHIFT);
    await g.down('Space');
    const looks: Look[] = [];
    const counted: number[] = [];
    for (let t = 8; t <= 40; t++) {
      const v = await g.advanceKeys(FIRE);
      expect(v.read.tick).toBe(t);
      looks.push(v);
      counted.push((await writes(g)).kills.text);
    }
    await g.up('Space');
    const kill = looks.find((v) => gunnerOf(stateOf(v)).state === 'dead')?.read.tick;
    expect(kill, 'gunner 1 dies on tick 26').toBe(26);
    for (const v of looks) expect(v.labels.kills, `tick ${v.read.tick}: the dead count`).toBe(`KILLS ${dead(v)}`);
    expect(looks.map((v) => v.labels.kills), 'KILLS 0 to tick 25, KILLS 1 from 26').toEqual(looks.map((v) => (v.read.tick < 26 ? 'KILLS 0' : 'KILLS 1')));
    expect(counted, "the counter's text writes, tick by tick: one, on the kill's").toEqual(looks.map((v) => (v.read.tick < 26 ? 0 : 1)));
    expect(await writes(g), 'no attribute write to the counter, and no live region written').toMatchObject({ kills: { text: 1, attr: 0 }, live: 0, liveSaid: [] });
    await g.expectTwinFrame('the kill');
  });

  it('KILLS 0 behind the start dialog, a plain element the dialog covers; idle, the player dies on tick 683 and the counter still reads KILLS 0, unwritten, and the death writes no live region', async () => {
    const g = await browser.open();
    const before = await g.page.evaluate(
      ({ id, dialog }) => {
        const el = document.getElementById(id);
        if (el === null) throw new Error(`no #${id}`);
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
        return {
          text: el.textContent,
          shown: !el.hidden && r.width > 0 && r.height > 0,
          plain: ['role', 'aria-live', 'aria-hidden'].map((a) => el.getAttribute(a)),
          covered: document.getElementById(dialog)?.contains(hit) === true,
        };
      },
      { id: KILLS_ID, dialog: DIALOG_ID },
    );
    expect(before, "behind the start dialog: KILLS 0, a plain element, under the dialog's backdrop").toEqual({ text: 'KILLS 0', shown: true, plain: [null, null, null], covered: true });
    expect((await g.read()).dialog).toBe('start');
    await startAndSetup(g);
    await watchWrites(g);
    expect(await g.advance(DEATH_TICK - 1)).toBe(DEATH_TICK - 1);
    expect(stateOf(await g.look('the tick before')).player.alive, 'alive on the tick before').toBe(true);
    const died = await g.advanceLook(1);
    expect({ tick: died.read.tick, alive: stateOf(died).player.alive }, 'dead').toEqual({ tick: DEATH_TICK, alive: false });
    const after = await g.advanceKeys(...idle(10));
    for (const v of [died, after]) expect([v.labels.kills, dead(v)], `tick ${v.read.tick}: no kill`).toEqual(['KILLS 0', 0]);
    expect(await writes(g), 'the counter unwritten, and no live region written at the death').toMatchObject({ kills: { text: 0, attr: 0 }, live: 0, liveSaid: [] });
    await g.expectTwin('dead');
  });
});
