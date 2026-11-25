// The R3 lint (plan: "Glyph budget", task 1.1): every cell's glyph is in its
// role's allowed set (ALLOW[role], derived from ROLE_RULES). It runs in memory on
// the CellBuffer of every tick of every committed replay, and on the semantic
// plane of every golden frame file. The negative controls come first: a lint
// that cannot fail proves nothing.

import { describe, expect, it } from 'vitest';
import { createCellBuffer, createOverlayBuffer, GLYPH_COUNT, writeCell, writeOverlayCell } from '../../src/core/cells/buffer.ts';
import { Role, ROLE_COUNT } from '../../src/core/cells/roles.ts';
import { parseFrame, serializeFrame } from '../../src/core/cells/text.ts';
import { runReplay } from '../../src/core/replay/run.ts';
import { ALLOW, findR3Violation, findR3ViolationInPlanes, formatR3Violation, isAllowed } from '../../src/core/typeset/classes.ts';
import { level, REPLAY_NAMES, REPLAY_TIMEOUT_MS, replay } from '../determinism/shared.ts';
import { GATE, gateLayouts, gateTimeout } from '../gate-matrix.ts';

const GOLDEN_FRAMES = import.meta.glob('../golden/**/*.frame.txt', { query: '?raw', import: 'default', eager: true });

const glyph = (ch: string): number => ch.charCodeAt(0) - 0x20;

/** A 4 × 3 frame of architecture '#' cells (spares included): R3-clean. */
function cleanBuffer() {
  const buf = createCellBuffer({ cols: 4, rows: 3 });
  for (let r = 0; r < 3; r++) for (let c = -1; c <= 4; c++) writeCell(buf, c, r, glyph('#'), 0, Role.architecture, 0);
  return buf;
}

