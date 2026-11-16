import { describe, expect, it } from 'vitest';
import {
  CELL_BUFFER_VERSION,
  cellIndex,
  createCellBuffer,
  createOverlayBuffer,
  Flag,
  GLYPH,
  writeCell,
  writeOverlayCell,
  type CellBuffer,
} from '../../src/core/cells/buffer.ts';
import { Role } from '../../src/core/cells/roles.ts';
import { FRAME_FORMAT_VERSION, parseFrame, ROW_END, serializeFrame, toClipboardText } from '../../src/core/cells/text.ts';

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Fills every logical cell from a per-cell function (row-major index `i`). */
function fill(buf: CellBuffer, f: (i: number) => [glyph: number, fg: number, role: number, flags: number]): void {
  const { cols, rows } = buf.meta;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const [glyph, fg, role, flags] = f(r * cols + c);
      writeCell(buf, c, r, glyph, fg, role, flags);
    }
  }
}

/** The glyph-plane rows of a serialized frame (between `[glyph]` and `[fg]`). */
function glyphRows(text: string): string[] {
  const lines = text.split('\n');
  return lines.slice(lines.indexOf('[glyph]') + 1, lines.indexOf('[fg]'));
}

describe('serializeFrame', () => {
  it('writes a 3x2 buffer with glyphs [0, 1, 2, ...] as the documented header and planes', () => {
    const buf = createCellBuffer({ cols: 3, rows: 2 });
    const fgs = [0, 1, 2, 61, 62, 63];
    const roles = [
      [Role.architecture, 0],
      [Role.creatureLetter, Flag.reverse | Flag.actor],
      [Role.pickup, Flag.actor | Flag.debug],
      [Role.empty, 0],
      [Role.creatureBody, Flag.actor],
      [Role.splatter, 0],
    ] as const;
    fill(buf, (i) => [i, fgs[i] ?? 0, roles[i]?.[0] ?? 0, roles[i]?.[1] ?? 0]);

    expect(serializeFrame(buf)).toBe(
      [
        `frame-format=${FRAME_FORMAT_VERSION} cell-buffer=${CELL_BUFFER_VERSION}`,
        'replay=- seed=0 tick=0 layout=- options=0 degrade=0',
        'cols=3 rows=2 stride=5 viewRow0=0 viewRows=2 col0=0 frac=0 M=3 layoutId=0',
        'font=- ramp=- palette=- tuning=- lut=-',
        '[glyph]',
        ' !"¦',
        '#$%¦',
        '[fg]',
        'ABC',
        '9+/',
        '[semantic]',
        // role | (reverse << 5): architecture 1, reverse letter 6|32, pickup 10 (actor and
        // debug flags are not written), empty 0, creatureBody 7, splatter 14.
        `${B64[1]}${B64[38]}${B64[10]}`,
        `${B64[0]}${B64[7]}${B64[14]}`,
        '',
      ].join('\n'),
    );
  });

  it('records the header fields it is given', () => {
    const buf = createCellBuffer({ cols: 1, rows: 1, tick: 42, options: 5 });
    const text = serializeFrame(buf, {
      header: { replay: 'turn-180', seed: 7, layout: 'phone-portrait', degrade: 1, font: 'a1b2c3d4', lut: '0000beef' },
    });
    expect(text.split('\n').slice(0, 4)).toEqual([
      `frame-format=${FRAME_FORMAT_VERSION} cell-buffer=${CELL_BUFFER_VERSION}`,
      'replay=turn-180 seed=7 tick=42 layout=phone-portrait options=5 degrade=1',
      'cols=1 rows=1 stride=3 viewRow0=0 viewRows=1 col0=0 frac=0 M=1 layoutId=0',
      'font=a1b2c3d4 ramp=- palette=- tuning=- lut=0000beef',
    ]);
  });

  it('gives every glyph row length cols + 1, even when it is all spaces', () => {
    const buf = createCellBuffer({ cols: 4, rows: 3 });
    writeCell(buf, 1, 1, 33, 0, Role.architecture, 0); // one non-space cell in the middle row
    const rows = glyphRows(serializeFrame(buf));
    expect(rows).toEqual(['    ¦', ' A  ¦', '    ¦']);
    for (const row of rows) {
      expect(row).toHaveLength(4 + 1);
      expect(row.endsWith(ROW_END)).toBe(true);
    }
  });

  it('reads only the logical window, never the spare columns', () => {
    const buf = createCellBuffer({ cols: 2, rows: 1 });
    // Spare columns -1 and cols live at stride indices 0 and cols + 1.
    buf.gpu[cellIndex(buf.meta.stride, -1, 0) * 4 + GLYPH] = 200;
    buf.gpu[cellIndex(buf.meta.stride, 2, 0) * 4 + GLYPH] = 200;
    expect(glyphRows(serializeFrame(buf))).toEqual(['  ¦']);
    expect(toClipboardText(buf)).toBe('  ');
  });

  it('composites the overlay over the scene wherever the overlay role is not empty', () => {
    const buf = createCellBuffer({ cols: 3, rows: 1 });
    fill(buf, () => [14, 5, Role.architecture, 0]); // '.'
    const overlay = createOverlayBuffer(3, 1);
    writeOverlayCell(overlay, 1, 0, 3, 9, Role.weapon, Flag.overlay); // '#'
    const parsed = parseFrame(serializeFrame(buf, { overlay }));
    expect(Array.from(parsed.glyph)).toEqual([14, 3, 14]);
    expect(Array.from(parsed.fg)).toEqual([5, 9, 5]);
    expect(Array.from(parsed.semantic)).toEqual([Role.architecture, Role.weapon, Role.architecture]);
    expect(toClipboardText(buf, overlay)).toBe('.#.');
  });

  it('an actor scene cell (R5a priority 1-7, the actor flag) shows through the overlay', () => {
    const buf = createCellBuffer({ cols: 3, rows: 1 });
    fill(buf, (i) => (i === 1 ? [37, 7, Role.creatureLetter, Flag.actor] : [14, 5, Role.architecture, 0])); // 'E' in the middle
    const overlay = createOverlayBuffer(3, 1);
    for (let c = 0; c < 3; c++) writeOverlayCell(overlay, c, 0, 3, 9, Role.weapon, Flag.overlay); // '#'
    expect(toClipboardText(buf, overlay)).toBe('#E#');
    expect(Array.from(parseFrame(serializeFrame(buf, { overlay })).semantic)).toEqual([Role.weapon, Role.creatureLetter, Role.weapon]);
  });
});

