// The doors on the wall, on the built page (origin R7, "Interactive architecture stands out", and R1's door frames,
// drawn before Stage 2 at the user's request: "I cannot find the door that the key opens. The doors should be clearly
// distinguishable on the wall. It should be also distinguishable on the map."): the Session's door look
// (core/render/door-look.ts), drawn over every typeset frame right after typesetFrame. Chromium and WebKit, 1280x720
// CSS px at dpr 1, ?agent=1&lockstep=1: the grid 106x28 at s 2, read from the page's layout. A Node twin (a Session
// on the page's level, seed 0 and layout, stepped through every tick the page ran) throughout. The paths are committed
// replays' intents (tests/replays/key-doors and door-use), whose player takes the same path at the page's seed 0 as at
// the replays' own seed 42, tick for tick.
// - key-doors' path to its tick 680 (immortal mode on from its first tick): the player at (40.6, 18.4) in the keys
//   room, facing the three locked doors (south), holding no key, so this holds whether or not a held key changed a
//   door's look; the ? door about 9.6 cells ahead. Every locked door's sign is its key's (the symbol its pickup shows
//   in braces: {!} {?} {&}), role keyDoor, in its key's map entry (render/map-plate.ts MAP_KEY: keyA 3, keyB 0,
//   keyC 0), and every other door cell is door brown (wood), never a key colour; the ? door is 12 cells or more, each
//   of its rows with `[` left of it and `]` right of it, and its lintel `_` over each of its columns; the page's frame
//   is the twin's.
// - door-use's path to its tick 100: the mech-room door seen from the lit room through its south exit, the corridor's
//   side, where the corridor's ceiling is the door's top: 40 `=` cells or more, all wood in role door, one column of
//   `[` left of them and one of `]` right of them on each of their rows, and no lintel and no key's sign; the twin's
//   frame.
//   For both: a twin without the door look (SessionConfig doors: false, the test-only switch) differs from the page,
//   draws no door cell, and every cell but the page's door cells is its cell (each of those a wall's tone there): the
//   look rewrites wall cells only.
// - E at the mech-room door with real keys: door-use's first 164 ticks put the player 0.86 cells from it, facing it,
//   within USE_REACH and both posts in view. E opens it on that tick, by DOOR_SPEED, and within the 16 ticks of the
//   leaf's rise to its open height the leaf leaves the view from the floor up, its lowest row never falling, while both
//   posts keep their cells on every frame; every frame is the twin's. As a control case (tests/e2e/keys.ts): KeyQ
//   instead gives the idle twin and the door stays shut, so the effect fails; with KeyE eaten at the DOM the positive
//   assertion fails.
// - At key-doors' tick 680 again, in colour, in mono (?mono=1) and in the protan view (?cvd=p, a dev and preview
//   view): the doors' region (the cells holding every door cell, a cell wider) and the map's square, where the same
//   doors' marks show, are on screen the CPU mirror of the twin's frame with its map (render/frag-mirror.ts, the
//   shader's), every pixel. The controls: another palette row's mirror differs over the doors, and the mirror without
//   the map differs in the map's square.
// The e2e mutants door-off, door-key-colour, door-posts and door-top (tools/e2e-mutants.ts) break the look in the
// page's bundle only, and these tests catch each.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Role } from '../../src/core/cells/roles.ts';
import { createSession } from '../../src/core/dev-formats.ts';
import { BAM_TURN } from '../../src/core/math/angle.ts';
import { PaletteRow } from '../../src/core/render/gpu-layout.ts';
import { MAP_KEY } from '../../src/core/render/map-plate.ts';
import { parseReplay } from '../../src/core/replay/format.ts';
import type { Session, SimSummary } from '../../src/core/session.ts';
import type { TickIntent } from '../../src/core/sim/input.ts';
import { DOOR_SPEED } from '../../src/core/tuning.ts';
import { Family } from '../../src/core/typeset/palette.gen.ts';
import { e2eTimeout } from '../../tools/lib/e2e-timeout.ts';
import { frames, idle, intent, press, runCase, runCaseEaten, runCaseWithQ, startAndSetup, type ControlCase } from './keys.ts';
import { blackOut, cellsRect, DOOR_ROLES, doorCells, expectMirrored, LEVEL, lineBox, lowestRow, mapSquare, mirrorRgb, paletteRgb, postsOf, rgbDiff, stateOf, useBrowser, type DoorCell, type Game, type Look, type OpenOptions } from './page.ts';

