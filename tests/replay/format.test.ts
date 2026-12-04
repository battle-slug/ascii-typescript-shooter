import { describe, expect, it, vi } from 'vitest';
import { nextBelow, nextU32, stream } from '../../src/core/math/rng.ts';
import {
  compressIntents,
  expandReplay,
  parseReplay,
  REPLAY_COLUMNS_COMMENT,
  REPLAY_COLUMNS_COMMENT_V2,
  REPLAY_MAX_HEADER,
  REPLAY_MAX_LINE,
  REPLAY_MAX_TICKS,
  serializeReplay,
  type Replay,
} from '../../src/core/replay/format.ts';
import { IDLE_INTENT, INTENT_VERSION, INTENT_VERSIONS, type TickIntent } from '../../src/core/sim/input.ts';

const HEADER =
  '#replay format=v1 intent=v1 level=typesetter-test seed=42 layout=pixel4a-portrait options=mono:0,reducedFlash:0,reducedMotion:0 build=0123abcd';
const PLAN_EXAMPLE = [HEADER, '# move strafe turnBam fire use weapon  [xN repeats]', '1 0 0 0 0 0 x60', '0 1 4194304 1 0 0 x30', ''].join('\n');

function ok(text: string): Replay {
  const r = parseReplay(text);
  if (!r.ok) throw new Error(`expected ok, got line ${r.line}: ${r.reason}`);
  return r.replay;
}

function fails(text: string): { line: number; reason: string } {
  const r = parseReplay(text);
  if (r.ok) throw new Error(`expected a rejection for ${JSON.stringify(text.slice(0, 80))}`);
  return { line: r.line, reason: r.reason };
}

const withBody = (...lines: string[]): string => [HEADER, ...lines, ''].join('\n');
/** The same header at intent=v2, which adds the optional seventh field, toggleImmortal. */
const HEADER_V2 = HEADER.replace('intent=v1', 'intent=v2');
const withBodyV2 = (...lines: string[]): string => [HEADER_V2, ...lines, ''].join('\n');
/** The same header at intent=v3: v2 plus weapon 3, the fist. */
const HEADER_V3 = HEADER.replace('intent=v1', 'intent=v3');
const withBodyV3 = (...lines: string[]): string => [HEADER_V3, ...lines, ''].join('\n');
/** The same header at intent=v4: v3 plus a fractional strafe, a multiple of 1/8 of a walk. */
const HEADER_V4 = HEADER.replace('intent=v1', 'intent=v4');
const withBodyV4 = (...lines: string[]): string => [HEADER_V4, ...lines, ''].join('\n');
/** The same header at intent=v5: v4 plus weapon 4, the bomb. */
const HEADER_V5 = HEADER.replace('intent=v1', 'intent=v5');
const withBodyV5 = (...lines: string[]): string => [HEADER_V5, ...lines, ''].join('\n');
const TOGGLE: TickIntent = { ...IDLE_INTENT, toggleImmortal: 1 };
const FIST: TickIntent = { ...IDLE_INTENT, weapon: 3 };
const BOMB: TickIntent = { ...IDLE_INTENT, weapon: 4 };
/** A body line's rejection: under v1; under v2 and v3 (which take the seventh field); under v4 and v5 (whose strafe may be a decimal eighth). */
const V1_LINE = 'expected 6 integers and an optional xN';
const V2_LINE = 'expected 6 integers, an optional 1 (toggleImmortal) and an optional xN';
const V4_LINE = 'expected 6 fields (the strafe an integer or a decimal eighth), an optional 1 (toggleImmortal) and an optional xN';
/** A decimal strafe's rejections: outside v4, and inside it when not the canonical decimal of an eighth. */
const NEEDS_V4 = 'a fractional strafe needs intent=v4';
const NOT_EIGHTH = 'strafe must be a multiple of 1/8, written canonically';
/** Each version's header and its line rejection. */
const VERSIONS = [
  ['v1', withBody, V1_LINE],
  ['v2', withBodyV2, V2_LINE],
  ['v3', withBodyV3, V2_LINE],
  ['v4', withBodyV4, V4_LINE],
  ['v5', withBodyV5, V4_LINE],
] as const;
/** The versions that take a fractional strafe: v4 and the one after it. */
const FRACTION: readonly string[] = ['v4', 'v5'];
/** Every multiple of 1/8 strictly between −1 and 1 but 0, as the writer prints it (canonically: `${x}`). */
const EIGHTHS = [-7, -6, -5, -4, -3, -2, -1, 1, 2, 3, 4, 5, 6, 7].map((k) => k / 8);
/** A v3 stream a scripted run might write: immortal mode on at tick 1, rifle shots, the launcher, then the fist striking. */
const V3_RUN = [HEADER_V3, REPLAY_COLUMNS_COMMENT_V2, '0 0 0 0 0 0 1', '0 0 0 1 0 0 x18', '0 0 0 0 0 2', '0 0 4194304 1 0 0 x360', '0 0 0 0 0 3', '1 0 -4194304 1 0 0 x40', '# mark struck', '0 0 0 0 0 0 x300', ''].join('\n');
/** The intent= version the writer must pick: the lowest that holds the stream (v5 with weapon 4, else v4 with a fractional strafe, else v3 with weapon 3, else v2 with a toggle, else v1). */
const lowest = (r: Replay): string =>
  r.runs.some((x) => x.intent.weapon === 4)
    ? 'v5'
    : r.runs.some((x) => !Number.isInteger(x.intent.strafe))
      ? 'v4'
      : r.runs.some((x) => x.intent.weapon === 3)
        ? 'v3'
        : r.runs.some((x) => x.intent.toggleImmortal === 1)
          ? 'v2'
          : 'v1';
/** A v4 stream a keyboard run might record: immortal mode on at tick 1, slow strafes both ways, the fist, Shift's whole strafe. */
const V4_RUN = [HEADER_V4, REPLAY_COLUMNS_COMMENT_V2, '0 0 0 0 0 0 1', '0 0.5 -795364 0 0 0 x8', '1 -0.5 0 1 0 3 x20', '# mark whole', '1 1 23860929 1 0 0 x4', '0 -0.125 0 0 1 2 1', '0 0 0 0 0 1 x30', ''].join('\n');
/** A v5 stream a keyboard run might record: immortal mode on at tick 1, the bomb thrown, a slow strafe, the fist, the bomb again. */
const V5_RUN = [HEADER_V5, REPLAY_COLUMNS_COMMENT_V2, '0 0 0 0 0 0 1', '0 0 0 0 0 4', '0 0 0 1 0 0', '# mark thrown', '0 0 0 0 0 0 x39', '# mark burst', '0 -0.5 -795364 0 0 0 x8', '1 0 0 1 0 3 x20', '0 0 0 1 0 4 1 x2', '0 0 0 0 0 0 x60', ''].join('\n');

