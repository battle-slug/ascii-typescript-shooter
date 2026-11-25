// Palette v0, authored in OKLCH (task 1.2; plan: "Palette"). tools/gen-palette.ts
// turns it into the runtime rows (typeset/palette.gen.ts) and the test metadata
// (tests/palette/palette.meta.gen.ts); tests/palette/*.test.ts hold the rules.
// The values here are starting values: the tests are the contract.
//
// - 16 families × 4 shades; fg = family·4 + shade; families in PALETTE_FAMILIES order.
// - Lightness carries threat versus scenery (the one cue every CVD type keeps):
//   scenery 0.28–0.57, threat 0.725–0.89, signal ≥ 0.97. Protan simulation
//   darkens the hot creature hues by about 0.07 in L, so the bands leave room.
// - Creatures: unaware shades {0, 1}, alerted {2, 3} = unaware + ALERT_SHADE_OFFSET.
//   Their alerted shades ask for more chroma than sRGB holds at that lightness;
//   the generator keeps L and h and reports the chroma it had to drop.
// - hurt (family 9, after the two species) is the hit cues' family, outside the
//   bands: each shade has one job (HURT_*_SHADE below), and every threat preset
//   lists it the same, so no threat preset changes it (the mono row and the
//   ?cvd= rows still draw it as they draw every entry; R9, R10).
// - SIGNAL_WHITE (the warning cell's ground) is the marker family's white entry.

import { PALETTE_FAMILIES, type PaletteFamily } from '../cells/roles.ts';

export const SHADES = 4;
export const FAMILY_COUNT = PALETTE_FAMILIES.length;
/** Alerted shade = unaware shade + this (plan: "Lighting and visibility"). */
export const ALERT_SHADE_OFFSET = 2;
/** The shades an unaware creature may take; alerted ones take these + ALERT_SHADE_OFFSET. */
export const UNAWARE_SHADES: readonly number[] = Object.freeze([0, 1]);

export type Shades = readonly [number, number, number, number];

export interface FamilySpec {
  readonly family: PaletteFamily;
  /** OKLCH hue in degrees, for every shade or per shade. */
  readonly h: number | Shades;
  /** Requested OKLCH chroma, for every shade or per shade (gamut-clipped by the generator). */
  readonly C: number | Shades;
  /** OKLab lightness per shade. */
  readonly L: Shades;
}

const fam = (family: PaletteFamily, h: number | Shades, C: number | Shades, L: Shades): FamilySpec => Object.freeze({ family, h, C, L });

/**
 * The hurt family: a hit creature's tint (R9), a hit warning's ink (R6) and the
 * frame border's dark red (R9, R10). OKLCH h 29° is sRGB red's hue; the
 * border's shade sits at 22°. L increases strictly by shade, as the mono row
 * and the tone ladder need: shade 2 has no job and only keeps that order.
 */
const HURT = fam('hurt', [22, 29, 29, 29], [0.1, 0.11, 0.16, 0.16], [0.44, 0.6, 0.745, 0.77]);
/** The frame border's dark red (#813939): drawn on black pixels only, never on a glyph; Y under the flash step in every row (R14). */
export const HURT_BORDER_SHADE = 0;
/** A hit warning's ink (#b96559): the reverse-video warning cell while its creature is hit; a darker grey than species shade 0 in mono. */
export const HURT_WARN_SHADE = 1;
/** The tint (#ff9181, coral): every cell of a hit creature at any light, so no light step moves a tinted cell. */
export const HURT_TINT_SHADE = 3;

/** Scenery lightness per shade (stone … splatter). */
const SCENERY_L: Shades = [0.28, 0.38, 0.48, 0.57];
/**
 * Threat lightness per shade: unaware 0.725 / 0.745, alerted 0.87 / 0.89. The
 * unaware pair is close so deutan's brightening of hot hues keeps ALERT_STEP.
 */
const THREAT_L: Shades = [0.725, 0.745, 0.87, 0.89];
const THREAT_C = 0.15;

export const PALETTE_SPEC: readonly FamilySpec[] = Object.freeze([
  fam('stone', 250, 0.015, SCENERY_L),
  fam('metal', 235, 0.025, SCENERY_L),
  fam('wood', 70, 0.045, SCENERY_L),
  fam('tech', 185, 0.03, SCENERY_L),
  fam('floor', 85, 0.02, SCENERY_L),
  fam('ceiling', 270, 0.01, SCENERY_L),
  // Salmon to brown; the top shade is orange-hued, fresh splatter.
  fam('splatter', [35, 40, 45, 58], [0.05, 0.05, 0.05, 0.045], [0.28, 0.38, 0.48, 0.585]),
  // Creatures (hot, reserved): the species, orange and rose, then the hit cue's family.
  fam('threatA', 57, THREAT_C, THREAT_L),
  fam('threatB', 355, THREAT_C, THREAT_L),
  HURT,
  // Signal: the projectile is a warm near-white, ≥ 0.99 so it clears alerted
  // creatures by L alone; the marker runs up to SIGNAL_WHITE.
  fam('projectile', 95, 0.03, [0.99, 0.993, 0.996, 1]),
  fam('marker', 0, 0, [0.97, 0.98, 0.99, 1]),
  // Keys, by lightness as well as hue: sky blue, cyan, lavender.
  fam('keyA', 250, 0.1, [0.6, 0.62, 0.64, 0.66]),
  fam('keyB', 200, 0.1, [0.84, 0.86, 0.88, 0.9]),
  fam('keyC', 300, 0.09, [0.72, 0.74, 0.76, 0.78]),
  fam('pickup', 145, 0.14, [0.62, 0.66, 0.7, 0.74]),
]);

export const SIGNAL_WHITE_FAMILY: PaletteFamily = 'marker';
export const SIGNAL_WHITE_SHADE = 3;

/** Spare row 2: row 0 with the creature families replaced, hurt listed the same in each (plan: "Spare row 2 = threat presets"). */
export const THREAT_PRESETS = Object.freeze(['default', 'deutan', 'protan', 'tritan'] as const);
export type ThreatPreset = (typeof THREAT_PRESETS)[number];

/** Green brightens under protan simulation: its alerted pair sits a little lower to clear projectiles. */
const GREEN_THREAT_L: Shades = [0.725, 0.745, 0.865, 0.88];

const creatures = (a: number, b: number, bL: Shades = THREAT_L): readonly FamilySpec[] =>
  Object.freeze([fam('threatA', a, THREAT_C, THREAT_L), fam('threatB', b, THREAT_C, bL), HURT]);

/**
 * The species hues of each preset. A CVD preset spreads the species along the
 * axis its simulation keeps (b for protan and deutan, a for tritan), keeping an
 * orange family; it is chosen to beat the default's worst species pair there.
 * The hit cue's family is the same in every preset. Deutan keeps the default's
 * rose; protan and tritan share their species (a green spitter).
 */
export const THREAT_PRESET_SPEC: { readonly [K in ThreatPreset]: readonly FamilySpec[] } = Object.freeze({
  default: PALETTE_SPEC.filter((f) => f.family === 'threatA' || f.family === 'threatB' || f.family === 'hurt'),
  deutan: creatures(70, 355),
  protan: creatures(45, 150, GREEN_THREAT_L),
  tritan: creatures(45, 150, GREEN_THREAT_L),
});
