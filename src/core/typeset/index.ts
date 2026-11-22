// The typesetter barrel, measured by the R21 size gate (tools/size.ts builds it
// in library mode: ES, minified, no externals). It re-exports the typesetter
// and the data it ships with: the font, the tone ramp, the palette rows, and
// later edge-lut.ts, the textures and art/. The `?cvd=` rows (cvdRow) are dev
// and preview only, so they are not re-exported here.
// typeset/* never imports sim/* or render/caster.ts (tests/lint/typeset-imports.test.ts).

export * as font from '../font/glyphs.gen.ts';
export * as toneRamp from './tone-ramp.gen.ts';
export { paletteRowFor, paletteTexture } from './palette.ts';
export { createTypesetter, typesetFrame } from './typesetter.ts';
export { createLightPass, lightFrame } from './light.ts';
export { LADDER_GLYPH, LADDER_SHADE, LADDER_STEPS, TONE_FG, TONE_GLYPH, toneStep } from './tone.ts';
export { creatureVisibility, pickupVisible, visShade, visUpper } from './visibility.ts';
