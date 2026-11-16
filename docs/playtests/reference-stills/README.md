# Reference stills

Eight hand-written target frames for the hybrid look: structural line glyphs at edges, brick texture on surfaces up close, tone shading at distance, and creature letters with dark outlines. They are what each stage's **Look check** compares against (plan, Success Metrics: "each stage's reference stills are approved by the developer plus one tester, covering only what that stage delivered").

| File | Scene | Shows |
|---|---|---|
| `01-lit-room.txt` | `lit` | full light: tone, both species and alert states, a pickup, edges, near brick |
| `02-dim-room.txt` | `dim` | the same room one light level down |
| `03-dark-room.txt` | `dark` | the visibility rule: alerted shown, unalerted only inside the darkness floor range |
| `04-crowd.txt` | `crowd` | 7 creatures behind a sill, outlines kept apart, the lock-on marker |
| `05-corridor.txt` | `corridor` | the far hitscan warning, both projectile forms, weapon art, fog |
| `06-door.txt` | `door`, `switch`, `lift` | door, switch and lift glyphs |
| `07-key-doors-pickups.txt` | `keys`, `pickups` | the three key doors, a key pickup, both pickup forms |
| `08-close-combat.txt` | `lit` | brick up close, an outline against texture, splatter, muzzle light |

## Format

Each file has notes, then one frame between `=== frame 60x22 ===` and `=== end ===`: a 60 × 22 crop of the 3D view, glyph plane only, no HUD. Coordinates in the notes are `(col,row)` from the top-left, 0-based. `tests/docs/reference-stills.test.ts` checks that every file is printable ASCII, that the frame is rectangular, that it holds no digits and only candidate identity letters, and that every reserved glyph it uses is annotated.

Plain text cannot show color, shade or reverse video. The notes say where those carry meaning, for example the reverse-video warning cell in `05-corridor.txt`. Every creature letter's outline is its ring of blank (black) cells.

## Stage key

Every element in the notes is tagged with the stage it arrives in. A stage's Look check covers only its own elements.

- **Stage 1:** tone shading (ramp `␠ . : ; + % #`), static and dynamic light, fog, the visibility rule, color, identity letters (case = alert state), the 1-cell dark outline, hitscan warnings, projectiles `* @`, pickups `{+}` and `$`, the lock-on glyphs `> <`, and the interactive glyphs `= ^ ~ ! ? &`. In Stage 1 every surface cell takes the tone path, so the Stage 1 version of a still has each edge and brick cell replaced by its surface's tone.
- **Stage 2:** structure edges (`| / \ _ -`, door jambs and lintels, sill lines), splatter, weapon art on the overlay layer.
- **Stage 3:** procedural textures (brick `[__|__]`) on near surfaces, switching to tone by projected texel size, and hysteresis (which no still can show).

## Glyph classes used, by role

These follow the plan's provisional glyph budget. Task 1.1 finalizes it in `ROLE_RULES`.

| Role | Glyphs in these stills |
|---|---|
| Creature letters | `t T y Y` only (identity letters) |
| Outline | blank |
| Projectiles | `*` (lateral), `@` (approaching); trail `-` |
| Pickups | `{+}`, `{!}` (key), `$` |
| Lock-on marker | `> <` |
| Interactive | `=` door, `^` switch, `~` lift, `! ? &` key doors |
| Tone | `␠ . : ; + % #` |
| Edges | `\| / \ _ -` |
| Texture | `[ ] _ \|` (brick) |
| Splatter | `, ; ' " .` |
| Weapon art | `_ \| / \ [ ] #` (shared glyphs only, never a reserved one) |

**Species letters are placeholders.** `t` and `y` are the plan's best 2-species pair by `letter-screen` (0.43 apart, the farthest of the preferred letters). `letter-screen` also measures `T` close to `|` and `?` (0.22, under the provisional gate), so the final pair is chosen in task 1.1 from the font acceptance scores. If it changes, only the letters in these stills change.
