// The page's visibility, the input of PAUSE_HIDDEN (plan: "Browser lifecycle
// and input"): visibilitychange, and pagehide/pageshow for the bfcache. There
// are no unload handlers, so bfcache keeps working. main.ts and the browser
// test harness (harness.ts) pause on it the same way.

/**
 * Calls `change(hidden)` on visibilitychange (document.hidden), on pagehide
 * (true) and on pageshow (document.hidden, after `pageshow()`, where main.ts
 * re-measures the layout). Returns the function that removes the listeners.
 */
export function watchVisibility(doc: Document, win: Window, change: (hidden: boolean) => void, pageshow?: () => void): () => void {
  const onVisibility = (): void => change(doc.hidden);
  const onHide = (): void => change(true);
  const onShow = (): void => {
    pageshow?.();
    change(doc.hidden);
  };
  doc.addEventListener('visibilitychange', onVisibility);
  win.addEventListener('pagehide', onHide);
  win.addEventListener('pageshow', onShow);
  return () => {
    doc.removeEventListener('visibilitychange', onVisibility);
    win.removeEventListener('pagehide', onHide);
    win.removeEventListener('pageshow', onShow);
  };
}
