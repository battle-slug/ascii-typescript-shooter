// The shot trace and impact marks on screen (typeset/shots.ts; the user's "the
// trace of player's shot should also be shown every time the player shoots"):
// every shot of the four firing replays, at the 60 Hz tier (a typeset a
// tick, through Session tick()) and at 30 Hz (2 ticks a typeset, through the
// batch path) at both phases, on a replay's header layout or another layout.
// A cell counts as shown only where it wins the layer composite (overlayWins):
// every scene actor shows through it. And none shows under the map in the
// lower-right corner (render/map-plate.ts, at the user's request, before Stage
// 2): the sink draws its plate over every overlay texel of its square
// (Session.map's rect; only a scene cell's warning or projectile head shows
// through it, render/map-pierce.ts), so the shot marks there are hidden, and
// counted (`covered`). A bare sim and a shot record stepped
// beside the Session give each shot's tick, kind and end point, and each
// frame's pose and the player's shells; end points are projected here with
// Math.atan2 (about the view's centre), not with the actor pass's projection.
//
// The cells the overlay keeps from every shot mark (but a rifle trace's first
// cell, the muzzle cell) are found here independently of the pass: the weapon
// art's texels, the muzzle cell while the art is drawn (the art's top in
// column cols >> 1) and the aim mark's two cells. A hit's impact moves off
// those and off the scene's actors, to the nearest free columns beside them.
// On a grid of 10 rows or fewer the tiny art and the aim row leave a shell's
// streak no free cell as it nears the aim point, so there a flight frame may
// show the shell's own `*` head instead (a scene actor, which wins over every
// overlay cell); taller grids must show a streak cell on every flight frame.
//
// Shared: Node and the browser projects run it (tests/determinism/
// replays.shared.test.ts at each replay's header layout, onscreen.shared.test.ts
// at the others).

import { expect } from 'vitest';
import { cellIndex, FLAGS, GLYPH, overlayIndex, overlayWins, ROLE, TEXEL_BYTES } from '../../src/core/cells/buffer.ts';
import { Flag, Role } from '../../src/core/cells/roles.ts';
import { fovFor } from '../../src/core/layout/solve.ts';
import { parseLevel } from '../../src/core/level/format.ts';
import { createProjection } from '../../src/core/render/projection.ts';
import { createShotRecord, IMPACT_TICKS, recordShots, RecordKind, SHOT_RING, TRACE_TICKS } from '../../src/core/render/shot-record.ts';
import { expandReplay, type Replay } from '../../src/core/replay/format.ts';
import { sessionForReplay, type RunOptions } from '../../src/core/replay/run.ts';
import { projectileId } from '../../src/core/sim/actors.ts';
import { createSim, simHash, stepSim } from '../../src/core/sim/state.ts';
import { EYE_HEIGHT, MAX_RANGE, PLAYER_RADIUS, RIFLE_PERIOD_TICKS } from '../../src/core/tuning.ts';
import { aimMarkCells } from '../../src/core/typeset/aim.ts';
import { level, replay as readReplay } from './shared.ts';

/** The replays that fire: the rifle in all four, the launcher in the dry run and weapon-switch. */
export const FIRING = ['crowd-alert', 'dry-run', 'stress-arena', 'weapon-switch'] as const;
/** The launcher's shots per replay that fires it. */
const SHELLS: Readonly<Record<string, number>> = { 'dry-run': 9, 'weapon-switch': 2 };
export const CADENCES = [
  { label: '60 Hz', every: 1, phase: 0 },
  { label: '30 Hz, the typesets on even ticks', every: 2, phase: 0 },
  { label: '30 Hz, the typesets on odd ticks', every: 2, phase: 1 },
] as const;
/** At most this many rows, a flight frame may show the shell's head instead of a streak cell (the tiny art and the aim row leave none free). */
export const SHORT_GRID_ROWS = 10;

const TRACE_GLYPH = "'".charCodeAt(0) - 0x20;
const IMPACT_TOP_GLYPH = ':'.charCodeAt(0) - 0x20;
const IMPACT_GLYPH = '"'.charCodeAt(0) - 0x20;
const isShotRole = (role: number): boolean => role === Role.shotTrace || role === Role.shotImpact;

