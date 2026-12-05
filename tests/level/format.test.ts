import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { nextBelow, nextU32, stream } from '../../src/core/math/rng.ts';
import {
  HEIGHT_PER_DIGIT,
  LEVEL_MAX_CHARS,
  LEVEL_MAX_DIM,
  LEVEL_MAX_LINE,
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

/** Every LF line end as CRLF, as Git for Windows checks a text file out by default (core.autocrlf=true). */
const crlf = (text: string): string => text.replaceAll('\n', '\r\n');
/** Every other LF line end as CRLF, from the first. */
const mixed = (text: string): string => {
  let k = 0;
  return text.replace(/\n/g, () => (k++ % 2 === 0 ? '\r\n' : '\n'));
};
const LEVELS_DIR = fileURLToPath(new URL('../../levels/', import.meta.url));
/** The committed levels' file names (levels/*.txt). */
const LEVEL_FILES = readdirSync(LEVELS_DIR)
  .filter((f) => f.endsWith('.txt'))
  .sort();
/** A committed level's text with LF line ends, whatever the checkout's. */
const levelLf = (file: string): string => readFileSync(`${LEVELS_DIR}${file}`, 'utf8').replaceAll('\r\n', '\n');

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

  it('rejects non-ASCII and control characters', () => {
    expect(fails(TINY.replace('; a comment', '; café'))).toMatchObject({ line: 2, reason: 'non-printable or non-ASCII character' });
    expect(fails(TINY.replace('#...#', '#.\t.#')).line).toBe(6);
    // A byte-order mark, as an editor's "UTF-8 with BOM" saves one: a level is saved without one (the format's comment).
    expect(fails(`\uFEFF${TINY}`)).toEqual({ line: 1, col: 1, reason: 'non-printable or non-ASCII character' });
  });

  it('parses every committed level with CRLF line ends exactly as with LF, and with the two mixed', () => {
    expect(LEVEL_FILES, 'the two levels the page imports among them').toEqual(expect.arrayContaining(['bakeoff.txt', 'typesetter-test.txt']));
    for (const file of LEVEL_FILES) {
      const lf = levelLf(file);
      const want = parseLevel(lf);
      expect(want.ok, `${file} with LF`).toBe(true);
      expect(parseLevel(crlf(lf)), `${file} with CRLF`).toStrictEqual(want);
      expect(parseLevel(mixed(lf)), `${file} with LF and CRLF mixed`).toStrictEqual(want);
    }
  });

  it('counts LEVEL_MAX_CHARS on the text as LF: a level of exactly that length parses with CRLF too, and one character more is refused either way', () => {
    // TINY and comment lines of at most LEVEL_MAX_LINE characters, the last one cut to fit.
    let lf = TINY;
    for (let room = LEVEL_MAX_CHARS - lf.length; room > 0; room = LEVEL_MAX_CHARS - lf.length) {
      lf += room === 1 ? '\n' : `;${'x'.repeat(Math.min(LEVEL_MAX_LINE, room - 1) - 1)}\n`;
    }
    expect(lf.length).toBe(LEVEL_MAX_CHARS);
    expect(crlf(lf).length).toBeGreaterThan(LEVEL_MAX_CHARS);
    const want = parseLevel(lf);
    expect(want.ok).toBe(true);
    expect(parseLevel(crlf(lf))).toStrictEqual(want);
    const over = `${lf};`;
    expect(fails(over)).toEqual({ line: 1, col: 1, reason: `level larger than ${LEVEL_MAX_CHARS} characters` });
    expect(fails(crlf(over))).toEqual(fails(over));
  });

  it('refuses an input over twice LEVEL_MAX_CHARS for its size before it reads a line end, within the 50 ms a parse may take', () => {
    // A CRLF read as LF at most halves the text, so such an input never fits: here 16 Mi characters of CRLF pairs, 8 Mi as LF.
    const huge = '\r\n'.repeat(8 * 1024 * 1024);
    const t0 = performance.now();
    const r = parseLevel(huge);
    const ms = performance.now() - t0;
    expect(r).toEqual({ ok: false, line: 1, col: 1, reason: `level larger than ${LEVEL_MAX_CHARS} characters` });
    expect(ms).toBeLessThan(50);
  });

  it('reads an input of twice LEVEL_MAX_CHARS, which may fit as LF, within 50 ms, and refuses one character more for its size', () => {
    // LEVEL_MAX_CHARS CRLF pairs are LEVEL_MAX_CHARS line ends as LF: the text fits, and its empty first line is a bad header.
    const pairs = '\r\n'.repeat(LEVEL_MAX_CHARS);
    // The fastest of up to 50 parses is held to 50 ms, and they stop at the first within it: a busy runner and the garbage
    // collector only add time to a run (one timed parse read 63 ms in CI run 47389345091), while a parse slower than 50 ms
    // is slower in every run.
    let ms = Infinity;
    for (let run = 0; run < 50 && ms >= 50; run++) {
      const t0 = performance.now();
      const r = parseLevel(pairs);
      ms = Math.min(ms, performance.now() - t0);
      expect(r).toEqual(parseLevel(''));
    }
    expect(ms).toBeLessThan(50);
    expect(fails(`${pairs};`)).toEqual({ line: 1, col: 1, reason: `level larger than ${LEVEL_MAX_CHARS} characters` });
  });

  it("reports a bad level's line and column the same with CRLF line ends as with LF", () => {
    const gunner = lineOf('gunner 3.5 1.5');
    const bad = [
      withLine(5, '#.x.#'), // a bad plan character
      withLine(5, '#..#'), // a short row
      withLine(10, '01!00'), // a bad floor digit
      withLine(gunner, 'gunner 3.5 9.5'), // y outside the grid, at column 12
      withLine(gunner, 'gunner  3.5 1.5'), // two spaces
      withLine(5, '#.\r.#'), // a lone CR
      withLine(2, `;${'x'.repeat(LEVEL_MAX_LINE)}`), // a line one character too long
      TINY.replace('; a comment', '; café'),
      TINY.replace('[scenes]', '[extras]'),
      TINY.replace('[things]\nplayer 2.5 1.5 90\n', '[things]\n'), // no player, reported at the last line
    ];
    for (const lf of bad) {
      const want = fails(lf);
      expect(fails(crlf(lf)), `with CRLF: ${JSON.stringify(want)}`).toEqual(want);
      expect(fails(mixed(lf)), `mixed: ${JSON.stringify(want)}`).toEqual(want);
    }
  });

  it('refuses a lone CR, one with no LF after it, as a non-printable character at its line and column', () => {
    const np = 'non-printable or non-ASCII character';
    expect(fails(withLine(5, '#.\r.#')), 'inside a line').toEqual({ line: 5, col: 3, reason: np });
    expect(fails(TINY.replace('#.,.#\n', '#.,.#\r')), 'as a line end').toEqual({ line: 5, col: 6, reason: np });
    expect(fails(TINY.replace('#.,.#\n', '#.,.#\r\r\n')), 'before a CRLF').toEqual({ line: 5, col: 6, reason: np });
    expect(fails(`${TINY}\r`), 'the last character').toEqual({ line: TINY.split('\n').length, col: 1, reason: np });
    const header = '#level format=v1 id=bare';
    const bare = [header, '[plan]', '###', '#.#', '###', '[floor]', '000', '000', '000', '[ceil]', '000', '080', '000', '[things]', 'player 1.5 1.5'];
    expect(fails(bare.join('\r')), 'every line end a CR').toEqual({ line: 1, col: header.length + 1, reason: np });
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
