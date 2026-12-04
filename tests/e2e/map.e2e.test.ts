// The map in the view's lower-right corner on the built page (at the user's
// request, before Stage 2: "in the right lower corner a map of the warfield
// should be shown. It should rotate and move along with the player moving, so
// the player stays at the center. The map should show enemies as dots, and
// ammo/health/armor/keys. The map should show up to two rooms deep additional
// to the room where the player currently is."): the Session draws its plate
// (core/render/map-plate.ts), main.ts uploads it with every frame, and the
// shader draws it over its square. Chromium and WebKit, 1280x720 CSS px at
// dpr 1, ?agent=1&lockstep=1: the grid is 106x28 at s 2 here, so the square
// (map-plate.ts mapRect) is 8 rows by 16 columns from column 90, row 20, 192
// device px a side; the test computes it from src and the page's layout.
//
// Every look holds the page's Session.map to the twin's (its square, its plate
// byte for byte, and the room depths it was drawn from) and every pixel of the
// square on screen (page.ts rgbAt) to the CPU mirror of the twin's frame with
// its map (render/frag-mirror.ts, the shader's mirror; page.ts mirrorRgb),
// exactly, as both engines draw it; nothing of the page is painted over the
// square.
// 1. Behind the start dialog (tick 0) the square is the mirror dimmed by the
//    dialog's backdrop, rgba(0, 0, 0, 0.5) (web/ui/dialog.ts): each channel
//    halved, rounded down, as both engines composite it. After Start it is the
//    mirror as drawn, at tick 0 and on tick 16, where gunner 1's hit turns
//    R15's band red over the square's black right and bottom edges; the
//    arrowhead (page.ts arrowheadBox) sits at its centre in its halo.
// 2. Shift+ArrowLeft held 30 ticks (KEY_TURN_BAM_PER_TICK a tick): every frame
//    the square is the twin's mirror and the arrowhead's box the same device
//    pixels, while the plate turns under it (a quarter of its lit pixels or
//    more change every frame). The control: a twin that never turned differs
//    on every frame.
// 3. walk-route's path to the corridor (its intents, through the agent's
//    clock): on the frame the player's cell crosses from the lit room into the
//    corridor's mouth, the rooms drawn change, as the twin's do: the page's
//    depths are the twin's on both sides, the dark room's cell (30, 5) drawn
//    before and not after, the first closet's (37, 30) after and not before;
//    the square is the twin's there and after the walk's turn east.
// 4. door-use's path: the mech-room door's block (door wood) is drawn ahead of
//    the arrowhead, in the door's cells, while it is shut, and is gone on the
//    frame its cell opens (the use). The control: a twin that never used the
//    door still draws the block on that frame.
// 5. A walk to the keys room (immortal mode on, so the corridor's far gunner
//    cannot end it): on the way in, walking south 9.6 cells from the three
//    locked doors, the wall draws them as the map marks them: in the twin's
//    cells each door's sign is in its key's map entry, each of its rows
//    between a `[` and a `]` in the map's door brown, and the page's frame is
//    the twin's. Then, facing north two cells short of key 1, each locked
//    door's mark, its key's sign between two door bars, is on screen where its
//    cell is, and key 1's sign whole where the key lies; walking on, the
//    sign's last pixel is gone on the frame key 1 is taken, the doors' marks
//    unchanged and shut.
// 6. F6 (mono): the square is the twin's mirror in the mono palette row, which
//    the colour row's mirror is not.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Role } from '../../src/core/cells/roles.ts';
import { createSession } from '../../src/core/dev-formats.ts';
import { FONT_CELL_H } from '../../src/core/font/glyphs.gen.ts';
import { parseLevel } from '../../src/core/level/format.ts';
import type { Layout } from '../../src/core/layout/solve.ts';
import { BAM_TURN } from '../../src/core/math/angle.ts';
import { KEY_MASK, PickupKind, Tag } from '../../src/core/render/contracts.ts';
import { BORDER_FG, PaletteRow } from '../../src/core/render/gpu-layout.ts';
import { createMapRect, MAP_DOOR, MAP_K, MAP_KEY, MAP_ROWS_MIN, mapRect, mapScale, MARK_BARS, MARK_PICKUP, type MapMark, type MapRect } from '../../src/core/render/map-plate.ts';
import { RoomKind, UNREACHED } from '../../src/core/render/map-rooms.ts';
import { parseReplay } from '../../src/core/replay/format.ts';
import type { Session, SimSummary } from '../../src/core/session.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { DOOR_SPEED, KEY_TURN_BAM_PER_TICK as K } from '../../src/core/tuning.ts';
import { WEAPON_SIZES, weaponSize } from '../../src/core/typeset/weapon.ts';
import { e2eTimeout } from '../../tools/lib/e2e-timeout.ts';
import { idle, intent, SHIFT, startAndSetup } from './keys.ts';
import { expectArrowhead, LEVEL, mapSquare, mirrorRgb, paletteRgb, rgbDiff, sessionDoorCells, stateOf, uiOver, useBrowser, type DoorCell, type Game, type Rect } from './page.ts';

