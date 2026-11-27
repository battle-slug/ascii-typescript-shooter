// The bakeoff scene and its harness (task 0.3; docs/testing/device-protocol.md
// "Setup"): levels/bakeoff.txt holds 3 fixed views (alone, brick and tone
// flankers) with letter slots 12 cells ahead at 0°, ±2° and ±4°;
// src/core/trial/bakeoff.ts shows one glyph at a time through the Session's
// probe (a dev-only typesetter input), reveals the view for
// BAKEOFF_REVEAL_TICKS and then blanks it, and keeps the trial log.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { cellIndex, FG, GLYPH, ROLE, TEXEL_BYTES, type CellView } from '../../src/core/cells/buffer.ts';
import { Role } from '../../src/core/cells/roles.ts';
import { createSession } from '../../src/core/dev-formats.ts';
import { parseLevel, type Level } from '../../src/core/level/format.ts';
import { createProbeView, Mat } from '../../src/core/render/contracts.ts';
import type { Session } from '../../src/core/session.ts';
import { IDLE_INTENT } from '../../src/core/sim/input.ts';
import { BAKEOFF_DISTANCE, BAKEOFF_REVEAL_TICKS, bakeoffViews, createBakeoff, probeRoleFor, slotOf, TRIAL_LOG_FORMAT, type Bakeoff } from '../../src/core/trial/bakeoff.ts';
import { DEFAULT_TRIAL_SEED, ECCENTRICITIES, FLANKERS, generateTrials, RESERVED_PAIRS, type Trial } from '../../src/core/trial/trials.ts';
import { MAX_RANGE } from '../../src/core/tuning.ts';
import { findR3Violation } from '../../src/core/typeset/classes.ts';

const TEXT = readFileSync(fileURLToPath(new URL('../../levels/bakeoff.txt', import.meta.url)), 'utf8');
const TS_TEXT = readFileSync(fileURLToPath(new URL('../../levels/typesetter-test.txt', import.meta.url)), 'utf8');
function load(text: string): Level {
  const r = parseLevel(text);
  if (!r.ok) throw new Error(`${r.line}:${r.col}: ${r.reason}`);
  return r.level;
}
const LV = load(TEXT);
const G = LV.grid;
const open = (x: number, y: number): boolean => G.ceilH[y * G.w + x]! > G.floorH[y * G.w + x]!;
const LAYOUTS = ['iphone11-portrait', 'motog7play-portrait', 'pixel4a-portrait'] as const;
const SPACE = 0;
const glyphOf = (ch: string): number => ch.charCodeAt(0) - 0x20;

interface Rig {
  readonly b: Bakeoff;
  readonly s: Session;
}
function rig(layout: string = LAYOUTS[0], seed: number = DEFAULT_TRIAL_SEED): Rig {
  const b = createBakeoff(TEXT, { seed, font: 'spleen-6x12', layout });
  const s = createSession({ level: TEXT, seed: 0, layout, probe: b.probe });
  return { b, s };
}
/** One tick with the harness's intent (it turns to the selected view), one typeset. */
const tick = (r: Rig): void => r.s.step(r.b.intent(), { render: 'every' });

const texel = (v: CellView, col: number, row: number, k: number): number => v.gpu[cellIndex(v.meta.stride, col, row) * TEXEL_BYTES + k] ?? 0;
interface At {
  readonly col: number;
  readonly row: number;
}
/** The visible cells holding glyph `ch` in role `role`. */
function find(v: CellView, ch: string, role: number): At[] {
  const out: At[] = [];
  for (let row = 0; row < v.meta.rows; row++) for (let col = 0; col < v.meta.cols; col++) if (texel(v, col, row, GLYPH) === glyphOf(ch) && texel(v, col, row, ROLE) === role) out.push({ col, row });
  return out;
}
/** Visible cells that are not empty space. */
function inked(v: CellView): number {
  let n = 0;
  for (let row = 0; row < v.meta.rows; row++) for (let col = 0; col < v.meta.cols; col++) if (texel(v, col, row, ROLE) !== Role.empty || texel(v, col, row, GLYPH) !== SPACE) n++;
  return n;
}
/** The reticle: `>` and `<` above and below the 0° slot; its centre cell is the 0° slot's. */
function reticle(v: CellView): At {
  const right = find(v, '>', Role.marker);
  const left = find(v, '<', Role.marker);
  expect(right).toHaveLength(2);
  expect(left).toHaveLength(2);
  expect(right[0]!.col + 2).toBe(left[0]!.col);
  expect(right[1]!.row - right[0]!.row).toBe(4);
  return { col: right[0]!.col + 1, row: right[0]!.row + 2 };
}

