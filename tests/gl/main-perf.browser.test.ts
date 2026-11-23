// src/web/main.ts booted with ?perf=1, an R20 perf run's URL, in Chromium and
// WebKit, on index.html's own style and #shell (tests/gl/page.ts), at the CSS
// size of a portrait phone preset. main.ts boots when it is imported, once per
// test file (tests/gl/main.browser.test.ts boots it with ?record=1&bakeoff=1);
// the tests run in order, on the one boot.
//
// - The key legend is production's: the player's keys, never the dev group
//   the other dev and preview runs show (core/input/legend.ts
//   legendGroupsWith), and the start dialog lists the same keys. So the grid
//   the run measures is production's: its first layout is the grid that
//   production's strip leaves of this view, measured before the boot
//   (negative control: the dev strip, measured the same way, leaves fewer
//   rows).

import { beforeAll, describe, expect, it } from 'vitest';
import { PLAYER_LEGEND, playerLegend, type LegendEntry } from '../../src/core/input/legend.ts';
import { LAYOUT_PRESETS } from '../../src/core/layout/presets.ts';
import { solveLayout } from '../../src/core/layout/solve.ts';
import { DIALOG_ID } from '../../src/web/ui/dialog.ts';
import { legendGroups, mountLegend, type LegendGroup } from '../../src/web/ui/legend.ts';
import { mountPage, type PageLayout } from './page.ts';

/** The run's params, as main.ts reads them (dev and preview builds; the browser tests are dev builds). */
const QUERY = 'perf=1';
/** The portrait phone preset whose CSS size the page takes. */
const PRESET = 'pixel4a-portrait';

/** Production's strip: the player's keys (production compiles the dev group out: tests/build/dist.test.ts). */
const PRODUCTION: readonly LegendGroup[] = [{ kind: 'player', entries: playerLegend({ gameKeys: true }) }];

/** The view a strip leaves, and the strip's height, in CSS px. */
interface View {
  readonly w: number;
  readonly h: number;
  readonly strip: number;
}

/** The first layout main.ts applied (dev builds write it to #stage's data-layout), with the page as it was then. */
interface FirstLayout extends View {
  readonly layout: string;
}

let page: PageLayout;
let first: FirstLayout | null = null;
/** Measured before the boot: the view production's strip leaves at this size, and the one a dev run's strip leaves. */
let production: View;
let dev: View;

const rect = (el: Element): DOMRect => el.getBoundingClientRect();
/** An entry as the strip prints it: its key labels joined by '/', then its action. */
const line = (e: LegendEntry): string => `${e.keys.map((k) => k.label).join('/')} ${e.action}`;
const viewNow = (): View => ({ w: rect(page.view).width, h: rect(page.view).height, strip: rect(page.legend).height });
/** The grid the solver gives a view of w x h CSS px at this dpr, as main.ts measures the stage (device px, rounded). */
const gridOf = (v: View): [number, number] => {
  const L = solveLayout({ devW: Math.round(v.w * devicePixelRatio), devH: Math.round(v.h * devicePixelRatio) });
  return [L.cols, L.rows];
};

/** Resolves when `cond` holds, polling each task; rejects after 5 s. */
async function until(cond: () => boolean, what: string): Promise<void> {
  const t0 = performance.now();
  while (!cond()) {
    if (performance.now() - t0 > 5000) throw new Error(`${what}: not within 5 s`);
    await new Promise((r) => setTimeout(r, 0));
  }
}

beforeAll(async () => {
  const p = LAYOUT_PRESETS[PRESET];
  if (p === undefined) throw new Error(`no ${PRESET}`);
  page = await mountPage(Math.floor(p.devW / p.dpr), Math.floor(p.devH / p.dpr));
  // Before the boot, each strip in #legend in turn, then removed: what it leaves of the view.
  const measure = (groups: readonly LegendGroup[]): View => {
    const ui = mountLegend(page.legend, groups);
    const v = viewNow();
    ui.dispose();
    return v;
  };
  production = measure(PRODUCTION);
  dev = measure(legendGroups({ record: false, bakeoff: false, perf: false }));
  const seen = new MutationObserver((records) => {
    if (first !== null) return;
    // The first data-layout: the old value of the second change if two came in one task.
    const layout = records[1]?.oldValue ?? page.stage.dataset['layout'];
    if (layout === undefined) return;
    first = { layout, ...viewNow() };
    seen.disconnect();
  });
  seen.observe(page.stage, { attributes: true, attributeFilter: ['data-layout'], attributeOldValue: true });
  // main.ts reads the query once, at boot, from its first 256 characters: the run's params go first, and the frame's URL comes back after.
  const url = location.href;
  history.replaceState(history.state, '', `?${QUERY}&${location.search.slice(1)}`);
  try {
    await import('../../src/web/main.ts');
  } finally {
    history.replaceState(history.state, '', url);
  }
  await until(() => first !== null, 'the first layout');
});

describe('main.ts with ?perf=1, on a portrait phone', () => {
  it("the key legend is production's, the player's keys with no dev group, and the start dialog lists the same", () => {
    const strip = [...page.legend.querySelectorAll('li')].map((li) => [li.dataset['group'], li.textContent]);
    expect(strip).toEqual(PLAYER_LEGEND.map((e) => ['player', line(e)]));
    const listed = [...(document.getElementById(DIALOG_ID)?.querySelectorAll('[role="list"] li') ?? [])].map((li) => li.textContent);
    expect(listed).toEqual(PLAYER_LEGEND.map(line));
  });

  it("its first layout is the grid production's strip leaves of this view; the dev strip leaves fewer rows (the control)", () => {
    if (first === null) throw new Error('no layout');
    const at = first;
    const what = `the first layout ${at.layout}; production's strip ${production.strip} CSS px, the dev strip ${dev.strip}`;
    expect(at.strip, what).toBe(production.strip);
    expect(at.h, what).toBe(production.h);
    const m = /\bgrid=(\d+)x(\d+) /.exec(at.layout);
    expect(m, what).not.toBeNull();
    expect([Number(m?.[1]), Number(m?.[2])], what).toEqual(gridOf(production));
    expect(dev.strip, what).toBeGreaterThan(production.strip);
    expect(gridOf(dev)[1], what).toBeLessThan(gridOf(production)[1]);
  });
});
