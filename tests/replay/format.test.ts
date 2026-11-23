import { describe, expect, it } from 'vitest';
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
const TOGGLE: TickIntent = { ...IDLE_INTENT, toggleImmortal: 1 };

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

  it('rejects a format= or intent= version mismatch: intent= is v1 or v2', () => {
    expect(INTENT_VERSIONS).toEqual(['v1', 'v2']);
    expect(INTENT_VERSION).toBe('v2');
    expect(fails(PLAN_EXAMPLE.replace('format=v1', 'format=v2'))).toEqual({ line: 1, reason: 'unsupported format version' });
    for (const v of ['v0', 'v3', 'V2', 'v', '', '2', 'v2 ', 'v1,v2']) expect(fails(PLAN_EXAMPLE.replace('intent=v1', `intent=${v}`)), v).toMatchObject({ line: 1 });
    for (const v of ['v0', 'v3', 'V2']) expect(fails(PLAN_EXAMPLE.replace('intent=v1', `intent=${v}`)).reason, v).toBe('unsupported intent version');
    expect(ok(PLAN_EXAMPLE.replace('intent=v1', 'intent=v2')).runs).toEqual(ok(PLAN_EXAMPLE).runs);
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

  it('a seventh field under intent=v1 fails its line as before; under v2 only a single 1 is accepted there (0 is written by leaving it out)', () => {
    expect(fails(withBody('0 0 0 0 0 0', '0 0 0 0 0 0 1'))).toEqual({ line: 3, reason: 'expected 6 integers and an optional xN' });
    expect(fails(withBody('0 0 0 0 0 0 1 x2'))).toEqual({ line: 2, reason: 'expected 6 integers and an optional xN' });
    const bad = ['0 0 0 0 0 0 0', '0 0 0 0 0 0 2', '0 0 0 0 0 0 -1', '0 0 0 0 0 0 01', '0 0 0 0 0 0 1 1', '0 0 0 0 0 0 x2 1', '0 0 0 0 0 0  1', '0 0 0 0 0 0 1 ', '0 0 0 0 0 0 0 x2', '0 0 0 0 0 1 x'];
    for (const line of bad) expect(fails(withBodyV2('0 0 0 0 0 0', line)), JSON.stringify(line)).toEqual({ line: 3, reason: 'expected 6 integers, an optional 1 (toggleImmortal) and an optional xN' });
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
      '0 0 0 0 0 3', // weapon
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

  it('writes intent=v1 and the v1 columns comment when no tick toggles, so every v1 stream is unchanged byte for byte', () => {
    const text = serializeReplay(ok(PLAN_EXAMPLE));
    expect(text.split('\n').slice(0, 2)).toEqual([HEADER, REPLAY_COLUMNS_COMMENT]);
    // A v2 file with no toggle in it is written as v1, the lowest version that holds it.
    expect(serializeReplay(ok(PLAN_EXAMPLE.replace('intent=v1', 'intent=v2')))).toBe(PLAN_EXAMPLE);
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
    '#replay', ' ', 'format=v1', 'intent=v1', 'intent=v2', 'level=a', 'seed=7', 'layout=b', 'options=mono:1', 'build=z', '\n', '\r', '#', '# mark ', ' 1',
    '0', '1', '-1', '2', '-', 'x', 'x9', 'x216000', '2147483647', '-2147483648', '99999999999', '=', ':', ',', 'é', '\0', '.', 'e', '__proto__',
  ];

  function fuzzCase(i: number, r: ReturnType<typeof stream>): string {
    // Every other mutated input starts from a v2 stream that toggles.
    const valid = (i >> 1) % 2 === 0 ? `${HEADER}\n0 0 0 0 0 0 x3\n1 -1 12 1 0 2\n# mark m\n` : `${HEADER_V2}\n0 0 0 0 0 0 1 x3\n1 -1 12 1 0 2\n0 0 0 0 0 0 1\n# mark m\n`;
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

  it('never throws, stays under 50 ms per input, and every accepted input round-trips', () => {
    const r = stream(20261116, 'test/replay-fuzz');
    let accepted = 0;
    let worstMs = 0;
    for (let i = 0; i < 10_000; i++) {
      const text = fuzzCase(i, r);
      const t0 = performance.now();
      const res = parseReplay(text);
      worstMs = Math.max(worstMs, performance.now() - t0);
      if (res.ok) {
        accepted += 1;
        expect(parseReplay(serializeReplay(res.replay))).toEqual(res);
      } else {
        expect(res.line).toBeGreaterThanOrEqual(1);
        expect(res.reason.length).toBeGreaterThan(0);
      }
    }
    expect(worstMs).toBeLessThan(50);
    expect(accepted).toBeGreaterThan(0); // the mutator keeps some inputs valid
  });

  it('rejects a huge input quickly', () => {
    const t0 = performance.now();
    expect(parseReplay(`${HEADER}\n${'0 0 0 0 0 0\n'.repeat(REPLAY_MAX_TICKS + 1)}`).ok).toBe(false);
    expect(performance.now() - t0).toBeLessThan(500);
  });
});
