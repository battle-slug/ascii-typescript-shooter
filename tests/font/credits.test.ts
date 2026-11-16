import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FONT_CREDITS, SPLEEN_LICENSE } from '../../src/core/font/credits.ts';

const at = (rel: string): string => fileURLToPath(new URL(rel, import.meta.url));
const LICENSE = readFileSync(at('../../vendor/spleen/LICENSE'), 'utf8');

describe('font credits', () => {
  it('vendored LICENSE is the BSD 2-Clause text by Frederic Cambus', () => {
    expect(LICENSE).toContain('Copyright (c) 2018-2026, Frederic Cambus');
    expect(LICENSE).toContain('Redistributions of source code must retain the above copyright');
    expect(LICENSE).toContain('Redistributions in binary form must reproduce the above copyright');
    expect(LICENSE).not.toMatch(/endorse or promote/); // that would be BSD-3
  });

  it('credits.ts embeds the full license text verbatim', () => {
    expect(SPLEEN_LICENSE).toBe(LICENSE);
  });

  it('credits say the glyphs were modified and name the source', () => {
    expect(FONT_CREDITS).toContain('Spleen 6x12 2.2.0');
    expect(FONT_CREDITS).toContain('glyphs modified');
    expect(FONT_CREDITS).toContain('BSD-2-Clause');
    expect(FONT_CREDITS).toContain(LICENSE);
  });

  it('public/LICENSES.txt carries the same notice', () => {
    const txt = readFileSync(at('../../public/LICENSES.txt'), 'utf8');
    expect(txt).toContain(FONT_CREDITS);
  });
});
