// Copy-as-text content (task 1.10, plan "Copy as text (origin R18)"):
//
// - Copy is the last presented buffer, with the cols, rows and col0 it was drawn
//   with: the scene and overlay composite of the 3D view band, whole logical
//   columns (the pan ignored), no letterbox (the spare columns), no HUD band,
//   weapon art (the overlay) included.
// - In lockstep it is that tick's golden frame text: the golden glyph plane's
//   view-band rows without the row-end sentinel (copyTextOfGolden). Checked over
//   every committed replay, in a portrait, a landscape and a desktop layout,
//   and against the committed session goldens.
// - Copy never re-renders and never advances state.
// - The output invariant, fuzzed: /^[\x20-\x7E\n]*$/, each character from the
//   95-entry GLYPH_CHARS table, rows joined by '\n'.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  cellIndex,
  createCellBuffer,
  createFrameMeta,
  createOverlayBuffer,
  Flag,
  FLAGS,
  GLYPH,
  GLYPH_COUNT,
  FG_COUNT,
  overlayIndex,
  overlayWins,
  ROLE,
  ROLE_LIMIT,
  TEXEL_BYTES,
  writeCell,
  writeOverlayCell,
  type CellView,
} from '../../src/core/cells/buffer.ts';
import { Role } from '../../src/core/cells/roles.ts';
import { copyTextOfGolden, GLYPH_CHARS, parseFrame, ROW_END, serializeFrame, toClipboardText } from '../../src/core/cells/text.ts';
import { nextBelow, stream } from '../../src/core/math/rng.ts';
import { sessionForReplay } from '../../src/core/replay/run.ts';
import type { Session } from '../../src/core/session.ts';
import { ROOT, readLevel, readReplay, replayPath } from '../../tools/lib/files.ts';
import { REPLAY_NAMES } from '../determinism/shared.ts';
import { gateLayouts, gateTimeout } from '../gate-matrix.ts';

const COPY_RE = /^[\x20-\x7E\n]*$/;
/** A portrait, a landscape and a desktop layout; every preset in a gate run (tests/gate-matrix.ts). */
const LAYOUTS = gateLayouts(['pixel4a-portrait', 'pixel4a-landscape', 'desktop-1366']);
/** Ticks between the frames compared, so each replay is sampled through its length. */
const SAMPLE_EVERY = 37;

/** Everything a copy could disturb. */
const probe = (s: Session) => ({ tick: s.tick, sim: s.simHash(), planes: s.planeHashes(), snapshot: Array.from(s.snapshot()) });

describe('copyTextOfGolden', () => {
  it('is the golden glyph plane, view band only, without the row-end sentinel', () => {
    const buf = createCellBuffer({ cols: 3, rows: 4, viewRow0: 1, viewRows: 2 });
    for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) writeCell(buf, c, r, 33 + r * 3 + c, 0, Role.architecture, 0);
    const golden = serializeFrame(buf);
    expect(golden).toContain(ROW_END);
    expect(copyTextOfGolden(golden)).toBe('DEF\nGHI');
    expect(copyTextOfGolden(golden)).toBe(toClipboardText(buf));
  });

  it('rejects text that is not a golden frame', () => {
    expect(() => copyTextOfGolden('not a frame\n')).toThrow();
  });
});

describe.each(REPLAY_NAMES)('copy over the %s replay', (name) => {
  const rp = readReplay(replayPath(name));
  const level = readLevel(rp.header.level);

  it.each(LAYOUTS)('%s: every sampled tick copies its golden frame text, and copying changes nothing', (layout) => {
    const s = sessionForReplay(rp, level, { name, layout });
    let compared = 0;
    let changed = 0;
    let prev = '';
    const check = (): void => {
      const before = probe(s);
      const text = s.frame('text');
      expect(s.frame('text')).toBe(text);
      expect(probe(s)).toEqual(before);
      const golden = s.frame('golden');
      expect(text, `tick ${s.tick}`).toBe(copyTextOfGolden(golden));
      const { meta } = parseFrame(golden);
      expect(text).toMatch(COPY_RE);
      const lines = text.split('\n');
      expect(lines).toHaveLength(meta.viewRows);
      for (const line of lines) expect(line).toHaveLength(meta.cols);
      if (text !== prev) changed++;
      prev = text;
      compared++;
    };
    check();
    let t = 0;
    for (const run of rp.runs) {
      for (let i = 0; i < run.count; i++, t++) {
        // Typeset only the sampled ticks: the per-tick frames are the replay hash tests' job.
        s.step(run.intent, { render: 'none' });
        if (t % SAMPLE_EVERY === SAMPLE_EVERY - 1) {
          s.render();
          check();
        }
      }
    }
    s.render();
    check();
    expect(compared).toBeGreaterThan(2);
    // Not vacuous: the frames compared are not all one frame.
    expect(changed).toBeGreaterThan(1);
  }, gateTimeout(60_000));
});

