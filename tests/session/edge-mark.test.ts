// The debug edge mark through the Session (plan: "Actor channel", Hitscan
// warning lifecycle). Real sim warnings from gunners behind the player: the
// mark is in the overlay from the warning's first tick (the grant tick's
// typeset) until it is cancelled or its shot lands, and the presented-frames
// invariant (every warning presented on ≥ WARN_MIN_PRESENTED frames before its
// shot, plan: "Render cadence") holds for the mark when the letter is
// off-grid, driven through pace() with a fake clock: a frame presents a warning
// by its mark, or by its reversed letter where a gunner just off the view's
// edge comes close enough that its art reaches the window, which takes its
// letter (R5: a creature on screen whenever any part of it is). Its negative
// control drops the catch-up cap and must fail.

import { describe, expect, it } from 'vitest';
import { cellIndex, FLAGS, GLYPH, overlayIndex, ROLE, TEXEL_BYTES } from '../../src/core/cells/buffer.ts';
import { Flag, Role } from '../../src/core/cells/roles.ts';
import { createSession } from '../../src/core/dev-formats.ts';
import type { Session } from '../../src/core/session.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { createLoopState, pace, type PacingTier } from '../../src/core/sim/loop.ts';
import { DT_MS, MAX_TICKS_PER_FRAME, WARN_MAX, WARN_MIN_PRESENTED, WARN_TICKS } from '../../src/core/tuning.ts';
import { edgeMarkRow } from '../../src/core/typeset/edge-mark.ts';

/** A level from a plan (floors 0, ceilings 8 on open cells) and its things. */
function levelText(plan: readonly string[], things: readonly string[]): string {
  const fill = (d: string): string[] => plan.map((r) => [...r].map((c) => (c === '#' ? '0' : d)).join(''));
  return ['#level format=v1 id=t', '[plan]', ...plan, '[floor]', ...fill('0'), '[ceil]', ...fill('8'), '[things]', ...things, ''].join('\n');
}

/** A corridor with a side opening at x = 9: the player at its mouth, a gunner behind it. */
const CORRIDOR = ['##############', '#............#', '#########.####', '#########.####', '#########.####', '##############'];

/** Facing 10° (a little right of east): the gunner due west is behind, nearer by turning right. */
const corridorSession = (): Session => createSession({ level: levelText(CORRIDOR, ['player 9.5 1.5 10', 'gunner 2.5 1.5 0']), seed: 1, layout: 'pixel4a-portrait' });

const glyph = (ch: string): number => ch.charCodeAt(0) - 0x20;

/** The edge marks in the session's overlay: [col, row, char]. */
function marks(s: Session): [number, number, string][] {
  const ov = s.overlay;
  const out: [number, number, string][] = [];
  for (let row = 0; row < ov.rows; row++) {
    for (let col = 0; col < ov.cols; col++) {
      const o = overlayIndex(ov.cols, col, row) * TEXEL_BYTES;
      if (ov.gpu[o + ROLE] !== Role.marker) continue;
      expect((ov.gpu[o + FLAGS] ?? 0) & Flag.debug).toBe(Flag.debug);
      out.push([col, row, String.fromCharCode(0x20 + ov.gpu[o + GLYPH]!)]);
    }
  }
  return out;
}

const step = (s: Session, intent: Partial<TickIntent> = {}): void => s.step({ ...IDLE_INTENT, ...intent });

describe('the edge mark of a warning from behind', () => {
  it('appears on the warning’s first tick, stays for all WARN_TICKS ticks, and goes on the shot', () => {
    const s = corridorSession();
    const cols = s.overlay.cols;
    const rows = s.overlay.rows;
    expect(marks(s)).toEqual([]);
    let first = -1;
    let shot = -1;
    for (let t = 0; t < 60 && shot < 0; t++) {
      step(s);
      const st = s.state();
      const w = st.warnings[0];
      if (w !== undefined) {
        if (first < 0) {
          first = s.tick;
          expect(w.ticks).toBe(0); // the grant tick
        }
        expect(marks(s), `tick ${s.tick}`).toEqual([[cols - 1, edgeMarkRow(rows, w.slot), '>']]);
        expect(s.frame('annotated').reverse).toEqual([]); // the letter is off-grid
      } else if (first >= 0) {
        expect(st.hits.length).toBeGreaterThan(0);
        shot = s.tick;
        expect(marks(s)).toEqual([]);
      } else expect(marks(s)).toEqual([]);
    }
    expect(first).toBeGreaterThan(0);
    expect(shot - first).toBe(WARN_TICKS);
  });

  it('goes on the tick the warning is cancelled (the player steps out of sight)', () => {
    const s = corridorSession();
    let cancelled = -1;
    let warned = false;
    for (let t = 0; t < 60 && cancelled < 0; t++) {
      step(s, { strafe: warned ? 1 : 0 }); // strafe right: south, into the side opening
      const st = s.state();
      if (st.warnings.length > 0) {
        warned = true;
        expect(marks(s)).toHaveLength(1);
      } else if (warned) {
        expect(st.hits).toEqual([]); // cancelled, not fired
        cancelled = s.tick;
        expect(marks(s)).toEqual([]);
      }
    }
    expect(cancelled).toBeGreaterThan(0);
  });

  it('the copy text carries the mark (the overlay is part of the frame) and the R3 classes allow it', () => {
    const s = corridorSession();
    for (let t = 0; t < 3; t++) step(s);
    expect(s.state().warnings).toHaveLength(1);
    const [[col, row, ch]] = marks(s) as [[number, number, string]];
    expect(s.frame('text').split('\n')[row]![col]).toBe(ch);
    expect(glyph(ch)).toBe(glyph('>'));
  });
});

