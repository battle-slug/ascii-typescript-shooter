// The key legend: a strip under the 3D view, for the whole session, listing
// every key the player has (index.html #legend, below #view in #shell). Thin
// DOM glue: the player's table is core/input/legend.ts, tested in Node; this
// module renders it and, in dev and preview builds only, adds the dev group.
// The start and pause dialog lists the same player entries (playerEntries)
// with the same renderer (renderLegend), so the two never disagree.
//
// - Static: built once at mount, with no DOM write after it, so it adds no
//   per-frame work. main.ts mounts it at boot, before the stage is first
//   measured, so its height is in the first layout and never resizes the
//   stage later. The dialog, the copy fallback, #hint and the bottom dev bars
//   sit in #view, above it, so nothing covers it; only the text screen hides
//   it, with the whole shell.
// - A list labelled Controls (role=list: Safari drops a list's role under
//   list-style: none), one item per entry: its keys as kbd elements joined by
//   '/', then its action (W/Up forward). The keys are the ones it shows
//   (core/input/legend.ts shownKeys): Shift fast's two Shift keys are one
//   Shift box, so the item's text, what a screen reader reads, is "Shift
//   fast". An item never splits across lines; the list wraps between items.
// - Its height comes out of the grid's rows. Production's strip takes at most
//   3 on every layout preset and on a 320 px phone at dpr 2 or 3; a dev or
//   preview build's, with the dev group, at most 5 on every preset
//   (tests/gl/legend.browser.test.ts). Off the presets the bound is in CSS px:
//   at most 36 on any view 320 CSS px wide or more, and from 280 px (the
//   folded Fold, the floor) to 319 px at most 4 lines and 48 px (the Fold's
//   thirteen entries take 4, 41.56 px); below 280 px only the 9 px text floor
//   holds (4 lines down to about 225 px, 231 in WebKit, then 5). The text size
//   is the page's (index.html #legend): 12 px, one or two lines; under 600 CSS
//   px wide (a portrait phone, and a 568x320 phone at scale 1; no layout
//   preset is 560 to 599 px wide) 10 px in compact lines, at most three (35
//   CSS px) for the thirteen entries, where three lines of 12 px would be 53;
//   under 360 px (a 320 px phone, narrower than the device matrix) 9 px in key
//   boxes with no side padding (--legend-key-pad), three compact lines.
//   The compact lines have line-height 1.1, no row gap, 1 px vertical padding
//   and key boxes with side borders only, so no key box's top or bottom edge
//   crosses into the next line; index.html sets them through --legend-gap,
//   --legend-pad and --legend-key-border, which the inline styles here read
//   (an inline style beats any page rule), and the dialog's list, outside
//   #legend, keeps its full boxes and row gap. Where a grid row is under 12
//   CSS px the strip costs more rows than on a preset: 6 CSS px rows at scale
//   1 on a 2x landscape phone under 600 CSS px wide, so 4 rows at 568x320 for
//   its two compact lines (24 CSS px), where 3 rows are 18 CSS px and the
//   thirteen entries take two lines even at 9 px; 8 CSS px rows on a 1.5-dpr
//   phone (scale 1) and the folded 280 px Fold (dpr 3), so 4 or 5 rows.
// - user-select: none, so a stray double-click never selects a key name that
//   Ctrl/Cmd+C would then copy instead of the frame. Nothing in it is
//   focusable, so Tab never lands in it and Space (Fire) never presses it.
// - Copy as text never includes it: the copy text is the frame (ui/copy.ts),
//   and the strip is page DOM outside the frame.
// - The dev group, dev and preview builds only (production compiles it out;
//   tools/dist-check.ts forbids its 'context loss'): F6 to F10 from
//   OPTION_DEFS, Shift+L (dev-keys.ts), N with ?record=1 (dev-keys.ts), and R
//   and T with ?bakeoff=1 (font-trial.ts TRIAL_KEYS). Under ?bakeoff=1 the
//   player group keeps copy and pause only: the harness turns the view, and
//   the game keys drive nothing there. A ?perf=1 run shows no dev group: its
//   strip is production's, so the grid R20's work gates measure is too
//   (core/input/legend.ts legendGroupsWith, which puts the groups together).
// - Built with createElement and textContent and styled through the CSSOM, as
//   the CSP requires (no style attributes, no HTML strings).

import { legendGroupsWith, legendKey, shownKeys, type LegendEntry, type LegendGroup, type LegendKey, type LegendRun } from '../../core/input/legend.ts';
import { OPTION_DEFS } from '../../core/options.ts';
import { CONTEXT_LOSS_KEY, MARK_KEY } from '../dev-keys.ts';
import { TRIAL_KEYS } from '../font-trial.ts';

