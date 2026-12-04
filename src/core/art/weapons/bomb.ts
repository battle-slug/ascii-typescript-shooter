// The bomb's first-person art (requirements R9 and R24, at the user's request:
// "Design explosive weapon, when thrown it explodes when hits the floor"), an
// original design traced from no game's sprites: a round bomb, its top
// `.-;;-.` and its fuse (`;'`) rising from it (but at the tiny size, which has
// no row for the fuse), gripped in the fist's own hand: the four knuckles
// (`(_)`) in front of its lower half, over the fist's seamed sleeve (`;;`).
// Four sizes, each one string of its rows top to bottom, one to a source line,
// stored without the spaces that centre them: typeset/weapon.ts pads each row
// back to the piece's width, its widest row, with as many spaces on each side.
// The backslash after each opening backtick only starts the first row on the
// next line; elsewhere `\\` is one backslash.
//
// One frame a size: a throw moves the whole art, the bomb still in the hand,
// inside its fixed footprint, as the fist's strike does (typeset/weapon.ts
// WEAPON_KICK and WEAPON_REST): up to the footprint's top with the throw, then
// back down. Each size fits the guns' size box (12×22, 8×24, 6×18 and 4×12),
// so no weapon size moves. typeset/weapon.ts compiles the rows at module load
// (glyphs, paint, the footprint); this file imports nothing. Every glyph is
// one R3 lets the weapon role draw: no letters, no digits, no reserved glyphs.

export const BOMB_ART = Object.freeze({
  large: `\
;'
.-;;-.
/      \\
|        |
(_)(_)(_)(_)
/ |  |  |  | \\
|_          _|
(____________)
\\          /
/    ;;    \\
/      ;;      \\
/________;;________\\`,
  medium: `\
;'
.-;;-.
(      )
(_)(_)(_)(_)
|_          _|
(____________)
/    ;;    \\
/______;;______\\`,
  small: `\
;'
.-;;-.
(_)(_)(_)(_)
(__________)
\\  ;;  /
/_____;;_____\\`,
  tiny: `\
.-;;-.
(_)(_)(_)(_)
(__________)
/____;;____\\`,
});
