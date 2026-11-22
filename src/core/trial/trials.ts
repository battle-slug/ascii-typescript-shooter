// Per-trial glyph assignment for the font acceptance trials (task 0.3;
// docs/testing/device-protocol.md "The 40 trials"). Pure and deterministic:
// a seed gives the same 40 trials in every engine.
//
// - 32 identity-letter trials: each candidate (the creatureLetter role's
//   letters, cells/roles.ts) once in each case; one case at 0°, the other
//   off-centre. Which case is at 0° is drawn per letter.
// - 8 reserved-glyph trials: per RESERVED_PAIRS entry, the reserved glyph or
//   its shared look-alike (drawn), 4 of them at 0°.
// - Eccentricity: 20 at 0°, 5 at each of −4°, −2°, +2° and +4°.
// - Flankers: FLANKER_QUOTA within each eccentricity group (0°, ±2°, ±4°),
//   15 alone, 13 brick and 12 tone in all.
// - The order is a seeded shuffle; the trials are numbered 1..40 in it.
// Every tester and device uses DEFAULT_TRIAL_SEED, so results compare
// directly; the recording sheet in the protocol is that seed's.

import { ROLE_RULES } from '../cells/roles.ts';
import { nextBelow, stream, type Sfc32 } from '../math/rng.ts';

/** Trials per device. */
export const TRIAL_COUNT = 40;
/** The seed of the committed recording sheet (docs/testing/device-protocol.md). */
export const DEFAULT_TRIAL_SEED = 1;

/** The candidate identity letters, lowercase: the creatureLetter role's species (origin R4 exclusions applied). */
export const IDENTITY_CANDIDATES: string = ROLE_RULES.creatureLetter.glyphs.replace(/[A-Z]/g, '');

/** Each reserved glyph the protocol tests, against the shared glyph it is most often taken for. */
export const RESERVED_PAIRS: readonly (readonly [string, string])[] = Object.freeze(
  (
    [
      ['{', '('],
      ['!', '|'],
      ['=', '+'],
      ['^', '"'],
      ['~', '-'],
      ['@', '#'],
      ['&', '%'],
      ['*', '+'],
    ] as const
  ).map((p) => Object.freeze([...p] as [string, string])),
);

/** Degrees from the reticle; positive is screen-right. */
export const ECCENTRICITIES = Object.freeze([-4, -2, 0, 2, 4] as const);
export type Eccentricity = (typeof ECCENTRICITIES)[number];

export const FLANKERS = Object.freeze(['alone', 'brick', 'tone'] as const);
export type Flanker = (typeof FLANKERS)[number];

/** Trials per flanker (FLANKERS order) within each eccentricity group, keyed by |eccentricity|. */
export const FLANKER_QUOTA: Readonly<Record<0 | 2 | 4, readonly [number, number, number]>> = Object.freeze({
  0: Object.freeze([7, 7, 6] as const),
  2: Object.freeze([4, 3, 3] as const),
  4: Object.freeze([4, 3, 3] as const),
});

/** Reserved-glyph trials at 0° (the other half are off-centre). */
const RESERVED_AT_ZERO = 4;

export interface Trial {
  /** 1..TRIAL_COUNT, the order they are run in. */
  readonly n: number;
  /** The glyph shown. */
  readonly glyph: string;
  readonly kind: 'letter' | 'reserved';
  /** The RESERVED_PAIRS index of a reserved trial; −1 for a letter. */
  readonly pair: number;
  readonly ecc: Eccentricity;
  readonly flanker: Flanker;
}

type Draft = { glyph: string; kind: Trial['kind']; pair: number; ecc: Eccentricity; flanker: Flanker };

function shuffle<T>(r: Sfc32, xs: T[]): T[] {
  for (let i = xs.length - 1; i > 0; i--) {
    const j = nextBelow(r, i + 1);
    const t = xs[i] as T;
    xs[i] = xs[j] as T;
    xs[j] = t;
  }
  return xs;
}

/** The 40 trials for `seed` (a uint32), numbered in run order. */
export function generateTrials(seed: number): readonly Trial[] {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new RangeError(`a trial seed is a uint32, got ${seed}`);
  const r = stream(seed, 'trial/assign');
  const centre: Draft[] = [];
  const off: Draft[] = [];
  for (const ch of IDENTITY_CANDIDATES) {
    const upperAtZero = nextBelow(r, 2) === 1;
    const lo: Draft = { glyph: ch, kind: 'letter', pair: -1, ecc: 0, flanker: 'alone' };
    const up: Draft = { glyph: ch.toUpperCase(), kind: 'letter', pair: -1, ecc: 0, flanker: 'alone' };
    centre.push(upperAtZero ? up : lo);
    off.push(upperAtZero ? lo : up);
  }
  const pairs = shuffle(r, RESERVED_PAIRS.map((_, i) => i));
  for (const [k, i] of pairs.entries()) {
    const pair = RESERVED_PAIRS[i] ?? ['', ''];
    const d: Draft = { glyph: pair[nextBelow(r, 2)] ?? '', kind: 'reserved', pair: i, ecc: 0, flanker: 'alone' };
    (k < RESERVED_AT_ZERO ? centre : off).push(d);
  }
  // Off-centre: a quarter at each of −4°, −2°, +2° and +4°.
  const sides: readonly Eccentricity[] = [-4, -2, 2, 4];
  shuffle(r, off).forEach((d, k) => (d.ecc = sides[Math.floor((k * sides.length) / off.length)] ?? 2));
  // Flankers within each eccentricity group.
  for (const group of [0, 2, 4] as const) {
    const g = shuffle(
      r,
      [...centre, ...off].filter((d) => Math.abs(d.ecc) === group),
    );
    const quota = FLANKER_QUOTA[group];
    let k = 0;
    for (const [f, q] of quota.entries()) for (let j = 0; j < q; j++) (g[k++] as Draft).flanker = FLANKERS[f] ?? 'alone';
  }
  return Object.freeze(shuffle(r, [...centre, ...off]).map((d, i) => Object.freeze({ n: i + 1, glyph: d.glyph, kind: d.kind, pair: d.pair, ecc: d.ecc, flanker: d.flanker })));
}

/** A glyph in a Markdown table cell: backticks, with `|` escaped. */
const code = (ch: string): string => `\`${ch === '|' ? '\\|' : ch}\``;
const degrees = (e: number): string => `${e > 0 ? '+' : ''}${e}°`;

/** The recording sheet's rows (docs/testing/device-protocol.md), one per trial, answer columns blank. */
export function trialSheetRows(trials: readonly Trial[]): string[] {
  return trials.map((t) => {
    const pair = RESERVED_PAIRS[t.pair];
    const names = t.kind === 'letter' || pair === undefined ? 'letter + case' : `which of ${code(pair[0])} or ${code(pair[1])}`;
    return `| ${t.n} | ${degrees(t.ecc)} | ${t.flanker} | ${code(t.glyph)} | ${names} | | |`;
  });
}
