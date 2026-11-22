// letter-screen: blurred-bitmap distances between glyphs of the shipped font
// (plan: "Research Insights: identity letters", task 0.3, CI gate from 1.1).
//
// d(a, b) = ‖blur(a) − blur(b)‖₂ / sqrt(mean ink), where each glyph is its 6×12
// cell padded by PAD px on every side, blurred by a Gaussian of SIGMA font px,
// and mean ink = (ink(a) + ink(b)) / 2 in pixels. It is a shape-similarity proxy,
// not a measure of legibility: what it can say is "these two bitmaps are close
// after a blur"; the font acceptance trials (docs/testing/device-protocol.md)
// decide what reads.
//
// Screen mode (default) reports, for each candidate identity letter, its case
// distance d(l, L), its nearest shared and reserved glyphs and every species
// pair; and for each reserved glyph, its named shared look-alikes and its
// nearest shared glyph. With --letters, it also gates that chosen set against
// GATES (the plan's provisional values, not yet calibrated against trials).
// --chosen gates the shipped identity letters (typeset/classes.ts
// IDENTITY_LETTERS): the CI gate from task 1.1 (`npm run letter-screen:gate`).
//
// Usage: node tools/letter-screen.ts [--letters <set> | --chosen] [--json]
// Exit codes: 0 report printed (and, with --letters or --chosen, every gate passes);
// 1 the chosen set fails a gate; 2 usage, or a letter that is not a candidate.

import { FONT_CELL_H, FONT_CELL_W, FONT_FIRST, FONT_GLYPHS, FONT_ID, FONT_ROWS } from '../src/core/font/glyphs.gen.ts';
import { IDENTITY_LETTERS } from '../src/core/typeset/classes.ts';
import { emit, parseArgs, runTool, ToolError } from './lib/cli.ts';

/** Gaussian blur, in font px (≈ 1.3–2′ on the reference phones). */
export const SIGMA = 1.0;
/** Padding around the cell, in px, so the blur is never clipped. */
export const PAD = 4;

/** The plan's provisional gates (recalibrated after the 0.3 trials). */
export const GATES = {
  caseDist: 0.3, // d(l, L): alert state readable from shape alone
  speciesForms: 0.25, // min over the 4 forms of any two species
  vsShared: 0.25, // any identity form vs any shared glyph
  vsReserved: 0.25, // vs * @ { } < > $ = ^ ~ ! ? &
} as const;
export type GateName = keyof typeof GATES;

/** Excluded as identity letters by the glyph budget (`I` and `l` take species i and l with them). */
export const EXCLUDED = 'cosuvwxzlI';
/** Lowercase species whose two forms are both allowed. */
export const CANDIDATES = 'abcdefghijklmnopqrstuvwxyz'
  .split('')
  .filter((ch) => !EXCLUDED.includes(ch) && !EXCLUDED.includes(ch.toUpperCase()))
  .join('');
/** Shared pools with ink: tone ramp, edges and strokes, textures, splatter and debris. */
export const SHARED = '.:;+%#|/\\_-()[]\'`,"';
/** Reserved non-letter glyphs: projectiles, pickups, lock-on marker, interactive. */
export const RESERVED = '*@{}<>$=^~!?&';
/** Each reserved glyph's shared look-alikes (the 0.2 patch list, plus the obvious neighbours). */
export const LOOKALIKES: Readonly<Record<string, string>> = {
  '*': '+#',
  '@': '%#',
  '{': '([',
  '}': ')]',
  '<': '(/',
  '>': ')\\',
  $: '%',
  '=': '+-',
  '^': '"\'',
  '~': '-',
  '!': '|:',
  '?': '\'"',
  '&': '%',
};

export interface Options {
  /** 95 × 12 row bytes (default: the shipped FONT_ROWS). */
  readonly rows?: Uint8Array;
  readonly sigma?: number;
}

const W = FONT_CELL_W + 2 * PAD;
const H = FONT_CELL_H + 2 * PAD;

