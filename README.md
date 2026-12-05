# glyph

An original 1990s-style first-person shooter (FPS) for the browser, with a 3D world drawn entirely in ASCII characters.

![The opening view in text characters: a lit room with a gunner and a spitter, and through its doorways a dim room and a dark room in one line of sight](docs/images/opening-view.png)

*A gunner (`M`) and a spitter (`P`) in a lit room, with a dim and a dark room beyond. A creature's letter turns uppercase once it notices you. A letter in inverted colours is a gunner about to fire.*

The whole game is one HTML file of about 188 KB (62 KB gzipped), written in TypeScript. It is an early tech demo: it plays one test level, and "glyph" is a working name.

## Play it locally

You need Node.js 22.18 or newer (the repo uses 22.21.1, see `.nvmrc`), a browser with WebGL2, and a keyboard.

```sh
git clone https://github.com/battle-slug/ascii-typescript-shooter.git
cd ascii-typescript-shooter
npm ci
npm run dev
```

Open the address Vite prints, usually <http://localhost:5173/>, and press Enter to start.

| Key | Action |
|---|---|
| W, S or Up, Down | Walk forward, back |
| A, D | Strafe left, right |
| Left, Right | Turn (hold Shift to turn and strafe faster) |
| Space | Fire, strike with the fist, or throw the bomb. Hold to keep firing. |
| E | Use a door, switch or lift just ahead |
| 1, 2, 3, 4 | Rifle, launcher, fist, bomb |
| Esc | Pause or resume |
| Shift+I | Immortal mode on or off |
| Shift+C | Copy the view as plain text |

Add `?mono=1` to the address for a greyscale palette. The line at the top left shows your health, armor, ammo, weapon and keys (`HP 100 AR 0 AM 50 W1 K---` at the start). The dev page also has dev keys (F6 to F10, Shift+L).

`npm run build` writes the game, without the dev tools, into one file: `dist/index.html`, which opens straight from disk. `npm run preview` serves it at <http://localhost:4173/>.

## Screenshots

![A gunner drawn in large text-character art stands just ahead of the rifle, tinted coral after a hit, with enemy dots on the corner map](docs/images/fight.png)

*A fight: a gunner up close, tinted coral just after a hit.*

| | |
|---|---|
| ![Three framed key doors, the two shut ones marked with their key signs and the middle one open on a closet holding ammo, with a key on the floor in front](docs/images/keys-room.png) | ![The same keys room in mono mode, all in shades of grey, with the doors and the key still told apart by their signs](docs/images/mono-keys-room.png) |
| **Key doors:** each shut door shows its key's sign; the middle one is open on a closet with ammo. | **Mono mode** (`?mono=1`): doors and keys still differ by their signs. |

## How it works

- **The CPU typesets, the GPU paints.** The view is a grid of cells, each one printable ASCII character with a colour. TypeScript decides every cell, every frame. WebGL2 only turns the cells, the corner map and the red hit border into pixels. Tests check it against a TypeScript copy of its rules.
- **The core has no DOM.** The game lives in `src/core/`, which runs the same in the browser, in Node and in the tests. `src/web/` is thin glue: keys in, pixels out.

```mermaid
flowchart LR
  subgraph CORE ["src/core: the engine, no DOM"]
    SIM["Simulation<br/>60 ticks a second"]
    CAST["Ray caster"]
    TYPE["Typesetter<br/>a glyph and a colour<br/>for every cell"]
    MAP["Corner map"]
  end
  KEYS["Keyboard<br/>one intent per tick"] --> SIM
  SIM --> CAST
  CAST --> TYPE
  SIM --> TYPE
  SIM --> MAP
  TYPE --> GL["WebGL2<br/>src/web/gl"]
  MAP --> GL
```

Each frame goes through these main steps:

1. **Input.** The keyboard is the only input. Each tick gets one intent: move, strafe, turn, fire, use, weapon and the immortal toggle. The simulation reads nothing else, which is what makes replays possible.
2. **Simulation** (`src/core/sim/`). One tick, at a fixed 60 a second, moves the player, the doors, the lifts, the projectiles and the creatures.
3. **Ray casting** (`src/core/render/caster.ts`). It casts 2 rays per column of cells and samples each cell at 8 points, 2 across and 4 down.
4. **Typesetting** (`src/core/typeset/`). The typesetter lights each sample. Then each cell takes a glyph from the tone ramp `" .:;+%#"` by its light, and a colour from the surface it shows. Creatures are drawn from text art in six sizes, and the weapon and the aim mark go on top.
5. **Drawing** (`src/web/gl/`). WebGL2 uploads the cells as textures, and one shader draws them with a 6 × 12 pixel font.

The corner map is a small bitmap drawn over the cells. It turns with you, and shows your room and every room up to two doorways away, with each live creature as a dot.

