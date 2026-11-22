// The per-warning presented-frame log (plan: "Actor channel": "?perf=1 logs
// the presented-frame count per warning id"; "Performance": the recorder).
// Pure and allocation-free per frame: a preallocated ring keyed by warning id
// (ids are the sim's serial numbers, sim/warn.ts, so id & (capacity − 1) is
// the slot and the newest `capacity` ids are kept). src/web/main.ts feeds it
// from the Session's warnIds and firedWarnIds:
//   - after every sim tick, logWarnFired with the warnings whose shot landed;
//   - once per rAF frame, logWarnFrame with the warnings in progress and
//     whether the frame typeset and presented them.
// A warning granted and cancelled between two frames is never seen and is not
// logged; one granted and fired between two frames is logged with 0 frames.
// The export goes into the perf run JSON; core/perf/stats.ts shortWarnings
// flags every fired warning presented on fewer than WARN_MIN_PRESENTED frames.

import type { PerfWarnings } from './stats.ts';

/** 10 minutes of back-to-back warnings (every slot busy, WARN_TICKS each) is 7,200 ids. A power of two. */
export const WARN_LOG_CAPACITY = 8192;

export interface WarnLog {
  readonly capacity: number;
  /** The id in each slot (0 = empty). */
  readonly id: Uint32Array;
  /** Frames presented while the warning was active. */
  readonly presented: Uint32Array;
  /** 1 once its shot landed. */
  readonly fired: Uint8Array;
  /** The highest id logged. */
  maxId: number;
}

export function createWarnLog(capacity: number = WARN_LOG_CAPACITY): WarnLog {
  if (!Number.isInteger(capacity) || capacity < 1 || (capacity & (capacity - 1)) !== 0) throw new RangeError(`capacity must be a power of two, got ${capacity}`);
  return { capacity, id: new Uint32Array(capacity), presented: new Uint32Array(capacity), fired: new Uint8Array(capacity), maxId: 0 };
}

/** The slot of warning `id`, claimed (and reset) for it if another id held it. */
function slotOf(log: WarnLog, id: number): number {
  const s = id & (log.capacity - 1);
  if (log.id[s] !== id) {
    log.id[s] = id;
    log.presented[s] = 0;
    log.fired[s] = 0;
  }
  if (id > log.maxId) log.maxId = id;
  return s;
}

/** One rAF frame: the first n of `ids` are in progress; `presented` when the frame typeset and presented them. */
export function logWarnFrame(log: WarnLog, ids: Uint32Array, n: number, presented: boolean): void {
  for (let k = 0; k < n; k++) {
    const id = ids[k] ?? 0;
    if (id === 0) continue;
    const s = slotOf(log, id);
    if (presented) log.presented[s] = (log.presented[s] ?? 0) + 1;
  }
}

/** One sim tick: the first n of `ids` fired (their shots landed). */
export function logWarnFired(log: WarnLog, ids: Uint32Array, n: number): void {
  for (let k = 0; k < n; k++) {
    const id = ids[k] ?? 0;
    if (id !== 0) log.fired[slotOf(log, id)] = 1;
  }
}

/** The logged warnings in id order (allocates: export only). */
export function exportWarnLog(log: WarnLog): PerfWarnings {
  const id: number[] = [];
  const presented: number[] = [];
  const fired: number[] = [];
  const from = Math.max(1, log.maxId - log.capacity + 1);
  for (let w = from; w <= log.maxId; w++) {
    const s = w & (log.capacity - 1);
    if (log.id[s] !== w) continue;
    id.push(w);
    presented.push(log.presented[s] ?? 0);
    fired.push(log.fired[s] ?? 0);
  }
  return { id, presented, fired };
}
