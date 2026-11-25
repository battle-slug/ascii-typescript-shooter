// The rifle's first-person art (requirement R9; plan task 2.5), an original
// design traced from no game's sprites: a slim rail with a sight (`,,`), a
// barrel band (`[||]`), a receiver (`|::|`, `|##|`) and two bracing arms, seen
// from behind and below. Four sizes, each one string of its rows top to
// bottom, one to a source line, stored without the spaces that centre them:
// typeset/weapon.ts pads each row back to the piece's width, its widest row,
// with as many spaces on each side. The backslash after each opening backtick
// only starts the first row on the next line; elsewhere `\\` is one backslash.
//
// typeset/weapon.ts compiles the rows at module load (glyphs, paint, the
// footprint); this file imports nothing. Every glyph is one R3 lets the weapon
// role draw: no letters, no digits, no reserved glyphs.

export const RIFLE_ART = Object.freeze({
  large: `\
,,
||
||
[||]
|::|
_|::|_
| |##| |
/  |##|  \\
/   |##|   \\
_/   _|##|_   \\_
/    / |##| \\    \\
/____/__|##|__\\____\\`,
  medium: `\
,,
||
[||]
_|::|_
/ |##| \\
_/  |##|  \\_
/  / |##| \\  \\
/__/__|##|__\\__\\`,
  small: `\
,,
[||]
_|##|_
/ |##| \\
/ /|##|\\ \\
/_/_|##|_\\_\\`,
  tiny: `\
,,
[||]
/|##|\\
/_|##|_\\`,
});