// ---------------------------------------------------------------------------
// The presented-frames invariant, for marks

const WALL = '#'.repeat(14);
/** WARN_MAX + 1 gunners behind the player (it faces west, they stand east of it): warnings back to back, with a queue. */
function behindSession(): Session {
  const things = ['player 6.5 3.5 180'];
  for (let k = 0; k <= WARN_MAX; k++) things.push(`gunner ${10.5 + (k % 2)} ${1.5 + k} 180`);
  return createSession({ level: levelText([WALL, ...Array.from({ length: 5 }, () => `#${'.'.repeat(12)}#`), WALL], things), seed: 1, layout: 'pixel4a-portrait' });
}

interface Tally {
  /** Frames presented with the warning's edge mark, by warning id. */
  readonly marked: Map<number, number>;
  readonly fired: Set<number>;
}

/** Runs `lead` plain ticks, then frames of `ticksOf(f)` ticks, typeset and presented as it says. */
function tally(lead: number, frames: number, ticksOf: (f: number) => { ticks: number; shown: boolean }): Tally {
  const s = behindSession();
  const rows = s.overlay.rows;
  const cols = s.overlay.cols;
  const marked = new Map<number, number>();
  const fired = new Set<number>();
  const idOf = new Map<number, number>();
  for (let t = 0; t < lead; t++) s.step(IDLE_INTENT, { render: 'none' });
  for (let f = 0; f < frames; f++) {
    const { ticks, shown } = ticksOf(f);
    for (let t = 0; t < ticks; t++) {
      s.step(IDLE_INTENT, { render: 'none' });
      const st = s.state();
      for (const a of st.hits) fired.add(idOf.get(a)!);
      for (const w of st.warnings) idOf.set(w.attacker, w.id);
    }
    if (!shown) continue;
    s.render(); // the frame's typeset
    const m = marks(s);
    const cv = s.frame('cells');
    // Every letter is behind but at an edge column, where a near gunner's art pulls its letter into the window.
    const reversed = s.frame('annotated').reverse;
    for (const [c] of reversed) expect([0, cols - 1], `frame ${f}: a reversed letter in column ${c}`).toContain(c);
    for (const w of s.state().warnings) {
      const row = edgeMarkRow(rows, w.slot);
      const letter = reversed.some(([c, r]) => cv.entity[cellIndex(cv.meta.stride, c, r)] === w.attacker);
      if (letter || m.some(([c, r]) => r === row && (c === 0 || c === cols - 1))) marked.set(w.id, (marked.get(w.id) ?? 0) + 1);
    }
  }
  return { marked, fired };
}

function paced(tier: PacingTier, P: number, late: number): (f: number) => { ticks: number; shown: boolean } {
  const st = createLoopState();
  pace(st, 0, P, tier);
  return (f) => {
    const r = pace(st, (f + 1) * late, P, tier);
    return { ticks: r.ticks, shown: r.typeset && r.present };
  };
}

const minMarked = (t: Tally): number => Math.min(...[...t.fired].map((id) => t.marked.get(id) ?? 0));

describe('every off-grid warning’s mark is presented ≥ WARN_MIN_PRESENTED frames before its shot', () => {
  it.each([
    [60, DT_MS],
    [30, DT_MS],
    ['acc', 1000 / 144],
  ] as const)('tier %s at sustained maximum catch-up, every phase alignment', (tier, P) => {
    for (let lead = 0; lead < MAX_TICKS_PER_FRAME; lead++) {
      const t = tally(lead, 200, paced(tier, P, 50));
      expect(t.fired.size, `lead ${lead}`).toBeGreaterThanOrEqual(WARN_MAX);
      expect(minMarked(t), `tier ${tier} lead ${lead}`).toBeGreaterThanOrEqual(WARN_MIN_PRESENTED);
    }
  }, 60_000);

  it('negative control: without the catch-up cap (300 ms frames owed in full), a mark is presented fewer times', () => {
    const t = tally(0, 30, () => ({ ticks: Math.round(300 / DT_MS), shown: true }));
    expect(t.fired.size).toBeGreaterThan(0);
    expect(minMarked(t)).toBeLessThan(WARN_MIN_PRESENTED);
  });
});