`src/core/session.ts` is the one entry point: `createSession({ level, seed, layout })`, `step(intents)` and `frame('text')`. The page, the tools and the replay tests all run the game through it, and so can any Node script. Inside `src/core`, each layer is its own TypeScript project and imports only from the layers below it: session, render, sim, then base. Lint tests keep DOM, Node and package imports out of `src/core`.

**Determinism.** The simulation never reads a clock or calls `Math.random`, and it builds sine and cosine from `+ - * /` only. So the same inputs always give the same game. A replay is a text file with one line of inputs per tick, where a line ending in `xN` counts for N ticks. The 10 committed replays must give the same frames, byte for byte, in Node, Chromium and WebKit, which makes them regression tests for the whole engine.

## Levels

A level is a plain text file in `levels/`. It draws the map in layers, one character per cell, then lists the things in it. The game plays `levels/typesetter-test.txt`, which is 80 × 60 cells.

```mermaid
flowchart LR
  FILE["Level file<br/>in levels/"] --> PARSE["Parser"]
  PARSE --> LEVEL["Level<br/>never changes"]
  LEVEL --> WORLD["World<br/>a live copy of the grid,<br/>where doors and lifts move"]
  LEVEL --> THINGS["Player, creatures,<br/>pickups and lights"]
  LEVEL --> ROOMS["Rooms for the map,<br/>found once from the walls"]
```

The parser, `src/core/level/format.ts`, checks every line. On bad text it returns the line, the column and a reason, and it never runs anything from the text. The full rules and limits are at the top of that file.

The first line is `#level format=v1 id=<id>`, where the id is the file's name: lowercase letters, digits and `-`. Lines that start with `;` are comments. The sections come in this order:

| Section | Needed | What it holds |
|---|---|---|
| `[plan]` | yes | `#` a wall, `.` an open cell. The edge cells must be walls. |
| `[floor]` | yes | A floor height per cell, as one base-36 digit (`0`-`9`, `a`-`z`). Walls are `0`. |
| `[ceil]` | yes | A ceiling height per cell, the same way. For a door, the height it opens to. |
| `[light]` | no | Light per cell, from `0` (dark) to `z` (full, the default). |
| `[tags]` | no | `=` a door; `!`, `?`, `&` a door locked by key 1, 2 or 3; `~` a lift; `^` a switch (on a wall); `.` nothing. |
| `[things]` | yes | One per line: `<kind> <x> <y> [facing]`. |
| `[links]` | no | `<sx> <sy> <tx> <ty>`: the switch at (sx, sy) drives the door or lift at (tx, ty). |

- **Heights.** A digit is 1/4 cell, so `4` is one cell. Where you walk, leave at least one cell between floor and ceiling. A rise of one digit is a stair step; two or more is a ledge.
- **Doors** start shut. Only the player opens doors, with E or a switch; creatures never do. A door you open stays open until the page reloads or Play again starts the level over. E opens a locked door only while you hold its key, and uses the key up; a second key of a kind you already hold stays on the floor until you have used yours. Touching door cells with the same tag move as one door.
- **Lifts** sink to the lowest floor next to them, then rise again.
- **Things.** x and y are in cells, so `2.5` is the middle of column 2. Facing is in degrees: 0 is east, 90 south.

| Kind | What it is |
|---|---|
| `player` | Where you start. Exactly one. |
| `gunner`, `spitter` | Creatures `m` and `p`. A gunner warns, then fires an instant shot. A spitter throws a projectile you can dodge. |
| `spawner` | A hidden turret. |
| `health`, `ammo`, `armor` | Pickups. |
| `key1`, `key2`, `key3` | Keys for the doors tagged `!`, `?` and `&`. |
| `lamp`, `light` | A flickering lamp or a steady light. |

### Example: a new level

Save this as `levels/example.txt`:

```text
#level format=v1 id=example
; Room A, a door, room B, a key door, closet C.
; x runs left to right, y top to bottom; (0, 0) is the top-left cell.
[plan]
###############
#....#....#...#
#.............#
#....#....#...#
###############
[floor]
000000000000000
000000000000000
000000000000000
000000000000000
000000000000000
; The rooms are 3 cells high (c). The doors open to 2 cells (8).
[ceil]
000000000000000
0cccc0cccc0ccc0
0cccc8cccc8ccc0
0cccc0cccc0ccc0
000000000000000
[tags]
...............
...............
.....=....!....
...............
...............
[things]
player 2.5 2.5 0
gunner 8.5 2.5 180
key1 8.5 1.5
ammo 12.5 2.5
```

You start in room A, facing the door. Behind it, a gunner faces the door, and key 1 lies on the floor. Key 1 opens the key door to the closet and its ammo.

1. **Check it in a terminal.** The play tool loads a level by its id and prints the first view as text, in one JSON line:

   ```sh
   echo '{"cmd":"frame","format":"text"}' | node tools/play.ts --repl --level example
   ```