function glyphIndex(ch: string): number {
  const i = ch.charCodeAt(0) - FONT_FIRST;
  if (ch.length !== 1 || i < 0 || i >= FONT_GLYPHS) throw new ToolError(`'${ch}' is not a printable ASCII glyph`, 2);
  return i;
}

/** The glyph's pixels (0 or 1) on the padded W×H canvas, and its ink count. */
function bitmap(ch: string, rows: Uint8Array): { px: Float64Array; ink: number } {
  const base = glyphIndex(ch) * FONT_CELL_H;
  const px = new Float64Array(W * H);
  let ink = 0;
  for (let y = 0; y < FONT_CELL_H; y++) {
    const byte = rows[base + y] ?? 0;
    for (let x = 0; x < FONT_CELL_W; x++) {
      if ((byte >> (7 - x)) & 1) {
        px[(y + PAD) * W + x + PAD] = 1;
        ink++;
      }
    }
  }
  return { px, ink };
}

function kernel(sigma: number): Float64Array {
  const r = Math.ceil(3 * sigma);
  const k = new Float64Array(2 * r + 1);
  let sum = 0;
  for (let i = -r; i <= r; i++) sum += k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma));
  for (let i = 0; i < k.length; i++) k[i] = (k[i] ?? 0) / sum;
  return k;
}

/** Separable Gaussian blur with zero outside the canvas. */
function blur(src: Float64Array, k: Float64Array): Float64Array {
  const r = (k.length - 1) / 2;
  const tmp = new Float64Array(W * H);
  const out = new Float64Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let s = 0;
      for (let i = -r; i <= r; i++) if (x + i >= 0 && x + i < W) s += (k[i + r] ?? 0) * (src[y * W + x + i] ?? 0);
      tmp[y * W + x] = s;
    }
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let s = 0;
      for (let i = -r; i <= r; i++) if (y + i >= 0 && y + i < H) s += (k[i + r] ?? 0) * (tmp[(y + i) * W + x] ?? 0);
      out[y * W + x] = s;
    }
  return out;
}

const cache = new WeakMap<Uint8Array, Map<string, { b: Float64Array; ink: number }>>();

function blurred(ch: string, rows: Uint8Array, sigma: number): { b: Float64Array; ink: number } {
  let m = cache.get(rows);
  if (m === undefined) cache.set(rows, (m = new Map()));
  const key = `${sigma}:${ch}`;
  let v = m.get(key);
  if (v === undefined) {
    const { px, ink } = bitmap(ch, rows);
    m.set(key, (v = { b: blur(px, kernel(sigma)), ink }));
  }
  return v;
}

/** d(a, b) = ‖blur(a) − blur(b)‖₂ / sqrt(mean ink); 0 for two blank glyphs. */
export function distance(a: string, b: string, opts: Options = {}): number {
  const rows = opts.rows ?? FONT_ROWS;
  const sigma = opts.sigma ?? SIGMA;
  const ga = blurred(a, rows, sigma);
  const gb = blurred(b, rows, sigma);
  const meanInk = (ga.ink + gb.ink) / 2;
  if (meanInk === 0) return 0;
  let s = 0;
  for (let i = 0; i < W * H; i++) {
    const d = (ga.b[i] ?? 0) - (gb.b[i] ?? 0);
    s += d * d;
  }
  return Math.sqrt(s) / Math.sqrt(meanInk);
}

/** d(l, L) for a lowercase letter. */
export const caseDistance = (letter: string, opts: Options = {}): number => distance(letter, letter.toUpperCase(), opts);

export interface Nearest {
  readonly glyph: string;
  /** The identity form (or reserved glyph) that came closest. */
  readonly form: string;
  readonly d: number;
}

function nearest(forms: string, pool: string, opts: Options): Nearest {
  let best: Nearest = { glyph: pool[0] ?? '', form: forms[0] ?? '', d: Infinity };
  for (const form of forms) for (const glyph of pool) {
    const d = distance(form, glyph, opts);
    if (d < best.d) best = { glyph, form, d };
  }
  return best;
}

