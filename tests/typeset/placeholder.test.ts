// Placeholder typesetter (task 0.7): mean light of a cell's 8 caster samples,
// mapped through the tone ramp, so a frame appears before the real typesetter.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createCellBuffer, FG, GLYPH, ROLE, TEXEL_BYTES, cellIndex } from '../../src/core/cells/buffer.ts';
import { Role } from '../../src/core/cells/roles.ts';
import { serializeFrame, toClipboardText } from '../../src/core/cells/text.ts';
import { presetLayout } from '../../src/core/layout/presets.ts';
import { fovFor } from '../../src/core/layout/solve.ts';
import { parseLevel } from '../../src/core/level/format.ts';
import { simYaw } from '../../src/core/math/angle.ts';
import { castFrame, createCaster } from '../../src/core/render/caster.ts';
import { BEYOND, SpanKind } from '../../src/core/render/contracts.ts';
import { createProjection, renderYawFor } from '../../src/core/render/projection.ts';
import { createWorld } from '../../src/core/sim/world.ts';
import { Family, SHADES } from '../../src/core/typeset/palette.gen.ts';
import { meanLightGlyph, playerStart, typesetPlaceholder } from '../../src/core/typeset/placeholder.ts';
import { TONE_GLYPHS, TONE_STEPS } from '../../src/core/typeset/tone-ramp.gen.ts';
import { EYE_HEIGHT, FOV_LANDSCAPE_DEG, FOV_PORTRAIT_DEG, MAX_RANGE } from '../../src/core/tuning.ts';
import { level } from '../render/scene.ts';

describe('meanLightGlyph', () => {
  it('maps 0 to the ramp start, 255 to its end, monotonically', () => {
    expect(meanLightGlyph(0)).toBe(TONE_GLYPHS[0]);
    expect(meanLightGlyph(255)).toBe(TONE_GLYPHS[TONE_STEPS - 1]);
    const steps: number[] = [];
    for (let m = 0; m < 256; m++) steps.push([...TONE_GLYPHS].indexOf(meanLightGlyph(m)));
    for (let i = 1; i < steps.length; i++) expect(steps[i]!).toBeGreaterThanOrEqual(steps[i - 1]!);
    expect(new Set(steps).size).toBe(TONE_STEPS);
  });
});

describe('fovFor', () => {
  it('is the provisional P7 FOV by orientation', () => {
    expect(fovFor(presetLayout('iphone11-portrait')!)).toBe(FOV_PORTRAIT_DEG);
    expect(fovFor(presetLayout('desktop-1920')!)).toBe(FOV_LANDSCAPE_DEG);
  });
});

