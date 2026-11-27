// Text forms of a cell buffer: golden frames (serializeFrame / parseFrame) and
// copy-as-text (toClipboardText). Both read the scene and overlay composite of
// the logical window only, by the one composite rule (buffer.ts overlayWins):
// an overlay texel wins where its role is not empty, unless the scene cell is an
// actor (but the aim mark beats a creature body).
//
// Golden frame format v1 (`tests/golden/<name>.frame.txt`), LF line endings and a
// final newline:
//
//   frame-format=1 cell-buffer=1
//   replay=<name> seed=<n> tick=<n> layout=<preset> options=<bits> degrade=<step>
//   cols=<n> rows=<n> stride=<n> viewRow0=<n> viewRows=<n> col0=<n> frac=<n> M=<n> layoutId=<n>
//   font=<hash> ramp=<hash> palette=<hash> tuning=<hash> lut=<hash>
//   [glyph]
//   <rows lines: cols ASCII characters, then the row-end sentinel U+00A6 '¦'>
//   [fg]
//   <rows lines: cols base-64 characters, fg 0-63>
//   [semantic]
//   <rows lines: cols base-64 characters, role | (reverse << 5)>
//
// Header values never contain spaces; '-' means "not recorded". The actor and
// overlay flags derive from the role and the debug flag is never written. All
// `rows` rows are written; viewRow0 and viewRows record the 3D view band.

import {
  CELL_BUFFER_VERSION,
  cellIndex,
  createFrameMeta,
  FG,
  FG_COUNT,
  Flag,
  FLAGS,
  GLYPH,
  GLYPH_COUNT,
  overlayIndex,
  overlayWins,
  ROLE,
  ROLE_LIMIT,
  TEXEL_BYTES,
  type CellView,
  type FrameMeta,
  type OverlayView,
  type ReadonlyU8,
} from './buffer.ts';

export const FRAME_FORMAT_VERSION = 1;

/** End-of-row sentinel of the golden glyph plane, so editors cannot trim trailing spaces. */
export const ROW_END = '¦';

/** The semantic plane's reverse bit. */
export const SEMANTIC_REVERSE = 1 << 5;

/** The base-64 digits of the fg and semantic planes (digit d is value d); the map goldens write palette entries with them too. */
export const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Glyph n → its one-character string (ASCII 0x20 + n); the only glyph-to-text path. */
export const GLYPH_CHARS: readonly string[] = Object.freeze(Array.from({ length: GLYPH_COUNT }, (_, n) => String.fromCharCode(0x20 + n)));

/** Golden header fields that do not come from FrameMeta. */
export interface GoldenHeader {
  readonly replay: string;
  readonly seed: number;
  readonly layout: string;
  readonly degrade: number;
  readonly font: string;
  readonly ramp: string;
  readonly palette: string;
  readonly tuning: string;
  readonly lut: string;
}

// A pure call, so a page that never writes a golden frame (production: core/dev-formats.ts) drops it.
const DEFAULT_HEADER: GoldenHeader = /* @__PURE__ */ Object.freeze({
  replay: '-',
  seed: 0,
  layout: '-',
  degrade: 0,
  font: '-',
  ramp: '-',
  palette: '-',
  tuning: '-',
  lut: '-',
});

export interface SerializeOptions {
  readonly overlay?: OverlayView;
  readonly header?: Partial<GoldenHeader>;
}

export interface ParsedFrame {
  readonly header: GoldenHeader;
  readonly meta: FrameMeta;
  /** Row-major logical planes, cols * rows each. */
  readonly glyph: Uint8Array<ArrayBuffer>;
  readonly fg: Uint8Array<ArrayBuffer>;
  /** role | (reverse << 5). */
  readonly semantic: Uint8Array<ArrayBuffer>;
}

// ---------------------------------------------------------------------------
// Composite reads

