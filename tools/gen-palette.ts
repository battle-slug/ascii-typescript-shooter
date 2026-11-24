// Palette v0: OKLCH spec → runtime rows and test metadata (task 1.2; plan: "Palette").
//
// Reads src/core/typeset/palette.spec.ts. Each entry (L, C, h) is brought into
// sRGB by reducing chroma at constant L and h (tools/lib/color.ts clipChroma),
// then quantized to sRGB bytes; a loss of more than CHROMA_WARN in requested
// chroma is reported as a warning (not an error). Two outputs, both in the
// gen:check manifest (tools/generated.ts), so the metadata never ships:
// - src/core/typeset/palette.gen.ts: the runtime rows. Row 0 colour; row 1 mono
//   (a grey with each entry's L); row 2's data, the creature entries of every
//   threat preset (the species families and hurt, which every preset lists the
//   same); row 3's data, row 0 under protan, deutan and tritan simulation (the
//   `?cvd=` debug view, dev and preview builds only). Also the fg of each of
//   hurt's shade jobs (palette.spec.ts HURT_*_SHADE), as SIGNAL_WHITE is.
// - tests/palette/palette.meta.gen.ts: per entry, measured on the bytes: linear
//   RGB, Y, OKLab, the red ratio, u′v′, Y and OKLab under P, D and T, the mono
//   grey's Y and L, and the chroma requested and kept.
//
// Determinism: the maths runs on V8's own Math (fdlibm ports), the bytes are
// rounded integers and the metadata is rounded to 6 decimals.
//
// Usage: node tools/gen-palette.ts [--json]
// Exit codes: 0 written, 2 generator error.

import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PALETTE_FAMILIES } from '../src/core/cells/roles.ts';
import { fnv1a32, hex32 } from '../src/core/math/hash.ts';
import {
  ALERT_SHADE_OFFSET,
  HURT_BORDER_SHADE,
  HURT_TINT_SHADE,
  HURT_WARN_SHADE,
  PALETTE_SPEC,
  SHADES,
  SIGNAL_WHITE_FAMILY,
  SIGNAL_WHITE_SHADE,
  THREAT_PRESET_SPEC,
  THREAT_PRESETS,
  type FamilySpec,
} from '../src/core/typeset/palette.spec.ts';
import { sha256Hex } from './font-import.ts';
import { bytesToLinear, clipChroma, CVD_KINDS, linearToByte, linearToOklab, luminance, redRatio, simulate, uvPrime, type Rgb } from './lib/color.ts';

export const TOOL = 'tools/gen-palette.ts';
export const TOOL_VERSION = 1;
export const OUT_PATH = 'src/core/typeset/palette.gen.ts';
export const META_PATH = 'tests/palette/palette.meta.gen.ts';
export const SPEC_PATH = 'src/core/typeset/palette.spec.ts';
/** Chroma lost to the gamut beyond this is reported. */
export const CHROMA_WARN = 0.03;

/** The families each threat preset lists, in row order: the species, then hurt. */
const THREAT_FAMILIES = ['threatA', 'threatB', 'hurt'] as const;

export interface PaletteEntry {
  readonly fg: number;
  readonly family: FamilySpec['family'];
  readonly shade: number;
  readonly L: number;
  readonly h: number;
  readonly reqC: number;
  readonly keptC: number;
  readonly rgb8: Rgb;
}

export interface PaletteBuild {
  /** Row 0, 64 entries. */
  readonly color: readonly PaletteEntry[];
  /** Per preset, its 12 creature entries. */
  readonly presets: { readonly [K in (typeof THREAT_PRESETS)[number]]: readonly PaletteEntry[] };
  readonly warnings: readonly string[];
}

const at = (v: number | readonly number[], s: number): number => (typeof v === 'number' ? v : (v[s] ?? 0));

/** The entries of one family spec, gamut-clipped and quantized. */
export function buildFamily(f: FamilySpec, warnings: string[]): PaletteEntry[] {
  const id = PALETTE_FAMILIES.indexOf(f.family);
  if (id < 0) throw new Error(`unknown palette family '${f.family}'`);
  const out: PaletteEntry[] = [];
  for (let s = 0; s < SHADES; s++) {
    const L = f.L[s] ?? 0;
    const h = at(f.h, s);
    const reqC = at(f.C, s);
    const clip = clipChroma(L, reqC, h);
    if (reqC - clip.C > CHROMA_WARN) warnings.push(`${f.family}.${s}: chroma ${reqC.toFixed(3)} → ${clip.C.toFixed(3)} (L ${L}, h ${h})`);
    out.push({ fg: id * SHADES + s, family: f.family, shade: s, L, h, reqC, keptC: clip.C, rgb8: clip.rgb.map(linearToByte) as unknown as Rgb });
  }
  return out;
}

