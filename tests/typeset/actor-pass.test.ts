// The actor channel (task 1.4; plan: "Actor channel", "Typesetter passes" rows
// 7 and 8; origin R4, R5, R5a). Written before the pass. Every tuning value is
// used by name: FOOTPRINT_LETTER_ROWS, D_CLOSE, L_DARK, MAX_RANGE.

import { describe, expect, it } from 'vitest';
import { cellIndex, createCellBuffer, DEPTH_FAR, FG, FLAGS, GLYPH, overlayWins, ROLE, TEXEL_BYTES, type CellBuffer } from '../../src/core/cells/buffer.ts';
import { Flag, Role, ROLE_RULES } from '../../src/core/cells/roles.ts';
import { simYaw } from '../../src/core/math/angle.ts';
import { castFrame, createCaster, type Caster } from '../../src/core/render/caster.ts';
import { AlertState, createActorView, MAX_ACTORS, Species, type ActorView, type Pose, type WorldGrid } from '../../src/core/render/contracts.ts';
import { depthAt } from '../../src/core/render/depth.ts';
import { bamForCol256, createProjection, renderYawFor, type Projection } from '../../src/core/render/projection.ts';
import { claim } from '../../src/core/typeset/claim.ts';
import { findR3Violation, SPECIES_LETTERS } from '../../src/core/typeset/classes.ts';
import { claimActors, compositeClaims, drawOutlines, SPREAD_DIRS, spreadCrowd } from '../../src/core/typeset/actor-pass.ts';
import { Family, SHADES } from '../../src/core/typeset/palette.gen.ts';
import { ALERT_SHADE_OFFSET } from '../../src/core/typeset/palette.spec.ts';
import { createTypesetter, typesetFrame, type Typesetter } from '../../src/core/typeset/typesetter.ts';
import { creatureVisibility, visShade } from '../../src/core/typeset/visibility.ts';
import { D_CLOSE, EYE_HEIGHT, FOOTPRINT_LETTER_ROWS, L_DARK, MAX_PROJECTILES, MAX_RANGE } from '../../src/core/tuning.ts';
import { level } from '../render/scene.ts';

const N = 40;
const ROWS = 16;
const FOV = 70;
const HEIGHT_UNITS = 16;
/** A creature's body (cells): 56/64 tall, as in the classic 1990s shooters. */
const H = 14 / HEIGHT_UNITS;
const R = 0.25;
const EYE = { x: 2.5, y: 10.5 };
/** Far enough that a creature is under a cell, near the horizon row. */
const FAR = 20;

const LETTER = ROLE_RULES.creatureLetter.priority;
const HEAD = ROLE_RULES.projectileHead.priority;

/** A 48 × 21 open room (walls around), optionally with solid cells. */
function room(solid: readonly (readonly [number, number])[] = []): string[] {
  const rows = ['#'.repeat(48)];
  for (let y = 1; y < 20; y++) rows.push(`#${'.'.repeat(46)}#`);
  rows.push('#'.repeat(48));
  for (const [x, y] of solid) rows[y] = rows[y]!.slice(0, x) + '#' + rows[y]!.slice(x + 1);
  return rows;
}

interface Spec {
  readonly x: number;
  readonly y: number;
  readonly ent: number;
  readonly z?: number;
  readonly r?: number;
  readonly h?: number;
  readonly species?: number;
  readonly alert?: number;
}

function view(specs: readonly Spec[]): ActorView {
  const v = createActorView();
  specs.forEach((s, i) => {
    v.x[i] = s.x;
    v.y[i] = s.y;
    v.z[i] = s.z ?? 0;
    v.radius[i] = s.r ?? R;
    v.height[i] = s.h ?? H;
    v.species[i] = s.species ?? Species.hitscan;
    v.alert[i] = s.alert ?? AlertState.unaware;
    v.entity[i] = s.ent;
  });
  v.count = specs.length;
  return v;
}

interface World {
  readonly g: WorldGrid;
  readonly proj: Projection;
  readonly c: Caster;
  readonly ts: Typesetter;
  readonly buf: CellBuffer;
  readonly pose: Pose;
  yaw: number;
}

