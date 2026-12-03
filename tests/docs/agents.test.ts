// docs/agents.md against the code it documents, where a change before Stage 2
// changed what is true: the first two below since the plan's Phase 1 status,
// "Immortal mode, the weapon view, the aim mark and shot trace, and e2e control
// tests", and the third since "A door, once opened, stays open, and a locked
// door's use takes its key" (origin R24, at the user's request):
//
// - What a restore takes. A restore takes a snapshot of its own version only
//   (src/core/session.ts restore, 'unsupported snapshot version';
//   tests/session/snapshot.test.ts), so since the shot record made snapshots
//   version 5, the hit record version 6 and immortal mode's ledger version 7,
//   one from before immortal mode (version 4), before the hit record (version
//   5) or before the ledger (version 6) is refused, though immortal mode left
//   SIM_STATE_VERSION as it was. The doc names both versions' values, and every
//   sentence about a snapshot of another version, or from before some change,
//   says it is refused or rejected.
// - The overlay passes. The doc names them in the order typesetFrame calls them
//   (src/core/typeset/typesetter.ts), each over the last. The order decides the
//   glyph where a trace crosses an aim-mark cell.
// - What opens a locked door. A use at a locked door opens it only while its
//   key is held, and takes that key; a switch drives every door or lift linked
//   to it with no key held, and takes none (src/core/sim/world.ts useCell;
//   tests/sim/world.test.ts, "a switch opens a key door linked to it and takes
//   no key"). So every clause that says a locked door opens only with its key,
//   or only while it is held, says it of a use at the door.
//
// The controls: each check flags the sentence the doc carried before, and the
// order check a wrong order.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SNAPSHOT_VERSION } from '../../src/core/session.ts';
import { SIM_STATE_VERSION } from '../../src/core/sim/state.ts';

const read = (path: string): string => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');
const AGENTS = read('docs/agents.md');
const TYPESETTER = read('src/core/typeset/typesetter.ts');

/**
 * A Markdown file's prose as sentences: fenced code left out, the wrapped lines
 * of a paragraph or a list item joined, each heading and table row on its own,
 * then split after each full stop.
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

/** Whether a sentence speaks of a snapshot of another version than SNAPSHOT_VERSION, or from before some change. */
function olderSnapshot(s: string): boolean {
  if (!/\bsnapshots?\b/i.test(s)) return false;
  if (/\b(from before|older|earlier)\b/i.test(s)) return true;
  return [...s.matchAll(/\bversions? (\d+)\b/gi)].some((m) => Number(m[1]) !== SNAPSHOT_VERSION);
}
const REFUSED = /\b(refused|rejected)\b/i;

describe('docs/agents.md: what a restore takes', () => {
  it(`the Snapshots bullet names SNAPSHOT_VERSION (${SNAPSHOT_VERSION}), and immortal mode's note SIM_STATE_VERSION (${SIM_STATE_VERSION})`, () => {
    for (const pin of [`**Snapshots** (version \`SNAPSHOT_VERSION\`, ${SNAPSHOT_VERSION})`, `(\`SIM_STATE_VERSION\`, ${SIM_STATE_VERSION})`]) {
      expect(AGENTS.includes(pin), pin).toBe(true);
    }
  });

  it('every sentence about a snapshot of another version, or from before a change, says it is refused', () => {
    const older = sentences(AGENTS).filter(olderSnapshot);
    // Never vacuous: today the Snapshots bullet's sentence on versions 4, 5 and 6, and immortal mode's note.
    expect(older.length).toBeGreaterThan(0);
    expect(older.filter((s) => !REFUSED.test(s))).toEqual([]);
  });

  it('the control: the sentence the doc carried before is flagged', () => {
    const before =
      "Immortal mode is sim state (the sim header's byte 54, the last tick's toggle, and the actor header's byte 17, the mode), 0 in a stream that never toggles: every committed hash and the state version stay as they were, and a snapshot from before it restores with the mode off.";
    expect(olderSnapshot(before)).toBe(true);
    expect(REFUSED.test(before)).toBe(false);
  });
});

/** The clauses of a sentence (split at its semicolons) that say a locked door opens only with its key, or only while it is held. */
const keyOnly = (s: string): string[] => s.split(';').filter((c) => /\blocked doors?\b/i.test(c) && /\bopens?\b[^;]*\bonly (while|with|when|if)\b[^;]*\bkeys?\b/i.test(c));
/** Whether such a clause says it of a use at the door: a use or a press there, or E. */
const atAUse = (c: string): boolean => /\b((a|the) (use|press)|E) (at|opens) (a|the) locked door\b/i.test(c);

describe('docs/agents.md: what opens a locked door', () => {
  it('every clause that says a locked door opens only with its key says it of a use at the door, as a switch needs none', () => {
    const clauses = sentences(AGENTS).flatMap(keyOnly);
    // Never vacuous: the `use` row's.
    expect(clauses.length).toBeGreaterThan(0);
    expect(clauses.filter((c) => !atAUse(c))).toEqual([]);
  });

  it('the control: the sentence the doc carried before is flagged', () => {
    const before =
      "A locked door opens only while its key is held, and the use that opens it takes that key, on the use's own tick; a door, once opened, stays open for the rest of the session, so a use at an open door, like a refused one, does nothing and takes nothing; a switch drives every door or lift linked to it and takes no key (revised before Stage 2, on 2026-12-03, at the user's request; below, Doors and keys) |";
    expect(keyOnly(before).filter((c) => !atAUse(c))).toEqual(["A locked door opens only while its key is held, and the use that opens it takes that key, on the use's own tick"]);
  });
});

/** The overlay passes in the order typesetFrame calls them. */
function passOrder(): string[] {
  const body = TYPESETTER.slice(TYPESETTER.indexOf('export function typesetFrame('));
  return [...body.slice(0, body.indexOf('\n}\n')).matchAll(/\b(drawWeapon|drawShots|drawAim|drawEdgeMarks)\(/g)].map((m) => m[1] ?? '');
}
/** How the doc names each pass. */
const NAMES: readonly (readonly [pass: string, name: RegExp])[] = [
  ['drawWeapon', /\bweapon\b/i],
  ['drawShots', /\bshots\b/i],
  ['drawAim', /\baim mark\b/i],
  ['drawEdgeMarks', /\bedge marks\b/i],
];

/** The passes a statement names, in the order it first names them. */
function named(s: string): string[] {
  return NAMES.map(([pass, name]) => [pass, s.search(name)] as const)
    .filter(([, at]) => at >= 0)
    .sort((a, b) => a[1] - b[1])
    .map(([pass]) => pass);
}

describe('docs/agents.md: the overlay passes', () => {
  it('typesetFrame calls each of the four passes once', () => {
    expect(passOrder().sort()).toEqual(NAMES.map(([pass]) => pass).sort());
  });

  it("the doc names them in typesetFrame's order", () => {
    const run = sentences(AGENTS).filter((s) => s.includes('overlay passes run'));
    expect(run, 'one sentence gives the order ("... the overlay passes run ...")').toHaveLength(1);
    const s = run[0] ?? '';
    expect(named(s.slice(s.indexOf('overlay passes run')))).toEqual(passOrder());
  });

  it('the controls: the sentence the doc carried before, and a wrong order, are flagged', () => {
    expect(named('overlay passes run in that order (each over the last), then the debug edge marks.')).not.toEqual(passOrder());
    expect(named('overlay passes run the weapon, then the aim mark, then the shots, then the debug edge marks.')).not.toEqual(passOrder());
  });
});
