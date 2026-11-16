// Import patches for Spleen 6x12: whole-cell redraws, applied by
// tools/font-import.ts after the BDF is verified and parsed. Each entry is the
// full 12-row cell, top row first ('#' ink, '.' blank); row 8 is the last row
// above the baseline. The reasons are recorded in docs/architecture/typesetter.md
// (Font). Changing this data changes glyphs.gen.ts; run `npm run gen`.

export type FontPatch = { readonly char: string; readonly why: string; readonly rows: readonly string[] };

// Not patched, because the raw Spleen glyphs already pass their tests:
//   '|'   single stroke at x = 2, next to the sample boundary (tests/font/strokes.test.ts);
//   '{ }' spine plus a 2-px-deep nub on rows 4–5, mirror pair, 10 px from '( )';
//   '^'   already 3 rows tall with a 1-px apex, against the parallel ticks of '"'.

export const FONT_PATCHES: readonly FontPatch[] = [
  {
    char: '/',
    why: "mirror of '\\' about the cell axis and centred on it (Spleen's pair spans x 0–4); EDGE_LUT pairs / and \\ under x → 5 − x",
    rows: ['.....#', '....#.', '....#.', '...#..', '...#..', '..#...', '..#...', '.#....', '.#....', '#.....', '......', '......'],
  },
  {
    char: '\\',
    why: "mirror of '/' (see '/')",
    rows: ['#.....', '.#....', '.#....', '..#...', '..#...', '...#..', '...#..', '....#.', '....#.', '.....#', '......', '......'],
  },
  {
    char: '!',
    why: "2-px gap above the dot (Spleen has 1), against the unbroken '|'; key-door glyph",
    rows: ['......', '..#...', '..#...', '..#...', '..#...', '..#...', '......', '......', '..#...', '......', '......', '......'],
  },
  {
    char: '=',
    why: "bars 3 rows apart on rows 4 and 7 (Spleen: 2 apart), symmetric about the x-height, against the single bar of '+'; door glyph",
    rows: ['......', '......', '......', '......', '#####.', '......', '......', '#####.', '......', '......', '......', '......'],
  },
  {
    char: '~',
    why: "3-row wave on rows 4–6 centred on the '-' row (Spleen: 2-row squiggle), against the flat '-'; lift glyph",
    rows: ['......', '......', '......', '......', '.#....', '#.#.#.', '...#..', '......', '......', '......', '......', '......'],
  },
];
