// Placeholder typesetter (task 0.7): just enough to put a shaded frame on screen
// before the real passes exist (typeset/light.ts, typesetter.ts in Phase 1).
//
// Per sample: the static light of the surface's lit side (a wall face's open
// neighbour; a floor or ceiling's own cell) times FOG at the sample depth, written
// to SampleBuffer.light. Per cell: the mean of its 8 samples (2 rays × 4 sample
// rows) picks a tone-ramp glyph and a shade, and the surface most of them see
// picks the palette family (walls stone, floors floor, ceilings ceiling; ties
// go to the wall, then the floor). Spare columns are written too.

import { createFrameMeta, writeCell, type CellBuffer } from '../cells/buffer.ts';
import { Role } from '../cells/roles.ts';
import type { Level } from '../level/format.ts';
import { simYaw, type RenderYaw, type SimYaw } from '../math/angle.ts';
import { FOG } from '../math/trig-table.gen.ts';
import type { Caster } from '../render/caster.ts';
import { BEYOND, Face, SpanKind, type Pose, type WorldGrid } from '../render/contracts.ts';
import { depthAt } from '../render/depth.ts';
import { EYE_HEIGHT, FOG_SIZE, FOG_STEPS_PER_CELL } from '../tuning.ts';
import { Family, SHADES } from './palette.gen.ts';
import { TONE_GLYPHS, TONE_STEPS } from './tone-ramp.gen.ts';

/** WorldGrid heights are in 1/16 cell. */
const HEIGHT_UNITS = 16;

/** Glyph for a mean light 0–255: the tone ramp, least ink first. */
export const meanLightGlyph = (mean: number): number => TONE_GLYPHS[Math.min(TONE_STEPS - 1, (mean * TONE_STEPS) >> 8)] ?? 0;

/** Shade 0–3 for a mean light 0–255. */
const meanLightShade = (mean: number): number => mean >> 6;

/** The palette family of a cell from its sample counts per surface kind. */
const surfaceFamily = (walls: number, floors: number, ceils: number): number =>
  walls >= floors && walls >= ceils ? Family.stone : floors >= ceils ? Family.floor : Family.ceiling;

/** The open cell a wall face looks out to (its lit side), or −1 off the grid. */
function litSide(g: WorldGrid, cell: number, face: number): number {
  const x = cell % g.w;
  const y = (cell - x) / g.w;
  const nx = face === Face.west ? x - 1 : face === Face.east ? x + 1 : x;
  const ny = face === Face.north ? y - 1 : face === Face.south ? y + 1 : y;
  return nx < 0 || ny < 0 || nx >= g.w || ny >= g.h ? -1 : ny * g.w + nx;
}

/** The SpanKind sample `sr` of `ray` sees, or −1 beyond every span. */
function sampleKind(c: Caster, ray: number, sr: number): number {
  const si = c.samples.spanIdx[ray * c.proj.SR + sr] ?? BEYOND;
  return si === BEYOND ? -1 : (c.spans.kind[ray * c.spans.maxSpans + si] ?? -1);
}

function sampleLight(c: Caster, g: WorldGrid, ray: number, sr: number): number {
  const si = c.samples.spanIdx[ray * c.proj.SR + sr] ?? BEYOND;
  if (si === BEYOND) return 0;
  const t = c.spans;
  const k = ray * t.maxSpans + si;
  const surf = t.surf[k] ?? 0;
  const kind = t.kind[k];
  if (surf === 0 || kind === SpanKind.fog) return 0;
  const cell = surf >>> 3;
  const src = kind === SpanKind.wall ? litSide(g, cell, surf & 7) : cell;
  if (src < 0) return 0;
  const depth = depthAt(c, ray, sr);
  const fog = FOG[Math.min(FOG_SIZE - 1, (depth * FOG_STEPS_PER_CELL) | 0)] ?? 0;
  return ((g.staticLight[src] ?? 0) * fog + 127) / 255 | 0;
}

/**
 * Typesets the cast frame in `c` into `buf` (cols = c.proj.N, rows = c.proj.rows),
 * spares included, and replaces buf.meta whole. `options` is FrameMeta.options
 * (core/options.ts optionBits); the placeholder draws the same cells for all of them.
 */
export function typesetPlaceholder(c: Caster, g: WorldGrid, ry: RenderYaw, tick: number, layoutId: number, buf: CellBuffer, options = 0): void {
  const { N, rows, SR, M } = c.proj;
  const light = c.samples.light;
  for (let ray = 0; ray < c.samples.rays; ray++) for (let sr = 0; sr < SR; sr++) light[ray * SR + sr] = sampleLight(c, g, ray, sr);
  for (let col = -1; col <= N; col++) {
    const r0 = 2 * (col + 1) * SR;
    const r1 = r0 + SR;
    for (let row = 0; row < rows; row++) {
      let sum = 0;
      let any = false;
      // Sample counts per surface kind (wall, floor, ceil), of both rays.
      let walls = 0;
      let floors = 0;
      let ceils = 0;
      for (let k = 4 * row; k < 4 * row + 4; k++) {
        sum += (light[r0 + k] ?? 0) + (light[r1 + k] ?? 0);
        any = any || c.samples.spanIdx[r0 + k] !== BEYOND || c.samples.spanIdx[r1 + k] !== BEYOND;
        for (let r = 0; r < 2; r++) {
          const kind = sampleKind(c, 2 * (col + 1) + r, k);
          if (kind === SpanKind.wall) walls++;
          else if (kind === SpanKind.floor) floors++;
          else if (kind === SpanKind.ceil) ceils++;
        }
      }
      const mean = sum >> 3;
      writeCell(buf, col, row, meanLightGlyph(mean), surfaceFamily(walls, floors, ceils) * SHADES + meanLightShade(mean), any ? Role.architecture : Role.empty, 0);
    }
  }
  buf.meta = createFrameMeta({ cols: N, rows, M, col0: ry.col0, frac: ry.frac, tick, layoutId, options });
}

export interface Start {
  readonly pose: Pose;
  readonly yaw: SimYaw;
}

/** The player thing's pose: position, eye EYE_HEIGHT above its cell's floor, facing in BAM. */
export function playerStart(level: Level): Start {
  const p = level.things.find((t) => t.kind === 'player');
  const g = level.grid;
  const x = p?.x ?? g.w / 2;
  const y = p?.y ?? g.h / 2;
  const cell = Math.floor(y) * g.w + Math.floor(x);
  const eyeZ = ((g.floorH[cell] ?? 0) + EYE_HEIGHT) / HEIGHT_UNITS;
  return { pose: { x, y, eyeZ }, yaw: simYaw(Math.round(((p?.deg ?? 0) / 360) * 4294967296)) };
}
