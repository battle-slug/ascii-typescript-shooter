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
//   '/', then its action (W/Up forward). An item never splits across lines;
//   the list wraps between items.
// - Its height comes out of the grid's rows: at most 3 on every layout preset
//   and on a 320 px phone (tests/gl/legend.browser.test.ts). The text size is
//   the page's (index.html #legend): 12 px, one or two lines; on a portrait
//   phone (under 480 CSS px wide) 10 px, two lines where 12 px would take
//   three; under 360 px (a 320 px phone, narrower than the device matrix) 9 px
//   in key boxes with no side padding (--legend-key-pad), still two lines. The
//   exception: at scale 1 on a 2x phone (568x320) 3 rows are 18 CSS px, less
//   than one line, and the strip's two lines cost 6.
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
//   the game keys drive nothing there.
// - Built with createElement and textContent and styled through the CSSOM, as
//   the CSP requires (no style attributes, no HTML strings).

import { legendKey, playerLegend, type LegendEntry, type LegendKey } from '../../core/input/legend.ts';
import { OPTION_DEFS } from '../../core/options.ts';
import { CONTEXT_LOSS_KEY, MARK_KEY } from '../dev-keys.ts';
import { TRIAL_KEYS } from '../font-trial.ts';

/** The strip's accessible name. */
export const LEGEND_LABEL = 'Controls';

/** A group of entries: the player's keys, or the dev and preview keys. */
export interface LegendGroup {
  readonly kind: 'player' | 'dev';
  readonly entries: readonly LegendEntry[];
}

/** What the run changes: ?record=1 (N marks a tick) and ?bakeoff=1 (R and T run the trials, the game keys drive nothing). */
export interface LegendRun {
  readonly record: boolean;
  readonly bakeoff: boolean;
}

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

/** The strip's groups for a run: the player's keys (copy and pause only under ?bakeoff=1), then, in dev and preview builds, the dev keys. */
export function legendGroups(run: LegendRun): readonly LegendGroup[] {
  const player: LegendGroup = { kind: 'player', entries: playerLegend({ gameKeys: !run.bakeoff }) };
  const dev = devLegend(run);
  return dev.length === 0 ? [player] : [player, { kind: 'dev', entries: dev }];
}

/** The player's entries of the strip's groups: what the start and pause dialog lists (never the dev keys). */
export function playerEntries(groups: readonly LegendGroup[]): readonly LegendEntry[] {
  return groups.find((g) => g.kind === 'player')?.entries ?? [];
}

/**
 * A key's box: the surrounding font at its size (a kbd defaults to a smaller monospace) and a thin border, kept tight (the
 * strip's height is grid rows). Its side padding is 1 px unless the host sets --legend-key-pad: the strip's 0 under 360 CSS px
 * wide (index.html), so the table still takes two lines on a 320 px phone; the dialog's list keeps the 1 px.
 */
const KBD_STYLE = Object.freeze({ font: 'inherit', padding: 'var(--legend-key-pad, 0 1px)', border: '1px solid #777', borderRadius: '2px' });

/** The groups as a list, one item per entry: its keys as kbd elements joined by '/', then its action. Built once; nothing in it changes. */
export function renderLegend(doc: Document, groups: readonly LegendGroup[]): HTMLUListElement {
  const list = doc.createElement('ul');
  list.setAttribute('role', 'list');
  Object.assign(list.style, {
    listStyle: 'none', margin: '0', padding: '0', display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '2px 1ch',
    userSelect: 'none', webkitUserSelect: 'none',
  });
  for (const g of groups) {
    for (const e of g.entries) {
      const item = doc.createElement('li');
      item.dataset['group'] = g.kind;
      item.style.whiteSpace = 'nowrap';
      if (g.kind === 'dev') item.style.color = '#888';
      e.keys.forEach((k, i) => {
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

/** Mounts the strip into `host` (main.ts: #legend): the groups' list, labelled Controls, in the host's text (index.html #legend: 12 px, 10 px on a portrait phone). */
export function mountLegend(host: HTMLElement, groups: readonly LegendGroup[]): LegendUi {
  const list = renderLegend(host.ownerDocument, groups);
  list.setAttribute('aria-label', LEGEND_LABEL);
  Object.assign(list.style, { padding: '2px 4px', color: '#ccc' });
  host.append(list);
  return { dispose: () => list.remove() };
}