function checkOverlay(meta: FrameMeta, overlay: OverlayView | undefined): void {
  if (overlay !== undefined && (overlay.cols !== meta.cols || overlay.rows !== meta.rows)) {
    throw new RangeError(`overlay is ${overlay.cols}x${overlay.rows}, frame is ${meta.cols}x${meta.rows}`);
  }
}

/**
 * Calls `visit` with the composite texel of each logical cell of rows [r0, r1),
 * row-major, as (bytes, byte offset, column, row). The one composite traversal:
 * goldens, copy, annotated frames and plane hashes all read through it.
 */
export function forEachTexel(
  cells: CellView,
  overlay: OverlayView | undefined,
  r0: number,
  r1: number,
  visit: (gpu: ReadonlyU8, o: number, c: number, r: number) => void,
): void {
  const { cols, stride } = cells.meta;
  for (let r = r0; r < r1; r++) {
    for (let c = 0; c < cols; c++) {
      if (overlay !== undefined) {
        const oo = overlayIndex(cols, c, r) * TEXEL_BYTES;
        const so = cellIndex(stride, c, r) * TEXEL_BYTES;
        if (overlayWins(cells.gpu[so + FLAGS] ?? 0, cells.gpu[so + ROLE] ?? 0, overlay.gpu[oo + ROLE] ?? 0)) visit(overlay.gpu, oo, c, r);
        else visit(cells.gpu, so, c, r);
        continue;
      }
      visit(cells.gpu, cellIndex(stride, c, r) * TEXEL_BYTES, c, r);
    }
  }
}

function glyphChar(gpu: ReadonlyU8, o: number, c: number, r: number): string {
  const g = gpu[o + GLYPH] ?? 0;
  const ch = GLYPH_CHARS[g];
  if (ch === undefined) throw new RangeError(`R2: glyph ${g} at cell (${c}, ${r}) is not printable ASCII (0-${GLYPH_COUNT - 1})`);
  return ch;
}

function b64(v: number, what: string, limit: number, c: number, r: number): string {
  if (v >= limit) throw new RangeError(`${what} ${v} at cell (${c}, ${r}) is not below ${limit}`);
  return B64[v] ?? '';
}

// ---------------------------------------------------------------------------
// Golden frames

const checkToken = (key: string, v: string): string => {
  if (!/^[!-~]+$/.test(v)) throw new RangeError(`golden header ${key}=${JSON.stringify(v)} must be non-empty printable ASCII without spaces`);
  return v;
};

const kv = (pairs: readonly (readonly [string, string | number])[]): string =>
  pairs.map(([k, v]) => `${k}=${typeof v === 'number' ? v : checkToken(k, v)}`).join(' ');

/** Serializes the composite frame as a golden frame (format v1, see the file header). */
export function serializeFrame(cells: CellView, opts: SerializeOptions = {}): string {
  const { meta } = cells;
  const { overlay } = opts;
  checkOverlay(meta, overlay);
  const h: GoldenHeader = { ...DEFAULT_HEADER, ...opts.header };

  const glyphRows: string[] = [];
  const fgRows: string[] = [];
  const semRows: string[] = [];
  let g = '';
  let f = '';
  let s = '';
  forEachTexel(cells, overlay, 0, meta.rows, (gpu, o, c, r) => {
    g += glyphChar(gpu, o, c, r);
    f += b64(gpu[o + FG] ?? 0, 'fg', FG_COUNT, c, r);
    const role = gpu[o + ROLE] ?? 0;
    if (role >= ROLE_LIMIT) throw new RangeError(`role ${role} at cell (${c}, ${r}) is not below ${ROLE_LIMIT}`);
    const reverse = ((gpu[o + FLAGS] ?? 0) & Flag.reverse) !== 0;
    s += B64[reverse ? role | SEMANTIC_REVERSE : role] ?? '';
    if (c === meta.cols - 1) {
      glyphRows.push(g + ROW_END);
      fgRows.push(f);
      semRows.push(s);
      g = f = s = '';
    }
  });

  return [
    kv([['frame-format', FRAME_FORMAT_VERSION], ['cell-buffer', meta.version]]),
    kv([['replay', h.replay], ['seed', h.seed], ['tick', meta.tick], ['layout', h.layout], ['options', meta.options], ['degrade', h.degrade]]),
    kv([
      ['cols', meta.cols], ['rows', meta.rows], ['stride', meta.stride], ['viewRow0', meta.viewRow0], ['viewRows', meta.viewRows],
      ['col0', meta.col0], ['frac', meta.frac], ['M', meta.M], ['layoutId', meta.layoutId],
    ]),
    kv([['font', h.font], ['ramp', h.ramp], ['palette', h.palette], ['tuning', h.tuning], ['lut', h.lut]]),
    '[glyph]',
    ...glyphRows,
    '[fg]',
    ...fgRows,
    '[semantic]',
    ...semRows,
    '',
  ].join('\n');
}