/** Every cell a segment touches, sampled finely (a superset of the pass's half-cell samples). */
function segmentCells(x0: number, y0: number, x1: number, y1: number): [number, number][] {
  const n = Math.ceil(64 * Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))) + 1;
  const out: [number, number][] = [];
  let last = '';
  for (let s = 0; s <= n; s++) {
    const c = Math.floor(x0 + ((x1 - x0) * s) / n);
    const r = Math.floor(y0 + ((y1 - y0) * s) / n);
    const k = `${c},${r}`;
    if (k !== last) out.push([c, r]);
    last = k;
  }
  return out;
}

/** The cells an exact edge may fall either side of: floor(v), and its neighbour when v is within 1e-5 of it. */
const floors = (v: number): number[] => [...new Set([Math.floor(v - 1e-5), Math.floor(v + 1e-5)])];

export interface OnScreen {
  readonly cols: number;
  readonly rows: number;
  rifle: number;
  launcher: number;
  /** Per rifle shot (its tick): typesets at ages 0..TRACE_TICKS − 1, and of those, the ones whose muzzle cell held its trace. */
  readonly ageTypesets: Map<number, number>;
  readonly traced: Map<number, number>;
  /** Impact cells checked at their end point's projection (or beside a body), streak frames checked, heads met. */
  impactCells: number;
  streakFrames: number;
  heads: number;
  /** Flight frames that showed the shell's head but no streak cell (allowed only up to SHORT_GRID_ROWS rows). */
  headOnly: number;
  /** Rifle shot typesets at ages 0..TRACE_TICKS − 1 where no trace cell showed, only an impact cell. */
  impactOnly: number;
  /** Rifle shot typesets at ages 0..TRACE_TICKS − 1 whose muzzle cell held the trace with the fist in hand (weapon 3). */
  withFist: number;
  /** Shot cells (a trace's or an impact's) the overlay held under the map's square, summed over the frames: the map hides them. */
  covered: number;
  readonly failures: string[];
}

/**
 * Runs `name` at `layout` (its header's by default) at a cadence, checking every frame; the counts and up to 20
 * failures. `stream`, when given, is run in place of the committed replay `name` (on its header's level and seed).
 */