describe('copy and the committed session goldens', () => {
  const read = (f: string): string => readFileSync(resolve(ROOT, 'tests', 'golden', 'session', f), 'utf8');

  it.each(['pixel4a-portrait', 'pixel4a-landscape'])('the start view, %s, copies the committed golden text', (layout) => {
    const s = sessionForReplay(readReplay(replayPath('turn-sweep')), readLevel('typesetter-test'), { name: 'turn-sweep', layout });
    expect(s.frame('text')).toBe(copyTextOfGolden(read(`start.${layout}.frame.txt`)));
  });

  it('negative control: one changed cell no longer copies the golden text', () => {
    const s = sessionForReplay(readReplay(replayPath('turn-sweep')), readLevel('typesetter-test'), { name: 'turn-sweep', layout: 'pixel4a-portrait' });
    const golden = read('start.pixel4a-portrait.frame.txt');
    const text = s.frame('text');
    const flipped = (text[0] === '#' ? '.' : '#') + text.slice(1);
    expect(flipped).not.toBe(copyTextOfGolden(golden));
  });

  it('negative control: copy reads the session without changing it, and a step does change it', () => {
    const s = sessionForReplay(readReplay(replayPath('walk-route')), readLevel('typesetter-test'), { layout: 'pixel4a-portrait' });
    const before = probe(s);
    s.frame('text');
    expect(probe(s)).toEqual(before);
    s.step({ move: 1, strafe: 0, turnBam: 0, fire: 0, use: 0, weapon: 0 });
    expect(probe(s)).not.toEqual(before);
  });
});

describe('what a copy contains', () => {
  it('whole logical columns: the pan (frac) and col0 bookkeeping do not change the text', () => {
    const buf = createCellBuffer({ cols: 4, rows: 2, col0: 0, frac: 0 });
    for (let r = 0; r < 2; r++) for (let c = 0; c < 4; c++) writeCell(buf, c, r, 33 + r * 4 + c, 0, Role.architecture, 0);
    const panned: CellView = { ...buf, meta: createFrameMeta({ cols: 4, rows: 2, M: 64, col0: 17, frac: 200 }) };
    expect(toClipboardText(panned)).toBe(toClipboardText(buf));
    expect(toClipboardText(buf)).toBe('ABCD\nEFGH');
  });

  it('no letterbox: the spare columns either side of the window are never copied', () => {
    const buf = createCellBuffer({ cols: 2, rows: 2 });
    for (let r = 0; r < 2; r++) {
      buf.gpu[cellIndex(buf.meta.stride, -1, r) * TEXEL_BYTES + GLYPH] = 3; // '#'
      buf.gpu[cellIndex(buf.meta.stride, 2, r) * TEXEL_BYTES + GLYPH] = 3;
    }
    expect(toClipboardText(buf)).toBe('  \n  ');
  });

  it('no HUD band: only the 3D view rows [viewRow0, viewRow0 + viewRows)', () => {
    const buf = createCellBuffer({ cols: 2, rows: 5, viewRow0: 1, viewRows: 3 });
    for (let c = 0; c < 2; c++) {
      writeCell(buf, c, 0, 3, 0, Role.architecture, 0); // '#' above the band
      writeCell(buf, c, 4, 3, 0, Role.architecture, 0); // '#' below it
    }
    expect(toClipboardText(buf)).toBe('  \n  \n  ');
  });

  it('weapon art is included: the overlay composite, with actors showing through', () => {
    const buf = createCellBuffer({ cols: 3, rows: 2 });
    writeCell(buf, 2, 1, 37, 7, Role.creatureLetter, Flag.actor); // 'E'
    const overlay = createOverlayBuffer(3, 2);
    for (let c = 0; c < 3; c++) writeOverlayCell(overlay, c, 1, 92, 9, Role.weapon, Flag.overlay); // '|'
    expect(toClipboardText(buf, overlay)).toBe('   \n||E');
    // Negative control: without the overlay the weapon row is blank.
    expect(toClipboardText(buf)).toBe('   \n  E');
  });
});

