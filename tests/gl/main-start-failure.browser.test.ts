// src/web/main.ts booted on a level the parser refuses, in Chromium and WebKit,
// on index.html's own style and #shell (tests/gl/page.ts), with index.html's
// #app after the shell. core/session.ts is mocked so that createSession gets
// the level main.ts passes, levels/typesetter-test.txt, with its first line
// end a lone CR: the real parser refuses it at 1:36 (core/level/format.ts),
// and the real createSession throws a SessionError at the first layout, the
// failure a checkout with CRLF line ends gave before the parser read a CRLF
// as LF. The mock is the test's own; no production hook forces it. main.ts
// boots when it is imported, once per test file (tests/gl/main.browser.test.ts
// boots it on the real level).
//
// - The text screen says so, as it says 'glyph needs WebGL2.' when the
//   renderer fails: #app reads 'glyph could not start.' and the SessionError's
//   message, with the line and column the parser gave.
// - It is seen: #shell is hidden and the start dialog is gone, so #app is what
//   the page shows where its text is (the control: with the shell shown, as
//   it was before the fix, the shell covers it).
// - No error event: main.ts stops measuring the stage before it hides it,
//   from inside the measurer's callback, so no resize is left undelivered.

import { beforeAll, describe, expect, it, vi } from 'vitest';
import levelText from '../../levels/typesetter-test.txt?raw';
import { parseLevel } from '../../src/core/level/format.ts';
import type { SessionConfig } from '../../src/core/session.ts';
import { DIALOG_ID } from '../../src/web/ui/dialog.ts';
import { mountPage, type PageLayout } from './page.ts';

/** The level as the mock hands it on: its first line end a lone CR (hoisted with the mock). */
const { loneCr } = vi.hoisted(() => ({ loneCr: (level: string): string => level.replace('\n', '\r') }));

vi.mock(import('../../src/core/session.ts'), async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, createSession: (cfg: SessionConfig) => real.createSession({ ...cfg, level: loneCr(cfg.level) }) };
});

let page: PageLayout;
let app: HTMLElement;
/** The error events the page saw from the import on. */
const errors: string[] = [];

/** Resolves when `cond` holds, polling each task; rejects after 5 s. */
async function until(cond: () => boolean, what: string): Promise<void> {
  const t0 = performance.now();
  while (!cond()) {
    if (performance.now() - t0 > 5000) throw new Error(`${what}: not within 5 s`);
    await new Promise((r) => setTimeout(r, 0));
  }
}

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
  await import('../../src/web/main.ts');
  await until(() => app.textContent !== '', 'the text screen');
  // Two frames more, for a resize the measurer would deliver late.
  for (let i = 0; i < 2; i++) await new Promise((r) => requestAnimationFrame(r));
});

describe('main.ts when the game cannot start', () => {
  it('the mock hands createSession the test level with its first line end a lone CR, which the parser refuses at 1:36', () => {
    expect(parseLevel(levelText).ok, 'the level as committed').toBe(true);
    expect(parseLevel(loneCr(levelText))).toEqual({ ok: false, line: 1, col: 36, reason: 'non-printable or non-ASCII character' });
  });

  it("the text screen says so: 'glyph could not start.' and the SessionError's message, with the parser's line and column", () => {
    expect(app.textContent).toBe('glyph could not start. level error at 1:36: non-printable or non-ASCII character');
  });

  it('it is seen: the shell is hidden and the start dialog gone, so #app is what the page shows there; with the shell shown, the shell covers it (the control)', () => {
    expect(page.shell.hidden, 'the shell is hidden').toBe(true);
    expect(getComputedStyle(page.shell).display).toBe('none');
    expect(document.getElementById(DIALOG_ID), 'the dialog is gone').toBeNull();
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

  it('no error event: the stage is hidden from inside the measurer, which stops first, so no resize is left undelivered', () => {
    expect(errors).toEqual([]);
  });
});
