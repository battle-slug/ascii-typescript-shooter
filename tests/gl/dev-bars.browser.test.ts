// The dev bars (dev and preview builds), in Chromium and WebKit.
//
// - They give the keyboard back to the game: the keyboard (input/devices.ts)
//   ignores keys aimed at a button, so a bar's button that kept the focus after
//   a click would swallow the game keys until the player clicked the page.
//   After a real click on a button of the ?record=1 replay bar, the ?perf=1 bar
//   or the ?bakeoff=1 trial bar, no button has the focus and W reaches the
//   controls.
// - The bottom bars (the replay bar, the trial bar) mount in the 3D view
//   (main.ts: #view), at its bottom, so they never cover the key legend below
//   it, and they stay usable over the open start and pause dialog.

import { afterEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { createControls } from '../../src/core/input/controls.ts';
import { PLAYER_LEGEND } from '../../src/core/input/legend.ts';
import { DEFAULT_RENDER_OPTIONS } from '../../src/core/options.ts';
import { createIntentRecorder, recordingHeader } from '../../src/core/replay/recorder.ts';
import { Button } from '../../src/core/sim/input.ts';
import { createBakeoff } from '../../src/core/trial/bakeoff.ts';
import { DEFAULT_TRIAL_SEED } from '../../src/core/trial/trials.ts';
import { mountTrialUi, TRIAL_UI_ID } from '../../src/web/font-trial.ts';
import { attachDevices } from '../../src/web/input/devices.ts';
import { createRecorder, mountRecorderUi } from '../../src/web/perf/recorder.ts';
import { mountReplayUi, REPLAY_UI_ID } from '../../src/web/replay-ui.ts';
import { mountDialog } from '../../src/web/ui/dialog.ts';
import { level } from '../determinism/shared.ts';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const f of cleanups.splice(0).reverse()) f();
});

/** navigator.clipboard.writeText resolves, for the copy buttons. */
function stubClipboard(): void {
  const writeText = (): Promise<void> => Promise.resolve();
  const nav = navigator as { clipboard?: Clipboard };
  if (nav.clipboard === undefined) {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    cleanups.push(() => delete (navigator as { clipboard?: unknown }).clipboard);
  } else {
    const clip = nav.clipboard;
    Object.defineProperty(clip, 'writeText', { configurable: true, value: writeText });
    cleanups.push(() => delete (clip as { writeText?: unknown }).writeText);
  }
}

/** Clicks the bar's button labelled `label` for real, then holds W: the controls must get it. */
async function clickThenW(label: string): Promise<void> {
  const controls = createControls();
  const devices = attachDevices(controls, () => true);
  cleanups.push(() => devices.dispose());
  const b = [...document.querySelectorAll('button')].find((x) => x.textContent === label);
  expect(b, label).toBeDefined();
  if (b === undefined) return;
  await userEvent.click(b, { timeout: 5000 });
  expect(document.activeElement, `${label}: no button keeps the focus`).not.toBeInstanceOf(HTMLButtonElement);
  await userEvent.keyboard('{w>}');
  expect(controls.pending.held, `${label}: W reaches the game`).toBe(Button.Forward);
  await userEvent.keyboard('{/w}');
}

/** A 3D view as main.ts lays it out (#view: positioned, a strip below it), with the start dialog open over it; inside the test frame's 414 px width. */
function viewWithDialog(): { view: HTMLElement; below: HTMLElement } {
  const page = document.createElement('div');
  Object.assign(page.style, { position: 'fixed', left: '0', top: '0', width: '400px', height: '360px', display: 'flex', flexDirection: 'column' });
  const view = document.createElement('div');
  Object.assign(view.style, { position: 'relative', flex: '1', minHeight: '0' });
  const below = document.createElement('div');
  Object.assign(below.style, { flex: 'none', height: '30px' });
  page.append(view, below);
  document.body.append(page);
  const dialog = mountDialog(view, { opened: () => {}, closed: () => {}, modalOpen: () => false, pauseOnLeave: false, keys: PLAYER_LEGEND });
  cleanups.push(() => {
    dialog.dispose();
    page.remove();
  });
  return { view, below };
}

/** The bar is in the view, along its bottom edge, and clear of the strip below it. */
function atViewBottom(id: string, view: HTMLElement, below: HTMLElement): void {
  const bar = document.getElementById(id);
  expect(bar?.parentElement, id).toBe(view);
  const r = bar?.getBoundingClientRect();
  const v = view.getBoundingClientRect();
  expect(r, id).toBeDefined();
  if (r === undefined) return;
  expect(r.top >= v.top && r.bottom <= v.bottom && r.left >= v.left && r.right <= v.right, `${id} inside the view: ${JSON.stringify(r)}`).toBe(true);
  expect(v.bottom - r.bottom, `${id} at the view's bottom`).toBeLessThanOrEqual(8);
  expect(r.bottom, `${id} clear of the strip below`).toBeLessThanOrEqual(below.getBoundingClientRect().top);
}

describe('the bottom dev bars mount in the 3D view, over the dialog and off the strip below', () => {
  it('the ?record=1 replay bar: inside the view at its bottom, usable over the open dialog', async () => {
    stubClipboard();
    const { view, below } = viewWithDialog();
    cleanups.push(mountReplayUi(createIntentRecorder(), () => recordingHeader({ level: 'typesetter-test', seed: 0, layout: 'pixel4a-portrait', options: DEFAULT_RENDER_OPTIONS, degradeStep: 0, build: 'dev' }), view));
    atViewBottom(REPLAY_UI_ID, view, below);
    // A real click: it fails if anything, such as the dialog, covers the button.
    await clickThenW('copy replay');
  });

  it('the ?bakeoff=1 trial bar: inside the view at its bottom, usable over the open dialog', async () => {
    const { view, below } = viewWithDialog();
    const b = createBakeoff(level('bakeoff'), { seed: DEFAULT_TRIAL_SEED, font: 'spleen-6x12', layout: 'measured' });
    b.select(0);
    mountTrialUi(b, () => 0, view);
    cleanups.push(() => document.getElementById(TRIAL_UI_ID)?.remove());
    atViewBottom(TRIAL_UI_ID, view, below);
    await clickThenW('next trial (T)');
  });
});

describe('the dev bars give the keyboard back after a click', () => {
  it('the ?record=1 replay bar', async () => {
    stubClipboard();
    cleanups.push(mountReplayUi(createIntentRecorder(), () => recordingHeader({ level: 'typesetter-test', seed: 0, layout: 'pixel4a-portrait', options: DEFAULT_RENDER_OPTIONS, degradeStep: 0, build: 'dev' })));
    await clickThenW('copy replay');
  });

  it('the ?perf=1 bar', async () => {
    stubClipboard();
    const r = createRecorder({ requestedTier: 60, dpr: 1, devW: 800, devH: 600, layout: 'test' }, 64);
    cleanups.push(() => r.dispose());
    cleanups.push(mountRecorderUi(r, () => 'mid'));
    await clickThenW('copy perf');
  });

  it('the ?bakeoff=1 trial bar', async () => {
    const b = createBakeoff(level('bakeoff'), { seed: DEFAULT_TRIAL_SEED, font: 'spleen-6x12', layout: 'measured' });
    b.select(0);
    mountTrialUi(b, () => 0);
    cleanups.push(() => document.getElementById('glyph-trial-ui')?.remove());
    await clickThenW('next trial (T)');
  });
});
