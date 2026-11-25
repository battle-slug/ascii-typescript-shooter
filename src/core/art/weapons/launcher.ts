// The launcher's first-person art (requirement R9; plan task 2.5), an original
// design traced from no game's sprites: a wide tube with a muzzle ring
// (`.---.` over `( )`), a black bore, a banded body (`;;;`) and a grip on both
// sides, seen from behind. Four sizes, each one string of its rows top to
// bottom, one to a source line, stored without the spaces that centre them:
// typeset/weapon.ts pads each row back to the piece's width, its widest row,
// with as many spaces on each side. The backslash after each opening backtick
// only starts the first row on the next line; elsewhere `\\` is one backslash.
//
// typeset/weapon.ts compiles the rows at module load (glyphs, paint, the
// footprint); this file imports nothing. Every glyph is one R3 lets the weapon
// role draw: no letters, no digits, no reserved glyphs.

export const LAUNCHER_ART = Object.freeze({
  large: `\
.------------.
/ .----------. \\
| (            ) |
| (            ) |
|  '----------'  |
|----------------|
|   ;;;;;;;;;;   |
|   ;;;;;;;;;;   |
/|   ;;;;;;;;;;   |\\
/ |___;;;;;;;;;;___| \\
| |________________| |
|_|________________|_|`,
  medium: `\
.------------.
/ .----------. \\
| (            ) |
|  '----------'  |
|----------------|
|   ;;;;;;;;;;   |
__|___;;;;;;;;;;___|__
/__|________________|__\\`,
  small: `\
.--------.
( (      ) )
|'--------'|
|  ;;;;;;  |
__|__;;;;;;__|__
/__|__________|__\\`,
  tiny: `\
.------.
( (    ) )
|'------'|
/|__;;;;__|\\`,
});
