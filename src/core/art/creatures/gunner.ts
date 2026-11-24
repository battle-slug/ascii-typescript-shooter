// The gunner's art (requirements R4 and R4a; plan task 2.2), an original
// design traced from no game's sprites: a squat armoured brute. Its helmet's
// visor is its identity letter, `(m)` (`(|m|)` at 16 rows); a collar
// `(%%%)`, sloped shoulder plates `_/ \_` and a plated torso `(%%%%%)`;
// arms that hang clear of the body and end in a muzzle and claw tips `"`;
// short, heavy legs with feet `_| |_`. At 2 and 3 rows it is a stick figure:
// `/m\` over `/ \`, then arms outside a closed, plated torso, `/(%)\`.
//
// Six slots, 2, 3, 5, 8, 12 and 16 rows tall and 3, 5, 7, 11, 15 and 21
// columns wide, each one fixed-width string of 5·h·w characters: the five
// poses in order (stand, walkA, walkB, attack, pain), each h rows of w, top
// row first.
// - stand, for an unaware creature; walkA and walkB, one leg planted `|`
//   and the other angled.
// - attack: the forearms brought forward `( )`, the muzzle and claw tips
//   level; pain: the shoulders and arms flung `\ /`, the plates turned
//   inward `)%%%(`, the knees buckled `) (`.
// - Every pose of a slot has the same cells and the same letter cell: the
//   letter `m`, on the centre column. Every other cell with ink is one
//   of the ink band, `_ - " + | / \ % ( )`; a space is not part of the
//   creature. tests/art/creatures.test.ts holds these rules on every frame.
// In the source `\\` is one backslash.
//
// typeset/creature-art.ts compiles the strings at module load; this file
// imports nothing.