describe('levels/bakeoff.txt', () => {
  it('has 3 views sharing the player start, facing alone, brick and tone flankers', () => {
    const views = bakeoffViews(LV);
    expect(views.map((v) => v.flanker)).toEqual([...FLANKERS]);
    const player = LV.things.find((t) => t.kind === 'player')!;
    for (const v of views) expect([v.x, v.y]).toEqual([player.x, player.y]);
    expect(new Set(views.map((v) => v.deg)).size).toBe(3);
  });

  it(`its letter things mark the slots: ${BAKEOFF_DISTANCE} cells ahead at 0°, ±2° and ±4° of each view`, () => {
    const letters = LV.things.filter((t) => t.kind === 'letter');
    expect(letters).toHaveLength(15);
    for (const v of bakeoffViews(LV)) {
      const rad = (v.deg * Math.PI) / 180;
      for (const e of ECCENTRICITIES) {
        const p = slotOf(v, e);
        const dx = p.x - v.x;
        const dy = p.y - v.y;
        const along = dx * Math.cos(rad) + dy * Math.sin(rad);
        const across = -dx * Math.sin(rad) + dy * Math.cos(rad);
        expect(along).toBeCloseTo(BAKEOFF_DISTANCE, 9);
        expect((Math.atan2(across, along) * 180) / Math.PI).toBeCloseTo(e, 9);
        expect(letters.some((l) => Math.abs(l.x - p.x) < 0.001 && Math.abs(l.y - p.y) < 0.001), `${v.flanker} ${e}°`).toBe(true);
      }
    }
  });

  it('behind the slots: an unlit open floor past MAX_RANGE (alone), a brick wall, a tone wall, 1.5 cells back', () => {
    for (const v of bakeoffViews(LV)) {
      const rad = (v.deg * Math.PI) / 180;
      const c = slotOf(v, 0);
      const at = (k: number): [number, number] => [Math.floor(c.x + Math.cos(rad) * k), Math.floor(c.y + Math.sin(rad) * k)];
      const light = (k: number): number => G.staticLight[at(k)[1] * G.w + at(k)[0]]!;
      expect(open(...at(1.4)), v.flanker).toBe(true);
      expect(light(0), v.flanker).toBeGreaterThan(0);
      if (v.flanker === 'alone') {
        for (let k = 0; k <= MAX_RANGE; k++) expect(open(...at(k)), `alone +${k}`).toBe(true);
        for (let k = 1.6; k <= MAX_RANGE; k++) expect(light(k), `alone +${k}`).toBe(0);
      } else {
        const [x, y] = at(1.6);
        expect(open(x, y), v.flanker).toBe(false);
        expect(G.wallMat[y * G.w + x]).toBe(v.flanker === 'brick' ? Mat.brick : Mat.tone);
      }
    }
  });

  it('the typesetter-test level is unchanged by the harness: its bakeoff scene stays, the harness never reads it', () => {
    expect(load(TS_TEXT).scenes.some((s) => s.name === 'bakeoff')).toBe(true);
    expect(LV.id).toBe('bakeoff');
  });
});