/** The turn of step 2: Shift+ArrowLeft, the full rate, held this many ticks. */
const TURN_TICKS = 30;
const LEFT = intent({ turnBam: -K });

/** A replay's intents as runs, [count, intent] (tests/replays/<name>.replay.txt; the page runs seed 0, the paths are the player's). */
function runsOf(name: string): readonly (readonly [number, TickIntent])[] {
  const parsed = parseReplay(readFileSync(new URL(`../replays/${name}.replay.txt`, import.meta.url), 'utf8'));
  if (!parsed.ok) throw new Error(parsed.reason);
  return parsed.replay.runs.map((r) => [r.count, r.intent] as const);
}

/** The runs of ticks from + 1 to `to` of `runs`. */
function slice(runs: readonly (readonly [number, TickIntent])[], from: number, to: number): [number, TickIntent][] {
  const out: [number, TickIntent][] = [];
  let at = 0;
  for (const [n, i] of runs) {
    const a = Math.max(at, from);
    const b = Math.min(at + n, to);
    if (b > a) out.push([b - a, i]);
    at += n;
  }
  return out;
}

/** The tick-by-tick intents of `runs`. */
const ticksOf = (runs: readonly (readonly [number, TickIntent])[]): TickIntent[] => runs.flatMap(([n, i]) => Array<TickIntent>(n).fill(i));

/** Runs `runs` through the agent's clock, every tick of each. */
async function play(g: Game, runs: readonly (readonly [number, TickIntent])[]): Promise<void> {
  for (const [n, i] of runs) expect(await g.advance(n, i), 'the path runs').toBe(n);
}

/** Byte arrays that differ: how many bytes, or the lengths. */
function bytesDiffer(a: Uint8Array, b: Uint8Array): number {
  if (a.length !== b.length) return Math.max(a.length, b.length);
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++;
  return n;
}

/** The dialog's backdrop over a pixel, rgba(0, 0, 0, 0.5) over the view (web/ui/dialog.ts): each channel halved, rounded down, in both engines. */
const dimmed = (rgb: Uint8Array): Uint8Array => rgb.map((v) => v >> 1);

/** The square on the twin's layout. */
const squareOf = (t: Session): Rect => mapSquare(t.layout, t.map.rect);

/**
 * One look at the map: the page's Session.map is the twin's (the square, the plate byte for byte, the room depths it
 * was drawn from), nothing of the page is painted over the square, and every pixel of the square on screen is the
 * mirror of the twin's frame with its map in palette row `row` (dimmed by the dialog's backdrop with `dim`). The
 * screenshot.
 */
async function expectSquare(g: Game, what: string, o: { readonly row?: number; readonly dim?: boolean } = {}): Promise<Uint8Array> {
  const t = g.twin();
  const m = await g.map();
  const size = t.map.plate.size;
  expect({ rect: m.rect, size: m.size }, `${what}: the page's square is the twin's`).toEqual({ rect: { ...t.map.rect }, size });
  expect(bytesDiffer(m.px, t.map.plate.px.subarray(0, size * size)), `${what}: the page's plate is the twin's, byte for byte`).toBe(0);
  expect(bytesDiffer(m.depth, t.map.plate.depth), `${what}: drawn from the twin's room depths`).toBe(0);
  const sq = squareOf(t);
  expect(await uiOver(g.page, sq), `${what}: nothing of the page over the square`).toEqual([]);
  const screen = await g.rgbAt(sq.x, sq.y, sq.w, sq.h);
  const mirror = mirrorRgb(t, sq, o.row ?? PaletteRow.color);
  const d = rgbDiff(screen, o.dim === true ? dimmed(mirror) : mirror, sq);
  expect(d.differ, `${what}: every pixel of the square is the twin's mirror${o.dim === true ? ', dimmed by the backdrop' : ''} (screen against mirror): ${d.examples.join('; ')}`).toBe(0);
  return screen;
}

/** The pixels of a screenshot of the square `sq` that have palette entry `entry`'s colour in the colour row, as [x, y] in device px. */
function pixelsOf(screen: Uint8Array, sq: Rect, entry: number): [number, number][] {
  const [r, g, b] = paletteRgb(entry);
  const out: [number, number][] = [];
  for (let i = 0; i < sq.w * sq.h; i++) if (screen[i * 3] === r && screen[i * 3 + 1] === g && screen[i * 3 + 2] === b) out.push([sq.x + (i % sq.w), sq.y + Math.floor(i / sq.w)]);
  return out;
}

