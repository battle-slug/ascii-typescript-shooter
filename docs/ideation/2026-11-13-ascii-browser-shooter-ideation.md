---
date: 2026-11-13
topic: ascii-browser-shooter
focus: An original 1990s-style ASCII first-person shooter rendered live in the browser. Procedural, lightweight, works on mobile; libraries and forks allowed.
---

# Ideation: Original 1990s-Style ASCII Shooter for the Browser

## Codebase Context

- **Greenfield.** The repo is empty: no code, no git, no prior ideation, no `docs/solutions/` learnings. The ideas are grounded in the request's constraints and known prior art, not in existing code.
- **Scope guardrail.** This is an *original* game in the genre: fast first-person run-and-gun, hordes, hitscan and projectile enemies, keycards and locked doors, secrets, pickups. It has its own name, creatures, levels and look. It is **not** a port or recreation of an existing game: no id Tech 1 engine and no game-data WADs, commercial or free. Keep the classic game's trademarked name (ZeniMax/id) out of the public title, URL and marketing; a private working name may use it.
- **Interpretation.** "Completely procedural, so it's not video" is read as *every frame is computed live as a character grid from game state and input*. Procedural *content* (levels, sound, textures) was treated as an adjacent opportunity; see Open Questions.
- **Constraints the ideas were grounded in:**
  - **C1 Targets:** desktop and iOS Safari, low- and mid-range Android; touch, keyboard and mouse, gamepad; 320–430 px portrait phones up to 4K.
  - **C2 Weight:** tens to low hundreds of KB gzipped.
  - **C3 Grid size:** the grid is 3k–20k cells, so per-cell work is cheap; **legibility** is the hard problem.
  - **C4 Output:** DOM text, Canvas2D or WebGL2; WebGPU can't be the only path; system fonts vary by device.
  - **C5 Shimmer:** screen-space ASCII crawls under fast camera motion.
  - **C6 Genre feel:** verticality, speed, readable threats, audio; horizontal-only aiming with vertical auto-aim.
  - **C7 Mobile:** thumbs cover the view; iOS needs a gesture before audio plays, mutes Web Audio when the silent switch is on unless the page sets `navigator.audioSession.type = 'playback'` (recent Safari only), and can suspend audio after backgrounding or calls; motion sensors need a permission prompt; iPhone has no element fullscreen (a home-screen app runs standalone, with the status bar still visible; recheck on current iOS); Low Power Mode caps the frame rate around 30 fps; phones throttle when hot.
  - **C8 Prior art:** aalib/libcaca, console FPS demos, three.js AsciiEffect, edge-aware ASCII shaders, rot.js, WFC, Spelunky room templates, Oblige, .kkrieger, js13k shooters (Q1K3), ZzFX/ZzFXM.

## Ranked Ideas

### 1. Crawl-resistant glyph typesetter
*Merges S2 + M2 + M3 + M21. All four critics kept it.*

**Description:** This is a typesetter, not an ASCII filter. Render the scene into a tiny semantic G-buffer: about 2×4 samples per cell holding material/entity id, depth, edge orientation, surface UV and light. The column caster produces these samples analytically, so no image is ever drawn. Glyphs are then chosen by rule instead of brightness:
- Silhouettes use a coverage-mask → glyph lookup table.
- Creases get orientation glyphs (`/ \ | _`).
- Surfaces sample *world-anchored* glyph textures (brick `[__|__]`, grate `#=#=`), with a density-ramp fallback at distance.
- Any actor coverage always claims its cell.

Shimmer is handled separately for each kind of camera motion:
- **Rotation:** columns are cast at equal angles and locked to fixed compass bearings. A turn becomes an exact scroll of whole glyphs plus a sub-cell pixel pan, like C64 fine-scroll.
- **Translation:** world-anchored textures move with the wall, and per-cell hysteresis applies to surfaces only, never to actors or projectiles.
- **What's left:** measured as a "crawl score" on replayed strafes.

The glyphs come from one embedded bitmap font of about 2 KB, either original or public-domain. That gives identical pixels and identical lookup tables on every device and in Node.