describe('the probe: one glyph at a slot', () => {
  it('shows a given letter and case at a given bearing and flanker, outlined, R3 clean (every layout)', () => {
    for (const layout of LAYOUTS) {
      const r = rig(layout);
      for (const [glyph, ecc, flanker] of [['K', 4, 'tone'], ['k', -2, 'brick'], ['q', 0, 'alone'], ['Y', -4, 'alone']] as const) {
        r.b.show({ glyph, ecc, flanker });
        r.b.reveal(r.s.tick);
        tick(r);
        const v = r.s.frame('cells');
        expect(findR3Violation(v, r.s.overlay), `${layout} ${glyph}`).toBeNull();
        const hit = find(v, glyph, Role.creatureLetter);
        expect(hit, `${layout} ${glyph} ${ecc}° ${flanker}`).toHaveLength(1);
        const at = hit[0]!;
        const c = reticle(v);
        expect(at.row).toBe(c.row);
        // At the reticle's column for 0°; to its right for a positive bearing, left for a negative one.
        expect(Math.sign(at.col - c.col), `${layout} ${glyph} ${ecc}°`).toBe(Math.sign(ecc));
        // The 1-cell outline: blank cells on the N, S, E and W neighbours.
        for (const [dc, dr] of [[0, -1], [0, 1], [1, 0], [-1, 0]] as const) expect(texel(v, at.col + dc, at.row + dr, ROLE), `${glyph} outline ${dc},${dr}`).toBe(Role.outline);
        // The flankers, beyond the outline: wall ink (brick, tone), or nothing but far floor (alone).
        for (const dc of [-2, 2]) {
          const role = texel(v, at.col + dc, at.row, ROLE);
          const g = texel(v, at.col + dc, at.row, GLYPH);
          if (flanker === 'alone') expect(role === Role.empty || g === SPACE, `${layout} ${glyph} alone ${dc}`).toBe(true);
          else expect(role === Role.architecture && g !== SPACE, `${layout} ${glyph} ${flanker} ${dc}`).toBe(true);
        }
      }
    }
  });

  it('every trial of the default seed shows its glyph once, at its eccentricity, in a role that may draw it', () => {
    for (const layout of LAYOUTS) {
      const r = rig(layout);
      /** Column offsets from the reticle, by view and eccentricity. */
      const cols = new Map<string, Set<number>>();
      for (const t of r.b.trials) {
        r.b.select(t.n - 1);
        r.b.reveal(r.s.tick);
        tick(r);
        const v = r.s.frame('cells');
        expect(findR3Violation(v, r.s.overlay), `${layout} trial ${t.n}`).toBeNull();
        const hit = find(v, t.glyph, probeRoleFor(t.glyph));
        expect(hit, `${layout} trial ${t.n} '${t.glyph}'`).toHaveLength(1);
        const c = reticle(v);
        expect(hit[0]!.row).toBe(c.row);
        const key = `${t.flanker} ${t.ecc}`;
        cols.set(key, (cols.get(key) ?? new Set()).add(hit[0]!.col - c.col));
      }
      // Within a view, each eccentricity lands in one column, 0 at 0°, in bearing order.
      for (const f of FLANKERS) {
        const seen = ECCENTRICITIES.filter((e) => cols.has(`${f} ${e}`)).map((e) => [e, [...cols.get(`${f} ${e}`)!]] as const);
        for (const [e, o] of seen) {
          expect(o, `${layout} ${f} ${e}°`).toHaveLength(1);
          expect(Math.sign(o[0]!), `${layout} ${f} ${e}°`).toBe(Math.sign(e));
        }
        for (let k = 1; k < seen.length; k++) expect(seen[k]![1][0]!, `${layout} ${f}`).toBeGreaterThan(seen[k - 1]![1][0]!);
      }
    }
  });

  it('a reserved glyph and its look-alike draw in the same colour, so only the shape tells them apart', () => {
    const r = rig();
    for (const [a, b] of RESERVED_PAIRS) {
      const fg: number[] = [];
      for (const ch of [a, b]) {
        r.b.show({ glyph: ch, ecc: 0, flanker: 'alone' });
        r.b.reveal(r.s.tick);
        tick(r);
        const v = r.s.frame('cells');
        const at = find(v, ch, probeRoleFor(ch))[0]!;
        fg.push(texel(v, at.col, at.row, FG));
      }
      expect(fg[0], `${a} ${b}`).toBe(fg[1]);
    }
  });

  it('refuses a glyph that is not a candidate letter or a pair glyph, and a bad bearing or flanker', () => {
    const { b } = rig();
    expect(() => b.show({ glyph: 'w', ecc: 0, flanker: 'alone' })).toThrow(RangeError);
    expect(() => b.show({ glyph: '?', ecc: 0, flanker: 'alone' })).toThrow(RangeError);
    expect(() => b.show({ glyph: 'k', ecc: 3 as never, flanker: 'alone' })).toThrow(RangeError);
    expect(() => b.show({ glyph: 'k', ecc: 0, flanker: 'grass' as never })).toThrow(RangeError);
    expect(() => b.select(40)).toThrow(RangeError);
  });
});

