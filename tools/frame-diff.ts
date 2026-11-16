// Prints two golden frames side by side with a `^` mask under every changed
// cell (glyph, fg or semantic plane). Vitest golden failures put this text in
// their message (tests/golden.ts).
//
// Usage: node tools/frame-diff.ts <a.frame.txt> <b.frame.txt> [--json]
// Exit codes: 0 the frames are equal, 1 they differ, 2 usage or unreadable input.
// --json prints { ok, same, changed, planes, first, header } on one line
// (ok: false with a reason on exit 2).

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GLYPH_CHARS, parseFrame, ROW_END, type ParsedFrame } from '../src/core/cells/text.ts';

export interface FrameDiff {
  readonly same: boolean;
  /** Cells that differ in any plane. */
  readonly changed: number;
  readonly planes: { readonly glyph: number; readonly fg: number; readonly semantic: number };
  /** The first changed cell, row-major. */
  readonly first: { readonly col: number; readonly row: number } | null;
  /** Header fields that differ, as `key: a vs b`. */
  readonly header: readonly string[];
  readonly text: string;
}

const HEADER_KEYS = ['replay', 'seed', 'layout', 'degrade', 'font', 'ramp', 'palette', 'tuning', 'lut'] as const;
const META_KEYS = ['tick', 'options', 'viewRow0', 'viewRows', 'col0', 'frac', 'M', 'layoutId'] as const;

function headerDiffs(a: ParsedFrame, b: ParsedFrame): string[] {
  const out: string[] = [];
  for (const k of HEADER_KEYS) if (a.header[k] !== b.header[k]) out.push(`${k}: ${a.header[k]} vs ${b.header[k]}`);
  for (const k of META_KEYS) if (a.meta[k] !== b.meta[k]) out.push(`${k}: ${a.meta[k]} vs ${b.meta[k]}`);
  return out;
}

/** Diffs two serialized golden frames. Throws if either does not parse. */
export function diffFrames(aText: string, bText: string, labels: readonly [string, string] = ['a', 'b']): FrameDiff {
  const a = parseFrame(aText);
  const b = parseFrame(bText);
  const header = headerDiffs(a, b);
  const lines: string[] = [`--- ${labels[0]}`, `+++ ${labels[1]}`, ...header];
  if (a.meta.cols !== b.meta.cols || a.meta.rows !== b.meta.rows) {
    lines.push(`geometry: ${a.meta.cols}x${a.meta.rows} vs ${b.meta.cols}x${b.meta.rows}`);
    return { same: false, changed: -1, planes: { glyph: -1, fg: -1, semantic: -1 }, first: null, header, text: lines.join('\n') };
  }
  const { cols, rows } = a.meta;
  const planes = { glyph: 0, fg: 0, semantic: 0 };
  let changed = 0;
  let first: { col: number; row: number } | null = null;
  const gap = '  ';
  const offset = cols + ROW_END.length + gap.length;
  for (let r = 0; r < rows; r++) {
    let ra = '';
    let rb = '';
    const mask: number[] = [];
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      ra += GLYPH_CHARS[a.glyph[i] ?? 0] ?? '?';
      rb += GLYPH_CHARS[b.glyph[i] ?? 0] ?? '?';
      const dg = a.glyph[i] !== b.glyph[i];
      const df = a.fg[i] !== b.fg[i];
      const ds = a.semantic[i] !== b.semantic[i];
      if (dg) planes.glyph++;
      if (df) planes.fg++;
      if (ds) planes.semantic++;
      if (dg || df || ds) {
        changed++;
        mask.push(c);
        first ??= { col: c, row: r };
      }
    }
    lines.push(`${ra}${ROW_END}${gap}${rb}${ROW_END}`);
    if (mask.length > 0) {
      const m = Array.from({ length: offset + cols }, () => ' ');
      for (const c of mask) m[c] = m[offset + c] = '^';
      lines.push(m.join('').trimEnd());
    }
  }
  const same = changed === 0 && header.length === 0;
  lines.push(same ? 'frames are equal' : `${changed} cell(s) differ (glyph ${planes.glyph}, fg ${planes.fg}, semantic ${planes.semantic})`);
  return { same, changed, planes, first, header, text: lines.join('\n') };
}

function main(argv: readonly string[]): number {
  const json = argv.includes('--json');
  const files = argv.filter((x) => !x.startsWith('--'));
  const fail = (reason: string): number => {
    if (json) process.stdout.write(`${JSON.stringify({ ok: false, reason })}\n`);
    else process.stderr.write(`frame-diff: ${reason}\n`);
    return 2;
  };
  if (files.length !== 2) return fail('usage: node tools/frame-diff.ts <a.frame.txt> <b.frame.txt> [--json]');
  let d: FrameDiff;
  try {
    const [fa, fb] = files as [string, string];
    d = diffFrames(readFileSync(fa, 'utf8'), readFileSync(fb, 'utf8'), [fa, fb]);
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
  if (json) {
    const { text: _text, ...rest } = d;
    process.stdout.write(`${JSON.stringify({ ok: true, ...rest })}\n`);
  } else process.stdout.write(`${d.text}\n`);
  return d.same ? 0 : 1;
}

const entry = process.argv[1];
if (entry !== undefined && resolve(entry) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
