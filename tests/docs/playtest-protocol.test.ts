// docs/playtests/typesetter-protocol.md against the level it is played on (levels/typesetter-test.txt) and
// the Session, where the ammo change before Stage 2 (the plan's Phase 1 status, "Ammo's own look, drops, an
// out-of-ammo signal, the automatic switch, a slow refill, a fist and a kill counter") added two items that
// show a tester the level's pickups: "Ammo told from health" and trial 8 with braces, `{=}` against `{+}`
// (R3; the font protocol's flagged pair).
//
// - Where the pickups are. Each of the three sits in a closet of its own behind a key door in the keys
//   room's south wall, so no one view shows them side by side. The protocol names each one's look, place
//   and door as the level has them, its look as the actor pass draws it (AMMO_MID for ammo).
// - Where each is shown from. The protocol names one spot for each kind, in the `keys` scene, and the yaw
//   the player faces there, toward that pickup. From each spot, with the keys taken, E opens the door
//   ahead (it reaches USE_REACH), and the view then shows that pickup's near form on its centre column,
//   below the aim mark, on every portrait preset: the items run on an upright phone.
//
// The controls: the item the protocol carried before names neither a door nor a spot; a spot between two
// doors, one a cell further back (E falls short of the door, which stays shut) and a view turned 10° off
// show no pickup on the centre column; and the health and ammo spots swapped show the other kind.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LAYOUT_PRESET_IDS } from '../../src/core/layout/presets.ts';
import { parseLevel, type Level, type Scene } from '../../src/core/level/format.ts';
import { Tag } from '../../src/core/render/contracts.ts';
import { createSession } from '../../src/core/session.ts';
import type { TickIntent } from '../../src/core/sim/input.ts';
import { DOOR_SPEED, DOOR_WAIT_TICKS } from '../../src/core/tuning.ts';
import { AMMO_MID } from '../../src/core/typeset/actor-pass.ts';

const read = (path: string): string => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');
const LEVEL_TEXT = read('levels/typesetter-test.txt');
const PROTOCOL = read('docs/playtests/typesetter-protocol.md');

function load(text: string): Level {
  const r = parseLevel(text);
  if (!r.ok) throw new Error(`typesetter-test.txt:${r.line}:${r.col}: ${r.reason}`);
  return r.level;
}
const LV = load(LEVEL_TEXT);
const KEYS_ROOM: Scene = LV.scenes.find((s) => s.name === 'keys') ?? { name: '', x0: 0, y0: 0, x1: -1, y1: -1 };

/** A section of the protocol, from the heading that starts with `heading` to the next of its level. */
function section(md: string, heading: string): string {
  const at = md.indexOf(`\n${heading}`);
  if (at < 0) return '';
  const next = md.indexOf('\n### ', at + heading.length + 1);
  return md.slice(at, next < 0 ? undefined : next);
}
const AMMO_ITEMS = section(PROTOCOL, '### Ammo, the drops, the out-of-ammo signal and the fist (all blocks)\n');

type Kind = 'health' | 'ammo' | 'armor';
const KINDS: readonly Kind[] = ['health', 'ammo', 'armor'];
/** The symbol the actor pass draws inside a near pickup's braces. */
const MID: Readonly<Record<Kind, string>> = { health: '+', ammo: AMMO_MID, armor: '+' };
/** A key door's glyph in the level's [tags], and the key it needs. */
const DOOR_KEY: Readonly<Record<string, number>> = { '!': Tag.key1, '?': Tag.key2, '&': Tag.key3 };

interface Placed {
  readonly kind: Kind;
  readonly mid: string;
  readonly x: number;
  readonly y: number;
  readonly door: string;
  readonly doorX: number;
  readonly doorY: number;
}
const NUM = String.raw`(\d+(?:\.\d+)?)`;
/** The pickups as the text places them: health `{+}` at (37.5, 30.5) behind the `!` door at (37, 28). */
function placed(text: string): Placed[] {
  const re = new RegExp(String.raw`\b(health|ammo|armor) \`\{(.)\}\` at \(${NUM}, ${NUM}\) behind the \`(.)\` door at \(${NUM}, ${NUM}\)`, 'g');
  return [...text.matchAll(re)].map((m) => ({
    kind: m[1] as Kind,
    mid: m[2] ?? '',
    x: Number(m[3]),
    y: Number(m[4]),
    door: m[5] ?? '',
    doorX: Number(m[6]),
    doorY: Number(m[7]),
  }));
}

