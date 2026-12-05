# Copy as text: manual paste checks

Task 1.10 (origin R18, plan "Copy as text"). The automated tests cover what the page puts on the clipboard: `tests/session/copy.test.ts` (the text is the tick's golden frame text, over every replay and three layouts, plus a fuzz of the output invariant), `tests/session/weapon-view.test.ts` (the weapon and the aim mark are in it, also during a sub-cell pan), `tests/input/copy.test.ts` (the shortcut and selection rules), `tests/gl/copy.browser.test.ts` (Shift+C, `e.repeat`, the selection guard and the fallback, in Chromium and WebKit, with the clipboard stubbed), `tests/gl/legend.browser.test.ts` (the copy never includes the key legend) and `tests/e2e/copy.e2e.test.ts` (Shift+C on the built page writes the frame text).

The copy is the 3D view's cells, so it includes the overlay: the weapon art at the bottom centre, the aim mark either side of the view's centre, and a shot's trace and impact mark while they show (revised before Stage 2). Page text outside the frame never is: the key legend, the `IMMORTAL` label and its stats, the kill counter, the out-of-ammo signal (revised before Stage 2, on 2026-11-28, at the user's request) and the top line (revised before Stage 2, on 2026-12-04, at the user's request). Nor is the map in the view's lower-right corner, which the sink draws over the cells: in that corner the copy holds the 3D view's cells under the map (revised before Stage 2, on 2026-11-28, at the user's request). This checklist covers what no test can: how real paste targets show that text. It is the developer's to run, once before the Stage 1 gate and again after any change to `src/core/cells/text.ts` or `src/web/ui/copy.ts`.

## Setup

1. `npm run dev` (or a preview build) and open it on a desktop browser as the top-level page.
2. Two frames, one per orientation. Open each URL below; the page opens on the start dialog, so press Enter (or click Start). Walk a few steps (W) into the lit room so the frame has walls, floor, a creature letter and some tone, then copy:
   - **Portrait:** `?layout=pixel4a-portrait` (60 columns × 65 rows).
   - **Landscape:** `?layout=pixel4a-landscape` (130 columns × 30 rows).
3. Copy with **Shift+C**. The message `copied the view as text (COLSxROWS)` should appear at the top within a moment. Note the numbers: every check below compares against them.

## What "correct" means for every target

- The pasted frame has exactly ROWS lines, each COLS characters wide, and the columns line up (walls are straight, not staggered).
- Only printable ASCII: no curly quotes, no replaced characters, no `¦` at the line ends.
- Only the 3D view: no line of the key legend strip below it, and none of the labels over it (`IMMORTAL` and its stats, `KILLS n`, the out-of-ammo signal; revised before Stage 2, on 2026-11-26, at the user's request), which are page text, never part of the frame. With the fist in hand (3) its knuckles are in it, at the bottom centre.
- The weapon art is in it, at the bottom centre (the rifle: a `,,` sight over a `||` barrel and a `[||]` band; after 2, the launcher's wide tube), and so is the aim mark: two `_` (an even row count) or `-` (an odd one) either side of the frame's centre, on its upper middle row (the portrait frame's 65 rows give `-`, the landscape frame's 30 give `_`).
- No line is wrapped. If the target wraps long lines, widen its window or turn wrapping off; a wrap caused by the target's width is not a failure, but note it.
- Trailing spaces may be trimmed by the target: the frame must still read correctly, since every row starts at column 0.

## Checklist

Tick each box for the portrait frame (P) and the landscape frame (L).

| Target | How to paste | P | L | Notes |
|---|---|---|---|---|
| Discord | In a message, type ` ``` `, Shift+Enter, paste, Shift+Enter, ` ``` `; send, then view the sent message | [ ] | [ ] | |
| Slack | Paste into the message box, select it, apply the code block format (or wrap it in ` ``` `); send | [ ] | [ ] | |
| VS Code | New untitled file, set the language to Plain Text, paste; check with the minimap and word wrap off (View > Word Wrap) | [ ] | [ ] | |
| macOS TextEdit | New document, Format > Make Plain Text, then paste; choose a monospaced font (Menlo) if it is not already | [ ] | [ ] | |

Also check once, in any one target:

- [ ] **Ctrl+C / Cmd+C with nothing selected** copies the same frame as Shift+C.
- [ ] **Ctrl+C / Cmd+C with text selected** on the page copies only that selection, not the frame. Select a word of the dialog's text: on the start dialog its first line (`Keyboard only. ...`), or, while playing, press Esc and use the pause dialog's line. The key legend, the dialog's key list and the 3D view cannot be selected (`user-select: none`), and the credits are hidden.
- [ ] **Holding Shift+C** copies once, not once per key repeat (the message does not flicker).
- [ ] **A shot's trace is in the copy.** Hold Space (the rifle fires 10 times a second, each trace showing for 4 frames of its 6) and press Shift+C: the pasted frame most times holds the trace, a line of `'` from the rifle's sight towards where the shot went, ending in a `:` over `"` impact mark at a wall or beside a creature it hit. Repeat until one shows.
- [ ] **The fallback.** Open the dev server through the machine's LAN address (`npm run dev -- --host`, then `http://<LAN IP>:5173/?layout=pixel4a-portrait`): that is not a secure context, so the page has no Clipboard API. Press Start, then Shift+C: a text box opens over the 3D view with the frame selected (the key legend below stays in sight), the game pauses, and the message says the copy failed. Cmd+C or Ctrl+C copies it; paste it into one target above and it matches. Escape or the close button closes it, and the game resumes at once. Escape closes the text box only: it does not open the pause dialog.

## Recording the result

Note the date, the browser and OS, the build (`dev` or the preview URL), and each target's version where it shows one, in the Stage 1 gate notes. Any failure goes in as an issue with the pasted text attached as a file.
