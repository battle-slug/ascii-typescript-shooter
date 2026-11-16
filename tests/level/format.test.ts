import { describe, expect, it } from 'vitest';
import { nextBelow, nextU32, stream } from '../../src/core/math/rng.ts';
import {
  HEIGHT_PER_DIGIT,
  LEVEL_MAX_CHARS,
  LEVEL_MAX_DIM,
  LEVEL_MAX_THINGS,
  parseLevel,
  type Level,
} from '../../src/core/level/format.ts';
import { Mat, Tag } from '../../src/core/render/contracts.ts';

// A 5×4 level that uses every section and every layer character class.
const TINY = [
  '#level format=v1 id=tiny',
  '; a comment',
  '[plan]',
  '#####',
  '#.,.#',
  '#...#',
  '%####',
  '[floor]',
  '00000',
  '01200',
  '00000',
  '00000',
  '[ceil]',
  '00000',
  '08880',
  '08880',
  '00000',
  '[light]',
  '00000',
  '0z8a0',
  '0zz00',
  '00000',
  '[tags]',
  '.....',
  '.....',
  '.=.~.',
  '^....',
  '',
  '[things]',
  'player 2.5 1.5 90',
  'gunner 3.5 1.5',
  'health 1.25 1.75',
  'letter 2.125 1.5 k',
  '[links]',
  '0 3 3 2',
  '[scenes]',
  'room 1 1 3 2',
  '',
].join('\n');

function ok(text: string): Level {
  const r = parseLevel(text);
  if (!r.ok) throw new Error(`expected ok, got ${r.line}:${r.col}: ${r.reason}`);
  return r.level;
}

function fails(text: string): { line: number; col: number; reason: string } {
  const r = parseLevel(text);
  if (r.ok) throw new Error(`expected a rejection for ${JSON.stringify(text.slice(0, 80))}`);
  return { line: r.line, col: r.col, reason: r.reason };
}

/** Replaces line `n` (1-based) of TINY. */
const withLine = (n: number, line: string): string => {
  const lines = TINY.split('\n');
  lines[n - 1] = line;
  return lines.join('\n');
};
const lineOf = (needle: string): number => TINY.split('\n').indexOf(needle) + 1;

