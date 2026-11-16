// The one Schmitt trigger used by every hysteresis band (texture switch distance,
// layout rows, ...). Off → on when x ≥ hi; on → off when x ≤ lo; inside the band
// the previous state holds, so a value that wobbles inside it never toggles.

export interface SchmittBand {
  readonly lo: number;
  readonly hi: number;
}

export function schmittBand(lo: number, hi: number): SchmittBand {
  if (!(lo < hi)) throw new RangeError(`schmitt band needs lo < hi, got ${lo}..${hi}`);
  return Object.freeze({ lo, hi });
}

export function schmitt(on: boolean, x: number, band: SchmittBand): boolean {
  if (x >= band.hi) return true;
  if (x <= band.lo) return false;
  return on;
}
