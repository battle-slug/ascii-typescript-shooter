// The hitscan warning lifecycle (task 1.5; plan: "Actor channel", Hitscan
// warning lifecycle; origin R6). Pure state in typed arrays, sized at level
// load; nothing here allocates per tick. sim/actors.ts drives it:
//
//   - during the creature loop (after damage, deaths and line of sight), a
//     hitscan attacker that sees the player and is off cooldown calls
//     requestWarn (it joins the FIFO tail; a no-op if it is already queued or
//     warning, and refused during its re-warn cooldown); a queued one that
//     lost sight calls leaveQueue;
//   - then resolveWarnings, in this fixed order:
//       1. the re-warn cooldowns run down by one;
//       2. every warning counts one tick; one whose attacker is dead or out of
//          sight is cancelled (the attacker may not request again for
//          REWARN_COOLDOWN resolves), and one whose count reached warnTicks
//          with sight fires (its attacker lands in `fired`);
//       3. the cancelled and fired warnings free their slots;
//       4. the free slots go to the FIFO head, in order: the granted warning
//          starts at count 0 with a fresh id (a dead head leaves the FIFO
//          instead; stepCreatures also drops a creature killed while queued).
//     The render flags (ActorView.warn) are set from `state` afterwards.
//   A kill on the firing tick therefore always cancels the shot, and a
//   warning is on screen for exactly warnTicks ticks before its shot.
//
// There is no per-window cap: WARN_MAX slots and the FIFO, which cannot starve.

import { REWARN_COOLDOWN, WARN_MAX, WARN_TICKS } from '../tuning.ts';

export const Warn = Object.freeze({
  none: 0,
  queued: 1,
  warning: 2,
} as const);
export type WarnId = (typeof Warn)[keyof typeof Warn];

/** An empty slot. */
export const NO_SLOT = -1;

export interface WarnState {
  /** Creatures (indices 0..n−1). */
  readonly n: number;
  /** Ticks from grant to shot: WARN_TICKS (a test may lower it, as the unwarned-hit detector's negative control). */
  readonly warnTicks: number;
  /** Warn per creature. */
  readonly state: Uint8Array;
  /** Ticks since the warning was granted (0 on the grant tick). */
  readonly count: Int32Array;
  /** Resolves left during which a request is refused. */
  readonly rewarn: Int32Array;
  /** The current (or last) warning's id; 0 for none yet. */
  readonly id: Uint32Array;
  /** The FIFO: creature indices, head first. */
  readonly queue: Int16Array;
  qLen: number;
  /** The creature in each warn slot, or NO_SLOT. */
  readonly slot: Int16Array;
  /** The last warning id granted. */
  serial: number;
  /** This resolve's shots: the attackers whose warning fired. */
  readonly fired: Int16Array;
  nFired: number;
}

export function createWarnState(n: number, warnTicks: number = WARN_TICKS): WarnState {
  return {
    n,
    warnTicks,
    state: new Uint8Array(n),
    count: new Int32Array(n),
    rewarn: new Int32Array(n),
    id: new Uint32Array(n),
    queue: new Int16Array(n),
    qLen: 0,
    slot: new Int16Array(WARN_MAX).fill(NO_SLOT),
    serial: 0,
    fired: new Int16Array(WARN_MAX),
    nFired: 0,
  };
}

/** Creature i asks for a warn slot: it joins the FIFO tail. False while its re-warn cooldown runs. */
export function requestWarn(w: WarnState, i: number): boolean {
  if ((w.rewarn[i] ?? 0) > 0) return false;
  if (w.state[i] === Warn.none) {
    w.state[i] = Warn.queued;
    w.queue[w.qLen++] = i;
  }
  return true;
}

/** Creature i leaves the FIFO (the rest keep their order); a no-op unless it is queued. */
export function leaveQueue(w: WarnState, i: number): void {
  if (w.state[i] !== Warn.queued) return;
  let k = 0;
  for (let r = 0; r < w.qLen; r++) {
    const q = w.queue[r] ?? 0;
    if (q !== i) w.queue[k++] = q;
  }
  w.qLen = k;
  w.state[i] = Warn.none;
}

/** One tick of warnings (see the header). `sees` and `dead` hold one 0/1 per creature. */
export function resolveWarnings(w: WarnState, sees: Uint8Array, dead: Uint8Array): void {
  for (let i = 0; i < w.n; i++) if ((w.rewarn[i] ?? 0) > 0) w.rewarn[i] = (w.rewarn[i] ?? 0) - 1;
  w.nFired = 0;
  for (let s = 0; s < WARN_MAX; s++) {
    const i = w.slot[s] ?? NO_SLOT;
    if (i === NO_SLOT) continue;
    const c = (w.count[i] ?? 0) + 1;
    w.count[i] = c;
    if (dead[i] === 1 || sees[i] !== 1) {
      w.state[i] = Warn.none;
      w.rewarn[i] = REWARN_COOLDOWN;
      w.slot[s] = NO_SLOT;
    } else if (c >= w.warnTicks) {
      w.state[i] = Warn.none;
      w.fired[w.nFired++] = i;
      w.slot[s] = NO_SLOT;
    }
  }
  for (let s = 0; s < WARN_MAX && w.qLen > 0; s++) {
    if (w.slot[s] !== NO_SLOT) continue;
    const i = w.queue[0] ?? 0;
    for (let r = 1; r < w.qLen; r++) w.queue[r - 1] = w.queue[r] ?? 0;
    w.qLen -= 1;
    if (dead[i] === 1) {
      // Died while queued: it leaves the FIFO, and the slot goes to the next in line.
      w.state[i] = Warn.none;
      s--;
      continue;
    }
    w.slot[s] = i;
    w.state[i] = Warn.warning;
    w.count[i] = 0;
    w.serial = (w.serial + 1) >>> 0;
    w.id[i] = w.serial;
  }
}

