// Cell roles and texel flags: the frozen numbering shared by the cell buffer, the
// GPU texture, the golden frames and #2's and #4's formats. Never renumber a role;
// append new ones (the semantic golden plane packs a role into 5 bits, so < 32).

/** Role ids, as frozen numeric literals. */
export const Role = Object.freeze({
  empty: 0,
  architecture: 1,
  door: 2,
  switch: 3,
  lift: 4,
  keyDoor: 5,
  creatureLetter: 6,
  creatureBody: 7,
  projectileHead: 8,
  projectileTrail: 9,
  pickup: 10,
  marker: 11,
  outline: 12,
  debris: 13,
  splatter: 14,
  weapon: 15,
  aim: 16,
  shotTrace: 17,
  shotImpact: 18,
  boom: 19,
} as const);

export type RoleName = keyof typeof Role;
export type RoleId = (typeof Role)[RoleName];

export const ROLE_COUNT = 20;

/** Texel flag bits (byte 3 of a texel). */
export const Flag = Object.freeze({
  reverse: 0b0001,
  actor: 0b0010,
  overlay: 0b0100,
  debug: 0b1000,
} as const);

export type FlagName = keyof typeof Flag;

/** The priority of a role that never claims (empty): it loses to every claimant. */
export const PRIORITY_NONE = 0xff;

/**
 * The highest R5a priority that counts as an actor (shows through the overlay layer, except a creature body under the aim
 * mark: cells/buffer.ts OVERLAY_OVER_ACTOR).
 */
export const ACTOR_PRIORITY_MAX = 7;

/**
 * Glyph pools of the provisional R3 allocation (plan: "Glyph budget"). The
 * shared pools overlap; a reserved glyph appears only in its owner's row.
 */
export const GLYPH_POOLS = Object.freeze({
  /** Tone ramp, least ink first (tools/gen-tone-ramp.ts sorts it by coverage). */
  tone: ' .:;+%#',
  /** Edges and strokes. Projectile trails reuse strokes, in projectile colour. */
  strokes: '|/\\_-()[]',
  /** Edge helpers. */
  helpers: '\'`,."',
  /** Textures: brick [__|__], panel |::|, grate #+#+. */
  textures: '[]_|#+:-.',
  /** Splatter and debris, told apart by colour family and draw priority. */
  splatter: ',;\'"`.',
} as const);

/** Every shared glyph (the union of the pools), space included. */
const SHARED_GLYPHS = [...new Set(GLYPH_POOLS.tone + GLYPH_POOLS.strokes + GLYPH_POOLS.helpers + GLYPH_POOLS.textures + GLYPH_POOLS.splatter)].join('');
/** The shared glyphs with ink (no space). */
const SHARED_INK = SHARED_GLYPHS.replace(' ', '');
/**
 * The ink band creature bodies draw (R3): the shared glyphs of 5 to 12 ink px out of 72, `_ - " + | / \ % ( )`. A
 * body cell that changes between two of them, at its creature's shades or in the hit tint, never moves by the flash
 * step in place (tests/art/creatures.test.ts, tests/replay/flash-check.test.ts), and the art draws nothing else
 * (typeset/creature-art.ts).
 */
const CREATURE_INK_BAND = '_-"+|/\\%()';

/** Never identity letters (origin R4); excluding `I` and `l` also takes species i and l. */
export const IDENTITY_EXCLUDED = 'cosuvwxzlI';
const LOWER = 'abcdefghijklmnopqrstuvwxyz';
const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
/** Lowercase species whose two forms may both be identity letters (letter-screen's candidates). */
const IDENTITY_SPECIES = LOWER.split('')
  .filter((ch) => !IDENTITY_EXCLUDED.includes(ch) && !IDENTITY_EXCLUDED.includes(ch.toUpperCase()))
  .join('');

/**
 * Palette families as named placeholders. Task 1.2 (typeset/palette.spec.ts)
 * gives them ids, hues and shades. Bands (plan: "Palette"): scenery (stone,
 * metal, wood, tech, floor, ceiling, splatter), threat (the 2 species
 * families, then hurt: a hit creature's tint, a hit warning's ink and the frame
 * border's red, R9), signal (projectile, marker), keys (3) and pickup.
 */
export const PALETTE_FAMILIES = Object.freeze([
  'stone', 'metal', 'wood', 'tech', 'floor', 'ceiling', 'splatter',
  'threatA', 'threatB', 'hurt',
  'projectile', 'marker',
  'keyA', 'keyB', 'keyC',
  'pickup',
] as const);
export type PaletteFamily = (typeof PALETTE_FAMILIES)[number];