export const GUNNER_ART = Object.freeze({
  2:
    // stand
    '/m\\' +
    '/ \\' +
    // walkA
    '/m\\' +
    '| \\' +
    // walkB
    '/m\\' +
    '/ |' +
    // attack
    '-m-' +
    '/ \\' +
    // pain
    '\\m/' +
    ') (',
  3:
    // stand
    ' (m) ' +
    '/(%)\\' +
    ' / \\ ' +
    // walkA
    ' (m) ' +
    '/(%)\\' +
    ' | \\ ' +
    // walkB
    ' (m) ' +
    '/(%)\\' +
    ' / | ' +
    // attack
    ' (m) ' +
    '-(%)-' +
    ' / \\ ' +
    // pain
    ' (m) ' +
    '\\)%(/' +
    ' ) ( ',
  5:
    // stand
    '  (m)  ' +
    ' /%%%\\ ' +
    '| %%% |' +
    '| / \\ |' +
    ' _   _ ' +
    // walkA
    '  (m)  ' +
    ' /%%%\\ ' +
    '| %%% |' +
    '| | \\ |' +
    ' _   _ ' +
    // walkB
    '  (m)  ' +
    ' /%%%\\ ' +
    '| %%% |' +
    '| / | |' +
    ' _   _ ' +
    // attack
    '  (m)  ' +
    ' /%%%\\ ' +
    '( %%% )' +
    '" / \\ "' +
    ' _   _ ' +
    // pain
    '  (m)  ' +
    ' \\%%%/ ' +
    '\\ %%% /' +
    '| ) ( |' +
    ' _   _ ',
  8:
    // stand
    '    (m)    ' +
    '  _/%%%\\_  ' +
    ' /  %%%  \\ ' +
    '|  (%%%)  |' +
    '|  (%%%)  |' +
    '"   / \\   "' +
    '   /   \\   ' +
    '  _|   |_  ' +
    // walkA
    '    (m)    ' +
    '  _/%%%\\_  ' +
    ' /  %%%  \\ ' +
    '|  (%%%)  |' +
    '|  (%%%)  |' +
    '"   | \\   "' +
    '   |   \\   ' +
    '  _|   |_  ' +
    // walkB
    '    (m)    ' +
    '  _/%%%\\_  ' +
    ' /  %%%  \\ ' +
    '|  (%%%)  |' +
    '|  (%%%)  |' +
    '"   / |   "' +
    '   /   |   ' +
    '  _|   |_  ' +
    // attack
    '    (m)    ' +
    '  _/%%%\\_  ' +
    ' -  %%%  - ' +
    '(  (%%%)  )' +
    '(  (%%%)  )' +
    '"   / \\   "' +
    '   /   \\   ' +
    '  _|   |_  ' +
    // pain
    '    (m)    ' +
    '  _\\%%%/_  ' +
    ' \\  %%%  / ' +
    '|  )%%%(  |' +
    '\\  )%%%(  /' +
    '"   ) (   "' +
    '   \\   /   ' +
    '  _|   |_  ',
  12:
    // stand
    '      (m)      ' +
    '     (%%%)     ' +
    '  __/%%%%%\\__  ' +
    ' /  (%%%%%)  \\ ' +
    '/   (%%%%%)   \\' +
    '|   (%%%%%)   |' +
    '|    (%%%)    |' +
    '"    (%%%)    "' +
    '     /   \\     ' +
    '    /     \\    ' +
    '    |     |    ' +
    '   _|     |_   ' +
    // walkA
    '      (m)      ' +
    '     (%%%)     ' +
    '  __/%%%%%\\__  ' +
    ' /  (%%%%%)  \\ ' +
    '/   (%%%%%)   \\' +
    '|   (%%%%%)   |' +
    '|    (%%%)    |' +
    '"    (%%%)    "' +
    '     |   \\     ' +
    '    |     \\    ' +
    '    |     |    ' +
    '   _|     |_   ' +
    // walkB
    '      (m)      ' +
    '     (%%%)     ' +
    '  __/%%%%%\\__  ' +
    ' /  (%%%%%)  \\ ' +
    '/   (%%%%%)   \\' +
    '|   (%%%%%)   |' +
    '|    (%%%)    |' +
    '"    (%%%)    "' +
    '     /   |     ' +
    '    /     |    ' +
    '    |     |    ' +
    '   _|     |_   ' +
    // attack
    '      (m)      ' +
    '     (%%%)     ' +
    '  __/%%%%%\\__  ' +
    ' -  (%%%%%)  - ' +
    '(   (%%%%%)   )' +
    '(   (%%%%%)   )' +
    '(    (%%%)    )' +
    '"    (%%%)    "' +
    '     /   \\     ' +
    '    /     \\    ' +
    '    |     |    ' +
    '   _|     |_   ' +
    // pain
    '      (m)      ' +
    '     (%%%)     ' +
    '  __\\%%%%%/__  ' +
    ' \\  )%%%%%(  / ' +
    '\\   )%%%%%(   /' +
    '|   )%%%%%(   |' +
    '\\    )%%%(    /' +
    '"    )%%%(    "' +
    '     \\   /     ' +
    '    /     \\    ' +
    '    )     (    ' +
    '   _)     (_   ',
  16:
    // stand
    '        (|m|)        ' +
    '        (%%%)        ' +
    '    ___/%%%%%\\___    ' +
    '   /  (%%%%%%%)  \\   ' +
    '  /   (%%%%%%%)   \\  ' +
    ' /    (%%%%%%%)    \\ ' +
    '|     (%%%%%%%)     |' +
    '|      (%%%%%)      |' +
    '|      (%%%%%)      |' +
    '"       (%%%)       "' +
    '       /     \\       ' +
    '      /       \\      ' +
    '      |       |      ' +
    '      |       |      ' +
    '      |       |      ' +
    '     _|       |_     ' +
    // walkA
    '        (|m|)        ' +
    '        (%%%)        ' +
    '    ___/%%%%%\\___    ' +
    '   /  (%%%%%%%)  \\   ' +
    '  /   (%%%%%%%)   \\  ' +
    ' /    (%%%%%%%)    \\ ' +
    '|     (%%%%%%%)     |' +
    '|      (%%%%%)      |' +
    '|      (%%%%%)      |' +
    '"       (%%%)       "' +
    '       |     \\       ' +
    '      |       \\      ' +
    '      |       |      ' +
    '      |       |      ' +
    '      |       |      ' +
    '     _|       |_     ' +
    // walkB
    '        (|m|)        ' +
    '        (%%%)        ' +
    '    ___/%%%%%\\___    ' +
    '   /  (%%%%%%%)  \\   ' +
    '  /   (%%%%%%%)   \\  ' +
    ' /    (%%%%%%%)    \\ ' +
    '|     (%%%%%%%)     |' +
    '|      (%%%%%)      |' +
    '|      (%%%%%)      |' +
    '"       (%%%)       "' +
    '       /     |       ' +
    '      /       |      ' +
    '      |       |      ' +
    '      |       |      ' +
    '      |       |      ' +
    '     _|       |_     ' +
    // attack
    '        (|m|)        ' +
    '        (%%%)        ' +
    '    ___/%%%%%\\___    ' +
    '   /  (%%%%%%%)  \\   ' +
    '  -   (%%%%%%%)   -  ' +
    ' -    (%%%%%%%)    - ' +
    '(     (%%%%%%%)     )' +
    '(      (%%%%%)      )' +
    '(      (%%%%%)      )' +
    '"       (%%%)       "' +
    '       /     \\       ' +
    '      /       \\      ' +
    '      |       |      ' +
    '      |       |      ' +
    '      |       |      ' +
    '     _|       |_     ' +
    // pain
    '        (|m|)        ' +
    '        (%%%)        ' +
    '    ___\\%%%%%/___    ' +
    '   \\  )%%%%%%%(  /   ' +
    '  \\   )%%%%%%%(   /  ' +
    ' \\    )%%%%%%%(    / ' +
    '|     )%%%%%%%(     |' +
    '\\      )%%%%%(      /' +
    '|      )%%%%%(      |' +
    '"       )%%%(       "' +
    '       \\     /       ' +
    '      /       \\      ' +
    '      )       (      ' +
    '      |       |      ' +
    '      |       |      ' +
    '     _)       (_     ',
});
