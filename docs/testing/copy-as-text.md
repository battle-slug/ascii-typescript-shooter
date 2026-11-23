# Copy as text: manual paste checks

Task 1.10 (origin R18, plan "Copy as text"). The automated tests cover what the page puts on the clipboard: `tests/session/copy.test.ts` (the text is the tick's golden frame text, over every replay and three layouts, plus a fuzz of the output invariant), `tests/input/copy.test.ts` (the shortcut and selection rules), `tests/gl/copy.browser.test.ts` (Shift+C, `e.repeat`, the selection guard and the fallback, in Chromium and WebKit, with the clipboard stubbed) and `tests/gl/legend.browser.test.ts` (the copy never includes the key legend). This checklist covers what no test can: how real paste targets show that text. It is the developer's to run, once before the Stage 1 gate and again after any change to `src/core/cells/text.ts` or `src/web/ui/copy.ts`.

## Setup

1. `npm run dev` (or a preview build) and open it on a desktop browser as the top-level page.
2. Two frames, one per orientation. Open each URL below; the page opens on the start dialog, so press Enter (or click Start). Walk a few steps (W) into the lit room so the frame has walls, floor, a creature letter and some tone, then copy:
   - **Portrait:** `?layout=pixel4a-portrait` (60 columns × 65 rows).
   - **Landscape:** `?layout=pixel4a-landscape` (130 columns × 30 rows).
3. Copy with **Shift+C**. The message `copied the view as text (COLSxROWS)` should appear at the top within a moment. Note the numbers: every check below compares against them.

## What "correct" means for every target

- The pasted frame has exactly ROWS lines, each COLS characters wide, and the columns line up (walls are straight, not staggered).
- Only printable ASCII: no curly quotes, no replaced characters, no `¦` at the line ends.
- Only the 3D view: no line of the key legend strip below it, which is page text, never part of the frame.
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
- [ ] **The fallback.** Open the dev server through the machine's LAN address (`npm run dev -- --host`, then `http://<LAN IP>:5173/?layout=pixel4a-portrait`): that is not a secure context, so the page has no Clipboard API. Press Start, then Shift+C: a text box opens over the 3D view with the frame selected (the key legend below stays in sight), the game pauses, and the message says the copy failed. Cmd+C or Ctrl+C copies it; paste it into one target above and it matches. Escape or the close button closes it, and the game resumes at once. Escape closes the text box only: it does not open the pause dialog.

## Recording the result

Note the date, the browser and OS, the build (`dev` or the preview URL), and each target's version where it shows one, in the Stage 1 gate notes. Any failure goes in as an issue with the pasted text attached as a file.
