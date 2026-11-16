// Ships the font notice with the page (plan: "Size (origin R21) and build"):
// a single-file distribution must carry the full Spleen BSD-2 text, so it is
// mounted into the document, hidden, as text (never HTML). public/LICENSES.txt
// carries the same notice for hosts that serve it.

import { FONT_CREDITS } from '../core/font/credits.ts';

export function mountCredits(doc: Document): HTMLElement {
  const pre = doc.createElement('pre');
  pre.id = 'credits';
  pre.hidden = true;
  pre.textContent = FONT_CREDITS;
  doc.body.append(pre);
  return pre;
}
