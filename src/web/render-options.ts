// The GPU sink's side of the render options (core/options.ts): the palette row
// each frame draws with, and the palette texture's rows 2 (the threat preset)
// and 3 (the ?cvd= view). The CPU frame does not depend on them (it carries
// them as FrameMeta.options bits), so a change takes effect on the next draw,
// with no reload. main.ts and the browser harness both go through it.
//
// The ?cvd= rows are dev and preview only: behind __DEV_TOOLS__ they are
// compiled out of production (tests/build/dist.test.ts).

import type { RenderOptions } from '../core/options.ts';
import { cvdRow, paletteRowFor, paletteTexture } from '../core/typeset/palette.ts';
import type { U8 } from '../core/cells/buffer.ts';

/** The palette texture bytes for these options (row 2 their threat preset, row 3 their cvd view). */
export function paletteFor(o: RenderOptions): U8 {
  return paletteTexture(o.threatPreset, __DEV_TOOLS__ && o.cvd !== null ? cvdRow(o.cvd) : null);
}

interface PaletteSink {
  setPaletteRow(row: number): void;
  setPalette(bytes: U8): void;
}

/**
 * Returns apply(options): sets the sink's palette row, and rewrites the palette
 * texture only when the threat preset or the cvd view changed. `initial` is
 * what the sink was created with (paletteFor(initial)).
 */
export function createPaletteSync(initial: RenderOptions): (sink: PaletteSink, o: RenderOptions) => void {
  let preset = initial.threatPreset;
  let cvd = initial.cvd;
  return (sink, o) => {
    if (o.threatPreset !== preset || o.cvd !== cvd) {
      preset = o.threatPreset;
      cvd = o.cvd;
      sink.setPalette(paletteFor(o));
    }
    sink.setPaletteRow(paletteRowFor({ mono: o.mono, threatPreset: o.threatPreset, cvd: __DEV_TOOLS__ ? o.cvd : null }));
  };
}