/** The warn slot creature i's warning holds, or NO_SLOT. */
export function warnSlotOf(w: WarnState, i: number): number {
  for (let s = 0; s < WARN_MAX; s++) if (w.slot[s] === i) return s;
  return NO_SLOT;
}

/** The ids of the warnings in progress, in slot order, into out; returns how many. */
export function activeWarnIds(w: WarnState, out: Uint32Array): number {
  let k = 0;
  for (let s = 0; s < WARN_MAX && k < out.length; s++) {
    const i = w.slot[s] ?? NO_SLOT;
    if (i !== NO_SLOT) out[k++] = w.id[i] ?? 0;
  }
  return k;
}

/** The ids of the warnings that fired on the last resolve (their shots), into out; returns how many. */
export function firedWarnIds(w: WarnState, out: Uint32Array): number {
  let k = 0;
  for (let f = 0; f < w.nFired && k < out.length; f++) out[k++] = w.id[w.fired[f] ?? 0] ?? 0;
  return k;
}

/** Warnings in progress. */
export function activeWarnings(w: WarnState): number {
  let k = 0;
  for (let s = 0; s < WARN_MAX; s++) if (w.slot[s] !== NO_SLOT) k++;
  return k;
}

// ---------------------------------------------------------------------------
// Snapshot bytes (sim/actors.ts appends them after the creatures)

/** Serial (u32), queue length (u16), then the slots (WARN_MAX × i16), then per creature: state (u8), count, rewarn (i32), id (u32), queue entry (i16). */
const HEAD_BYTES = 8 + 2 * WARN_MAX;
const PER_CREATURE = 16;

export const warnStateBytes = (w: WarnState): number => HEAD_BYTES + w.n * PER_CREATURE;

export function encodeWarn(w: WarnState, v: DataView, o: number): number {
  v.setUint32(o, w.serial, true);
  v.setUint16(o + 4, w.qLen, true);
  for (let s = 0; s < WARN_MAX; s++) v.setInt16(o + 8 + 2 * s, w.slot[s] ?? NO_SLOT, true);
  o += HEAD_BYTES;
  for (let i = 0; i < w.n; i++, o += PER_CREATURE) {
    v.setUint8(o, w.state[i] ?? 0);
    v.setInt32(o + 2, w.count[i] ?? 0, true);
    v.setInt32(o + 6, w.rewarn[i] ?? 0, true);
    v.setUint32(o + 10, w.id[i] ?? 0, true);
    v.setInt16(o + 14, i < w.qLen ? (w.queue[i] ?? 0) : NO_SLOT, true);
  }
  return o;
}

/** Why the warning bytes at o cannot be restored into w, or null. `dead` reads creature i's state bytes. */
export function checkWarn(w: WarnState, v: DataView, o: number, dead: (i: number) => boolean): string | null {
  const serial = v.getUint32(o, true);
  const qLen = v.getUint16(o + 4, true);
  if (qLen > w.n || v.getUint16(o + 6, true) !== 0) return 'bad warn queue';
  const at = (i: number): number => o + HEAD_BYTES + i * PER_CREATURE;
  const seen = new Uint8Array(w.n); // restore is not on the frame path
  let warning = 0;
  for (let s = 0; s < WARN_MAX; s++) {
    const i = v.getInt16(o + 8 + 2 * s, true);
    if (i === NO_SLOT) continue;
    if (i < 0 || i >= w.n || seen[i] === 1 || v.getUint8(at(i)) !== Warn.warning || dead(i)) return 'bad warn slot';
    seen[i] = 1;
    warning++;
  }
  let queued = 0;
  for (let i = 0; i < w.n; i++) {
    const st = v.getUint8(at(i));
    const count = v.getInt32(at(i) + 2, true);
    const rewarn = v.getInt32(at(i) + 6, true);
    const id = v.getUint32(at(i) + 10, true);
    if (st > Warn.warning || count < 0 || count >= w.warnTicks + (st === Warn.warning ? 0 : 1) || rewarn < 0 || rewarn > REWARN_COOLDOWN || id > serial) return `bad warning ${i}`;
    if (st === Warn.queued) queued++;
    if (st === Warn.warning) warning--;
    if (st !== Warn.none && dead(i)) return `bad warning ${i}`;
    const q = v.getInt16(at(i) + 14, true);
    if (i < qLen) {
      if (q < 0 || q >= w.n || seen[q] === 2 || v.getUint8(at(q)) !== Warn.queued) return 'bad warn queue';
      seen[q] = 2;
    } else if (q !== NO_SLOT) return 'bad warn queue';
  }
  if (queued !== qLen || warning !== 0) return 'bad warn queue';
  return null;
}

/** Restores checked warning bytes at o; returns the offset after them. */
export function decodeWarn(w: WarnState, v: DataView, o: number): number {
  w.serial = v.getUint32(o, true);
  w.qLen = v.getUint16(o + 4, true);
  for (let s = 0; s < WARN_MAX; s++) w.slot[s] = v.getInt16(o + 8 + 2 * s, true);
  o += HEAD_BYTES;
  for (let i = 0; i < w.n; i++, o += PER_CREATURE) {
    w.state[i] = v.getUint8(o);
    w.count[i] = v.getInt32(o + 2, true);
    w.rewarn[i] = v.getInt32(o + 6, true);
    w.id[i] = v.getUint32(o + 10, true);
    if (i < w.qLen) w.queue[i] = v.getInt16(o + 14, true);
  }
  w.nFired = 0;
  return o;
}
