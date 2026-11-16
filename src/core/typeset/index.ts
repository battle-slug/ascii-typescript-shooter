// The typesetter barrel, measured by the R21 size gate (tools/size.ts builds it
// in library mode: ES, minified, no externals). It re-exports the typesetter
// and the data it ships with: the font, the tone ramp, and later edge-lut.ts,
// the textures and art/. Phase 0 has the placeholder typesetter only.
// typeset/* never imports sim/* or render/caster.ts (tests/lint/typeset-imports.test.ts).

export * as font from '../font/glyphs.gen.ts';
export * as toneRamp from './tone-ramp.gen.ts';
export { meanLightGlyph, placeholderPalette, playerStart, typesetPlaceholder } from './placeholder.ts';