export interface LetterRow {
  readonly letter: string;
  readonly caseDist: number;
  readonly nearestShared: Nearest;
  readonly nearestReserved: Nearest;
}

export interface PairRow {
  readonly a: string;
  readonly b: string;
  /** Min over the 4 form pairs (a, A) × (b, B). */
  readonly d: number;
  /** The closest form pair, e.g. "h/n". */
  readonly forms: string;
}

export interface ReservedRow {
  readonly glyph: string;
  readonly lookalikes: readonly { readonly glyph: string; readonly d: number }[];
  readonly nearestShared: Nearest;
}

export interface Failure {
  readonly gate: GateName;
  readonly letter: string;
  readonly against: string;
  readonly d: number;
}

export interface ScreenReport {
  readonly font: string;
  readonly sigma: number;
  readonly pad: number;
  readonly gates: typeof GATES;
  /** Candidates, highest case distance first. */
  readonly letters: readonly LetterRow[];
  /** Every unordered species pair, closest first. */
  readonly pairs: readonly PairRow[];
  readonly reserved: readonly ReservedRow[];
  /** The gate verdict for --letters, or null in screen mode. */
  readonly chosen: { readonly letters: string; readonly pass: boolean; readonly failures: readonly Failure[] } | null;
}

function pairRow(a: string, b: string, opts: Options): PairRow {
  let best = { d: Infinity, forms: '' };
  for (const fa of [a, a.toUpperCase()]) for (const fb of [b, b.toUpperCase()]) {
    const d = distance(fa, fb, opts);
    if (d < best.d) best = { d, forms: `${fa}/${fb}` };
  }
  return { a, b, ...best };
}

export function screen(opts: Options & { readonly letters?: string } = {}): ScreenReport {
  const chosenSet = opts.letters;
  if (chosenSet !== undefined) {
    if (chosenSet.length === 0) throw new ToolError('--letters needs at least one letter', 2);
    for (const ch of chosenSet) if (!CANDIDATES.includes(ch)) throw new ToolError(`'${ch}' is not a candidate identity letter (candidates: ${CANDIDATES})`, 2);
  }
  const letters: LetterRow[] = CANDIDATES.split('').map((letter) => {
    const forms = letter + letter.toUpperCase();
    return {
      letter,
      caseDist: caseDistance(letter, opts),
      nearestShared: nearest(forms, SHARED, opts),
      nearestReserved: nearest(forms, RESERVED, opts),
    };
  });
  const pairs: PairRow[] = [];
  for (let i = 0; i < CANDIDATES.length; i++)
    for (let j = i + 1; j < CANDIDATES.length; j++) pairs.push(pairRow(CANDIDATES[i] ?? '', CANDIDATES[j] ?? '', opts));
  pairs.sort((x, y) => x.d - y.d);
  const reserved: ReservedRow[] = RESERVED.split('').map((glyph) => ({
    glyph,
    lookalikes: (LOOKALIKES[glyph] ?? '').split('').map((s) => ({ glyph: s, d: distance(glyph, s, opts) })),
    nearestShared: nearest(glyph, SHARED, opts),
  }));

  let chosen: ScreenReport['chosen'] = null;
  if (chosenSet !== undefined) {
    const failures: Failure[] = [];
    const set = [...new Set(chosenSet)].join('');
    for (const row of letters) {
      if (!set.includes(row.letter)) continue;
      if (row.caseDist < GATES.caseDist) failures.push({ gate: 'caseDist', letter: row.letter, against: row.letter.toUpperCase(), d: row.caseDist });
      if (row.nearestShared.d < GATES.vsShared) failures.push({ gate: 'vsShared', letter: row.nearestShared.form, against: row.nearestShared.glyph, d: row.nearestShared.d });
      if (row.nearestReserved.d < GATES.vsReserved) failures.push({ gate: 'vsReserved', letter: row.nearestReserved.form, against: row.nearestReserved.glyph, d: row.nearestReserved.d });
    }
    for (const p of pairs)
      if (set.includes(p.a) && set.includes(p.b) && p.d < GATES.speciesForms) failures.push({ gate: 'speciesForms', letter: p.a, against: p.b, d: p.d });
    chosen = { letters: set, pass: failures.length === 0, failures };
  }
  letters.sort((x, y) => y.caseDist - x.caseDist);
  return { font: FONT_ID, sigma: opts.sigma ?? SIGMA, pad: PAD, gates: GATES, letters, pairs, reserved, chosen };
}