export function onScreen(name: string, every: number, phase: number, layout?: RunOptions['layout'], stream?: Replay): OnScreen {
  const rp = stream ?? readReplay(name);
  const text = level(rp.header.level);
  const s = sessionForReplay(rp, text, { name, ...(layout === undefined ? {} : { layout }) });
  const lv = parseLevel(text);
  if (!lv.ok) throw new Error(lv.reason);
  const sim = createSim(lv.level, rp.header.seed);
  const rec = createShotRecord();
  const { cols, rows } = s.layout;
  const proj = createProjection(cols, rows, fovFor(s.layout));
  const M = proj.M;
  const intents = expandReplay(rp);
  const marks = new Set(aimMarkCells(cols, rows).map(([c, r]) => `${c},${r}`));
  const out: OnScreen = { cols, rows, rifle: 0, launcher: 0, ageTypesets: new Map(), traced: new Map(), impactCells: 0, streakFrames: 0, heads: 0, headOnly: 0, impactOnly: 0, withFist: 0, covered: 0, failures: [] };
  const fail = (m: string): void => {
    if (out.failures.length < 20) out.failures.push(m);
  };
  let i = 0;
  while (i < intents.length) {
    const n = every === 1 ? 1 : i === 0 && phase === 1 ? 1 : 2;
    const batch = intents.slice(i, i + n);
    for (const x of batch) {
      stepSim(sim, x);
      const head = rec.head;
      recordShots(rec, sim);
      if (rec.head !== head) {
        if (rec.kind[head] === RecordKind.launch) out.launcher++;
        else out.rifle++;
      }
    }
    if (every === 1) s.step(batch[0]!, { render: 'every' });
    else s.step(batch, { render: 'last' });
    i += batch.length;
    const T = s.tick;
    const cv = s.frame('cells');
    const ov = s.overlay.gpu;
    const { stride, col0, frac } = cv.meta;
    const b = sim.player.body;
    const pose = { x: b.x, y: b.y, eyeZ: (b.z + EYE_HEIGHT) / 16 };
    if (cols < 40) throw new Error('these checks need the weapon art');
    // The muzzle row: the art's footprint top, read in the barrel's other column (the trace covers the muzzle cell).
    let m = rows;
    for (let r = 0; r < rows && m === rows; r++) if (ov[overlayIndex(cols, (cols >> 1) - 1, r) * TEXEL_BYTES + ROLE] === Role.weapon) m = r;
    const ovAt = (c: number, r: number): { role: number; glyph: number } => {
      const o = overlayIndex(cols, c, r) * TEXEL_BYTES;
      return { role: ov[o + ROLE]!, glyph: ov[o + GLYPH]! };
    };
    const inGrid = (c: number, r: number): boolean => c >= 0 && c < cols && r >= 0 && r < rows;
    const actorAt = (c: number, r: number): boolean => inGrid(c, r) && (cv.gpu[cellIndex(stride, c, r) * TEXEL_BYTES + FLAGS]! & Flag.actor) !== 0;
    /** A cell the overlay keeps from every shot mark but a rifle trace's first cell: the art, the muzzle cell while the art is drawn, the aim mark. */
    const kept = (c: number, r: number): boolean => inGrid(c, r) && (ovAt(c, r).role === Role.weapon || (m < rows && c === cols >> 1 && r === m) || marks.has(`${c},${r}`));
    /** A cell a hit's impact moves off: a scene actor holds it, or the overlay keeps it. */
    const blocked = (c: number, r: number): boolean => actorAt(c, r) || kept(c, r);
    // The map's square, flush with the grid's lower-right corner (none while its h is 0): its plate covers every
    // overlay texel there.
    const sq = s.map.rect;
    const underMap = (c: number, r: number): boolean => sq.h > 0 && c >= sq.c0 && r >= sq.r0;
    for (let r = sq.r0; sq.h > 0 && r < rows; r++) for (let c = sq.c0; c < cols; c++) if (isShotRole(ovAt(c, r).role)) out.covered++;
    /** A shot cell the composite shows at (c, r): it wins the layer composite, and the map does not cover it. */
    const shown = (c: number, r: number): boolean => {
      if (!inGrid(c, r) || underMap(c, r)) return false;
      const t = ovAt(c, r);
      const o = cellIndex(stride, c, r) * TEXEL_BYTES;
      return isShotRole(t.role) && overlayWins(cv.gpu[o + FLAGS]!, cv.gpu[o + ROLE]!, t.role);
    };
    /** A world point's overlay position this frame (its bearing about the view's centre, in (−M/2, M/2]) and distance. */
    const screen = (x: number, y: number, z: number): [number, number, number] => {
      const a = Math.atan2(y - pose.y, x - pose.x);
      const col = (((a / proj.dtheta - col0) % M) + M) % M;
      let off = (((col - frac / 256 - cols / 2) % M) + M) % M;
      if (off > M / 2) off -= M;
      const d = Math.hypot(x - pose.x, y - pose.y);
      return [cols / 2 + off, (proj.horizon - (proj.Fs * (z - pose.eyeZ)) / d) / 4, d];
    };
    /**
     * An impact's cells this frame, `:` then `"`, for each way an exact edge may fall; a hit's moved, when either cell is
     * blocked, to the nearest columns where neither is (left first, within 1..cols − 2). Null beyond MAX_RANGE.
     */
    const impactAt = (x: number, y: number, z: number, hit: boolean): [number, number][][] | null => {
      const [x1, y1, d] = screen(x, y, z);
      if (!(d <= MAX_RANGE) || !(d > PLAYER_RADIUS)) return null;
      const ways: [number, number][][] = [];
      for (const er of floors(y1)) {
        for (let ec of floors(x1)) {
          if (hit && (blocked(ec, er - 1) || blocked(ec, er))) {
            let found = ec;
            for (let dc = 1; dc < cols && found === ec; dc++) {
              for (const cc of [ec - dc, ec + dc]) if (found === ec && cc >= 1 && cc <= cols - 2 && !blocked(cc, er - 1) && !blocked(cc, er)) found = cc;
            }
            ec = found;
          }
          ways.push([[ec, er - 1], [ec, er]]);
        }
      }
      return ways;
    };
    // While the art is drawn its muzzle cell holds the art or a rifle trace's first cell, never another shot mark.
    if (m < rows) {
      const t = ovAt(cols >> 1, m);
      if (t.role !== Role.weapon && !(t.role === Role.shotTrace && t.glyph === TRACE_GLYPH)) fail(`${name} at ${T}: the muzzle cell (${cols >> 1}, ${m}) holds role ${t.role}, glyph ${t.glyph}`);
    }
    for (let k = 0; k < SHOT_RING; k++) {
      const kind = rec.kind[k]!;
      if (kind === RecordKind.empty) continue;
      const tick = rec.tick[k]!;
      const ex = rec.at[6 * k + 3]!;
      const ey = rec.at[6 * k + 4]!;
      const ez = rec.at[6 * k + 5]!;
      const age = T - tick;
      const what = `${name} at ${T}: the shot of ${tick}`;
      if (kind === RecordKind.hit || kind === RecordKind.wall || kind === RecordKind.far) {
        if (age >= 0 && age < TRACE_TICKS) {
          out.ageTypesets.set(tick, (out.ageTypesets.get(tick) ?? 0) + 1);
          const mt = ovAt(cols >> 1, m);
          if (mt.role === Role.shotTrace && mt.glyph === TRACE_GLYPH) {
            out.traced.set(tick, (out.traced.get(tick) ?? 0) + 1);
            if (sim.act.weapon === 3) out.withFist++;
          }
          else fail(`${what}, age ${age}: its muzzle cell (${cols >> 1}, ${m}) holds role ${mt.role}`);
          // Shown: a cell on its segment, or (a hit or a wall) one of its impact cells, wins the composite.
          const [x1, y1] = screen(ex, ey, ez);
          const traceShown = segmentCells(cols / 2, m, x1, y1).some(([c, r]) => shown(c, r));
          const impactShown = !traceShown && kind !== RecordKind.far && (impactAt(ex, ey, ez, kind === RecordKind.hit) ?? []).some((w) => w.some(([c, r]) => shown(c, r)));
          if (impactShown) out.impactOnly++;
          if (!traceShown && !impactShown) fail(`${what}, age ${age}: no cell of its trace or impact shows`);
        } else if (age >= TRACE_TICKS && age < RIFLE_PERIOD_TICKS && ovAt(cols >> 1, m).role !== Role.weapon) {
          fail(`${what}, age ${age}: the muzzle cell is not the art's after the trace`);
        }
      }
      // Its impact, on every frame of its life: at its end point's projection this frame, or for a hit beside what blocks it.
      const from = kind === RecordKind.burst ? rec.end[k]! : tick;
      if ((kind === RecordKind.hit || kind === RecordKind.wall || kind === RecordKind.burst) && T - from >= 0 && T - from < IMPACT_TICKS) {
        const ways = impactAt(ex, ey, ez, kind === RecordKind.hit);
        if (ways === null) continue;
        let checked = 0;
        const ok = ways.some((w) => {
          checked = 0;
          return w.every(([c, r], j) => {
            if (r < 0 || r >= rows || c < 1 || c > cols - 2) return true;
            // The overlay keeps its own cells (the art, the muzzle cell, the aim mark): no impact lands there.
            if (kept(c, r)) return true;
            checked++;
            const t = ovAt(c, r);
            return t.role === Role.shotImpact && (t.glyph === (j === 0 ? IMPACT_TOP_GLYPH : IMPACT_GLYPH) || t.glyph === IMPACT_TOP_GLYPH || t.glyph === IMPACT_GLYPH);
          });
        });
        if (ok) out.impactCells += checked;
        else fail(`${what} (kind ${kind}), impact age ${T - from}: not at its end point's cells ${JSON.stringify(ways)}`);
      }
    }
    // The player's shells: a streak cell shows (on a short grid, the shell's head may show instead), and the streak reaches the head's cell.
    const a = sim.act;
    for (let k = 0; k < a.pAlive.length; k++) {
      if (a.pAlive[k] !== 1 || a.pFromPlayer[k] !== 1) continue;
      const [x1, y1, d] = screen(a.pX[k]!, a.pY[k]!, a.pZ[k]! / 16);
      if (!(d <= MAX_RANGE) || !(d > PLAYER_RADIUS)) continue;
      out.streakFrames++;
      const ent = projectileId(a, k);
      const headCells: [number, number][] = [];
      for (let r = 0; r < rows; r++) {
        for (let c = -1; c <= cols; c++) {
          const i2 = cellIndex(stride, c, r);
          if (cv.entity[i2] === ent && cv.gpu[i2 * TEXEL_BYTES + ROLE] === Role.projectileHead) headCells.push([c, r]);
        }
      }
      if (!segmentCells(cols / 2, m, x1, y1).some(([c, r]) => shown(c, r) && ovAt(c, r).role === Role.shotTrace)) {
        const headShown = headCells.some(([c, r]) => inGrid(c, r));
        if (rows > SHORT_GRID_ROWS) fail(`${name} at ${T}: shell ${k} shows no streak cell${headShown ? ' (its head shows)' : ''}`);
        else if (!headShown) fail(`${name} at ${T}: shell ${k} shows neither a streak cell nor its head`);
        else out.headOnly++;
      }
      for (const [c, r] of headCells) {
        // The streak ends in the head's overlay cell: the scene's column, or the one left of it under a pan.
        const ends = [c - 1, c].filter((cc) => cc >= 1 && cc <= cols - 2);
        if (ends.length === 0) continue;
        out.heads++;
        // There it is the streak's own (or another shot mark's), or a cell the overlay keeps from it.
        if (!ends.some((cc) => isShotRole(ovAt(cc, r).role) || kept(cc, r))) fail(`${name} at ${T}: shell ${k}'s streak does not reach its head at (${c}, ${r})`);
      }
    }
    // The aim mark on every frame: the shots never take its cells.
    for (const [c, r] of aimMarkCells(cols, rows)) if (ovAt(c, r).role !== Role.aim) fail(`${name} at ${T}: the aim mark's cell (${c}, ${r}) holds role ${ovAt(c, r).role}`);
    if (T % 97 === 0 && s.simHash() !== simHash(sim)) throw new Error(`${name}: the bare sim left the Session at ${T}`);
  }
  return out;
}

