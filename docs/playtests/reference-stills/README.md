# Reference stills

Eight hand-written target frames for the hybrid look: structural line glyphs at edges, brick texture on surfaces up close, tone shading at distance, and creature letters with dark outlines. They are what each stage's **Look check** compares against (plan, Success Metrics: "each stage's reference stills are approved by the developer plus one tester, covering only what that stage delivered").

| File | Scene | Shows |
|---|---|---|
| `01-lit-room.txt` | `lit` | full light: tone, both species and alert states, a pickup, edges, near brick |
| `02-dim-room.txt` | `dim` | the same room one light level down |
| `03-dark-room.txt` | `dark` | the visibility rule: alerted shown, unalerted only inside the darkness floor range |
| `04-crowd.txt` | `crowd` | 7 creatures behind a sill, outlines kept apart, the lock-on marker |
| `05-corridor.txt` | `corridor` | the far hitscan warning, both projectile forms, the shipped rifle, the aim mark, fog |
| `06-door.txt` | `door`, `switch`, `lift` | door, switch and lift glyphs, and the door's frame (the frame revised before Stage 2, on 2026-11-28, at the user's request) |
| `07-key-doors-pickups.txt` | `keys`, `pickups` | the three key doors in the game's order facing south, framed, one opening on its closet; a key pickup; both pickup forms (revised before Stage 2, on 2026-11-28, at the user's request: the doors' order, their frames, and the pickups behind the doors, as the level has them) |
| `08-close-combat.txt` | `lit` | brick up close, an outline against texture, splatter, muzzle light, the shipped rifle, the aim mark |

## Format

Each file has notes, then one frame between `=== frame 60x22 ===` and `=== end ===`: a 60 × 22 crop of the 3D view, glyph plane only, no HUD. Coordinates in the notes are `(col,row)` from the top-left, 0-based. `tests/docs/reference-stills.test.ts` checks that every file is printable ASCII, that the frame is rectangular, that it holds no digits and only candidate identity letters, and that every reserved glyph it uses is annotated.

Plain text cannot show color, shade or reverse video. The notes say where those carry meaning, for example the reverse-video warning cell in `05-corridor.txt`. Every creature letter's outline is its ring of blank (black) cells.

**The overlay in a crop** (revised before Stage 2). The weapon art, the aim mark and the shot trace are overlay cells placed by the view, not by the crop: the weapon at the view's bottom centre, at the size its grid gets, and the aim mark either side of the view's centre. So a still shows the mark only where its notes put the view's centre in the crop. `05-corridor.txt` and `08-close-combat.txt` are drawn as a whole 60x22 view: they show the shipped rifle at the size a 60x22 grid gets (small, rows 16-21, columns 24-35) and the mark at (28,10) and (31,10), beside the aim cells (29-30,10-11). No still draws a shot trace or an impact mark, since each shows for only a few frames after a shot (4 and 8 ticks); the playtest protocol checks how they read.

## Stage key

Every element in the notes is tagged with the stage it arrives in. A stage's Look check covers only its own elements.

- **Stage 1:** tone shading (ramp `␠ . : ; + % #`), static and dynamic light, fog, the visibility rule, color, identity letters (case = alert state), the 1-cell dark outline, hitscan warnings, projectiles `* @`, pickups `{+}` and `$` (ammo's own `{=}`, revised before Stage 2, on 2026-11-26, at the user's request, is in no still: the stills' `{+}` is health, in 01, and 07's `$` is the far form of the ammo in its `?` closet, revised before Stage 2, on 2026-11-28, at the user's request), the lock-on glyphs `> <`, and the interactive glyphs `= ^ ~ ! ? &`, with the door jambs `[ ]` and lintels `_` of R1's door frames (the frames revised before Stage 2, on 2026-11-28, at the user's request, when the game began to draw the doors: they were Stage 2's). On the overlay layer: the weapon art (the shipped rifle and launcher, at rest and kicking), the aim mark, and the shot trace and impact marks (all revised before Stage 2: the weapon art was Stage 2's). In Stage 1 every surface cell takes the tone path, so the Stage 1 version of a still has each edge and brick cell replaced by its surface's tone, but for the door frames, which the game draws in Stage 1.
  - **The creature art is in no still** (revised before Stage 2, on 2026-11-24, at the user's request). The art, at six sizes from 2 rows up with its walk, attack and pain poses, and the red hit arrived in Stage 1, after the stills were drawn, so every creature in them is its identity letter with its outline. The game draws a creature that projects 2 rows or more as its art, so the close `Y` of `08-close-combat.txt` is drawn as a figure there: compare its letter, case and outline, not its size. How the art and the hit cues read is the playtest protocol's (`../typesetter-protocol.md`, "Creature shapes, the red hit and the red border").
- **Stage 2:** structure edges (`| / \ _ -`, sill lines; the door jambs and lintels moved to Stage 1 before Stage 2, on 2026-11-28, at the user's request), splatter, and the weapon's muzzle-flash frames on the overlay layer.
- **Stage 3:** procedural textures (brick `[__|__]`) on near surfaces, switching to tone by projected texel size, and hysteresis (which no still can show).

## Glyph classes used, by role

These follow the plan's provisional glyph budget. Task 1.1 finalizes it in `ROLE_RULES`.

| Role | Glyphs in these stills |
|---|---|
| Creature letters | `t T y Y` only (identity letters) |
| Outline | blank |
| Projectiles | `*` (lateral), `@` (approaching); trail `-` |
| Pickups | `{+}` (health), `{&}` (key), `$` (07's closet's ammo, far); none draws ammo's `{=}` |
| Lock-on marker | `> <` |
| Interactive | `=` door, `^` switch, `~` lift, `! ? &` key doors, each a field on its wall (drawn since before Stage 2, 2026-11-28) |
| Door frames | `[ ]` jambs and `_` lintels, in door brown (Stage 1 since before Stage 2, 2026-11-28, at the user's request; the brick texture's glyphs too, so brick stays off a door's neighbouring cells) |
| Tone | `␠ . : ; + % #` |
| Edges | `\| / \ _ -` |
| Texture | `[ ] _ \|` (brick) |
| Splatter | `, ; ' " .` |
| Weapon art | `, _ \| / \ [ ] #` (the shipped rifle's; shared glyphs only, never a reserved one) |
| Aim mark | `_` (`-` on a grid with an odd row count) |
| Shot trace and impact marks | none drawn (in the game: `'` `.` and `:` `"`) |

**Species letters are placeholders.** `t` and `y` are the plan's best 2-species pair by `letter-screen` (0.43 apart, the farthest of the preferred letters). `letter-screen` also measures `T` close to `|` and `?` (0.22, under the provisional gate), so the final pair is chosen in task 1.1 from the font acceptance scores. If it changes, only the letters in these stills change.
