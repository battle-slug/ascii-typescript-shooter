// Small test levels for the caster tests, written in the level text format.

import { parseLevel, type Level } from '../../src/core/level/format.ts';
import { SpanKind, type WorldGrid } from '../../src/core/render/contracts.ts';
import type { Caster } from '../../src/core/render/caster.ts';

export interface Spec {
  plan: string[];
  floor?: string[];
  ceil?: string[];
  light?: string[];
  tags?: string[];
  things?: string[];
  links?: string[];
}

/** Builds a level; floor defaults to digit 0 and ceil to digit 8 (2 cells) on open cells. */
export function level(s: Spec): Level {
  const solid = (c: string): boolean => c === '#' || c === '%' || c === ' ';
  const fill = (d: string): string[] => s.plan.map((row) => [...row].map((c) => (solid(c) ? '0' : d)).join(''));
  const text = [
    '#level format=v1 id=t',
    '[plan]',
    ...s.plan,
    '[floor]',
    ...(s.floor ?? fill('0')),
    '[ceil]',
    ...(s.ceil ?? fill('8')),
    ...(s.light === undefined ? [] : ['[light]', ...s.light]),
    ...(s.tags === undefined ? [] : ['[tags]', ...s.tags]),
    '[things]',
    ...(s.things ?? ['player 1.5 1.5']),
    ...(s.links === undefined ? [] : ['[links]', ...s.links]),
    '',
  ].join('\n');
  const r = parseLevel(text);
  if (!r.ok) throw new Error(`level: ${r.line}:${r.col}: ${r.reason}`);
  return r.level;
}

export const grid = (s: Spec): WorldGrid => level(s).grid;

/** A row of `#`, then `open` cells, then `#`, framed by solid rows (y = 1 is the open row). */
export function corridor(open: string, floor?: string, ceil?: string): Spec {
  const wall = '#'.repeat(open.length + 2);
  const solidRow = '0'.repeat(open.length + 2);
  const spec: Spec = { plan: [wall, `#${open}#`, wall] };
  if (floor !== undefined) spec.floor = [solidRow, `0${floor}0`, solidRow];
  if (ceil !== undefined) spec.ceil = [solidRow, `0${ceil}0`, solidRow];
  return spec;
}

export interface SpanView {
  kind: number;
  surf: number;
  cell: number;
  face: number;
  depth: number;
  planeZ: number;
  top: number;
  bot: number;
  u8: number;
  normal: number;
}

/** The spans of one ray, near to far. */
export function spansOf(c: Caster, ray: number): SpanView[] {
  const t = c.spans;
  const out: SpanView[] = [];
  for (let i = 0; i < (t.count[ray] ?? 0); i++) {
    const k = ray * t.maxSpans + i;
    const surf = t.surf[k] ?? 0;
    out.push({
      kind: t.kind[k] ?? -1,
      surf,
      cell: surf >>> 3,
      face: surf & 7,
      depth: t.depth[k] ?? NaN,
      planeZ: t.planeZ[k] ?? NaN,
      top: t.top[k] ?? NaN,
      bot: t.bot[k] ?? NaN,
      u8: t.u8[k] ?? 0,
      normal: t.normal[k] ?? 0,
    });
  }
  return out;
}

export const walls = (c: Caster, ray: number): SpanView[] => spansOf(c, ray).filter((s) => s.kind === SpanKind.wall);