interface Spot {
  readonly kind: Kind;
  readonly x: number;
  readonly y: number;
}
/** The spots the text shows each kind from: health from (37.5, 27.5). */
function spots(text: string): Spot[] {
  return [...text.matchAll(new RegExp(String.raw`\b(health|ammo|armor) from \(${NUM}, ${NUM}\)`, 'g'))].map((m) => ({ kind: m[1] as Kind, x: Number(m[2]), y: Number(m[3]) }));
}
/** The yaws the text faces at its spots: facing south (yaw 90). */
const yaws = (text: string): number[] => [...text.matchAll(/\bfacing \w+ \(yaw (\d+)\)/g)].map((m) => Number(m[1]));

const IDLE: TickIntent = { move: 0, strafe: 0, turnBam: 0, fire: 0, use: 0, weapon: 0 };
/** Ticks from E to the look: the door has risen (its 2-cell travel at DOOR_SPEED) and has not begun to shut. */
const LOOK_TICKS = 30;
/** The longest door travel on the level, in 1/16 cell: a parsed level stores its doors open. */
function doorTravel(lv: Level): number {
  let most = 0;
  for (let i = 0; i < lv.grid.w * lv.grid.h; i++) if (((lv.grid.tags[i] ?? 0) & Tag.door) !== 0) most = Math.max(most, (lv.grid.ceilH[i] ?? 0) - (lv.grid.floorH[i] ?? 0));
  return most;
}

/**
 * The view from (x, y), facing `yaw`: the shipped level with the player there and the three keys under it,
 * as after R6 has taken them. The first tick takes them, the second presses E, and LOOK_TICKS later the
 * view is typeset; with `back`, the player walks back that many ticks first.
 */
function view(layout: string, x: number, y: number, yaw: number, back = 0): string {
  const text = LEVEL_TEXT.replace(/^player .*$/m, `player ${x} ${y} ${yaw}`).replace(/^(key[123]) .*$/gm, `$1 ${x} ${y}`);
  const s = createSession({ level: text, seed: 0, layout });
  const ticks = (n: number, t: TickIntent): TickIntent[] => Array.from({ length: n }, () => t);
  s.step([IDLE, { ...IDLE, use: 1 }, ...ticks(back, { ...IDLE, move: -1 }), ...ticks(LOOK_TICKS - back, IDLE)]);
  return s.frame('text');
}

/** Braces on the view's centre column (either of the two on an even width): their row and symbol, or row -1. */
function centre(frame: string): { readonly row: number; readonly mid: string } {
  const rows = frame.split('\n');
  const w = rows[0]?.length ?? 0;
  for (const c of new Set([(w - 1) >> 1, w >> 1])) {
    const row = rows.findIndex((r) => r[c - 1] === '{' && r[c + 1] === '}');
    if (row >= 0) return { row, mid: rows[row]?.[c] ?? '' };
  }
  return { row: -1, mid: '' };
}
/** The symbol in braces on the view's centre column, or '' when none is. */
const centred = (frame: string): string => centre(frame).mid;
/** The aim mark's row (typeset/aim.ts): `(rows - 1) >> 1`. */
const aimRow = (frame: string): number => (frame.split('\n').length - 1) >> 1;
/** Whether the view draws a near pickup with this symbol anywhere. */
const drawn = (frame: string, mid: string): boolean => frame.includes(`{${mid}}`);

const PORTRAIT = LAYOUT_PRESET_IDS.filter((id) => id.endsWith('-portrait'));
const BINDING = 'iphone11-portrait';

