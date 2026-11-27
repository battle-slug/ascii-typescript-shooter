// Annotated frames and per-plane hashes (task 0.9): both read the scene and
// overlay composite of the logical window, like the golden planes. The plane
// hashes carry the map's too (its plate: render/map-plate.ts, at the user's
// request, before Stage 2), which no cell plane reads and which reads no cell.

import { describe, expect, it } from 'vitest';
import { annotateFrame } from '../../src/core/cells/annotate.ts';
import { cellIndex, createCellBuffer, createOverlayBuffer, Flag, writeCell, writeOverlayCell, type CellBuffer } from '../../src/core/cells/buffer.ts';
import { mapHash, planeHashes, PLANES } from '../../src/core/cells/planes.ts';
import { fnv1a32 } from '../../src/core/math/hash.ts';
import { MAP_MAX } from '../../src/core/render/map-plate.ts';
import { Role } from '../../src/core/cells/roles.ts';
import { toClipboardText } from '../../src/core/cells/text.ts';

const g = (ch: string): number => ch.charCodeAt(0) - 0x20;

/** A 5×3 frame: '.' architecture everywhere, creature 7 ("Gg") and pickup 9 ("+"). */
function frame(): CellBuffer {
  const buf = createCellBuffer({ cols: 5, rows: 3, tick: 12 });
  for (let r = 0; r < 3; r++) for (let c = -1; c <= 5; c++) writeCell(buf, c, r, g('.'), 5, Role.architecture, 0);
  writeCell(buf, 1, 0, g('G'), 9, Role.creatureLetter, Flag.actor | Flag.reverse);
  writeCell(buf, 1, 1, g('g'), 8, Role.creatureBody, Flag.actor);
  writeCell(buf, 3, 2, g('+'), 40, Role.pickup, Flag.actor);
  const { stride } = buf.meta;
  buf.entity[cellIndex(stride, 1, 0)] = 7;
  buf.entity[cellIndex(stride, 1, 1)] = 7;
  buf.entity[cellIndex(stride, 3, 2)] = 9;
  return buf;
}

describe('annotateFrame', () => {
  it('holds the text rows, fg as family.shade and the reverse-video cells', () => {
    const a = annotateFrame(frame());
    expect(a).toMatchObject({ format: 'annotated-v1', tick: 12, cols: 5, rows: 3, viewRow0: 0, viewRows: 3 });
    expect(a.text).toEqual(['.G...', '.g...', '...+.']);
    expect(a.text.join('\n')).toBe(toClipboardText(frame()));
    expect(a.fg[0]).toEqual(['1.1', '2.1', '1.1', '1.1', '1.1']);
    expect(a.fg[2]![3]).toBe('10.0');
    expect(a.reverse).toEqual([[1, 0]]);
  });

  it('lists each entity once, by id, with its role, glyph, case, cells and fg', () => {
    const a = annotateFrame(frame());
    expect(a.entities).toEqual([
      { id: 7, role: 'creatureLetter', glyph: 'G', case: 'upper', cells: [[1, 0], [1, 1]], fg: '2.1' },
      { id: 9, role: 'pickup', glyph: '+', case: 'none', cells: [[3, 2]], fg: '10.0' },
    ]);
  });

  it('entities equals the set of non-zero entity ids in the logical window (spares ignored)', () => {
    const buf = frame();
    buf.entity[cellIndex(buf.meta.stride, -1, 0)] = 99; // spare column
    const ids = new Set<number>();
    for (let r = 0; r < 3; r++) for (let c = 0; c < 5; c++) if (buf.entity[cellIndex(buf.meta.stride, c, r)]! !== 0) ids.add(buf.entity[cellIndex(buf.meta.stride, c, r)]!);
    expect(new Set(annotateFrame(buf).entities.map((e) => e.id))).toEqual(ids);
  });

  it('reads the composite: an overlay texel wins over a non-actor cell', () => {
    const ov = createOverlayBuffer(5, 3);
    writeOverlayCell(ov, 0, 0, g('W'), 60, Role.weapon, Flag.overlay);
    writeOverlayCell(ov, 1, 0, g('W'), 60, Role.weapon, Flag.overlay); // under the creature letter: loses
    const a = annotateFrame(frame(), ov);
    expect(a.text[0]).toBe('WG...');
    expect(a.fg[0]![0]).toBe('15.0');
  });
});

