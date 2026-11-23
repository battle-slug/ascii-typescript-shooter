// The page's own layout for browser tests: index.html's style and #shell,
// imported raw, in a test frame set to a size in CSS px. It is the page as
// main.ts finds it (the stage unhidden, as boot() does), so a test measures
// what the page lays out rather than a copy of its CSS.

import { page } from 'vitest/browser';
import pageHtml from '../../index.html?raw';

export interface PageLayout {
  readonly shell: HTMLElement;
  readonly view: HTMLElement;
  readonly stage: HTMLElement;
  readonly hint: HTMLElement;
  readonly legend: HTMLElement;
  /** Removes the style and the shell (restoreFrame gives the frame its size back). */
  dispose(): void;
}

/** The test frame's own size, before any test sets one. */
const FRAME = { w: innerWidth, h: innerHeight };

/** Sets the test frame to w x h CSS px, then adds index.html's style and #shell to the document. */
export async function mountPage(w: number, h: number): Promise<PageLayout> {
  await page.viewport(w, h);
  const parsed = new DOMParser().parseFromString(pageHtml, 'text/html');
  const shell = parsed.getElementById('shell');
  if (shell === null) throw new Error('index.html has no #shell');
  const style = document.createElement('style');
  style.textContent = parsed.querySelector('style')?.textContent ?? '';
  document.head.append(style);
  document.body.prepend(document.adoptNode(shell));
  const get = (id: string): HTMLElement => {
    const el = document.getElementById(id);
    if (el === null) throw new Error(`index.html has no #${id}`);
    return el;
  };
  const stage = get('stage');
  stage.removeAttribute('hidden');
  return {
    shell,
    view: get('view'),
    stage,
    hint: get('hint'),
    legend: get('legend'),
    dispose() {
      shell.remove();
      style.remove();
    },
  };
}

/** Gives the test frame its own size back. */
export const restoreFrame = (): Promise<void> => page.viewport(FRAME.w, FRAME.h);
