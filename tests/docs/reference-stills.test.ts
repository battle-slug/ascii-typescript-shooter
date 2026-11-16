// docs/playtests/reference-stills/ (plan task 0.12): 6–10 hand-written target
// frames. Each is printable ASCII, has one rectangular frame of the declared
// size, uses only glyphs the glyph budget allows (no digits; letters only from
// the candidate identity set), and annotates the stage of its elements.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CANDIDATES, RESERVED } from '../../tools/letter-screen.ts';

const DIR = fileURLToPath(new URL('../../docs/playtests/reference-stills/', import.meta.url));
const files = readdirSync(DIR).filter((f) => /^\d\d-[a-z0-9-]+\.txt$/.test(f)).sort();
const RE_FRAME = /^=== frame (\d+)x(\d+) ===\n([\s\S]*?)\n=== end ===$/m;

describe('reference stills', () => {
  it('has 6 to 10 stills', () => {
    expect(files.length).toBeGreaterThanOrEqual(6);
    expect(files.length).toBeLessThanOrEqual(10);
  });

  it('covers lit, dim and dark rooms, a crowd, a corridor and a door', () => {
    const all = files.join(' ');
    for (const k of ['lit', 'dim', 'dark', 'crowd', 'corridor', 'door']) expect(all).toContain(k);
  });

  describe.each(files)('%s', (f) => {
    const text = readFileSync(join(DIR, f), 'utf8');

    it('is printable ASCII only', () => {
      expect(text).toMatch(/^[\x20-\x7E\n]*$/);
    });

    it('has one rectangular frame of the declared size', () => {
      const m = RE_FRAME.exec(text);
      expect(m).not.toBeNull();
      const [, w, h, body] = m ?? [];
      const rows = (body ?? '').split('\n');
      expect(rows.length).toBe(Number(h));
      for (const r of rows) expect(r.length).toBe(Number(w));
    });

    it('uses only allowed glyphs: no digits, identity letters from the candidate set', () => {
      const body = RE_FRAME.exec(text)?.[3] ?? '';
      expect(body).not.toMatch(/\d/);
      const letters = new Set(body.replace(/[^A-Za-z]/g, ''));
      for (const ch of letters) expect(CANDIDATES.includes(ch.toLowerCase()), `letter ${ch}`).toBe(true);
    });

    it('annotates the stage each element arrives in, and every reserved glyph it uses', () => {
      const notes = text.slice(0, text.indexOf('=== frame'));
      expect(notes).toMatch(/Stage 1/);
      const body = RE_FRAME.exec(text)?.[3] ?? '';
      const spans = notes.match(/`[^`\n]+`/g) ?? [];
      for (const ch of RESERVED) if (body.includes(ch)) expect(spans.some((s) => s.includes(ch)), `reserved ${ch} annotated`).toBe(true);
    });
  });
});