/** Builds row 0 and the presets' creature entries from a spec; throws on a malformed spec. */
export function buildPalette(spec: readonly FamilySpec[] = PALETTE_SPEC, presets = THREAT_PRESET_SPEC): PaletteBuild {
  if (spec.length !== PALETTE_FAMILIES.length || spec.some((f, i) => f.family !== PALETTE_FAMILIES[i])) throw new Error('palette spec must list PALETTE_FAMILIES in order');
  const warnings: string[] = [];
  const color = spec.flatMap((f) => buildFamily(f, warnings));
  const built = {} as { -readonly [K in keyof PaletteBuild['presets']]: readonly PaletteEntry[] };
  for (const p of THREAT_PRESETS) {
    const fams = presets[p];
    if (fams.length !== THREAT_FAMILIES.length || fams.some((f, i) => f.family !== THREAT_FAMILIES[i])) throw new Error(`threat preset '${p}' must list ${THREAT_FAMILIES.join(', ')}`);
    built[p] = p === 'default' ? color.filter((e) => (THREAT_FAMILIES as readonly string[]).includes(e.family)) : fams.flatMap((f) => buildFamily(f, warnings));
  }
  return { color, presets: built, warnings };
}

const lin = (e: PaletteEntry): Rgb => bytesToLinear(e.rgb8[0], e.rgb8[1], e.rgb8[2]);
/** The mono row's grey byte for an entry: linear L³ (an OKLab grey of the entry's L). */
export const monoByte = (L: number): number => linearToByte(L * L * L);
/** Row 0's bytes under a simulation (the `?cvd=` row). */
export const simulatedBytes = (e: PaletteEntry, k: (typeof CVD_KINDS)[number]): Rgb => simulate(k, lin(e)).map(linearToByte) as unknown as Rgb;

// ---------------------------------------------------------------------------
// Emitters

const num = (v: number): string => String(Number(v.toFixed(6)) + 0);
const bytesLiteral = (rows: readonly (readonly number[])[], indent = '  '): string => rows.map((r) => `${indent}${r.join(', ')},`).join('\n');

/** sRGB bytes of `entries`, one source line per family. */
function rgbLines(entries: readonly PaletteEntry[], f: (e: PaletteEntry) => readonly number[] = (e) => e.rgb8): string {
  const lines: number[][] = [];
  entries.forEach((e, i) => {
    if (i % SHADES === 0) lines.push([]);
    lines[lines.length - 1]!.push(...f(e));
  });
  return bytesLiteral(lines);
}