/**
 * Where a world point lands on the plate (font px from the square's top-left), by map-plate.ts's transform for the
 * player at (x, y) with yaw θ: u = c + k·(dy·cosθ − dx·sinθ), t = c − k·(dx·cosθ + dy·sinθ), c the plate's centre, k
 * its font px a world cell. The test's own trigonometry (Math.cos, Math.sin), so a mark is looked for within a pixel.
 */
function plateAt(rect: MapRect, p: SimSummary['player'], wx: number, wy: number): readonly [number, number] {
  const size = FONT_CELL_H * rect.h;
  const k = mapScale(size);
  const c = size >> 1;
  const a = (p.yaw / BAM_TURN) * 2 * Math.PI;
  const dx = wx - p.x;
  const dy = wy - p.y;
  return [c + k * (dy * Math.cos(a) - dx * Math.sin(a)), c - k * (dx * Math.cos(a) + dy * Math.sin(a))];
}

/** A mark as the screen shows it: box w × h plate px (its halo included), each pixel a colour. */
interface Stamp {
  readonly w: number;
  readonly h: number;
  readonly rgb: readonly (readonly [number, number, number])[];
}

const BLACK = [0, 0, 0] as const;

/** Mark `m` in palette entry `entry` with its one-pixel black halo. */
function stampOf(m: MapMark, entry: number): Stamp {
  const ink = paletteRgb(entry);
  const rgb: (readonly [number, number, number])[] = [];
  for (let t = -1; t <= m.h; t++) for (let u = -1; u <= m.w; u++) rgb.push(t >= 0 && t < m.h && u >= 0 && u < m.w && m.ink[t * m.w + u] === 1 ? ink : BLACK);
  return { w: m.w + 2, h: m.h + 2, rgb };
}

/** A shut locked door's mark for key `key` (0-2): its two door bars with its key's sign between them, in their halos. */
function lockedDoorStamp(key: number): Stamp {
  const bars = MARK_BARS[key] as MapMark;
  const sign = MARK_PICKUP[PickupKind.key1 + key] as MapMark;
  const door = paletteRgb(MAP_DOOR - 1);
  const ink = paletteRgb((MAP_KEY[key] ?? 0) - 1);
  const rgb: (readonly [number, number, number])[] = [];
  for (let t = -1; t <= bars.h; t++) {
    for (let u = -1; u <= bars.w; u++) {
      const s = u - 2;
      const onBars = t >= 0 && t < bars.h && u >= 0 && u < bars.w && bars.ink[t * bars.w + u] === 1;
      const onSign = t >= 0 && t < sign.h && s >= 0 && s < sign.w && sign.ink[t * sign.w + s] === 1;
      rgb.push(onBars ? door : onSign ? ink : BLACK);
    }
  }
  return { w: bars.w + 2, h: bars.h + 2, rgb };
}

/**
 * Whether the screenshot of the square shows `stamp` centred on plate point (u, t), placed as map-plate.ts places a
 * mark (its top-left the point less half its size, rounded) within a pixel: each of its plate px s × s device px of its
 * colour. The box it was found at in plate px, or null.
 */