function world(opts: { plan?: string[]; light?: number; yaw?: number; eye?: { x: number; y: number } } = {}): World {
  const eye = opts.eye ?? EYE;
  const lv = level({ plan: opts.plan ?? room(), things: [`player ${eye.x} ${eye.y}`] });
  lv.grid.staticLight.fill(opts.light ?? 255);
  const proj = createProjection(N, ROWS, FOV);
  const c = createCaster(proj);
  return { g: lv.grid, proj, c, ts: createTypesetter(c), buf: createCellBuffer({ cols: N, rows: ROWS, M: proj.M }), pose: { x: eye.x, y: eye.y, eyeZ: EYE_HEIGHT / HEIGHT_UNITS }, yaw: opts.yaw ?? 0 };
}

function render(w: World, specs: readonly Spec[]): CellBuffer {
  const ry = renderYawFor(w.proj, simYaw(w.yaw));
  castFrame(w.c, w.g, w.pose, ry, MAX_RANGE);
  typesetFrame(w.ts, w.c, w.g, w.pose, ry, [], 0, 0, 0, w.buf, 0, 0, view(specs));
  return w.buf;
}

interface Cell {
  readonly col: number;
  readonly row: number;
  readonly glyph: string;
  readonly fg: number;
  readonly role: number;
  readonly flags: number;
  readonly ent: number;
  readonly depth: number;
}

function cells(buf: CellBuffer): Cell[] {
  const out: Cell[] = [];
  for (let row = 0; row < buf.meta.rows; row++) {
    for (let col = -1; col <= buf.meta.cols; col++) {
      const i = cellIndex(buf.meta.stride, col, row);
      const o = i * TEXEL_BYTES;
      out.push({ col, row, glyph: String.fromCharCode(0x20 + buf.gpu[o + GLYPH]!), fg: buf.gpu[o + FG]!, role: buf.gpu[o + ROLE]!, flags: buf.gpu[o + FLAGS]!, ent: buf.entity[i]!, depth: buf.depth[i]! });
    }
  }
  return out;
}
const letters = (buf: CellBuffer): Cell[] => cells(buf).filter((c) => c.role === Role.creatureLetter);
const creatureCells = (buf: CellBuffer): Cell[] => cells(buf).filter((c) => c.role === Role.creatureLetter || c.role === Role.creatureBody);
const outlines = (buf: CellBuffer): Cell[] => cells(buf).filter((c) => c.role === Role.outline);
const cellAt = (buf: CellBuffer, col: number, row: number): Cell => cells(buf).find((c) => c.col === col && c.row === row)!;

/** The world position at the centre of screen column j (for the world's yaw), d cells away. */
function at(w: World, j: number, d: number): { x: number; y: number } {
  const ry = renderYawFor(w.proj, simYaw(w.yaw));
  const th = (2 * Math.PI * (ry.col0 + j + 0.5)) / w.proj.M;
  return { x: EYE.x + d * Math.cos(th), y: EYE.y + d * Math.sin(th) };
}

/** The distance at which a body of height h stands `rows` cell rows tall. */
const distForRows = (w: World, rows: number, h = H): number => (w.proj.Fs * h) / (4 * rows);

describe('ActorView', () => {
  it('is a typed-array snapshot: position, radius, height, species, alert state and entity id', () => {
    const v = createActorView(8);
    expect(v.capacity).toBe(8);
    expect(v.count).toBe(0);
    for (const k of ['x', 'y', 'z', 'radius', 'height'] as const) expect(v[k]).toBeInstanceOf(Float64Array);
    expect(v.species).toBeInstanceOf(Uint8Array);
    expect(v.alert).toBeInstanceOf(Uint8Array);
    expect(v.entity).toBeInstanceOf(Uint16Array);
    for (const k of ['x', 'y', 'z', 'radius', 'height', 'species', 'alert', 'entity'] as const) expect(v[k].length).toBe(8);
  });
});