describe('R3 lint: negative controls', () => {
  it("FAILS a buffer with '*' in a role=architecture cell", () => {
    const buf = cleanBuffer();
    writeCell(buf, 2, 1, glyph('*'), 0, Role.architecture, 0);
    const v = findR3Violation(buf);
    expect(v).toMatchObject({ layer: 'scene', col: 2, row: 1, glyph: glyph('*'), role: Role.architecture });
    expect(formatR3Violation(v!)).toBe("R3: glyph '*' is not allowed in role architecture at scene cell (2, 1)");
  });

  it("FAILS the same cell read back from a golden frame's semantic plane", () => {
    const buf = cleanBuffer();
    writeCell(buf, 2, 1, glyph('*'), 0, Role.architecture, 0);
    const f = parseFrame(serializeFrame(buf));
    expect(findR3ViolationInPlanes(f.glyph, f.semantic, f.meta.cols)).toMatchObject({ layer: 'plane', col: 2, row: 1, role: Role.architecture });
  });

  it('FAILS a reserved glyph in a spare column, an overlay weapon cell, a letter in architecture, and an unknown role', () => {
    const spare = cleanBuffer();
    writeCell(spare, -1, 0, glyph('@'), 0, Role.architecture, 0);
    expect(findR3Violation(spare)).toMatchObject({ layer: 'scene', col: -1, row: 0 });

    const ov = createOverlayBuffer(4, 3);
    writeOverlayCell(ov, 1, 2, glyph('*'), 0, Role.weapon, 0); // muzzle frames avoid '*'
    expect(findR3Violation(cleanBuffer(), ov)).toMatchObject({ layer: 'overlay', col: 1, row: 2, role: Role.weapon });

    const letter = cleanBuffer();
    writeCell(letter, 0, 0, glyph('p'), 0, Role.architecture, 0);
    expect(findR3Violation(letter)).not.toBeNull();

    const unknown = cleanBuffer();
    writeCell(unknown, 3, 2, glyph('#'), 0, 31, 0);
    expect(findR3Violation(unknown)).toMatchObject({ role: 31 });
  });

  it('FAILS a creature body outside the ink band, `#` (20 px of ink) and `.` (1 px) among them, and passes each of its ten glyphs (5-12 px)', () => {
    for (const ch of '#.:;[]\'`,') {
      const buf = cleanBuffer();
      writeCell(buf, 1, 1, glyph(ch), 0, Role.creatureBody, 0);
      expect(findR3Violation(buf), ch).toMatchObject({ layer: 'scene', col: 1, row: 1, glyph: glyph(ch), role: Role.creatureBody });
    }
    expect(formatR3Violation(findR3Violation((() => {
      const buf = cleanBuffer();
      writeCell(buf, 2, 0, glyph('#'), 0, Role.creatureBody, 0);
      return buf;
    })())!)).toBe("R3: glyph '#' is not allowed in role creatureBody at scene cell (2, 0)");
    for (const ch of '_-"+|/\\%()') {
      const buf = cleanBuffer();
      writeCell(buf, 1, 1, glyph(ch), 0, Role.creatureBody, 0);
      expect(findR3Violation(buf), ch).toBeNull();
    }
  });

  it("passes an ammo pickup's `{=}`, the pickup's share of the door's `=`, in a buffer and a golden plane, and FAILS it without that share", () => {
    const buf = cleanBuffer();
    for (const [col, ch] of [[0, '{'], [1, '='], [2, '}']] as const) writeCell(buf, col, 1, glyph(ch), 0, Role.pickup, 0);
    expect(findR3Violation(buf)).toBeNull();
    const f = parseFrame(serializeFrame(buf));
    expect(findR3ViolationInPlanes(f.glyph, f.semantic, f.meta.cols)).toBeNull();
    // The lint without the share: the pickup role's '=' cleared from ALLOW, then restored.
    const bit = Role.pickup * GLYPH_COUNT + glyph('=');
    const was = ALLOW[bit] ?? 0;
    ALLOW[bit] = 0;
    try {
      expect(findR3Violation(buf)).toMatchObject({ layer: 'scene', col: 1, row: 1, glyph: glyph('='), role: Role.pickup });
      expect(findR3ViolationInPlanes(f.glyph, f.semantic, f.meta.cols)).toMatchObject({ layer: 'plane', col: 1, row: 1, role: Role.pickup });
    } finally {
      ALLOW[bit] = was;
    }
  });

  it('passes a clean buffer, and an identity letter in its own role', () => {
    const buf = cleanBuffer();
    writeCell(buf, 1, 1, glyph('P'), 0, Role.creatureLetter, 0);
    expect(findR3Violation(buf, createOverlayBuffer(4, 3))).toBeNull();
  });

  it('ALLOW agrees with ROLE_RULES cell by cell', () => {
    expect(ALLOW.length).toBe(ROLE_COUNT * GLYPH_COUNT);
    expect(GLYPH_COUNT).toBe(95);
    expect(isAllowed(Role.architecture, glyph('#'))).toBe(true);
    expect(isAllowed(Role.architecture, glyph('*'))).toBe(false);
    expect(isAllowed(Role.projectileHead, glyph('*'))).toBe(true);
    expect(isAllowed(Role.pickup, glyph('!'))).toBe(true); // a key pickup shows its door glyph
    expect(isAllowed(Role.pickup, glyph('='))).toBe(true); // an ammo pickup shows the door's glyph, `{=}`
    expect(isAllowed(Role.door, glyph('='))).toBe(true);
    expect(isAllowed(Role.weapon, glyph('='))).toBe(false); // the door's glyph has no other share
    expect(isAllowed(Role.empty, glyph(' '))).toBe(true);
    expect(isAllowed(Role.empty, glyph('.'))).toBe(false);
    expect(isAllowed(Role.architecture, 95)).toBe(false);
    expect(isAllowed(Role.aim, glyph('-'))).toBe(true); // the aim mark
    expect(isAllowed(Role.aim, glyph('*'))).toBe(false);
    // The shot trace and its impact mark (typeset/shots.ts): `'` and `.`, `:` and `"`; never a trail's stroke or a head.
    for (const ch of "'.") expect(isAllowed(Role.shotTrace, glyph(ch)), ch).toBe(true);
    for (const ch of ':"') expect(isAllowed(Role.shotImpact, glyph(ch)), ch).toBe(true);
    for (const ch of '-|/\\*@') expect(isAllowed(Role.shotTrace, glyph(ch)) || isAllowed(Role.shotImpact, glyph(ch)), ch).toBe(false);
    expect(isAllowed(Role.shotTrace, glyph(':'))).toBe(false);
    expect(isAllowed(Role.shotImpact, glyph("'"))).toBe(false);
    expect(isAllowed(ROLE_COUNT, glyph(' '))).toBe(false);
  });
});

/** Each replay at its header's layout; in a gate run (tests/gate-matrix.ts), at every preset. */
const R3_LAYOUTS: readonly (string | undefined)[] = GATE ? gateLayouts([]) : [undefined];

describe.each(R3_LAYOUTS.map((l) => [l ?? 'the header layout', l] as const))('R3 lint: every replayed tick at %s', (_label, layout) => {
  it.each(REPLAY_NAMES)('%s', (name) => {
    let ticks = 0;
    const violations: string[] = [];
    runReplay(replay(name), level(replay(name).header.level), {
      name,
      ...(layout === undefined ? {} : { layout }),
      onTick: (s, tick) => {
        ticks++;
        const v = findR3Violation(s.frame('cells'), s.overlay);
        if (v !== null && violations.length < 5) violations.push(`tick ${tick}: ${formatR3Violation(v)}`);
      },
    });
    expect(ticks).toBe(replay(name).ticks);
    expect(violations).toEqual([]);
  }, gateTimeout(REPLAY_TIMEOUT_MS));
});

describe('R3 lint: every golden semantic plane', () => {
  const files = Object.entries(GOLDEN_FRAMES).map(([path, text]) => [path.replace(/^\.\.\/golden\//, ''), String(text)] as const);

  it('finds the committed golden frames', () => {
    expect(files.length).toBeGreaterThanOrEqual(3);
  });

  it.each(files)('%s', (_path, text) => {
    const f = parseFrame(text);
    const v = findR3ViolationInPlanes(f.glyph, f.semantic, f.meta.cols);
    expect(v === null ? null : formatR3Violation(v)).toBeNull();
  });
});