**Rationale:** Readability under fast motion decides whether this is a game or a curiosity. It's also what separates it from "a raycaster with a brightness ramp" and from luma filters like three.js AsciiEffect. Four of the six ideation agents arrived at the angle-locked turning trick independently.

**Downsides:**
- It carries the most schedule risk. Build it in stages: entity claim and density ramp first; lookup table, crease glyphs, glyph textures and hysteresis later.
- Only *rotation* becomes crawl-free by construction. Strafing and forward motion are mitigated, not eliminated.
- Glyph textures alias once a texel approaches cell size.
- Hysteresis adds lag on surfaces and makes each frame depend on the frames before it, so golden frames must replay from tick 0.
- Wide cylindrical FOVs bend horizontal edges and shrink threats in narrow portrait views, so tune FOV on a real device.
- Bitmap fonts want integer scaling, which allows only 2–3 grid sizes per phone. Any fractional pixel ratio (Android phones, desktop browser zoom, Windows 125%/150% scaling) needs `devicePixelContentBoxSize` for pixel-exact canvas sizing; Safari lacks it, so fall back to rounding CSS size × DPR and test with page zoom.

**Confidence:** 75%
**Complexity:** High
**Status:** Explored (brainstorm started 2026-11-16)

### 2. "Letters are alive": strict typographic meaning
*Merges M13 + S3, trimmed. All four critics put it, or its S3 variant, in their top picks.*

**Description:** Reserve glyph classes by meaning across the whole game:
- Architecture uses only punctuation, shade and line glyphs, in a desaturated palette.
- **Living things are letters:** one capital per original species, lowercase until it notices you.
- Pickups are bracketed (`[+]`).
- Projectiles own reserved glyphs, with strokes oriented along their velocity and short trails.

Actors bypass wall shading entirely:
- They are rasterized conservatively: any coverage claims the cell.
- They get a one-cell dark halo.
- Detail drops with distance: an identity letter at range, fixed-scale ASCII art up close, never resampled.
- Hitscan enemies give a warning by inverting foreground and background for about 250 ms before they fire.

The game must be fully playable in monochrome. Text that would break the rule, such as in-world sound words or signage, stays out of the 3D view or uses a clearly separate visual register.

**Rationale:** One rule delivers readability, originality and near-zero bytes. At 3k–20k cells, perspective-correct sprites collapse into noise, while a letter in one cell reads instantly (the Rogue/NetHack convention). Carried into first-person 3D, it gives a look nobody will mistake for any other shooter. The rule constrains every texture, enemy, pickup and HUD element made later, so it's only cheap if it's fixed first.

**Downsides:**
- Letters as monsters can tip into a "typing tutor" tone, so test the tone early.
- Halos merge into dark blobs in crowds at about 5 px per cell.
- Procedural stroke-skeleton animation and per-stroke hit locations (from M14) are deferred. They're invisible when an enemy is a single glyph, and they fight vertical auto-aim and lock-on.
- Warning inversions must stay within WCAG 2.3.1: no more than 3 flashes per second unless the combined flashing area stays under about 25% of a 10° visual field. Single-cell warnings pass easily, so cap simultaneous warnings and full-screen damage flashes instead of suppressing warnings.

**Confidence:** 80%
**Complexity:** Medium
**Status:** Unexplored

### 3. Text-native deterministic core: frames are strings, runs are input logs
*Merges S1 + M1 + M6 + a trimmed M7. All four critics kept it, and it should be commit one.*

**Description:** The first commit is a core with no DOM dependency. Its only outputs are:
- **(a) a semantic cell buffer:** glyph, foreground/background palette and flags; depth, entityId and material channels; and per-band pan and layout metadata.
- **(b) an input log.**