/** key-doors' tick where the ? door, about 9.6 cells ahead, is framed with its lintel, no key yet held. */
const KEYS_TICK = 680;
/** door-use's tick where the mech-room door, about 6 cells ahead on the corridor's side, is framed with no lintel. */
const CORRIDOR_TICK = 100;
/** door-use's ticks to 0.86 cells from the mech-room door: within USE_REACH, both posts in view. */
const AT_REACH_TICKS = 164;
/** The ticks the mech-room door's leaf takes to rise to its open height (its travel, 32/16 cell, at DOOR_SPEED a tick). */
const OPENING_TICKS = 16;

/** Each key's sign, by key 1-3: the symbol its pickup shows in braces, {!} {?} {&}. */
const KEY_SIGN: readonly string[] = ['!', '?', '&'];
/** Key k's (0-2) map entry (render/map-plate.ts MAP_KEY, a palette entry + 1): a locked door's sign is drawn in it on the wall too. */
const keyEntry = (k: number): number => (MAP_KEY[k] ?? 0) - 1;
/** Door brown: the wood family, at any shade (the frame and a plain door follow the wall's light). */
const isWood = (fg: number): boolean => fg >> 2 === Family.wood;

/** The first `n` ticks of a committed replay (tests/replays/<name>.replay.txt) as runs, [count, intent]. */
function firstTicks(name: string, n: number): [number, TickIntent][] {
  const parsed = parseReplay(readFileSync(new URL(`../replays/${name}.replay.txt`, import.meta.url), 'utf8'));
  if (!parsed.ok) throw new Error(parsed.reason);
  const out: [number, TickIntent][] = [];
  let left = n;
  for (const r of parsed.replay.runs) {
    if (left === 0) break;
    const k = Math.min(r.count, left);
    out.push([k, r.intent]);
    left -= k;
  }
  if (left > 0) throw new Error(`${name} has fewer than ${n} ticks`);
  return out;
}

/** Runs `runs` through the agent's clock, every tick of each. */
async function play(g: Game, runs: readonly (readonly [number, TickIntent])[]): Promise<void> {
  for (const [n, i] of runs) expect(await g.advance(n, i), 'the path runs').toBe(n);
}

/** The mech-room door's mover, at its first cell (7, 16). */
const mechDoor = (s: SimSummary): { phase: string; travel: number } => {
  const m = s.movers.find((x) => x.kind === 'door' && x.at[0] === 7 && x.at[1] === 16);
  return { phase: m?.phase ?? '-', travel: m?.travel ?? NaN };
};

/** The door cells by place, `c,r`. */
const byPlace = (cells: readonly DoorCell[]): Map<string, DoorCell> => new Map(cells.map((x) => [`${x.c},${x.r}`, x]));

/** A door's frame cell as a test expects it: its glyph, door brown, role door. */
const frameCell = (x: DoorCell | undefined): string => (x === undefined ? 'none' : `${x.ch} ${isWood(x.fg) ? 'wood' : `fg ${x.fg}`} ${x.role === Role.door ? 'door' : `role ${x.role}`}`);

/**
 * The control: a twin without the door look (doors: false), stepped through the page's ticks. It runs the same sim,
 * draws no door cell, and differs from the page; every cell but the page's door cells is its cell, and each of those is
 * a wall's tone there (role architecture, a glyph): the look rewrites wall cells only.
 */