describe('parseReplay', () => {
  it('parses the plan example', () => {
    const r = ok(PLAN_EXAMPLE);
    expect(r.header).toEqual({
      level: 'typesetter-test',
      seed: 42,
      layout: 'pixel4a-portrait',
      options: [
        { key: 'mono', value: 0 },
        { key: 'reducedFlash', value: 0 },
        { key: 'reducedMotion', value: 0 },
      ],
      build: '0123abcd',
    });
    expect(r.runs).toEqual([
      { intent: { ...IDLE_INTENT, move: 1 }, count: 60 },
      { intent: { ...IDLE_INTENT, strafe: 1, turnBam: 4194304, fire: 1 }, count: 30 },
    ]);
    expect(r.ticks).toBe(90);
    expect(expandReplay(r)).toHaveLength(90);
    expect(expandReplay(r)[60]).toEqual(r.runs[1]!.intent);
  });

  it('records `# mark <note>` lines at the current tick and ignores other comments', () => {
    const r = ok(withBody('0 0 0 0 0 0 x10', '# mark door opens', '# just a comment', '0 0 -5 0 0 2', '# mark end'));
    expect(r.marks).toEqual([
      { tick: 10, note: 'door opens' },
      { tick: 11, note: 'end' },
    ]);
  });

  it('accepts a header with only the required keys, in any order, and no trailing newline', () => {
    const r = ok('#replay seed=0 intent=v1 layout=desktop format=v1 level=a\n0 0 0 0 0 0');
    expect(r.header).toEqual({ level: 'a', seed: 0, layout: 'desktop', options: [], build: null });
    expect(r.ticks).toBe(1);
  });

  it('accepts the field extremes', () => {
    const r = ok(withBody('-1 -1 -2147483648 1 1 2', `1 1 2147483647 0 0 0 x${REPLAY_MAX_TICKS - 1}`));
    expect(r.ticks).toBe(REPLAY_MAX_TICKS);
  });

  it('rejects a format= or intent= version mismatch: intent= is v1, v2, v3, v4 or v5', () => {
    expect(INTENT_VERSIONS).toEqual(['v1', 'v2', 'v3', 'v4', 'v5']);
    expect(INTENT_VERSION).toBe('v5');
    expect(fails(PLAN_EXAMPLE.replace('format=v1', 'format=v2'))).toEqual({ line: 1, reason: 'unsupported format version' });
    for (const v of ['v0', 'v6', 'V5', 'v', '', '5', 'v5 ', 'v1,v5', 'v4,v5']) expect(fails(PLAN_EXAMPLE.replace('intent=v1', `intent=${v}`)), v).toMatchObject({ line: 1 });
    for (const v of ['v0', 'v6', 'V5', 'v10', 'v50']) expect(fails(PLAN_EXAMPLE.replace('intent=v1', `intent=${v}`)).reason, v).toBe('unsupported intent version');
    for (const v of ['v2', 'v3', 'v4', 'v5']) expect(ok(PLAN_EXAMPLE.replace('intent=v1', `intent=${v}`)).runs, v).toEqual(ok(PLAN_EXAMPLE).runs);
  });

  it('an intent= version this build does not read is refused at line 1, the header, before any body line: a v6 file whose body would parse under v5', () => {
    const body = ['0 0 0 0 0 0 1', '0 0.5 0 1 0 3 x20', '0 0 0 0 0 4', '0 0 0 1 0 0'];
    expect(ok(withBodyV5(...body)).ticks).toBe(23);
    expect(fails(withBodyV5(...body).replace('intent=v5', 'intent=v6'))).toEqual({ line: 1, reason: 'unsupported intent version' });
  });

  it('a build that reads only v1 to v4 refuses a v5 file at line 1, never at a body line; it still reads v1 to v4 (the control)', async () => {
    vi.resetModules();
    vi.doMock('../../src/core/sim/input.ts', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../src/core/sim/input.ts')>()), INTENT_VERSIONS: Object.freeze(['v1', 'v2', 'v3', 'v4'] as const), INTENT_VERSION: 'v4' }));
    try {
      const older = await import('../../src/core/replay/format.ts');
      expect(older.parseReplay(V5_RUN)).toEqual({ ok: false, line: 1, reason: 'unsupported intent version' });
      expect(older.parseReplay(withBodyV5('0 0 0 0 0 0'))).toEqual({ ok: false, line: 1, reason: 'unsupported intent version' });
      for (const text of [PLAN_EXAMPLE, withBodyV2('0 0 0 0 0 0 1', '0 0 0 1 0 2 x3'), V3_RUN, V4_RUN]) expect(older.parseReplay(text)).toEqual(parseReplay(text));
    } finally {
      vi.doUnmock('../../src/core/sim/input.ts');
      vi.resetModules();
    }
  });

  it('intent=v5 is v4 plus weapon 4, the bomb: a line may select it, with a toggle and a fractional strafe as under v4; v5 reads every v4 body as v4 does', () => {
    const r = ok(withBodyV5('0 0 0 0 0 4', '0 0 0 1 0 4 1 x2', '1 -0.5 -7 1 1 4 x5', '0 0 0 0 0 3'));
    expect(r.runs).toEqual([
      { intent: BOMB, count: 1 },
      { intent: { ...BOMB, fire: 1, toggleImmortal: 1 }, count: 2 },
      { intent: { move: 1, strafe: -0.5, turnBam: -7, fire: 1, use: 1, weapon: 4, toggleImmortal: 0 }, count: 5 },
      { intent: FIST, count: 1 },
    ]);
    const body = ['0 0 0 0 0 0 1', '0 0.5 0 0 0 3', '0 0 0 1 0 3 1 x2', '1 -0.125 0 1 0 0 x20', '-1 1 -2147483648 1 1 3 1', '0 -1 0 0 0 2'];
    expect(ok(withBodyV5(...body)).runs).toEqual(ok(withBodyV4(...body)).runs);
  });

  it('a build that reads only v1, v2 and v3 refuses a v4 file at line 1, never at a body line; it still reads v1, v2 and v3 (the control)', async () => {
    vi.resetModules();
    vi.doMock('../../src/core/sim/input.ts', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../src/core/sim/input.ts')>()), INTENT_VERSIONS: Object.freeze(['v1', 'v2', 'v3'] as const), INTENT_VERSION: 'v3' }));
    try {
      const older = await import('../../src/core/replay/format.ts');
      expect(older.parseReplay(V4_RUN)).toEqual({ ok: false, line: 1, reason: 'unsupported intent version' });
      expect(older.parseReplay(withBodyV4('0 0 0 0 0 0'))).toEqual({ ok: false, line: 1, reason: 'unsupported intent version' });
      for (const text of [PLAN_EXAMPLE, withBodyV2('0 0 0 0 0 0 1', '0 0 0 1 0 2 x3'), V3_RUN]) expect(older.parseReplay(text)).toEqual(parseReplay(text));
    } finally {
      vi.doUnmock('../../src/core/sim/input.ts');
      vi.resetModules();
    }
  });

  it('intent=v4 is v3 plus a fractional strafe: the strafe column takes the canonical decimal of every eighth between −1 and 1, a seventh field toggles and weapon 3 is the fist, as under v3', () => {
    for (const x of EIGHTHS) {
      const r = ok(withBodyV4(`0 ${x} 0 0 0 0`, `1 ${x} -7 1 1 3 1 x5`));
      expect(r.runs, String(x)).toEqual([
        { intent: { ...IDLE_INTENT, strafe: x }, count: 1 },
        { intent: { move: 1, strafe: x, turnBam: -7, fire: 1, use: 1, weapon: 3, toggleImmortal: 1 }, count: 5 },
      ]);
    }
    expect(ok(withBodyV4('0 0.5 0 0 0 0')).runs[0]?.intent.strafe).toBe(0.5);
    // Whole strafes and every other field are read as under v3.
    const body = ['0 0 0 0 0 0 1', '0 0 0 0 0 3', '0 0 0 1 0 3 1 x2', '1 0 0 1 0 0 x20', '-1 1 -2147483648 1 1 3 1', '0 -1 0 0 0 2', '0 0 0 0 0 1 x4'];
    expect(ok(withBodyV4(...body)).runs).toEqual(ok(withBodyV3(...body)).runs);
  });

  it('a fractional strafe needs intent=v4: under v1, v2 and v3 a line with a decimal strafe fails at its line, with that reason', () => {
    for (const [v, body] of VERSIONS.filter(([v]) => !FRACTION.includes(v))) {
      expect(fails(body('0 0 0 0 0 0', '0 0.5 0 0 0 0')), v).toEqual({ line: 3, reason: NEEDS_V4 });
      expect(fails(body('1 -0.125 23860929 1 0 0 x9')), v).toEqual({ line: 2, reason: NEEDS_V4 });
      for (const x of EIGHTHS) expect(fails(body(`0 ${x} 0 0 0 0`)), `${v} ${x}`).toEqual({ line: 2, reason: NEEDS_V4 });
    }
  });

  it('a decimal strafe is refused by its form under every version: only the canonical decimal of an eighth is one, so 0.0, -0.0, 0.000, 0.50, .5, 0.3 and 1.5 never parse, nor 1/16 or a decimal in another column', () => {
    // A decimal of the column's form, -?0.[0-9]{1,3}: outside v4 and v5 it needs v4; inside them, it must be an eighth written as `${x}` writes it.
    const shaped = ['0.0', '-0.0', '0.000', '0.50', '0.3', '0.1', '0.05', '0.12', '0.120', '0.250', '-0.500', '0.999', '-0.001'];
    // Any other decimal fails the line's grammar in every version.
    const unshaped = ['.5', '-.5', '1.5', '-1.5', '1.0', '-1.0', '0.0625', '-0.0625', '0.', '00.5', '+0.5', '0.5e0', '5e-1', '0,5', '0.5.', '0x1', 'NaN', 'Infinity', ' 0.5'];
    for (const [v, body, lineReason] of VERSIONS) {
      for (const x of shaped) expect(fails(body('0 0 0 0 0 0', `0 ${x} 0 0 0 0`)), `${v} ${x}`).toEqual({ line: 3, reason: FRACTION.includes(v) ? NOT_EIGHTH : NEEDS_V4 });
      for (const x of unshaped) expect(fails(body('0 0 0 0 0 0', `0 ${x} 0 0 0 0`)), `${v} ${JSON.stringify(x)}`).toEqual({ line: 3, reason: lineReason });
      // Only the strafe column takes a decimal.
      for (const line of ['0.5 0 0 0 0 0', '0 0 0.5 0 0 0', '0 0 0 0.5 0 0', '0 0 0 0 0.5 0', '0 0 0 0 0 0.5', '0 0.5 0 0 0 0 0.5', '0 0.5 0 0 0 0 x0.5']) expect(fails(body('0 0 0 0 0 0', line)), `${v} ${line}`).toEqual({ line: 3, reason: lineReason });
    }
    // The canonical decimals are exactly the eighths: none of the shaped tokens prints as itself and is an eighth.
    for (const x of shaped) expect(String(Number(x)) === x && Number.isInteger(Number(x) * 8), x).toBe(false);
  });

  it('a whole strafe keeps its check and message under every version', () => {
    for (const [v, body] of VERSIONS) {
      for (const x of ['2', '-2', '9', '-1234567890']) expect(fails(body('0 0 0 0 0 0', `0 ${x} 0 0 0 0`)), `${v} ${x}`).toEqual({ line: 3, reason: 'strafe must be -1, 0 or 1' });
      expect(ok(body('0 -1 0 0 0 0', '0 1 0 0 0 0', '0 0 0 0 0 0')).runs.map((r) => r.intent.strafe), v).toEqual([-1, 1, 0]);
    }
  });

  it('a build that reads only v1 and v2 refuses a v3 file at line 1, never at a body line; it still reads v1 and v2 (the control)', async () => {
    vi.resetModules();
    vi.doMock('../../src/core/sim/input.ts', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../src/core/sim/input.ts')>()), INTENT_VERSIONS: Object.freeze(['v1', 'v2'] as const), INTENT_VERSION: 'v2' }));
    try {
      const older = await import('../../src/core/replay/format.ts');
      expect(older.parseReplay(V3_RUN)).toEqual({ ok: false, line: 1, reason: 'unsupported intent version' });
      expect(older.parseReplay(withBodyV3('0 0 0 0 0 3'))).toEqual({ ok: false, line: 1, reason: 'unsupported intent version' });
      expect(older.parseReplay(PLAN_EXAMPLE)).toEqual(parseReplay(PLAN_EXAMPLE));
      expect(older.parseReplay(withBodyV2('0 0 0 0 0 0 1', '0 0 0 1 0 2 x3'))).toEqual(parseReplay(withBodyV2('0 0 0 0 0 0 1', '0 0 0 1 0 2 x3')));
    } finally {
      vi.doUnmock('../../src/core/sim/input.ts');
      vi.resetModules();
    }
  });

  it('intent=v3 is v2 plus weapon 3: a line may select the fist, and the optional seventh field toggles immortal mode as under v2', () => {
    const r = ok(withBodyV3('0 0 0 0 0 0 1', '0 0 0 0 0 3', '0 0 0 1 0 3 1 x2', '1 0 0 1 0 0 x20', '-1 1 -2147483648 1 1 3 1', '0 0 0 0 0 2', '0 0 0 0 0 1 x4'));
    expect(r.runs).toEqual([
      { intent: TOGGLE, count: 1 },
      { intent: FIST, count: 1 },
      { intent: { ...TOGGLE, fire: 1, weapon: 3 }, count: 2 },
      { intent: { ...IDLE_INTENT, move: 1, fire: 1 }, count: 20 },
      { intent: { move: -1, strafe: 1, turnBam: -2147483648, fire: 1, use: 1, weapon: 3, toggleImmortal: 1 }, count: 1 },
      { intent: { ...IDLE_INTENT, weapon: 2 }, count: 1 },
      { intent: { ...IDLE_INTENT, weapon: 1 }, count: 4 },
    ]);
    expect(r.ticks).toBe(30);
  });

  it('weapon 4 needs intent=v5: under v1 to v4 a line that selects the bomb fails, at its line, with that reason', () => {
    for (const [v, body] of VERSIONS.filter(([v]) => v !== 'v5')) {
      expect(fails(body('0 0 0 0 0 0', '0 0 0 0 0 4')), v).toEqual({ line: 3, reason: 'weapon 4 needs intent=v5' });
      expect(fails(body('0 0 0 1 0 4 x5')), v).toEqual({ line: 2, reason: 'weapon 4 needs intent=v5' });
    }
    // Under v2 to v4 with a toggle too; under v1 a seventh field fails the line first, as it always did.
    for (const body of [withBodyV2, withBodyV3, withBodyV4]) expect(fails(body('0 0 0 0 0 4 1'))).toEqual({ line: 2, reason: 'weapon 4 needs intent=v5' });
    expect(fails(withBody('0 0 0 0 0 4 1'))).toEqual({ line: 2, reason: V1_LINE });
  });

  it("weapon 3 needs intent=v3: under v1 and v2 a line that selects it fails, at its line, with that reason; a weapon past 4 fails every version's grammar", () => {
    for (const [body, v] of [[withBody, 'v1'], [withBodyV2, 'v2']] as const) {
      expect(fails(body('0 0 0 0 0 0', '0 0 0 0 0 3')), v).toEqual({ line: 3, reason: 'weapon 3 needs intent=v3' });
      expect(fails(body('0 0 0 1 0 3 x5')), v).toEqual({ line: 2, reason: 'weapon 3 needs intent=v3' });
      expect(fails(body('1 1 -7 1 1 3', '0 0 0 0 0 0')), v).toEqual({ line: 2, reason: 'weapon 3 needs intent=v3' });
    }
    expect(fails(withBodyV2('0 0 0 0 0 3 1'))).toEqual({ line: 2, reason: 'weapon 3 needs intent=v3' });
    // Under v1 a seventh field fails the line first, as it always did.
    expect(fails(withBody('0 0 0 0 0 3 1'))).toEqual({ line: 2, reason: V1_LINE });
    for (const [v, body, reason] of VERSIONS) {
      for (const w of ['5', '9', '-1', '03', '33', '44', '3.0', '4.0']) expect(fails(body('0 0 0 0 0 0', `0 0 0 0 0 ${w}`)), `${v}: weapon ${w}`).toEqual({ line: 3, reason });
    }
  });

  it('intent=v2: an optional seventh field, 1, toggles immortal mode on its tick (before any xN); every parsed intent sets toggleImmortal', () => {
    const r = ok(withBodyV2('0 0 0 0 0 0 1', '1 0 0 0 0 0 x3', '0 0 0 1 0 2 1 x2', '-1 1 -2147483648 1 1 2 1'));
    expect(r.runs).toEqual([
      { intent: TOGGLE, count: 1 },
      { intent: { ...IDLE_INTENT, move: 1 }, count: 3 },
      { intent: { ...TOGGLE, fire: 1, weapon: 2 }, count: 2 },
      { intent: { move: -1, strafe: 1, turnBam: -2147483648, fire: 1, use: 1, weapon: 2, toggleImmortal: 1 }, count: 1 },
    ]);
    expect(r.ticks).toBe(7);
    for (const run of [...r.runs, ...ok(PLAN_EXAMPLE).runs]) expect([0, 1], JSON.stringify(run)).toContain(run.intent.toggleImmortal);
  });

  it('a seventh field under intent=v1 fails its line as before; under v2 and v3 alike only a single 1 is accepted there (0 is written by leaving it out)', () => {
    expect(fails(withBody('0 0 0 0 0 0', '0 0 0 0 0 0 1'))).toEqual({ line: 3, reason: V1_LINE });
    expect(fails(withBody('0 0 0 0 0 0 1 x2'))).toEqual({ line: 2, reason: V1_LINE });
    const bad = ['0 0 0 0 0 0 0', '0 0 0 0 0 0 2', '0 0 0 0 0 0 -1', '0 0 0 0 0 0 01', '0 0 0 0 0 0 1 1', '0 0 0 0 0 0 x2 1', '0 0 0 0 0 0  1', '0 0 0 0 0 0 1 ', '0 0 0 0 0 0 0 x2', '0 0 0 0 0 1 x'];
    for (const [body, v] of [[withBodyV2, 'v2'], [withBodyV3, 'v3']] as const) {
      for (const line of bad) expect(fails(body('0 0 0 0 0 0', line)), `${v}: ${JSON.stringify(line)}`).toEqual({ line: 3, reason: V2_LINE });
      expect(ok(body('0 0 0 0 0 0 1 x2', '0 0 0 1 0 0 1')).runs.map((x) => [x.intent.toggleImmortal, x.count]), v).toEqual([
        [1, 2],
        [1, 1],
      ]);
    }
    for (const line of ['0 0 0 0 0 3 0', '0 0 0 0 0 3 2', '0 0 0 0 0 3 1 1', '0 0 0 0 0 3 x2 1']) expect(fails(withBodyV3('0 0 0 0 0 0', line)), JSON.stringify(line)).toEqual({ line: 3, reason: V2_LINE });
  });

  it('a `#` comment never carries a toggle: a commented-out toggle line is ignored', () => {
    const r = ok(withBodyV2('0 0 0 0 0 0', '# 0 0 0 0 0 0 1', '0 0 0 0 0 0'));
    expect(r.runs.map((x) => x.intent.toggleImmortal)).toEqual([0, 0]);
  });

  it('rejects bad headers', () => {
    expect(fails('').line).toBe(1);
    expect(fails('1 0 0 0 0 0\n').line).toBe(1);
    expect(fails('#replay format=v1 intent=v1 level=a seed=1\n').reason).toMatch(/missing layout/);
    expect(fails('#replay format=v1 intent=v1 level=a seed=1 layout=b colour=red\n').reason).toMatch(/unknown header key/);
    expect(fails('#replay format=v1 intent=v1 level=a seed=1 layout=b seed=2\n').reason).toMatch(/duplicate/);
    expect(fails('#replay format=v1 intent=v1 level=a seed=4294967296 layout=b\n').reason).toMatch(/seed/);
    expect(fails('#replay format=v1 intent=v1 level=A! seed=1 layout=b\n').reason).toMatch(/level/);
    expect(fails('#replay format=v1 intent=v1 level=a seed=1 layout=b options=mono:1,mono:0\n').reason).toMatch(/options/);
    expect(fails('#replay format=v1 intent=v1 level=a seed=1 layout=b options=__proto__:1\n').reason).toMatch(/options/);
    expect(fails('#replay  format=v1 intent=v1 level=a seed=1 layout=b\n').line).toBe(1);
    expect(fails(`${HEADER} ${'x'.repeat(REPLAY_MAX_HEADER)}\n`).reason).toMatch(/too long/);
  });

  it('rejects body lines outside the grammar, with their line number', () => {
    const bad = [
      '2 0 0 0 0 0', // move out of range
      '0 -2 0 0 0 0',
      '0 0 2147483648 0 0 0', // turnBam beyond Int32
      '0 0 -2147483649 0 0 0',
      '0 0 0 2 0 0',
      '0 0 0 0 0 3', // weapon 3 under intent=v1 (it needs v3)
      '0 0 0 0 0 4', // weapon 4 under intent=v1 (it needs v5)
      '0 0 0 0 0 5', // weapon past 4
      '0 0 0 0 0', // 5 fields
      '0 0 0 0 0 0 0',
      '0 0 0 0 0 0 x0',
      `0 0 0 0 0 0 x${REPLAY_MAX_TICKS + 1}`,
      '0 0 0 0 0 0 x01',
      '0  0 0 0 0 0', // double space
      ' 0 0 0 0 0 0',
      '0 0 0 0 0 0 ',
      '+1 0 0 0 0 0',
      '-0 0 0 0 0 0',
      '0 0 007 0 0 0',
      '0 0 1.5 0 0 0',
      '0 0 1e3 0 0 0',
      '0 0.5 0 0 0 0', // a fractional strafe under intent=v1 (it needs v4)
      '0 0.0 0 0 0 0',
      '0 -0.0 0 0 0 0',
      '0 .5 0 0 0 0',
      '0 1.5 0 0 0 0',
      '0 0 0 0 0 0 X2',
      '',
      `# ${'c'.repeat(REPLAY_MAX_LINE)}`,
      '0 0 0 0 0 0\r',
      '# café',
    ];
    for (const line of bad) expect(fails(withBody('0 0 0 0 0 0', line)).line, JSON.stringify(line)).toBe(3);
  });

  it('caps the whole replay at REPLAY_MAX_TICKS ticks', () => {
    const f = fails(withBody(`0 0 0 0 0 0 x${REPLAY_MAX_TICKS}`, '1 0 0 0 0 0'));
    expect(f).toEqual({ line: 3, reason: 'replay longer than 216000 ticks' });
  });
});

describe('serializeReplay', () => {
  it('writes the plan example back byte for byte', () => {
    expect(serializeReplay(ok(PLAN_EXAMPLE))).toBe(PLAN_EXAMPLE);
  });

  it('round-trips marks, the extremes and a header without options or build', () => {
    const text = '#replay format=v1 intent=v1 level=a seed=4294967295 layout=b\n0 0 0 0 0 0 x3\n# mark here\n-1 1 -2147483648 1 1 2\n# mark end\n';
    const r = ok(text);
    expect(ok(serializeReplay(r))).toEqual(r);
  });

  it('compressIntents merges equal neighbours into runs, splitting at REPLAY_MAX_TICKS', () => {
    const a = IDLE_INTENT;
    const b = { ...IDLE_INTENT, fire: 1 as const };
    expect(compressIntents([a, a, b, b, b, a])).toEqual([
      { intent: a, count: 2 },
      { intent: b, count: 3 },
      { intent: a, count: 1 },
    ]);
  });

  it('compressIntents never folds a toggle tick into its neighbours; an absent toggle is 0', () => {
    const { toggleImmortal: _, ...old } = IDLE_INTENT;
    expect(compressIntents([IDLE_INTENT, TOGGLE, IDLE_INTENT, IDLE_INTENT, TOGGLE, TOGGLE]).map((r) => [r.intent.toggleImmortal, r.count])).toEqual([
      [0, 1],
      [1, 1],
      [0, 2],
      [1, 2],
    ]);
    expect(compressIntents([IDLE_INTENT, old as TickIntent, IDLE_INTENT])).toHaveLength(1);
  });

  it('writes intent=v1 and the v1 columns comment when no tick toggles or selects weapon 3, so every v1 stream is unchanged byte for byte', () => {
    const text = serializeReplay(ok(PLAN_EXAMPLE));
    expect(text.split('\n').slice(0, 2)).toEqual([HEADER, REPLAY_COLUMNS_COMMENT]);
    // A v2 to v5 file with neither in it, whole strafes and no bomb, is written as v1, the lowest version that holds it.
    for (const v of ['v2', 'v3', 'v4', 'v5']) expect(serializeReplay(ok(PLAN_EXAMPLE.replace('intent=v1', `intent=${v}`))), v).toBe(PLAN_EXAMPLE);
  });

  it('writes intent=v2 for a v3 file that toggles but never selects weapon 3, byte for byte as for the same stream read as v2', () => {
    const body = ['0 0 0 0 0 0 1', '0 0 0 1 0 2 x3', '# mark m', '0 0 0 0 0 1 1 x2'];
    const want = [HEADER_V2, REPLAY_COLUMNS_COMMENT_V2, ...body, ''].join('\n');
    expect(serializeReplay(ok(withBodyV2(...body)))).toBe(want);
    expect(serializeReplay(ok(withBodyV3(...body)))).toBe(want);
    expect(serializeReplay(ok(withBodyV4(...body)))).toBe(want);
    expect(serializeReplay(ok(withBodyV5(...body)))).toBe(want);
  });

  it('writes intent=v3, with the v2 columns comment, when a tick selects weapon 3, toggling or not; it round-trips', () => {
    expect(REPLAY_COLUMNS_COMMENT_V2).toBe('# move strafe turnBam fire use weapon [toggleImmortal]  [xN repeats]');
    const plain = ['0 0 0 0 0 0 x10', '# mark fist', '0 0 0 0 0 3', '0 0 0 1 0 0 x40', '0 0 0 0 0 1'];
    const text = serializeReplay(ok(withBodyV3(...plain)));
    expect(text).toBe([HEADER_V3, REPLAY_COLUMNS_COMMENT_V2, ...plain, ''].join('\n'));
    expect(ok(text)).toEqual(ok(withBodyV3(...plain)));
    const toggling = ['0 0 0 0 0 3 1', '1 0 0 1 0 0 x20', '0 0 0 0 0 0 1'];
    expect(serializeReplay(ok(withBodyV3(...toggling)))).toBe([HEADER_V3, REPLAY_COLUMNS_COMMENT_V2, ...toggling, ''].join('\n'));
    // An intent built in code (no toggleImmortal field) that selects the fist is written v3 too.
    const { toggleImmortal: _, ...old } = FIST;
    expect(serializeReplay({ header: ok(PLAN_EXAMPLE).header, runs: [{ intent: old as TickIntent, count: 2 }], marks: [], ticks: 2 })).toBe([HEADER_V3, REPLAY_COLUMNS_COMMENT_V2, '0 0 0 0 0 3 x2', ''].join('\n'));
    // So is a v4 file that selects it with whole strafes only.
    expect(serializeReplay(ok(withBodyV4(...toggling)))).toBe([HEADER_V3, REPLAY_COLUMNS_COMMENT_V2, ...toggling, ''].join('\n'));
  });

  it('writes intent=v4, with the v2 columns comment, exactly when a tick strafes a fraction of a walk, each eighth as its canonical decimal; it round-trips', () => {
    const body = ['0 0 0 0 0 0 x10', '# mark slow', '0 0.5 0 0 0 0 x12', '1 -0.5 0 1 0 0 x3', '0 0.125 0 0 0 0', '0 -0.875 0 0 0 0'];
    const text = serializeReplay(ok(withBodyV4(...body)));
    expect(text).toBe([HEADER_V4, REPLAY_COLUMNS_COMMENT_V2, ...body, ''].join('\n'));
    expect(ok(text)).toEqual(ok(withBodyV4(...body)));
    // Built in code, without a toggle field: every eighth prints as `${x}` and reads back as itself.
    const header = ok(PLAN_EXAMPLE).header;
    const { toggleImmortal: _, ...old } = IDLE_INTENT;
    const runs = EIGHTHS.map((strafe) => ({ intent: { ...old, strafe } as TickIntent, count: 1 }));
    const built = serializeReplay({ header, runs, marks: [], ticks: runs.length });
    expect(built).toBe([HEADER_V4, REPLAY_COLUMNS_COMMENT_V2, ...EIGHTHS.map((x) => `0 ${x} 0 0 0 0`), ''].join('\n'));
    expect(expandReplay(ok(built)).map((x) => x.strafe)).toEqual(EIGHTHS);
    // A single fractional tick among whole ones is enough; a −0 strafe is a whole 0, written `0`, and moves no version.
    const one = [{ intent: IDLE_INTENT, count: 5 }, { intent: { ...IDLE_INTENT, strafe: -0.25 }, count: 1 }];
    expect(serializeReplay({ header, runs: one, marks: [], ticks: 6 }).split('\n')[0]).toBe(HEADER_V4);
    const negZero = serializeReplay({ header, runs: [{ intent: { ...IDLE_INTENT, strafe: -0, move: 1 }, count: 3 }], marks: [], ticks: 3 });
    expect(negZero).toBe([HEADER, REPLAY_COLUMNS_COMMENT, '1 0 0 0 0 0 x3', ''].join('\n'));
  });

  it('writes intent=v5, with the v2 columns comment, exactly when a tick selects weapon 4, the bomb; it round-trips; a v5 file without it is written at the lowest version that holds it', () => {
    const body = ['0 0 0 0 0 0 x10', '# mark bomb', '0 0 0 0 0 4', '0 0 0 1 0 0 x40', '0 0 0 0 0 1'];
    const text = serializeReplay(ok(withBodyV5(...body)));
    expect(text).toBe([HEADER_V5, REPLAY_COLUMNS_COMMENT_V2, ...body, ''].join('\n'));
    expect(ok(text)).toEqual(ok(withBodyV5(...body)));
    // Built in code (no toggleImmortal field), a single tick of weapon 4 among others is enough.
    const header = ok(PLAN_EXAMPLE).header;
    const { toggleImmortal: _, ...old } = BOMB;
    expect(serializeReplay({ header, runs: [{ intent: IDLE_INTENT, count: 5 }, { intent: old as TickIntent, count: 1 }], marks: [], ticks: 6 })).toBe([HEADER_V5, REPLAY_COLUMNS_COMMENT_V2, '0 0 0 0 0 0 x5', '0 0 0 0 0 4', ''].join('\n'));
    // A v5 file with no weapon 4 in it is written v4, v3, v2 or v1, as the same stream read at that version is.
    for (const [v, lines] of [
      ['v4', ['0 0.5 0 0 0 3 1']],
      ['v3', ['0 0 0 0 0 3']],
      ['v2', ['0 0 0 0 0 2 1']],
      ['v1', ['0 0 0 1 0 2']],
    ] as const) expect(serializeReplay(ok(withBodyV5(...lines))).split('\n')[0], v).toContain(` intent=${v} `);
  });

  it('a v5 file with the bomb, the fist, the toggle, a half strafe and marks parses and round-trips byte for byte', () => {
    const r = ok(V5_RUN);
    expect(r.runs[0]).toEqual({ intent: TOGGLE, count: 1 });
    expect(r.runs[1]).toEqual({ intent: BOMB, count: 1 });
    expect(r.runs.at(-2)).toEqual({ intent: { ...BOMB, fire: 1, toggleImmortal: 1 }, count: 2 });
    expect(r.marks).toEqual([
      { tick: 3, note: 'thrown' },
      { tick: 42, note: 'burst' },
    ]);
    expect(r.ticks).toBe(132);
    expect(serializeReplay(r)).toBe(V5_RUN);
    expect(ok(serializeReplay(r))).toEqual(r);
  });

  it('a v4 file with weapon 3, the toggle and half and eighth strafes parses and round-trips byte for byte', () => {
    const r = ok(V4_RUN);
    expect(r.runs[0]).toEqual({ intent: TOGGLE, count: 1 });
    expect(r.runs.map((x) => x.intent.strafe)).toEqual([0, 0.5, -0.5, 1, -0.125, 0]);
    expect(r.runs.find((x) => x.intent.weapon === 3)).toEqual({ intent: { move: 1, strafe: -0.5, turnBam: 0, fire: 1, use: 0, weapon: 3, toggleImmortal: 0 }, count: 20 });
    expect(r.runs.at(-2)).toEqual({ intent: { move: 0, strafe: -0.125, turnBam: 0, fire: 0, use: 1, weapon: 2, toggleImmortal: 1 }, count: 1 });
    expect(r.marks).toEqual([{ tick: 29, note: 'whole' }]);
    expect(r.ticks).toBe(64);
    expect(serializeReplay(r)).toBe(V4_RUN);
    expect(ok(serializeReplay(r))).toEqual(r);
  });

  it('a v3 file with a toggle on its seventh field (immortal mode on at tick 1, then the fist) parses and round-trips byte for byte', () => {
    const r = ok(V3_RUN);
    expect(r.runs[0]).toEqual({ intent: TOGGLE, count: 1 });
    expect(r.runs.find((x) => x.intent.weapon === 3)).toEqual({ intent: FIST, count: 1 });
    expect(r.marks).toEqual([{ tick: 421, note: 'struck' }]);
    expect(serializeReplay(r)).toBe(V3_RUN);
    expect(ok(serializeReplay(r))).toEqual(r);
  });

  it("writes intent=v2, the v2 columns comment and ' 1' on each toggling run when one does; it round-trips", () => {
    const r = ok(withBodyV2('0 0 0 0 0 0 x10', '# mark on', '0 0 0 0 0 0 1', '1 0 0 0 0 0 x3', '0 0 4194304 1 0 2 1 x2'));
    const text = serializeReplay(r);
    expect(REPLAY_COLUMNS_COMMENT_V2).toBe('# move strafe turnBam fire use weapon [toggleImmortal]  [xN repeats]');
    expect(text).toBe([HEADER_V2, REPLAY_COLUMNS_COMMENT_V2, '0 0 0 0 0 0 x10', '# mark on', '0 0 0 0 0 0 1', '1 0 0 0 0 0 x3', '0 0 4194304 1 0 2 1 x2', ''].join('\n'));
    expect(ok(text)).toEqual(r);
    // An intent from before the field (no toggleImmortal) is written as it was.
    const { toggleImmortal: _, ...old } = IDLE_INTENT;
    expect(serializeReplay({ ...r, runs: [{ intent: old as TickIntent, count: 2 }], marks: [], ticks: 2 })).toBe([HEADER, REPLAY_COLUMNS_COMMENT, '0 0 0 0 0 0 x2', ''].join('\n'));
  });
});

describe('parseReplay fuzz (seeded, 10,000 inputs)', () => {
  const TOKENS = [
    '#replay', ' ', 'format=v1', 'intent=v1', 'intent=v2', 'intent=v3', 'intent=v4', 'intent=v5', 'level=a', 'seed=7', 'layout=b', 'options=mono:1', 'build=z', '\n', '\r', '#', '# mark ', ' 1',
    '0', '1', '-1', '2', '3', ' 3', '4', ' 4', '-', 'x', 'x9', 'x216000', '2147483647', '-2147483648', '99999999999', '=', ':', ',', 'é', '\0', '.', 'e', '__proto__',
    '0.5', ' 0.5', '-0.125', '0.0', '0.', '.5', '0.50',
  ];

  /** The valid streams the mutator starts from, in turn: v1; v2, which toggles; v3, which toggles and selects the fist; v4, which also strafes a fraction of a walk; v5, which also selects the bomb. */
  const VALID = [
    `${HEADER}\n0 0 0 0 0 0 x3\n1 -1 12 1 0 2\n# mark m\n`,
    `${HEADER_V2}\n0 0 0 0 0 0 1 x3\n1 -1 12 1 0 2\n0 0 0 0 0 0 1\n# mark m\n`,
    `${HEADER_V3}\n0 0 0 0 0 0 1 x3\n1 -1 12 1 0 3\n0 0 0 0 0 0 1\n# mark m\n0 0 0 1 0 3 x2\n`,
    `${HEADER_V4}\n0 0.5 0 0 0 0 1 x3\n1 -0.125 12 1 0 3\n0 0 0 0 0 0 1\n# mark m\n0 0.75 0 1 0 3 x2\n`,
    `${HEADER_V5}\n0 0.5 0 0 0 0 1 x3\n1 -0.125 12 1 0 4\n0 0 0 0 0 0 1\n# mark m\n0 0.75 0 1 0 3 x2\n0 0 0 1 0 4\n`,
  ];

  function fuzzCase(i: number, r: ReturnType<typeof stream>): string {
    // The mutated inputs (i % 3 === 1) start from each valid stream in turn.
    const valid = VALID[Math.floor(i / 3) % VALID.length] ?? '';
    switch (i % 3) {
      case 0: {
        // token soup
        let s = '';
        const n = nextBelow(r, 60);
        for (let k = 0; k < n; k++) s += TOKENS[nextBelow(r, TOKENS.length)];
        return s;
      }
      case 1: {
        // mutate a valid replay: overwrite, insert or delete a few characters
        const chars = [...valid];
        const edits = 1 + nextBelow(r, 4);
        for (let k = 0; k < edits; k++) {
          const at = nextBelow(r, chars.length + 1);
          const ch = String.fromCharCode(nextBelow(r, 128));
          const op = nextBelow(r, 3);
          if (op === 0) chars.splice(at, 1, ch);
          else if (op === 1) chars.splice(at, 0, ch);
          else chars.splice(at, 1);
        }
        return chars.join('');
      }
      default: {
        // random printable and control bytes
        const n = nextBelow(r, 200);
        let s = '';
        for (let k = 0; k < n; k++) s += String.fromCharCode(nextU32(r) & 0xff);
        return s;
      }
    }
  }

  it('never throws, stays under 50 ms per input, and every accepted input round-trips: written at the lowest version that holds it, v1, v2 and v3 streams with their own header and columns comment and whole fields as before, v4 and v5 with theirs, and the text is a fixed point', () => {
    const r = stream(20261116, 'test/replay-fuzz');
    const accepted = new Map<string, number>();
    let worstMs = 0;
    for (let i = 0; i < 10_000; i++) {
      const text = fuzzCase(i, r);
      const t0 = performance.now();
      const res = parseReplay(text);
      worstMs = Math.max(worstMs, performance.now() - t0);
      if (res.ok) {
        const written = serializeReplay(res.replay);
        expect(parseReplay(written)).toEqual(res);
        const version = lowest(res.replay);
        accepted.set(version, (accepted.get(version) ?? 0) + 1);
        const [head, columns] = written.split('\n');
        expect(head, JSON.stringify(text)).toMatch(new RegExp(`^#replay format=v1 intent=${version} `));
        expect(columns, JSON.stringify(text)).toBe(version === 'v1' ? REPLAY_COLUMNS_COMMENT : REPLAY_COLUMNS_COMMENT_V2);
        // A stream without a fractional strafe is written with whole fields only, as before v4.
        if (!res.replay.runs.some((x) => !Number.isInteger(x.intent.strafe))) expect(written.split('\n').filter((l) => !l.startsWith('#') && l.includes('.')), JSON.stringify(text)).toEqual([]);
        expect(serializeReplay(ok(written))).toBe(written);
      } else {
        expect(res.line).toBeGreaterThanOrEqual(1);
        expect(res.reason.length).toBeGreaterThan(0);
      }
    }
    expect(worstMs).toBeLessThan(50);
    // The mutator keeps some inputs valid, of every version.
    for (const v of ['v1', 'v2', 'v3', 'v4', 'v5']) expect(accepted.get(v) ?? 0, v).toBeGreaterThan(0);
  });

  it('rejects a huge input quickly', () => {
    const t0 = performance.now();
    expect(parseReplay(`${HEADER}\n${'0 0 0 0 0 0\n'.repeat(REPLAY_MAX_TICKS + 1)}`).ok).toBe(false);
    expect(performance.now() - t0).toBeLessThan(500);
  });
});

describe('the committed replays (tests/replays and the alloc fixture)', () => {
  const FILES: ReadonlyMap<string, string> = new Map(
    Object.entries({
      ...import.meta.glob('../replays/*.replay.txt', { query: '?raw', import: 'default', eager: true }),
      ...import.meta.glob('../fixtures/**/*.replay.txt', { query: '?raw', import: 'default', eager: true }),
    }).map(([path, text]) => [path, String(text)]),
  );
  /** A file's text without its prose: every `#` line after the columns comment that is not a `# mark`. */
  const withoutProse = (text: string): string => text.split('\n').filter((l, i) => i < 2 || !l.startsWith('#') || /^# mark(?: |$)/.test(l)).join('\n');

  it("each is the writer's text for its stream, its prose comments aside: its header, its intent= version (the lowest that holds it) and its columns comment, byte for byte", () => {
    expect(FILES.size).toBeGreaterThanOrEqual(9);
    for (const [path, text] of FILES) {
      const r = ok(text);
      expect(serializeReplay(r), path).toBe(withoutProse(text));
      expect(text.split('\n')[0], path).toContain(` intent=${lowest(r)} `);
    }
  });

  /** The streams committed before intent=v3: none selects weapon 3 or toggles immortal mode. */
  const BEFORE_V3 = ['crowd-alert', 'door-use', 'lift-ride', 'stress-arena', 'turn-sweep', 'walk-route', 'warn-at-tick-100', 'weapon-switch', 'weapon-range'];

  it('the streams committed before v3 stay intent=v1, with the v1 columns comment: none selects weapon 3 or toggles; weapon-switch selects only the rifle and the launcher', () => {
    for (const name of BEFORE_V3) {
      const text = [...FILES].find(([path]) => path.endsWith(`/${name}.replay.txt`))?.[1];
      if (text === undefined) throw new Error(`no committed ${name}.replay.txt`);
      expect(lowest(ok(text)), name).toBe('v1');
      expect(text.split('\n').slice(0, 2), name).toEqual([expect.stringMatching(/^#replay format=v1 intent=v1 /), REPLAY_COLUMNS_COMMENT]);
      if (name === 'weapon-switch') expect([...new Set(ok(text).runs.map((x) => x.intent.weapon))].sort()).toEqual([0, 1, 2]);
    }
  });
});
