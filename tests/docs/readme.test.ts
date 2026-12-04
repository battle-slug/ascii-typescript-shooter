// README.md's how-to for a new level against the tests it describes. Its step 3, "Commit it", tells a level's author
// what `npm test` holds every level in levels/ to: it names the FACTS table in tests/render/map-rooms.test.ts, then
// states the rule that each other test reading every level checks. Since the use that opens a locked door takes its
// key (origin R24, at the user's request: "After opening the door the key should not be with the player anymore"),
// tests/level/keys.test.ts holds every level to a rule of its own: every key within reach while the locked doors are
// shut, and no more locked doors of a kind than keys. So:
//
// - the tests that read every level (each a readdirSync of a URL to levels/) are the ones listed below, each with what
//   in its source holds a level to its rule and the how-to's words for that rule: a new one fails here until it is
//   listed, and its rule written into the how-to;
// - the how-to states each rule, each statement in one sentence, and names the FACTS table's file;
// - a count the how-to gives of the tests that read every level, besides the one it names, is their count.
// tests/level/format.test.ts holds a level only to the parse, with CRLF line ends as with LF, which a level meets
// once the play tool loads it (the how-to's step 1), so the how-to needs no words for it.
//
// The controls: the how-to the README carried before is flagged, and the scan finds a source that lists levels/ but
// not one that reads a level by name.

import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
/** A file from the repo's root, with LF line ends whatever the checkout's. */
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8').replaceAll('\r\n', '\n');
const SELF = 'tests/docs/readme.test.ts';

/** README.md's how-to for a new level: its "Example: a new level" section, up to the next section ('' if it has none). */
function howTo(md: string): string {
  const from = md.indexOf('### Example: a new level');
  if (from < 0) return '';
  const to = md.indexOf('\n## ', from);
  return md.slice(from, to < 0 ? md.length : to);
}

/**
 * A Markdown text's prose as sentences: fenced code left out, the wrapped lines of a paragraph or a list item joined,
 * each heading and table row on its own, then split after each full stop.
 */
function sentences(md: string): string[] {
  const blocks: string[] = [];
  let cur = '';
  let fenced = false;
  const end = (): void => {
    if (cur !== '') blocks.push(cur);
    cur = '';
  };
  for (const line of md.split('\n')) {
    const t = line.trim();
    if (t.startsWith('```')) {
      end();
      fenced = !fenced;
    } else if (fenced) {
      continue;
    } else if (t.startsWith('#') || t.startsWith('|')) {
      end();
      blocks.push(t);
    } else if (t === '' || /^([-*]|\d+\.) /.test(t)) {
      end();
      cur = t;
    } else {
      cur = cur === '' ? t : `${cur} ${t}`;
    }
  }
  end();
  return blocks.flatMap((b) => b.split(/(?<=[.!?])\s+/));
}

/** A text matched as it is, its pattern characters escaped. */
const literal = (w: string): string => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A phrase as a case-blind pattern, bounded where it starts or ends with a word character. */
const phrase = (w: string): RegExp => new RegExp(`${/^\w/.test(w) ? '\\b' : ''}${literal(w)}${/\w$/.test(w) ? '\\b' : ''}`, 'i');

/** The farthest a creature other than the test level's corridor gunner is in sight, as tests/tuning.test.ts pins it. */
const SIGHT_PIN = /expect\(farthestSighting\(\{ without: far\.creature \}\)\.d\)\.toBeCloseTo\((\d+\.\d+), 2\)/;
const SIGHT = SIGHT_PIN.exec(read('tests/tuning.test.ts'))?.[1] ?? 'none';

interface LevelTest {
  /** The test file, from the repo's root. */
  readonly file: string;
  /** What in its source holds every level to its rule: should one go, the rule may have changed. */
  readonly holds: readonly (string | RegExp)[];
  /** The how-to's statements of the rule, each a list of phrases that one sentence of it holds. */
  readonly says: readonly (readonly string[])[];
}

/** The file the how-to names: a level is added to its FACTS table. */
const NAMED = 'tests/render/map-rooms.test.ts';

/** Every test that reads every level in levels/. */
const LEVEL_TESTS: readonly LevelTest[] = [
  {
    file: 'tests/level/drop-reach.test.ts',
    holds: ['no line of fire reaches a cell a creature can stand in and the player cannot', 'the bomb bursts on a floor the player can reach'],
    says: [
      ['every creature you can shoot', 'where you can walk'],
      ['a bomb thrown from anywhere you can walk', 'burst where you can walk'],
    ],
  },
  {
    file: 'tests/level/format.test.ts',
    holds: ['parses every committed level with CRLF line ends exactly as with LF'],
    says: [],
  },
  {
    file: 'tests/level/keys.test.ts',
    holds: ['keys out of reach while the locked doors are shut', 'key kinds with more locked doors than key pickups'],
    says: [
      ['every key', 'where you can walk', 'while the locked doors are shut'],
      ['each locked door', 'a key of its own'],
    ],
  },
  {
    file: NAMED,
    holds: ['expect(LEVEL_IDS).toEqual(Object.keys(FACTS).sort());'],
    says: [['`FACTS`', `\`${NAMED}\``]],
  },
  {
    file: 'tests/tuning.test.ts',
    holds: [SIGHT_PIN],
    says: [['no creature', `in sight from more than ${SIGHT} cells`]],
  },
];

