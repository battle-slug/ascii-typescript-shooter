// The spitter's art (requirements R4 and R4a; plan task 2.2), an original
// design traced from no game's sprites: a gaunt, hunched creature. A skull,
// its identity letter `(p)`, over a fanged jaw `(\_/)`; a throat sac
// `(-|-)` and a narrow ribcage `(%|%)`; long arms that reach the knees, with
// hooked hands `"`; thin, bent legs with knees `) (`. At 2 and 3 rows it is
// a stick figure: `/p\` over `) (`, then long arms beside a thin chest,
// `/ + \`, the hands `"` at the knees, `") ("`.
//
// Six slots, 2, 3, 5, 8, 12 and 16 rows tall and 3, 5, 7, 11, 15 and 19
// columns wide, each one fixed-width string of 5·h·w characters: the five
// poses in order (stand, walkA, walkB, attack, pain), each h rows of w, top
// row first.
// - stand, for an unaware creature; walkA and walkB, one leg planted `|`
//   and the other angled.
// - attack: the forearms brought forward `( )`, the hands level and the jaw
//   open `\"/`; pain: the arms flung `\ /`, the ribcage turned inward
//   `)%|%(`, the knees buckled.
// - Every pose of a slot has the same cells and the same letter cell: the
//   letter `p`, on the centre column. Every other cell with ink is one
//   of the ink band, `_ - " + | / \ % ( )`; a space is not part of the
//   creature. tests/art/creatures.test.ts holds these rules on every frame.
// In the source `\\` is one backslash.
//
// typeset/creature-art.ts compiles the strings at module load; this file
// imports nothing.

