import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createCellBuffer, writeCell, type CellBuffer } from '../../src/core/cells/buffer.ts';
import { Role } from '../../src/core/cells/roles.ts';
import { serializeFrame } from '../../src/core/cells/text.ts';
import { diffFrames } from '../../tools/frame-diff.ts';

const TOOL = fileURLToPath(new URL('../../tools/frame-diff.ts', import.meta.url));
const g = (ch: string): number => ch.charCodeAt(0) - 0x20;

function frame(edit?: (b: CellBuffer) => void): string {
  const b = createCellBuffer({ cols: 4, rows: 3, tick: 5 });
  for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) writeCell(b, c, r, g('.'), 4, Role.architecture, 0);
  edit?.(b);
  return serializeFrame(b, { header: { replay: 'x', layout: 'desktop-1366' } });
}

describe('diffFrames', () => {
  it('reports equal frames as the same', () => {
    expect(diffFrames(frame(), frame())).toMatchObject({ same: true, changed: 0, first: null });
  });

  it('prints both frames side by side with a ^ mask under each changed cell', () => {
    const d = diffFrames(frame(), frame((b) => writeCell(b, 2, 1, g('#'), 4, Role.architecture, 0)));
    expect(d).toMatchObject({ same: false, changed: 1, planes: { glyph: 1, fg: 0, semantic: 0 }, first: { col: 2, row: 1 } });
    expect(d.text).toContain('....¦  ....¦');
    expect(d.text).toContain('..#.¦');
    const lines = d.text.split('\n');
    const at = lines.findIndex((l) => l.includes('..#.¦'));
    expect(lines[at + 1]).toBe('  ^      ^');
  });

  it('counts fg and semantic changes the glyph plane cannot show', () => {
    const d = diffFrames(frame(), frame((b) => writeCell(b, 0, 0, g('.'), 9, Role.door, 0)));
    expect(d).toMatchObject({ changed: 1, planes: { glyph: 0, fg: 1, semantic: 1 } });
    expect(d.text).toMatch(/\n\^ {6}\^/);
  });

  it('names header and geometry differences', () => {
    const other = serializeFrame(createCellBuffer({ cols: 5, rows: 3 }));
    const d = diffFrames(frame(), other);
    expect(d.same).toBe(false);
    expect(d.text).toMatch(/geometry: 4x3 vs 5x3/);
  });
});

describe('tools/frame-diff.ts', () => {
  const dir = mkdtempSync(join(tmpdir(), 'frame-diff-'));
  const a = join(dir, 'a.frame.txt');
  const b = join(dir, 'b.frame.txt');
  const bad = join(dir, 'bad.frame.txt');
  writeFileSync(a, frame());
  writeFileSync(b, frame((x) => writeCell(x, 1, 1, g('#'), 4, Role.architecture, 0)));
  writeFileSync(bad, 'not a frame\n');
  const run = (...args: string[]): { code: number; out: string } => {
    try {
      return { code: 0, out: execFileSync(process.execPath, [TOOL, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) };
    } catch (err) {
      const e = err as { status: number; stdout: string };
      return { code: e.status, out: e.stdout };
    }
  };

  it('exits 0 for equal frames, 1 for different ones, 2 for bad input', () => {
    expect(run(a, a).code).toBe(0);
    expect(run(a, b).code).toBe(1);
    expect(run(a, bad).code).toBe(2);
    expect(run(a).code).toBe(2);
  });

  it('--json prints one JSON object', () => {
    const r = run(a, b, '--json');
    expect(r.code).toBe(1);
    expect(JSON.parse(r.out)).toMatchObject({ ok: true, same: false, changed: 1, first: { col: 1, row: 1 } });
    expect(JSON.parse(run(a, bad, '--json').out)).toMatchObject({ ok: false });
  });
});
