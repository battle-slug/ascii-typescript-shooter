// Golden dump of all 95 shipped glyphs: tests/golden/font/glyphs.txt.
// Accept a reviewed change with `npm run golden:accept`.

import { describe, expect, it } from 'vitest';
import { FONT_ROWS, GEN_HASH } from '../../src/core/font/glyphs.gen.ts';
import { dumpGlyphs } from '../../tools/font-import.ts';

describe('glyph golden', () => {
  it('dump has a header and 95 glyphs of 12 rows', () => {
    const lines = dumpGlyphs(FONT_ROWS, GEN_HASH).split('\n');
    expect(lines[0]).toBe(`font-dump=1 font=${GEN_HASH} cell=6x12 ascent=9 ink=# blank=.`);
    expect(lines.filter((l) => /^0x[0-9a-f]{2} /.test(l)).length).toBe(95);
    expect(lines.filter((l) => /^[.#]{6}$/.test(l)).length).toBe(95 * 12);
  });

  it('matches tests/golden/font/glyphs.txt', async () => {
    await expect(dumpGlyphs(FONT_ROWS, GEN_HASH)).toMatchFileSnapshot('../golden/font/glyphs.txt');
  });
});