The simulation runs on a fixed 60 Hz tick:
- Rendering is interpolated between ticks for 120/144 Hz screens (Chromium/Firefox; Safari caps rAF near 60 Hz). Expect 30 fps caps from iOS Low Power Mode, Chrome Energy Saver and throttled cross-origin iframes (itch.io-style embeds).
- State lives in preallocated typed arrays.
- Randomness comes from named seed streams, e.g. `sfc32(...hash128(seed, "L3/loot"))`, where a 128-bit hash fills sfc32's four state words, followed by a short warm-up. Adding a feature never reshuffles existing levels.
- It uses its own trig, atan2, exp/log, pow (and avoids `**`) and hypot. The spec lets engines approximate these, and in practice Safari's JavaScriptCore differs from V8 and SpiderMonkey. `Math.sqrt`, basic arithmetic, `floor`/`round`, `fround` and `imul` are exactly specified and safe.
- It never reads `Math.random` or `Date`.
- It autosaves on `visibilitychange`/`pagehide` (never `unload`). In a Safari tab, ITP can delete saves after 7 days without a visit, and a home-screen app keeps its own separate storage, so request `navigator.storage.persist()` and offer a text export of save and seed.

Output paths:
- The real-time display is a WebGL2 glyph-atlas pass that handles context loss, with a Canvas2D/ImageData fallback.
- A DOM `<pre>`, ANSI and `.txt` outputs exist for copy-frame and Node. Accessibility comes from an `aria-live` text summary (threats, bearings, HUD values) built from the semantic channels, not from the raw glyph grid, which screen readers read as noise.

Cheap wins on top:
- Golden `.txt` frames that diff readably in PRs.
- Replays as regression tests.
- Coding agents can playtest by reading frames.

**Rationale:** The two things that can't be retrofitted, the frame format and determinism, cost little on day one. This also makes "ASCII text, not video" literally true. Every later capability becomes a thin consumer of these two outputs: replay and ghost links, a daily seed, copy-frame, a terminal dev mode, and tap-to-target through entity ids.

**Downsides:**
- Building infrastructure first can delay finding the fun, so time-box it.
- Bit-exact determinism across browsers is achievable once the approximated Math functions are replaced, but it needs replay tests on each engine to catch frame-time leaks and accidental nondeterminism in game code.
- Replay URLs for multi-minute runs grow to tens of KB.
- Terminal mode is dev-only: legacy terminal input has no key-release events, and the opt-in kitty keyboard protocol that reports them only works in some terminals.
- 100k-seed bot swarms, a legibility metric used as a CI gate, and a LAN phone mirror are deferred as research projects.

**Confidence:** 85%
**Complexity:** Medium
**Status:** Unexplored

### 4. Handheld mode: portrait-first touch play built on horizontal-only aiming
*Merges S4 + M16 + M17 + M18 + M22's bearing ring. All four critics kept it.*

**Description:** In portrait, the whole screen is one character grid in bands, top to bottom:
1. A one-row ring showing the bearing of off-screen threats and sounds.
2. The 3D view.
3. A HUD row.
4. An ASCII deck: live automap, move stick and turn strip. It takes *all* thumb input, so thumbs cover the map and never the threats.

Aiming becomes choosing a target:
- The right thumb soft-locks onto an enemy. Each cell's entity id makes picking O(1); use radius picking because cells are about 5 px.
- The view tracks the target at a capped turn rate.
- Fire is hold-to-fire, or automatic while locked.
- A flick cycles to the next threat.

Layout across devices:
- Size the grid by degrees per column, within the integer font scales.
- Landscape uses translucent edge zones.
- A keyboard or gamepad folds the deck away.

Touch input logs the resolved target id, never the touched cell. Lock validity, auto-aim and turn rates are defined in world angles with a fixed simulation FOV, independent of grid size and aspect, so replays still work on devices with a different grid size.

**Rationale:** Mobile is an explicit requirement, and a portrait FPS is normally miserable. The genre's horizontal-only aiming with vertical auto-aim makes "steer and pick targets" a faithful translation rather than a dumbed-down one.

**Downsides:**
- Lock-on plus auto-fire can flatten skill; dodging projectiles and choosing targets must stay central.
- Involuntary camera swings can cause nausea.
- Safari's toolbars, the home indicator and the left-edge back-swipe take space and touches. Launching from the home screen (standalone mode) removes the toolbars, but the status bar and the home-indicator swipe zone remain, and web pages can't defer system edge gestures. Keep the deck's interactive area clear of the bottom safe-area inset and the left edge.
- A landscape layout is still required.
- Tap-to-walk is deferred.
- Gesture and permission quirks need real-device tests in week one.