describe('docs/playtests/typesetter-protocol.md: where the pickups are shown', () => {
  it('the protocol has the ammo items, trial 8 with braces and "Ammo told from health" among them', () => {
    for (const item of ['**`{=}` against `{+}`: trial 8 with braces**', '**Ammo told from health**']) expect(AMMO_ITEMS.includes(item), item).toBe(true);
  });

  it('the ammo items name each pickup with its look, its place and its key door, as the level has them', () => {
    const named = placed(AMMO_ITEMS);
    expect(named.map((p) => p.kind).sort(), 'each kind once: "health `{+}` at (x, y) behind the `!` door at (x, y)"').toEqual([...KINDS].sort());
    for (const p of named) {
      expect(p.mid, `${p.kind}'s look`).toBe(MID[p.kind]);
      expect(
        LV.things.filter((t) => t.kind === p.kind).map((t) => [t.x, t.y]),
        `${p.kind}'s place`,
      ).toEqual([[p.x, p.y]]);
      expect(LV.grid.tags[p.doorY * LV.grid.w + p.doorX], `${p.kind}'s door at (${p.doorX}, ${p.doorY})`).toBe(Tag.door | (DOOR_KEY[p.door] ?? 0));
    }
  });

  it('they name one spot for each kind in the keys room, and one yaw, which faces each spot\'s pickup', () => {
    const at = spots(AMMO_ITEMS);
    expect(at.map((s) => s.kind).sort(), 'each kind once: "health from (x, y)"').toEqual([...KINDS].sort());
    const faced = [...new Set(yaws(AMMO_ITEMS))];
    expect(faced, 'one yaw for every spot: "facing south (yaw 90)"').toHaveLength(1);
    const yaw = faced[0] ?? NaN;
    for (const s of at) {
      expect(s.x >= KEYS_ROOM.x0 && s.x < KEYS_ROOM.x1 + 1 && s.y >= KEYS_ROOM.y0 && s.y < KEYS_ROOM.y1 + 1, `${s.kind}'s spot (${s.x}, ${s.y}) in the keys room`).toBe(true);
      const t = LV.things.find((th) => th.kind === s.kind);
      expect(t, s.kind).toBeDefined();
      const bearing = ((Math.atan2((t?.y ?? 0) - s.y, (t?.x ?? 0) - s.x) * 180) / Math.PI + 360) % 360;
      expect(bearing, `${s.kind}'s pickup lies along yaw ${yaw} from its spot`).toBeCloseTo(yaw, 6);
    }
  });

  it.each(PORTRAIT)('%s: from each spot, E opens the door ahead and the view shows that pickup on its centre column, below the aim mark', (layout) => {
    expect(LOOK_TICKS * DOOR_SPEED, 'the door has risen by the look').toBeGreaterThanOrEqual(doorTravel(LV));
    expect(LOOK_TICKS, 'and has not begun to shut').toBeLessThan(DOOR_WAIT_TICKS);
    const at = spots(AMMO_ITEMS);
    const yaw = yaws(AMMO_ITEMS)[0] ?? 0;
    expect(at.length, 'the protocol names the spots').toBeGreaterThan(0);
    for (const s of at) {
      const f = view(layout, s.x, s.y, yaw);
      const { row, mid } = centre(f);
      expect(mid, `${s.kind} from (${s.x}, ${s.y})`).toBe(MID[s.kind]);
      expect(row, `${s.kind} below the aim mark's row`).toBeGreaterThan(aimRow(f));
    }
  });

  it('the controls: the items as they were name no door and no spot; a spot between doors, one a cell back and a view 10° off show no pickup on the centre; the spots swapped show the other kind', () => {
    const before =
      "The level's pickups stand side by side in the `pickups` room behind the key doors (R6): health `{+}` at (37.5, 30.5), ammo `{=}` at (41.5, 30.5), armor `{+}` at (45.5, 30.5). In each block the developer asks and notes the answers:\n" +
      '- **`{=}` against `{+}`: trial 8 with braces** (portrait and monochrome blocks). In the `pickups` room, with its doors open and before anything is walked over, the tester stands at about 4 cells from the pickups, the phone upright at arm\'s length. For each the tester looks away while the developer turns the view to put that pickup at the view\'s centre, then says "ammo" or "health".\n' +
      "- **Ammo told from health** at a glance: from the `pickups` room's doorway the tester names the three pickups' kinds without being told the look.";
    expect(placed(before)).toEqual([]);
    expect(spots(before)).toEqual([]);

    const health = LV.things.find((t) => t.kind === 'health');
    const ammo = LV.things.find((t) => t.kind === 'ammo');
    expect(health === undefined || ammo === undefined).toBe(false);
    const hx = health?.x ?? 0;
    const ax = ammo?.x ?? 0;
    const y = (health?.y ?? 0) - 3;
    // Between the health and the ammo doors, facing the wall: E opens nothing, and no pickup is drawn.
    const wall = view(BINDING, (hx + ax) / 2, y, 90);
    expect([centred(wall), drawn(wall, MID.health), drawn(wall, MID.ammo)]).toEqual(['', false, false]);
    // A cell further back: E falls short of the door, which stays shut. Opened from the spot and then
    // walked back 13 ticks (1.04 cells), the pickup shows: it was the door.
    expect(centred(view(BINDING, hx, y - 1, 90))).toBe('');
    expect(centred(view(BINDING, hx, y, 90, 13))).toBe(MID.health);
    // At the spot, turned 10° off: the pickup is drawn, off the centre column.
    const off = view(BINDING, hx, y, 80);
    expect([centred(off), drawn(off, MID.health)]).toEqual(['', true]);
    // Swapped: health's spot shows health's look, not ammo's, and the ammo spot ammo's, not health's.
    const atHealth = centred(view(BINDING, hx, y, 90));
    const atAmmo = centred(view(BINDING, ax, y, 90));
    expect([atHealth, atAmmo]).toEqual([MID.health, MID.ammo]);
    expect([atHealth, atAmmo]).not.toEqual([MID.ammo, MID.health]);
  });
});