export type { LegendGroup, LegendRun } from '../../core/input/legend.ts';

/** The strip's accessible name. */
export const LEGEND_LABEL = 'Controls';

const devEntry = (action: string, key: LegendKey): LegendEntry => Object.freeze({ keys: Object.freeze([key]), action });

/** The dev group: nothing in production; in dev and preview builds F6 to F10, Shift+L, N with ?record=1, R and T with ?bakeoff=1. */
function devLegend(run: LegendRun): readonly LegendEntry[] {
  if (!__DEV_TOOLS__) return [];
  return [
    ...OPTION_DEFS.map((d) => devEntry(d.name, legendKey(d.debugKey))),
    devEntry('context loss', CONTEXT_LOSS_KEY),
    ...(run.record ? [devEntry('mark', MARK_KEY)] : []),
    ...(run.bakeoff ? [devEntry('reveal', legendKey(TRIAL_KEYS.reveal)), devEntry('next trial', legendKey(TRIAL_KEYS.next))] : []),
  ];
}

/** The strip's groups for a run: the player's keys (copy and pause only under ?bakeoff=1), then, in dev and preview builds, the dev keys, except with ?perf=1. */
export function legendGroups(run: LegendRun): readonly LegendGroup[] {
  return legendGroupsWith(run, devLegend(run));
}

/** The player's entries of the strip's groups: what the start and pause dialog lists (never the dev keys). */
export function playerEntries(groups: readonly LegendGroup[]): readonly LegendEntry[] {
  return groups.find((g) => g.kind === 'player')?.entries ?? [];
}

/**
 * A key's box: the surrounding font at its size (a kbd defaults to a smaller monospace) and a thin border, kept tight (the
 * strip's height is grid rows). Its side padding is 1 px unless the host sets --legend-key-pad: the strip's 0 under 360 CSS px
 * wide (index.html), so the table still takes three compact lines on a 320 px phone. Its border is 1 px all round unless the
 * host sets --legend-key-border: the strip's side borders only in its compact lines (under 600 px), whose line pitch is less
 * than a full box. The dialog's list keeps the 1 px padding and the full box.
 */
const KBD_STYLE = Object.freeze({
  font: 'inherit', padding: 'var(--legend-key-pad, 0 1px)', borderStyle: 'solid', borderColor: '#777', borderWidth: 'var(--legend-key-border, 1px)', borderRadius: '2px',
});

/**
 * The groups as a list, one item per entry: its keys as kbd elements joined by '/', then its action. Built once; nothing in it
 * changes. Its rows are 2 px apart unless the host sets --legend-gap (the strip's compact lines: none).
 */
export function renderLegend(doc: Document, groups: readonly LegendGroup[]): HTMLUListElement {
  const list = doc.createElement('ul');
  list.setAttribute('role', 'list');
  Object.assign(list.style, {
    listStyle: 'none', margin: '0', padding: '0', display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 'var(--legend-gap, 2px 1ch)',
    userSelect: 'none', webkitUserSelect: 'none',
  });
  for (const g of groups) {
    for (const e of g.entries) {
      const item = doc.createElement('li');
      item.dataset['group'] = g.kind;
      item.style.whiteSpace = 'nowrap';
      if (g.kind === 'dev') item.style.color = '#888';
      shownKeys(e).forEach((k, i) => {
        if (i > 0) item.append('/');
        const kbd = doc.createElement('kbd');
        kbd.textContent = k.label;
        Object.assign(kbd.style, KBD_STYLE);
        item.append(kbd);
      });
      item.append(` ${e.action}`);
      list.append(item);
    }
  }
  return list;
}

export interface LegendUi {
  dispose(): void;
}

/**
 * Mounts the strip into `host` (main.ts: #legend): the groups' list, labelled Controls, in the host's text (index.html #legend:
 * 12 px; on a portrait phone 10 px in compact lines). Its padding is 2 px 4 px unless the host sets --legend-pad (compact: 1 px 4 px).
 */
export function mountLegend(host: HTMLElement, groups: readonly LegendGroup[]): LegendUi {
  const list = renderLegend(host.ownerDocument, groups);
  list.setAttribute('aria-label', LEGEND_LABEL);
  Object.assign(list.style, { padding: 'var(--legend-pad, 2px 4px)', color: '#ccc' });
  host.append(list);
  return { dispose: () => list.remove() };
}
