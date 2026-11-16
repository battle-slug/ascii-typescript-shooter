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
} as const);

export type RoleName = keyof typeof Role;
export type RoleId = (typeof Role)[RoleName];

export const ROLE_COUNT = 16;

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

/** The highest R5a priority that counts as an actor (shows through the overlay layer). */
export const ACTOR_PRIORITY_MAX = 7;

/**
 * One row per role. Phase 0 skeleton: the R5a draw priority (lower wins) and the
 * warning exception. Task 1.1 finalizes the rows with allowed glyphs, palette
 * families and the visibility floor; every other list derives from this table.
 */
export interface RoleRule {
  readonly id: RoleId;
  /** R5a priority, 1 (wins) to 11, or PRIORITY_NONE. */
  readonly priority: number;
}

/** A role that can also claim at a different priority as a warning (reverse flag). */
export interface WarningRoleRule extends RoleRule {
  readonly warnPriority: number;
}

const rule = (id: RoleId, priority: number): RoleRule => Object.freeze({ id, priority });

// R5a (origin): 1 warnings, 2 projectile heads, 3 letters, 4 trails, 5 marker,
// 6 bodies, 7 pickups, 8 weapon art, 9 outlines, 10 debris, 11 splatter and surfaces.
export const ROLE_RULES = Object.freeze({
  empty: rule(Role.empty, PRIORITY_NONE),
  architecture: rule(Role.architecture, 11),
  door: rule(Role.door, 11),
  switch: rule(Role.switch, 11),
  lift: rule(Role.lift, 11),
  keyDoor: rule(Role.keyDoor, 11),
  creatureLetter: Object.freeze({ id: Role.creatureLetter, priority: 3, warnPriority: 1 }) satisfies WarningRoleRule,
  creatureBody: rule(Role.creatureBody, 6),
  projectileHead: rule(Role.projectileHead, 2),
  projectileTrail: rule(Role.projectileTrail, 4),
  pickup: rule(Role.pickup, 7),
  marker: rule(Role.marker, 5),
  outline: rule(Role.outline, 9),
  debris: rule(Role.debris, 10),
  splatter: rule(Role.splatter, 11),
  weapon: rule(Role.weapon, 8),
} as const) satisfies { readonly [K in RoleName]: RoleRule };

/** Role id → R5a priority, derived from ROLE_RULES (index by role id). */
export const ROLE_PRIORITY: readonly number[] = Object.freeze(
  Object.values(ROLE_RULES)
    .slice()
    .sort((a, b) => a.id - b.id)
    .map((r) => r.priority),
);

/** True for roles at R5a priority 1-7 (the `actor` flag's meaning). */
export const isActorRole = (role: number): boolean => (ROLE_PRIORITY[role] ?? PRIORITY_NONE) <= ACTOR_PRIORITY_MAX;
