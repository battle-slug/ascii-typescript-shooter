// The Stage 1 typesetter (task 1.3; plan: "Typesetter passes"): the light pass
// (typeset/light.ts), then the tone path for every surface cell: the mean light
// of its 8 samples picks a (glyph, shade) step of its family's tone ladder
// (typeset/tone.ts), the surface most of its samples see picks the family.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createCellBuffer, FG, GLYPH, ROLE, TEXEL_BYTES, cellIndex, type CellBuffer } from '../../src/core/cells/buffer.ts';
import { Role } from '../../src/core/cells/roles.ts';
import { serializeFrame, toClipboardText } from '../../src/core/cells/text.ts';
import { presetLayout } from '../../src/core/layout/presets.ts';
import { fovFor } from '../../src/core/layout/solve.ts';
import { parseLevel } from '../../src/core/level/format.ts';
import { simYaw } from '../../src/core/math/angle.ts';
import { castFrame, createCaster } from '../../src/core/render/caster.ts';
import { BEYOND, createActorView, createHurtView, SpanKind, type HurtView, type Pose } from '../../src/core/render/contracts.ts';
import { createProjection, renderYawFor } from '../../src/core/render/projection.ts';
import { LightKind, type LightEvent } from '../../src/core/sim/lights.ts';
import { poseInto } from '../../src/core/sim/player.ts';
import { createSim } from '../../src/core/sim/state.ts';
import { findR3Violation } from '../../src/core/typeset/classes.ts';
import { Family, HURT_TINT, SHADES } from '../../src/core/typeset/palette.gen.ts';
import { LADDER_GLYPH, LADDER_SHADE, LADDER_STEPS, toneStep } from '../../src/core/typeset/tone.ts';
import { createTypesetter, typesetFrame } from '../../src/core/typeset/typesetter.ts';
import { DEGRADE_MAX } from '../../src/core/options.ts';
import { FOV_LANDSCAPE_DEG, FOV_PORTRAIT_DEG, MAX_RANGE } from '../../src/core/tuning.ts';
import { level } from '../render/scene.ts';

describe('fovFor', () => {
  it('is the provisional P7 FOV by orientation', () => {
    expect(fovFor(presetLayout('iphone11-portrait')!)).toBe(FOV_PORTRAIT_DEG);
    expect(fovFor(presetLayout('desktop-1920')!)).toBe(FOV_LANDSCAPE_DEG);
  });
});

describe('typesetFrame', () => {
  const ROOM = ['#######', '#.....#', '#.....#', '#.....#', '#######'];
  const POSE: Pose = { x: 1.5, y: 2.5, eyeZ: 0.625 };

  function frame(lightDigit: string, yaw = 0, events: readonly LightEvent[] = [], degradeStep = 0) {
    const lv = level({ plan: ROOM, things: ['player 1.5 2.5'] });
    lv.grid.staticLight.fill(Math.round((parseInt(lightDigit, 36) * 255) / 35));
    const proj = createProjection(12, 6, 70);
    const c = createCaster(proj);
    const ry = renderYawFor(proj, simYaw(yaw));
    castFrame(c, lv.grid, POSE, ry, MAX_RANGE);
    const buf = createCellBuffer({ cols: 12, rows: 6, M: proj.M });
    const ts = createTypesetter(c);
    typesetFrame(ts, c, lv.grid, POSE, ry, events, events.length, 7, 3, buf, 0, degradeStep, createActorView(0));
    return { c, buf, proj, ry };
  }
  const at = (buf: ReturnType<typeof frame>['buf'], col: number, row: number, k: number): number => buf.gpu[cellIndex(buf.meta.stride, col, row) * TEXEL_BYTES + k]!;

  it('a dark room is all spaces; a lit room has ink', () => {
    expect(toClipboardText(frame('0').buf).trim()).toBe('');
    expect(toClipboardText(frame('z').buf).replace(/[ \n]/g, '').length).toBeGreaterThan(0);
  });

  it('writes the spare columns too, and replaces the meta whole (col0, frac, M, tick, layoutId)', () => {
    const { buf, proj, ry } = frame('z');
    expect(buf.meta).toMatchObject({ cols: 12, rows: 6, col0: ry.col0, frac: ry.frac, M: proj.M, tick: 7, layoutId: 3 });
    for (const c of [-1, 12]) expect(at(buf, c, 2, ROLE)).toBe(Role.architecture);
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
        expect(Math.floor(at(buf, col, row, FG) / SHADES), `cell (${col}, ${row})`).toBe(want[kind]);
        seen.add(kind);
      }
    }
    expect(seen.size).toBe(3); // the frame shows all three surfaces
  });

  it('the tone path: each cell is its family’s ladder step for the mean light of its 8 samples', () => {
    const { c, buf, proj } = frame('k');
    for (let col = -1; col <= 12; col++) {
      for (let row = 0; row < 6; row++) {
        let sum = 0;
        for (const ray of [2 * (col + 1), 2 * (col + 1) + 1]) for (let k = 4 * row; k < 4 * row + 4; k++) sum += c.samples.light[ray * proj.SR + k]!;
        const f = Math.floor(at(buf, col, row, FG) / SHADES);
        const step = toneStep(f, sum >> 3);
        expect(at(buf, col, row, GLYPH), `cell (${col}, ${row})`).toBe(LADDER_GLYPH[f * LADDER_STEPS + step]);
        expect(at(buf, col, row, FG) % SHADES).toBe(LADDER_SHADE[f * LADDER_STEPS + step]);
      }
    }
  });

  it('fog: a near wall is drawn with a brighter ladder step than a far one in the same light', () => {
    const step = (yaw: number): number => {
      const { buf } = frame('z', yaw);
      const f = Math.floor(at(buf, 6, 2, FG) / SHADES);
      for (let s = 0; s < LADDER_STEPS; s++) if (LADDER_GLYPH[f * LADDER_STEPS + s] === at(buf, 6, 2, GLYPH) && LADDER_SHADE[f * LADDER_STEPS + s] === at(buf, 6, 2, FG) % SHADES) return s;
      return -1;
    };
    const east = step(0); // the far wall, 4.5 cells
    const west = step(2 ** 31); // the near wall, 0.5 cells
    expect(west).toBeGreaterThan(east);
    expect(east).toBeGreaterThan(0);
  });

  it('a dynamic light brightens the surfaces it reaches (R8), at every degrade step, and keeps R3', () => {
    const lamp: LightEvent = { tick: 7, x: 4.5, y: 2.5, radius: 3, intensity: 200, kind: LightKind.lamp };
    for (let step = 0; step <= DEGRADE_MAX; step++) {
      const dark = frame('5', 0, [], step);
      const lit = frame('5', 0, [lamp], step);
      expect(toClipboardText(lit.buf), `step ${step}`).not.toBe(toClipboardText(dark.buf));
      expect(findR3Violation(lit.buf)).toBeNull();
      expect(lit.buf.meta).toEqual(dark.buf.meta);
    }
  });
});