class FrameParseError extends Error {
  constructor(line: number, msg: string) {
    super(`golden frame line ${line}: ${msg}`);
    this.name = 'FrameParseError';
  }
}

/** Parses one `k=v k=v` header line whose keys must be exactly `keys`, in order. */
function parseKv(text: string | undefined, line: number, keys: readonly string[]): Map<string, string> {
  const parts = (text ?? '').split(' ');
  if (parts.length !== keys.length) throw new FrameParseError(line, `expected keys ${keys.join(' ')}`);
  const out = new Map<string, string>();
  parts.forEach((p, i) => {
    const eq = p.indexOf('=');
    const key = keys[i] ?? '';
    if (eq <= 0 || p.slice(0, eq) !== key) throw new FrameParseError(line, `expected ${key}=, got ${JSON.stringify(p)}`);
    out.set(key, checkToken(key, p.slice(eq + 1)));
  });
  return out;
}

function intOf(m: Map<string, string>, key: string, line: number): number {
  const v = m.get(key) ?? '';
  if (!/^\d+$/.test(v) || !Number.isSafeInteger(Number(v))) throw new FrameParseError(line, `${key}=${v} is not a non-negative integer`);
  return Number(v);
}

/** Parses a golden frame written by serializeFrame. Throws on any deviation from format v1. */
export function parseFrame(text: string): ParsedFrame {
  const lines = text.split('\n');
  if (lines.at(-1) !== '') throw new FrameParseError(lines.length, 'missing final newline');

  const v = parseKv(lines[0], 1, ['frame-format', 'cell-buffer']);
  if (intOf(v, 'frame-format', 1) !== FRAME_FORMAT_VERSION) throw new FrameParseError(1, `unsupported frame-format ${v.get('frame-format')}`);
  if (intOf(v, 'cell-buffer', 1) !== CELL_BUFFER_VERSION) throw new FrameParseError(1, `unsupported cell-buffer ${v.get('cell-buffer')}`);

  const run = parseKv(lines[1], 2, ['replay', 'seed', 'tick', 'layout', 'options', 'degrade']);
  const geo = parseKv(lines[2], 3, ['cols', 'rows', 'stride', 'viewRow0', 'viewRows', 'col0', 'frac', 'M', 'layoutId']);
  const hashes = parseKv(lines[3], 4, ['font', 'ramp', 'palette', 'tuning', 'lut']);

  const meta = createFrameMeta({
    cols: intOf(geo, 'cols', 3),
    rows: intOf(geo, 'rows', 3),
    viewRow0: intOf(geo, 'viewRow0', 3),
    viewRows: intOf(geo, 'viewRows', 3),
    col0: intOf(geo, 'col0', 3),
    frac: intOf(geo, 'frac', 3),
    M: intOf(geo, 'M', 3),
    layoutId: intOf(geo, 'layoutId', 3),
    options: intOf(run, 'options', 2),
    tick: intOf(run, 'tick', 2),
  });
  if (intOf(geo, 'stride', 3) !== meta.stride) throw new FrameParseError(3, `stride must be cols + 2 = ${meta.stride}`);

  const header: GoldenHeader = {
    replay: run.get('replay') ?? '',
    seed: intOf(run, 'seed', 2),
    layout: run.get('layout') ?? '',
    degrade: intOf(run, 'degrade', 2),
    font: hashes.get('font') ?? '',
    ramp: hashes.get('ramp') ?? '',
    palette: hashes.get('palette') ?? '',
    tuning: hashes.get('tuning') ?? '',
    lut: hashes.get('lut') ?? '',
  };

  const { cols, rows } = meta;
  const n = cols * rows;
  const glyph = new Uint8Array(n);
  const fg = new Uint8Array(n);
  const semantic = new Uint8Array(n);
  let at = 4;

  const plane = (name: string, out: Uint8Array, sentinel: boolean, decode: (ch: string) => number): void => {
    if (lines[at] !== `[${name}]`) throw new FrameParseError(at + 1, `expected [${name}]`);
    at += 1;
    for (let r = 0; r < rows; r++, at++) {
      let row = lines[at] ?? '';
      if (sentinel) {
        if (!row.endsWith(ROW_END)) throw new FrameParseError(at + 1, 'glyph row lacks the row-end sentinel');
        row = row.slice(0, -ROW_END.length);
      }
      if (row.length !== cols) throw new FrameParseError(at + 1, `${name} row has ${row.length} cells, expected ${cols}`);
      for (let c = 0; c < cols; c++) {
        const ch = row[c] ?? '';
        const val = decode(ch);
        if (val < 0) throw new FrameParseError(at + 1, `invalid ${name} character ${JSON.stringify(ch)} at column ${c}`);
        out[r * cols + c] = val;
      }
    }
  };

  plane('glyph', glyph, true, (ch) => {
    const code = ch.charCodeAt(0);
    return code >= 0x20 && code < 0x20 + GLYPH_COUNT ? code - 0x20 : -1;
  });
  plane('fg', fg, false, (ch) => B64.indexOf(ch));
  plane('semantic', semantic, false, (ch) => B64.indexOf(ch));
  if (at !== lines.length - 1) throw new FrameParseError(at + 1, 'trailing content after the semantic plane');

  return { header, meta, glyph, fg, semantic };
}