describe('parseLevel', () => {
  it('parses every layer of a small level into a WorldGrid', () => {
    const lv = ok(TINY);
    expect(lv.id).toBe('tiny');
    const g = lv.grid;
    expect([g.w, g.h]).toEqual([5, 4]);
    for (const a of [g.floorH, g.ceilH, g.wallMat, g.floorMat, g.ceilMat, g.staticLight, g.tags]) expect(a.length).toBe(20);
    expect(g.floorH).toBeInstanceOf(Int16Array);
    expect(g.tags).toBeInstanceOf(Uint8Array);
    const at = (x: number, y: number): number => y * 5 + x;
    // Base-36 heights, HEIGHT_PER_DIGIT sixteenths of a cell per digit.
    expect(g.floorH[at(2, 1)]).toBe(2 * HEIGHT_PER_DIGIT);
    expect(g.ceilH[at(1, 1)]).toBe(8 * HEIGHT_PER_DIGIT);
    // Solid cells are closed: ceil === floor.
    expect(g.ceilH[at(0, 0)]).toBe(g.floorH[at(0, 0)]);
    // Materials from the plan characters.
    expect(g.wallMat[at(0, 0)]).toBe(Mat.brick);
    expect(g.wallMat[at(0, 3)]).toBe(Mat.tone);
    expect(g.floorMat[at(1, 1)]).toBe(Mat.brick);
    expect(g.floorMat[at(2, 1)]).toBe(Mat.tone);
    expect(g.ceilMat[at(2, 1)]).toBe(Mat.tone);
    expect(g.floorMat[at(0, 0)]).toBe(Mat.void);
    // Light digits scale 0..35 → 0..255.
    expect(g.staticLight[at(1, 1)]).toBe(255);
    expect(g.staticLight[at(2, 1)]).toBe(Math.round((8 * 255) / 35));
    expect(g.staticLight[at(3, 1)]).toBe(Math.round((10 * 255) / 35));
    expect(g.staticLight[at(3, 2)]).toBe(0);
    // Tags.
    expect(g.tags[at(1, 2)]).toBe(Tag.door);
    expect(g.tags[at(3, 2)]).toBe(Tag.lift);
    expect(g.tags[at(0, 3)]).toBe(Tag.switch);
    expect(g.tags[at(2, 2)]).toBe(0);
    // Lists.
    expect(lv.things).toEqual([
      { kind: 'player', x: 2.5, y: 1.5, deg: 90, glyph: '' },
      { kind: 'gunner', x: 3.5, y: 1.5, deg: 0, glyph: '' },
      { kind: 'health', x: 1.25, y: 1.75, deg: 0, glyph: '' },
      { kind: 'letter', x: 2.125, y: 1.5, deg: 0, glyph: 'k' },
    ]);
    expect(lv.links).toEqual([{ from: at(0, 3), to: at(3, 2) }]);
    expect(lv.scenes).toEqual([{ name: 'room', x0: 1, y0: 1, x1: 3, y1: 2 }]);
  });

  it('maps the key-door glyphs to door + key tags', () => {
    const lv = ok(withLine(lineOf('.=.~.'), '.!?&.'));
    const t = lv.grid.tags;
    expect([t[11], t[12], t[13]]).toEqual([Tag.door | Tag.key1, Tag.door | Tag.key2, Tag.door | Tag.key3]);
  });

  it('defaults the optional light, tags, links and scenes sections', () => {
    const text = ['#level format=v1 id=bare', '[plan]', '###', '#.#', '###', '[floor]', '000', '000', '000', '[ceil]', '000', '080', '000', '[things]', 'player 1.5 1.5'].join(
      '\n',
    );
    const lv = ok(text);
    expect([...lv.grid.staticLight]).toEqual(new Array(9).fill(255));
    expect([...lv.grid.tags]).toEqual(new Array(9).fill(0));
    expect(lv.links).toEqual([]);
    expect(lv.scenes).toEqual([]);
  });

  it('rejects a bad header', () => {
    expect(fails('')).toMatchObject({ line: 1, col: 1 });
    expect(fails(TINY.replace('format=v1', 'format=v2')).reason).toBe('unsupported format version');
    expect(fails(TINY.replace('id=tiny', 'id=Tiny!')).reason).toMatch(/header/);
  });

  it('reports grid errors with line and column', () => {
    expect(fails(withLine(5, '#.x.#'))).toEqual({ line: 5, col: 3, reason: "bad plan character 'x'" });
    expect(fails(withLine(5, '#..#'))).toMatchObject({ line: 5, col: 5, reason: 'row has 4 characters, expected 5' });
    expect(fails(withLine(10, '01!00'))).toEqual({ line: 10, col: 3, reason: "bad floor digit '!' (base-36 0-9 a-z expected)" });
    expect(fails(withLine(10, '01Z00')).col).toBe(3); // upper case is not base-36 here
    expect(fails(withLine(lineOf('[ceil]') + 2, '08800'))).toMatchObject({ line: lineOf('[ceil]') + 2, col: 4, reason: 'open cell has no headroom (ceil <= floor)' });
    expect(fails(withLine(9, '00100'))).toMatchObject({ line: 9, col: 3, reason: 'solid cell must have height 0' });
    // Row count: drop a plan row.
    const lines = TINY.split('\n');
    lines.splice(5, 1);
    expect(fails(lines.join('\n')).reason).toMatch(/plan has 3 rows, floor has 4/);
  });

  it('requires a solid border and validates tags against the plan', () => {
    expect(fails(withLine(5, '..,.#'))).toMatchObject({ line: 5, col: 1, reason: 'border cell must be solid' });
    expect(fails(withLine(lineOf('.=.~.'), '.^.~.'))).toMatchObject({ col: 2, reason: 'a switch must be on a solid cell' });
    expect(fails(withLine(lineOf('^....'), '=....'))).toMatchObject({ col: 1, reason: 'a door or lift must be on an open cell' });
    expect(fails(withLine(lineOf('^....'), '*....'))).toMatchObject({ col: 1, reason: "bad tags character '*'" });
  });

  it('rejects sections that are unknown, missing, duplicated or out of order', () => {
    expect(fails(TINY.replace('[scenes]', '[extras]'))).toMatchObject({ line: lineOf('[scenes]'), reason: "unknown section '[extras]'" });
    expect(fails(TINY.replace('[links]', '[light]')).reason).toMatch(/out of order/);
    const noCeil = TINY.split('\n').filter((_, i) => i < 12 || i > 16).join('\n');
    expect(fails(noCeil).reason).toMatch(/missing \[ceil\]/);
    expect(fails(TINY.replace('[things]\nplayer 2.5 1.5 90\n', '[things]\n')).reason).toBe('exactly one player is required');
  });

  it('enforces the fixed things grammar', () => {
    const n = lineOf('gunner 3.5 1.5');
    const bad: [string, RegExp][] = [
      ['ogre 3.5 1.5', /unknown thing kind/],
      ['__proto__ 3.5 1.5', /unknown thing kind/],
      ['constructor 1 1', /unknown thing kind/],
      ['gunner 3.5', /expected/],
      ['gunner 3.5 1.5 360', /degrees/],
      ['gunner 3.5 1.5 -1', /degrees/],
      ['gunner 03.5 1.5', /coordinate/],
      ['gunner 3.5000 1.5', /coordinate/],
      ['gunner 5 1.5', /outside the grid/],
      ['gunner 0.5 0.5', /solid cell/],
      ['gunner 1.5 2.5', /door cell/],
      ['health 1.5 1.5 90', /takes no argument/],
      ['letter 1.5 1.5', /letter needs a glyph/],
      ['letter 1.5 1.5 kk', /glyph/],
      ['player 1.5 1.5', /exactly one player/],
      ['gunner  3.5 1.5', /expected/],
    ];
    for (const [line, re] of bad) {
      const f = fails(withLine(n, line));
      expect(f.line, line).toBe(n);
      expect(f.reason, line).toMatch(re);
    }
    expect(fails(withLine(n, 'gunner 3.5 9.5')).col).toBe(12);
  });

  it('validates links and scenes', () => {
    const ln = lineOf('0 3 3 2');
    expect(fails(withLine(ln, '0 3 2 2')).reason).toBe('a link must target a door or lift');
    expect(fails(withLine(ln, '1 1 3 2')).reason).toBe('a link must start at a switch');
    expect(fails(withLine(ln, '0 3 3 9')).reason).toMatch(/outside the grid/);
    const sn = lineOf('room 1 1 3 2');
    expect(fails(withLine(sn, 'room 3 1 1 2')).reason).toMatch(/x0 <= x1/);
    expect(fails(withLine(sn, 'room 1 1 3 4')).reason).toMatch(/outside the grid/);
    expect(fails(`${TINY}room 1 1 1 1\n`).reason).toBe("duplicate scene 'room'");
    expect(fails(withLine(sn, 'Room 1 1 3 2')).reason).toMatch(/scene/);
  });

  it('enforces the size limits', () => {
    expect(fails(`${TINY};${'x'.repeat(LEVEL_MAX_CHARS)}`).reason).toMatch(/larger than/);
    const wide = `#${'.'.repeat(LEVEL_MAX_DIM - 1)}#`;
    expect(fails(['#level format=v1 id=w', '[plan]', wide].join('\n')).reason).toMatch(/longer than 256|wider than 256/);
    const tooMany = Array.from({ length: LEVEL_MAX_THINGS }, () => 'health 2.5 1.5').join('\n');
    expect(fails(TINY.replace('[links]', `${tooMany}\n[links]`)).reason).toMatch(/more than 1024 things/);
  });

  it('rejects non-ASCII, control characters and CR line ends', () => {
    expect(fails(TINY.replace('; a comment', '; café'))).toMatchObject({ line: 2, reason: 'non-printable or non-ASCII character' });
    expect(fails(TINY.replace(/\n/g, '\r\n'))).toMatchObject({ line: 1 });
    expect(fails(TINY.replace('#...#', '#.\t.#')).line).toBe(6);
  });
});