describe('the test level, player start', () => {
  const PATH = fileURLToPath(new URL('../../levels/typesetter-test.txt', import.meta.url));
  const parsed = parseLevel(readFileSync(PATH, 'utf8'));
  if (!parsed.ok) throw new Error(parsed.reason);
  const lv = parsed.level;

  it('renders as shaded ASCII (golden)', async () => {
    const L = presetLayout('iphonese2-landscape')!;
    const proj = createProjection(L.cols, L.rows, fovFor(L));
    const c = createCaster(proj);
    const sim = createSim(lv, 0);
    const pose = poseInto(sim.player, { x: 0, y: 0, eyeZ: 0 });
    const ry = renderYawFor(proj, sim.player.yaw);
    castFrame(c, sim.world.grid, pose, ry, MAX_RANGE);
    const buf = createCellBuffer({ cols: L.cols, rows: L.rows, M: proj.M });
    typesetFrame(createTypesetter(c), c, sim.world.grid, pose, ry, sim.lights.events, sim.lights.count, 0, 0, buf, 0, 0, sim.actors);
    const text = toClipboardText(buf);
    expect(new Set(text.replace(/\n/g, '')).size).toBeGreaterThanOrEqual(4); // several tone steps, not a blank frame
    await expect(serializeFrame(buf, { header: { layout: 'iphonese2-landscape' } })).toMatchFileSnapshot('../golden/typeset/start.frame.txt');
  });
});

describe('the frame’s hit cues (render/contracts.ts HurtView)', () => {
  it('typesetFrame takes them last and passes them to the actor pass: null, or a view with no hit and no dying row, draws none; a view with every creature hit draws each in the tint, in the same cells', () => {
    const PATH = fileURLToPath(new URL('../../levels/typesetter-test.txt', import.meta.url));
    const parsed = parseLevel(readFileSync(PATH, 'utf8'));
    if (!parsed.ok) throw new Error(parsed.reason);
    const L = presetLayout('pixel4a-portrait')!;
    const proj = createProjection(L.cols, L.rows, fovFor(L));
    const c = createCaster(proj);
    const sim = createSim(parsed.level, 0);
    expect(sim.actors.count, 'creatures in view').toBeGreaterThan(0);
    const pose = poseInto(sim.player, { x: 0, y: 0, eyeZ: 0 });
    const ry = renderYawFor(proj, sim.player.yaw);
    const frame = (h: HurtView | null): CellBuffer => {
      castFrame(c, sim.world.grid, pose, ry, MAX_RANGE);
      const buf = createCellBuffer({ cols: L.cols, rows: L.rows, M: proj.M });
      typesetFrame(createTypesetter(c), c, sim.world.grid, pose, ry, sim.lights.events, sim.lights.count, 0, 0, buf, 0, 0, sim.actors, undefined, undefined, undefined, null, null, h);
      return buf;
    };
    const bytes = (b: CellBuffer): Uint8Array => Uint8Array.from([...b.gpu, ...new Uint8Array(b.entity.buffer), ...new Uint8Array(b.depth.buffer)]);
    const none = frame(null);
    expect(bytes(frame(createHurtView(sim.act.n))), 'an empty view').toEqual(bytes(none));
    // Every creature hit this tick.
    const hurt = createHurtView(sim.act.n);
    hurt.age.fill(0);
    const hit = frame(hurt);
    const creatureCells = (b: CellBuffer): Map<number, number> => {
      const out = new Map<number, number>();
      for (let i = 0; i < b.entity.length; i++) {
        const role = b.gpu[i * TEXEL_BYTES + ROLE];
        if (role === Role.creatureLetter || role === Role.creatureBody) out.set(i, b.gpu[i * TEXEL_BYTES + FG]!);
      }
      return out;
    };
    const [before, after] = [creatureCells(none), creatureCells(hit)];
    expect(before.size, 'creature cells drawn').toBeGreaterThan(0);
    expect([...after.keys()], 'the same cells').toEqual([...before.keys()]);
    for (const [i, fg] of after) expect(fg, `cell ${i}`).toBe(HURT_TINT);
    expect([...before.values()].some((fg) => fg === HURT_TINT), 'unhit, none in the tint').toBe(false);
  });
});