/**
 * A role's visibility floor (origin R8; plan: "Lighting and visibility"):
 * - none: follows scene light and fog (surfaces, weapon art, outlines, debris, splatter), or
 *   is drawn in a fixed tone (the aim mark, the shot trace and its impact mark), or a key door's
 *   sign, drawn at its key's entry (render/door-look.ts);
 * - creature: alerted or attacking creatures never drop below FLOOR_LEVEL in line
 *   of sight; unaware ones in L_DARK beyond D_CLOSE are hidden;
 * - selfLit: always full brightness, never relit (projectiles, the lock-on marker);
 * - pickup: a dim floor within D_CLOSE.
 */
export const Floor = Object.freeze({
  none: 0,
  creature: 1,
  selfLit: 2,
  pickup: 3,
} as const);
export type FloorKind = (typeof Floor)[keyof typeof Floor];

/**
 * One row per role. Every other list derives from this table: the priorities,
 * typeset/classes.ts's reserved sets and R3 ALLOW bitmap, the family checks.
 */
export interface RoleRule {
  readonly id: RoleId;
  /** R5a priority, 1 (wins) to 11, or PRIORITY_NONE. */
  readonly priority: number;
  /** Every glyph this role may draw (the R3 lint's ALLOW[role]). */
  readonly glyphs: string;
  /**
   * The reserved glyphs this role owns: no other role may draw them, with two
   * sanctioned shares, each a pickup's symbol inside its braces: a key pickup
   * shows its door's key glyph (`{!}`), and an ammo pickup the door's `=`
   * (`{=}`). Empty for a shared role.
   */
  readonly owns: string;
  /** Palette families (placeholder names until task 1.2). */
  readonly families: readonly PaletteFamily[];
  readonly floor: FloorKind;
}

/** A role that can also claim at a different priority as a warning (reverse flag). */
export interface WarningRoleRule extends RoleRule {
  readonly warnPriority: number;
}

interface RuleInit {
  readonly glyphs: string;
  readonly owns?: string;
  readonly families?: readonly PaletteFamily[];
  readonly floor?: FloorKind;
}

const rule = (id: RoleId, priority: number, r: RuleInit): RoleRule =>
  Object.freeze({ id, priority, glyphs: r.glyphs, owns: r.owns ?? '', families: Object.freeze([...(r.families ?? [])]), floor: r.floor ?? Floor.none });

const SCENERY: readonly PaletteFamily[] = ['stone', 'metal', 'wood', 'tech'];
/** The species families, one per creature species (typeset/actor-pass.ts SPECIES_FAMILY). */
const THREAT: readonly PaletteFamily[] = ['threatA', 'threatB'];
/** A creature cell's families: its species' family, or hurt while its creature is hit (R9). */
const CREATURE: readonly PaletteFamily[] = [...THREAT, 'hurt'];
const KEYS: readonly PaletteFamily[] = ['keyA', 'keyB', 'keyC'];
/**
 * Interactive roles draw their reserved glyph in patterns with strokes and blanks (e.g. `=]`). The page's door look
 * (render/door-look.ts, after the typesetter) draws them: a door's field of `=`, or a locked door's of its key's sign,
 * inside a frame of `[ ]` and `_` (role door, never a key colour); a switch's field of `^` and a lift's of `~`.
 */
const PATTERN = ` ${GLYPH_POOLS.strokes}`;
/** One glyph per key: its locked door's pattern, and the symbol inside its pickup's braces. */
const KEY_GLYPHS = '!?&';

