// The dev bars give the keyboard back to the game (dev and preview builds), in
// Chromium and WebKit: the keyboard (input/devices.ts) ignores keys aimed at a
// button, so a bar's button that kept the focus after a click would swallow the
// game keys until the player clicked the page. After a real click on a button
// of the ?record=1 replay bar, the ?perf=1 bar or the ?bakeoff=1 trial bar, no
// button has the focus and W reaches the controls.

import { afterEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { createControls } from '../../src/core/input/controls.ts';
import { DEFAULT_RENDER_OPTIONS } from '../../src/core/options.ts';
import { createIntentRecorder, recordingHeader } from '../../src/core/replay/recorder.ts';
import { Button } from '../../src/core/sim/input.ts';
import { createBakeoff } from '../../src/core/trial/bakeoff.ts';
import { DEFAULT_TRIAL_SEED } from '../../src/core/trial/trials.ts';
import { mountTrialUi } from '../../src/web/font-trial.ts';
import { attachDevices } from '../../src/web/input/devices.ts';
import { createRecorder, mountRecorderUi } from '../../src/web/perf/recorder.ts';
import { mountReplayUi } from '../../src/web/replay-ui.ts';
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
  await userEvent.click(b);
  expect(document.activeElement, `${label}: no button keeps the focus`).not.toBeInstanceOf(HTMLButtonElement);
  await userEvent.keyboard('{w>}');
  expect(controls.pending.held, `${label}: W reaches the game`).toBe(Button.Forward);
  await userEvent.keyboard('{/w}');
}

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