describe('the actor pass: projection and clipping (R5)', () => {
  it('uses the walls’ bearing mapping: a creature lands in the column of its bearing, at every pan', () => {
    const w = world();
    const th = 0.1; // radians, screen-right of east
    const d = FAR;
    const spec = { x: EYE.x + d * Math.cos(th), y: EYE.y + d * Math.sin(th), ent: 1 };
    const bearing = Math.floor((th * w.proj.M) / (2 * Math.PI));
    for (let k = 0; k < 24; k++) {
      const c256 = (((w.proj.M * 256 - 900 + k * 77) % (w.proj.M * 256)) + w.proj.M * 256) % (w.proj.M * 256);
      w.yaw = bamForCol256(w.proj, c256);
      const ry = renderYawFor(w.proj, simYaw(w.yaw));
      const ls = letters(render(w, [spec]));
      const want = (((bearing - ry.col0) % w.proj.M) + w.proj.M) % w.proj.M;
      if (want > N && want !== w.proj.M - 1) {
        expect(ls).toEqual([]);
        continue;
      }
      expect(ls.length, `col256 ${c256}`).toBe(1);
      expect(ls[0]!.col, `col256 ${c256}`).toBe(want === w.proj.M - 1 ? -1 : want);
    }
  });

  it('a creature behind a wall claims nothing; in front of it, it claims its cell', () => {
    const w = world({ plan: room([[12, 10]]) }); // a pillar straight ahead (east), 9.5 cells away
    const behind = { x: EYE.x + 15, y: EYE.y, ent: 1 };
    expect(creatureCells(render(w, [behind]))).toEqual([]);
    const front = { x: EYE.x + 6, y: EYE.y, ent: 1 };
    expect(letters(render(w, [front])).length).toBe(1);
  });

  it('beyond the cast range, depthAt is farOccluderDepth: an alerted creature in the open is drawn, one behind a far wall is not', () => {
    const L = MAX_RANGE + 8;
    const open = ['#'.repeat(L + 2), `#${'.'.repeat(L)}#`, '#'.repeat(L + 2)];
    const w = world({ plan: open, eye: { x: 1.5, y: 1.5 } });
    const far = { x: 1.5 + MAX_RANGE + 3, y: 1.5, ent: 1, alert: AlertState.alerted };
    const lv = letters(render(w, [far]));
    expect(lv.length).toBe(1);
    expect(lv[0]!.glyph).toBe(SPECIES_LETTERS.hitscan.toUpperCase());

    const walled = open.slice();
    const wx = Math.floor(1.5 + MAX_RANGE + 1);
    walled[1] = walled[1]!.slice(0, wx) + '#' + walled[1]!.slice(wx + 1);
    const w2 = world({ plan: walled, eye: { x: 1.5, y: 1.5 } });
    expect(creatureCells(render(w2, [far]))).toEqual([]);
  });

  it('conservative claim: a creature far smaller than a cell still claims exactly one cell', () => {
    const w = world();
    const p = at(w, 20, FAR);
    const tiny = { ...p, ent: 4, r: 0.001, h: 0.001, z: 0.3 };
    const cs = creatureCells(render(w, [tiny]));
    expect(cs.length).toBe(1);
    expect(cs[0]!.role).toBe(Role.creatureLetter);
    expect(cs[0]!.col).toBe(20);
  });
});

