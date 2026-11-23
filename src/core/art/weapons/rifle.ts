// The rifle's first-person art (requirement R9; plan task 2.5), an original
// design traced from no game's sprites: a slim rail with a sight (`,,`), a
// barrel band (`[||]`), a receiver (`|::|`, `|##|`) and two bracing arms, seen
// from behind and below. Four sizes, rows top to bottom; every row is exactly
// the piece's width, the ink centred with as many spaces on each side. In the
// source `\\` is one backslash.
//
// typeset/weapon.ts compiles the rows at module load (glyphs, paint, the
// footprint); this file imports nothing. Every glyph is one R3 lets the weapon
// role draw: no letters, no digits, no reserved glyphs.

export const RIFLE_ART = Object.freeze({
  large: Object.freeze([
    '         ,,         ',
    '         ||         ',
    '         ||         ',
    '        [||]        ',
    '        |::|        ',
    '       _|::|_       ',
    '      | |##| |      ',
    '     /  |##|  \\     ',
    '    /   |##|   \\    ',
    '  _/   _|##|_   \\_  ',
    ' /    / |##| \\    \\ ',
    '/____/__|##|__\\____\\',
  ]),
  medium: Object.freeze([
    '       ,,       ',
    '       ||       ',
    '      [||]      ',
    '     _|::|_     ',
    '    / |##| \\    ',
    '  _/  |##|  \\_  ',
    ' /  / |##| \\  \\ ',
    '/__/__|##|__\\__\\',
  ]),
  small: Object.freeze([
    '     ,,     ',
    '    [||]    ',
    '   _|##|_   ',
    '  / |##| \\  ',
    ' / /|##|\\ \\ ',
    '/_/_|##|_\\_\\',
  ]),
  tiny: Object.freeze([
    '   ,,   ',
    '  [||]  ',
    ' /|##|\\ ',
    '/_|##|_\\',
  ]),
});