// R5a (origin): 1 warnings, 2 projectile heads, 3 letters, 4 trails, 5 marker,
// 6 bodies, 7 pickups, 8 weapon art, 9 outlines, 10 debris, 11 splatter and surfaces.
// Priority 8 is the overlay tier: the weapon art, the aim mark and the shot
// marks are overlay texels, never claimed, so never actors. Every actor shows
// through them, with one exception: a creature body under the aim mark, which
// the mark beats so it stays on screen behind a crowd (cells/buffer.ts
// OVERLAY_OVER_ACTOR, the one table every composite reads). The aim mark draws
// the shared `-` or `_` either side of the aim cells (typeset/aim.ts); a shot's
// trace the shared `'` (`.` where a far trace fades) and its impact mark `:`
// over `"` (typeset/shots.ts), never a projectile trail's `-` strokes, which
// R6 keeps for threats. All three are in the marker family's white and own
// nothing. A bomb's BOOM balloon (below) is in this tier too.
export const ROLE_RULES = Object.freeze({
  empty: rule(Role.empty, PRIORITY_NONE, { glyphs: ' ' }),
  architecture: rule(Role.architecture, 11, { glyphs: SHARED_GLYPHS, families: [...SCENERY, 'floor', 'ceiling'] }),
  // The interactive roles (origin R7), drawn over the typeset frame by the page's door look (render/door-look.ts).
  door: rule(Role.door, 11, { glyphs: `=${PATTERN}`, owns: '=', families: SCENERY }),
  switch: rule(Role.switch, 11, { glyphs: `^${PATTERN}`, owns: '^', families: SCENERY }),
  lift: rule(Role.lift, 11, { glyphs: `~${PATTERN}`, owns: '~', families: SCENERY }),
  keyDoor: rule(Role.keyDoor, 11, { glyphs: KEY_GLYPHS + PATTERN, owns: KEY_GLYPHS, families: KEYS }),
  creatureLetter: Object.freeze({
    ...rule(Role.creatureLetter, 3, {
      glyphs: IDENTITY_SPECIES + IDENTITY_SPECIES.toUpperCase(),
      owns: LOWER + UPPER, // every letter, the excluded ones too: nothing else in the 3D view draws a letter
      families: CREATURE,
      floor: Floor.creature,
    }),
    warnPriority: 1,
  }) satisfies WarningRoleRule,
  creatureBody: rule(Role.creatureBody, 6, { glyphs: CREATURE_INK_BAND, families: CREATURE, floor: Floor.creature }),
  projectileHead: rule(Role.projectileHead, 2, { glyphs: '*@', owns: '*@', families: ['projectile'], floor: Floor.selfLit }),
  projectileTrail: rule(Role.projectileTrail, 4, { glyphs: '-/|\\', families: ['projectile'], floor: Floor.selfLit }),
  // Inside its braces a pickup may show a key's door glyph, or the door's `=` for ammo (`{=}`): the two sanctioned shares.
  pickup: rule(Role.pickup, 7, { glyphs: `{}$${KEY_GLYPHS}=${SHARED_INK}`, owns: '{}$', families: ['pickup', ...KEYS], floor: Floor.pickup }),
  marker: rule(Role.marker, 5, { glyphs: '><', owns: '><', families: ['marker'], floor: Floor.selfLit }),
  outline: rule(Role.outline, 9, { glyphs: ' ' }),
  debris: rule(Role.debris, 10, { glyphs: GLYPH_POOLS.splatter, families: ['splatter'] }),
  splatter: rule(Role.splatter, 11, { glyphs: GLYPH_POOLS.splatter, families: ['splatter'] }),
  weapon: rule(Role.weapon, 8, { glyphs: SHARED_GLYPHS, families: SCENERY }),
  aim: rule(Role.aim, 8, { glyphs: '-_', families: ['marker'] }),
  shotTrace: rule(Role.shotTrace, 8, { glyphs: "'.", families: ['marker'] }),
  shotImpact: rule(Role.shotImpact, 8, { glyphs: ':"', families: ['marker'] }),
  // A bomb's BOOM balloon (R9), drawn by the page's pass after the typesetter (render/boom-look.ts, its art
  // art/balloon.ts): shared glyphs, blanks included, owning nothing. Its word is strokes, so no letter is drawn and R3
  // stands (letters are the creatures'). Its `.`, `-`, `'` and blanks are the marker family's white, the rest (the
  // word, the sides and the tail) splatter's top shade, an orange.
  boom: rule(Role.boom, 8, { glyphs: " .-'()|_/\\", families: ['marker', 'splatter'] }),
} as const) satisfies { readonly [K in RoleName]: RoleRule };

/** Role id → role name (index by role id). */
export const ROLE_NAMES: readonly RoleName[] = Object.freeze((Object.keys(Role) as RoleName[]).slice().sort((a, b) => Role[a] - Role[b]));

/** Role id → R5a priority, derived from ROLE_RULES (index by role id). */
export const ROLE_PRIORITY: readonly number[] = Object.freeze(
  Object.values(ROLE_RULES)
    .slice()
    .sort((a, b) => a.id - b.id)
    .map((r) => r.priority),
);

/** True for roles at R5a priority 1-7 (the `actor` flag's meaning). */
export const isActorRole = (role: number): boolean => (ROLE_PRIORITY[role] ?? PRIORITY_NONE) <= ACTOR_PRIORITY_MAX;
