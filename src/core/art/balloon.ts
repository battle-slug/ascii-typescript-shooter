// The BOOM balloon (R9, at the user's request of 2026-12-03: "when thrown it explodes when hits the floor, and then it
// draws a baloon saying BOOM"), an original design: a speech balloon whose word is built from strokes, `|_)` B, `/ \`
// over `\_/` O and `|\/|` M, so no letter is drawn (R3: letters are the creatures'). Its tail's tip, the bottom row's
// last glyph, stands a cell over the point the bomb burst on (render/boom-look.ts draws it). Rows top to bottom, one to
// a source line; each row's cells from its first glyph on are the balloon's (blank ones are drawn blank, over the
// scene), the rest are not drawn. Every glyph is a shared one: `.`, `-`, `'` and the blanks in the marker family's
// white, the rest in splatter's top shade. This file imports nothing.

export const BALLOON_ART = `\
 .--------------------.
(    _   _   _         )
(   |_) / \\ / \\ |\\/|   )
(   |_) \\_/ \\_/ |  |   )
 '-----. .------------'
       \\|`;