function generateRuntime(b: PaletteBuild, specSha: string): string {
  const colorBytes = b.color.flatMap((e) => [...e.rgb8]);
  const monoBytes = b.color.flatMap((e) => [monoByte(e.L), monoByte(e.L), monoByte(e.L)]);
  const presetBytes = THREAT_PRESETS.flatMap((p) => b.presets[p].flatMap((e) => [...e.rgb8]));
  const cvdBytes = CVD_KINDS.flatMap((k) => b.color.flatMap((e) => [...simulatedBytes(e, k)]));
  const y16 = b.color.map((e) => Math.round(luminance(lin(e)) * 65535));
  const hash = hex32(fnv1a32(Uint8Array.from([...colorBytes, ...monoBytes, ...presetBytes, ...cvdBytes, ...y16.flatMap((v) => [v & 0xff, v >> 8])])));
  const threatFg0 = PALETTE_FAMILIES.indexOf('threatA') * SHADES;
  const signalWhite = PALETTE_FAMILIES.indexOf(SIGNAL_WHITE_FAMILY) * SHADES + SIGNAL_WHITE_SHADE;
  const hurtFg0 = PALETTE_FAMILIES.indexOf('hurt') * SHADES;
  return [
    `// @generated by ${TOOL} v${TOOL_VERSION} from sha256:${specSha} — do not edit`,
    `// inputs: ${SPEC_PATH} sha256:${specSha}`,
    '// Bytes are sRGB, 3 per entry, in fg order (fg = family·SHADES + shade).',
    '',
    `export const GEN_HASH = '${hash}';`,
    `export const SHADES = ${SHADES};`,
    `export const FAMILY_COUNT = ${PALETTE_FAMILIES.length};`,
    `export const ENTRIES = ${b.color.length};`,
    `/** Alerted shade = unaware shade + this. */`,
    `export const ALERT_SHADE_OFFSET = ${ALERT_SHADE_OFFSET};`,
    '',
    '/** Family ids (cells/roles.ts PALETTE_FAMILIES order). */',
    `export const Family = Object.freeze({ ${PALETTE_FAMILIES.map((f, i) => `${f}: ${i}`).join(', ')} } as const);`,
    '',
    `/** The warning cell's ground: the ${SIGNAL_WHITE_FAMILY} family's white entry (shade ${SIGNAL_WHITE_SHADE}). */`,
    `export const SIGNAL_WHITE = ${signalWhite};`,
    '',
    "/** The hurt family's first entry; each of its shades has one job (palette.spec.ts HURT_*_SHADE). */",
    `export const HURT_FG0 = ${hurtFg0};`,
    `/** The tint on every cell of a hit creature (shade ${HURT_TINT_SHADE}). */`,
    `export const HURT_TINT = ${hurtFg0 + HURT_TINT_SHADE};`,
    `/** A hit warning's ink (shade ${HURT_WARN_SHADE}). */`,
    `export const HURT_WARN = ${hurtFg0 + HURT_WARN_SHADE};`,
    `/** The frame border's dark red (shade ${HURT_BORDER_SHADE}). */`,
    `export const BORDER_FG = ${hurtFg0 + HURT_BORDER_SHADE};`,
    '',
    '/** Row 0: colour. */',
    'export const COLOR_RGB: Uint8Array = Uint8Array.of(',
    rgbLines(b.color),
    ');',
    '',
    "/** Row 0's relative luminance Y per entry, in 1/65535 (the tone ladder's L* order, typeset/tone.ts). */",
    'export const COLOR_Y16: Uint16Array = Uint16Array.of(',
    bytesLiteral(Array.from({ length: b.color.length / SHADES }, (_, f) => y16.slice(f * SHADES, f * SHADES + SHADES))),
    ');',
    '',
    "/** Row 1: mono, a grey with each entry's OKLab L. */",
    'export const MONO_RGB: Uint8Array = Uint8Array.of(',
    rgbLines(b.color, (e) => [monoByte(e.L), monoByte(e.L), monoByte(e.L)]),
    ');',
    '',
    `export const THREAT_PRESETS = Object.freeze([${THREAT_PRESETS.map((p) => `'${p}'`).join(', ')}] as const);`,
    '/** Row 2 = row 0 with the creature entries THREAT_FG0 … THREAT_FG0 + THREAT_ENTRIES − 1 replaced. */',
    `export const THREAT_FG0 = ${threatFg0};`,
    `export const THREAT_ENTRIES = ${THREAT_FAMILIES.length * SHADES};`,
    '/** Row 2 data: per preset (THREAT_PRESETS order), its creature entries. */',
    'export const THREAT_PRESET_RGB: Uint8Array = Uint8Array.of(',
    THREAT_PRESETS.map((p) => `  // ${p}\n${rgbLines(b.presets[p])}`).join('\n'),
    ');',
    '',
    `export const CVD_KINDS = Object.freeze([${CVD_KINDS.map((k) => `'${k}'`).join(', ')}] as const);`,
    '/** Row 3 data (`?cvd=`, dev and preview only): row 0 under each CVD_KINDS simulation. */',
    'export const CVD_RGB: Uint8Array = /* @__PURE__ */ Uint8Array.of(',
    CVD_KINDS.map((k) => `  // ${k}\n${rgbLines(b.color, (e) => simulatedBytes(e, k))}`).join('\n'),
    ');',
    '',
  ].join('\n');
}

function metaLine(e: PaletteEntry): string {
  const rgb = lin(e);
  const lab = linearToOklab(rgb);
  const sim = (k: (typeof CVD_KINDS)[number]): string => {
    const s = simulate(k, rgb);
    const l = linearToOklab(s);
    return `[${[luminance(s), l.L, l.a, l.b].map(num).join(', ')}]`;
  };
  const m = monoByte(e.L);
  const grey = bytesToLinear(m, m, m);
  const uv = uvPrime(rgb);
  return (
    `  { fg: ${e.fg}, family: '${e.family}', shade: ${e.shade}, rgb8: [${e.rgb8.join(', ')}], lin: [${rgb.map(num).join(', ')}], ` +
    `Y: ${num(luminance(rgb))}, lab: [${[lab.L, lab.a, lab.b].map(num).join(', ')}], red: ${num(redRatio(rgb))}, uv: [${uv.map(num).join(', ')}], ` +
    `p: ${sim('p')}, d: ${sim('d')}, t: ${sim('t')}, mono: [${num(luminance(grey))}, ${num(linearToOklab(grey).L)}], C: [${num(e.reqC)}, ${num(e.keptC)}] },`
  );
}