describe('parseLevel fuzz (seeded, 10,000 inputs)', () => {
  const TOKENS = [
    '#level format=v1 id=a', '[plan]', '[floor]', '[ceil]', '[light]', '[tags]', '[things]', '[links]', '[scenes]', '\n', '\r', ';',
    '#', '%', '.', ',', ' ', '0', '8', 'z', '=', '^', '~', '!', '?', '&', 'player 1.5 1.5', 'gunner', '__proto__', '1', '-1', '999', 'é', '\0',
  ];

  function fuzzCase(i: number, r: ReturnType<typeof stream>): string {
    switch (i % 3) {
      case 0: {
        let s = '';
        const n = nextBelow(r, 80);
        for (let k = 0; k < n; k++) s += TOKENS[nextBelow(r, TOKENS.length)];
        return s;
      }
      case 1: {
        const chars = [...TINY];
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
        const n = nextBelow(r, 300);
        let s = '';
        for (let k = 0; k < n; k++) s += String.fromCharCode(nextU32(r) & 0xff);
        return s;
      }
    }
  }

  it('never throws, stays under 50 ms per input, and every accepted level is well formed', () => {
    const r = stream(20261116, 'test/level-fuzz');
    let accepted = 0;
    let worstMs = 0;
    for (let i = 0; i < 10_000; i++) {
      const text = fuzzCase(i, r);
      const t0 = performance.now();
      const res = parseLevel(text);
      worstMs = Math.max(worstMs, performance.now() - t0);
      if (res.ok) {
        accepted += 1;
        const g = res.level.grid;
        expect(g.floorH.length).toBe(g.w * g.h);
        expect(res.level.things.filter((t) => t.kind === 'player')).toHaveLength(1);
        for (let k = 0; k < g.w * g.h; k++) expect(g.floorH[k]!).toBeLessThanOrEqual(g.ceilH[k]!);
      } else {
        expect(res.line).toBeGreaterThanOrEqual(1);
        expect(res.col).toBeGreaterThanOrEqual(1);
        expect(res.reason.length).toBeGreaterThan(0);
      }
    }
    expect(worstMs).toBeLessThan(50);
    expect(accepted).toBeGreaterThan(0);
  });

  it('parses a level at the grid and things limits quickly', () => {
    // 256 wide × 200 tall, three grid layers: just under the text cap.
    const W = LEVEL_MAX_DIM;
    const H = 200;
    const rows = (edge: string, mid: string): string[] =>
      Array.from({ length: H }, (_, y) => (y === 0 || y === H - 1 ? edge.repeat(W) : `${edge}${mid.repeat(W - 2)}${edge}`));
    const things = ['player 1.5 1.5', ...Array.from({ length: LEVEL_MAX_THINGS - 1 }, (_, k) => `gunner ${1 + (k % 250)}.5 ${1 + ((k / 250) | 0)}.5`)];
    const text = ['#level format=v1 id=big', '[plan]', ...rows('#', '.'), '[floor]', ...rows('0', '0'), '[ceil]', ...rows('0', 'z'), '[things]', ...things, ''].join('\n');
    expect(text.length).toBeLessThanOrEqual(LEVEL_MAX_CHARS);
    const t0 = performance.now();
    const res = parseLevel(text);
    const ms = performance.now() - t0;
    expect(res.ok).toBe(true);
    expect(ms).toBeLessThan(200);
  });
});