function expectBareTwinDiffers(g: Game, v: Look, t: Session, what: string): void {
  const bare = createSession({ level: LEVEL, seed: 0, layout: g.layout, doors: false });
  bare.step(g.ran, { render: 'every' });
  expect(bare.simHash(), `${what}, the twin without the door look: the same sim`).toBe(t.simHash());
  const cells = bare.frame('cells').gpu;
  let doors = 0;
  const wrong: string[] = [];
  for (let i = 0; i < cells.length / 4; i++) {
    const o = i * 4;
    const page = [v.scene[o] ?? -1, v.scene[o + 1] ?? -1, v.scene[o + 2] ?? -1, v.scene[o + 3] ?? -1] as const;
    const was = [cells[o] ?? -1, cells[o + 1] ?? -1, cells[o + 2] ?? -1, cells[o + 3] ?? -1] as const;
    if (DOOR_ROLES.includes(was[2])) wrong.push(`texel ${i}: a door role without the look`);
    if (DOOR_ROLES.includes(page[2])) {
      doors++;
      if (was[2] !== Role.architecture || was[0] === 0 || was[3] !== page[3]) wrong.push(`texel ${i}: ${was.join(',')} under the door cell ${page.join(',')}`);
    } else if (page.some((b, k) => b !== was[k])) wrong.push(`texel ${i}: ${page.join(',')} against ${was.join(',')}`);
  }
  expect(doors, `${what}: the page draws door cells`).toBeGreaterThan(0);
  expect(wrong.slice(0, 5), `${what}, the twin without the door look: no door cell, and every other cell the page's (${wrong.length} texels off)`).toEqual([]);
  expect(bare.frame('text'), `${what}: the twin without the door look differs from the page`).not.toBe(v.text);
}

/**
 * The locked doors at key-doors' tick 680: every sign its key's in its key's map entry, every other door cell door
 * brown; the ? door 12 cells or more, `[` and `]` either side of each of its rows, its lintel over each of its columns.
 */
function expectKeyDoors(v: Look, what: string): void {
  const cells = doorCells(v);
  const signs = cells.filter((x) => x.role === Role.keyDoor);
  const offKey = signs.filter((x) => {
    const k = KEY_SIGN.indexOf(x.ch);
    return k < 0 || x.fg !== keyEntry(k);
  });
  expect(offKey.slice(0, 5), `${what}: every locked door's sign is its key's, in its key's map entry (${offKey.length} cells off)`).toEqual([]);
  expect(
    KEY_SIGN.map((s) => signs.filter((x) => x.ch === s).length > 0),
    `${what}: the three locked doors' signs, ! ? &`,
  ).toEqual([true, true, true]);
  const frame = cells.filter((x) => x.role !== Role.keyDoor);
  expect(frame.filter((x) => x.role !== Role.door || !isWood(x.fg)).slice(0, 5), `${what}: every other door cell door brown in role door, never a key colour`).toEqual([]);

  const q = signs.filter((x) => x.ch === '?');
  expect(q.length, `${what}: the ? door, 12 cells or more`).toBeGreaterThanOrEqual(12);
  const at = byPlace(cells);
  const rows = [...new Set(q.map((x) => x.r))].sort((a, b) => a - b);
  for (const r of rows) {
    const cs = q.filter((x) => x.r === r).map((x) => x.c);
    const c0 = Math.min(...cs);
    const c1 = Math.max(...cs);
    expect(c1 - c0 + 1, `${what}: row ${r} of the ? door, one run`).toBe(cs.length);
    expect([frameCell(at.get(`${c0 - 1},${r}`)), frameCell(at.get(`${c1 + 1},${r}`))], `${what}: row ${r} of the ? door (columns ${c0}-${c1}) between its posts`).toEqual(['[ wood door', '] wood door']);
  }
  const top = rows[0] ?? 0;
  const cols = [...new Set(q.map((x) => x.c))].sort((a, b) => a - b);
  expect(
    cols.map((c) => frameCell(at.get(`${c},${top - 1}`))),
    `${what}: the ? door's lintel, over each of its columns (row ${top - 1})`,
  ).toEqual(cols.map(() => '_ wood door'));
}

/** The mech-room door from the corridor's side: 40 `=` or more, wood in role door; a post column each side, on each of its rows; no lintel, no key's sign. */
function expectCorridorDoor(v: Look, what: string): void {
  const cells = doorCells(v);
  const leaf = cells.filter((x) => x.ch === '=');
  expect(leaf.length, `${what}: the door's sign, 40 = cells or more`).toBeGreaterThanOrEqual(40);
  expect(leaf.filter((x) => x.role !== Role.door || !isWood(x.fg)).slice(0, 5), `${what}: every = door brown in role door`).toEqual([]);
  expect(cells.filter((x) => x.ch !== '=' && x.ch !== '[' && x.ch !== ']').map(frameCell), `${what}: no lintel and no key's sign, nor any other door cell`).toEqual([]);
  const left = [...new Set(cells.filter((x) => x.ch === '[').map((x) => x.c))];
  const right = [...new Set(cells.filter((x) => x.ch === ']').map((x) => x.c))];
  const c0 = Math.min(...leaf.map((x) => x.c));
  const c1 = Math.max(...leaf.map((x) => x.c));
  expect({ left, right }, `${what}: one post column either side of the door (columns ${c0}-${c1})`).toEqual({ left: [c0 - 1], right: [c1 + 1] });
  const at = byPlace(cells);
  const rows = [...new Set(leaf.map((x) => x.r))].sort((a, b) => a - b);
  expect(
    rows.map((r) => [frameCell(at.get(`${c0 - 1},${r}`)), frameCell(at.get(`${c1 + 1},${r}`))]),
    `${what}: each of the door's rows between its posts`,
  ).toEqual(rows.map(() => ['[ wood door', '] wood door']));
}

