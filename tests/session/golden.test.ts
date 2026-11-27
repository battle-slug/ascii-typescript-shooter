// Frame goldens through the Session (task 0.9): the test level's start view
// in a portrait and a landscape LayoutPreset, the Stage 1 typesetter, tick 0
// of the turn-sweep replay, with the stand-in creatures in view (task 1.6). Characterizations: the behavior they back is in
// session.test.ts (the start frame is the typesetter on the start cast) and
// below. Accept a reviewed change with `npm run golden:accept`.
//
// The map in the view's lower-right corner (render/map-plate.ts, at the
// user's request, before Stage 2) is not in the cells, so the frame goldens
// leave it out. It has goldens of its own (tests/golden/map/<scene>.map.txt,
// core/dev-formats.ts mapGolden), written by golden:accept in Node and
// compared in the browsers (tests/determinism/map-goldens.shared.test.ts);
// their format is pinned at the end.

import { describe, expect, it } from 'vitest';
import { cellIndex, FG, FLAGS, GLYPH, ROLE, TEXEL_BYTES } from '../../src/core/cells/buffer.ts';
import { Role } from '../../src/core/cells/roles.ts';
import { parseFrame } from '../../src/core/cells/text.ts';
import { createSession, mapGolden } from '../../src/core/dev-formats.ts';
import { fovFor } from '../../src/core/layout/solve.ts';
import { parseLevel } from '../../src/core/level/format.ts';
import { castFrame, createCaster } from '../../src/core/render/caster.ts';
import { BEYOND, SpanKind } from '../../src/core/render/contracts.ts';
import { createProjection, renderYawFor } from '../../src/core/render/projection.ts';
import { cellLuminance } from '../../src/core/replay/flash-check.ts';
import type { Session } from '../../src/core/session.ts';
import { poseInto } from '../../src/core/sim/player.ts';
import { createSim } from '../../src/core/sim/state.ts';
import { MAX_RANGE } from '../../src/core/tuning.ts';
import { DEFAULT_RENDER_OPTIONS, optionBits, withOptions, type RenderOptions } from '../../src/core/options.ts';
import { presetLayout } from '../../src/core/layout/presets.ts';
import { expandReplay } from '../../src/core/replay/format.ts';
import { sessionForReplay } from '../../src/core/replay/run.ts';
import { SPECIES_LETTERS } from '../../src/core/typeset/classes.ts';
import { HURT_TINT } from '../../src/core/typeset/palette.gen.ts';
import { TONE_STEPS } from '../../src/core/typeset/tone-ramp.gen.ts';
import { readLevel, readReplay, replayPath } from '../../tools/lib/files.ts';
import { expectFrameGolden } from '../golden.ts';

const LEVEL = readLevel('typesetter-test');
const REPLAY = readReplay(replayPath('turn-sweep'));

/** The level text with static light digits a and b swapped in its [light] grid (the lit room is 'z', the dark room '3'). */
function swapLight(text: string, a: string, b: string): string {
  const lines = text.split('\n');
  for (let i = lines.indexOf('[light]') + 1; i < lines.length && !lines[i]!.startsWith('['); i++) {
    lines[i] = lines[i]!.replace(new RegExp(`[${a}${b}]`, 'g'), (ch) => (ch === a ? b : a));
  }
  return lines.join('\n');
}

/**
 * The luminance of the centre-row wall cells (architecture role: no actor or
 * outline) of the session's frame, by the room the wall belongs to: `near` the
 * lit room, `far` the dim and dark rooms (scene rectangles plus their walls).
 * The wall of each cell is the one the cast hits at the cell's first sample.
 */
function roomLuminance(s: Session, levelText: string): { near: number[]; far: number[] } {
  const lv = parseLevel(levelText);
  if (!lv.ok) throw new Error(lv.reason);
  const scene = (name: string) => {
    const r = lv.level.scenes.find((x) => x.name === name)!;
    return (x: number, y: number): boolean => x >= r.x0 - 1 && x <= r.x1 + 1 && y >= r.y0 - 1 && y <= r.y1 + 1;
  };
  const lit = scene('lit');
  const dim = scene('dim');
  const dark = scene('dark');
  const L = s.layout;
  const proj = createProjection(L.cols, L.rows, fovFor(L));
  const c = createCaster(proj);
  const sim = createSim(lv.level, 42);
  castFrame(c, sim.world.grid, poseInto(sim.player, { x: 0, y: 0, eyeZ: 0 }), renderYawFor(proj, sim.player.yaw), MAX_RANGE);
  const cells = s.frame('cells');
  expect(cells.meta.tick).toBe(0);
  const row = L.rows >> 1;
  const w = lv.level.grid.w;
  const near: number[] = [];
  const far: number[] = [];
  for (let col = 0; col < L.cols; col++) {
    const ray = 2 * (col + 1);
    const si = c.samples.spanIdx[ray * proj.SR + 4 * row] ?? BEYOND;
    const o = cellIndex(cells.meta.stride, col, row) * TEXEL_BYTES;
    if (si === BEYOND || cells.gpu[o + ROLE] !== Role.architecture) continue;
    const k = ray * c.spans.maxSpans + si;
    if (c.spans.kind[k] !== SpanKind.wall) continue;
    const cell = (c.spans.surf[k] ?? 0) >>> 3;
    const x = cell % w;
    const y = Math.floor(cell / w);
    const lum = cellLuminance(cells.gpu[o + GLYPH]!, cells.gpu[o + FG]!, cells.gpu[o + FLAGS]!);
    if (lit(x, y)) near.push(lum);
    else if (dim(x, y) || dark(x, y)) far.push(lum);
  }
  return { near, far };
}