describe('the actor pass: footprints, alert state and visibility (R4, R8)', () => {
  it(`under FOOTPRINT_LETTER_ROWS rows tall a creature is its identity letter alone`, () => {
    const w = world();
    const d = distForRows(w, FOOTPRINT_LETTER_ROWS - 1);
    const cs = creatureCells(render(w, [{ ...at(w, 20, d), ent: 1 }]));
    expect(cs.length).toBe(1);
    expect(cs[0]!.role).toBe(Role.creatureLetter);
    expect(cs[0]!.glyph).toBe(SPECIES_LETTERS.hitscan);
    expect(cs[0]!.col).toBe(20);
  });

  it('from FOOTPRINT_LETTER_ROWS rows tall, its art: at FOOTPRINT_LETTER_ROWS rows the 2-row figure, the identity letter at its head on the centre column and 4 body cells of the ink band in the same threat colour', () => {
    const w = world();
    const d = distForRows(w, FOOTPRINT_LETTER_ROWS * 1.02);
    const cs = creatureCells(render(w, [{ ...at(w, 20, d), ent: 1, species: Species.projectile }]));
    const ls = cs.filter((c) => c.role === Role.creatureLetter);
    const body = cs.filter((c) => c.role === Role.creatureBody);
    expect(ls.length).toBe(1);
    expect(ls[0]!.glyph).toBe(SPECIES_LETTERS.projectile);
    // `/p\` over `) (`: the letter between its arms, its legs below.
    expect(body.map((b) => `${b.col - 20},${b.row - ls[0]!.row},${b.glyph}`).sort()).toEqual(['-1,0,/', '-1,1,)', '1,0,\\', '1,1,('].sort());
    expect(ls[0]!.row).toBe(Math.min(...cs.map((c) => c.row))); // the head row
    expect(ls[0]!.col).toBe(20);
    for (const b of body) {
      expect(ROLE_RULES.creatureBody.glyphs).toContain(b.glyph);
      expect(b.fg).toBe(ls[0]!.fg);
      expect(b.ent).toBe(1);
    }
    expect(Math.floor(ls[0]!.fg / SHADES)).toBe(Family.threatB);
    // At FOOTPRINT_LETTER_ROWS + 1 rows, a figure of more cells than that.
    expect(creatureCells(render(world(), [{ ...at(w, 20, distForRows(w, FOOTPRINT_LETTER_ROWS + 1)), ent: 1 }])).length).toBeGreaterThan(FOOTPRINT_LETTER_ROWS);
  });

  it('alert state: lowercase when unaware, uppercase and ALERT_SHADE_OFFSET shades brighter when alerted, same light', () => {
    for (const light of [L_DARK, 128, 255]) {
      const w = world({ light });
      const p = at(w, 20, FAR);
      const u = letters(render(w, [{ ...p, ent: 1 }]))[0]!;
      const a = letters(render(w, [{ ...p, ent: 1, alert: AlertState.alerted }]))[0]!;
      const atk = letters(render(w, [{ ...p, ent: 1, alert: AlertState.attacking }]))[0]!;
      expect(u.glyph).toBe(SPECIES_LETTERS.hitscan);
      expect(a.glyph).toBe(SPECIES_LETTERS.hitscan.toUpperCase());
      expect(atk.glyph).toBe(a.glyph);
      expect(Math.floor(u.fg / SHADES)).toBe(Family.threatA);
      expect(Math.floor(a.fg / SHADES)).toBe(Family.threatA);
      expect((a.fg % SHADES) - (u.fg % SHADES)).toBe(ALERT_SHADE_OFFSET);
      expect(u.fg % SHADES).toBe(visShade(creatureVisibility(false, FAR, light)));
    }
  });

  it('the visibility rule: an unaware creature at D_CLOSE + 1 in L_DARK − 1 is absent; alerted, it is uppercase; within D_CLOSE it is drawn', () => {
    const w = world({ light: L_DARK - 1 });
    const p = at(w, 20, D_CLOSE + 1);
    expect(creatureCells(render(w, [{ ...p, ent: 1 }]))).toEqual([]);
    expect(outlines(w.buf)).toEqual([]);
    expect(letters(render(w, [{ ...p, ent: 1, alert: AlertState.alerted }]))[0]!.glyph).toBe(SPECIES_LETTERS.hitscan.toUpperCase());
    expect(letters(render(w, [{ ...at(w, 20, D_CLOSE - 1), ent: 1 }])).length).toBe(1);
  });
});

