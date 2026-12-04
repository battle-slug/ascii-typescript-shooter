import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  Flag,
  Floor,
  GLYPH_POOLS,
  IDENTITY_EXCLUDED,
  PALETTE_FAMILIES,
  PRIORITY_NONE,
  Role,
  ROLE_COUNT,
  ROLE_RULES,
  isActorRole,
  type RoleName,
} from '../../src/core/cells/roles.ts';
import { RESERVED as SCREEN_RESERVED, SHARED as SCREEN_SHARED, CANDIDATES as SCREEN_CANDIDATES } from '../../tools/letter-screen.ts';
import { INK_BAND } from '../palette/views.ts';

const ROLES_SRC = readFileSync(new URL('../../src/core/cells/roles.ts', import.meta.url), 'utf8');

/** The body of `export const <name> = Object.freeze({ ... })` in roles.ts. */
function objectLiteral(name: string): string {
  const m = new RegExp(String.raw`export const ${name} = Object\.freeze\(\{([^}]*)\}`).exec(ROLES_SRC);
  if (m === null) throw new Error(`no frozen object literal ${name} in roles.ts`);
  return m[1] ?? '';
}

describe('role ids', () => {
  it('are frozen and match the contract numbering', () => {
    expect(Object.isFrozen(Role)).toBe(true);
    expect(Role).toEqual({
      empty: 0, architecture: 1, door: 2, switch: 3, lift: 4, keyDoor: 5, creatureLetter: 6, creatureBody: 7,
      projectileHead: 8, projectileTrail: 9, pickup: 10, marker: 11, outline: 12, debris: 13, splatter: 14, weapon: 15,
      aim: 16, shotTrace: 17, shotImpact: 18, boom: 19,
    });
  });

  it('are 0..ROLE_COUNT-1 with no gaps, all below 32', () => {
    const ids = Object.values(Role).sort((a, b) => a - b);
    expect(ids).toEqual(Array.from({ length: ROLE_COUNT }, (_, i) => i));
    expect(ROLE_COUNT).toBeLessThan(32); // the semantic golden plane packs role into 5 bits
  });

  it('are written as plain numeric literals', () => {
    const entries = objectLiteral('Role').split(',').map((s) => s.trim()).filter((s) => s !== '');
    expect(entries).toHaveLength(ROLE_COUNT);
    for (const e of entries) expect(e).toMatch(/^\w+: \d+$/);
  });
});

describe('flags', () => {
  it('are frozen single bits', () => {
    expect(Object.isFrozen(Flag)).toBe(true);
    expect(Flag).toEqual({ reverse: 0b0001, actor: 0b0010, overlay: 0b0100, debug: 0b1000 });
  });

  it('are written as binary literals', () => {
    const entries = objectLiteral('Flag').split(',').map((s) => s.trim()).filter((s) => s !== '');
    expect(entries).toHaveLength(4);
    for (const e of entries) expect(e).toMatch(/^\w+: 0b[01]+$/);
  });
});

