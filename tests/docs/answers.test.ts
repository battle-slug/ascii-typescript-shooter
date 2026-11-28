// The records of the user's answers before Stage 2: the requirements (R7 lists the doors' answers) and the plan's
// Phase 1 status ("Doors you can find, on the wall and on the map", its answers and its follow-ups). A record says
// what the user's answer took and what it declined, and calls nothing declined that the user was not shown.
//
// - A door with no wall beside it in its own plane, such as one that fills a passage (R1, R7): the user was shown two
//   ways, to accept for now that it gets no brackets, door rules for generated levels (#7) left for later, or a
//   door-brown threshold on an open door's floor, and the "ok" took the first. So every record of that answer that
//   says what was declined names the threshold, says door rules for generated levels are left for later, and calls
//   no level rule declined: a rule for the generator was never one of the ways shown, and the answer leaves #7's
//   door rules open.
//
// The control: the records the docs carried before are flagged.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const read = (path: string): string => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');
const RECORDS: readonly string[] = ['docs/brainstorms/2026-11-16-glyph-typesetter-requirements.md', 'docs/plans/2026-11-16-001-feat-glyph-typesetter-staged-plan.md'];

/** A Markdown file's paragraphs and list items, each with its wrapped lines joined; headings, table rows and fenced code left out. */
function blocks(md: string): string[] {
  const out: string[] = [];
  let cur = '';
  let fenced = false;
  const end = (): void => {
    if (cur !== '') out.push(cur);
    cur = '';
  };
  for (const line of md.split('\n')) {
    const t = line.trim();
    if (t.startsWith('```')) {
      end();
      fenced = !fenced;
    } else if (fenced || t.startsWith('#') || t.startsWith('|') || t === '') {
      end();
    } else if (/^([-*]|\d+\.) /.test(t)) {
      end();
      cur = t;
    } else {
      cur = cur === '' ? t : `${cur} ${t}`;
    }
  }
  end();
  return out;
}

/** The blocks that record what the user declined for a door with no wall beside it in its own plane. */
const noWallAnswers = (md: string): string[] => blocks(md).filter((b) => /\bno wall beside it\b/i.test(b) && /\bdeclined\b/i.test(b));

/** What a record of that answer gets wrong, if anything. */
function faults(record: string): string[] {
  const out: string[] = [];
  if (/\blevel rule\b/i.test(record)) out.push('calls a level rule declined, which the user was not shown');
  if (!/\bthreshold\b/i.test(record)) out.push('names no threshold, the way the user declined');
  if (!/\bdoor rules for generated levels\b[^.]*\blater\b/i.test(record)) out.push('does not leave door rules for generated levels for later');
  return out;
}

describe("the records of the user's answers", () => {
  it('a door with no wall beside it in its own plane: each record declines the threshold alone and leaves door rules for generated levels for later', () => {
    const records = RECORDS.flatMap((path) => noWallAnswers(read(path)).map((b) => [path, b] as const));
    // Never vacuous: R7's list of the doors' answers, and the plan's answers and its follow-up.
    expect(records.filter(([path]) => path.includes('/brainstorms/')).length).toBeGreaterThanOrEqual(1);
    expect(records.filter(([path]) => path.includes('/plans/')).length).toBeGreaterThanOrEqual(2);
    expect(records.flatMap(([path, b]) => faults(b).map((f) => `${path}: ${f}: ${b.slice(0, 160)}`))).toEqual([]);
  });

  it('the control: the records the docs carried before are flagged', () => {
    const r7 =
      "- a door with no wall beside it in its own plane, such as one that fills a passage, gets no brackets, for now, and open it is a plain gap (R1); declined: a door-brown threshold on an open door's floor, and a level rule that every door has wall beside it, left to the generator (#7).";
    const followUp =
      "- **A door with no wall beside it in its own plane** (a door that fills a passage, an airlock, a closet as wide as its door) has no brackets, and open it is a plain gap; a door in a room's corner has one. No door on the test level is built so, but generated levels (#7) will be; the threshold on an open door's floor (about 51 B) and a level rule are the alternatives the user declined for now.";
    for (const before of [r7, followUp]) {
      expect(noWallAnswers(before)).toEqual([before]);
      expect(faults(before)).toEqual(['calls a level rule declined, which the user was not shown', 'does not leave door rules for generated levels for later']);
    }
  });
});