describe('typesetPlaceholder', () => {
  const ROOM = ['#######', '#.....#', '#.....#', '#.....#', '#######'];

  function frame(lightDigit: string, yaw = 0) {
    const lv = level({ plan: ROOM, things: ['player 1.5 2.5'] });
    lv.grid.staticLight.fill(Math.round((parseInt(lightDigit, 36) * 255) / 35));
    const proj = createProjection(12, 6, 70);
    const c = createCaster(proj);
    const ry = renderYawFor(proj, simYaw(yaw));
    castFrame(c, lv.grid, { x: 1.5, y: 2.5, eyeZ: 0.625 }, ry, MAX_RANGE);
    const buf = createCellBuffer({ cols: 12, rows: 6, M: proj.M });
    typesetPlaceholder(c, lv.grid, ry, 7, 3, buf);
    return { c, buf, proj, ry };
  }

  it('a dark room is all spaces; a lit room has ink', () => {
    expect(toClipboardText(frame('0').buf).trim()).toBe('');
    expect(toClipboardText(frame('z').buf).replace(/[ \n]/g, '').length).toBeGreaterThan(0);
  });

  it('writes the spare columns too, and replaces the meta whole (col0, frac, M, tick, layoutId)', () => {
    const { buf, proj, ry } = frame('z');
    expect(buf.meta).toMatchObject({ cols: 12, rows: 6, col0: ry.col0, frac: ry.frac, M: proj.M, tick: 7, layoutId: 3 });
    for (const c of [-1, 12]) {
      const o = cellIndex(buf.meta.stride, c, 2) * TEXEL_BYTES;
      expect(buf.gpu[o + ROLE]).toBe(Role.architecture);
    }
  });

  it('colours a cell by the surface most of its samples see: walls stone, floors floor, ceilings ceiling', () => {
    const { c, buf, proj } = frame('z');
    const want = { [SpanKind.wall]: Family.stone, [SpanKind.floor]: Family.floor, [SpanKind.ceil]: Family.ceiling } as Record<number, number>;
    const seen = new Set<number>();
    for (let col = 0; col < 12; col++) {
      for (let row = 0; row < 6; row++) {
        const count = [0, 0, 0];
        for (const ray of [2 * (col + 1), 2 * (col + 1) + 1]) {
          for (let k = 4 * row; k < 4 * row + 4; k++) {
            const si = c.samples.spanIdx[ray * proj.SR + k]!;
            if (si !== BEYOND) count[c.spans.kind[ray * c.spans.maxSpans + si]!]!++;
          }
        }
        const kind = count[0]! >= count[1]! && count[0]! >= count[2]! ? SpanKind.wall : count[1]! >= count[2]! ? SpanKind.floor : SpanKind.ceil;
        const fg = buf.gpu[cellIndex(buf.meta.stride, col, row) * TEXEL_BYTES + FG]!;
        expect(Math.floor(fg / SHADES), `cell (${col}, ${row})`).toBe(want[kind]);
        seen.add(kind);
      }
    }
    expect(seen.size).toBe(3); // the frame shows all three surfaces
  });

  it('writes the per-sample light it averaged into the SampleBuffer', () => {
    const { c } = frame('z');
    expect(c.samples.light.some((v) => v > 0)).toBe(true);
  });

  it('fog: a near wall is brighter than a far one in the same light', () => {
    const tone = (yaw: number): number => {
      const { buf } = frame('z', yaw);
      return [...TONE_GLYPHS].indexOf(buf.gpu[cellIndex(buf.meta.stride, 6, 2) * TEXEL_BYTES + GLYPH]!);
    };
    const east = tone(0); // the far wall, 4.5 cells
    const west = tone(2 ** 31); // the near wall, 0.5 cells
    expect(west).toBeGreaterThan(east);
    expect(east).toBeGreaterThan(0);
  });
});

describe('the test level, player start', () => {
  const PATH = fileURLToPath(new URL('../../levels/typesetter-test.txt', import.meta.url));
  const parsed = parseLevel(readFileSync(PATH, 'utf8'));
  if (!parsed.ok) throw new Error(parsed.reason);
  const lv = parsed.level;

  it('playerStart reads the player thing: position, facing in BAM, eye above the floor', () => {
    const st = playerStart(lv);
    const p = lv.things.find((t) => t.kind === 'player')!;
    expect({ x: st.pose.x, y: st.pose.y }).toEqual({ x: p.x, y: p.y });
    expect(st.yaw).toBe(simYaw(Math.round((p.deg / 360) * 2 ** 32)));
    const cell = Math.floor(p.y) * lv.grid.w + Math.floor(p.x);
    expect(st.pose.eyeZ).toBe((lv.grid.floorH[cell]! + EYE_HEIGHT) / 16);
  });

  it('renders as shaded ASCII (golden)', async () => {
    const L = presetLayout('iphonese2-landscape')!;
    const proj = createProjection(L.cols, L.rows, fovFor(L));
    const c = createCaster(proj);
    const world = createWorld(lv);
    const st = playerStart(lv);
    const ry = renderYawFor(proj, st.yaw);
    castFrame(c, world.grid, st.pose, ry, MAX_RANGE);
    const buf = createCellBuffer({ cols: L.cols, rows: L.rows, M: proj.M });
    typesetPlaceholder(c, world.grid, ry, 0, 0, buf);
    const text = toClipboardText(buf);
    expect(new Set(text.replace(/\n/g, '')).size).toBeGreaterThanOrEqual(4); // several tone steps, not a blank frame
    await expect(serializeFrame(buf, { header: { layout: 'iphonese2-landscape' } })).toMatchFileSnapshot('../golden/typeset/start.frame.txt');
  });
});