describe('ROLE_RULES', () => {
  it('has one frozen row per role, keyed and ordered by id', () => {
    expect(Object.isFrozen(ROLE_RULES)).toBe(true);
    expect(Object.keys(ROLE_RULES)).toEqual(Object.keys(Role));
    for (const [name, rule] of Object.entries(ROLE_RULES)) {
      expect(Object.isFrozen(rule)).toBe(true);
      expect(rule.id).toBe(Role[name as RoleName]);
    }
  });

  it('R5a order equals the origin list, all 11 items', () => {
    // Origin R5a, earlier wins. Each item lists the claimants that draw at it: a
    // warning is a reverse-flagged creatureLetter claiming at its warnPriority.
    const ORIGIN_R5A: readonly (readonly [item: string, claimants: readonly string[]])[] = [
      ['Hitscan warning cells', ['creatureLetter+warn']],
      ['Projectile heads', ['projectileHead']],
      ['Creature identity letters', ['creatureLetter']],
      ['Projectile trails', ['projectileTrail']],
      ['The lock-on marker', ['marker']],
      ['Creature art bodies', ['creatureBody']],
      ['Pickups', ['pickup']],
      // The overlay tier: never claimed, so never an actor.
      ['First-person weapon art, the aim mark, shot traces and a bomb’s BOOM balloon', ['weapon', 'aim', 'shotTrace', 'shotImpact', 'boom']],
      ['Creature outlines', ['outline']],
      ['Debris', ['debris']],
      ['Splatter and surfaces', ['architecture', 'door', 'switch', 'lift', 'keyDoor', 'splatter']],
    ];

    const byPriority = new Map<number, string[]>();
    const add = (prio: number, who: string): void => {
      byPriority.set(prio, [...(byPriority.get(prio) ?? []), who]);
    };
    for (const [name, rule] of Object.entries(ROLE_RULES)) {
      if (rule.priority !== PRIORITY_NONE) add(rule.priority, name);
      if ('warnPriority' in rule) add(rule.warnPriority, `${name}+warn`);
    }
    const derived = [...byPriority.entries()].sort(([a], [b]) => a - b);

    expect(ORIGIN_R5A).toHaveLength(11);
    expect(derived.map(([p]) => p)).toEqual(Array.from({ length: 11 }, (_, i) => i + 1));
    expect(derived.map(([, who]) => [...who].sort())).toEqual(ORIGIN_R5A.map(([, who]) => [...who].sort()));
  });

  it('warnings claim at priority 1 through the creatureLetter row', () => {
    expect(ROLE_RULES.creatureLetter.warnPriority).toBe(1);
    expect(ROLE_RULES.creatureLetter.priority).toBe(3);
  });

  it('only empty has no priority, and it loses to every claimant', () => {
    expect(ROLE_RULES.empty.priority).toBe(PRIORITY_NONE);
    for (const rule of Object.values(ROLE_RULES)) {
      if (rule.id !== Role.empty) expect(rule.priority).toBeLessThan(PRIORITY_NONE);
    }
  });

  it('actor roles are exactly those at R5a priority 1-7', () => {
    const actors = Object.values(Role).filter((id) => isActorRole(id));
    expect(actors.sort((a, b) => a - b)).toEqual(
      [Role.creatureLetter, Role.creatureBody, Role.projectileHead, Role.projectileTrail, Role.pickup, Role.marker].sort((a, b) => a - b),
    );
    expect(isActorRole(ROLE_COUNT)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// R3 allocation (task 1.1): allowed glyphs, reserved ownership, families, floor

const ROWS = Object.entries(ROLE_RULES) as [RoleName, (typeof ROLE_RULES)[RoleName]][];
const sorted = (s: string): string => [...new Set(s)].sort().join('');
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
/** Origin R3: the roles a player must identify own exclusive glyphs; every other role shares the rest. */
const RESERVED_ROLES: readonly RoleName[] = ['creatureLetter', 'projectileHead', 'pickup', 'marker', 'door', 'switch', 'lift', 'keyDoor'];
const SHARED_ROLES: readonly RoleName[] = ['empty', 'architecture', 'creatureBody', 'weapon', 'aim', 'shotTrace', 'shotImpact', 'boom', 'projectileTrail', 'splatter', 'debris', 'outline'];
/** All reserved glyphs: the union of every row's `owns`. */
const RESERVED = sorted(ROWS.map(([, r]) => r.owns).join(''));
/**
 * The sanctioned shares (plan, Glyph budget; R3): a pickup shows another role's reserved glyph inside its braces. A
 * key pickup shows its locked door's glyph (`{!}`), and an ammo pickup the door's `=` (`{=}`). Nothing else shares.
 */
const SHARES: readonly (readonly [drawer: RoleName, owner: RoleName, glyphs: string])[] = [
  ['pickup', 'keyDoor', '!?&'],
  ['pickup', 'door', '='],
];
const shareName = (drawer: RoleName, owner: RoleName): string => `${drawer} draws ${owner}'s`;

describe('ROLE_RULES glyph allocation (origin R3)', () => {
  it('every row has allowed glyphs (printable ASCII, no duplicates, no digits) and owns only glyphs nobody else draws', () => {
    for (const [name, rule] of ROWS) {
      expect(rule.glyphs.length, name).toBeGreaterThan(0);
      expect(rule.glyphs, name).toMatch(/^[\x20-\x7e]+$/);
      expect(new Set(rule.glyphs).size, `${name} duplicates`).toBe(rule.glyphs.length);
      expect(rule.glyphs, `${name}: digits belong to the HUD`).not.toMatch(/[0-9]/);
    }
  });

  it('reserved and shared roles are exactly the origin R3 split', () => {
    expect([...RESERVED_ROLES, ...SHARED_ROLES].sort()).toEqual(Object.keys(Role).sort());
    for (const name of RESERVED_ROLES) expect(ROLE_RULES[name].owns.length, name).toBeGreaterThan(0);
    for (const name of SHARED_ROLES) expect(ROLE_RULES[name].owns, name).toBe('');
  });

  it('reserved ownership is disjoint: no glyph is owned by two roles', () => {
    const owner = new Map<string, RoleName>();
    for (const [name, rule] of ROWS)
      for (const g of rule.owns) {
        expect(owner.get(g), `'${g}' owned by ${owner.get(g)} and ${name}`).toBeUndefined();
        owner.set(g, name);
      }
  });

  it('exclusivity: exactly two sanctioned shares, a key pickup’s door glyph and ammo’s `=`; no other role allows a glyph another role owns', () => {
    const owner = new Map<string, RoleName>();
    for (const [name, rule] of ROWS) for (const g of rule.owns) owner.set(g, name);
    const shares = new Map<string, string>();
    for (const [name, rule] of ROWS)
      for (const g of rule.glyphs) {
        const o = owner.get(g);
        if (o === undefined || o === name) continue;
        shares.set(shareName(name, o), (shares.get(shareName(name, o)) ?? '') + g);
      }
    const got = Object.fromEntries([...shares].map(([share, gs]) => [share, sorted(gs)]));
    expect(got).toEqual(Object.fromEntries(SHARES.map(([drawer, o, gs]) => [shareName(drawer, o), sorted(gs)])));
  });

  it('no shared role allows a reserved glyph', () => {
    for (const name of SHARED_ROLES)
      for (const g of ROLE_RULES[name].glyphs) expect(RESERVED.includes(g), `${name} allows reserved '${g}'`).toBe(false);
  });

  it('every reserved glyph is allowed by exactly its owner, plus pickup where a sanctioned share names it (the key glyphs and `=`)', () => {
    for (const g of RESERVED) {
      if (LETTERS.includes(g) && !ROLE_RULES.creatureLetter.glyphs.includes(g)) continue; // an excluded letter: reserved, never drawn
      const allowedBy = ROWS.filter(([, r]) => r.glyphs.includes(g)).map(([n]) => n).sort();
      const owner = ROWS.find(([, r]) => r.owns.includes(g))?.[0];
      const expected = [owner, ...SHARES.filter(([, o, gs]) => o === owner && gs.includes(g)).map(([drawer]) => drawer)].sort();
      expect(allowedBy, `'${g}'`).toEqual(expected);
    }
  });

  it('matches the provisional allocation (plan, Glyph budget)', () => {
    expect(sorted(ROLE_RULES.creatureLetter.owns)).toBe(sorted(LETTERS));
    expect(ROLE_RULES.projectileHead.owns).toBe('*@');
    expect(sorted(ROLE_RULES.pickup.owns)).toBe(sorted('{}$'));
    expect(sorted(ROLE_RULES.marker.owns)).toBe(sorted('<>'));
    expect(ROLE_RULES.door.owns).toBe('=');
    expect(ROLE_RULES.switch.owns).toBe('^');
    expect(ROLE_RULES.lift.owns).toBe('~');
    expect(ROLE_RULES.keyDoor.owns).toBe('!?&');
    expect(ROLE_RULES.empty.glyphs).toBe(' ');
    expect(ROLE_RULES.outline.glyphs).toBe(' '); // a blank (dark) outline
    expect(sorted(ROLE_RULES.projectileTrail.glyphs)).toBe(sorted('-/|\\'));
    // Creature bodies: the ink band, the shared glyphs of 5-12 ink px (R3), so no body cell flashes in place.
    expect(sorted(ROLE_RULES.creatureBody.glyphs)).toBe(sorted(INK_BAND));
    expect(sorted(INK_BAND)).toBe(sorted('_-"+|/\\%()'));
    expect(sorted(ROLE_RULES.splatter.glyphs)).toBe(sorted(GLYPH_POOLS.splatter));
    expect(sorted(ROLE_RULES.debris.glyphs)).toBe(sorted(GLYPH_POOLS.splatter));
    const shared = sorted(GLYPH_POOLS.tone + GLYPH_POOLS.strokes + GLYPH_POOLS.helpers + GLYPH_POOLS.textures + GLYPH_POOLS.splatter);
    expect(sorted(ROLE_RULES.architecture.glyphs)).toBe(shared);
    expect(sorted(ROLE_RULES.weapon.glyphs)).toBe(shared); // any shared glyph, so muzzle frames avoid '*'
    expect(ROLE_RULES.weapon.glyphs.includes('*')).toBe(false);
  });

  it('the aim mark and the shot marks: shared glyphs in the marker family, owning nothing; a trace never draws a projectile trail’s `-`', () => {
    const sharedPool = GLYPH_POOLS.tone + GLYPH_POOLS.strokes + GLYPH_POOLS.helpers + GLYPH_POOLS.textures + GLYPH_POOLS.splatter;
    expect(sorted(ROLE_RULES.aim.glyphs)).toBe(sorted('-_'));
    expect(sorted(ROLE_RULES.shotTrace.glyphs)).toBe(sorted("'."));
    expect(sorted(ROLE_RULES.shotImpact.glyphs)).toBe(sorted(':"'));
    for (const name of ['aim', 'shotTrace', 'shotImpact'] as const) {
      const r = ROLE_RULES[name];
      expect(r.owns, name).toBe('');
      expect(r.families, name).toEqual(['marker']);
      expect(r.priority, name).toBe(ROLE_RULES.weapon.priority); // the overlay tier: never claimed, never an actor
      expect(isActorRole(r.id), name).toBe(false);
      for (const g of r.glyphs) expect(sharedPool.includes(g) && !RESERVED.includes(g), `${name} '${g}'`).toBe(true);
    }
    for (const g of ROLE_RULES.projectileTrail.glyphs) expect(ROLE_RULES.shotTrace.glyphs.includes(g), `'${g}'`).toBe(false);
  });

  it('the BOOM balloon (R9; R5a’s overlay tier): ` .-\'()|_/\\`, blanks included, every one a shared glyph, so no letter, digit or reserved glyph (R3 stands); it owns nothing and draws in the marker family’s white and splatter’s orange', () => {
    const sharedPool = GLYPH_POOLS.tone + GLYPH_POOLS.strokes + GLYPH_POOLS.helpers + GLYPH_POOLS.textures + GLYPH_POOLS.splatter;
    const r = ROLE_RULES.boom;
    expect(sorted(r.glyphs)).toBe(sorted(" .-'()|_/\\"));
    expect(r.glyphs.includes(' '), 'its blanks are drawn, over the scene').toBe(true);
    for (const g of r.glyphs) {
      expect(sharedPool.includes(g), `'${g}' shared`).toBe(true);
      expect(RESERVED.includes(g) || LETTERS.includes(g) || /[0-9]/.test(g), `'${g}'`).toBe(false);
    }
    expect(r.owns).toBe('');
    expect(r.families).toEqual(['marker', 'splatter']);
    expect(r.floor).toBe(Floor.none);
    expect(r.priority).toBe(ROLE_RULES.weapon.priority); // the overlay tier: never claimed, never an actor
    expect(isActorRole(r.id)).toBe(false);
  });

  it('identity letters: both cases of every candidate, none of the excluded c o s u v w x z l I', () => {
    expect(IDENTITY_EXCLUDED).toBe('cosuvwxzlI');
    const g = ROLE_RULES.creatureLetter.glyphs;
    for (const ch of IDENTITY_EXCLUDED) {
      expect(g.includes(ch.toLowerCase()), ch).toBe(false);
      expect(g.includes(ch.toUpperCase()), ch).toBe(false);
    }
    expect(sorted(g)).toBe(sorted(SCREEN_CANDIDATES + SCREEN_CANDIDATES.toUpperCase()));
  });

  it('agrees with the letter-screen pools (tools/letter-screen.ts)', () => {
    const nonLetterReserved = sorted(RESERVED.replace(/[A-Za-z]/g, ''));
    expect(nonLetterReserved).toBe(sorted(SCREEN_RESERVED));
    const sharedInk = sorted(ROWS.map(([, r]) => r.glyphs).join('').replace(/[A-Za-z ]/g, '').split('').filter((ch) => !RESERVED.includes(ch)).join(''));
    expect(sharedInk).toBe(sorted(SCREEN_SHARED));
  });
});

describe('ROLE_RULES families and visibility floor', () => {
  it('the palette families are 16 named placeholders (ids come with the palette, task 1.2)', () => {
    expect(PALETTE_FAMILIES).toHaveLength(16);
    expect(new Set(PALETTE_FAMILIES).size).toBe(16);
    expect(Object.isFrozen(PALETTE_FAMILIES)).toBe(true);
  });

  it('every row names only known families; every family is used; drawn roles have one', () => {
    const used = new Set<string>();
    for (const [name, rule] of ROWS) {
      expect(Object.isFrozen(rule.families), name).toBe(true);
      for (const f of rule.families) {
        expect(PALETTE_FAMILIES, `${name}: ${f}`).toContain(f);
        used.add(f);
      }
      if (name !== 'empty' && name !== 'outline') expect(rule.families.length, name).toBeGreaterThan(0);
    }
    expect([...used].sort()).toEqual([...PALETTE_FAMILIES].sort());
  });

  it('the creature roles draw the species families and hurt (a hit creature’s tint and a hit warning’s ink), no other role draws them, and key colours are never creature colours (R4, R7, R9)', () => {
    const species = PALETTE_FAMILIES.filter((f) => f.startsWith('threat'));
    const creatureFamilies = [...species, 'hurt'];
    const keys = PALETTE_FAMILIES.filter((f) => f.startsWith('key'));
    expect(species).toEqual(['threatA', 'threatB']);
    expect(keys).toHaveLength(3);
    for (const [name, rule] of ROWS) {
      const creature = name === 'creatureLetter' || name === 'creatureBody';
      for (const f of rule.families) {
        if (creatureFamilies.includes(f)) expect(creature, `${name} uses ${f}`).toBe(true);
        if (keys.includes(f)) expect(creature, `${name} uses ${f}`).toBe(false);
      }
    }
    expect(ROLE_RULES.creatureLetter.families).toEqual(creatureFamilies);
    expect(ROLE_RULES.creatureBody.families).toEqual(creatureFamilies);
    expect(ROLE_RULES.keyDoor.families).toEqual(keys);
    expect(ROLE_RULES.splatter.families).toEqual(ROLE_RULES.debris.families);
  });

  it('the visibility floor: creatures keep FLOOR_LEVEL, projectiles and the marker are self-lit, pickups get a dim floor, the rest follow the light (a key door’s sign is drawn at its key’s entry, render/door-look.ts)', () => {
    expect(Object.isFrozen(Floor)).toBe(true);
    const byFloor = (f: number): RoleName[] => ROWS.filter(([, r]) => r.floor === f).map(([n]) => n).sort();
    expect(byFloor(Floor.creature)).toEqual(['creatureBody', 'creatureLetter']);
    expect(byFloor(Floor.selfLit)).toEqual(['marker', 'projectileHead', 'projectileTrail']);
    expect(byFloor(Floor.pickup)).toEqual(['pickup']);
    expect(byFloor(Floor.none)).toHaveLength(ROLE_COUNT - 6);
    // Every role with a floor is an actor; no surface has one (dynamic lights never change actor cells).
    for (const [name, rule] of ROWS) expect(rule.floor !== Floor.none, name).toBe(isActorRole(rule.id));
  });
});
