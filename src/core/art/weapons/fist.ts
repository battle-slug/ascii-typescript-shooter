// The fist's first-person art (requirements R9 and R24, at the user's request:
// "a melee attack (use a fist, moving during a strike)"), an original design
// traced from no game's sprites: four knuckles (`(_)`) over the fingers folded
// under them, and a forearm in a seamed sleeve (`;;`) widening toward the
// viewer, seen from behind. Four sizes, each one string of its rows top to
// bottom, one to a source line, stored without the spaces that centre them:
// typeset/weapon.ts pads each row back to the piece's width, its widest row,
// with as many spaces on each side. The backslash after each opening backtick
// only starts the first row on the next line; elsewhere `\\` is one backslash.
//
// One frame a size: a strike moves the whole art inside its fixed footprint
// (typeset/weapon.ts WEAPON_KICK and WEAPON_REST). Each size fits the guns'
// size box (12×22, 8×24, 6×18 and 4×12), so no weapon size moves.
// typeset/weapon.ts compiles the rows at module load (glyphs, paint, the
// footprint); this file imports nothing. Every glyph is one R3 lets the weapon
// role draw: no letters, no digits, no reserved glyphs.

export const FIST_ART = Object.freeze({
  large: `\
(_)(_)(_)(_)
/ |  |  |  | \\
|  '  '  '   |
|_          _|
(____________)
\\          /
|   ;;   |
/    ;;    \\
/     ;;     \\
/      ;;      \\
/       ;;       \\
/________;;________\\`,
  medium: `\
(_)(_)(_)(_)
/ |  |  |  | \\
|_          _|
(____________)
\\   ;;   /
/    ;;    \\
/     ;;     \\
/______;;______\\`,
  small: `\
(_)(_)(_)(_)
|_        _|
(__________)
\\  ;;  /
/    ;;    \\
/_____;;_____\\`,
  tiny: `\
(_)(_)(_)(_)
(__________)
\\  ;;  /
/____;;____\\`,
});