function stampOnScreen(screen: Uint8Array, sq: Rect, L: Layout, stamp: Stamp, u: number, t: number): { readonly u0: number; readonly t0: number } | null {
  const s = L.s;
  const cu = Math.round(u - (stamp.w - 2) / 2) - 1;
  const ct = Math.round(t - (stamp.h - 2) / 2) - 1;
  for (const [du, dt] of [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
    const u0 = cu + du;
    const t0 = ct + dt;
    let ok = true;
    for (let j = 0; ok && j < stamp.h * s; j++) {
      for (let i = 0; ok && i < stamp.w * s; i++) {
        const x = (u0 * s + i) | 0;
        const y = (t0 * s + j) | 0;
        if (x < 0 || y < 0 || x >= sq.w || y >= sq.h) {
          ok = false;
          break;
        }
        const want = stamp.rgb[Math.floor(j / s) * stamp.w + Math.floor(i / s)] ?? BLACK;
        const o = (y * sq.w + x) * 3;
        ok = screen[o] === want[0] && screen[o + 1] === want[1] && screen[o + 2] === want[2];
      }
    }
    if (ok) return { u0, t0 };
  }
  return null;
}

/** The page's level as parsed (levels/typesetter-test.txt): its grid, with the tags of its [tags]. */
const GRID = (() => {
  const parsed = parseLevel(LEVEL);
  if (!parsed.ok) throw new Error(parsed.reason);
  return parsed.level.grid;
})();
/** A cell of the dark room, east of the dim room east of the start's lit room: two doorways from the lit room, three from the corridor. */
const DARK = [30, 5] as const;
/** A cell of the first closet, behind key 1's door off the keys room: two doorways from the corridor, three from the lit room. */
const CLOSET = [37, 30] as const;

/** The level's locked doors (Tag.door with a key bit, in its [tags]): each cell and its key, 0-2. */
const LOCKED: readonly { readonly x: number; readonly y: number; readonly key: number }[] = (() => {
  const out: { x: number; y: number; key: number }[] = [];
  for (let i = 0; i < GRID.w * GRID.h; i++) {
    const tag = GRID.tags[i] ?? 0;
    if ((tag & Tag.door) === 0 || (tag & KEY_MASK) === 0) continue;
    out.push({ x: i % GRID.w, y: Math.floor(i / GRID.w), key: (tag & Tag.key1) !== 0 ? 0 : (tag & Tag.key2) !== 0 ? 1 : 2 });
  }
  return out;
})();

/** A quarter turn, in BAM. */
const QUARTER = BAM_TURN / 4;
const WALK = intent({ move: 1 });

/**
 * The walk to the keys room, through the agent's clock: immortal mode on (the corridor's far gunner fires down its
 * whole length), east out of the lit room's door column, south through its exit into the corridor, east to the keys
 * room's opening, south into it, west, then a quarter turn to face north, two cells south of key 1.
 */
const TO_KEYS: readonly (readonly [number, TickIntent])[] = [
  [1, intent({ toggleImmortal: 1 })],
  [44, WALK],
  [1, intent({ turnBam: QUARTER })],
  [106, WALK],
  [1, intent({ turnBam: -QUARTER })],
  [419, WALK],
  [1, intent({ turnBam: QUARTER })],
  [94, WALK],
  [1, intent({ turnBam: QUARTER })],
  [63, WALK],
  [1, intent({ turnBam: QUARTER })],
];
/** The walk's ticks. */
const TO_KEYS_TICKS = TO_KEYS.reduce((n, [c]) => n + c, 0);
/** The walk's tick where the player, walking south into the keys room, faces the three locked doors 9.6 cells ahead, from (40.5, 18.4): each of them framed on every row of its sign. */
const FACING_DOORS = 616;

/** Each key's sign, by key 0-2: the symbol its pickup shows in braces, {!} {?} {&}, which the wall draws on its locked door. */
const KEY_SIGN: readonly string[] = ['!', '?', '&'];

/**
 * The locked doors among a frame's door cells, by key 0-2: their sign cells (role keyDoor), how many of them are off
 * the key's map entry (MAP_KEY: the wall draws a locked door's sign in its map mark's colour), the rows they lie on, and
 * how many of those rows are one run of the sign between a `[` and a `]` in role door, in the map's door brown
 * (MAP_DOOR's family, the bars' around the map's sign).
 */
function wallDoors(cells: readonly DoorCell[]): { readonly sign: string; readonly cells: number; readonly offEntry: number; readonly rows: number; readonly framed: number }[] {
  const at = new Map(cells.map((x) => [`${x.c},${x.r}`, x]));
  const post = (x: DoorCell | undefined, ch: string): boolean => x !== undefined && x.ch === ch && x.role === Role.door && x.fg >> 2 === (MAP_DOOR - 1) >> 2;
  return KEY_SIGN.map((sign, key) => {
    const signs = cells.filter((x) => x.role === Role.keyDoor && x.ch === sign);
    const rows = [...new Set(signs.map((x) => x.r))];
    const framed = rows.filter((r) => {
      const cs = signs.filter((x) => x.r === r).map((x) => x.c);
      const c0 = Math.min(...cs);
      const c1 = Math.max(...cs);
      return c1 - c0 + 1 === cs.length && post(at.get(`${c0 - 1},${r}`), '[') && post(at.get(`${c1 + 1},${r}`), ']');
    });
    return { sign, cells: signs.length, offEntry: signs.filter((x) => x.fg !== (MAP_KEY[key] ?? 0) - 1).length, rows: rows.length, framed: framed.length };
  });
}

/** The mech-room door's mover (door-use opens it: fire-use.e2e's E), at its first cell. */
const mechDoor = (s: SimSummary): { phase: string; travel: number } => {
  const m = s.movers.find((x) => x.kind === 'door' && x.at[0] === 7 && x.at[1] === 16);
  return { phase: m?.phase ?? '-', travel: m?.travel ?? NaN };
};

describe('the map in the lower-right corner, on the built page', () => {
  const browser = useBrowser();

  it("behind the start dialog and after Start, every pixel of the map's square is the CPU mirror of the twin's frame with its map: dimmed by the dialog's backdrop, then as drawn at tick 0 and on tick 16, R15's band red over its edges; the arrowhead at its centre", async () => {
    const g = await browser.open();
    const L = g.layout;
    const t = g.twin();
    expect(t.layout, "the twin's grid is the page's").toEqual(L);
    // The square from src: mapRect right of the widest weapon at its size, a map row a cell high.
    const want = mapRect(L.cols, L.rows, WEAPON_SIZES[weaponSize(L.cols, L.rows)]?.w ?? 0, createMapRect());
    expect({ ...t.map.rect }, 'the square mapRect gives this grid').toEqual({ ...want });
    expect(want.h, 'a map on this grid').toBeGreaterThanOrEqual(MAP_ROWS_MIN);
    expect(t.map.plate.size, 'the plate: a map row a cell high').toBe(FONT_CELL_H * want.h);
    expect(mapScale(t.map.plate.size), 'at MAP_K font px a world cell').toBe(MAP_K);
    const behind = await expectSquare(g, 'behind the start dialog', { dim: true });
    // Not vacuous: the dimmed plate has ink (the rim, the walls, the arrowhead).
    const ink = (rgb: Uint8Array): number => rgb.reduce((n, v, i) => (i % 3 === 0 && Math.max(v, rgb[i + 1] ?? 0, rgb[i + 2] ?? 0) > 0 ? n + 1 : n), 0);
    expect(ink(behind), 'behind the dialog: the plate drawn, dimmed').toBeGreaterThan(1000);

    await startAndSetup(g);
    const start = await expectSquare(g, 'Start, tick 0');
    expect(ink(start), 'tick 0: the plate drawn').toBeGreaterThan(1000);
    expectArrowhead(start, L, t.map.rect, 'tick 0');
    const hit = await g.advanceKeys(...idle(16));
    expect([hit.read.tick, stateOf(hit).hits, hit.hurtBorder], "tick 16: gunner 1's hit, the border on").toEqual([16, [1], true]);
    const red = await expectSquare(g, 'tick 16, the border on');
    // R15's band (the grid's outer BORDER_FONT_PX·s device px) over the square's black edge: its lower-right pixel black at tick 0, the band's colour now.
    const sq = squareOf(t);
    const corner = ((sq.h - 1) * sq.w + sq.w - 1) * 3;
    const at = (rgb: Uint8Array): number[] => [rgb[corner] ?? -1, rgb[corner + 1] ?? -1, rgb[corner + 2] ?? -1];
    expect({ start: at(start), hit: at(red) }, "the square's lower-right pixel, in the band: black, then the border's").toEqual({ start: [0, 0, 0], hit: [...paletteRgb(BORDER_FG)] });
    await g.expectTwin('tick 16');
  });

  it("Shift+ArrowLeft held 30 ticks: every frame the square is the twin's mirror, the plate turning under the arrowhead, which keeps its device pixels; a twin that never turned differs on every frame", async () => {
    const g = await browser.open();
    await startAndSetup(g);
    const L = g.layout;
    const rect = { ...g.twin().map.rect };
    const sq = mapSquare(L, rect);
    const first = await expectSquare(g, 'tick 0');
    const head = expectArrowhead(first, L, rect, 'tick 0');
    let plate = (await g.map()).px;
    const lit = plate.reduce((n, v) => (v !== 0 ? n + 1 : n), 0);
    const still = createSession({ level: LEVEL, seed: 0, layout: L });
    await g.down(SHIFT);
    await g.down('ArrowLeft');
    const turned: number[] = [];
    let differs = 0;
    for (let n = 1; n <= TURN_TICKS; n++) {
      const v = await g.advanceKeys(LEFT);
      expect(v.read.tick, 'one tick').toBe(n);
      const screen = await expectSquare(g, `turn tick ${n}`);
      expect(bytesDiffer(expectArrowhead(screen, L, rect, `turn tick ${n}`), head), `turn tick ${n}: the arrowhead's box, the same device pixels as at tick 0`).toBe(0);
      const now = (await g.map()).px;
      turned.push(bytesDiffer(now, plate));
      plate = now;
      still.step(IDLE_INTENT, { render: 'every' });
      if (rgbDiff(screen, mirrorRgb(still, sq), sq).differ > 0) differs++;
    }
    await g.up('ArrowLeft');
    await g.up(SHIFT);
    expect(stateOf(await g.look('turned')).player.yaw, 'turned TURN_TICKS full-rate ticks left').toBe((BAM_TURN - TURN_TICKS * K) % BAM_TURN);
    // A turn of KEY_TURN_BAM_PER_TICK moves most of the plate's walls a pixel or more; the creatures' dots alone move a few.
    expect(turned.filter((d) => d < lit / 4), `the plate turned on every frame, a quarter of its ${lit} lit pixels or more changing (changed: ${turned.join(', ')})`).toEqual([]);
    expect(differs, 'the control: a twin that never turned differs on every frame').toBe(TURN_TICKS);
    await g.expectTwin('after the turn');
  }, e2eTimeout(120_000));

  it("walk-route's path to the corridor: on the frame the player's cell crosses from the lit room into the corridor's mouth, the rooms drawn change as the twin's do, the dark room's cell drawn before and not after, the first closet's after and not before; the square the twin's there and after the quarter turns", async () => {
    const runs = runsOf('walk-route');
    const ticks = ticksOf(runs);
    const g = await browser.open();
    await startAndSetup(g);
    // The crossing, from a Node Session: the first tick whose player's cell is the corridor's, after ticks in the lit room's.
    const probe = createSession({ level: LEVEL, seed: 0, layout: g.layout });
    const kindAt = (s: Session): number => {
      const p = s.state().player;
      return s.map.kinds[Math.floor(p.y) * GRID.w + Math.floor(p.x)] ?? -1;
    };
    expect(kindAt(probe), "the start: the lit room's cell").toBe(RoomKind.room);
    let mouth = 0;
    for (let i = 0; i < ticks.length && mouth === 0; i++) {
      probe.step(ticks[i] as TickIntent, { render: 'every' });
      if (kindAt(probe) === RoomKind.corridor) mouth = i + 1;
    }
    expect(mouth, 'walk-route reaches the corridor').toBeGreaterThan(0);
    const faceEast = ticks.findIndex((i, n) => n >= mouth && i.turnBam !== 0) + 1;
    expect(faceEast, "walk-route's quarter turn east in the corridor, after the mouth").toBeGreaterThan(mouth);

    await play(g, slice(runs, 0, mouth - 2));
    const earlier = await g.map();
    await play(g, slice(runs, mouth - 2, mouth - 1));
    await expectSquare(g, `tick ${mouth - 1}, in the lit room`);
    const before = await g.map();
    expect(bytesDiffer(before.depth, earlier.depth), "the rooms drawn hold while the cell stays the lit room's").toBe(0);
    await play(g, slice(runs, mouth - 1, mouth));
    await expectSquare(g, `tick ${mouth}, in the corridor's mouth`);
    const after = await g.map();
    expect(bytesDiffer(before.depth, after.depth), 'the rooms drawn change at the mouth').toBeGreaterThan(0);
    const at = (d: Uint8Array, [x, y]: readonly [number, number]): number => d[y * GRID.w + x] ?? -1;
    expect([at(before.depth, DARK), at(before.depth, CLOSET)], 'in the lit room: the dark room two doorways away, drawn; the first closet three away, not').toEqual([2, UNREACHED]);
    expect([at(after.depth, DARK), at(after.depth, CLOSET)], 'in the corridor: the dark room three away, not drawn; the first closet two away, drawn').toEqual([UNREACHED, 2]);
    await play(g, slice(runs, mouth, faceEast));
    await expectSquare(g, `tick ${faceEast}, facing east down the corridor`);
    await g.expectTwin('in the corridor');
  }, e2eTimeout(120_000));

  it("door-use's path: the mech-room door's block drawn ahead of the arrowhead while it is shut, gone on the frame its cell opens; a twin that never used it still draws it there", async () => {
    const runs = runsOf('door-use');
    const ticks = ticksOf(runs);
    const use = ticks.findIndex((i) => i.use === 1) + 1;
    expect(use, "door-use's use").toBeGreaterThan(0);
    const g = await browser.open();
    await startAndSetup(g);
    await play(g, slice(runs, 0, use - 1));
    const L = g.layout;
    const t = g.twin();
    const rect = { ...t.map.rect };
    const sq = mapSquare(L, rect);
    const s0 = stateOf(await g.look('at the door'));
    expect(mechDoor(s0), 'shut').toEqual({ phase: 'rest', travel: 0 });
    const shut = await expectSquare(g, `tick ${use - 1}, the door shut`);
    // The block: door-wood pixels, all inside the door's two cells as the plate turns them, ahead of the arrowhead.
    const block = pixelsOf(shut, sq, MAP_DOOR - 1);
    expect(block.length, 'the shut door drawn in door wood').toBeGreaterThan(0);
    const corners = [7, 8].flatMap((x) => [16, 18].map((y) => plateAt(rect, s0.player, x, y)));
    const [u0, u1] = [Math.floor(Math.min(...corners.map(([u]) => u))) - 1, Math.ceil(Math.max(...corners.map(([u]) => u))) + 1];
    const [t0, t1] = [Math.floor(Math.min(...corners.map(([, v]) => v))) - 1, Math.ceil(Math.max(...corners.map(([, v]) => v))) + 1];
    const outside = block.filter(([x, y]) => {
      const u = (x - sq.x) / L.s;
      const v = (y - sq.y) / L.s;
      return u < u0 || u > u1 || v < t0 || v > t1;
    });
    expect(outside, `the block inside the door's cells (plate px ${u0}-${u1} by ${t0}-${t1})`).toEqual([]);
    expect(block.filter(([, y]) => (y - sq.y) / L.s >= (FONT_CELL_H * rect.h) >> 1), 'ahead of the arrowhead: above the plate centre').toEqual([]);
    expect(block.length, 'as the twin draws it: s × s device px a plate px').toBe(t.map.plate.px.subarray(0, t.map.plate.size ** 2).filter((v) => v === MAP_DOOR).length * L.s * L.s);

    const ran = [...g.ran];
    await play(g, slice(runs, use - 1, use));
    const s1 = stateOf(await g.look('the use'));
    expect(mechDoor(s1), 'the use opens it on that tick, by DOOR_SPEED').toEqual({ phase: 'active', travel: DOOR_SPEED });
    const opened = await expectSquare(g, `tick ${use}, the door opening`);
    expect(pixelsOf(opened, sq, MAP_DOOR - 1), 'the block gone on the frame its cell opens').toEqual([]);
    // The control: the same ticks with the use left out; the door stays shut, its block drawn, unlike the screen.
    const unused = createSession({ level: LEVEL, seed: 0, layout: L });
    unused.step([...ran, IDLE_INTENT], { render: 'every' });
    expect(mechDoor(unused.state()), 'the control: never used, shut').toEqual({ phase: 'rest', travel: 0 });
    expect(rgbDiff(opened, mirrorRgb(unused, sq), sq).differ, 'the control: a twin that never used the door differs').toBeGreaterThan(0);
    expect(pixelsOf(mirrorRgb(unused, sq), sq, MAP_DOOR - 1).length, "the control's mirror: the block still there").toBeGreaterThan(0);
    await g.expectTwin('the door opening');
  }, e2eTimeout(120_000));

  it("a walk to the keys room: on the way in, facing the locked doors, the wall draws each one's sign in its key's map entry between posts in the map's door brown, in the twin's cells and the page's frame; then each locked door's mark, its key's sign between two door bars, on screen where its cell is while shut, and key 1's sign where it lies; walking on to it, the sign's last pixel gone on the frame key 1 is taken, the doors still shut and marked", async () => {
    const g = await browser.open();
    await startAndSetup(g);
    await play(g, slice(TO_KEYS, 0, FACING_DOORS));
    // On the way in, facing south: the three locked doors on the wall, drawn in their map marks' colours.
    const way = await g.look('facing the locked doors');
    const p = stateOf(way).player;
    expect({ tick: way.read.tick, facing: p.yaw, at: [p.x, p.y] }, 'walking south into the keys room, 9.6 cells from the doors').toEqual({
      tick: FACING_DOORS,
      facing: QUARTER,
      at: [expect.closeTo(40.54, 1), expect.closeTo(18.42, 1)],
    });
    const wall = wallDoors(sessionDoorCells(g.twin()));
    expect(
      wall.map((d) => ({ sign: d.sign, offEntry: d.offEntry, framed: d.framed === d.rows })),
      `in the twin's cells, each locked door's sign in its key's map entry, each of its rows between a [ and a ] in the map's door brown (${JSON.stringify(wall)})`,
    ).toEqual(KEY_SIGN.map((sign) => ({ sign, offEntry: 0, framed: true })));
    expect(
      wall.map((d) => d.rows >= 6 && d.cells >= 30),
      'each door in view, its sign 30 cells or more on 6 rows or more',
    ).toEqual([true, true, true]);
    await g.expectTwinFrame('facing the locked doors');
    await play(g, slice(TO_KEYS, FACING_DOORS, TO_KEYS_TICKS));
    const L = g.layout;
    const rect = { ...g.twin().map.rect };
    const sq = mapSquare(L, rect);
    const v = await g.look('in the keys room');
    const s0 = stateOf(v);
    const key1 = s0.pickups.find((p) => p.kind === 'key1');
    if (key1 === undefined) throw new Error('no key 1');
    expect({ taken: key1.taken, immortal: s0.player.immortal, facing: s0.player.yaw }, 'facing north, immortal, key 1 not taken').toEqual({ taken: false, immortal: true, facing: 3 * QUARTER });
    expect([key1.x - s0.player.x, key1.y - s0.player.y], 'two cells south of key 1').toEqual([expect.closeTo(0, 9), expect.closeTo(-2, 9)]);
    const screen = await expectSquare(g, 'in the keys room');
    expect(LOCKED.map((d) => d.key), 'the three locked doors, keys 1-3').toEqual([0, 1, 2]);
    const doorsShut = (s: SimSummary): string[] => LOCKED.map((d) => s.movers.find((m) => m.at[0] === d.x && m.at[1] === d.y)?.phase ?? '-');
    expect(doorsShut(s0), 'all three shut').toEqual(['rest', 'rest', 'rest']);
    const marks = (scr: Uint8Array, s: SimSummary): ({ u0: number; t0: number } | null)[] =>
      LOCKED.map((d) => {
        const [u, t] = plateAt(rect, s.player, d.x + 0.5, d.y + 0.5);
        return stampOnScreen(scr, sq, L, lockedDoorStamp(d.key), u, t);
      });
    const doors = marks(screen, s0);
    expect(doors.map((m) => m !== null), "each locked door's mark on screen where its cell is: its key's sign between two door bars").toEqual([true, true, true]);
    const keyStamp = stampOf(MARK_PICKUP[PickupKind.key1] as MapMark, (MAP_KEY[0] ?? 0) - 1);
    const [ku, kt] = plateAt(rect, s0.player, key1.x, key1.y);
    const keyBox = stampOnScreen(screen, sq, L, keyStamp, ku, kt);
    expect(keyBox, "key 1's sign, whole, where it lies").not.toBeNull();
    // Key 1's colour inside the key's box (its sign, and from the frame the arrowhead nears it what it leaves).
    const keyInk = (scr: Uint8Array): number =>
      pixelsOf(scr, sq, (MAP_KEY[0] ?? 0) - 1).filter(([x, y]) => {
        const u = Math.floor((x - sq.x) / L.s);
        const t = Math.floor((y - sq.y) / L.s);
        return keyBox !== null && u >= keyBox.u0 && u < keyBox.u0 + keyStamp.w && t >= keyBox.t0 && t < keyBox.t0 + keyStamp.h;
      }).length;
    const sign = MARK_PICKUP[PickupKind.key1] as MapMark;
    expect(keyInk(screen), "key 1's sign: its ink, s × s device px a plate px").toBe(sign.ink.reduce((n, x) => n + x, 0) * L.s * L.s);

    // North, a tick at a time, to the take.
    let before = screen;
    let taken = 0;
    for (let n = 1; n <= 40 && taken === 0; n++) {
      const look = await g.advanceLook(1, WALK);
      const s = stateOf(look);
      const now = await expectSquare(g, `walking north, tick ${look.read.tick}`);
      if (s.pickups.find((p) => p.kind === 'key1')?.taken === true) {
        taken = look.read.tick;
        expect(keyInk(before), "the frame before: key 1's sign still shows, what the arrowhead leaves of it").toBeGreaterThan(0);
        expect(keyInk(now), "the frame key 1 is taken: its sign gone").toBe(0);
        expect(s.player.keys & Tag.key1, 'key 1 held').toBe(Tag.key1);
        expect(doorsShut(s), 'the doors still shut').toEqual(['rest', 'rest', 'rest']);
        expect(marks(now, s).map((m) => m !== null), "each locked door's mark still on screen").toEqual([true, true, true]);
        // Key 1's colour now only in door 1's sign, which is key 1's sign.
        expect(pixelsOf(now, sq, (MAP_KEY[0] ?? 0) - 1).length, "key 1's colour left only in door 1's sign").toBe(sign.ink.reduce((n, x) => n + x, 0) * L.s * L.s);
      }
      before = now;
    }
    expect(taken, 'key 1 taken on the walk north').toBeGreaterThan(0);
    await g.expectTwin('key 1 taken');
  }, e2eTimeout(120_000));

  it("F6 (mono): the square is the twin's mirror in the mono palette row, which the colour row's mirror is not", async () => {
    const g = await browser.open();
    await startAndSetup(g);
    await g.press('F6');
    expect(await g.page.evaluate(() => window.__glyph?.session?.options.mono ?? null), 'F6 turns mono on').toBe(true);
    const t = g.twin();
    t.setOptions({ mono: true });
    const sq = squareOf(t);
    const mono = await expectSquare(g, 'mono, tick 0', { row: PaletteRow.mono });
    expect(rgbDiff(mono, mirrorRgb(t, sq, PaletteRow.color), sq).differ, "the control: the colour row's mirror differs").toBeGreaterThan(0);
    expectArrowhead(mono, g.layout, t.map.rect, 'mono, tick 0', PaletteRow.mono);
    expect((await g.advanceKeys(...idle(16))).hurtBorder, 'tick 16: the border on').toBe(true);
    await expectSquare(g, 'mono, tick 16, the border on', { row: PaletteRow.mono });
  });
});