const OPEN: ControlCase = {
  name: "E at the mech-room door with real keys (door-use's first 164 ticks: 0.86 cells from it, facing it, both posts in view): it opens on that tick, by DOOR_SPEED; within the 16 ticks of its rise the leaf leaves the view from the floor up, and both posts keep their cells; every frame the twin's",
  setup: firstTicks('door-use', AT_REACH_TICKS),
  steps: [press('KeyE'), ...frames(OPENING_TICKS)],
  want: [intent({ use: 1 }), ...idle(OPENING_TICKS - 1)],
  frames: Array.from({ length: OPENING_TICKS }, (_, i) => i),
  effect(looks, s0) {
    expect(mechDoor(s0), 'shut before the keys').toEqual({ phase: 'rest', travel: 0 });
    const first = looks[0] as Look;
    expect(mechDoor(stateOf(first)), 'E opens it on that tick, by DOOR_SPEED').toEqual({ phase: 'active', travel: DOOR_SPEED });
    const posts = postsOf(doorCells(first));
    expect([posts.left.length, posts.right.length].every((n) => n > 0), "the use's frame: both posts in view").toBe(true);
    expect(
      looks.map((v) => JSON.stringify(postsOf(doorCells(v))) === JSON.stringify(posts)),
      'both posts keep their cells on every frame',
    ).toEqual(looks.map(() => true));
    const bottom = looks.map((v) => lowestRow(doorCells(v), '='));
    expect(bottom[0], "the use's frame: the leaf in view").toBeGreaterThanOrEqual(0);
    expect(
      bottom.every((r, i) => i === 0 || r <= (bottom[i - 1] ?? -1)),
      `the leaf's lowest row never falls (by frame: ${bottom.join(', ')})`,
    ).toBe(true);
    expect(bottom.at(-1), `within ${OPENING_TICKS} ticks the leaf has risen out of the view (by frame: ${bottom.join(', ')})`).toBe(-1);
  },
};

/** The palette views the doors' pixels are checked in: the page's URL options, the row it draws with, and another row whose mirror must differ. */
const VIEWS: readonly { readonly name: string; readonly open: OpenOptions; readonly row: number; readonly other: number }[] = [
  { name: 'colour', open: {}, row: PaletteRow.color, other: PaletteRow.mono },
  { name: 'mono (?mono=1)', open: { mono: true }, row: PaletteRow.mono, other: PaletteRow.color },
  { name: 'the protan view (?cvd=p)', open: { cvd: 'p' }, row: PaletteRow.cvd, other: PaletteRow.color },
];