describe('a Session without probes', () => {
  it('draws exactly the same scene: an empty probe view changes no scene texel, entity or depth; the bakeoff hides only the weapon, the aim mark and the map', () => {
    const a = createSession({ level: TS_TEXT, seed: 42, layout: 'pixel4a-portrait' });
    const b = createSession({ level: TS_TEXT, seed: 42, layout: 'pixel4a-portrait', probe: createProbeView(4) });
    for (let i = 0; i < 30; i++) {
      a.step({ ...IDLE_INTENT, move: 1, turnBam: 9_000_000 });
      b.step({ ...IDLE_INTENT, move: 1, turnBam: 9_000_000 });
    }
    const sa = a.frame('cells');
    const sb = b.frame('cells');
    expect(Buffer.from(sb.gpu).equals(Buffer.from(sa.gpu))).toBe(true);
    expect(Buffer.from(sb.entity.buffer).equals(Buffer.from(sa.entity.buffer))).toBe(true);
    expect(Buffer.from(sb.depth.buffer).equals(Buffer.from(sa.depth.buffer))).toBe(true);
    expect({ ...b.planeHashes(), glyph: 0, fg: 0, semantic: 0, map: 0 }).toEqual({ ...a.planeHashes(), glyph: 0, fg: 0, semantic: 0, map: 0 });
    // No map with a probe view (render/map-plate.ts mapRect is given no weapon there).
    expect([a.map.plate.size > 0, b.map.plate.size]).toEqual([true, 0]);
    // The overlays differ by the weapon and the aim mark alone (the bakeoff's own reticle stands in for the mark).
    const roles = (ov: typeof a.overlay): Set<number> => new Set(Array.from({ length: ov.cols * ov.rows }, (_, i) => ov.gpu[i * TEXEL_BYTES + ROLE]!));
    expect([Role.weapon, Role.aim].map((r) => roles(a.overlay).has(r))).toEqual([true, true]);
    expect([Role.weapon, Role.aim].map((r) => roles(b.overlay).has(r))).toEqual([false, false]);
    const strip = Uint8Array.from(a.overlay.gpu);
    for (let i = 0; i < strip.length; i += TEXEL_BYTES) if (strip[i + ROLE] === Role.weapon || strip[i + ROLE] === Role.aim) strip.fill(0, i, i + TEXEL_BYTES);
    expect(Buffer.from(b.overlay.gpu).equals(Buffer.from(strip))).toBe(true);
  });
});

