// The ?record=1 intent recorder (plan: "Session API and agent interfaces";
// task 1.9). The browser records each tick's TickIntent from the Session's
// tick 0 into preallocated typed arrays (record() never allocates), then
// offers the run as .replay.txt text (replay/format.ts), with a header naming
// the level, seed, layout, options at the start and the build kind.
//
// - Not a ring: a replay always runs from tick 0, so a full recorder keeps the
//   first `capacity` ticks and counts the rest as dropped.
// - Options are render-only, so the header's options are the ones at the start
//   and a run that toggles them replays the same sim.
// - mark() puts a `# mark <note>` at the current tick; notes are printable
//   ASCII, at most MARK_NOTE_MAX characters.
// - Every TickIntent field is kept, the immortal toggle, weapons 3 and 4 and
//   a fractional strafe too (in eighths of a walk, in its byte): a run that
//   selects the bomb is offered as intent=v5 text; else one that strafes a
//   fraction of a walk as v4; else one that selects the fist as v3; else one
//   that toggles as v2; any other as v1 (replay/format.ts).

import { optionPairs, type RenderOptions } from '../options.ts';
import type { TickIntent } from '../sim/input.ts';
import { compressIntents, REPLAY_MAX_TICKS, serializeReplay, type ReplayHeader, type ReplayMark } from './format.ts';

export const MARK_NOTE_MAX = 64;
/** Bytes a tick in the small fields' array: move, strafe (in eighths of a walk, −8 to 8), fire, use, weapon, toggleImmortal. */
const SMALL = 6;

export interface IntentRecorder {
  readonly capacity: number;
  /** Ticks recorded. */
  readonly ticks: number;
  /** Ticks offered after the recorder was full. */
  readonly dropped: number;
  record(intent: TickIntent): void;
  /** A `# mark` at the current tick; with no note, `n<k>` (the k-th mark). */
  mark(note?: string): void;
  /** The recording as replay text. */
  text(header: ReplayHeader): string;
}

export interface RecordingHeaderInput {
  readonly level: string;
  readonly seed: number;
  readonly layout: string;
  readonly options: RenderOptions;
  readonly degradeStep: number;
  readonly build: string | null;
}

export function recordingHeader(h: RecordingHeaderInput): ReplayHeader {
  return { level: h.level, seed: h.seed, layout: h.layout, options: optionPairs(h.options, h.degradeStep), build: h.build };
}

const cleanNote = (s: string): string => s.slice(0, MARK_NOTE_MAX).replace(/[^\x20-\x7e]/g, '?');

export function createIntentRecorder(capacity: number = REPLAY_MAX_TICKS): IntentRecorder {
  if (!Number.isInteger(capacity) || capacity < 0 || capacity > REPLAY_MAX_TICKS) throw new RangeError(`capacity must be 0..${REPLAY_MAX_TICKS}`);
  const turn = new Int32Array(capacity);
  /** move, strafe in eighths, fire, use, weapon, toggleImmortal per tick (1.3 MB at capacity; dev and preview only). */
  const small = new Int8Array(capacity * SMALL);
  const marks: ReplayMark[] = [];
  let ticks = 0;
  let dropped = 0;
  return {
    capacity,
    get ticks() {
      return ticks;
    },
    get dropped() {
      return dropped;
    },
    record(x) {
      if (ticks === capacity) {
        dropped++;
        return;
      }
      turn[ticks] = x.turnBam;
      const o = ticks * SMALL;
      small[o] = x.move;
      small[o + 1] = x.strafe * 8;
      small[o + 2] = x.fire;
      small[o + 3] = x.use;
      small[o + 4] = x.weapon;
      small[o + 5] = x.toggleImmortal === 1 ? 1 : 0;
      ticks++;
    },
    mark(note) {
      marks.push({ tick: ticks, note: note === undefined ? `n${marks.length + 1}` : cleanNote(note) });
    },
    text(header) {
      const intents: TickIntent[] = [];
      for (let t = 0; t < ticks; t++) {
        const o = t * SMALL;
        intents.push({
          move: small[o] as -1 | 0 | 1,
          strafe: (small[o + 1] ?? 0) / 8,
          turnBam: turn[t] ?? 0,
          fire: small[o + 2] as 0 | 1,
          use: small[o + 3] as 0 | 1,
          weapon: small[o + 4] as 0 | 1 | 2 | 3 | 4,
          toggleImmortal: small[o + 5] as 0 | 1,
        });
      }
      return serializeReplay({ header, runs: compressIntents(intents), marks, ticks });
    },
  };
}