describe('the doors on the wall, on the built page', () => {
  const browser = useBrowser();

  it("key-doors' path to tick 680, no key held: every locked door's sign its key's in its key's map entry, the rest of every door door brown; the ? door 12 cells or more, [ and ] either side of each row, its lintel over it; the twin's frame; a twin without the door look differs, drawing no door cell", async () => {
    const g = await browser.open();
    await startAndSetup(g);
    await play(g, firstTicks('key-doors', KEYS_TICK));
    const v = await g.look(`key-doors, tick ${KEYS_TICK}`);
    const p = stateOf(v).player;
    expect(
      { tick: v.read.tick, keys: p.keys, immortal: p.immortal, at: [p.x, p.y] },
      'in the keys room at (40.6, 18.4), immortal, no key held',
    ).toEqual({ tick: KEYS_TICK, keys: 0, immortal: true, at: [expect.closeTo(40.6, 1), expect.closeTo(18.42, 1)] });
    expect(Math.abs(p.yaw - BAM_TURN / 4), 'facing the doors: south, within a degree').toBeLessThan(BAM_TURN / 360);
    expectKeyDoors(v, `key-doors, tick ${KEYS_TICK}`);
    await g.expectTwinFrame('key-doors');
    expectBareTwinDiffers(g, v, g.twin(), `key-doors, tick ${KEYS_TICK}`);
  }, e2eTimeout(120_000));

  it("door-use's path to tick 100, the mech-room door from the corridor's side: 40 = cells or more, door brown in role door, a [ column and a ] column either side, no lintel and no key's sign; the twin's frame; a twin without the door look differs, drawing no door cell", async () => {
    const g = await browser.open();
    await startAndSetup(g);
    await play(g, firstTicks('door-use', CORRIDOR_TICK));
    const v = await g.look(`door-use, tick ${CORRIDOR_TICK}`);
    const s = stateOf(v);
    expect({ tick: v.read.tick, door: mechDoor(s), facing: s.player.yaw }, 'facing the shut mech-room door (south)').toEqual({ tick: CORRIDOR_TICK, door: { phase: 'rest', travel: 0 }, facing: BAM_TURN / 4 });
    expectCorridorDoor(v, `door-use, tick ${CORRIDOR_TICK}`);
    await g.expectTwinFrame('door-use');
    expectBareTwinDiffers(g, v, g.twin(), `door-use, tick ${CORRIDOR_TICK}`);
  }, e2eTimeout(120_000));

  it(OPEN.name, () => runCase(browser.open, OPEN), e2eTimeout(120_000));
  it(`KeyQ instead: the idle twin, and the door stays shut (${OPEN.name})`, () => runCaseWithQ(browser.open, OPEN), e2eTimeout(120_000));
  it(`its key eaten at the DOM: the door stays shut (${OPEN.name})`, () => runCaseEaten(browser.open, OPEN), e2eTimeout(120_000));

  for (const view of VIEWS) {
    it(`${view.name}, at key-doors' tick 680: the doors' region and the map's square on screen are the CPU mirror of the twin's frame with its map, every pixel; another row's mirror differs over the doors, and the mirror without the map in the map's square`, async () => {
      const g = await browser.open(view.open);
      await startAndSetup(g);
      await play(g, firstTicks('key-doors', KEYS_TICK));
      const v = await g.look(`${view.name}, tick ${KEYS_TICK}`);
      await g.expectTwinFrame(`${view.name}, key-doors`);
      const t = g.twin();
      const cells = doorCells(v);
      expect(KEY_SIGN.map((s) => cells.some((x) => x.role === Role.keyDoor && x.ch === s)), `${view.name}: the three locked doors in view`).toEqual([true, true, true]);
      const doors = cellsRect(g.layout, cells);
      const screen = await expectMirrored(g, t, doors, `${view.name}: the doors' region`, view.row);
      // Each locked door's sign reaches the screen in its key's entry, as this view's palette row draws it.
      const inks = KEY_SIGN.map((_, k) => {
        const [r, gr, b] = paletteRgb(keyEntry(k), view.row, t.options);
        let n = 0;
        for (let i = 0; i < screen.length; i += 3) if (screen[i] === r && screen[i + 1] === gr && screen[i + 2] === b) n++;
        return n;
      });
      expect(
        inks.map((n) => n > 0),
        `${view.name}: each locked door's sign on screen in its key's entry, in this row (pixels: ${inks.join(', ')})`,
      ).toEqual([true, true, true]);
      expect(rgbDiff(screen, blackOut(mirrorRgb(t, doors, view.other), doors, await lineBox(g.page)), doors).differ, `${view.name}, the control: another palette row's mirror differs over the doors`).toBeGreaterThan(0);
      const square = mapSquare(t.layout, t.map.rect);
      const map = await expectMirrored(g, t, square, `${view.name}: the map's square`, view.row);
      expect(rgbDiff(map, blackOut(mirrorRgb(t, square, view.row, { map: false }), square, await lineBox(g.page)), square).differ, `${view.name}, the control: the mirror without the map differs in the map's square`).toBeGreaterThan(0);
    }, e2eTimeout(120_000));
  }
});