describe.each(['pixel4a-portrait', 'pixel4a-landscape'])('start view, %s', (layout) => {
  const s = sessionForReplay(REPLAY, LEVEL, { name: 'turn-sweep', layout });
  const golden = s.frame('golden');

  it('is the preset grid at tick 0, shaded with most of the tone ramp', () => {
    const L = presetLayout(layout)!;
    const p = parseFrame(golden);
    expect(p.header).toMatchObject({ replay: 'turn-sweep', seed: 42, layout, degrade: 0 });
    expect(p.meta).toMatchObject({ cols: L.cols, rows: L.rows, tick: 0 });
    expect(new Set(s.frame('text').replace(/\n/g, '')).size).toBeGreaterThanOrEqual(TONE_STEPS - 2);
  });

  it('the near lit room is brighter than the far rooms at the centre row', () => {
    // The view east runs through the lit, dim and dark rooms. Every centre-row
    // wall cell of the lit room is brighter than every one of the dim and dark
    // rooms (cell luminance from glyph coverage and palette, as the flash
    // checker measures it).
    const { near, far } = roomLuminance(s, LEVEL);
    expect(near.length).toBeGreaterThanOrEqual(4);
    expect(far.length).toBeGreaterThanOrEqual(4);
    expect(Math.min(...near)).toBeGreaterThan(Math.max(...far));
  });

  it('negative control: with the lit and dark rooms’ static light swapped, the lit room is no longer brighter', () => {
    const swapped = swapLight(LEVEL, 'z', '3');
    const { near, far } = roomLuminance(createSession({ level: swapped, seed: 42, layout }), swapped);
    expect(near.length).toBeGreaterThanOrEqual(4);
    expect(Math.min(...near)).not.toBeGreaterThan(Math.max(...far));
  });

  it('shows the stand-in creatures in view at tick 0, unaware: lowercase identity letters', () => {
    const a = s.frame('annotated');
    const letters = a.entities.filter((e) => e.role === 'creatureLetter');
    expect(letters.length).toBeGreaterThan(0);
    for (const e of letters) {
      expect([SPECIES_LETTERS.hitscan, SPECIES_LETTERS.projectile]).toContain(e.glyph);
      expect(e.case).toBe('lower');
    }
    const ids = new Set(s.state().actors.map((c) => c.id));
    for (const e of a.entities) expect(ids.has(e.id)).toBe(true);
  });

  it('matches its golden', async () => {
    await expectFrameGolden(golden, `session/start.${layout}.frame.txt`, import.meta.url);
  });
});

/** A stress-replay tick inside its first rapid-fire hold. */
const STRESS_TICK = 60;
const STRESS = readReplay(replayPath('stress-arena'));
const STRESS_LEVEL = readLevel('stress-arena');