describe('parseFrame', () => {
  it('round-trips the glyph, fg and semantic planes, the header and the meta', () => {
    const cols = 7;
    const rows = 5;
    const buf = createCellBuffer({ cols, rows, viewRow0: 1, viewRows: 3, col0: 11, frac: 200, M: 900, layoutId: 2, tick: 99, options: 3 });
    fill(buf, (i) => [(i * 7) % 95, (i * 13) % 64, i % 16, i % 3 === 0 ? Flag.reverse : 0]);
    const header = { replay: 'stress', seed: 123456, layout: 'desktop', degrade: 2, font: 'f0f0f0f0', ramp: '-', palette: 'p', tuning: 't', lut: 'l' };

    const parsed = parseFrame(serializeFrame(buf, { header }));

    const n = cols * rows;
    const glyph = new Uint8Array(n);
    const fg = new Uint8Array(n);
    const semantic = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      glyph[i] = (i * 7) % 95;
      fg[i] = (i * 13) % 64;
      semantic[i] = (i % 16) | (i % 3 === 0 ? 1 << 5 : 0);
    }
    expect(parsed.glyph).toEqual(glyph);
    expect(parsed.fg).toEqual(fg);
    expect(parsed.semantic).toEqual(semantic);
    expect(parsed.header).toEqual(header);
    expect(parsed.meta).toEqual(buf.meta);
  });

  it('rejects a glyph row without its sentinel', () => {
    const text = serializeFrame(createCellBuffer({ cols: 2, rows: 1 }));
    expect(() => parseFrame(text.replace('  ¦', '   '))).toThrow();
  });
});

describe('R2 guard', () => {
  it('throws on a glyph value >= 95', () => {
    const buf = createCellBuffer({ cols: 2, rows: 2 });
    writeCell(buf, 1, 1, 95, 0, Role.architecture, 0);
    expect(() => serializeFrame(buf)).toThrow(RangeError);
    expect(() => toClipboardText(buf)).toThrow(RangeError);
    writeCell(buf, 1, 1, 255, 0, Role.architecture, 0);
    expect(() => serializeFrame(buf)).toThrow(RangeError);
    writeCell(buf, 1, 1, 94, 0, Role.architecture, 0);
    expect(() => serializeFrame(buf)).not.toThrow();
  });

  it('throws on an fg value >= 64 or a role >= 32', () => {
    const buf = createCellBuffer({ cols: 1, rows: 1 });
    writeCell(buf, 0, 0, 0, 64, Role.empty, 0);
    expect(() => serializeFrame(buf)).toThrow(RangeError);
    writeCell(buf, 0, 0, 0, 0, 32, 0);
    expect(() => serializeFrame(buf)).toThrow(RangeError);
  });
});

describe('toClipboardText', () => {
  it('contains only printable ASCII and newlines, one line per view row', () => {
    const cols = 19;
    const rows = 8;
    const buf = createCellBuffer({ cols, rows, viewRow0: 1, viewRows: 6 });
    fill(buf, (i) => [i % 95, 0, Role.architecture, i % 2 === 0 ? Flag.reverse : 0]);
    const text = toClipboardText(buf);

    expect(text).toMatch(/^[\x20-\x7E\n]*$/);
    const lines = text.split('\n');
    expect(lines).toHaveLength(6);
    for (const line of lines) expect(line).toHaveLength(cols);
    // The view band starts at viewRow0: its first line is row 1.
    expect(lines[0]).toBe(Array.from({ length: cols }, (_, c) => String.fromCharCode(0x20 + ((cols + c) % 95))).join(''));
  });
});