export const SPITTER_ART = Object.freeze({
  2:
    // stand
    '/p\\' +
    ') (' +
    // walkA
    '/p\\' +
    '| (' +
    // walkB
    '/p\\' +
    ') |' +
    // attack
    '"p"' +
    ') (' +
    // pain
    '\\p/' +
    '/ \\',
  3:
    // stand
    ' (p) ' +
    '/ + \\' +
    '") ("' +
    // walkA
    ' (p) ' +
    '/ + \\' +
    '"| ("' +
    // walkB
    ' (p) ' +
    '/ + \\' +
    '") |"' +
    // attack
    ' (p) ' +
    '( + )' +
    '") ("' +
    // pain
    ' (p) ' +
    '\\ + /' +
    '"/ \\"',
  5:
    // stand
    '  (p)  ' +
    ' /\\_/\\ ' +
    '/ (+) \\' +
    '| / \\ |' +
    '" ) ( "' +
    // walkA
    '  (p)  ' +
    ' /\\_/\\ ' +
    '/ (+) \\' +
    '| | \\ |' +
    '" | ( "' +
    // walkB
    '  (p)  ' +
    ' /\\_/\\ ' +
    '/ (+) \\' +
    '| / | |' +
    '" ) | "' +
    // attack
    '  (p)  ' +
    ' /\\"/\\ ' +
    '( (+) )' +
    '( / \\ )' +
    '" ) ( "' +
    // pain
    '  (p)  ' +
    ' \\\\_// ' +
    '\\ )+( /' +
    '| \\ / |' +
    '" / \\ "',
  8:
    // stand
    '    (p)    ' +
    '   (\\_/)   ' +
    '  /(%|%)\\  ' +
    ' / (%|%) \\ ' +
    '/   \\_/   \\' +
    '|   / \\   |' +
    '"  (   )  "' +
    '   _   _   ' +
    // walkA
    '    (p)    ' +
    '   (\\_/)   ' +
    '  /(%|%)\\  ' +
    ' / (%|%) \\ ' +
    '/   \\_/   \\' +
    '|   | \\   |' +
    '"  |   )  "' +
    '   _   _   ' +
    // walkB
    '    (p)    ' +
    '   (\\_/)   ' +
    '  /(%|%)\\  ' +
    ' / (%|%) \\ ' +
    '/   \\_/   \\' +
    '|   / |   |' +
    '"  (   |  "' +
    '   _   _   ' +
    // attack
    '    (p)    ' +
    '   (\\"/)   ' +
    '  /(%|%)\\  ' +
    ' ( (%%%) ) ' +
    '(   \\_/   )' +
    '(   / \\   )' +
    '"  (   )  "' +
    '   _   _   ' +
    // pain
    '    (p)    ' +
    '   (\\_/)   ' +
    '  \\)%|%(/  ' +
    ' \\ )%|%( / ' +
    '\\   /_\\   /' +
    '|   \\ /   |' +
    '"  )   (  "' +
    '   _   _   ',
  12:
    // stand
    '      (p)      ' +
    '     (\\_/)     ' +
    '    _(-|-)_    ' +
    '   / (%|%) \\   ' +
    '  /  (%|%)  \\  ' +
    ' /   (%|%)   \\ ' +
    '|     \\_/     |' +
    '|     / \\     |' +
    '"    /   \\    "' +
    '     )   (     ' +
    '    /     \\    ' +
    '   _       _   ' +
    // walkA
    '      (p)      ' +
    '     (\\_/)     ' +
    '    _(-|-)_    ' +
    '   / (%|%) \\   ' +
    '  /  (%|%)  \\  ' +
    ' /   (%|%)   \\ ' +
    '|     \\_/     |' +
    '|     | \\     |' +
    '"    |   \\    "' +
    '     |   (     ' +
    '    |     \\    ' +
    '   _       _   ' +
    // walkB
    '      (p)      ' +
    '     (\\_/)     ' +
    '    _(-|-)_    ' +
    '   / (%|%) \\   ' +
    '  /  (%|%)  \\  ' +
    ' /   (%|%)   \\ ' +
    '|     \\_/     |' +
    '|     / |     |' +
    '"    /   |    "' +
    '     )   |     ' +
    '    /     |    ' +
    '   _       _   ' +
    // attack
    '      (p)      ' +
    '     (\\"/)     ' +
    '    _(-+-)_    ' +
    '   - (%|%) -   ' +
    '  (  (%|%)  )  ' +
    ' (   (%|%)   ) ' +
    '(     \\_/     )' +
    '(     / \\     )' +
    '"    /   \\    "' +
    '     )   (     ' +
    '    /     \\    ' +
    '   _       _   ' +
    // pain
    '      (p)      ' +
    '     (\\_/)     ' +
    '    _)-|-(_    ' +
    '   \\ )%|%( /   ' +
    '  \\  )%|%(  /  ' +
    ' \\   )%|%(   / ' +
    '|     /_\\     |' +
    '|     \\ /     |' +
    '"    \\   /    "' +
    '     (   )     ' +
    '    \\     /    ' +
    '   _       _   ',
  16:
    // stand
    '        (p)        ' +
    '       (\\_/)       ' +
    '      _(-|-)_      ' +
    '    _/ (%|%) \\_    ' +
    '   /   (%|%)   \\   ' +
    '  /    (%|%)    \\  ' +
    ' /     (%|%)     \\ ' +
    '|      (%|%)      |' +
    '|       \\_/       |' +
    '|       / \\       |' +
    '"      /   \\      "' +
    '      /     \\      ' +
    '      )     (      ' +
    '     /       \\     ' +
    '    (         )    ' +
    '    _         _    ' +
    // walkA
    '        (p)        ' +
    '       (\\_/)       ' +
    '      _(-|-)_      ' +
    '    _/ (%|%) \\_    ' +
    '   /   (%|%)   \\   ' +
    '  /    (%|%)    \\  ' +
    ' /     (%|%)     \\ ' +
    '|      (%|%)      |' +
    '|       \\_/       |' +
    '|       | \\       |' +
    '"      |   \\      "' +
    '      |     \\      ' +
    '      |     (      ' +
    '     |       \\     ' +
    '    (         )    ' +
    '    _         _    ' +
    // walkB
    '        (p)        ' +
    '       (\\_/)       ' +
    '      _(-|-)_      ' +
    '    _/ (%|%) \\_    ' +
    '   /   (%|%)   \\   ' +
    '  /    (%|%)    \\  ' +
    ' /     (%|%)     \\ ' +
    '|      (%|%)      |' +
    '|       \\_/       |' +
    '|       / |       |' +
    '"      /   |      "' +
    '      /     |      ' +
    '      )     |      ' +
    '     /       |     ' +
    '    (         )    ' +
    '    _         _    ' +
    // attack
    '        (p)        ' +
    '       (\\"/)       ' +
    '      _(-+-)_      ' +
    '    _- (%|%) -_    ' +
    '   (   (%|%)   )   ' +
    '  (    (%|%)    )  ' +
    ' (     (%|%)     ) ' +
    '(      (%|%)      )' +
    '(       \\_/       )' +
    '|       / \\       |' +
    '"      /   \\      "' +
    '      /     \\      ' +
    '      )     (      ' +
    '     /       \\     ' +
    '    (         )    ' +
    '    _         _    ' +
    // pain
    '        (p)        ' +
    '       (\\_/)       ' +
    '      _)-|-(_      ' +
    '    _\\ )%|%( /_    ' +
    '   \\   )%|%(   /   ' +
    '  \\    )%|%(    /  ' +
    ' \\     )%|%(     / ' +
    '|      )%|%(      |' +
    '|       /_\\       |' +
    '|       \\ /       |' +
    '"      \\   /      "' +
    '      \\     /      ' +
    '      (     )      ' +
    '     \\       /     ' +
    '    )         (    ' +
    '    _         _    ',
});