describe('the actor pass: crowds (R4)', () => {
  it('a crowd of 7 sharing one cell keeps every identity letter visible, each at most 1 cell away, spread N, S, E, W, then diagonals', () => {
    const w = world();
    const p = at(w, 20, FAR);
    const alone = letters(render(w, [{ ...p, ent: 1 }]))[0]!;
    const crowd = [1, 2, 3, 4, 5, 6, 7].map((ent) => ({ ...p, ent }));
    const ls = letters(render(w, crowd));
    expect(ls.map((l) => l.ent).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    for (const l of ls) expect(Math.max(Math.abs(l.col - alone.col), Math.abs(l.row - alone.row))).toBeLessThanOrEqual(1);
    // All at the same depth: the lower entity id wins the source, the rest take the scan order.
    const byEnt = new Map(ls.map((l) => [l.ent, l]));
    expect(byEnt.get(1)).toMatchObject({ col: alone.col, row: alone.row });
    for (let k = 0; k < 6; k++) {
      const [dc, dr] = SPREAD_DIRS[k]!;
      expect(byEnt.get(k + 2), `ent ${k + 2}`).toMatchObject({ col: alone.col + dc, row: alone.row + dr });
    }
    expect(SPREAD_DIRS.slice(0, 4)).toEqual([[0, -1], [0, 1], [1, 0], [-1, 0]]);
    expect(findR3Violation(w.buf)).toBeNull();
  });

  it('nearest first: the nearer creature keeps the source cell; when no free cell is left, the nearer creature wins', () => {
    const w = world();
    const th = (2 * Math.PI * (renderYawFor(w.proj, simYaw(0)).col0 + 20 + 0.5)) / w.proj.M;
    const crowd = [];
    for (let k = 0; k < 10; k++) {
      const d = FAR + 0.01 * (9 - k); // ent 1 is the farthest, ent 10 the nearest
      crowd.push({ x: EYE.x + d * Math.cos(th), y: EYE.y + d * Math.sin(th), ent: k + 1 });
    }
    const ls = letters(render(w, crowd));
    expect(ls.length).toBe(9); // the source cell and its 8 neighbours
    expect(ls.map((l) => l.ent)).not.toContain(1);
    const src = letters(render(world(), [crowd[9]!]))[0]!;
    expect(ls.find((l) => l.ent === 10)).toMatchObject({ col: src.col, row: src.row });
  });

  it('never spreads into a cell with nearer architecture', () => {
    // A pillar left of centre at about 10 cells; the crowd at FAR just left of its left edge.
    const w = world({ plan: room([[12, 8]]) });
    render(w, []);
    const hr = w.proj.SR / 2;
    const PILLAR_NEAR = 12; // the pillar is about 10 cells away; the room's side walls 16 and more
    let jP = -1;
    for (let j = 0; j < N && jP < 0; j++) for (const ray of [2 * (j + 1), 2 * (j + 1) + 1]) if (depthAt(w.c, ray, hr) < PILLAR_NEAR) jP = j;
    expect(jP).toBeGreaterThan(0);
    const p = at(w, jP - 1, FAR);
    const ls = letters(render(w, [1, 2, 3, 4, 5].map((ent) => ({ ...p, ent }))));
    expect(ls.length).toBe(5);
    expect(ls.some((l) => l.col === jP)).toBe(false); // E is blocked: the 4th took W, the 5th a diagonal
    expect(ls.find((l) => l.ent === 4)!.col).toBe(jP - 2);
  });

  it('never spreads into a cell held by a higher priority (a projectile head)', () => {
    const w = world();
    const p = at(w, 20, FAR);
    const src = letters(render(w, [{ ...p, ent: 1 }]))[0]!;
    // Surface pass alone, then the claim stages by hand with a head planted N of the source.
    const ry = renderYawFor(w.proj, simYaw(w.yaw));
    render(w, []);
    const ap = w.ts.actors;
    claimActors(ap, w.c, w.g, w.pose, ry, view([{ ...p, ent: 1 }, { ...p, ent: 2 }]));
    claim(ap.claims, cellIndex(N + 2, src.col, src.row - 1), HEAD, 100, '*'.charCodeAt(0) - 0x20, Family.projectile * SHADES, Role.projectileHead, 50, 0);
    spreadCrowd(ap, w.c);
    drawOutlines(ap, w.c);
    compositeClaims(ap, w.buf);
    expect(cellAt(w.buf, src.col, src.row - 1).role).toBe(Role.projectileHead);
    expect(letters(w.buf).find((l) => l.ent === 2)).toMatchObject({ col: src.col, row: src.row + 1 });
    expect(HEAD).toBeLessThan(LETTER);
  });

  it('sticky offsets: a spread letter keeps its offset while its source cell is still contested', () => {
    const w = world();
    const p = at(w, 20, FAR);
    const src = letters(render(w, [{ ...p, ent: 1 }]))[0]!;
    const three = letters(render(w, [1, 2, 3].map((ent) => ({ ...p, ent }))));
    expect(three.find((l) => l.ent === 3)).toMatchObject({ col: src.col, row: src.row + 1 }); // S
    // Ent 2 leaves: N is free, but ent 3 keeps S while ent 1 still contests the source.
    const two = letters(render(w, [{ ...p, ent: 1 }, { ...p, ent: 3 }]));
    expect(two.find((l) => l.ent === 3)).toMatchObject({ col: src.col, row: src.row + 1 });
    // Uncontested, it returns to the source; contested again, it takes the scan order afresh.
    expect(letters(render(w, [{ ...p, ent: 3 }]))[0]).toMatchObject({ col: src.col, row: src.row });
    expect(letters(render(w, [{ ...p, ent: 1 }, { ...p, ent: 3 }])).find((l) => l.ent === 3)).toMatchObject({ col: src.col, row: src.row - 1 });
  });

  it('the order of the ActorView rows never changes the frame', () => {
    const w = world({ plan: room([[12, 8]]) });
    const p = at(w, 20, FAR);
    const specs: Spec[] = [1, 2, 3, 4, 5, 6, 7].map((ent) => ({ ...p, ent, alert: ent % 2 }));
    specs.push({ ...at(w, 10, distForRows(w, FOOTPRINT_LETTER_ROWS + 1)), ent: 20 });
    specs.push({ ...at(w, 11, distForRows(w, FOOTPRINT_LETTER_ROWS + 2)), ent: 21, species: Species.projectile });
    const frame = (s: readonly Spec[]): string => {
      const fresh = world({ plan: room([[12, 8]]) });
      const b = render(fresh, s);
      return JSON.stringify([...b.gpu, ...b.entity, ...b.depth]);
    };
    const want = frame(specs);
    for (const order of [specs.slice().reverse(), [...specs.slice(4), ...specs.slice(0, 4)], [specs[3]!, specs[8]!, specs[0]!, specs[6]!, specs[1]!, specs[7]!, specs[2]!, specs[5]!, specs[4]!]]) {
      expect(frame(order)).toBe(want);
    }
  });
});

describe('the actor pass: outlines and the composite (R4, R5a)', () => {
  it('a one-cell blank outline on a small creature’s free neighbours', () => {
    const w = world();
    const l = letters(render(w, [{ ...at(w, 20, FAR), ent: 1 }]))[0]!;
    const os = outlines(w.buf);
    const want = [[0, -1], [0, 1], [1, 0], [-1, 0]].map(([dc, dr]) => `${l.col + dc!},${l.row + dr!}`).sort();
    expect(os.map((o) => `${o.col},${o.row}`).sort()).toEqual(want);
    for (const o of os) {
      expect(o.glyph).toBe(' ');
      expect(o.flags & Flag.actor).toBe(0);
    }
  });

  it('outlines never overwrite an actor, and none is drawn between creatures that touch', () => {
    const w = world();
    // Touching: adjacent columns.
    render(w, [{ ...at(w, 20, FAR), ent: 1 }, { ...at(w, 21, FAR), ent: 2 }]);
    const ls = letters(w.buf);
    expect(ls.map((l) => l.col).sort()).toEqual([20, 21]);
    const os = outlines(w.buf);
    expect(os.some((o) => o.col === 19)).toBe(true);
    expect(os.some((o) => o.col === 22)).toBe(true);
    // A one-cell gap between two creatures stays scenery.
    render(w, [{ ...at(w, 20, FAR), ent: 1 }, { ...at(w, 22, FAR), ent: 2 }]);
    const row = letters(w.buf)[0]!.row;
    expect(cellAt(w.buf, 21, row).role).toBe(Role.architecture);
    // A large creature next to a small one: no outline cell on either creature.
    render(w, [{ ...at(w, 20, distForRows(w, FOOTPRINT_LETTER_ROWS + 1)), ent: 1 }, { ...at(w, 23, FAR), ent: 2 }]);
    const owned = new Set(creatureCells(w.buf).map((c) => `${c.col},${c.row}`));
    for (const o of outlines(w.buf)) expect(owned.has(`${o.col},${o.row}`)).toBe(false);
  });

  it('a frame never reads last frame’s claims: a creature gone from a cell does not block an outline there', () => {
    // Frame 1 has creatures at columns 20 and 22, so column 21 is between them.
    // Frame 2 has only the one at 20: its east neighbour (21) gets an outline,
    // as in a fresh pass. The claim buffer still holds frame 1's roles in the
    // cells frame 2 did not claim; reading them would keep 21 blank of outline.
    const fresh = world();
    const one = [{ ...at(fresh, 20, FAR), ent: 1 }];
    const want = cells(render(fresh, one));
    expect(outlines(fresh.buf).some((o) => o.col === 21)).toBe(true);
    const w = world();
    render(w, [...one, { ...at(w, 22, FAR), ent: 2 }]);
    expect(cellAt(w.buf, 21, letters(w.buf)[0]!.row).role).toBe(Role.architecture);
    expect(cells(render(w, one))).toEqual(want);
  });

  it('the composite: claimed texels over the surface result, Flag.actor on actor cells only, entity and depth planes; everything else untouched', () => {
    const w = world();
    const empty = cells(render(w, []));
    const specs = [{ ...at(w, 20, FAR), ent: 7 }, { ...at(w, 10, distForRows(w, FOOTPRINT_LETTER_ROWS + 1)), ent: 9, alert: AlertState.alerted }];
    const full = cells(render(w, specs));
    const dist = (s: { x: number; y: number }): number => Math.sqrt((s.x - EYE.x) ** 2 + (s.y - EYE.y) ** 2);
    for (let k = 0; k < full.length; k++) {
      const a = full[k]!;
      const b = empty[k]!;
      if (a.role === Role.creatureLetter || a.role === Role.creatureBody) {
        expect(a.flags & Flag.actor).toBe(Flag.actor);
        expect(overlayWins(a.flags, a.role, Role.weapon)).toBe(false);
        // The aim mark beats a body, never a letter.
        expect(overlayWins(a.flags, a.role, Role.aim)).toBe(a.role === Role.creatureBody);
        const s = a.ent === 7 ? specs[0]! : specs[1]!;
        expect([7, 9]).toContain(a.ent);
        expect(a.depth).toBe(Math.round(dist(s) * 256));
      } else if (a.role === Role.outline) {
        expect(a.flags & Flag.actor).toBe(0);
        expect(overlayWins(a.flags, a.role, Role.weapon)).toBe(true);
        expect(overlayWins(a.flags, a.role, Role.aim)).toBe(true);
        expect(a.ent).toBe(0);
        expect(a.depth).toBe(DEPTH_FAR);
      } else {
        expect(a).toEqual(b);
        expect(a.ent).toBe(0);
        expect(a.depth).toBe(DEPTH_FAR);
      }
    }
    expect(findR3Violation(w.buf)).toBeNull();
    // The next frame without actors clears the planes again.
    expect(cells(render(w, []))).toEqual(empty);
  });
});

// The allocation-free frame path (tools/alloc-check.ts): the pass's per-entity
// arrays are sized once, for the views the Session draws, never grown in a frame.
describe('the actor pass: sized for its views', () => {
  it('createTypesetter sizes the letters, the approach and pickup-form latches and the size latch for the given view capacities', () => {
    const big = MAX_ACTORS + 37;
    const c = createCaster(createProjection(N, ROWS, FOV));
    const ts = createTypesetter(c, { actors: big, projectiles: MAX_PROJECTILES, pickups: big });
    expect(ts.actors.lEnt.length).toBeGreaterThanOrEqual(big);
    expect(ts.actors.sEnt.length).toBeGreaterThanOrEqual(big);
    expect(ts.actors.pickupForm.ent.length).toBeGreaterThanOrEqual(big);
    expect(ts.actors.pickupForm.nextEnt.length).toBeGreaterThanOrEqual(big);
    expect(ts.actors.approach.ent.length).toBeGreaterThanOrEqual(MAX_PROJECTILES);
    expect(ts.actors.size.ent.length).toBeGreaterThanOrEqual(big);
    expect(ts.actors.size.nextEnt.length).toBeGreaterThanOrEqual(big);
  });
});
