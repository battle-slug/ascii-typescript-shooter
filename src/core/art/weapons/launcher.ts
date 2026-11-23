// The launcher's first-person art (requirement R9; plan task 2.5), an original
// design traced from no game's sprites: a wide tube with a muzzle ring
// (`.---.` over `( )`), a black bore, a banded body (`;;;`) and a grip on both
// sides, seen from behind. Four sizes, rows top to bottom; every row is exactly
// the piece's width, the ink centred with as many spaces on each side. In the
// source `\\` is one backslash.
//
// typeset/weapon.ts compiles the rows at module load (glyphs, paint, the
// footprint); this file imports nothing. Every glyph is one R3 lets the weapon
// role draw: no letters, no digits, no reserved glyphs.

export const LAUNCHER_ART = Object.freeze({
  large: Object.freeze([
    '    .------------.    ',
    '   / .----------. \\   ',
    '  | (            ) |  ',
    '  | (            ) |  ',
    "  |  '----------'  |  ",
    '  |----------------|  ',
    '  |   ;;;;;;;;;;   |  ',
    '  |   ;;;;;;;;;;   |  ',
    ' /|   ;;;;;;;;;;   |\\ ',
    '/ |___;;;;;;;;;;___| \\',
    '| |________________| |',
    '|_|________________|_|',
  ]),
  medium: Object.freeze([
    '     .------------.     ',
    '    / .----------. \\    ',
    '   | (            ) |   ',
    "   |  '----------'  |   ",
    '   |----------------|   ',
    '   |   ;;;;;;;;;;   |   ',
    ' __|___;;;;;;;;;;___|__ ',
    '/__|________________|__\\',
  ]),
  small: Object.freeze([
    '    .--------.    ',
    '   ( (      ) )   ',
    "   |'--------'|   ",
    '   |  ;;;;;;  |   ',
    ' __|__;;;;;;__|__ ',
    '/__|__________|__\\',
  ]),
  tiny: Object.freeze([
    '  .------.  ',
    ' ( (    ) ) ',
    " |'------'| ",
    '/|__;;;;__|\\',
  ]),
});