describe('planeHashes', () => {
  it('names the five planes', () => {
    expect(PLANES).toEqual(['glyph', 'fg', 'semantic', 'entity', 'depth']);
  });

  it('a change to one plane changes only that plane hash', () => {
    const base = planeHashes(frame());
    const edits: [string, (b: CellBuffer) => void][] = [
      ['glyph', (b) => writeCell(b, 4, 0, g('#'), 5, Role.architecture, 0)],
      ['fg', (b) => writeCell(b, 4, 0, g('.'), 6, Role.architecture, 0)],
      ['semantic', (b) => writeCell(b, 4, 0, g('.'), 5, Role.door, 0)],
      ['entity', (b) => (b.entity[cellIndex(b.meta.stride, 4, 0)] = 3)],
      ['depth', (b) => (b.depth[cellIndex(b.meta.stride, 4, 0)] = 100)],
    ];
    for (const [plane, edit] of edits) {
      const b = frame();
      edit(b);
      const h = planeHashes(b);
      for (const p of PLANES) {
        if (p === plane) expect(h[p], p).not.toBe(base[p]);
        else expect(h[p], `${plane} edit changed ${p}`).toBe(base[p]);
      }
    }
  });

  it('the semantic plane holds the reverse bit; spare columns are not hashed', () => {
    const b = frame();
    writeCell(b, 1, 0, g('G'), 9, Role.creatureLetter, Flag.actor);
    expect(planeHashes(b).semantic).not.toBe(planeHashes(frame()).semantic);
    const s = frame();
    writeCell(s, -1, 1, g('#'), 1, Role.door, 0);
    writeCell(s, 5, 1, g('#'), 1, Role.door, 0);
    expect(planeHashes(s)).toEqual(planeHashes(frame()));
  });

  it('the map’s hash: fnv1a32 of the plate’s side, one byte (at most MAP_MAX), then its size² bytes, row-major; the array past them is not the frame’s', () => {
    expect(MAP_MAX).toBeLessThan(256);
    const px = new Uint8Array(MAP_MAX * MAP_MAX);
    for (let i = 0; i < 12 * 12; i++) px[i] = (i * 37) % 65;
    const plate = { size: 12, px };
    expect(mapHash(plate)).toBe(fnv1a32(Uint8Array.from([12, ...px.subarray(0, 144)])));
    px[144] = 9; // past the 12 × 12 frame
    expect(mapHash(plate)).toBe(fnv1a32(Uint8Array.from([12, ...px.subarray(0, 144)])));
    px[143] = (px[143]! + 1) % 65;
    expect(mapHash(plate)).not.toBe(fnv1a32(Uint8Array.from([12, ...px.subarray(0, 143)])));
    // No map: the side alone, 0; an empty plate of a side: that side and its zeros.
    expect(mapHash({ size: 0, px })).toBe(fnv1a32(Uint8Array.of(0)));
    expect(mapHash()).toBe(fnv1a32(Uint8Array.of(0)));
    expect(mapHash({ size: 36, px: new Uint8Array(MAP_MAX * MAP_MAX) })).toBe(fnv1a32(Uint8Array.from([36, ...new Uint8Array(36 * 36)])));
    expect(() => mapHash({ size: 256, px: new Uint8Array(256 * 256) })).toThrow(RangeError);
  });

  it('planeHashes carries the map’s hash, which reads only the plate: a plate pixel changes it alone, a cell never does', () => {
    const plate = { size: 24, px: new Uint8Array(24 * 24).fill(3) };
    const base = planeHashes(frame(), undefined, plate);
    expect(base.map).toBe(mapHash(plate));
    expect(planeHashes(frame()).map, 'no plate: no map').toBe(mapHash());
    plate.px[100] = 5;
    const moved = planeHashes(frame(), undefined, plate);
    expect(moved.map).not.toBe(base.map);
    for (const p of PLANES) expect(moved[p], p).toBe(base[p]);
    const b = frame();
    writeCell(b, 4, 0, g('#'), 5, Role.architecture, 0);
    expect(planeHashes(b, undefined, plate).map).toBe(moved.map);
  });
});