const f2 = (d: number): string => d.toFixed(2);
/** A distance, with '<' when it is under the gate, padded to a fixed width. */
const cell = (d: number, gate: number): string => `${f2(d)}${d < gate ? '<' : ' '}`;

export function formatReport(r: ScreenReport): string {
  const out: string[] = [];
  out.push(`letter-screen: ${r.font}, sigma ${r.sigma} px, pad ${r.pad} px; d = |blur(a) - blur(b)| / sqrt(mean ink)`);
  out.push("'<' marks a value under the plan's provisional gate (not calibrated against trials).", '');
  out.push(`Identity candidates (excluded: ${EXCLUDED}), by case distance d(l, L) [caseDist ${GATES.caseDist}]:`);
  out.push(`  forms  case   nearest shared [${GATES.vsShared}]   nearest reserved [${GATES.vsReserved}]`);
  for (const l of r.letters) {
    const s = `${l.nearestShared.form} vs ${l.nearestShared.glyph} ${cell(l.nearestShared.d, GATES.vsShared)}`;
    const v = `${l.nearestReserved.form} vs ${l.nearestReserved.glyph} ${cell(l.nearestReserved.d, GATES.vsReserved)}`;
    out.push(`  ${l.letter} ${l.letter.toUpperCase()}    ${cell(l.caseDist, GATES.caseDist)}  ${s.padEnd(22)}${v}`);
  }
  out.push('', `Species pairs, min over the 4 form pairs [speciesForms ${GATES.speciesForms}], closest 12:`);
  for (const p of r.pairs.slice(0, 12)) out.push(`  ${p.a}+${p.b}  ${cell(p.d, GATES.speciesForms)}  (${p.forms})`);
  out.push('Farthest 6:');
  for (const p of r.pairs.slice(-6).reverse()) out.push(`  ${p.a}+${p.b}  ${cell(p.d, GATES.speciesForms)}  (${p.forms})`);
  out.push('', `Reserved glyphs vs shared look-alikes [vsShared ${GATES.vsShared}]:`);
  for (const x of r.reserved) {
    const named = x.lookalikes.map((y) => `${y.glyph} ${cell(y.d, GATES.vsShared)}`).join('  ');
    out.push(`  ${x.glyph}   ${named.padEnd(18)}nearest shared ${x.nearestShared.glyph} ${cell(x.nearestShared.d, GATES.vsShared)}`);
  }
  if (r.chosen !== null) {
    out.push('', `Chosen set '${r.chosen.letters}': ${r.chosen.pass ? 'PASS' : 'FAIL'}`);
    for (const f of r.chosen.failures) out.push(`  ${f.gate}: ${f.letter} vs ${f.against} ${f2(f.d)} < ${GATES[f.gate]}`);
  }
  return out.join('\n');
}

function main(argv: readonly string[]): number {
  const args = parseArgs(argv, ['letters'], ['chosen']);
  const usage = 'usage: node tools/letter-screen.ts [--letters <set> | --chosen] [--json]';
  if (args.positional.length > 0 || (args.flags.has('chosen') && args.values.has('letters'))) throw new ToolError(usage, 2);
  const letters = args.flags.has('chosen') ? IDENTITY_LETTERS : args.values.get('letters');
  const r = screen(letters === undefined ? {} : { letters });
  emit(args.json, { ok: true, ...r }, formatReport(r));
  return r.chosen === null || r.chosen.pass ? 0 : 1;
}

runTool(import.meta.url, main);
