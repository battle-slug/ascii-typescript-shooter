import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Flag, PRIORITY_NONE, Role, ROLE_COUNT, ROLE_RULES, isActorRole, type RoleName } from '../../src/core/cells/roles.ts';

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
      ['First-person weapon art', ['weapon']],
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
