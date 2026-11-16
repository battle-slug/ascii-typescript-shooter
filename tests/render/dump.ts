// A text dump of one cast frame: header, per-ray spans, and sample maps.
// Used by the span and sample goldens (tests/golden/render/*.caster.txt).

import { BEYOND, SpanKind } from '../../src/core/render/contracts.ts';
import type { Caster, Pose } from '../../src/core/render/caster.ts';
import type { RenderYaw } from '../../src/core/math/angle.ts';
import { bearingOf } from '../../src/core/render/projection.ts';

const KIND = ['wall', 'floor', 'ceil', 'fog'];
const FACE = ['void', 'west', 'east', 'north', 'south', 'floor', 'ceil', '?'];
const B36 = '0123456789abcdefghijklmnopqrstuvwxyz';
const f4 = (x: number): string => (Number.isFinite(x) ? x.toFixed(4) : String(x));

export function dumpFrame(c: Caster, w: number, scene: string, pose: Pose, ry: RenderYaw, maxRange: number): string {
  const p = c.proj;
  const { rays, SR, spanIdx, v8, farOccluderDepth } = c.samples;
  const t = c.spans;
  const out: string[] = [
    `caster-dump=1 scene=${scene} N=${p.N} rows=${p.rows} SR=${SR} M=${p.M} col0=${ry.col0} frac=${ry.frac} ` +
      `pose=${pose.x},${pose.y},${pose.eyeZ} range=${maxRange} overflow=${c.stats.spanOverflow}`,
  ];
  for (let r = 0; r < rays; r++) {
    const g = 2 * bearingOf(p, ry.col0, (r >> 1) - 1) + (r & 1);
    out.push(`ray ${r} g=${g} spans=${t.count[r]} far=${f4(farOccluderDepth[r]!)}`);
    for (let i = 0; i < (t.count[r] ?? 0); i++) {
      const k = r * t.maxSpans + i;
      const surf = t.surf[k]!;
      const cell = surf >>> 3;
      const kind = t.kind[k]!;
      const where = surf === 0 ? 'void' : `(${cell % w},${Math.floor(cell / w)})/${FACE[surf & 7]}`;
      const geo = kind === SpanKind.floor || kind === SpanKind.ceil ? `z=${f4(t.planeZ[k]!)}` : `d=${f4(t.depth[k]!)} u=${t.u8[k]}`;
      out.push(`  ${B36[i]} ${KIND[kind]} ${where} [${f4(t.top[k]!)}, ${f4(t.bot[k]!)}) ${geo}`);
    }
  }
  out.push('spanIdx (one column per ray, top row first; ~ beyond range):');
  for (let sr = 0; sr < SR; sr++) {
    let line = '';
    for (let r = 0; r < rays; r++) {
      const si = spanIdx[r * SR + sr]!;
      line += si === BEYOND ? '~' : (B36[si] ?? '?');
    }
    out.push(line);
  }
  out.push('wall v8 >> 4 (hex; . not a wall):');
  for (let sr = 0; sr < SR; sr++) {
    let line = '';
    for (let r = 0; r < rays; r++) {
      const si = spanIdx[r * SR + sr]!;
      const wall = si !== BEYOND && t.kind[r * t.maxSpans + si] === SpanKind.wall;
      line += wall ? (v8[r * SR + sr]! >> 4).toString(16) : '.';
    }
    out.push(line);
  }
  return `${out.join('\n')}\n`;
}
