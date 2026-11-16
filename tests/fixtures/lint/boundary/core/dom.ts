// window and document in comments are fine; so is 'navigator' in a string.
export const w = window.innerWidth;
export const el = document.createElement('div');
export const g = globalThis.location;
export function raf(cb: () => void): number {
  return requestAnimationFrame(cb);
}
export const gl: WebGL2RenderingContext | null = null;
export const node: HTMLCanvasElement | null = null;
// DOM global names are reserved in src/core: a local that shadows one is still flagged.
export const shadow = (location: number): number => location;