// ---------------------------------------------------------------------------
// Copy as text

/**
 * The 3D view band of the composite frame as plain text: `viewRows` lines of
 * `cols` characters joined by '\n', whole logical columns (pan ignored). The
 * result matches /^[\x20-\x7E\n]*$/; a glyph outside 0-94 throws (R2 guard).
 */
export function toClipboardText(cells: CellView, overlay?: OverlayView): string {
  const { meta } = cells;
  checkOverlay(meta, overlay);
  const lines: string[] = [];
  let line = '';
  forEachTexel(cells, overlay, meta.viewRow0, meta.viewRow0 + meta.viewRows, (gpu, o, c, r) => {
    line += glyphChar(gpu, o, c, r);
    if (c === meta.cols - 1) {
      lines.push(line);
      line = '';
    }
  });
  return lines.join('\n');
}

/**
 * The copy text a golden frame records: its glyph plane's view-band rows
 * [viewRow0, viewRow0 + viewRows) without the row-end sentinel, joined by '\n'.
 * In lockstep, a tick's copy text equals this of that tick's golden frame.
 */
export function copyTextOfGolden(golden: string): string {
  const { meta, glyph } = parseFrame(golden);
  const lines: string[] = [];
  for (let r = meta.viewRow0; r < meta.viewRow0 + meta.viewRows; r++) {
    let line = '';
    for (let c = 0; c < meta.cols; c++) line += GLYPH_CHARS[glyph[r * meta.cols + c] ?? 0] ?? '';
    lines.push(line);
  }
  return lines.join('\n');
}