2. **Play it.** In the level import in `src/web/main.ts`, change `typesetter-test.txt` to `example.txt`, then run `npm run dev`. Keep this change local: the browser tests expect the test level.
3. **Commit it.** `npm test` checks every level file, so first add the level to the `FACTS` table in `tests/render/map-rooms.test.ts`. For the example, the entry is:

   ```ts
   example: { cells: [40, 33, 0, 2], rooms: 3, corridors: 0, doorways: 2, links: ['A-B', 'B-C'] },
   ```

   A wrong value fails with a diff that shows the right one. Then create its expected map file, `tests/golden/map/rooms-example.txt`, with `npx vitest run --project unit tests/render/map-rooms.test.ts --update`, and review it. Other tests read every level too. Every creature you can shoot must stand where you can walk, so you can pick up the ammo it drops. A bomb thrown from anywhere you can walk must burst where you can walk. Every key must lie where you can walk while the locked doors are shut, and each locked door needs a key of its own. And in your level, no creature may be in sight from more than 31.24 cells away.

## Technologies, languages and libraries

- **Languages.** TypeScript, with strict settings, for the game, the tools and the tests. GLSL ES 3.00 for the shaders. One HTML page with its CSS. Two plain-text formats of its own, for levels and replays.
- **No runtime libraries.** `package.json` has no `dependencies`, and `npm run size` fails if any code from `node_modules` ends up in the page. The built page has a strict Content-Security-Policy, so it can load nothing and send nothing.
- **Tests.** `npm test` runs the Node tests. `npm run test:browser` and `npm run test:e2e` run the browser and end-to-end tests in Chromium and WebKit, after `npx playwright install chromium webkit`. GitHub Actions runs them all on every push and pull request, with checks for types, page size, flash safety and memory allocation.

| Tool | Version | Used for |
|---|---|---|
| Node.js | 22.21.1 | Running the tools and tests; `.ts` files run directly |
| TypeScript | 7.0.2 | Type checking |
| Vite, vite-plugin-singlefile | 8.3.8, 2.3.4 | The dev server, and the build into one HTML file |
| Vitest, @vitest/browser-playwright | 5.1.0 | The Node, browser and end-to-end tests |
| Playwright | 1.65.0 | Headless Chromium and WebKit |
| WebGL2 | browser API | Drawing the cells |
| Spleen 6x12 font | 2.2.0 | The only font, embedded in the page |

## Limitations and trade-offs

| Limit | Why |
|---|---|
| **One test level.** No level picker, exit or saving. After a death, Play again starts the level over. Its 7 creatures in a pen die only to a bomb that bursts beside it, and their ammo is out of reach. Its 20 hidden turrets cannot be killed, and an idle player dies in about 11 seconds. | Its rooms are fixtures for every case the renderer must handle, and tests cover it end to end. Real levels are planned. |
| **Two kinds of creature, four weapons, one ammo pool.** | Placeholders to build the renderer against, with less art to fit in the size budget. |
| **A 2.5D grid.** One floor and one ceiling height per cell: no room above a room, no slopes, no diagonal walls. | One grid drives drawing, collision, line of sight, creature paths and the map, and levels stay plain text. |
| **ASCII and one 6 × 12 font.** It is drawn at whole-number scales, so a bigger screen gets bigger glyphs, not a wider view. | Crisp glyphs on every device, frames cheap enough to build on the CPU, and frames you can copy as text. |
| **No textures yet.** Surfaces are shaded with the tone ramp only. | The renderer is built in stages, and this is Stage 1. |
| **WebGL2 and a keyboard are required.** No mouse, touch or gamepad, and no looking up or down. | One shader draws pixel-exact glyphs. Touch and gamepad controls come with later phone-mode work. |
| **Lamps light through walls.** | Skipping a shadow test keeps lighting cheap. |
| **Fixed caps.** You see at most 40 cells away. Only the 8 nearest lights shine, and at most 64 projectiles fly at once. If the game falls behind, a frame runs at most 3 ticks, and a slow device lowers detail. | Buffers have a fixed size, made at load or resize. The 3-tick cap means a gunner's warning always shows on at least 5 frames before its shot. |
| **Flash limits are always on.** Some lamp flickers and muzzle flashes do not show. | Designed to stay within the web accessibility flash limit (WCAG 2.3.1), as `npm run flash` checks. No external flash test has been done yet. |
| **A tight size budget.** The gzipped page must fit in 63,488 bytes. | The code, the level and the font all ship inside the page. Every feature must fit or make room. |
| **Missing pieces.** No ammo counter in production, no sound and no settings screen. Immortal mode shows only its hit count and a would-be health. | Stage 1 scope. |

Also planned: a website for the game.

## Licence and credits

The game is under the [MIT licence](LICENSE). The font is [Spleen](https://github.com/fcambus/spleen) 6x12, version 2.2.0, by Frederic Cambus, under the BSD-2-Clause licence. Five of its glyphs are redrawn for this game. Both licence texts ship in [`public/LICENSES.txt`](public/LICENSES.txt).