function generateMeta(b: PaletteBuild, specSha: string, runtimeHash: string): string {
  const body = [...b.color.map(metaLine), ...THREAT_PRESETS.flatMap((p) => b.presets[p].map(metaLine))].join('\n');
  const hash = hex32(fnv1a32(Uint8Array.from(body, (c) => c.charCodeAt(0) & 0xff)));
  const v4 = 'readonly [number, number, number, number]';
  return [
    `// @generated by ${TOOL} v${TOOL_VERSION} from sha256:${specSha} — do not edit`,
    `// inputs: ${SPEC_PATH} sha256:${specSha} (palette.gen.ts GEN_HASH ${runtimeHash})`,
    '// Test-only metadata, measured on the 8-bit colours. p, d, t: [Y, L, a, b] under',
    '// protan, deutan and tritan simulation; mono: [Y, L] of the mono grey; C: [requested, kept].',
    '',
    "import type { PaletteFamily } from '../../src/core/cells/roles.ts';",
    "import type { ThreatPreset } from '../../src/core/typeset/palette.spec.ts';",
    '',
    `export const GEN_HASH = '${hash}';`,
    `export const RUNTIME_GEN_HASH = '${runtimeHash}';`,
    '',
    'export interface EntryMeta {',
    '  readonly fg: number;',
    '  readonly family: PaletteFamily;',
    '  readonly shade: number;',
    '  readonly rgb8: readonly [number, number, number];',
    '  readonly lin: readonly [number, number, number];',
    '  readonly Y: number;',
    '  readonly lab: readonly [number, number, number];',
    '  readonly red: number;',
    '  readonly uv: readonly [number, number];',
    `  readonly p: ${v4};`,
    `  readonly d: ${v4};`,
    `  readonly t: ${v4};`,
    '  readonly mono: readonly [number, number];',
    '  readonly C: readonly [number, number];',
    '}',
    '',
    '/** Chroma lost to the sRGB gamut beyond CHROMA_WARN (reported, not failing). */',
    `export const CLIP_WARNINGS: readonly string[] = ${JSON.stringify(b.warnings, null, 2).replace(/\n/g, '\n')};`,
    '',
    'const E: readonly EntryMeta[] = [',
    body,
    '];',
    '',
    '/** Row 0, in fg order. */',
    `export const COLOR_META: readonly EntryMeta[] = E.slice(0, ${b.color.length});`,
    '/** Per threat preset, its creature entries (row 2 = row 0 with these replaced). */',
    'export const PRESET_META: { readonly [K in ThreatPreset]: readonly EntryMeta[] } = {',
    ...THREAT_PRESETS.map((p, i) => {
      const o = b.color.length + i * THREAT_FAMILIES.length * SHADES;
      return `  ${p}: E.slice(${o}, ${o + THREAT_FAMILIES.length * SHADES}),`;
    }),
    '};',
    '',
  ].join('\n');
}

export interface PaletteGeneration {
  readonly build: PaletteBuild;
  readonly runtime: string;
  readonly runtimeHash: string;
  readonly meta: string;
}

/** Produces palette.gen.ts and palette.meta.gen.ts in memory. */
export function generatePalette(root: string): PaletteGeneration {
  const specSha = sha256Hex(readFileSync(resolve(root, SPEC_PATH)));
  const build = buildPalette();
  const runtime = generateRuntime(build, specSha);
  const runtimeHash = /^export const GEN_HASH = '([0-9a-f]{8})';$/m.exec(runtime)?.[1] ?? '';
  return { build, runtime, runtimeHash, meta: generateMeta(build, specSha, runtimeHash) };
}

function main(argv: readonly string[]): number {
  const json = argv.includes('--json');
  const root = fileURLToPath(new URL('../', import.meta.url));
  try {
    const g = generatePalette(root);
    writeFileSync(resolve(root, OUT_PATH), g.runtime);
    writeFileSync(resolve(root, META_PATH), g.meta);
    if (json) process.stdout.write(`${JSON.stringify({ ok: true, paths: [OUT_PATH, META_PATH], warnings: g.build.warnings })}\n`);
    else process.stdout.write([`gen-palette: wrote ${OUT_PATH} and ${META_PATH}`, ...g.build.warnings.map((w) => `  warning: ${w}`)].join('\n') + '\n');
    return 0;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(json ? `${JSON.stringify({ ok: false, message })}\n` : `gen-palette: ${message}\n`);
    return 2;
  }
}

const entry = process.argv[1];
if (entry !== undefined && resolve(entry) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
