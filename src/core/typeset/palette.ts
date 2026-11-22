// The GPU palette texture (task 1.2; plan: "Palette"): PAL_W × PAL_ROWS RGBA8,
// built from typeset/palette.gen.ts (tools/gen-palette.ts, from palette.spec.ts).
//
// - Row 0 colour; row 1 mono (a grey with each entry's L).
// - Row 2 the threat preset: row 0 with the 3 creature families replaced.
// - Row 3 the `?cvd=` debug view (dev and preview builds only): row 0 under a
//   protan, deutan or tritan simulation. Without it, a copy of row 0.
// The shader picks one row per frame (uPalRow); paletteRowFor names it.

import type { U8 } from '../cells/buffer.ts';
import { PAL_ROWS, PAL_W, PaletteRow, type PaletteRowId } from '../render/gpu-layout.ts';
import { COLOR_RGB, CVD_KINDS, CVD_RGB, MONO_RGB, THREAT_ENTRIES, THREAT_FG0, THREAT_PRESET_RGB, THREAT_PRESETS } from './palette.gen.ts';

export type ThreatPresetName = (typeof THREAT_PRESETS)[number];
export type CvdKind = (typeof CVD_KINDS)[number];

const ROW_RGB = PAL_W * 3;

function putRow(out: U8, row: number, rgb: ArrayLike<number>, from = 0): void {
  for (let i = 0; i < PAL_W; i++) {
    const o = (row * PAL_W + i) * 4;
    out[o] = rgb[from + i * 3] ?? 0;
    out[o + 1] = rgb[from + i * 3 + 1] ?? 0;
    out[o + 2] = rgb[from + i * 3 + 2] ?? 0;
    out[o + 3] = 255;
  }
}

/**
 * The palette texture bytes for a threat preset (row 2) and an optional `?cvd=`
 * row (row 3, from cvdRow; row 0 when null). Throws on an unknown preset.
 */
export function paletteTexture(preset: ThreatPresetName = 'default', cvd: ArrayLike<number> | null = null): U8 {
  const p = THREAT_PRESETS.indexOf(preset);
  if (p < 0) throw new Error(`unknown threat preset '${String(preset).slice(0, 32)}'`);
  if (cvd !== null && cvd.length !== ROW_RGB) throw new Error(`a cvd row has ${ROW_RGB} bytes`);
  const out = new Uint8Array(PAL_W * PAL_ROWS * 4);
  putRow(out, PaletteRow.color, COLOR_RGB);
  putRow(out, PaletteRow.mono, MONO_RGB);
  putRow(out, PaletteRow.threat, COLOR_RGB);
  for (let i = 0; i < THREAT_ENTRIES; i++) {
    const o = (PaletteRow.threat * PAL_W + THREAT_FG0 + i) * 4;
    const s = (p * THREAT_ENTRIES + i) * 3;
    out[o] = THREAT_PRESET_RGB[s] ?? 0;
    out[o + 1] = THREAT_PRESET_RGB[s + 1] ?? 0;
    out[o + 2] = THREAT_PRESET_RGB[s + 2] ?? 0;
  }
  putRow(out, PaletteRow.cvd, cvd ?? COLOR_RGB);
  return out;
}

/** Row 0 under simulation `kind` (sRGB, 3 bytes per entry), for paletteTexture's row 3. Dev and preview only. */
export const cvdRow = (kind: CvdKind): Uint8Array => CVD_RGB.subarray(CVD_KINDS.indexOf(kind) * ROW_RGB, (CVD_KINDS.indexOf(kind) + 1) * ROW_RGB);

/** `?cvd=p|d|t` → the simulation, or null for anything else. */
export const parseCvd = (v: string | null): CvdKind | null => (v === 'p' || v === 'd' || v === 't' ? v : null);

export interface PaletteRowInput {
  readonly mono: boolean;
  readonly threatPreset?: ThreatPresetName;
  /** The `?cvd=` debug view (dev and preview only). */
  readonly cvd?: CvdKind | null;
}

/** The palette row to draw with: the `?cvd=` view, then mono, then a non-default threat preset, else colour. */
export function paletteRowFor(o: PaletteRowInput): PaletteRowId {
  if (o.cvd !== undefined && o.cvd !== null) return PaletteRow.cvd;
  if (o.mono) return PaletteRow.mono;
  return o.threatPreset !== undefined && o.threatPreset !== 'default' ? PaletteRow.threat : PaletteRow.color;
}