describe.each([
  ['reduced-flash', { reducedFlash: true }],
  ['reduced-motion', { reducedMotion: true }],
] as const)('%s, the stress replay at tick 60', (name, o: Partial<RenderOptions>) => {
  const at = (opts: Partial<RenderOptions>) => {
    const s = sessionForReplay(STRESS, STRESS_LEVEL, { name: 'stress-arena' });
    s.setOptions(opts);
    let t = 0;
    for (const run of STRESS.runs) {
      for (let i = 0; i < run.count && t < STRESS_TICK; i++, t++) s.step(run.intent, { render: 'every' });
      if (t >= STRESS_TICK) break;
    }
    return s;
  };
  const plain = at({});
  const s = at(o);

  it('is mid rapid fire: fire held on every tick so far', () => {
    expect(s.tick).toBe(STRESS_TICK);
    expect(expandReplay(STRESS).slice(0, STRESS_TICK).every((x) => x.fire === 1)).toBe(true);
  });

  it('Stage 1: every plane equals the default frame; only the option bit differs, and the header shows it', () => {
    expect(s.planeHashes()).toEqual(plain.planeHashes());
    const bits = optionBits(withOptions(DEFAULT_RENDER_OPTIONS, o));
    expect(bits).not.toBe(0);
    expect(parseFrame(s.frame('golden')).meta.options).toBe(bits);
    expect(s.frame('text')).toBe(plain.frame('text'));
  });

  it('shows tick 55’s hit on id5, at age 5 (R9): every cell of it in the tint, in the frame and in its golden', () => {
    const cv = s.frame('cells');
    const { cols, rows, stride } = cv.meta;
    const id5: number[] = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i = cellIndex(stride, c, r);
        const role = cv.gpu[i * TEXEL_BYTES + ROLE];
        if (cv.entity[i] === 5 && (role === Role.creatureLetter || role === Role.creatureBody)) id5.push(r * cols + c);
      }
    }
    expect(id5.length, 'id5 is on screen').toBeGreaterThan(0);
    for (const k of id5) expect(cv.gpu[cellIndex(stride, k % cols, Math.floor(k / cols)) * TEXEL_BYTES + FG], `cell ${k}`).toBe(HURT_TINT);
    // The golden as serialized: 'matches its golden' holds the committed file to this text. Under --update
    // (npm run golden:accept) Vitest writes the file only after the file's last test, so reading it here would
    // judge the stale golden and fail a correct re-bless.
    const golden = parseFrame(s.frame('golden'));
    const shown = id5.filter((k) => golden.semantic[k] === Role.creatureLetter || golden.semantic[k] === Role.creatureBody);
    expect(shown.length, 'its cells the golden shows').toBeGreaterThan(0);
    for (const k of shown) expect(golden.fg[k], `golden cell ${k}`).toBe(HURT_TINT);
  });

  it('matches its golden', async () => {
    await expectFrameGolden(s.frame('golden'), `session/stress-arena.${name}.frame.txt`, import.meta.url);
  });
});

describe('the map golden’s format (core/dev-formats.ts mapGolden)', () => {
  /** The cell format's base-64 digits (cells/text.ts): digit d is palette entry d. */
  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const s = sessionForReplay(REPLAY, LEVEL, { name: 'turn-sweep' });

  it('a header, map-format=1 then the run (replay, tick, layout, size and k), and size lines of size characters, `.` for black, else the base-64 digit of the palette entry: it reads back to the plate', () => {
    const text: string = mapGolden(s.map, { replay: 'turn-sweep', tick: s.tick, layout: s.layoutName });
    const lines = text.split('\n');
    const size = s.map.plate.size;
    expect(size).toBe(108);
    expect(lines.slice(0, 2)).toEqual(['map-format=1', 'replay=turn-sweep tick=0 layout=pixel4a-portrait size=108 k=3']);
    expect(lines.at(-1), 'a final newline').toBe('');
    const rows = lines.slice(2, -1);
    expect(rows).toHaveLength(size);
    expect(rows.every((r) => r.length === size && /^[.A-Za-z0-9+/]+$/.test(r))).toBe(true);
    const back = Uint8Array.from(rows.join(''), (ch) => (ch === '.' ? 0 : B64.indexOf(ch) + 1));
    expect(Buffer.from(back).equals(Buffer.from(s.map.plate.px.subarray(0, size * size)))).toBe(true);
    expect(new Set(rows.join('')).size, 'black, the rim, the walls and the arrowhead at least').toBeGreaterThanOrEqual(4);
  });

  it('a map of 2 px a world cell says k=2; no map (under 9 rows) is the header alone, size 0 and no k', () => {
    const small = createSession({ level: LEVEL, seed: 42, layout: { devW: 1366, devH: 216 } });
    expect(mapGolden(small.map, { replay: '-', tick: 0, layout: small.layoutName }).split('\n')[1]).toBe('replay=- tick=0 layout=custom size=36 k=2');
    const none = createSession({ level: LEVEL, seed: 42, layout: { devW: 2560, devH: 262 } });
    expect(none.map.plate.size).toBe(0);
    expect(mapGolden(none.map, { replay: '-', tick: 0, layout: none.layoutName })).toBe('map-format=1\nreplay=- tick=0 layout=custom size=0 k=-\n');
  });

  it('refuses a header token with a space and a plate value that is no palette entry', () => {
    expect(() => mapGolden(s.map, { replay: 'turn sweep', tick: 0, layout: 'pixel4a-portrait' })).toThrow(RangeError);
    const plate = { size: 12, px: new Uint8Array(144).fill(65) };
    expect(() => mapGolden({ plate }, { replay: '-', tick: 0, layout: '-' })).toThrow(RangeError);
  });
});
