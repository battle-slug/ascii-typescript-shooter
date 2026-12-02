# glyph

An original 1990s-style first-person shooter for the browser, with a 3D world drawn entirely in text characters.

![The opening view in text characters: a lit room with a gunner and a spitter, and through its doorways a dim room and a dark room in one line of sight](docs/images/opening-view.png)

*A gunner (`M`) and a spitter (`P`) in a lit room, with a dim and a dark room beyond. A creature's letter is lowercase until it notices you, and uppercase after. A letter in reverse video is a gunner about to fire.*

The 3D view is a grid of printable ASCII characters. The engine picks each character and its colour on the CPU, and WebGL2 draws the finished grid. Only two things are not text: the small map in the corner, and a red border that shows briefly when you are hit. The whole game is one HTML file of about 188 KB (62 KB gzipped), with no runtime libraries. It is an early tech demo: the page plays one test level, and "glyph" is a working name.

**Contents:** [Play it locally](#play-it-locally) · [Screenshots](#screenshots) · [How it works](#how-it-works) · [Levels](#levels) · [Technologies](#technologies-languages-and-libraries) · [Testing](#testing-and-quality-gates) · [Limitations](#limitations-and-trade-offs) · [Status](#project-status) · [Licence](#licence-and-credits)

## Play it locally

### Requirements

- **Node.js 22.18 or newer.** The repo is built and tested with 22.21.1 (`.nvmrc`). The tools run `.ts` files directly with Node's built-in type stripping, and npm refuses an older Node (`.npmrc` sets `engine-strict`).
- **Git and npm.** npm comes with Node.
- **A browser with WebGL2.** The tests run in Chromium and WebKit. Firefox is checked by hand ([docs/testing/device-matrix.md](docs/testing/device-matrix.md)).
- **A keyboard.** The game has no mouse, touch or gamepad controls. You can still click the page's buttons, such as Start.

### Install and run

```sh
git clone https://github.com/battle-slug/ascii-typescript-shooter.git
cd ascii-typescript-shooter
npm ci        # installs the exact versions in package-lock.json
npm run dev   # starts the Vite dev server
```

Open the address Vite prints, usually <http://localhost:5173/>. If that port is busy, Vite takes the next free one. The page opens on a start dialog: press Enter or Space, or click Start.

![The start dialog over the first view, with the game's name, the keyboard controls and a Start button](docs/images/start-dialog.png)

`npm ci` runs no install scripts (`.npmrc` sets `ignore-scripts`). The dev page also has dev tools: a debug line at the top left, and the dev keys F6 to F10 and Shift+L.

To build the page that ships, run `npm run build`. It writes the whole game into `dist/index.html` and leaves the dev tools out. That file opens straight from disk, because it loads nothing else, and `npm run preview` serves it at <http://localhost:4173/>.

### Controls

| Key | Action |
|---|---|
| W or Up | Walk forward |
| S or Down | Walk back |
| A, D | Strafe left, right |
| Left, Right | Turn |
| Shift (hold) | Turn and strafe at full speed |
| Space | Fire, or strike with the fist. Hold to keep firing. |
| E | Use a door, switch or lift up to 1 cell ahead |
| 1, 2, 3 | Rifle, launcher, fist |
| Shift+I | Immortal mode on or off |
| Shift+C | Copy the view as plain text |
| Esc | Pause or resume. Leaving the tab or window also pauses. |

- Without Shift, a turn starts slow and speeds up to 40° a second, and you strafe at half speed. With Shift, you turn at 120° a second and strafe at walking speed, 4.8 cells a second. Shift never changes walking (`src/core/tuning.ts`).
- In immortal mode your health and armor stop changing, so you cannot die. A box at the top right shows IMMORTAL, the hits you have taken since you switched it on, and the health you would have left.
- Keys are physical positions (`KeyboardEvent.code`), so other keyboard layouts use the same places. The key list at the bottom of the page is generated from the bindings, so it always matches them (`src/core/input/controls.ts`, `src/core/input/legend.ts`).
- Add `?mono=1` to the URL for a greyscale palette.

## Screenshots

All shots come from the production build, playing the shipped test level.

| | |
|---|---|
| ![A gunner drawn in large text-character art stands just ahead of the rifle, tinted coral after a hit, with enemy dots on the corner map](docs/images/fight.png) | ![The rifle at the bottom of the view, with the OUT OF AMMO signal stacked over the KILLS 4 counter in the lower-left corner](docs/images/out-of-ammo.png) |
| **A fight.** A gunner up close, drawn as 16-row text art and tinted coral just after a hit. Enemies show as dots on the corner map. | **Out of ammo.** The signal counts down the refill and points to the fist. The green `{=}` are ammo dropped by killed creatures. |
| ![Three framed key doors marked with their key signs, the middle one open on a closet holding ammo, and a key on the floor in front](docs/images/keys-room.png) | ![The same keys room in mono mode, all in shades of grey, with the doors and the key still told apart by their signs](docs/images/mono-keys-room.png) |
| **Key doors.** Each locked door shows its key's sign. The middle one is open on a closet with ammo, and key 3 lies on the floor. | **Mono mode** (`?mono=1`). The doors and keys still differ by their signs, not by colour alone. |

## How it works

The 3D view is a grid of cells, and each cell holds one printable ASCII character. A CPU **typesetter** decides every cell: its character, its colour and what it shows (a wall, a door, a creature, a pickup and so on). **WebGL2** only draws the finished grid, with the corner map over it. The engine core, `src/core/`, has no DOM, so the same code runs in the browser, in Node and in the tests. The simulation is **deterministic** at a fixed 60 ticks a second: a run is a list of inputs, and it replays to the same frames, byte for byte, in Node, Chromium and WebKit.

### The frame pipeline

```mermaid
flowchart TD
  subgraph PAGE ["src/web: the page, DOM"]
    KEYS["Keyboard events"]
    DEV["input/devices.ts: key listener"]
    RAF["main.ts: one animation-frame loop"]
    UP["main.ts: upload cells, map plate and labels"]
    GL["gl/renderer.ts and gl/shader.ts: WebGL2 draw"]
    UI["ui: labels, dialog, key legend"]
  end
  subgraph CORE ["src/core: no DOM"]
    CTRL["input/controls.ts: keys to buttons"]
    PACE["sim/loop.ts: ticks due now, 0 to 3"]
    INTENT["sim/input.ts: one TickIntent per tick"]
    SIM["sim/state.ts: one fixed 60 Hz tick"]
    CAST["render/caster.ts: 2 rays per column, 8 samples per cell"]
    GOV["render/flash-governor.ts: safe light changes"]
    TYPE["typeset/typesetter.ts: light, tone, colour, actors, overlay"]
    DOORS["render/door-look.ts: door, switch and lift signs"]
    MAP["render/map-plate.ts: corner map plate"]
  end
  KEYS --> DEV --> CTRL --> INTENT
  RAF --> PACE --> INTENT
  INTENT --> SIM
  SIM --> CAST
  SIM --> GOV
  CAST --> TYPE
  GOV --> TYPE
  SIM --> TYPE
  TYPE --> DOORS
  DOORS --> UP
  SIM --> MAP
  MAP --> UP
  UP --> GL
  UP --> UI
  GL --> PIX["Canvas pixels"]
```

Each frame on screen goes through these stages (`src/web/main.ts` `frame()`, then `src/core/session.ts` `render()`):

1. **Input.** The keyboard is the only game input. `src/web/input/devices.ts` listens, and the rules live in `src/core/input/controls.ts`. Each tick gets one `TickIntent` (`src/core/sim/input.ts`): move, strafe, turn, fire, use and weapon. The simulation reads only these intents, never the devices. This is what makes replays possible.
2. **Pacing.** One `requestAnimationFrame` loop asks `src/core/sim/loop.ts` how many ticks are due: 0 to 3. Time beyond 3 ticks is dropped, so the game never races to catch up after a stall. A frame always shows a finished tick.
3. **Simulation.** `stepSim()` in `src/core/sim/state.ts` runs one tick. The player moves, uses and fires; doors, lifts and projectiles move; creatures sense, chase and attack; pickups are taken. Then it fills read-only views of the actors, projectiles and pickups for the renderer (`src/core/render/contracts.ts`).
4. **Ray casting.** `src/core/render/caster.ts` casts 2 rays per screen column, with 4 sample rows per cell row, so each cell is judged from 8 samples. It records geometry only: wall, floor, ceiling and fog spans, up to 40 cells away.
5. **Flash governor.** `src/core/render/flash-governor.ts` limits how often large changes in light happen. It is designed to keep the view within the WCAG 2.3.1 flash limit, and `npm run flash` checks every committed replay on every layout preset. No external flash test has been done yet.
6. **Typesetting.** `src/core/typeset/typesetter.ts` gives each cell a glyph, a colour, a role (what it shows) and flags. Its passes run in order: light for each sample (the static light plus the 8 nearest dynamic lights, then fog); tone, where a cell's mean light picks a glyph from the ramp `" .:;+%#"` and a shade; colour, from the surface most samples see; actors, with creatures drawn from text art in six sizes; and the overlay: the weapon, shot traces, the aim mark, and edge marks for warnings off screen.
7. **Doors, switches and lifts.** `src/core/render/door-look.ts` redraws their faces. A door is a field of `=` between `[` and `]` posts. A locked door shows its key's sign: `!`, `?` or `&`. A switch shows `^` and a lift `~`.
8. **The corner map.** `src/core/render/map-plate.ts` draws a small bitmap outside the cells ([more below](#the-corner-map)).
9. **WebGL2.** `src/web/gl/renderer.ts` uploads the cells and the map as integer textures. One fullscreen triangle and one fragment shader (`src/web/gl/shader.ts`) turn them into pixels with a 6 × 12 font atlas.

Three rules hold this together:

- **One composite rule.** The overlay wins over the scene unless the scene cell holds an actor. The one exception is the aim mark over a creature's body (`src/core/cells/buffer.ts` `overlayWins`). The shader, copy as text, the golden frames and the flash checker all use this rule.
- **The shader has a mirror.** `src/core/render/frag-mirror.ts` repeats the fragment shader in TypeScript, and browser tests hold the two equal at zero tolerance (`tests/gl/sink.browser.test.ts`).
- **A turn is a scroll.** The projection is cylindrical, with no fisheye correction, so turning shifts the glyph grid sideways exactly (`src/core/render/projection.ts`).

### Module map

```mermaid
flowchart TD
  WEB["src/web: main.ts, gl, ui, input, layout"]
  TOOLS["tools: play, size, csp, flash-check, alloc-check, gate"]
  SESSION["core session layer: session.ts, dev-formats.ts, replay, trial"]
  RENDER["core render layer: render, typeset, cells, font, art, layout, perf, options"]
  SIM["core sim layer: sim, level, input"]
  BASE["core base layer: math, tuning.ts, render/contracts.ts"]
  WEB --> SESSION
  TOOLS --> SESSION
  SESSION --> RENDER --> SIM --> BASE
```

Each box is a TypeScript project, joined by references in `tsconfig.json`. The core layers live in `src/core/`. A layer may import from any layer below it, never from one above. Of these boxes, only `src/web` gets the DOM types. Lint tests keep DOM globals, Node imports and package imports out of `src/core` (`tests/lint/boundary.test.ts`). Outside `src/`: `levels/` holds the levels, `tests/` the tests with their replays and golden frames, `vendor/spleen/` the font, and `docs/` the design notes, such as [docs/architecture/typesetter.md](docs/architecture/typesetter.md).

### The Session

`src/core/session.ts` is the one entry point that runs the game. The page, the replay runner, the tools that play the game, and the golden and determinism tests all step and draw it through the Session. So these tests run the same stepping and drawing code as the page. Around the Session, the page also calls a few core helpers directly, such as the key rules (`src/core/input/controls.ts`), tick pacing (`src/core/sim/loop.ts`), the layout solver and the render options. Most unit tests call single modules.

- `createSession({ level, seed, layout })` parses the level text and builds the world. `layout` is a device preset id or a size in device pixels.
- `step(intents)` runs one tick per intent. The Session has no clock: nothing happens between calls.
- `frame('text')` returns the view as text, and `frame('cells')` returns the typed arrays the GPU receives. `setOptions()` and `setLayout()` change only the drawing, never the simulation.
- Bad input (level text, layout, options or intents) throws a `SessionError` and changes nothing.

Because the core has no DOM, a Node script can play the game. Save this as `frame.ts` in the repo root and run `node frame.ts`:

```ts
import { readFileSync } from 'node:fs';
import { createSession } from './src/core/session.ts';
import { IDLE_INTENT } from './src/core/sim/input.ts';

const level = readFileSync('levels/typesetter-test.txt', 'utf8');
const session = createSession({ level, seed: 0, layout: 'desktop-1920' });

const walk = { ...IDLE_INTENT, move: 1 } as const;
session.step(Array(30).fill(walk)); // 30 ticks: half a second of walking

console.log(session.frame('text')); // the view as plain ASCII text
```

It prints the view as 30 rows of 106 characters, the grid of the `desktop-1920` layout preset.

### Determinism and replays

The simulation gives the same result on every run, in Node, Chromium and WebKit alike:

- it never reads a clock or calls `Math.random`;
- angles are 32-bit integers (`src/core/math/angle.ts`), and sine and cosine are built from `+ - * /` only (`src/core/math/detrig.ts`);
- the screen layout and the render options never reach it;
- its whole state encodes to deterministic bytes (`encodeSim` in `src/core/sim/state.ts`), which snapshots and the per-tick sim hash use.

`tests/lint/core-forbidden.test.ts` bans `Math.sin`, `Math.random` and other engine-dependent math in `src/core`. A **replay** is a text file with one line of intents per tick, where `xN` repeats a line (`src/core/replay/format.ts`). This is the start of `tests/replays/walk-route.replay.txt`:

```text
#replay format=v1 intent=v1 level=typesetter-test seed=42 layout=pixel4a-portrait options=mono:0,reducedFlash:0,reducedMotion:0
# move strafe turnBam fire use weapon  [xN repeats]
# Walk from the start in the lit room, out through its south exit, then east down the corridor.
0 0 0 0 0 0 x5
# mark east to the exit column
1 0 0 0 0 0 x44
```

- **Regression tests for the whole engine.** Every tick of the 10 committed replays has a hash of the simulation and of each frame layer (`tests/golden/hashes/`). Node, Chromium and WebKit must all match them (`tests/determinism/`).
- **Bug reports.** Record a run with `?record=1` on the dev server, then step through it in Node: `npm run play -- --replay <file> --to <tick>` prints that tick's frame.
- **Quality gates.** The flash check, the allocation check and the glyph and door lints all run on the replays.

### Dev and production builds

| Command | Dev tools | Result |
|---|---|---|
| `npm run dev` | on | The Vite dev server, with no CSP |
| `npm run build:preview` | on | `dist/index.html`: one file with a CSP, for testers |
| `npm run build` | compiled out | `dist/index.html`: one file with a CSP; `npm run size` checks its size |

- One build flag, `__DEV_TOOLS__` (`vite.config.ts`), decides. Production leaves out the scripting hook `window.__glyph`, replay recording, the frame recorder, the debug line, the snapshot code, and the dev keys and dev URL options. It keeps `?mono=1`, `?reducedFlash=1` and `?reducedMotion=1`.
- `vite-plugin-singlefile` puts the script and the style inside `dist/index.html`. Then `tools/csp.ts` stamps a Content-Security-Policy with a SHA-256 hash of each inline script and style. There is no `'unsafe-inline'` or `'unsafe-eval'`, and `default-src 'none'` with `connect-src 'none'` means the page can load nothing and send nothing.
- `npm run dist-check` checks the built page: no dev tools, the font notice present, and CSP hashes that match (`tools/dist-check.ts`). `public/_headers` holds the HTTP headers for hosting on Cloudflare Pages.

### The corner map

- It sits in the view's lower-right corner, heading-up: you are the arrowhead in the centre, and the rooms turn around you.
- It shows your room and every room up to two doorways away, behind shut doors too, visited or not. It draws walls as thin lines, shut doors filled in, locked doors with their key's sign, the pickups still on the floor, and every live creature in those rooms as a dot, seen or not.
- Levels mark no rooms: `src/core/render/map-rooms.ts` finds them from the walls, once per session.
- The map is a small bitmap that the shader draws over the cells (`src/core/render/map-plate.ts`), so copy as text and the golden frames never include it. Hitscan warnings and projectile heads show through it.

## Levels

A level is a plain text file in `levels/`. It draws the map in layers, one character per cell: walls, floor heights, ceiling heights, light, and tags for doors, lifts and switches. Then it lists the things in it: the player, creatures, pickups and lights. The parser is `src/core/level/format.ts`.

The page plays one level, `levels/typesetter-test.txt` (80 × 60 cells), which `src/web/main.ts` imports as a string. It is a test level: its rooms are fixtures for tests and playtests. The other three files serve the font trial (`bakeoff.txt`), the flash stress test (`stress-arena.txt`) and the allocation check (`alloc-range.txt`).

### The format

The first line is `#level format=v1 id=<id>`. The id uses lowercase letters, digits and `-`; use the file name. A line that starts with `;` is a comment, and blank lines are skipped. Then come the sections, in this order, each at most once:

| Section | Needed | What it holds |
|---|---|---|
| `[plan]` | yes | One character per cell: `#` or `%` a wall, `.` or `,` an open cell, a space solid with no material. It sets the grid's size. The border must be solid. |
| `[floor]` | yes | A floor height for each cell, as one base-36 digit (`0`-`9`, then `a`-`z`). |
| `[ceil]` | yes | A ceiling height for each cell, the same way. A door's ceiling is the height it opens to. |
| `[light]` | no | Light for each cell, from `0` (dark) to `z` (full). Without it, every cell is fully lit. |
| `[tags]` | no | `=` a door; `!`, `?`, `&` a door locked by key 1, 2 or 3; `~` a lift; `^` a switch (on a wall); `.` nothing. |
| `[things]` | yes | One thing per line: `<kind> <x> <y> [argument]`. |
| `[links]` | no | `<sx> <sy> <tx> <ty>`: the switch at (sx, sy) drives the door or lift at (tx, ty). |
| `[scenes]` | no | Named rectangles. The game ignores them; tests use them. |

**Heights.** One digit is 1/4 of a cell, so `4` is one cell and `8` is two. Walls are `0` in both layers. To walk into a cell, leave at least `4` digits (one cell) between its floor and ceiling. A rise of one digit is a stair step; two or more is a ledge (`STEP_HEIGHT` in `src/core/tuning.ts`).

**Doors, lifts and switches.** Write each door open: the game shuts every door when the level loads. Press E at a door and it opens, stays open for 2.5 seconds, then closes. It opens again rather than close on someone. A key door opens only if you hold its key. Touching door cells with the same tag move as one door. A lift sinks to the lowest floor next to it, waits 1.5 seconds, then rises. A switch starts every door or lift linked to it.

**Things.** x and y are in cells, so `2.5` is the middle of column 2. A facing is in degrees: 0 faces east (+x) and 90 faces south (+y).

| Kind | Argument | What it is |
|---|---|---|
| `player` | facing | Where you start. Exactly one. |
| `gunner` | facing | Creature `m`. It warns, then fires a hitscan shot. |
| `spitter` | facing | Creature `p`. It throws a projectile you can dodge. |
| `spawner` | facing | A hidden turret. It throws a projectile every 2.5 seconds while it sees you within 24 cells. |
| `health`, `ammo`, `armor` | none | Pickups `{+}`, `{=}` and `{+}` |
| `key1`, `key2`, `key3` | none | Keys `{!}`, `{?}` and `{&}`, for the doors tagged `!`, `?` and `&` |
| `lamp`, `light` | none | A flickering lamp (6 cells) or a steady light (5 cells) |
| `view`, `letter` | facing; one letter | Markers for the font trial. The game ignores them. |

**Limits.** A grid from 3 × 3 to 256 × 256 cells, 256 characters a line, 262,144 characters in all, 1,024 things, 1,024 links and 64 scenes. Printable ASCII only, with LF line ends. The parser treats a level as untrusted: on bad text it returns the line, the column and a reason, and it never runs anything from the text.

### From text to world

```mermaid
flowchart TD
  FILE["levels/name.txt: plan, floor, ceil, light, tags, things, links"]
  PARSE["level/format.ts parseLevel: checks every line, never throws"]
  LEVEL["Level: pristine WorldGrid, things, links, scenes"]
  WORLD["sim/world.ts createWorld: live grid copy, doors and lifts become movers, doors start shut"]
  PLAYER["sim/player.ts: player at its thing"]
  ACTORS["sim/actors.ts: creatures, spawners, pickups"]
  LIGHTS["sim/lights.ts: lamps, point lights, static light"]
  ROOMS["render/map-rooms.ts roomKinds: rooms and doorways, once per session"]
  FLOW["sim/flow.ts: path field to the player, every 8 ticks"]
  CAST["render/caster.ts: reads the live grid every frame"]
  DOORLOOK["render/door-look.ts: open door heights from the pristine grid"]
  PLATE["render/map-plate.ts: corner map every frame"]
  FILE --> PARSE --> LEVEL
  LEVEL --> WORLD
  LEVEL --> PLAYER
  LEVEL --> ACTORS
  LEVEL --> LIGHTS
  LEVEL --> ROOMS
  LEVEL --> DOORLOOK
  WORLD --> FLOW
  WORLD --> CAST
  ROOMS --> PLATE
  WORLD --> PLATE
```

`src/web/main.ts` imports the level file as a string, and `createSession` parses it once. The parsed level never changes. The world works on a live copy of its grid, where doors and lifts change heights as they move, and `stepSim` moves everything on it 60 times a second. The map finds its rooms once, from the parsed grid, so a door's state never changes them.

### Example: a small level

This level has two rooms joined by a door, a stair up to a ledge, three creatures, a key door with its key, a lamp, health and ammo. The comments explain each section. Save it as `levels/example.txt`:

```text
#level format=v1 id=example
; A small example level: two rooms joined by a door, a stair up to a ledge,
; three creatures, a key door with its key, a lamp, health and ammo.
; Lines that start with ';' are comments. Blank lines are skipped.
; x runs left to right, y top to bottom; cell (0, 0) is the top-left corner.

; Room A (x 1-8) is the start. Room B (x 10-18) lies behind the door in
; column 9. The key door at (14, 7) leads to a closet.
; '#' wall, '.' open floor. The border must be solid.
[plan]
####################
#........#.........#
#........#.........#
#........#.........#
#..................#
#..................#
#........#.........#
#........#####.#####
#........###.....###
#........###.....###
#........###.....###
####################

; Floor heights, one base-36 digit (0-9, a-z) per cell; a digit is 1/4 cell.
; Walls are 0. In room A's top two rows a stair climbs 1, 2, 3 to a ledge at 4
; (1 cell high). You can walk up a rise of one digit, not two.
[floor]
00000000000000000000
00123444400000000000
00123444400000000000
00000000000000000000
00000000000000000000
00000000000000000000
00000000000000000000
00000000000000000000
00000000000000000000
00000000000000000000
00000000000000000000
00000000000000000000

; Ceiling heights, same digits. Room A is 3 cells high (c), room B 2.5 (a).
; A door's ceiling is its open height (8 = 2 cells): the game shuts every door
; when the level loads. Leave 4 digits (1 cell) of headroom where you walk.
[ceil]
00000000000000000000
0cccccccc0aaaaaaaaa0
0cccccccc0aaaaaaaaa0
0cccccccc0aaaaaaaaa0
0cccccccc8aaaaaaaaa0
0cccccccc8aaaaaaaaa0
0cccccccc0aaaaaaaaa0
0cccccccc00000800000
0cccccccc00088888000
0cccccccc00088888000
0cccccccc00088888000
00000000000000000000

; Light, optional: 0 is black, z is full light (the default). A wall face
; takes the light of the open cell in front of it. The ledge is lit brightest.
[light]
00000000000000000000
0kkkkzzzz0fffffffff0
0kkkkzzzz0fffffffff0
0kkkkkkkk0fffffffff0
0kkkkkkkkkfffffffff0
0kkkkkkkkkfffffffff0
0kkkkkkkk0fffffffff0
0kkkkkkkk00000f00000
0kkkkkkkk00099999000
0kkkkkkkk00099999000
0kkkkkkkk00099999000
00000000000000000000

; Tags, optional: '=' a door (touching door cells move as one), '!' a door
; that opens only for key 1. '.' is no tag.
[tags]
....................
....................
....................
....................
.........=..........
.........=..........
....................
..............!.....
....................
....................
....................
....................

; Things: <kind> <x> <y> [degrees]. x and y are in cells, so 2.5 is the middle
; of column 2. Degrees: 0 faces east (+x), 90 south, 180 west, 270 north.
[things]
; You start in room A's bottom-left corner, facing north-east (315).
player 1.5 9.5 315
; Health on the floor ahead.
health 5.5 5.5
; A flickering lamp over the ledge, and a gunner (m) on it. The gunner faces
; east, away from you, so it has not seen you yet.
lamp 5.5 1.5
gunner 7.5 1.5 0
; Room B: a spitter (p) and a gunner face west, toward the door. Key 1 lies in
; the far corner.
spitter 13.5 2.5 180
gunner 16.5 5.5 180
key1 17.5 1.5
; The closet behind the key door holds ammo.
ammo 14.5 9.5
```

The game finds three rooms in it for the map: A (the start), B (behind the door) and C (the closet behind the key door). This is the first view after Start: the gunner on the lit ledge at the left, the health pickup in the middle, and the shut door at the right.

![The example level's first view, drawn in text characters: a gunner on a lit ledge at the left, a health pickup in the middle, a shut door at the right, and the map in the lower-right corner](docs/images/example-level.png)

### Try your own level

1. **Write the file** as `levels/<id>.txt`, with `id=<id>` in its header.
2. **Check it in a terminal.** The play tool loads a level by its id and answers JSON commands:

   ```sh
   echo '{"cmd":"frame","format":"text"}' | node tools/play.ts --repl --level <id>
   ```

   A good level prints one JSON line, whose `frame` field holds the first view as text. A broken level stops with the parser's message, such as `play: level error at 13:20: row has 19 characters, expected 20`.
3. **Play it in the browser.** There is no level picker yet, so change the level import in `src/web/main.ts`:

   ```ts
   import levelText from '../../levels/typesetter-test.txt?raw'; // before
   import levelText from '../../levels/<id>.txt?raw';            // after
   ```

   Then run `npm run dev`. Keep this change local: the browser and end-to-end tests expect the test level. A broken level shows a black view behind the start dialog, so check it in the terminal first.
4. **Keep `npm test` green** if you commit the level. `tests/render/map-rooms.test.ts` lists every level file, so a new file fails three of its tests until you do these two steps, in this order:
   - Add an entry for the level to the `FACTS` table in that test. For the example:

     ```ts
     // A the start room, B the room behind the door, C the closet behind the key door.
     example: { cells: [88, 149, 0, 3], rooms: 3, corridors: 0, doorways: 2, links: ['A-B', 'B-C'] },
     ```

   - Write the level's map golden with `npx vitest run --project unit tests/render/map-rooms.test.ts --update`. It writes `tests/golden/map/rooms-<id>.txt`; review it. Its header lists the level's rooms, corridors and doorways. If a `FACTS` value is wrong, this run fails, and its diff shows the right value.

   Two more tests read every level. `tests/level/drop-reach.test.ts` fails if you can shoot a creature but cannot walk to where its ammo drops. `tests/tuning.test.ts` pins the farthest sightlines: it fails if you can see a creature in your level from more than 31.24 cells away. The test level's corridor gunner, seen from 74.01 cells, is the one pinned exception.

## Technologies, languages and libraries

**Languages.** TypeScript for all code: the game (`src/`), the tools (`tools/`) and the tests (`tests/`), with strict settings (`tsconfig.base.json`). GLSL ES 3.00 for the two shaders, kept as strings in `src/web/gl/shader.ts`. HTML and CSS in one page shell, `index.html`. And two plain-text formats of its own, for levels (`src/core/level/format.ts`) and replays (`src/core/replay/format.ts`).

**No runtime libraries.** `package.json` has no `dependencies`, only seven `devDependencies`. `npm run size` fails if any code from `node_modules` ends up in the page (`tools/size.ts`). So the page holds only this repo's code, the level and the embedded font.

| Tool | Version | Used for |
|---|---|---|
| TypeScript | 7.0.2, the native compiler | Type checking: `tsc -b` over 9 projects |
| Node.js | 22.21.1 (`.nvmrc`), at least 22.18 | Running the tools and tests; `.ts` files run directly |
| Vite | 8.3.8 | The dev server and the production bundle |
| vite-plugin-singlefile | 2.3.4 | Putting the script and style inside `dist/index.html` |
| Vitest | 5.1.0 | Running the Node, browser and end-to-end tests |
| @vitest/browser-playwright | 5.1.0 | Vitest's browser mode |
| Playwright | 1.65.0 | Headless Chromium and WebKit |
| @types/node | 22.20.5 | Node types for the tools and tests |
| WebGL2 | browser API | Drawing the cell grid (`src/web/gl/renderer.ts`) |
| Spleen 6x12 font | 2.2.0 | The only font, embedded in the page (`vendor/spleen/`) |

Around the code: GitHub Actions runs CI (`.github/workflows/ci.yml`). Renovate proposes updates with exact pins and a 7-day minimum release age (`renovate.json`). `.npmrc` sets `save-exact`, `ignore-scripts` and `engine-strict`.

## Testing and quality gates

CI runs four jobs on every push and pull request: `node`, `gate-stage1`, `chromium` and `webkit` (`.github/workflows/ci.yml`). Today's numbers:

| Gate | Command | What it checks today |
|---|---|---|
| Types | `npm run typecheck` | 9 TypeScript projects; `src/core` gets no DOM types |
| Generated files | `npm run gen:check` | The font, tone ramp, trig tables and palette regenerate to the same bytes |
| Node tests | `npm test` | 3,426 unit and determinism tests in 165 files |
| Browser tests | `npm run test:browser` | 1,082 tests in 52 files, in Chromium and WebKit |
| End-to-end tests | `npm run test:e2e` | 348 tests (21 files in two engines) that press real keys on the built pages |
| Mutants | `npm run e2e:mutants` | 74 deliberately broken builds; each must fail its end-to-end test |
| Size | `npm run size` | Page 61,901 of 62,976 bytes; typeset library 19,975 of 20,480 bytes (gzip -9) |
| Production page | `npm run dist-check` | No dev tools, the font notice present, CSP hashes that match |
| Allocation | `npm run alloc-check` | The steady frame loop, in each measured case: no minor garbage collection and at most 64 KiB of heap growth |
| Flash safety | `npm run flash` | The WCAG 2.3.1 flash rule, for every replay on every layout preset, in colour, mono and reduced flash: 510 runs |
| Letters | `npm run letter-screen:gate` | The creature letters stay unlike every other glyph |
| Stage gate | `npm run gate:stage1` | All scriptable checks together, plus a list of the human sign-offs still open |

- The browser and end-to-end tests need Playwright's browsers once: `npx playwright install chromium webkit`. On Linux, CI adds `--with-deps`.
- In the repo's last recorded runs, with other work running, `npm test` took about 9 minutes, the browser tests about 2.5 and the end-to-end tests about 6.
- The test scripts set `CI=1` in POSIX shell syntax. On Windows, npm runs scripts with `cmd.exe` by default, even from Git Bash, so use WSL there (not tried).
- Lint tests in `tests/lint/` guard the architecture, each with planted bad examples that must fail. They keep DOM, Node and package imports out of `src/core`, ban engine-dependent math, randomness and clocks in the simulation, keep the typeset library to type-only imports from the simulation and the caster, ban pointer lock and DOM APIs the CSP would block, and check every cell's glyph and every door cell on every replayed tick.

## Limitations and trade-offs

| Limit | Why | What it would take |
|---|---|---|
| **One level per page.** The page imports `levels/typesetter-test.txt` when it is built. There is no level picker, no exit or end, no restart (reload the page) and no saving. | A small, fixed scope that tests cover end to end. Every load starts from the same state (seed 0). | A level list, an exit in the level format, and a restart. |
| **The level is a test level.** 7 creatures in a pen and 20 hidden turrets cannot be killed. An idle player dies on tick 683, about 11 seconds in. | Its rooms are fixtures that reach every case the renderer must handle. 9 of the 10 committed replays play it. | Real levels (planned). |
| **Two kinds of creature, three weapons, one ammo pool.** | Placeholders to build the renderer against, with less art to fit in the size budget. | More art and behaviour, within the budget. |
| **A 2.5D grid.** One floor and one ceiling height per cell: no room above a room, no diagonal walls, no slopes. Heights step by 1/4 cell. | One grid drives drawing, collision, line of sight, creature paths and the map. Levels stay plain text that diffs well. | Thin walls or sectors. The plan lists thin walls as future work. |
| **Surfaces use the tone ramp only.** Brick and tone materials are stored but drawn alike. | The renderer is built in stages, and this is Stage 1. | Stage 2 (edge glyphs) and Stage 3 (textures). |
| **Rendering caps.** View distance 40 cells (28 under load), the 8 nearest dynamic lights, 64 projectiles, 48 spans per ray, and 3 hitscan warnings at once. | Every buffer has a fixed size, made once at load or resize. Warnings stay few enough to read. | Bigger buffers, at a CPU cost in every frame. |
| **Lamps light through walls.** A dynamic light checks distance and facing, not walls in between (`src/core/typeset/light.ts`). | No shadow test per sample keeps lighting cheap. | A visibility test for each light. |
| **Some ticks still allocate.** The creature chase and the player's walk allocate memory (`tools/alloc-check.ts`). | The allocation check covers the rest of the frame path. | Rework those paths, then widen the check. |
| **WebGL2 is required.** Without it the page shows one line of text. | One shader draws pixel-exact glyphs from integer textures. | A Canvas2D fallback. |
| **Keyboard only.** No mouse, touch or gamepad, and no looking up or down. Phones need a hardware keyboard. | Touch and gamepad controls belong to later phone-mode work. Until then, the keyboard is the stand-in on every device. | Touch and gamepad controls. |
| **ASCII and one 6 × 12 font, at whole-number scales.** The grid keeps 50 to 75 columns in portrait and 100 to 160 in landscape, unless the screen is too small for that. A bigger screen gets bigger glyphs, not a wider view. | Crisp glyphs on every device, frames small enough to build on the CPU every tick, and frames you can copy as text. | Nothing: this is the design. |
| **Tight size budgets.** 1,075 bytes are left in the page and 505 in the typeset library. | One file, no requests and a strict CSP. | Every feature must fit or make room. |
| **Limited catch-up after a stall.** A frame runs at most 3 ticks, and time beyond that is dropped. A slow device lowers detail, one way until reload: a shorter view, light per cell, then 30 frames a second. | A gunner's 15-tick warning always shows on at least 5 frames before its shot, even on a slow device (`MAX_TICKS_PER_FRAME` in `src/core/tuning.ts`). Lowering detail changes only the drawing, never the simulation. It never steps back, so it cannot flip back and forth. | Nothing: this is the design. |
| **Flash limits are always on.** Some lamp flickers and muzzle flashes do not show, and held fire glows steadily. | Designed to stay within the WCAG 2.3.1 flash limit at any fire rate, as `npm run flash` checks. No external flash test has been done yet. | Nothing: this is the design. |
| **Missing pieces.** No health, armor or ammo numbers in production, no death message, no sound and no settings screen. `?reducedFlash=1` and `?reducedMotion=1` have no visible effect yet. | Stage 1 scope. | A HUD and a settings screen. |

## Project status

**Now.** Stage 1 of a staged plan is built: the typesetter renderer, one test level, two kinds of creature, three weapons, doors, key doors, switches and lifts, the corner map, flash safety, replays and the test suite. Every scriptable Stage 1 check passes. Human sign-offs are still open, among them runs on real phones, playtests and font trials (`tools/gate.ts`).

**Planned:**

- real, designed levels;
- a website for the game;
- Stage 2 (edge glyphs) and Stage 3 (procedural textures);
- touch controls and a settings screen.

## Licence and credits

- **This project:** no licence has been chosen yet, so the repo has no `LICENSE` file.
- **Font:** [Spleen](https://github.com/fcambus/spleen) 6x12, version 2.2.0, by Frederic Cambus, under the BSD-2-Clause licence. It is kept exactly as released in `vendor/spleen/`, with SHA-256 sums. Five glyphs (`/ \ ! = ~`) are redrawn for this game (`tools/font-patches.ts`). The licence text ships in [`public/LICENSES.txt`](public/LICENSES.txt), which the build copies to `dist/LICENSES.txt`, and inside the page as a hidden notice.