/**
 * The on-screen checks of one run: no failure, every rifle trace in exactly TRACE_TICKS typesets a tick apart (2 at the
 * 2-tick cadence) with its muzzle cell each time, impacts checked, and the launcher's shots and their flight (the dry
 * run's nine, weapon-switch's two; none in the other replays).
 */
export function expectOnScreen(name: string, every: number, phase: number, layout?: RunOptions['layout']): OnScreen {
  const r = onScreen(name, every, phase, layout);
  expect(r.failures).toEqual([]);
  expect(r.rifle).toBeGreaterThan(0);
  expect(r.launcher).toBe(SHELLS[name] ?? 0);
  // A trace is in exactly TRACE_TICKS typesets a tick apart, and in exactly 2 at the 2-tick cadence.
  expect(r.ageTypesets.size).toBe(r.rifle);
  for (const [tick, n] of r.ageTypesets) {
    expect(n, `the shot of ${tick}`).toBe(every === 1 ? TRACE_TICKS : TRACE_TICKS / 2);
    expect(r.traced.get(tick), `the shot of ${tick}`).toBe(n);
  }
  expect(r.impactCells).toBeGreaterThan(r.rifle);
  if (name in SHELLS) {
    expect(r.streakFrames).toBeGreaterThan(every === 1 ? 40 : 20);
    expect(r.heads).toBeGreaterThan(0);
  }
  if (r.rows > SHORT_GRID_ROWS) expect(r.headOnly, 'a streak cell on every flight frame').toBe(0);
  return r;
}
