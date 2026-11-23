import { describe, expect, it } from 'vitest';
import {
  CELL_BUFFER_VERSION,
  cellIndex,
  createCellBuffer,
  createFrameMeta,
  createOverlayBuffer,
  setFrameMeta,
  DEPTH_FAR,
  FG,
  FLAGS,
  GLYPH,
  ROLE,
  TEXEL_BYTES,
  writeCell,
  type CellView,
} from '../../src/core/cells/buffer.ts';

describe('CellBuffer v1', () => {
  it('interleaves [glyph, fg, role, flags] texels with stride cols + 2', () => {
    const buf = createCellBuffer({ cols: 4, rows: 3 });
    expect(CELL_BUFFER_VERSION).toBe(1);
    expect([GLYPH, FG, ROLE, FLAGS, TEXEL_BYTES]).toEqual([0, 1, 2, 3, 4]);
    expect(buf.meta.stride).toBe(6);
    expect(buf.gpu).toHaveLength(6 * 3 * 4);
    expect(buf.entity).toHaveLength(6 * 3);
    expect(buf.depth).toHaveLength(6 * 3);
    expect(buf.depth.every((d) => d === DEPTH_FAR)).toBe(true);

    writeCell(buf, 2, 1, 10, 20, 3, 0b0101);
    const o = cellIndex(buf.meta.stride, 2, 1) * TEXEL_BYTES;
    expect(o).toBe((1 * 6 + 3) * 4);
    expect(Array.from(buf.gpu.subarray(o, o + 4))).toEqual([10, 20, 3, 0b0101]);
  });

  it('stores spare columns -1 and cols at indices 0 and cols + 1', () => {
    expect(cellIndex(6, -1, 2)).toBe(12);
    expect(cellIndex(6, 4, 2)).toBe(17);
  });

  it('has an overlay with stride cols and no spare columns', () => {
    const ov = createOverlayBuffer(5, 2);
    expect(ov.gpu).toHaveLength(5 * 2 * 4);
  });

  it('carries frozen frame metadata with band rows and defaults', () => {
    const meta = createFrameMeta({ cols: 80, rows: 30, viewRow0: 2, viewRows: 24 });
    expect(Object.isFrozen(meta)).toBe(true);
    expect(meta).toEqual({ version: 1, cols: 80, rows: 30, stride: 82, viewRow0: 2, viewRows: 24, col0: 0, frac: 0, M: 80, layoutId: 0, options: 0, tick: 0 });
    expect(createFrameMeta({ cols: 3, rows: 2 }).viewRows).toBe(2);
  });

  it('rejects metadata outside the contract', () => {
    expect(() => createFrameMeta({ cols: 0, rows: 1 })).toThrow(RangeError);
    expect(() => createFrameMeta({ cols: 2, rows: 4, viewRow0: 2, viewRows: 3 })).toThrow(RangeError);
    expect(() => createFrameMeta({ cols: 2, rows: 1, frac: 256 })).toThrow(RangeError);
    expect(() => createFrameMeta({ cols: 2, rows: 1, M: 10, col0: 10 })).toThrow(RangeError);
    expect(() => createFrameMeta({ cols: 2.5, rows: 1 })).toThrow(RangeError);
  });

  it('is handed to consumers as a read-only CellView', () => {
    const view: CellView = createCellBuffer({ cols: 1, rows: 1 });
    // @ts-expect-error consumers cannot write texels
    view.gpu[0] = 1;
    // @ts-expect-error consumers cannot fill planes
    view.depth.fill(0);
    // @ts-expect-error consumers cannot replace meta
    view.meta = createFrameMeta({ cols: 1, rows: 1 });
    expect(view.gpu).toBeInstanceOf(Uint8Array);
  });
});

describe('setFrameMeta (the typesetter rewrites the buffer\'s meta in place)', () => {
  it('rewrites the same object with createFrameMeta\'s fields and validation', () => {
    const buf = createCellBuffer({ cols: 80, rows: 30 });
    const meta = buf.meta;
    setFrameMeta(buf, 80, 30, 400, 399, 255, 12345, 7, 5);
    expect(buf.meta).toBe(meta);
    expect(meta).toEqual(createFrameMeta({ cols: 80, rows: 30, M: 400, col0: 399, frac: 255, tick: 12345, layoutId: 7, options: 5 }));
    expect(() => setFrameMeta(buf, 81, 30, 400, 0, 0, 0, 0, 0)).toThrow(RangeError);
    expect(() => setFrameMeta(buf, 80, 30, 400, 400, 0, 0, 0, 0)).toThrow(RangeError);
    expect(() => setFrameMeta(buf, 80, 30, 400, 0, 256, 0, 0, 0)).toThrow(RangeError);
    expect(() => setFrameMeta(buf, 80, 30, 400, 0, 0, -1, 0, 0)).toThrow(RangeError);
  });
});