**Confidence:** 70%
**Complexity:** High
**Status:** Unexplored

### 5. Heightfield grid world as plain-text layers
*Merges M4 + M11. Three of four critics kept it; one wanted it folded into the room-kit generator (#7).*

**Description:** The world is a grid of columns. Each cell has its own floor and ceiling height, materials, and tags (door, lift, lock color, secret, trigger), and doors and lifts are just animated heights.
- **Rendering:** a CPU column DDA with per-column clip spans, plus a depth buffer for sprites, draws it in a few hundred rays per frame and feeds the typesetter's G-buffer.
- **Storage:** same-size ASCII layers (plan, base-36 heights, things). One format serves hand-authored first levels, generator output, the automap, mods and bug reports.
- **Pathfinding and AI:** one multi-source Dijkstra/BFS routine over typed arrays, with one-way edges for drops, is the world's standard tool. It drives horde flow fields, sound propagation, pacing and bots.

**Rationale:** It gives the genre's verticality (stairs, ledges, lifts, windows) without a BSP/sector engine, a GPL fork or a GPU dependency. Output is identical in Node. Hand-written text levels make the first playable nearly free.

**Downsides:**
- Axis-aligned walls risk boxy, Wolfenstein-style mazes; consider diagonal cells.
- No room-over-room.
- Pure flow fields make hordes queue up in single file, so they need separation and per-species approach behavior.
- Whole-level share links run to several KB even when compressed: too long for Discord's 2,000 characters and awkward elsewhere, so share seed + generator version for generated levels.
- rot.js's own pathing allocates per call and is single-target, so write the BFS yourself.

**Confidence:** 80%
**Complexity:** Medium
**Status:** Unexplored

### 6. Weight and dependency budget: zero asset files, vendored commodities
*Merges M19 + S6. Three of four critics kept it; this is the answer to "which libraries and forks?"*

**Description:** Enforce weight as a budget from the first commit:
- A CI size gate.
- **Zero asset files:** embedded bitmap font, procedural textures, ZzFX-style synthesized sound.
- A single-file HTML build (Vite + vite-plugin-singlefile), served next to a separate manifest (`display: standalone`) and a separate service-worker script for offline play. On iPhone the manifest alone gives a home-screen launch without Safari's toolbars; true fullscreen isn't available and the status bar stays.

**Library stance:**
- Vendor tiny, permissively licensed pieces. That means ZzFX for sound effects, and ZzFXM only if it renders off the main thread (both MIT). ZzFXM renders whole songs synchronously but needs no AudioContext, so it can run in a Worker.
- Write the parts that make the game distinctive yourself: typesetter, layout, renderer, generator.
- Also write the small utilities that libraries handle poorly here: sfc32 with named streams, multi-source Dijkstra, a ~1 KB floating stick.
- No heavy runtimes (three.js, well over 100 KB gzipped; p5.js; Babylon), no xterm.js, and no forked id Tech 1 engines or GPL terminal ports of them.

**Stretch goal:** an inline core of about 12–14 KB *compressed*, including response headers, that fits in the server's initial congestion window (10 TCP segments ≈ 14.6 KB; QUIC ≈ 12–14.7 KB). It becomes playable as soon as the first response flight arrives after the connection handshakes.

**Rationale:** It answers "reasonable weight" and "consider libraries or forks" directly. A full game in tens of KB gzipped is realistic: js13k shooters such as Q1K3 fit in 13 KB zipped, and .kkrieger fit a procedurally textured FPS level into a 96 KB executable. The honest answer to "what should we fork?" is "nothing big".

**Downsides:**
- The 14 KB split means maintaining two renderer tiers and puts a cost on every new simulation feature, so keep it a stretch goal. Treat 14 KB as a rule of thumb: handshake timing, CDN initcwnd settings and header size all move it.
- Synthesized guns tend to sound thin and chiptune-like, so weapon punch needs layering and compression.
- Drawing an original font is real art labor. Alternatives are the base Unscii-8/Unscii-16 (public domain; avoid the -full variant, which borrows glyphs from other fonts) or Spleen (BSD-2-Clause). Verify each license against the upstream README, and avoid the CC BY-SA VGA font dumps.

**Confidence:** 85%
**Complexity:** Low–Medium
**Status:** Unexplored

### 7. Mission-graph-first level generator stitched from text room kits, with proofs
*Merges M9 + the useful core of S5. All four critics kept it, but it should come after hand-authored levels.*

**Description:** Generate the mission graph first: start, 1–3 keycard cycles, loops, an arena climax, secret branches. Then embed it on the heightfield grid by stitching room templates written as literal ASCII, where digits are heights.
- **Proofs:** a BFS over (cell, keys held), with step-height, lift and one-way-drop edges, checks that each level is solvable and has no sequence breaks under the generator's movement model. Replay bots cross-check it against real physics (momentum off ledges, knockback, lift timing).
- **Pacing:** encounter budgets follow a build / spike / release curve.
- **Failures:** seeds that fail reroll deterministically.
- **Wayfinding:** the graph places landmarks and signage so players don't get lost.
- **Campaign:** curated levels are baked to text layers rather than shipped as bare seeds, so changing the generator never silently rewrites the campaign.

**Rationale:** Procedural content costs zero level bytes and guarantees original maps. Building from the graph first is what makes generated levels feel designed rather than like noisy rooms-and-corridors.

**Downsides:**
- Laying the graph out in space is the hard 80%.
- About 60 templates start to repeat within a few levels.
- Three critics read "completely procedural" as *real-time rendering*, not generated levels, so confirm the scope before investing heavily.
- Oblige is GPL and built around id-engine map formats (mainly id Tech 1's): borrow its ideas, not its code.

**Confidence:** 65%
**Complexity:** High
**Status:** Unexplored

## Suggested Sequencing (consensus from the critique)

The critics' notes agreed on the order:

1. **Commit one:**
   - Core #3: cell buffer, fixed tick, own trig.
   - World #5, with one or two hand-written text levels.
   - The equal-angle columns from #1.
   - The embedded font.
   - The glyph-class table from #2.
   - The size gate from #6.
2. **Weeks 1–2: real devices.** Run it on a real iPhone, both in a Safari tab and from the home screen, and on a roughly three-year-old Android. Check thumb layout, frame time, heat and legibility.
3. **Prove the feel.** Build a vertical slice where moving, dodging and shooting feel good: the actor channel and attack warnings, punchy audio, then the #4 deck and lock-on.
4. **Then grow:**
   - Build out the typesetter in stages.
   - The generator (#7).
   - Replays and sharing.
   - Bot tooling.
   - The 14 KB split.
   - Music.

## Open Questions

1. **What did "completely procedural" mean?** Real-time rendering only (#1 and #3 cover it), or also generated levels and content (#7 becomes core)?
2. **Mobile orientation:** portrait-first (the #4 bet) or landscape-first?
3. **Tone:** grim and visceral, or playful and typographic? Letters as monsters can read as whimsical.
4. **Original title and theme:** needed before anything is public; avoid hell, demon and space-marine setups that echo the classic 1990s shooters.

## Rejection Summary

| # | Idea | Reason Rejected |
|---|------|-----------------|
| 1 | M5 Voxel world traced per subsample in WebGL2 | All four critics cut it. A GPU-side G-buffer breaks the CPU cell-buffer foundation: entity ids live on the GPU and need async readback with frame latency (synchronous `readPixels` stalls mobile GPUs), Node tests would need a second renderer, and 3D generation, collision and AI multiply scope for room-over-room the genre doesn't need. |
| 2 | M10 Ship seeds, not levels (bot-curated campaign) | Bare seeds freeze the generator code, so any fix silently rewrites the campaign. It also needs a bot that can fight through FPS levels, which is a project of its own. The surviving form: bake curated levels to text (#7). |
| 3 | M12 Levels spelled from a phrase | Letter-shaped districts make corridor-heavy layouts that fight keycard cycles and pacing, can't be seen from first person, and shared phrases would need profanity filtering. Phrases can simply hash to seeds. |
| 4 | M15 Monster genomes | Cellular-automaton silhouettes become blobs at 1–3 cells, and a mutating roster erases the threat knowledge that choosing targets depends on. It contradicts "letters are alive" (#2). |
| 5 | M20 Boot-time font census of the system monospace font | Per-device lookup tables make golden frames and tuning untestable. Anti-fingerprinting protections (Brave by default; Safari and Firefox in private or hardened modes, and increasingly by default) can add noise to or block canvas readback, and Node has no system font. The embedded font (#1, #6) wins. |
| 6 | M8 Text-native sharing kit | Deferred: copy-frame, the run card and the daily seed are a few dozen lines each on top of #3. ANSI turns to garbage when pasted outside terminals. |
| 7 | M14 Living-letters bestiary (stroke skeletons, per-stroke hit locations) | Folded into #2 as later polish. Stroke damage is invisible at one-glyph distance, incompatible with auto-aim and lock-on, and an "E shot down to F" reads as a healthy F. |
| 8 | M22 In-view onomatopoeia ("BLAM", "hsss") | Words in the 3D view read as letter-enemies, breaking #2, especially in monochrome. The bearing ring survives inside #4. |
| 9 | M23 Runtime photosensitivity governor | Moved to the source: flash limits belong in effect rules (#2), plus a CI scan over replays (#3). A runtime clamp would suppress hitscan warnings. |
| 10 | M18 Preset-heavy layout solver | Degrees per column is one formula inside #4. Presets beyond a left-hand mirror are over-engineering, and sizing must respect integer font scaling. |
| 11 | S3 "Everything is typography" (as framed) | Merged into #2. Using letters for enemies, sound words *and* signage means letters stop meaning "alive". |
| 12 | S5 Seeds as content | Merged into #7; the "campaign is 30 integers" part was rejected for the same reason as M10. |
| 13 | M7 extras: 100k-seed bot swarms, legibility CI gates, LAN phone mirror | Deferred as research projects. Golden frames and replay tests survive in #3. |
| — | M1, M2, M3, M4, M6, M9, M11, M13, M16, M17, M19, M21, S1, S2, S4, S6 | Merged into survivors #1–#7 as noted on each. |
| — | *Pre-scope:* port the id Tech 1 engine (a portable C port or source ports → WASM) with commercial or free game-data WADs | Out of scope because it recreates an existing game. The engine and its source ports are GPL-2.0, and the free game-data WAD is tens of MB, far beyond the weight budget. |

## How This Was Produced

- **Phase 2, ideation:** six agents with different starting angles (user pain, unmet need, inversion/removal, assumption-breaking, compounding wins, extreme cases) produced **48 raw ideas**.
- **Merge:** the orchestrator merged and deduped them into **23 candidates (M1–M23)** and added **6 cross-cutting combinations (S1–S6)**.
  - Strong independent convergence: shimmer-free turning, the 14 KB first-round-trip core, sound as text, and "frames are strings" testing each came from 4 of the 6 agents.
- **Phase 3, adversarial filtering:** four skeptical critics (browser/mobile engineering, player experience, scope/sequencing, originality/licensing) gave keep/cut/merge verdicts on all 29 candidates.
- **Fact-check:** the first claims auditor stalled at max effort without returning, so it was stopped. Two bounded fact-checkers (web platform and devices; specs, sizes and licensing) then audited this document. Their 21 distinct corrections are applied here, including iPhone standalone-vs-fullscreen, the iOS silent switch, which Math functions are exactly specified, and the 14 KB congestion-window nuance.
- **Scoring:** the orchestrator applied one rubric (groundedness, value, novelty, pragmatism, leverage, burden, overlap) and kept **7 survivors**.

## Session Log
- 2026-11-13: Initial ideation. 48 raw ideas → 29 candidates (23 merged + 6 synthesized) → 7 survivors.
- 2026-11-13: Claims audit. 23 findings (21 distinct; 1 high-severity, about the iPhone home-screen app being standalone rather than fullscreen) applied. Ranking unchanged.
- 2026-11-16: User chose to brainstorm #1 (crawl-resistant glyph typesetter); handed off to ce:brainstorm.
