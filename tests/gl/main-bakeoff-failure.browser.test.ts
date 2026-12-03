// src/web/main.ts booted with ?bakeoff=1, the font-trial harness (dev and
// preview builds), on a bakeoff level the parser refuses, in Chromium and
// WebKit, on index.html's own style and #shell (tests/gl/page.ts), with
// index.html's #app after the shell. core/trial/bakeoff.ts is mocked so that
// createBakeoff gets the level main.ts passes, levels/bakeoff.txt, with its
// first line end a lone CR: the real parser refuses it at 1:28
// (core/level/format.ts), and the real createBakeoff throws a RangeError at
// boot, before the renderer and the dialog exist. The mock is the test's own;
// no production hook forces it. main.ts boots when it is imported, once per
// test file (tests/gl/main-start-failure.browser.test.ts boots it on a level
// createSession refuses).
//
// - The import resolves: main.ts catches the RangeError, where it threw out
//   of the import and left #app empty.
// - The text screen says so, as for a level createSession refuses: #app reads
//   'glyph could not start.' and the RangeError's message, with the line and
//   column the parser gave.
// - It is seen: #shell is hidden and no dialog was mounted, so #app is what
//   the page shows where its text is (the control: with the shell shown, the
//   shell covers it).
// - No error event.

import { beforeAll, describe, expect, it, vi } from 'vitest';
import bakeoffText from '../../levels/bakeoff.txt?raw';
import { parseLevel, type Level } from '../../src/core/level/format.ts';
import type { BakeoffConfig } from '../../src/core/trial/bakeoff.ts';
import { DIALOG_ID } from '../../src/web/ui/dialog.ts';
import { mountPage, type PageLayout } from './page.ts';

/** The run's params, as main.ts reads them (dev and preview builds; the browser tests are dev builds). */
const QUERY = 'bakeoff=1';

/** The level as the mock hands it on: its first line end a lone CR (hoisted with the mock). */
const { loneCr } = vi.hoisted(() => ({ loneCr: (level: string): string => level.replace('\n', '\r') }));

vi.mock(import('../../src/core/trial/bakeoff.ts'), async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, createBakeoff: (level: string | Level, cfg: BakeoffConfig) => real.createBakeoff(typeof level === 'string' ? loneCr(level) : level, cfg) };
});

let page: PageLayout;
let app: HTMLElement;
/** The error events the page saw from the import on. */
const errors: string[] = [];
/** What the import of main.ts threw, if it threw. */
let threw: unknown = null;

/** The element the page shows within #app's first line. */
function shownAtApp(): Element | null {
  const r = app.getBoundingClientRect();
  return document.elementFromPoint(r.left + Math.min(r.width / 2, 40), r.top + Math.min(r.height / 2, 8));
}

beforeAll(async () => {
  page = await mountPage(667, 375);
  // index.html's #app, after #shell: main.ts looks it up when it is imported.
  app = document.createElement('div');
  app.id = 'app';
  page.shell.after(app);
  window.addEventListener('error', (e) => errors.push(e.message));
  // main.ts reads the query once, at boot, from its first 256 characters: the run's params go first, and the frame's URL comes back after.
  const url = location.href;
  history.replaceState(history.state, '', `?${QUERY}&${location.search.slice(1)}`);
  try {
    await import('../../src/web/main.ts');
  } catch (err) {
    threw = err;
  } finally {
    history.replaceState(history.state, '', url);
  }
  // Two frames more, for anything the boot would deliver late.
  for (let i = 0; i < 2; i++) await new Promise((r) => requestAnimationFrame(r));
});

describe('main.ts when the bakeoff scene cannot be made', () => {
  it('the mock hands createBakeoff the bakeoff level with its first line end a lone CR, which the parser refuses at 1:28', () => {
    expect(parseLevel(bakeoffText).ok, 'the level as committed').toBe(true);
    expect(parseLevel(loneCr(bakeoffText))).toEqual({ ok: false, line: 1, col: 28, reason: 'non-printable or non-ASCII character' });
  });

  it('the import resolves: main.ts catches the RangeError at boot', () => {
    expect(threw === null ? null : String(threw)).toBeNull();
  });

  it("the text screen says so: 'glyph could not start.' and the RangeError's message, with the parser's line and column", () => {
    expect(app.textContent).toBe('glyph could not start. bakeoff level error at 1:28: non-printable or non-ASCII character');
  });

  it('it is seen: the shell is hidden and no dialog was mounted, so #app is what the page shows there; with the shell shown, the shell covers it (the control)', () => {
    expect(page.shell.hidden, 'the shell is hidden').toBe(true);
    expect(getComputedStyle(page.shell).display).toBe('none');
    expect(document.getElementById(DIALOG_ID), 'no dialog').toBeNull();
    expect(getComputedStyle(app).display).not.toBe('none');
    expect(app.getBoundingClientRect().height).toBeGreaterThan(0);
    expect(shownAtApp(), 'the page shows #app').toBe(app);
    page.shell.hidden = false;
    try {
      expect(page.shell.contains(shownAtApp()), 'the shell covers #app').toBe(true);
    } finally {
      page.shell.hidden = true;
    }
  });

  it('no error event', () => {
    expect(errors).toEqual([]);
  });
});
