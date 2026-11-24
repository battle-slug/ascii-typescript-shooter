// The typesetter barrel, measured by the R21 size gate (tools/size.ts builds it
// in library mode: ES, minified, no externals). It re-exports the typesetter
// and the data it ships with: the font, the tone ramp, the palette rows, the
// compiled weapon art (art/weapons/) and creature art (art/creatures/), and
// later edge-lut.ts and the textures.
// The `?cvd=` rows (cvdRow) are dev and preview only, so they are not
// re-exported here.
// typeset/* never imports sim/* or render/caster.ts (tests/lint/typeset-imports.test.ts).

export * as font from '../font/glyphs.gen.ts';
export * as toneRamp from './tone-ramp.gen.ts';
export { paletteRowFor, paletteTexture } from './palette.ts';
export { createTypesetter, typesetFrame } from './typesetter.ts';
export { createLightPass, lightFrame } from './light.ts';
export { LADDER_GLYPH, LADDER_SHADE, LADDER_STEPS, TONE_FG, TONE_GLYPH, toneStep } from './tone.ts';
export { creatureVisibility, pickupVisible, visShade, visUpper } from './visibility.ts';
export { WEAPON_PIECES, WEAPON_SIZES } from './weapon.ts';
export { CREATURE_ART, SLOT_ROWS } from './creature-art.ts';
