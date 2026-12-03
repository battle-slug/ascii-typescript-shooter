---
date: 2026-11-16
topic: glyph-typesetter
---

# Glyph Typesetter: The 3D View's Visual Language

## Problem Frame

The game is an original 1990s-style first-person shooter for the browser. Its working name is private; the public name must not contain the classic game's trademarked name (the word tools/dist-check.ts bans). Its 3D view is drawn live, every frame, as a grid of printable ASCII characters. The **typesetter** decides which character and color each cell of that grid gets.

The naive approach picks characters by brightness. That produces muddy frames, walls that "crawl" when the camera moves, and enemies that dissolve into the scenery. In a fast shooter, that means unreadable threats and motion discomfort, on a 6-inch phone as much as on desktop. The typesetter is what makes the game readable at speed and its still frames striking. It is also the project's biggest schedule risk.

Source: idea #1 in `docs/ideation/2026-11-13-ascii-browser-shooter-ideation.md`. It absorbs the "letters are alive" glyph-meaning rules of idea #2, because the typesetter's rules *are* that visual language. Three reviewers (planner gaps, player experience, consistency) stress-tested this document before planning, and their fixes are built in.

**Reference look** (the "Hybrid typeset" preview chosen during the brainstorm; real frames are larger and in color):

```text
\                                  /
_|\                              /|_
[__|\                          /|__]
_|__|_\______________________/_|__|_
[__|__|_|:::::::____:::::::|_|__|__]
_|__|__||::::::|    |::::::||__|__|_
[__|__|_|::::::| K  |::::::|_|__|__]
_|__|__||______|    |______||__|__|_
[__|__/  .   .   .   .   .   \__|__]
_|__/ .  .  .  .  .  .  .  .  .\__|_
[_/. , . , . , . , . , . , . , . \_]
/. , . , . , . , . , . , . , . , . \
```

## Requirements

### Look and visual language

