// The vanish detector (Stage 1 gate, "actors never vanish"; plan: Quality
// Gates, property tests; origin R5: "a distant enemy never blinks out between
// columns or dissolves into a wall texture", R8: "a creature that is alerted
// or attacking is always visible in line of sight"). Fed one typeset frame at
// a time with its cells and the creatures alerted (or attacking) on its tick.
// A creature is on screen when its entity id is in the entity plane of the
// view band's logical window. An alerted creature that is on screen, then off
// screen for 1..VANISH_MAX_GAP frames, alerted on each of them, then on screen
// again, has blinked out. A longer absence is the creature leaving the view
// (turned away, walked behind a wall) and coming back: on the committed
// replays those are at least 17 frames. Pure; for replay checks and the stage
// gate, not the frame path.

import { cellIndex, type CellView } from '../cells/buffer.ts';

/** The longest absence that counts as a blink: 6 frames, 100 ms at 60 Hz. */
export const VANISH_MAX_GAP = 6;

interface Track {
  /** Seen on screen at least once. */
  seen: boolean;
  /** Frames off screen since it was last on screen, all of them alerted. */
  gap: number;
  /** The tick of the first frame of the gap. */
  from: number;
}

export interface VanishCheck {
  readonly track: Map<number, Track>;
  /** Frames observed. */
  frames: number;
  /** Alerted creature-frames on screen: the check is vacuous when this is 0. */
  observed: number;
  blinks: number;
  /** The first blink: the tick it began, the creature and how many frames it lasted. */
  first: { readonly tick: number; readonly id: number; readonly frames: number } | null;
}

export const createVanishCheck = (): VanishCheck => ({ track: new Map(), frames: 0, observed: 0, blinks: 0, first: null });

/** Marks the ids on screen (the view band of the logical window) in `out`. */
function onScreen(cells: CellView, out: Set<number>): void {
  const { stride, cols, viewRow0, viewRows } = cells.meta;
  for (let r = viewRow0; r < viewRow0 + viewRows; r++) {
    for (let c = 0; c < cols; c++) {
      const id = cells.entity[cellIndex(stride, c, r)] ?? 0;
      if (id !== 0) out.add(id);
    }
  }
}

/** Observes one frame: its cells and `alerted[0..n)`, the creatures alerted or attacking on its tick. */
export function observeVanishFrame(c: VanishCheck, tick: number, cells: CellView, alerted: ArrayLike<number>, n: number): void {
  c.frames++;
  const on = new Set<number>();
  onScreen(cells, on);
  const isAlerted = new Set<number>();
  for (let k = 0; k < n; k++) isAlerted.add(alerted[k] ?? 0);
  for (const id of isAlerted) {
    if (!c.track.has(id)) c.track.set(id, { seen: false, gap: 0, from: 0 });
  }
  for (const [id, t] of c.track) {
    if (on.has(id)) {
      if (t.seen && t.gap > 0 && t.gap <= VANISH_MAX_GAP) {
        c.blinks++;
        if (c.first === null) c.first = { tick: t.from, id, frames: t.gap };
      }
      t.seen = true;
      t.gap = 0;
      if (isAlerted.has(id)) c.observed++;
    } else if (!t.seen) {
      // Not yet on screen: nothing to vanish from.
    } else if (!isAlerted.has(id)) {
      // Unaware or dead: the dark may hide it (R8). Start over.
      t.seen = false;
      t.gap = 0;
    } else {
      if (t.gap === 0) t.from = tick;
      t.gap++;
    }
  }
}