/** Every TypeScript source under tests/, from the repo's root: fixtures and this file aside. */
const sources = (): string[] =>
  readdirSync(join(ROOT, 'tests'), { recursive: true })
    .map((f) => `tests/${String(f).split(sep).join('/')}`)
    .filter((f) => f.endsWith('.ts') && !f.startsWith('tests/fixtures/') && f !== SELF)
    .sort();

/** Whether a source lists levels/: a readdirSync of a const that holds the URL of that folder. */
function listsLevels(src: string): boolean {
  return [...src.matchAll(/\bconst (\w+) = fileURLToPath\(new URL\('(?:\.\.\/)+levels\/', import\.meta\.url\)\)/g)].some((m) => src.includes(`readdirSync(${m[1] ?? ''})`));
}

/** Each statement of a rule that no sentence of the how-to holds, as `<file>: <its phrases>`. */
function unsaid(text: string): string[] {
  const all = sentences(text);
  return LEVEL_TESTS.flatMap((t) => t.says.filter((words) => !all.some((s) => words.every((w) => phrase(w).test(s)))).map((words) => `${t.file}: ${words.join(' / ')}`));
}

const NUMBERS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
/** Each count the how-to gives of the tests that read every level besides the one it names ("<n> more tests read every level"). */
const counts = (text: string): number[] =>
  [...text.matchAll(/\b(\w+) more tests? reads? every level\b/gi)].map((m) => {
    const n = (m[1] ?? '').toLowerCase();
    return /^\d+$/.test(n) ? Number(n) : NUMBERS.indexOf(n);
  });

describe("README.md's how-to for a new level: what every level is held to", () => {
  it('the tests that read every level in levels/ are the ones listed here', () => {
    expect(sources().filter((f) => listsLevels(read(f)))).toEqual(LEVEL_TESTS.map((t) => t.file).sort());
  });

  it('each still holds every level to the rule the how-to states', () => {
    const gone = LEVEL_TESTS.flatMap((t) => {
      const src = read(t.file);
      return t.holds.filter((h) => (typeof h === 'string' ? !src.includes(h) : !h.test(src))).map((h) => `${t.file}: ${String(h)}`);
    });
    expect(gone).toEqual([]);
  });

  it('the how-to states each rule, one sentence for each statement, and names the FACTS table’s file', () => {
    const text = howTo(read('README.md'));
    expect(sentences(text).length, 'README.md has its how-to for a new level').toBeGreaterThan(5);
    expect(unsaid(text)).toEqual([]);
  });

  it('a count the how-to gives of the tests that read every level, besides the one it names, is their count', () => {
    const others = LEVEL_TESTS.filter((t) => t.file !== NAMED).length;
    expect(counts(howTo(read('README.md'))).filter((n) => n !== others), `${others} tests read every level besides ${NAMED}`).toEqual([]);
  });

  it('the controls: the how-to the README carried before is flagged, and the scan finds a listing of levels/ but not a level read by name', () => {
    const before = [
      '3. **Commit it.** `npm test` checks every level file, so first add the level to the `FACTS` table in `tests/render/map-rooms.test.ts`. For the example, the entry is:',
      '',
      '   A wrong value fails with a diff that shows the right one. Then create its expected map file, `tests/golden/map/rooms-example.txt`, with `npx vitest run --project unit tests/render/map-rooms.test.ts --update`, and review it. Two more tests read every level. Every creature you can shoot must stand where you can walk, so you can pick up the ammo it drops. And in your level, no creature may be in sight from more than 31.24 cells away.',
    ].join('\n');
    expect(unsaid(before)).toEqual([
      'tests/level/drop-reach.test.ts: a bomb thrown from anywhere you can walk / burst where you can walk',
      'tests/level/keys.test.ts: every key / where you can walk / while the locked doors are shut',
      'tests/level/keys.test.ts: each locked door / a key of its own',
    ]);
    expect(counts(before)).toEqual([2]);
    expect(LEVEL_TESTS.filter((t) => t.file !== NAMED)).toHaveLength(4);
    const lists = ["const DIR = fileURLToPath(new URL('../../levels/', import.meta.url));", 'const FILES = readdirSync(DIR).sort();'].join('\n');
    const byName = ["const LEVEL = fileURLToPath(new URL('../../levels/typesetter-test.txt', import.meta.url));", 'const TEXT = readFileSync(LEVEL);'].join('\n');
    expect(listsLevels(lists)).toBe(true);
    expect(listsLevels(byName)).toBe(false);
  });
});
