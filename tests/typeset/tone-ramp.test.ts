import { describe, expect, it } from 'vitest';
import { FONT_ROWS, GEN_HASH as FONT_HASH } from '../../src/core/font/glyphs.gen.ts';
import { TONE_CHARS, TONE_GLYPHS, TONE_INK, TONE_STEPS, FONT_GEN_HASH } from '../../src/core/typeset/tone-ramp.gen.ts';
import { buildToneRamp, RAMP_CANDIDATES } from '../../tools/gen-tone-ramp.ts';
import { view } from '../font/view.ts';

describe('tone ramp', () => {
  it('is the plan ramp " .:;+%#" over the shipped font', () => {
    expect(TONE_CHARS).toBe(' .:;+%#');
    expect(TONE_STEPS).toBe(7);
    expect([...TONE_GLYPHS].map((g) => String.fromCharCode(0x20 + g)).join('')).toBe(TONE_CHARS);
    expect(FONT_GEN_HASH).toBe(FONT_HASH);
  });

  it('has strictly increasing ink coverage along the ramp', () => {
    const ink = [...TONE_CHARS].map((ch) => view(ch, FONT_ROWS).count());
    expect(ink[0]).toBe(0);
    for (let i = 1; i < ink.length; i++) expect(ink[i]!, `step ${i} '${TONE_CHARS[i]}'`).toBeGreaterThan(ink[i - 1]!);
    expect([...TONE_INK]).toEqual(ink);
  });

  it('sorts candidates by ink and rejects ties', () => {
    expect(buildToneRamp(FONT_ROWS, '#+ ').chars).toBe(' +#');
    expect(() => buildToneRamp(FONT_ROWS, " ',")).toThrow(/tie/); // ' and , both have 3 ink pixels
    expect(RAMP_CANDIDATES).toBe(' .:;+%#');
  });
});
