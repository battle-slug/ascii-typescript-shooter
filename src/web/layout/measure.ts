// Stage measurement in device pixels (plan: "Layout solver" steps 1 and 6).
// Only measures: the grid math is src/core/layout/solve.ts.
//
// - ResizeObserver with device-pixel-content-box where it exists, distrusted
//   when it equals the CSS content box while dpr ≥ 1.25 (emulators report CSS
//   pixels there); otherwise round(contentBox × devicePixelRatio), as on Safari.
// - A matchMedia resolution query re-measures on a DPR-only change, which
//   Safari's ResizeObserver does not report, and is re-armed after every change.
// - The callback runs synchronously inside the ResizeObserver or media-query
//   callback, so the caller can apply the layout and re-render before that paint.

export type SizeListener = (devW: number, devH: number) => void;

export interface Measurer {
  /** Re-measures now (pageshow, debug), calling the listener synchronously. */
  remeasure(): void;
  dispose(): void;
}

/** Device-pixel size of a ResizeObserver entry (the plan's distrust rule). */
export function devicePixels(e: ResizeObserverEntry, dpr: number): [number, number] {
  const cb = e.contentBoxSize[0];
  const d = e.devicePixelContentBoxSize?.[0];
  if (cb === undefined) return [Math.round(e.contentRect.width * dpr), Math.round(e.contentRect.height * dpr)];
  if (d !== undefined && !(dpr >= 1.25 && Math.abs(d.inlineSize - cb.inlineSize) < 1)) return [d.inlineSize, d.blockSize];
  return [Math.round(cb.inlineSize * dpr), Math.round(cb.blockSize * dpr)];
}

export function observeStage(el: HTMLElement, onSize: SizeListener): Measurer {
  let mq: MediaQueryList | null = null;
  const fromRect = (): void => {
    const dpr = window.devicePixelRatio || 1;
    const r = el.getBoundingClientRect();
    onSize(Math.round(r.width * dpr), Math.round(r.height * dpr));
  };
  const ro = new ResizeObserver((entries) => {
    const e = entries[entries.length - 1];
    if (e === undefined) return;
    const [w, h] = devicePixels(e, window.devicePixelRatio || 1);
    onSize(w, h);
  });
  try {
    ro.observe(el, { box: 'device-pixel-content-box' });
  } catch {
    ro.observe(el, { box: 'content-box' });
  }
  const onDprChange = (): void => {
    arm();
    fromRect();
  };
  function arm(): void {
    mq?.removeEventListener('change', onDprChange);
    mq = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    mq.addEventListener('change', onDprChange, { once: true });
  }
  arm();
  return {
    remeasure: fromRect,
    dispose() {
      ro.disconnect();
      mq?.removeEventListener('change', onDprChange);
      mq = null;
    },
  };
}