describe('the output invariant', () => {
  it('maps through a 95-entry table of the printable ASCII characters', () => {
    expect(GLYPH_COUNT).toBe(95);
    expect(GLYPH_CHARS).toHaveLength(GLYPH_COUNT);
    expect(Object.isFrozen(GLYPH_CHARS)).toBe(true);
    expect(GLYPH_CHARS.join('')).toMatch(/^[\x20-\x7E]{95}$/);
    expect(new Set(GLYPH_CHARS).size).toBe(GLYPH_COUNT);
  });

  it('fuzz: random buffers and overlays copy printable ASCII rows, cell for cell the composite glyph', () => {
    const rng = stream(1010, 'copy-fuzz');
    const below = (n: number): number => nextBelow(rng, n);
    for (let iter = 0; iter < 400; iter++) {
      const cols = 1 + below(96);
      const rows = 1 + below(64);
      const viewRow0 = below(rows);
      const viewRows = 1 + below(rows - viewRow0);
      const buf = createCellBuffer({ cols, rows, viewRow0, viewRows, M: 1000, col0: below(1000), frac: below(256) });
      const overlay = createOverlayBuffer(cols, rows);
      const withOverlay = below(2) === 1;
      // Fill the spare columns too: they must never leak.
      for (let i = 0; i < buf.gpu.length; i += TEXEL_BYTES) {
        buf.gpu[i + GLYPH] = below(GLYPH_COUNT);
        buf.gpu[i + 1] = below(FG_COUNT);
        buf.gpu[i + ROLE] = below(ROLE_LIMIT);
        buf.gpu[i + FLAGS] = below(256);
      }
      for (let i = 0; i < overlay.gpu.length; i += TEXEL_BYTES) {
        overlay.gpu[i + GLYPH] = below(GLYPH_COUNT);
        overlay.gpu[i + ROLE] = below(4) === 0 ? below(ROLE_LIMIT) : Role.empty;
      }
      const text = withOverlay ? toClipboardText(buf, overlay) : toClipboardText(buf);
      expect(text).toMatch(COPY_RE);
      const lines = text.split('\n');
      expect(lines).toHaveLength(viewRows);
      for (let r = 0; r < viewRows; r++) {
        const line = lines[r] ?? '';
        expect(line).toHaveLength(cols);
        for (let c = 0; c < cols; c++) {
          const so = cellIndex(buf.meta.stride, c, viewRow0 + r) * TEXEL_BYTES;
          const oo = overlayIndex(cols, c, viewRow0 + r) * TEXEL_BYTES;
          const top = withOverlay && overlayWins(buf.gpu[so + FLAGS] ?? 0, buf.gpu[so + ROLE] ?? 0, overlay.gpu[oo + ROLE] ?? 0);
          const g = top ? overlay.gpu[oo + GLYPH] : buf.gpu[so + GLYPH];
          if (line[c] !== GLYPH_CHARS[g ?? -1]) expect(`iter ${iter} (${c}, ${viewRow0 + r}): ${line[c]}`).toBe(GLYPH_CHARS[g ?? -1]);
        }
      }
    }
  });

  it('negative control: a glyph outside the table throws instead of copying', () => {
    const buf = createCellBuffer({ cols: 1, rows: 1 });
    writeCell(buf, 0, 0, GLYPH_COUNT, 0, Role.architecture, 0);
    expect(() => toClipboardText(buf)).toThrow(RangeError);
    const overlay = createOverlayBuffer(1, 1);
    writeCell(buf, 0, 0, 0, 0, Role.architecture, 0);
    writeOverlayCell(overlay, 0, 0, 255, 0, Role.weapon, Flag.overlay);
    expect(() => toClipboardText(buf, overlay)).toThrow(RangeError);
  });
});
