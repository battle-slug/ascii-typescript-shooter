// The door look's glyphs (render/door-look.ts) against each other and against the glyphs beside them on screen, in
// letter-screen's metric (tools/letter-screen.ts distance: blurred bitmaps over the mean ink), each pinned at its
// measured distance less 0.005, so a font change cannot narrow one unseen (R3, R11: a door reads by its shape):
// - the posts `[ ]` at least 0.395 from every interactive sign (the nearest, `[`/`&`, 0.3997);
// - the interactive signs `= ! ? & ^ ~` (the door, key-door, switch and lift roles' reserved glyphs) pairwise at
//   least 0.297 (the nearest, `!`/`?`, 0.3024);
// - each sign against the tone ramp the wall beside it draws, at its nearest tone glyph's distance less 0.005: `=`
//   0.261, `!` 0.350 and `?` 0.263 from `%`, `&` 0.223 from `#`, `^` 0.460 from `%`, `~` 0.318 from `+`;
// - the lintel `_` at least 0.582 from every sign (the nearest, `_`/`!`, 0.5869);
// - the three pairs under letter-screen's provisional 0.25 screen, drawn as assigned pending the device trials (plan
//   task 1.1): `^`/`"` (the shot's impact mark) at least 0.164, `~`/`-` (the aim mark, a trail, a body band) at least
//   0.104, `&`/`#` (the densest tone) at least 0.223.
// The control: `|` as a post, 0.255 from `!`, fails the posts' pin.

import { describe, expect, it } from 'vitest';
import { GLYPH_POOLS, ROLE_RULES } from '../../src/core/cells/roles.ts';
import { LINTEL, POST_LEFT, POST_RIGHT, SIGN_GLYPH } from '../../src/core/render/door-look.ts';
import { distance } from '../../tools/letter-screen.ts';

const ch = (g: number): string => String.fromCharCode(0x20 + g);
/** The interactive roles' reserved glyphs: a plain door, the key doors, a switch, a lift. */
const SIGNS = ROLE_RULES.door.owns + ROLE_RULES.keyDoor.owns + ROLE_RULES.switch.owns + ROLE_RULES.lift.owns;
const POSTS = ch(POST_LEFT) + ch(POST_RIGHT);
/** The tone ramp's inked glyphs, which every plain wall beside a door draws. */
const TONE = GLYPH_POOLS.tone.replace(' ', '');

/** Every pair of `as` and `bs` closer than `min`, with its distance. */
function under(as: string, bs: string, min: number): string[] {
  const out: string[] = [];
  for (const a of as) for (const b of bs) if (a !== b && distance(a, b) < min) out.push(`${a}/${b} ${distance(a, b).toFixed(4)} < ${min}`);
  return out;
}

describe('the door look’s glyphs, in letter-screen’s metric', () => {
  it('the signs are the interactive roles’ reserved glyphs, the door look’s own among them; the frame draws `[ ] _`', () => {
    expect(SIGNS).toBe('=!?&^~');
    for (const g of SIGN_GLYPH) expect(SIGNS).toContain(ch(g));
    expect(POSTS + ch(LINTEL)).toBe('[]_');
  });

  it('the posts at least 0.395 from every sign', () => {
    expect(under(POSTS, SIGNS, 0.395)).toEqual([]);
  });

  it('the signs pairwise at least 0.297', () => {
    expect(under(SIGNS, SIGNS, 0.297)).toEqual([]);
  });

  it('each sign against the tone ramp at its nearest tone glyph’s distance: = 0.261, ! 0.350, ? 0.263 (from %), & 0.223 (from #), ^ 0.460 (from %), ~ 0.318 (from +)', () => {
    const PIN: Readonly<Record<string, readonly [string, number]>> = { '=': ['%', 0.261], '!': ['%', 0.35], '?': ['%', 0.263], '&': ['#', 0.223], '^': ['%', 0.46], '~': ['+', 0.318] };
    for (const s of SIGNS) {
      const [nearest, min] = PIN[s]!;
      const ds = [...TONE].map((t) => [t, distance(s, t)] as const).sort((a, b) => a[1] - b[1]);
      expect(ds[0]![0], `${s}'s nearest tone glyph`).toBe(nearest);
      expect(under(s, TONE, min)).toEqual([]);
    }
  });

  it('the lintel at least 0.582 from every sign', () => {
    expect(under(ch(LINTEL), SIGNS, 0.582)).toEqual([]);
  });

  it('the three pairs under the provisional screen: ^/" at least 0.164, ~/- at least 0.104, &/# at least 0.223', () => {
    expect(under('^', '"', 0.164)).toEqual([]);
    expect(under('~', '-', 0.104)).toEqual([]);
    expect(under('&', '#', 0.223)).toEqual([]);
    // They are under the screen, as drawn: the pins hold them where they are, not above it.
    for (const [a, b] of ['^"', '~-', '&#']) expect(distance(a!, b!), `${a}/${b}`).toBeLessThan(0.25);
  });

  it('the control: `|` as a post, 0.255 from `!`, fails the posts’ pin', () => {
    expect(under('|', SIGNS, 0.395)).toContain(`|/! ${distance('|', '!').toFixed(4)} < 0.395`);
  });
});