- **R1. Hybrid typeset look.** The reference above is the target.
  - Structural edges (wall corners, floor and ceiling lines, door frames) are drawn with line-like glyphs.
    - **Door frames arrive before Stage 2, for doors only** (*revised before Stage 2, on 2026-11-28, at the user's request*; R7). A door's frame is brackets `[ ]` on the plain wall beside the door, in the door's own plane, wherever the door's face on that side is in view, from 4 columns wide up (`[` left of the door as seen, `]` right of it, as tall as the door's opening), and a lintel `_` over the door where the room is taller than the door, all in door brown, drawn by a page-only pass after the typesetter (R7). The frame stays while the door opens, so it frames the open doorway. Every other edge stays Stage 2's. A door with no wall beside it in its own plane, such as one that fills a passage, has no brackets, and open it is a plain gap; a door in a room's corner has one (the user's answer, R7). The frame's glyphs are also the planned brick texture's (`[__|__]`), so Stages 2 and 3 keep brick off a door's neighbouring cells, or revisit the frame's glyphs then.
  - Nearby surfaces show character textures fixed to the surface, such as brick `[__|__]` or grate `#=#=`.
  - Distant surfaces fall back to light-driven shading glyphs.
  - Floors and ceilings use sparse textures that thin out with distance.
- **R2. Pure printable ASCII.** The 3D view uses only the 95 printable ASCII characters, space through `~`. No box-drawing, block, braille or other Unicode glyphs.
- **R3. Characters are reserved by meaning.**
  - **Reserved glyphs.** The roles a player must *identify* own exclusive glyphs that nothing else uses: creature identity letters, projectile heads, pickups, the lock-on marker, doors, switches and lifts, and locked doors. Each can therefore be recognized by shape alone, without color (R11).
  - **Shared glyphs.** Everything else (architecture, creature art bodies, weapon art, the aim mark, shot traces and impact marks, projectile trails, splatter and debris) shares the remaining punctuation and symbols. These are told apart by position, color and draw priority (R5a), and never use a reserved glyph.
  - **Creature art bodies draw only the ink band** (*revised before Stage 2, on 2026-11-24, at the user's request*): the ten shared glyphs with 5 to 12 ink pixels of 72, `_ - " + | / \ % ( )`. A body cell that changes glyph, pose or color in place therefore never moves by the flash step (R14).
  - **Digits** are not used in the 3D view; they belong to the HUD. The kill counter, the out-of-ammo signal and immortal mode's stats are page text outside the view's cells (R22; revised before Stage 2, on 2026-11-26, at the user's request).
  - **Assignments are provisional.** Planning may reassign glyphs, but the reserved ones must stay exclusive and recognizable in monochrome.

  | Role | Glyphs (provisional) | Color |
  |---|---|---|
  | Creatures | **Reserved:** letters (identity letters only). Creature art bodies add the ink band's shared symbols, never reserved glyphs (the band: revised before Stage 2) | Reserved threat color families; the hurt family while hit |
  | Hit cues (*revised before Stage 2, on 2026-11-24, at the user's request*) | None of their own: a hit creature keeps its glyphs, and the frame border (R15) is drawn on black pixels, never in a cell | The hurt family, one job per shade: shade 3 the tint of a hit creature (R9), shade 1 a hit warning's ink (R6), shade 0 the frame border's dark red (R15); shade 2 has no job |
  | Projectiles | **Reserved:** head glyphs `*` and `@`. A short trail of shared stroke glyphs (`- / \| \`) behind the head shows direction | Reserved; always self-lit |
  | Pickups | **Reserved:** a symbol inside `{ }`: `{+}` for health and armor, `{=}` for ammo, a killed creature's drop included, and a key's door glyph for a key (`{!}`); at a single cell, the glyph `$` for every kind. Ammo's `=` is the door's, shared inside the braces only: the pickup's second sanctioned share, after the keys' (*revised before Stage 2, on 2026-11-26, at the user's request*: ammo looked like health and armor) | Reserved |
  | Lock-on marker (behavior owned by #4) | **Reserved:** `> <` around the target | Reserved |
  | Doors, switches, lifts | **Reserved:** symbol patterns that plain walls never use: a field of `=`, `^`, `~` in door brown, tech and metal, framed in door brown (doors) (*revised before Stage 2, on 2026-11-28, at the user's request*: drawn since then, R7) | Muted; key colors only on locked doors |
  | Locked doors | **Reserved:** their key's own glyph pattern as well as its key color: their key's sign, `!`, `?` or `&`, in its key colour, framed in door brown; never a key colour on the frame (*revised before Stage 2, on 2026-11-28, at the user's request*) | Key colors, never creature colors |
  | Architecture (edges, textures, shading, floors, ceilings) | Shared punctuation and symbols; never reserved glyphs (`* @ { } < > $`, door patterns) or letters | Muted |
  | Splatter and debris | Shared punctuation such as `, ; ' " !`; never reserved glyphs. Debris turns the dead creature's glyphs into punctuation | Splatter-red family (both) |
  | First-person weapon art | Shared symbols only; never reserved glyphs, so muzzle-flash frames avoid `*` | Muted or weapon-specific |
  | Aim mark (revised before Stage 2) | Shared `-` `_` either side of the aim cells, never on them | Marker family |
  | Shot traces and impact marks (revised before Stage 2) | Shared `'` `.` (traces) and `:` `"` (impact marks) | Marker family, never a projectile's |

- **R4. Creatures.**
  - **Identity letter.** Each species has one. Identity letters must have clearly different lowercase and uppercase shapes in the chosen font, and must not resemble a reserved non-letter glyph. At minimum, `c o s u v w x z l I` are excluded; planning removes any other ambiguous letters once the font is chosen.
  - **Small creatures** (under about 2 rows tall on screen; *revised before Stage 2, on 2026-11-24, at the user's request*: this was about 3) are drawn as just the identity letter in the creature's threat color. Creature brightness follows scene light within the threat family, but never drops below R8's visibility floor.
  - **Larger creatures** use hand-authored ASCII art at fixed size slots. The art is never stretched or resampled, keeps the identity letter visible, and uses only that letter plus symbols.
    - *Revised before Stage 2, on 2026-11-24, at the user's request* (the user asked for "shapes with identifiable legs, heads, arms"; the slots were Stage 2's): six slots, 2, 3, 5, 8, 12 and 16 rows tall; a creature takes the largest slot no taller than its projection and the grid. Each species has a head (its identity letter is the face), arms and legs at every slot; at 2 and 3 rows they are stick figures whose arms stand clear of the body.
    - Five poses at every slot: stand (unaware), two walk frames (alerted, by stride), attack and pain. Every pose of a slot has the same cells and the same letter cell, and the bodies use only the ink band (R3).
    - A creature's slot changes only on a size epoch (a tick t with t mod 20 < 2, at most 3 a second for the whole frame), past a hysteresis band, so sizes never pop in place. A size can lag the projection by up to 20 ticks.
  - **Alert state.** Unaware creatures show lowercase; alerted ones show uppercase plus a brightness step that survives monochrome mode. The step is measured against the same creature's unaware level under the same light. Close-up art shows the alert state too. While a hit's moment lasts (R9), the hurt tint replaces the step; the case and the pain pose keep the alert state readable (*revised before Stage 2, on 2026-11-24, at the user's request*).
  - **Outline.** A one-cell blank (dark) outline separates every creature from the *scenery only*. An outline never overwrites another actor's cell, and no outline is drawn between creatures that touch.
  - **Crowds.** In a crowd of 6 or more, every identity letter stays individually visible. When distant creatures would share one cell, the extra letters spread to the nearest free cells, at most one cell away. Only when no free cell exists does the nearer creature win.
  - **Glitch look.** In the grim tone, creatures look jagged and glitched: menacing, not cute. The renderer applies the glitch effect to every creature; authored art may add more. It stays in Stage 2 (the art arrived before it, at the user's request, on 2026-11-24).
- **R4a. What the identity work (#2) must supply per species.**
  - An identity letter from the allowed set.
  - A threat color family from the reserved set.
  - Close-up art at the size slots, in unaware and alerted variants, with attack and pain frames.
    - *Revised before Stage 2, on 2026-11-24, at the user's request:* in the format of `src/core/art/creatures/`. Per slot (2, 3, 5, 8, 12 and 16 rows), one string holds the five poses (stand, walkA, walkB, attack, pain), every pose on the same cells, with the identity letter on one cell in the top row's centre column and every other cell in the ink band (R3). The unaware and alerted variants are that one frame set, drawn in the unaware or alerted shade and case. The two stand-in species' art is original, traced from no game's sprites.

  Death debris needs no art: the renderer turns the creature's glyphs into punctuation debris (R9).
- **R5. Actors always win their cells.**
  - Any creature, projectile or pickup that is *not hidden by nearer architecture* claims the cells it covers, so nothing shows through walls. The only exceptions are an unaware creature or a distant pickup that R8's darkness rule hides.
  - A creature's footprint is its letter cell when small, or its art cells when large.
    - *Revised before Stage 2, on 2026-11-24, at the user's request:* an art cell is drawn unless nearer architecture hides every one of its samples. The letter sits in the art's letter cell; where that cell is hidden or off screen, it goes in the nearest visible cell of the art or of the creature's projected footprint, so a creature with any part in view keeps its letter.
    - A killed creature held for its dying moment (R9) is drawn behind every live creature: a live letter, a warning or a projectile always wins a cell from it, and a live body wins where it is nearer.
  - Anything smaller than a cell still claims at least one cell, so a distant enemy never blinks out between columns or dissolves into a wall texture.
  - **Two exceptions** (the second *revised before Stage 2, on 2026-11-28, at the user's request*; until then the aim mark's was the one exception):
    - **The aim mark beats creature art bodies** (*revised before Stage 2, on 2026-11-23*; the user asked for the aim mark to be always on the screen). The mark's two cells sit either side of the aim cells, never on them. A creature body passing behind them would otherwise hide both on many frames, so the mark wins over the body there. Every other actor cell still wins over the mark: a creature's identity letter, a warning, a projectile head or trail, the lock-on marker and a pickup. The aim cells stay free, so a creature at the aim point stays readable. The weapon art and the shot traces get no exception: every actor, creature bodies included, wins over them.
    - **The map covers its square** (R25; *revised before Stage 2, on 2026-11-28, at the user's request*: the map in the view's lower-right corner). Inside the map's square the map wins over every actor and the overlay, but where the 3D view's cell is a hitscan warning or a projectile head: those show through, the threats that need a reaction, which the map does not show. A creature or a pickup behind the map shows on it as its dot or mark, if its room is drawn.
- **R5a. Draw priority.** When several things want the same cell, the earlier one in this list wins:
  1. Hitscan warning cells
  2. Projectile heads
  3. Creature identity letters (nearer over farther)
  4. Projectile trails
  5. The lock-on marker
  6. Creature art bodies
  7. Pickups
  8. First-person weapon art, the aim mark and shot traces (the overlay: the mark over the shots; a shot covers the weapon art only at a rifle trace's muzzle cell) (revised before Stage 2)
  9. Creature outlines
  10. Debris
  11. Splatter and surfaces

  Projectiles, letters and pickups therefore always show through the weapon art, the aim mark and the shot traces. One exception to the order, R5's first: the aim mark (8) also wins over creature art bodies (6). Bodies still show through the weapon art and the shot traces (revised before Stage 2). The map (R25), R5's second exception, is no entry in this list: it is drawn over the whole composite in its square, but for warnings (1) and projectile heads (2), which show through it (revised before Stage 2, on 2026-11-28, at the user's request).
- **R6. Readable combat events.**
  - **Hitscan warnings.** An instant-hit attacker warns about 250 ms before firing. Only its identity letter cell inverts (reverse video), never its whole close-up art, and that cell is the brightest on screen in both color and monochrome. Simultaneous warnings are capped in number and area to respect R14. No hitscan attack ever lands without its warning: an attacker that would exceed the cap waits to fire until a warning slot frees. Warnings from off-screen attackers belong to #4's bearing ring.
    - *Revised before Stage 2, on 2026-11-24, at the user's request:* while its creature is hit (R9), a warning keeps its reverse video and its ink turns brick red, the hurt family's shade 1 (a darker grey in monochrome), so a hit on a far warning gunner shows too. The cell stays the brightest on screen.
  - **Projectiles** show their reserved head glyph and a direction trail (R3), always at full brightness, so they can be seen and dodged.
- **R7. Interactive architecture stands out.** Doors, switches, lifts and locked doors can be told apart from plain walls by their reserved patterns. A locked door shows which key it needs by glyph pattern as well as by color. Key colors are never creature threat colors.
  - *Revised before Stage 2, on 2026-11-28, at the user's request: in Stage 1 now, with the look below* (it was Stage 2's, and until then the 3D view showed no door, switch or lift apart from its wall). The user asked (2026-11-25, verbatim): "I cannot find the door that the key opens. The doors should be clearly distinguishable on the wall. It should be also distinguishable on the map." Shown a preview with its readings (every door, plain or locked, told from the plain wall at a glance, near and far, lit and dark, shut, opening or open, in colour, in monochrome and in the colour-vision modes, never by colour alone; a locked door showing which key opens it with the same symbol as that key's pickup, `{!}` and `!`, `{?}` and `?`, `{&}` and `&`, and the key's colour; on the map, doors drawn distinct from walls and a locked door with its key's symbol) and six choices, each with a recommendation, the user answered "ok" (2026-11-26), taking every recommendation:
    - a framed door: the door's own sign fills the door's own size, with door-brown brackets on the wall either side and a lintel above where the room is taller than the door (R1); declined: the sign alone, with no frame, and the sign over the door's whole wall face, floor to ceiling;
    - a door darkens with the room like the wall, a locked door's sign keeping its key's colour (R8); declined: self-lit doors, one brightness near and far, lit and dark;
    - nothing changes once a key is held: a locked door always shows its key's symbol and colour; declined: the doors the held keys open blinking slowly, and a `KEYS ! ?` readout of the keys held;
    - on the map, the marks as the map drew them (R25); declined: an open door keeping its two bars there;
    - switches and lifts come along now, `^` and `~`; declined: doors only, with switches and lifts left for Stage 2;
    - a door with no wall beside it in its own plane, such as one that fills a passage, gets no brackets, for now, and open it is a plain gap (R1), while door rules for generated levels (#7), such as one that every door has wall beside it, are left for later; declined: a door-brown threshold on an open door's floor.
  - **The look**, drawn over the typeset frame by a page-only pass, `src/core/render/door-look.ts`, from the same cast (the size-gated library is never handed a door's open height, so it bundles none of it: R21):
    - **A door's leaf**, the part below its open height (the pristine level's ceiling over the door cell), is a field of its reserved sign: `=` in door brown on a plain door; on a locked door its key's sign, `!`, `?` or `&`, the symbol its key pickup shows in braces, in its key's colour. A cell takes the sign when half or more of its samples are on the door and its leaf samples are at least its header samples.
    - **The frame** (R1): `[` and `]` on the wall beside the door, in its plane, where the door's face on that side is in view, from 4 columns up; and the lintel `_` on the lowest row of the header, the wall over the door, where the room is taller than the door. A post's column draws no sign and no lintel. Never a key colour.
    - **Opening and open:** the leaf rises out of the view from the floor up, the posts and the lintel stay, and open they frame the gap, the far side showing through. Where the door's top splits a cell row 2 to 2, the lintel drops one row as the door finishes opening, once the leaf has left that row (*revised before Stage 2, on 2026-12-03, at the user's request*; pinned at 8.3 cells by `tests/render/door-look.test.ts`). Nothing is remembered between frames, so a door mid-opening leaves no residue.
    - **Far**, where a door spans under 4 columns, it has no posts: it is its sign, under its lintel where the room is taller.
    - **Switches and lifts:** a switch's face is a field of `^` in tech, a lift's riser and top a field of `~` in metal, each with no frame (each of R7's roles a muted family of its own: doors wood). A lift's top is a floor span of its own, never merged with the floor around it.
    - **Actors and the overlay win:** the pass rewrites only cells still drawn as architecture, so a creature, its outline, a projectile or a pickup in front of a door keeps its cells, and the overlay composites over a door as over a wall.
    - Every door distinction is carried by shape (R11), every door cell is under the flash step as drawn (R14), and no render option changes the look, the palette row aside.
  - **On the map** (R25), a shut door is a door-brown block, a shut locked door its key's sign in its key's colour between two door-brown bars, and an open door a gap, in the colours of the wall's doors.
- **R8. Light shapes the glyphs.**
  - Darker areas use sparser, dimmer glyphs, and distance fades to darkness.
  - Dynamic lights such as muzzle flashes and flickering lamps visibly change the glyphs and brightness of *surfaces*. They never change a creature's threat color, a projectile, a pickup or a warning cell.
  - **Visibility rule (user decision):**
    - A creature that is alerted or attacking is always visible in line of sight, at least as a dim letter, at any distance.
    - An unaware creature in total darkness may be hidden beyond a close range tuned in playtests; that is the ambush tension.
    - Projectiles are always self-lit.
    - Pickups keep a dim floor within the same close range. Beyond it, in total darkness, they may be hidden.
  - **Doors and light** (*revised before Stage 2, on 2026-11-28, at the user's request*; R7): a locked door's sign is drawn at its key's one flash-safe entry in every light (its pickup's colour family); door frames and plain doors follow scene light, and so do switches and lifts, taking the shade whose glyph is nearest the wall's tone glyph, so they dim and fade with their wall and differ from it by shape; in total darkness a door is blank like its wall.
- **R9. Grim, visceral feedback.**
  - Scenes are dark with harsh light.
  - **Splatter.** Hits leave red glyph splatter on surfaces, in the dedicated splatter shade. It is capped at a few cells per hit and fades or is capped per surface.
  - **Debris.** Kills burst the creature into punctuation debris that lasts well under a second.
  - Debris and splatter never use a reserved class (R3), even in monochrome, and never overwrite actor cells (R5a).
  - **Weapon art.** The first-person weapon is hand-authored ASCII art at the bottom of the view, with recoil and muzzle-flash frames.
    - It takes at most about a third of the 3D view's rows (4 rows on a grid of 9 to 11 rows) and about 40% of its columns in every orientation. *Revised before Stage 2, on 2026-11-23:* this was about 20% of the rows, and the user asked for the chosen weapon to be visible on the screen, as in the classic 1990s shooters. On a grid of 9 to 11 rows the 4-row art takes 36–44% of the rows; a grid under 9 rows has no room for it below the aim mark, so it shows none.
    - It is authored in four fixed sizes, never stretched: 12, 8, 6 and 4 rows tall, the largest that fits the grid (revised before Stage 2: this was one portrait and one landscape/desktop size).
    - It is on screen for the whole session, while playing, paused or behind the start and pause dialog, alive or dead (revised before Stage 2); after a death, frozen at the last pose behind the `You died` card (*revised before Stage 2, on 2026-12-03, at the user's request*).
    - It never covers the center of the view or the lock-on target.
    - A setting lets players lower or hide it.

    The art, its four sizes and its recoil arrived before Stage 2, at the user's request. The muzzle-flash frames, the lowering for the lock-on target and the setting are still Stage 2's.
    - *Revised before Stage 2, on 2026-11-26, at the user's request:* a third weapon, the fist ("a melee attack (use a fist, moving during a strike)"), with its own art: original knuckles over a seamed sleeve, at the four sizes, inside the guns' size boxes. A strike moves the whole art inside its fixed footprint, blow first: at full height for 8 ticks, then a recoil 2 rows down for 4, then at rest 1 row down. The player walks and turns through every strike. A gun with no round is drawn whole, as with rounds, so the chosen weapon stays on screen as above.
  - Its muzzle flash lights the scene (R8) within the flash limits (R14). The fist has no muzzle light.
  - **Kills leave ammo** (*revised before Stage 2, on 2026-11-26, at the user's request*: "have killed monsters drop some"). Every creature that dies leaves 10 rounds where it fell, whoever killed it, drawn as an ammo pickup (`{=}` near, `$` far, R3) and taken as one; it never expires (*revised before Stage 2, on 2026-12-03, at the user's request*: this went on "and a shut door holds one in its cell until it opens"; a door, once opened, now stays open, R24, so no door shuts over a drop).
  - **The aim mark** (*revised before Stage 2, on 2026-11-23, at the user's request*). Two cells either side of the view's center, never on it, mark where every shot goes. It is always on screen: while playing, paused or behind the dialog, alive or dead; after a death, frozen at the last pose behind the `You died` card (*revised before Stage 2, on 2026-12-03, at the user's request*). It wins over creature art bodies (R5's first exception; the map is its second, *revised before Stage 2, on 2026-11-28, at the user's request*: R25).
  - **Shot traces** (*revised before Stage 2, on 2026-11-23, at the user's request*). Every player shot shows a trace from the weapon's muzzle to where the shot went: the creature hit, the first wall, or a fade at the view range. A launcher shell shows a streak from the muzzle on every frame of its flight. Each hit, wall shot and shell burst leaves a small impact mark for a moment, even after a kill. Traces are anchored in the world, stay below the flash threshold as drawn, and are the same under every render option.
  - **The red hit** (*revised before Stage 2, on 2026-11-24, at the user's request*: "When a monster is hit by a player's shot, it should turn red for a moment").
    - A creature hit by the player's shot turns red for 12 ticks (0.2 s) from the hit. Every cell of it, its letter included, takes the hurt tint, a coral red (#ff9181; a grey in monochrome, R11), whatever its light, so no light step moves a tinted cell (R14). Held fire hits every 6 ticks, so a creature under fire stays red with no gap.
    - It shows its pain pose meanwhile, unless it is attacking: a hit never cancels a wind-up, and the attack pose is the only cue of a coming spit. An unaware creature that is hit shows alerted at once.
    - A far creature drawn as its letter alone turns its letter red, and a hit warning's ink turns red (R6).
    - **The dying hold.** A killed creature stays where it fell, uppercase, in its pain pose and the tint, on every frame before the first multiple of 20 ticks at or after 12 ticks from the kill: 12 to 31 ticks (0.2 to 0.5 s), so a launcher kill shows red too. It vanishes on a size epoch (R4) and is drawn behind every live creature (R5). Stage 2's debris (below) is still to come.
    - Both hit cues are the same under every render option (R14).

### Color

- **R10. Meaning-coded palette on black.**
  - About 16 hue families, each with a few brightness levels used by lighting (R8). There are muted families for architecture, hot reserved families for creatures, and distinct reserved families for pickups, projectiles, the lock-on marker, key colors and splatter.
    - *Revised before Stage 2, on 2026-11-24, at the user's request:* the third creature family, which no species used, is now the hurt family of the hit cues (R3's table). The 64-entry palette is full, so a third species needs a palette decision first: growing it means a 128-entry palette texture, a contract change. Hurt's reds are never saturated, as splatter's are not (R14).
  - A dimmed creature stays in its threat family and never shares a level with an architecture color.
  - Only the character is colored, always on black. The only background colors are the reverse-video warnings (R6) and, since before Stage 2 (revised on 2026-11-24, at the user's request), the frame border's dark red (R15), drawn only on black pixels at the grid's edge and in the letterbox, never under a glyph.
  - **The map's strokes** (R25; *revised before Stage 2, on 2026-11-28, at the user's request*): the map in the view's lower-right corner is drawn in palette colours on black too, through the frame's palette row like every cell, but its lines and marks belong to no glyph: they are pixels of the font's grid, outside the cells, as the frame border's are. Its square is black, and the border's band reddens its black edge pixels on a hit as it does elsewhere.
- **R11. Monochrome mode.**
  - With color turned off, the game stays fully playable: one hue (light grey by default) with a few brightness levels.
  - Meaning is carried by glyph class (R3), never by brightness alone.
  - *Revised before Stage 2, on 2026-11-24, at the user's request:* a hit (R9) shows in monochrome as the creature dimming to the tint's grey plus its pain pose, and a hit warning's ink turns a darker grey (R6). The exceptions to "never by brightness alone" are exactly two, each accepted by the user: a far creature drawn as its letter alone shows a hit as its letter dimming plus the shot's impact mark beside it for the first 8 of the hit's 12 ticks, so its last 4 ticks are brightness alone; and (*revised before Stage 2, on 2026-11-26, at the user's request*, the user's answer of 2026-11-25) a creature drawn as art that is hit while it attacks keeps its attack pose, since a hit never cancels a wind-up (R9), so it too shows the hit as a dimming plus the shot's impact mark for the first 8 of its 12 ticks, and by brightness alone for the last 4. The frame border (R15) is a grey band.
  - **The map's marks** (R25; *revised before Stage 2, on 2026-11-28, at the user's request*) carry every meaning by shape: an enemy, each pickup kind, each key, a wall, a shut door, a locked door, and the player. Key colours, and the enemies' species colours, add to the shapes. A key and its own locked door share the key's sign and colour and differ by the door's two bars. Where two marks meet, the later one clips the earlier in R25's order, a shut locked door over the pickup in the closet behind it. One exception, the user's (2026-11-25), and on the map only: a gunner's dot and a spitter's differ by colour alone, so in monochrome, and under the tritan simulation without the tritan threat preset, both are one dot, "an enemy"; the 3D view tells the two apart by shape. It is no exception to "never by brightness alone", whose two exceptions above stay the only ones.
  - **The doors** (R7; *revised before Stage 2, on 2026-11-28, at the user's request*): every door distinction is carried by shape, a door against its wall (its sign and its frame, glyphs no wall draws), one locked door against another (their signs), a switch and a lift (their signs), and a door opening or open (its frame and the gap); a key's colour only adds to its sign. No exception is added for them.
  - The typesetter exposes monochrome as a render option; the toggle lives in #4's settings menu.

### Motion and comfort

- **R12. Turning doesn't shimmer.**
  - During a pure turn, the scenery scrolls sideways as whole, unchanged glyphs; only the columns entering at the edges are new.
  - Cells whose inputs change for other reasons (dynamic light, animation, damping) may change, but turning itself never changes them.
  - Between whole-column steps the view glides with sub-cell motion, so turning never looks steppy.
  - There is no free vertical look; vertical aim is automatic, as is conventional in the genre. If vertical look is added later, it must shift whole rows the same way.
  - **The 3D view's rule** (*revised before Stage 2, on 2026-11-28, at the user's request*). R12 and R13 bind the 3D view. The map in its lower-right corner (R25) is heading-up, as the user asked, so it turns and slides on every tick of a turn or a step, by design.
- **R13. Moving and strafing keep shimmer low.**
  - Surface textures move with their surfaces.
  - Flicker damping applies only to surfaces and never delays creatures, projectiles or pickups.
  - The game has head-bob, weapon sway and screen shake, arriving in Stage 3. They move the finished grid or the weapon art as a whole. They never re-sample the 3D scene and never shift actors relative to scenery. They never move the map (R25; revised before Stage 2, on 2026-11-28, at the user's request), whose own turning and sliding are R25's.
- **R14. Flash safety and comfort.**
  - **Default flash limits.** In every mode, including the default, all flashes stay within the WCAG 2.3.1 general and red flash thresholds.
    - Scene-lighting flashes are limited to at most 3 per second over large areas, whatever the weapon's fire rate.
    - Hitscan warnings are capped in number and area (R6).
    - **The map** (R25; *revised before Stage 2, on 2026-11-28, at the user's request*) is flash-safe by construction, in the flash check's own cell model, where a cell's luminance is the mean of its 6 × 12 font pixels: each changing pixel weighs its colour's luminance in the brightest palette row a frame can use, and after it is drawn a cap takes a map cell's walls and doors, then its marks' pixels, until its weights are under the flash step, so no cell of the map can flash at any rate, on any level, crowd or display. Its square is fixed per layout, so no cell switches between the map and a lit surface. The flash check composites it as drawn, and a cell under it keeps the identity of the 3D view's cell under it, so a warning or a creature under the map counts as it does anywhere. Measured, every gate verdict is as without the map.
  - **Reduced-flash** also removes the remaining full-view flashes and dims muzzle lighting.
    - *Revised before Stage 2, on 2026-11-24, at the user's request* (this read "the remaining full-view flashes, such as damage flashes"): it keeps both hit cues, the red hit (R9) and the red frame border (R15), because neither is a flash. In every palette row the tint moves no creature cell by the flash step from the creature's own shades, and the border lifts only black pixels, to under the flash step; nor is the border full-view.
  - **Reduced-motion** turns off head-bob and screen shake.
  - The typesetter exposes these as render options; the toggles live in #4's settings menu.

### Grid and display

- **R15. Readable glyph size.**
  - Characters stay legible as characters. The 3D view targets about 50–75 columns in phone portrait, and about 100–160 in landscape and on desktop. Larger screens get larger glyphs, not more columns.
  - **When the rules collide:** glyph crispness (integer scaling) is never traded away. When no integer scale lands inside the target range, the view uses the scale that comes closest and centers the grid with black margins.
  - **The margins turn red for a moment when the player is hit** (*revised before Stage 2, on 2026-11-24, at the user's request*: "When a player is hit, the border of the frame should turn red for a moment").
    - For 16 ticks (0.27 s) after any hit that lands on the player, immortal mode's included (the hit lands; only the damage is skipped), every black pixel of the letterbox margins and of the grid's outer 3 font pixels turns dark red, #813939 (the hurt family's shade 0; a grey in monochrome). A new hit restarts it.
    - Glyphs and reverse-video grounds are never covered, so the band is 3 to 4.6 CSS pixels wide on the reference phones, plus the margins on its side. It is never a flash (R14), is not in the copied text (R18), and needs no rate limit.
    - Whether players notice it is a playtest bar (Success Criteria). If a phone fails it, the band widens to 6 font pixels, at no flash cost; only if a phone fails again does a brighter band, safe by area instead of per pixel, go back to the user.
  - Planning may choose the font cell size to hit the ranges on the reference devices.
- **R16. Both orientations and resizes.** The look holds in portrait and landscape and through resizes, including iOS toolbars appearing and disappearing, without blurring or breaking the rules above. The phone-mode work (#4) owns the per-orientation layout and field of view.
- **R17. GPU canvas display.** The live view is drawn on a canvas from the character grid, with crisp, pixel-exact glyphs at the device's pixel ratio. Since before Stage 2 the canvas also draws two things outside the cells, on the font's own pixel grid: the frame border's band (R15) and the map in the lower-right corner (R25; revised before Stage 2, on 2026-11-28, at the user's request).
- **R18. Copy as text.**
  - **Contents.** The current 3D view, including the weapon art, the aim mark and the shot traces and impact marks (R9), but not the HUD, the touch deck, the key legend, the `IMMORTAL` label and its stats, the kill counter, the out-of-ammo signal or the map in the lower-right corner (R22, R25; all revised before Stage 2, the stats, the counter and the signal on 2026-11-26 and the map on 2026-11-28, at the user's request), as plain ASCII. The map is drawn over the cells, as the frame border is, so in its corner the copy holds the 3D view's cells under it.
  - **Format.**
    - Rows of equal width, separated by newlines, built from the whole logical columns (the sub-cell pan is ignored).
    - Copied frames never rely on trailing spaces.
    - Color and reverse video are dropped.
  - **Trigger.** On every device, from the pause screen (the button belongs to #4's UI). On desktop, a keyboard shortcut also copies instantly, at any moment, even while R22's start and pause dialog is up: it copies the frame behind the dialog (revised before Stage 2).
- **R19. One embedded bitmap font.** Glyph shapes come from a single bundled bitmap font, identical on every device. It is original or under a verified public-domain or permissive license. No font downloads and no system fonts.

### Performance and weight

- **R20. Frame rate.**
  - **Reference phones:** iPhone 11 or SE 2020, and a Pixel 4a or Galaxy A51-class Android, in both orientations. At least 95% of frames take 16.7 ms or less.
  - **Floor device:** a ~2018–19 budget Android, such as a Moto G7 Play or Galaxy A10 class phone (the exact device is confirmed during planning). At least 99% of frames take 33.3 ms or less.
  - **Test conditions:** 10 minutes, including once the phone heats up, with power-saving modes off. The stress scene is about 12 visible enemies, 20 projectiles and 4 dynamic lights; planning may adjust the counts.
  - **Under load,** detail drops in this order:
    1. Surface textures beyond a set distance.
    2. The caster's view distance, cut from 40 to 28 cells. Far walls still block line of sight, and alerted creatures stay visible (R5, R8). *Added during planning on 2026-11-16 and confirmed by the user.*
    3. Detail in dynamic-light glyph changes.

    R3–R6, R12 and the column count never drop.
- **R21. Weight.** The typesetter, its font, the glyph textures and the weapon art add no asset files. Together they add at most about 20 KB gzipped, enforced by #6's size gate. That figure is provisional; #6 sets the final budget.

### Delivery

- **R22. Staged delivery with a phone gate.** The three stages below each have their own scope and checks.

  | Stage | Requirements | Stage-specific check |
  |---|---|---|
  | **1. Readable at speed** | R2, R3, R4 (identity letters, alert states, outline, crowds; and, revised before Stage 2 on 2026-11-24 at the user's request, the art at its six size slots with its walk, attack and pain frames), R5, R5a, R6, R8 (lighting, the visibility rule, and dynamic lights: flickering lamps plus muzzle lighting from the player's weapon), R9 (the weapon art in its four sizes with its recoil, the aim mark and the shot traces; revised before Stage 2, at the user's request: Stage 1 first had a placeholder weapon with no art; and the red hit and the dying hold, revised before Stage 2 on 2026-11-24; and the fist's art and strike and the kills' ammo, revised before Stage 2 on 2026-11-26 at the user's request), R10, R11, R12, R14 (default flash limits), R15–R17 (with R15's red margins on a player hit, revised before Stage 2 on 2026-11-24), R18 (desktop shortcut), R19, R20, R21; R25, the map (revised before Stage 2, on 2026-11-28, at the user's request); R7 with R1's door frames (revised before Stage 2, on 2026-11-28, at the user's request: they were Stage 2's) | Turning, hitscan-warning and copy-as-text checks (Success Criteria) |
  | **2. Structure and feedback** | R1 edges (but the door frames, which moved to Stage 1 before Stage 2, on 2026-11-28, at the user's request, with R7); R4 (the glitch effect; revised before Stage 2, on 2026-11-24, at the user's request: the size slots and the close-up art moved to Stage 1); R9 (the rest: splatter, debris, the weapon's muzzle-flash frames, its lowering for the lock-on target, the lower or hide setting); R14 (reduced-flash setting) | Weapon art stays within its R9 row and column budget in both orientations and never covers the center or the lock-on target; Look check for edges |
  | **3. Texture and calm** | R1 surface, floor and ceiling textures; R13 (including head-bob, sway and shake); R14 (reduced-motion setting) | Circle-strafe check; Look check for textures |

  - **Exit gate:** a stage is done only when all of these hold.
    - R20 holds on the reference phones and the floor device.
    - R21 holds: #6's size gate passes.
    - The threat-readability playtest passes in both color and monochrome.
    - The flash-safety check passes.
    - The stage-specific check in the table passes.
    - Nothing regresses against earlier stages' checks.
  - **Stand-ins until other work delivers:**
    - Placeholder creatures, from the R24 inventory: single letters at first, and since before Stage 2 (revised on 2026-11-24, at the user's request) two stand-in species drawn in original art at R4's size slots.
    - One hand-written #5 test level.
    - A provisional field of view per orientation, set by this work and replaced by #4's.
    - A 3D view with no HUD or touch deck until #4 lands. It fills the screen above the key legend strip.
    - **Keyboard only, on every device,** until #4's controls land. There is no mouse, touch or gamepad input, and the cursor is never captured or hidden. A phone needs a paired hardware keyboard to play. W/Up forward, S/Down back, A/D strafe, Left/Right turn; either Shift held turns and strafes at the full rates (*revised before Stage 2, on 2026-11-26, at the user's request*). Without Shift a turn starts fine and speeds up to a third of the full rate, and the strafe is half; W, S, Up and Down never change. Esc pauses with or without Shift: during play the page takes Shift+Esc as its pause key, so a browser's own Shift+Esc is expected not to run from a focused game page, as the device matrix is to record. The legend and the dialog list `Shift fast`, and the start dialog says to hold Shift.
    - **A key legend:** every action's keys, on screen for the whole session in a strip below the 3D view, never inside it.
    - **A start and pause dialog.** The page opens on it with a Start button, and nothing runs until Start, so the player can prepare. While playing, Esc (or leaving the page) pauses and reopens it with a Resume button. It lists the keys too. When the player dies it opens at once as `You died` (*revised before Stage 2, on 2026-12-03, at the user's request*), over the frame of the death, with `Your health ran out. Play again starts the level over.` and a Play again button, taken by Enter or a click. Space (the fire key) and Esc do nothing there. Play again starts a new game session in the page: the level from its start, every door shut and every key back on the floor, keeping the layout and the options.
    - **Immortal mode,** toggled by Shift+I while playing: while it is on, nothing changes the player's health or armor. A hit lands, is counted and turns the frame's border red, but lowers neither, so the player cannot die; health and armor pickups stay where they are, as a health pickup does at full health and an armor pickup at full armor, and are still there when the mode goes off. So the player leaves the mode with the health and armor it entered with. It is off at every start, listed in the key legend and the dialog, and while it is on an `IMMORTAL` label shows at the top right of the 3D view, with the hits taken since the switch-on and the health those hits would have left from the switch-on's health, below 0 too (page text outside the frame, read on demand; each switch is announced to screen readers). (*Revised before Stage 2, on 2026-11-26, at the user's request*: this read "no hit lowers health or armor", and the label showed `IMMORTAL` alone.)
    - **A kill counter and an out-of-ammo signal** (*revised before Stage 2, on 2026-11-26, at the user's request*), page text over the 3D view's bottom left in every build, outside its cells (R3, R18), as `IMMORTAL` is, until #4's HUD: `KILLS n` at the bottom left from the start, and from 0 again after Play again (*revised before Stage 2, on 2026-12-03, at the user's request*), never announced; and stacked above it, left-aligned with it, bold white on black (*revised before Stage 2, on 2026-11-28, at the user's request*: the signal was at the bottom right, the corner the map, R25, now holds), `LOW AMMO` / `2 needs 5` at 1 to 5 rounds, and at 0 `OUT OF AMMO` / `+5 in Ns` (the refill's countdown) / `3 fist` (while a gun is in hand). The refill's 5 rounds turn OUT into LOW in place, so the box never blinks off with fire held; it hides at 6 rounds and at death. It is never red and never part of the frame border's cue, and it keeps clear of the view's centre, the aim mark, the weapon and the map (measured at every layout preset and on 9- and 10-row grids). A screen reader hears it at most once per kind in a dry spell (low, out, then "Ammo back."), never on a swap or a death. The legend and the dialog list `3 fist` beside `1/2 weapon`.
    - **A health counter** (*revised before Stage 2, on 2026-12-03, at the user's request*): `HP n AR n`, page text at the 3D view's top left in every build, outside its cells (R3, R18), as `KILLS n` is, until #4's HUD; 4 px down in production, and in dev and preview builds 24 px down, under the debug line. It shows the health falling before a death, `HP 0 AR 0` at it (never below 0, though the killing hit can take the health under), and what a pickup gave. While immortal mode is on it shows the real health and armor, which the mode keeps, so the `IMMORTAL` box's would-be `HP` is the other number. It is never red and never announced, and in production it keeps clear of the map, the weapon, the aim mark and the edge marks (measured at every layout preset and on 9- and 10-row grids; under the debug line it reaches at most 3 px into one edge-mark cell on the 9- and 10-row grids at scale 1).
    - **The map** in the 3D view's lower-right corner (R25; *revised before Stage 2, on 2026-11-28, at the user's request*), drawn over the view's cells in every build until #4's HUD, which owns the HUD and may replace it. It adds no key, legend entry or dialog line.

    *Revised before Stage 2, on 2026-11-23, at the user's request:* keyboard-only control that never hides the mouse, a legend of every action's keys for the whole session, and a start dialog with a Start button. Asked, the user chose the keyboard on every device, phones included, and Esc to pause; a follow-up put the keys on the dialog too. The keyboard replaces the debug touch scheme on phones (left-half drag to move and strafe, right-half drag to turn, tap to fire) and the paired gamepad. All three are Stage 1 stand-ins that #4's controls, HUD, menus and pause screen replace; so are the dialog's `You died` state and the `HP` counter (*revised before Stage 2, on 2026-12-03, at the user's request*). Until then the legend and the dialog are page text in the browser's monospace font, outside the 3D view, so R19's bitmap font does not cover them.

    *Revised again before Stage 2, on 2026-11-23, at the user's request:* immortal mode on Shift+I, in the legend and the dialog; the chosen weapon visible on the screen; the aim mark always on the screen as well as the weapon; and a trace every time the player shoots (R9). The weapon art, the aim mark and the traces are cells of the 3D view, so copy as text includes them (R18); the `IMMORTAL` label is page text, like the legend.

    *Revised a third time before Stage 2, on 2026-11-24, at the user's request:* "now I want monsters to have shapes with identifiable legs, heads, arms. When a monster is hit by a player's shot, it should turn red for a moment. When a player is hit, the border of the frame should turn red for a moment." So the creature art and its size slots arrived in Stage 1 (R3, R4, R4a, R5), with the red hit and the dying hold (R6, R9, R11) and the frame border's red moment (R10, R14, R15). The art is cells of the 3D view, so copy as text includes it; the border is drawn outside the cells, so it does not.

    *Revised a fourth time before Stage 2, on 2026-11-26, at the user's request.* Asked "how to recharge the weapon when the 0 ammo?" and offered fixes, the user answered: "give ammo its own look,  have killed monsters drop some, show a clear "out of ammo" signal"; then, told that at 0 ammo nothing can be killed: "switching to the rifle automatically when the launcher can't fire; add a slow ammo refill at 0 (add 5 ammo after 5 seconds of being out of ammo), and a melee attack (use a fist, moving during a strike)."; then: "Add a counter of monsters killed". No level was edited (the offer's "add more ammo to the level" was not taken). So ammo draws `{=}` (R3), kills leave 10 rounds (R9), a launcher that cannot fire (under 5 rounds) gives way to the rifle on the next tick and a press of 2 under 5 rounds is refused, 5 rounds arrive 5 s of sim time (300 ticks) after ammo first reads 0, again while dry, the fist is a third weapon on key 3 (R9, R24), and the counter and the signal are page text (above). Shown a preview, the user answered "ok" to every recommendation in it (2026-11-24): ammo's `{=}`, with `{:}` as its one-constant fallback should the playtest's trial of `{=}` against `{+}` fail; at 0 ammo the gun stays in hand, whole, and the signal names the fist and the countdown; 10 rounds a kill; the fist's 20-tick period, 10 damage, 1-cell reach and instant blow, judged by the playtest; the signal's words; `1/2 weapon` and `3 fist`; the plain count, `KILLS n`; the fist resting one row low with a one-cell dark rim above its knuckles; and, if a measured page would cross its limit, the provisional page limit raised to 61.5 KB with the 16-row creatures kept. Health and armor still look alike, and an always-on ammo count was not asked for: both are offered separately.

    *Revised a fifth time before Stage 2, on 2026-11-26, at the user's request:* "in immortal mode the alternative stats should be shown with number of hits taken and health going negative accordingly. This should be alternative info appearing where the indicator of immortal mode is shown, not shown in the normal mode. The normal stats should work the usual way." Told the readings, the user corrected one: "Normal stats health should not change in the immortal mode. So if the player changes back to mortal, they have the health where they left it when changing to immortal." So the real health is frozen while the mode is on, and health pickups stay on the floor then (they used to raise it); the reading where health drops in the mode but stops at 0 was rejected. Offered two choices with recommendations, the user answered "I accept your recommendations on this.": armor follows the same rule, its pickups staying on the floor too, so the player leaves the mode with exactly the health and armor they entered with; and the box's health counts only the hits, the health at the switch-on less what the hits would have taken, armor absorbing its usual share while the would-be armor lasts, with no pickup moving it. Shown a preview, the user answered "ok" (2026-11-25): the words `HITS n` and `HP n`, with HP going below 0; no line for the would-be armor; and a box left-aligned that widens to the left as the numbers grow. Ammo, keys, weapons, kills, the drops and the refill work as in normal mode. The tests that pin it, each with its negative control: no hit lowers health or armor (`tests/sim/immortal.test.ts`: the gunner, the spit, the shell, through armor); health and armor packs stay and are taken after the switch-off, the switch-on tick leaving its packs, and ammo and keys still taken (the same file, with two walks over the packs); on every tick of every toggled stream, a tick that ends with the mode on changes neither health nor armor and takes no health or armor pickup, and each switch-off starts with the switch-on's health and armor (the same file; added to this list on 2026-11-28); the hits land, count and turn the border red (`tests/sim/player-hits.test.ts`, `tests/session/hurt-border.test.ts`, `tests/e2e/hurt-border.e2e.test.ts`); and the stats (`tests/render/immortal-ledger.test.ts`, `tests/session/session.test.ts`, `tests/input/immortal.test.ts`, `tests/gl/immortal.browser.test.ts`, `tests/e2e/immortal.e2e.test.ts`, `prod.e2e.test.ts`, and their e2e mutants).

    *Revised a sixth time before Stage 2, on 2026-11-26, at the user's request:* "Turn and strafe should be done slower to be able to aim to the monsters far away, adding shift should allow to do it faster". Told the readings (without Shift, turning and strafing slower than before, the slow rates set by measurement so that a short tap can put the aim mark on a creature at the farthest distance a level allows; with either Shift key held, exactly the earlier 120°/s and 4.8 cells a second; Shift changing neither W/S nor Up/Down; Shift+I still the immortal toggle, Shift alone toggling nothing; the legend and the start dialog showing what Shift does), the user answered "ok". Declined with it: a fast speed quicker than the earlier one, and Shift as a run key. The design settled the rest, shown in a preview the user overrode nowhere: the slow turn's profile (4°/s for its first 8 ticks, a 24-tick ramp, then a 40°/s cruise), the half strafe, the words `Shift fast` and "Hold Shift to turn and strafe fast.", Esc pausing with Shift held, and releasing Shift mid-turn carrying on at the hold's own rate.

    *Revised a seventh time before Stage 2, on 2026-11-28, at the user's request:* a map of the level in the 3D view's lower-right corner, heading-up, showing the rooms within two doorways of the player's, its enemies as dots and its pickups and keys (R25, which holds the request and the user's answers). It is drawn over the cells, so copy as text leaves it out (R18), and to give it the corner the out-of-ammo signal moved to the bottom left, above the kill counter (above).

    *Revised an eighth time before Stage 2, on 2026-11-28, at the user's request:* the doors, locked doors, switches and lifts drawn apart from the wall in Stage 1, each locked door with its key's sign in its key's colour, the doors with their frames (R1, R3, R7, R8, R11; R7 holds the request and the user's answers), and the map's door marks kept as the map drew them (R25). They are cells of the 3D view, so copy as text includes them.

    *Revised a ninth time before Stage 2, on 2026-12-03, at the user's request.* The user asked, in two messages on 2026-11-27, the second settling the first (verbatim): "Make sure when the door is open and the player enter the room behind the door, the door never closes until the end of the game session. Currently it closes behind the player and needs to be opened with a key again." and "The door once opened by a player should never close. After opening the door the key should not be with the player anymore." The rule taken from them: a door the player opens, plain or locked, never closes again for the rest of the game session, whether or not the player goes through it, and the session ends only when the page reloads or closes (there was no restart then; since 2026-12-03, Play again after a death also starts a new one (*revised before Stage 2, on 2026-12-03, at the user's request*)); and opening a locked door uses up its key, so the player no longer holds it (R24). Shown a preview with that rule and one choice, what a second key of a kind already held does, a case only a future level can hold, the user answered "ok" (2026-11-27), taking its recommendation: the second key stays on the floor until the held one has been used, as a health pickup does at full health, and the player can take it then, so no key is lost and each key opens one door (declined: the keys counted, so the player carries both; and the second key taken and adding nothing, as before). The preview also showed what was settled without asking: a door opened through a switch stays open too, and the switch takes no key; lifts and switches work as before; creatures can follow the player through any door that has been opened, so the rooms behind doors are no refuge; production shows no held key, so a used-up key shows only in the dev and preview builds' debug line (`K-2-` becomes `K---`); and a reload, the dev server's included, or Play again (*revised before Stage 2, on 2026-12-03, at the user's request*) starts a new session, every door shut and every key back on the floor.

    *Revised a tenth time before Stage 2, on 2026-12-03, at the user's request.* The user relayed a friend's report (verbatim): "My friend says the game freezes at certain point: the enemies don't advance, the player doesn't move." The player had died, and nothing on screen said so: the sim ignores a dead player's keys, the creatures stop seeking a dead player, and the page showed no health and no death, so only a reload started over (an idle player at the level's start dies on tick 683, about 11.4 s in). Shown a preview with four choices, the user answered "ok" (2026-12-03), taking every recommendation: the card's words (`You died`; `Your health ran out. Play again starts the level over.`; the key list; `Press Enter, or click Play again.`; the button `Play again`), a third state of the start and pause dialog; Enter, NumpadEnter or a click plays again, and Space (the fire key, so a player firing as they die reads the card) and Esc do nothing on it; the `HP n AR n` counter, page text at the 3D view's top left in every build, styled as `KILLS n`, never below 0, frozen while immortal mode is on, written only when it changes and never announced; and Play again starts a new game session in the same page, at once and with no start dialog, keeping the layout, the render options and the degrade step (declined: other words, Space as well, a low-health warning or no counter, and a reload). The preview also showed what was settled without asking: the card opens on the frame of the death, with no delay, over that frame dimmed (the border still lit from the killing hit, the aim mark, the rifle at rest, the map at the last pose); it opens on the page's own loop only, never under an agent's lockstep clock (production has none); Play again shuts every door and puts every key back, as a reload does; a key held through the death must be pressed again; with immortal mode on the counter keeps the frozen real health while the `IMMORTAL` box keeps its would-be `HP`; in dev and preview builds the counter sits under the debug line, and with `?record=1` Play again reloads the page, since a recording is one game; and with `?perf=1` a death, a pause, voids the run.
- **R23. Tuned by playing.**
  - Look and shimmer are judged on real devices.
  - The core's golden text frames (#3) are re-baselined when a stage lands, and guard against regressions from then on.
  - No dedicated tuning tool is built.
- **R24. Placeholder content inventory.** The typesetter is built and tested against:
  - 2 creature species: one hitscan, one projectile.
  - 3 weapons: one rapid-fire hitscan, one projectile, and (*revised before Stage 2, on 2026-11-26, at the user's request*) a fist, the melee weapon, which needs no ammo. The guns share one ammo pool. A launcher that cannot fire, under its 5 rounds, gives way to the rifle on its own; a slow refill gives 5 rounds 5 seconds after ammo first reads 0, again while dry.
  - 3 pickup kinds: health, ammo, armor. Since before Stage 2 (*revised before Stage 2, on 2026-11-26, at the user's request*) every killed creature also drops 10 rounds of ammo where it fell.
  - Doors, switches and lifts. A door, once opened, stays open for the rest of the session, while a lift still cycles (*revised before Stage 2, on 2026-12-03, at the user's request*; R22's ninth revision).
  - 3 key colors and their locked doors. Opening a locked door uses up its key, and a second key of a kind already held waits on the floor until the held one has been used (*revised before Stage 2, on 2026-12-03, at the user's request*).

  Later work adds more.

### The map (revised before Stage 2)

- **R25. The map** (*revised before Stage 2, on 2026-11-28, at the user's request*). A small map of the level in the 3D view's lower-right corner, heading-up, of the player's room and the rooms within two doorways of it.
  - **Where.** A square of 2h columns by h rows flush with the grid's lower-right corner, h being 30% of the rows, at least 3 and at most 12. It lies below the debug edge marks' rows, which straddle the aim mark's row, and a column right of the widest weapon at its size, so it never covers the aim mark, the weapon, the fist or an edge mark, and it meets no page label: the out-of-ammo signal moved to the bottom left for it (R22), and `IMMORTAL` is at the top right. It is 96 to 132 CSS px across on the reference phones (on an upright phone it takes all the room beside the weapon), 216 to 384 on the desktops (288 at 1920×1080), and 72 on the 9- and 10-row grids at scale 2 (36 at scale 1). There is no map where there is no weapon (under 9 rows, or under 40 columns, where `#hint` shows) and none in the dev bakeoff.
  - **Heading-up, in a disc.** The player is a white arrowhead fixed at the map's centre, pointing the way the player faces, up; the rooms turn and slide under it. They are clipped to a disc inside the frame border's band (R15), with a dim, static rim, and the rest of the square is black. **The scale** is 3 font px a world cell, so the disc's radius is 10.7 to 22.7 cells by the map's size (14.7 at 1920×1080, 16.7 on most upright phones); a map under 6 rows, on a grid under 20 rows, takes 2 font px a cell (7 cells on the 9- and 10-row grids' 3-row maps).
  - **Rooms, worked out from the walls**, since the levels mark none. A free cell inside a fully free 3×3 block is a room's core, and touching cores are one room. Every other free cell is a passage: a passage at most 3 cells long that touches two rooms or more is a gap, a doorway; one that touches one room is a nook of that room (a niche or an alcove); any other is a corridor, whatever its bends and branches. A corridor counts as a room, and meets a room at its mouth. Door cells, locked doors included, are doorways, shut or open. Heights split nothing: a window that can be seen but not climbed through, a sill, a ledge and a lift are openings or floor like any other. Every step of the rule is symmetric in x and y and independent of the order cells are read in.
  - **Two rooms deep.** The map draws the player's room and every room one or two doorways or corridor mouths away, with the doorways out of the rooms two away drawn whole, and nothing farther, even inside the disc. In a doorway the player is in both rooms it joins, so nothing flips while the player stands in one: the rooms drawn change where the player steps out of the doorway, at its edges, and where a corridor's mouth is crossed. The disc clips the rest: from five spots on the test level, 18 to 55% of the two-deep area lies inside it, by layout, and in the arena 72 to 88%.
  - **What it shows, each by its own shape** (R11). Every live enemy in a drawn room, seen or not, is a 2×2 dot, in its species' colour as an extra (the gunner's orange, the spitter's pink, the 3D view's, which the threat presets recolour); a killed one goes at the kill. Every untaken pickup in a drawn room, a killed creature's drop included: `+` for health, `=` for ammo, a shield for armor, in pickup green, and each key as its door's sign, `!`, `?` or `&`, in its key's colour. Walls are thin grey lines; a shut door fills its cell in door brown; a shut locked door is its key's sign, in the key's colour, between two door-brown bars; an open door is a gap. The map's door colours are the wall's doors' (R7). Rooms behind shut and locked doors are drawn like any other, and so are rooms the player has not visited: the map keeps no memory. Every mark stays upright as the map turns, in a one-pixel black halo, and where two meet the later one clips the earlier, in one order: the walls, the pickups, the locked doors, the enemies, then the arrowhead. So a shut locked door is whole in front of the pickup in the closet behind it.
  - **The doors on the map** (*revised before Stage 2, on 2026-11-28, at the user's request*, with the doors on the wall, R7): asked how the map should mark doors and locked doors, the user kept the marks above as the map drew them, a shut door's block and a locked door's sign between two bars, in the wall's own door colours, an open door a gap; and nothing on the map changes once a key is held.
  - **Always on.** On every frame of play, immortal mode included; behind the start and pause dialogs, dimmed by their backdrop; after death, frozen at the last pose, behind the `You died` card (*revised before Stage 2, on 2026-12-03, at the user's request*). No key hides it and no render option changes it: it keeps turning under reduced motion, since the 3D view turns too, and the frame's palette row (mono, the threat presets, the colour-vision views) recolours it as it recolours the cells.
  - **Opaque, but for two threats.** Inside its square the map covers the 3D view and the overlay, but where the 3D view's cell is a hitscan warning or a projectile head, which show through (R5's second exception). Creatures and pickups behind it show as their marks.
  - **Flash-safe by construction** (R14): a cap keeps every map cell under the flash step in every palette row, and the flash check composites the map as drawn.
  - **Outside the cells.** The GPU sink draws it over the grid, as it draws the frame border (R10, R17), so copy as text leaves it out (R18) and the cell planes, the frame goldens and the lints never see it; it has hashes and goldens of its own.
  - **It moves while turning and walking, by design.** A heading-up map redraws as the player turns or steps. Per tick of a pure turn from the start, on a 108-font-px map, 45% of its lit pixels change at 120°/s (with Shift), 22% at the slow turn's 40°/s cruise and 2% at its 4°/s start; walking at 4.8 cells a second slides it 0.24 font px a tick. Its walls stay connected 1-px lines and its marks keep their shapes. R12 and R13 bind the 3D view, not the map; the playtest judges comfort at Shift's rate.
  - **The request and the answers.** Before Stage 2 the user asked (2026-11-25, verbatim): "in the right lower corner a map of the warfield should be shown. It should rotate and move along with the player moving, so the player stays at the center. The map should show enemies as dots, and ammo/health/armor/keys. The map should show up to two rooms deep additional to the room where the player currently is." Told the readings (the lower-right corner of the view, above the key strip, covering neither the aim mark, the weapon nor the other labels; heading-up, the player a fixed marker at the centre, always facing up; rooms worked out from the walls, an open area surrounded by walls, joined to others through doorways, gaps in the walls and doors, a corridor counting as a room; the player's room plus every room one or two doorways away, and nothing further; enemies as dots, and ammo, dropped ammo included, health, armor and keys, each with its own mark, told apart without relying on colour; always on while playing) and three choices, the user answered "ok": rooms behind shut or locked doors are shown like any other room (declined: only open doorways count, so the map would change when a door opens); enemies out of sight, behind a wall for example, are shown as dots (declined: only enemies in the line of sight); and rooms not yet visited are shown (declined: a map that fills in as the player explores). Shown a preview, the user answered "ok" to every recommendation in it (2026-11-25): the size, 30% of the rows and at most 12 (288 CSS px across at 1920×1080); the scale, 3 font px a world cell, and 2 on the 9- and 10-row maps (as built, every map under 6 rows takes 2, that is, the map of every grid under 20 rows, as the scale above says; *revised before Stage 2, on 2026-12-03, at the user's request*); the marks other than the doors' as drawn, with 2×2 enemy dots; the dots in two colours, orange for gunners and pink for spitters, accepting that on the map the two kinds then differ by colour alone, so that in monochrome, and for a tritan player without the tritan threat preset, they look the same, while the 3D view still tells them apart (R11's map-dot exception); and no key to hide the map, which is always on during play.

## Success Criteria

**Playtest protocol** (used for every stage gate):
- **Level:** the same hand-written test level every time. It has mixed enemies at near, mid and far range, in lit, dim and dark areas, plus one crowd of 6 or more.
- **Testers:** at least 3, at least 2 of whom are not the developer.
- **Devices:** a 2020 reference phone at arm's length in portrait and in landscape, and desktop. Until #4's controls land, the phone is played with a paired hardware keyboard (R22; revised before Stage 2).

**Criteria:**
- **Threat readability:** while circle-strafing at full speed, every tester names the species and alert state (unaware or alerted) of every visible enemy within about 1 second. Visible means alerted, lit, or within the darkness floor range. No tester loses track of an alerted enemy against a wall. Monochrome mode passes the same check.
- **Hitscan warnings:** on a portrait phone, each tester notices a single-cell warning in at least 9 of 10 trials while strafing. The warning comes from the farthest point in the test level from which a hitscan enemy can attack.
- **Creature shapes and the red cues** (*revised before Stage 2, on 2026-11-24, at the user's request*): testers name each species' head, arms and legs at every size slot, in color and monochrome, and at the 2- and 3-row sizes on a phone at arm's length; they see a hit creature turn red. **The frame border's bar:** a tester who was not told where the cue appears notices the border on at least 4 of 5 hits, on a phone in portrait, on a phone in landscape and on a desktop, at arm's length and during play.
- **Turning:** checked as a property over scripted replays.
  - The test scene has no dynamic lights, animation or actors.
  - A scripted turn of exactly k columns must give a 3D-view grid equal to the previous grid shifted by k columns, except for the k entering columns.
  - Glyphs and colors are both compared, with the overlay (the weapon art, the aim mark and the shot traces) masked out.
  - On device, testers see no stepping while turning slowly (the fine start, 4°/s, and the cruise, 40°/s) and at the key rate with Shift, 120°/s. *Revised before Stage 2, on 2026-11-23:* this was "during slow turns", but R22's keyboard then turned at one rate, so there was no slow turn to check, and a slow-turn key was a possible follow-up. *Revised before Stage 2, on 2026-11-26, at the user's request:* the keyboard turns slowly without Shift (R22), so the check covers both rates.
- **Moving and strafing:** a scripted circle-strafe around a target is reviewed on golden frames and on real phones. Provisional bound: no static wall cell changes glyph more than once per whole-column step (calibrated in Stage 3). No tester reports crawling walls.
- **Performance:** R20's metrics hold.
- **Flash safety:** with default settings, recorded replays of the stress scene under rapid fire stay within the WCAG 2.3.1 limits.
- **Copy as text:** copied frames stay aligned in a desktop chat code block (Discord or Slack), VS Code, and macOS TextEdit with a monospace font. Wrapping in narrow mobile code blocks is accepted.
- **Look:** the developer keeps a set of reference still frames. At each stage, the developer and one other tester confirm the frames read as the reference look for the elements that stage has delivered: letters and shading in Stage 1, with the weapon art and the aim mark (revised before Stage 2) and the doors, switches and lifts with the door frames (revised before Stage 2, on 2026-11-28, at the user's request), then edges in Stage 2, then textures up close in Stage 3.

## Scope Boundaries

- **In scope:** the 3D view's visual language and typesetter. That covers walls, floors, ceilings, creature rendering rules, projectiles, pickups, interactive architecture, the lock-on marker's glyph class, lighting, hit and kill effects, the first-person weapon overlay, and the render options for monochrome, flash and motion.
- **Out of scope, owned elsewhere:**
  - **#4:** HUD, menus, the settings UI, the pause screen, touch controls, the bearing ring, lock-on behavior, and the layout and field of view per orientation. They share this font, palette and grid. Until #4 lands, R22's Stage 1 stand-ins cover part of this: keyboard-only controls, the key legend, and the start and pause dialog (revised before Stage 2), and the map in the 3D view's lower-right corner (R25; revised before Stage 2, on 2026-11-28, at the user's request), which #4's HUD may replace.
  - **#2:** creature species and close-up art, within R4 and R4a.
  - **#5 and #7:** level geometry and generation.
  - Audio, plus story, setting and name.
- **Explicitly excluded:**
  - Unicode glyphs.
  - Per-cell background colors, apart from the reverse-video warnings.
  - A live display made of real page text. This means the 3D view itself (*revised before Stage 2, on 2026-11-26, at the user's request*): the small page-text stand-ins over or around it until #4 lands, the key legend, the start and pause dialog, the `IMMORTAL` label and its stats, the kill counter and the out-of-ammo signal (R22), are not that.
  - WebGPU.
  - Free vertical look.
  - A dedicated tuning tool (the "Glyph Lab").
  - Packaging the typesetter as a reusable public library.

## Key Decisions

**User decisions:**
- **Hybrid typeset look**, chosen over shaded density, wireframe and fully textured ANSI art: it is the most readable at speed and the most distinctive.
- **Meaning-coded palette on black:** about 16 hue families, character color only, plus reverse-video warnings. Hue carries meaning, and a monochrome mode comes almost for free.
- **Readable glyph size:** 50–75 columns in portrait, 100–160 in landscape and on desktop.
- **Pure printable ASCII.**
- **GPU canvas plus copy-as-text.**
- **Performance bar:** 60 fps on ~2020 mid-range phones, with a 30 fps floor on ~2018 budget phones.
- **Grim and visceral tone.**
- **Approach A (staged, tuned by playing)**, chosen over a Glyph Lab tuning bench.
- **Alerted enemies are always visible.** Only unaware enemies may hide in total darkness beyond close range, and projectiles always glow. This keeps ambush tension without unfair deaths.
- **Keyboard only, with a key legend and a start dialog, until #4** (2026-11-23, before Stage 2; R22). The mouse is never hidden, every device plays with the keyboard (a phone needs a paired keyboard), the keys for every action stay on screen all session and on the start dialog, and the page waits on a Start button. Esc pauses. Since 2026-11-24 (before Stage 2, at the user's request; R12, R22) the keyboard turns and strafes slower without Shift, so a short tap can put the aim on a far creature, and either Shift key held gives exactly the earlier rates, 120°/s and 4.8 cells a second. Shift changes neither W/S nor Up/Down, and Esc pauses with Shift held too. Declined: a faster speed than the earlier rates, and Shift as a run key.
- **Immortal mode, and the weapon, the aim mark and the shot trace on screen** (2026-11-23, before Stage 2; R9, R22). Shift+I toggles immortal mode, listed in the legend and the dialog. Since 2026-11-24 (before Stage 2, at the user's request) nothing changes health or armor while it is on, so health and armor pickups stay on the floor and the player leaves the mode as it entered, and its label shows the hits taken since the switch-on and the health they would have left (`HITS n`, `HP n`, below 0 too), counting only the hits. The chosen weapon is visible, as in the classic 1990s shooters, so its art takes up to about a third of the rows. The aim mark is always on the screen as well as the weapon, and every shot shows its trace.
- **Ammo's own look, drops, the out-of-ammo signal, the automatic switch, the refill, the fist and a kill counter** (2026-11-24, before Stage 2; R3, R9, R18, R22, R24). Ammo draws `{=}`, every kill drops 10 rounds, the rifle takes over a launcher that cannot fire, 5 rounds arrive 5 s after ammo runs out, a fist strikes on key 3, and `KILLS n` and the signal are page text over the view's bottom corners (since 2026-11-28, before Stage 2, at the user's request, both at the bottom left, the signal stacked above the counter, as the map took the lower-right corner: R22, R25). The user answered "ok" to every recommendation of the preview (R22's fourth revision lists them).
- **A heading-up map in the lower-right corner, two rooms deep** (2026-11-25, before Stage 2; R5, R10, R11, R12, R14, R18, R22, R25). The rooms are worked out from the walls; rooms behind shut and locked doors, enemies out of sight and rooms not yet visited all show; it is 30% of the rows, at 3 font px a world cell, with 2×2 enemy dots in their species' two colours (on the map the kinds differ by colour alone, which the user accepted), and no key hides it. The user answered "ok" to the readings and the three choices, and to every recommendation of the preview (R25 lists them).
- **Doors you can find, on the wall and on the map** (2026-11-25, before Stage 2; R1, R3, R7, R8, R11, R22, R25). Every door is a field of its reserved sign framed by door-brown brackets and a lintel; a locked door's sign is its key's, in its key's colour, the symbol its pickup shows; doors darken with the room but for a locked door's sign; nothing changes once a key is held; the map's door marks stay as the map drew them; switches and lifts come along; a door with no wall beside it in its plane gets no brackets for now. The user answered "ok" to every recommendation of the preview (R7 lists them).
- **Doors stay open, and a key opens one door** (2026-11-27, before Stage 2; *revised before Stage 2, on 2026-12-03, at the user's request*; R9, R22, R24). A door the player opens, plain or locked, never closes again for the rest of the game session, until the page reloads or closes or Play again starts a new session (*revised before Stage 2, on 2026-12-03, at the user's request*), whether or not the player goes through it; opening a locked door uses up its key; and a second key of a kind already held stays on the floor until the held one has been used, so no key is lost. Lifts and switches work as before. The user answered "ok" to the preview's one choice, taking its recommendation (R22's ninth revision has the request and the answer).
- **Creature shapes, the red hit and the red frame border** (2026-11-24, before Stage 2; R3, R4, R4a, R5, R6, R9, R10, R11, R14, R15, R22). Creatures get original art with heads, arms and legs at six size slots; a hit creature turns red for a moment; the frame's border turns red for a moment when the player is hit. Asked six questions, the user chose:
  - the 2-row stick figure, so a creature is its letter alone only under about 2 rows (R4);
  - both cues kept under reduced-flash, since neither is a flash (R14);
  - the coral tint, #ff9181 (#b4b4b4 in monochrome), the deepest red the in-place flash bound allows (R9);
  - the dark-red band, #813939, 3 font pixels inside the grid plus the letterbox, safe per pixel, with the playtest bar and its escalation (R15);
  - 16 ticks (0.27 s) for the border, which is red on 26–36% of the ticks of the four busiest replays;
  - a far hit in monochrome shown as a dimming plus the shot's impact mark (R11's first exception). Asked after the build (2026-11-25), the user also accepted the second: in monochrome a creature drawn as art that is hit while attacking keeps its attack pose, so its hit too shows as a dimming plus the impact mark (R11). R11 names exactly these two.

**Defaults set after the review (veto any):**
- **Exclusive glyph classes** (R3): projectiles get unique head glyphs, with stroke trails shared with edges, instead of reserving stroke glyphs and taking them away from wall edges. Pickups use `{ }`, or `$` when they shrink to a single cell. The lock-on marker uses `> <`. Locked doors carry a per-key glyph pattern.
- **Draw priority** (R5a): threats always win, and projectiles, letters and pickups show through the weapon art, the aim mark and the shot traces.
- **The aim mark beats creature bodies** (R5's first exception, before Stage 2; the map's is the second, R25, revised before Stage 2, on 2026-11-28, at the user's request): so it stays on screen behind a crowd. Letters, warnings, projectiles, the lock-on marker and pickups still win over it, and every actor still wins over the weapon art and the traces.
- **No unwarned hitscan hits** (R6): an attacker past the warning cap waits to fire.
- **Crowd letters spread** (R4): letters that would share a cell move to free neighbors, at most one cell away.
- **Flash limits on by default** (R14): photosensitivity safety outranks harsher muzzle flashes.
- **Crispness over column count** (R15): black margins are allowed.
- **Copy-as-text contents** (R18): 3D view plus weapon art, the aim mark and the shot traces; no HUD, no touch deck and no key legend (the legend, the mark and the traces: revised before Stage 2); triggered from the pause screen, plus a desktop shortcut.
- **Weapon art** (R9): at most about a third of the rows (revised before Stage 2, at the user's request: it was about 20%), never over the center, and it can be lowered or hidden.
- **Glitch effect** (R4): the renderer applies it to every creature.
- **Identity-letter constraints** (R4): handed to #2 now, so letter choices can't silently break the alert state or the meaning reservation.

**Technical direction (part of the decision):**
- **Turning is fixed outright; moving and strafing are only reduced.** Turning uses equal-angle columns locked to compass bearings plus a sub-cell pan. Moving and strafing use surface-anchored textures, surface-only damping, and whole-grid head-bob and shake.
- **Typesetting runs on the CPU,** into the shared semantic cell buffer from #3; the GPU only draws the finished grid. This keeps frames deterministic, copyable and testable in Node.

## Dependencies / Assumptions

- **#3** (text-native deterministic core): semantic cell buffer, fixed tick, golden text frames.
- **#5** (heightfield world): its column caster supplies per-cell surface, depth, edge and light samples. One hand-written test level is needed for Stage 1.
- **#4** (phone mode): the settings menu and pause screen (for the R11, R14 and R18 toggles and the copy button), the bearing ring for off-screen warnings, lock-on behavior, touch controls, and the final field of view per orientation. This work uses stand-ins until then (R22). Since before Stage 2 they include the keyboard on every device, the key legend, and the start and pause dialog.
- **#2** (identity): species that follow R4 and R4a. Placeholders (R24) are used until then.
- **#6** (weight budget): the size gate that enforces R21.
- **Playtesters:** at least 2 people other than the developer can test each stage.

## Outstanding Questions

### Resolve Before Planning

(none)

### Deferred to Planning

- [Affects R20][User] Which ~2018–19 budget Android (Moto G7 Play or Galaxy A10 class) can the developer actually test on?
- [Affects R15, R19][Technical] Choose the font cell size and integer scales so the reference devices land in or near the R15 ranges. Fractional-DPR devices need `devicePixelContentBoxSize`, which Safari lacks.
- [Affects R1, R13][Technical] Where is the switch distance between surface textures and distance shading, and how do we avoid popping and aliasing near it?
- [Affects R3][Technical/Art] Final glyph assignments within the exclusive classes. The provisional assignments are in R3's table.
- [Affects R12, R16][Technical] Field of view and projection per orientation: wide cylindrical views bend horizontal lines, and a wide portrait field of view shrinks threats. Coordinate with #4.
- [Affects R13][Technical] What are the surface-damping thresholds, and how does damping state follow the turning scroll?
- [Affects R4][Technical/Art] Exact creature size slots, and how creatures switch between them without visible popping. *Settled before Stage 2, on 2026-11-24, at the user's request:* six slots (2, 3, 5, 8, 12 and 16 rows), a hysteresis band and size epochs (R4).
- [Affects R10, R7, R9][Art] The exact palette and the monochrome brightness levels.
- [Affects R19][Needs research] Draw an original font, or adopt base Unscii-8/16 (public domain) or Spleen (BSD-2)? Verify licenses and ASCII coverage.
- [Affects R20][Needs research] Get a real-device baseline, including thermals, and set the typesetter's share of the frame budget.
- [Affects R14][Needs research] How do we check WCAG 2.3.1 area and time thresholds over recorded replays at cell resolution?

## Alternatives Considered

- **Shaded density, wireframe, and fully textured ANSI looks:** rejected in favor of the hybrid look.
- **Full color with per-cell backgrounds, or monochrome-only:** rejected in favor of the meaning-coded palette.
- **Small "picture-first" glyphs, or player-adjustable zoom:** rejected in favor of readable characters.
- **ASCII plus blocks and box-drawing, or ASCII plus braille/sextants:** rejected in favor of pure ASCII.
- **A real page-text live view, or a switchable text mode:** rejected in favor of canvas plus copy-as-text.
- **A GPU-side typesetter:** rejected during ideation because it breaks the CPU cell buffer, determinism, Node tests and copyable text.
- **Approach B, the Glyph Lab tuning bench:** declined by the user in favor of less machinery. Revisit it if tuning by playing stalls.
- **"Nothing in sight is ever hidden" and "darkness can hide anything":** the user chose "alerted always visible" instead.
- **Reserving stroke glyphs for projectiles only:** rejected because it would starve wall edges. Unique projectile head glyphs solve monochrome identification instead.

## Next Steps

→ `/ce:plan` for structured implementation planning. Resolve Before Planning is empty.