describe('the reveal', () => {
  it(`shows the view for exactly BAKEOFF_REVEAL_TICKS (${BAKEOFF_REVEAL_TICKS}) ticks after the key, blank (but for the reticle) before and after`, () => {
    for (const layout of LAYOUTS) {
      const r = rig(layout);
      r.b.select(0);
      const t: Trial = r.b.trials[0]!;
      for (let i = 0; i < 5; i++) tick(r);
      const shown: boolean[] = [];
      const ink: number[] = [];
      const pressed = r.s.tick;
      r.b.reveal(pressed);
      for (let i = 0; i < 3 * BAKEOFF_REVEAL_TICKS; i++) {
        tick(r);
        const v = r.s.frame('cells');
        shown.push(find(v, t.glyph, probeRoleFor(t.glyph)).length === 1);
        ink.push(inked(v));
        reticle(v);
      }
      // Ticks pressed+1 .. pressed+BAKEOFF_REVEAL_TICKS show; the rest are blank.
      expect(shown.map((x) => (x ? 1 : 0)).join(''), layout).toBe('1'.repeat(BAKEOFF_REVEAL_TICKS) + '0'.repeat(2 * BAKEOFF_REVEAL_TICKS));
      // Negative control: a revealed frame is the whole view, a blank one is the reticle's 4 cells only.
      expect(Math.min(...ink.slice(0, BAKEOFF_REVEAL_TICKS))).toBeGreaterThan(100);
      expect(new Set(ink.slice(BAKEOFF_REVEAL_TICKS))).toEqual(new Set([4]));
    }
  });

  it('is blank before any reveal, and a new selection blanks a running reveal', () => {
    const r = rig();
    r.b.select(3);
    tick(r);
    expect(inked(r.s.frame('cells'))).toBe(4);
    r.b.reveal(r.s.tick);
    tick(r);
    expect(inked(r.s.frame('cells'))).toBeGreaterThan(100);
    r.b.select(4);
    tick(r);
    expect(inked(r.s.frame('cells'))).toBe(4);
  });

  it('turns to the selected view before the reveal shows it, and never touches anything else in the sim', () => {
    const r = rig();
    const plain = createSession({ level: TEXT, seed: 0, layout: LAYOUTS[0] });
    for (const t of r.b.trials.slice(0, 6)) {
      r.b.select(t.n - 1);
      const view = bakeoffViews(LV).find((v) => v.flanker === t.flanker)!;
      r.b.reveal(r.s.tick);
      const x = r.b.intent();
      r.s.step(x, { render: 'every' });
      plain.step(x);
      expect(r.s.state().player.yawDeg).toBeCloseTo(view.deg, 9);
      expect(r.b.intent()).toEqual(IDLE_INTENT);
      expect(r.s.simHash()).toBe(plain.simHash());
    }
  });
});

describe('the trial log', () => {
  it(`is ${TRIAL_LOG_FORMAT} JSON: each trial's number, glyph, position and font id, and its reveal ticks`, () => {
    const r = rig('iphone11-portrait', 9);
    expect(r.b.trials).toEqual(generateTrials(9));
    r.b.select(0);
    tick(r);
    r.b.reveal(r.s.tick);
    for (let i = 0; i < 20; i++) tick(r);
    r.b.next();
    r.b.reveal(r.s.tick);
    tick(r);
    r.b.reveal(r.s.tick); // a second look at trial 2
    const log = JSON.parse(r.b.logText()) as ReturnType<Bakeoff['log']>;
    expect(log).toEqual(r.b.log());
    expect(log.format).toBe(TRIAL_LOG_FORMAT);
    expect(log.seed).toBe(9);
    expect(log.font).toBe('spleen-6x12');
    expect(log.layout).toBe('iphone11-portrait');
    expect(log.revealTicks).toBe(BAKEOFF_REVEAL_TICKS);
    expect(log.trials).toHaveLength(40);
    for (const [i, e] of log.trials.entries()) {
      const t = r.b.trials[i]!;
      const slot = slotOf(bakeoffViews(LV).find((v) => v.flanker === t.flanker)!, t.ecc);
      expect(e).toEqual({ n: t.n, glyph: t.glyph, kind: t.kind, ecc: t.ecc, flanker: t.flanker, x: slot.x, y: slot.y, font: 'spleen-6x12', reveals: e.reveals });
    }
    expect(log.trials[0]!.reveals).toEqual([2]);
    expect(log.trials[1]!.reveals).toEqual([22, 23]);
    expect(log.trials.slice(2).every((e) => e.reveals.length === 0)).toBe(true);
  });
});
