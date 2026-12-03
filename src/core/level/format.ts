// Text-layer levels (levels/*.txt), parsed into a WorldGrid plus things, links
// and named scenes.
//
//   #level format=v1 id=<id>
//   ; comment lines start with ';' (anywhere after the header); blank lines are skipped
//   [plan]      grid: ' ' void, '#' brick wall, '%' tone wall (solid);
//               '.' open (brick materials), ',' open (tone materials)
//   [floor]     grid: base-36 digits 0-9 a-z, HEIGHT_PER_DIGIT/16 cell each
//   [ceil]      grid: base-36 digits; an open cell needs ceil > floor
//   [light]     grid (optional): base-36 digits, 0..35 scaled to 0..255 (default z)
//   [tags]      grid (optional): '.' none, '=' door, '!' '?' '&' key doors 1-3,
//               '~' lift, '^' switch
//   [things]    lines `<kind> <x> <y> [arg]`; x and y in cells (up to 3 decimals);
//               arg is degrees 0-359 (0 = +x, clockwise on the map, so 90 = +y)
//               for player, view, gunner, spitter and spawner; a letter's glyph [A-Za-z]
//   [links]     lines `<sx> <sy> <tx> <ty>` (optional): switch cell → door or lift cell
//   [scenes]    lines `<name> <x0> <y0> <x1> <y1>` (optional): inclusive cell rectangles
//
// Grammar (fixed): sections appear once each, in this order; [plan], [floor],
// [ceil] and [things] are required. Every grid row has the plan's width and
// every grid layer the plan's height. Solid plan cells have height digit 0 in
// [floor] and [ceil] and are stored closed (ceil = floor = 0); the plan's
// border is solid. Doors and lifts sit on open cells, switches on solid ones.
// Doors are stored open (their [ceil] is the open height); sim/world.ts closes
// them at load. Things sit in open, non-door cells; exactly one player.
// Lines end with LF or CRLF, mixed or not: a CRLF reads as LF, so a checkout
// with CRLF line ends (Git for Windows' default) parses the same, and a bad
// level is refused at the same line and column. A lone CR is a non-printable
// character. A level is saved without a byte-order mark: the U+FEFF that an
// editor's "UTF-8 with BOM" puts first is non-ASCII, refused at 1:1.
// Limits: LEVEL_MAX_CHARS of printable ASCII text with its line ends as LF,
// LEVEL_MAX_LINE characters per line, a LEVEL_MAX_DIM square grid,
// LEVEL_MAX_THINGS things, LEVEL_MAX_LINKS links and LEVEL_MAX_SCENES scenes;
// heights in [0, 35] digits.
//
// The parser is a trust boundary: it returns { ok: false, line, col, reason }
// and never throws, never evaluates input, and never keys an object by an input string.

import { Mat, Tag, type WorldGrid } from '../render/contracts.ts';

export const LEVEL_FORMAT_VERSION = 'v1';
export const LEVEL_MAX_CHARS = 256 * 1024;
export const LEVEL_MAX_LINE = 256;
export const LEVEL_MAX_DIM = 256;
export const LEVEL_MIN_DIM = 3;
export const LEVEL_MAX_THINGS = 1024;
export const LEVEL_MAX_LINKS = 1024;
export const LEVEL_MAX_SCENES = 64;
/** Height of one base-36 digit, in 1/16-cell units: digits 0..35 span 0..8.75 cells. */
export const HEIGHT_PER_DIGIT = 4;
export const LEVEL_MAX_DIGIT = 35;

export const THING_KINDS = [
  'player', // the start (deg = facing)
  'view', // a fixed viewpoint (bakeoff reticle)
  'gunner', // R24 hitscan creature
  'spitter', // R24 projectile creature
  'spawner', // projectile spawner (stress arena)
  'letter', // a bare creature letter (bakeoff), glyph = the letter
  'health',
  'ammo',
  'armor',
  'key1',
  'key2',
  'key3',
  'lamp', // flickering lamp
  'light', // dynamic point light
] as const;
export type ThingKind = (typeof THING_KINDS)[number];
const DIRECTIONAL: readonly ThingKind[] = ['player', 'view', 'gunner', 'spitter', 'spawner'];

export interface Thing {
  readonly kind: ThingKind;
  readonly x: number;
  readonly y: number;
  /** Facing in degrees (0 = +x, 90 = +y); 0 for kinds without a facing. */
  readonly deg: number;
  /** A letter's glyph; '' for other kinds. */
  readonly glyph: string;
}

/** A switch cell and the door or lift cell it drives (cell indices). */
export interface Link {
  readonly from: number;
  readonly to: number;
}

/** A named, inclusive cell rectangle. */
export interface Scene {
  readonly name: string;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

export interface Level {
  readonly id: string;
  readonly grid: WorldGrid;
  readonly things: readonly Thing[];
  readonly links: readonly Link[];
  readonly scenes: readonly Scene[];
}

export type LevelParse =
  | { readonly ok: true; readonly level: Level }
  | { readonly ok: false; readonly line: number; readonly col: number; readonly reason: string };

class Reject {
  readonly line: number;
  readonly col: number;
  readonly reason: string;
  constructor(line: number, col: number, reason: string) {
    this.line = line;
    this.col = col;
    this.reason = reason;
  }
}

const RE_HEADER = /^#level format=([a-z0-9]{1,8}) id=([a-z0-9][a-z0-9-]{0,63})$/;
const RE_NOT_PRINTABLE = /[^\x20-\x7e]/;
const RE_SECTION = /^\[([a-z]{1,16})\]$/;
const RE_COORD = /^(?:0|[1-9][0-9]{0,2})(?:\.[0-9]{1,3})?$/;
const RE_UINT3 = /^(?:0|[1-9][0-9]{0,2})$/;
const RE_GLYPH = /^[A-Za-z]$/;
const RE_SCENE = /^[a-z][a-z0-9-]{0,31}$/;

const SECTIONS = ['plan', 'floor', 'ceil', 'light', 'tags', 'things', 'links', 'scenes'] as const;
type Section = (typeof SECTIONS)[number];
const REQUIRED: readonly Section[] = ['plan', 'floor', 'ceil', 'things'];
const NONE = -1;

/** Base-36 digit value of a character code, or -1. */
function digit(code: number): number {
  if (code >= 48 && code <= 57) return code - 48;
  if (code >= 97 && code <= 122) return code - 87;
  return -1;
}

const short = (s: string): string => s.slice(0, 32);

/** Column (1-based) of token k in a line split on single spaces. */
function tokenCol(tokens: readonly string[], k: number): number {
  let col = 1;
  for (let i = 0; i < k; i++) col += (tokens[i] ?? '').length + 1;
  return col;
}

function allocGrid(w: number, h: number): WorldGrid {
  const n = w * h;
  return {
    w,
    h,
    floorH: new Int16Array(n),
    ceilH: new Int16Array(n),
    wallMat: new Uint8Array(n),
    floorMat: new Uint8Array(n),
    ceilMat: new Uint8Array(n),
    staticLight: new Uint8Array(n).fill(255),
    tags: new Uint8Array(n),
  };
}

interface Row {
  readonly text: string;
  readonly line: number;
}

class Parser {
  id = '';
  section: number = NONE;
  sectionLine = 0;
  /** Plan rows until the plan section ends. */
  planRows: Row[] = [];
  grid: WorldGrid | null = null;
  /** 1 where the plan cell is solid. */
  solid: Uint8Array = new Uint8Array(0);
  rowsInSection = 0;
  things: Thing[] = [];
  players = 0;
  links: Link[] = [];
  scenes: Scene[] = [];

  header(line: string): void {
    const m = RE_HEADER.exec(line);
    if (m === null) throw new Reject(1, 1, `bad header (expected '#level format=${LEVEL_FORMAT_VERSION} id=<id>')`);
    if (m[1] !== LEVEL_FORMAT_VERSION) throw new Reject(1, 1, 'unsupported format version');
    this.id = m[2] ?? '';
  }

  enter(name: string, lineNo: number): void {
    const next = SECTIONS.findIndex((s) => s === name);
    if (next < 0) throw new Reject(lineNo, 1, `unknown section '[${short(name)}]'`);
    if (next <= this.section) throw new Reject(lineNo, 1, `section [${name}] out of order`);
    this.finish(lineNo);
    this.requireBefore(next, lineNo);
    this.section = next;
    this.sectionLine = lineNo;
    this.rowsInSection = 0;
  }

  /** Every required section before index `upTo` has been seen. */
  requireBefore(upTo: number, lineNo: number): void {
    for (let k = this.section + 1; k < upTo; k++) {
      const s = SECTIONS[k];
      if (s !== undefined && REQUIRED.includes(s)) throw new Reject(lineNo, 1, `missing [${s}]`);
    }
  }

  finish(lineNo: number): void {
    const s = SECTIONS[this.section];
    if (s === 'plan') this.buildPlan(lineNo);
    else if (s === 'floor' || s === 'ceil' || s === 'light' || s === 'tags') {
      const h = this.grid?.h ?? 0;
      if (this.rowsInSection !== h) throw new Reject(this.sectionLine, 1, `plan has ${h} rows, ${s} has ${this.rowsInSection}`);
    }
  }

  body(line: string, lineNo: number): void {
    const s = SECTIONS[this.section];
    switch (s) {
      case undefined:
        throw new Reject(lineNo, 1, 'expected a [section] header');
      case 'plan':
        if (this.planRows.length >= LEVEL_MAX_DIM) throw new Reject(lineNo, 1, `grid taller than ${LEVEL_MAX_DIM} cells`);
        if (line.length > LEVEL_MAX_DIM) throw new Reject(lineNo, LEVEL_MAX_DIM + 1, `grid wider than ${LEVEL_MAX_DIM} cells`);
        this.planRows.push({ text: line, line: lineNo });
        return;
      case 'floor':
      case 'ceil':
      case 'light':
      case 'tags':
        this.layerRow(s, line, lineNo);
        return;
      case 'things':
        this.thing(line, lineNo);
        return;
      case 'links':
        this.link(line, lineNo);
        return;
      case 'scenes':
        this.scene(line, lineNo);
        return;
    }
  }

  buildPlan(endLine: number): void {
    const rows = this.planRows;
    const first = rows[0];
    if (first === undefined) throw new Reject(endLine, 1, 'empty plan');
    const w = first.text.length;
    const h = rows.length;
    if (w < LEVEL_MIN_DIM || h < LEVEL_MIN_DIM) throw new Reject(first.line, 1, `grid smaller than ${LEVEL_MIN_DIM}x${LEVEL_MIN_DIM}`);
    const g = allocGrid(w, h);
    const solid = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const row = rows[y] ?? first;
      this.checkWidth(row.text, row.line, w);
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const c = row.text.charCodeAt(x);
        switch (c) {
          case 0x20: // ' ' void
            solid[i] = 1;
            break;
          case 0x23: // '#'
            solid[i] = 1;
            g.wallMat[i] = Mat.brick;
            break;
          case 0x25: // '%'
            solid[i] = 1;
            g.wallMat[i] = Mat.tone;
            break;
          case 0x2e: // '.'
            g.wallMat[i] = g.floorMat[i] = g.ceilMat[i] = Mat.brick;
            break;
          case 0x2c: // ','
            g.wallMat[i] = g.floorMat[i] = g.ceilMat[i] = Mat.tone;
            break;
          default:
            throw new Reject(row.line, x + 1, `bad plan character '${row.text[x] ?? ''}'`);
        }
        const border = x === 0 || y === 0 || x === w - 1 || y === h - 1;
        if (border && solid[i] === 0) throw new Reject(row.line, x + 1, 'border cell must be solid');
      }
    }
    this.grid = g;
    this.solid = solid;
    this.planRows = [];
  }

  checkWidth(text: string, lineNo: number, w: number): void {
    if (text.length !== w) throw new Reject(lineNo, (text.length < w ? text.length : w) + 1, `row has ${text.length} characters, expected ${w}`);
  }

  layerRow(s: 'floor' | 'ceil' | 'light' | 'tags', text: string, lineNo: number): void {
    const g = this.grid;
    if (g === null) throw new Reject(lineNo, 1, 'missing [plan]');
    const y = this.rowsInSection;
    this.rowsInSection += 1;
    if (y >= g.h) throw new Reject(lineNo, 1, `plan has ${g.h} rows, ${s} has ${y + 1}`);
    this.checkWidth(text, lineNo, g.w);
    for (let x = 0; x < g.w; x++) {
      const i = y * g.w + x;
      const col = x + 1;
      const code = text.charCodeAt(x);
      const solid = this.solid[i] === 1;
      if (s === 'tags') {
        this.tagCell(g, i, code, solid, lineNo, col, text[x] ?? '');
        continue;
      }
      const d = digit(code);
      if (d < 0) throw new Reject(lineNo, col, `bad ${s} digit '${text[x] ?? ''}' (base-36 0-9 a-z expected)`);
      if (s === 'light') {
        g.staticLight[i] = Math.round((d * 255) / LEVEL_MAX_DIGIT);
        continue;
      }
      if (solid) {
        if (d !== 0) throw new Reject(lineNo, col, 'solid cell must have height 0');
        continue;
      }
      const v = d * HEIGHT_PER_DIGIT;
      if (s === 'floor') g.floorH[i] = v;
      else {
        if (v <= (g.floorH[i] ?? 0)) throw new Reject(lineNo, col, 'open cell has no headroom (ceil <= floor)');
        g.ceilH[i] = v;
      }
    }
  }

  tagCell(g: WorldGrid, i: number, code: number, solid: boolean, lineNo: number, col: number, ch: string): void {
    let tag = 0;
    switch (code) {
      case 0x2e: // '.'
        return;
      case 0x3d: // '='
        tag = Tag.door;
        break;
      case 0x21: // '!'
        tag = Tag.door | Tag.key1;
        break;
      case 0x3f: // '?'
        tag = Tag.door | Tag.key2;
        break;
      case 0x26: // '&'
        tag = Tag.door | Tag.key3;
        break;
      case 0x7e: // '~'
        tag = Tag.lift;
        break;
      case 0x5e: // '^'
        if (!solid) throw new Reject(lineNo, col, 'a switch must be on a solid cell');
        g.tags[i] = Tag.switch;
        return;
      default:
        throw new Reject(lineNo, col, `bad tags character '${ch}'`);
    }
    if (solid) throw new Reject(lineNo, col, 'a door or lift must be on an open cell');
    g.tags[i] = tag;
  }

  /** Parses one cell coordinate token (an integer in [0, limit)). */
  cellCoord(tokens: readonly string[], k: number, limit: number, lineNo: number, what: string): number {
    const t = tokens[k] ?? '';
    if (!RE_UINT3.test(t)) throw new Reject(lineNo, tokenCol(tokens, k), `bad ${what} coordinate '${short(t)}'`);
    const v = Number(t);
    if (v >= limit) throw new Reject(lineNo, tokenCol(tokens, k), `${what} outside the grid`);
    return v;
  }

  thing(line: string, lineNo: number): void {
    const g = this.grid;
    if (g === null) throw new Reject(lineNo, 1, 'missing [plan]');
    const tokens = line.split(' ');
    if ((tokens.length !== 3 && tokens.length !== 4) || tokens.some((t) => t === '')) {
      throw new Reject(lineNo, 1, "expected '<kind> <x> <y> [arg]'");
    }
    if (this.things.length >= LEVEL_MAX_THINGS) throw new Reject(lineNo, 1, `more than ${LEVEL_MAX_THINGS} things`);
    const kindText = tokens[0] ?? '';
    const kind = THING_KINDS.find((k) => k === kindText);
    if (kind === undefined) throw new Reject(lineNo, 1, `unknown thing kind '${short(kindText)}'`);
    const pos: number[] = [0, 0];
    for (let k = 1; k <= 2; k++) {
      const t = tokens[k] ?? '';
      if (!RE_COORD.test(t)) throw new Reject(lineNo, tokenCol(tokens, k), `bad coordinate '${short(t)}'`);
      const v = Number(t);
      if (v >= (k === 1 ? g.w : g.h)) throw new Reject(lineNo, tokenCol(tokens, k), `${k === 1 ? 'x' : 'y'} outside the grid`);
      pos[k - 1] = v;
    }
    const x = pos[0] ?? 0;
    const y = pos[1] ?? 0;
    const i = Math.floor(y) * g.w + Math.floor(x);
    if (this.solid[i] === 1) throw new Reject(lineNo, tokenCol(tokens, 1), 'thing in a solid cell');
    if (((g.tags[i] ?? 0) & Tag.door) !== 0) throw new Reject(lineNo, tokenCol(tokens, 1), 'thing in a door cell');
    const arg = tokens[3];
    const argCol = tokenCol(tokens, 3);
    let deg = 0;
    let glyph = '';
    if (kind === 'letter') {
      if (arg === undefined) throw new Reject(lineNo, 1, 'a letter needs a glyph');
      if (!RE_GLYPH.test(arg)) throw new Reject(lineNo, argCol, `bad glyph '${short(arg)}' (one of A-Z a-z)`);
      glyph = arg;
    } else if (DIRECTIONAL.includes(kind)) {
      if (arg !== undefined) {
        if (!RE_UINT3.test(arg) || Number(arg) >= 360) throw new Reject(lineNo, argCol, `bad degrees '${short(arg)}' (0-359)`);
        deg = Number(arg);
      }
    } else if (arg !== undefined) {
      throw new Reject(lineNo, argCol, `'${kind}' takes no argument`);
    }
    if (kind === 'player') {
      this.players += 1;
      if (this.players > 1) throw new Reject(lineNo, 1, 'exactly one player is required');
    }
    this.things.push({ kind, x, y, deg, glyph });
  }

  link(line: string, lineNo: number): void {
    const g = this.grid;
    if (g === null) throw new Reject(lineNo, 1, 'missing [plan]');
    const tokens = line.split(' ');
    if (tokens.length !== 4) throw new Reject(lineNo, 1, "expected '<sx> <sy> <tx> <ty>'");
    if (this.links.length >= LEVEL_MAX_LINKS) throw new Reject(lineNo, 1, `more than ${LEVEL_MAX_LINKS} links`);
    const sx = this.cellCoord(tokens, 0, g.w, lineNo, 'link');
    const sy = this.cellCoord(tokens, 1, g.h, lineNo, 'link');
    const tx = this.cellCoord(tokens, 2, g.w, lineNo, 'link');
    const ty = this.cellCoord(tokens, 3, g.h, lineNo, 'link');
    const from = sy * g.w + sx;
    const to = ty * g.w + tx;
    if (((g.tags[from] ?? 0) & Tag.switch) === 0) throw new Reject(lineNo, 1, 'a link must start at a switch');
    if (((g.tags[to] ?? 0) & (Tag.door | Tag.lift)) === 0) throw new Reject(lineNo, tokenCol(tokens, 2), 'a link must target a door or lift');
    this.links.push({ from, to });
  }

  scene(line: string, lineNo: number): void {
    const g = this.grid;
    if (g === null) throw new Reject(lineNo, 1, 'missing [plan]');
    const tokens = line.split(' ');
    if (tokens.length !== 5) throw new Reject(lineNo, 1, "expected '<name> <x0> <y0> <x1> <y1>'");
    if (this.scenes.length >= LEVEL_MAX_SCENES) throw new Reject(lineNo, 1, `more than ${LEVEL_MAX_SCENES} scenes`);
    const name = tokens[0] ?? '';
    if (!RE_SCENE.test(name)) throw new Reject(lineNo, 1, `bad scene name '${short(name)}'`);
    const x0 = this.cellCoord(tokens, 1, g.w, lineNo, 'scene');
    const y0 = this.cellCoord(tokens, 2, g.h, lineNo, 'scene');
    const x1 = this.cellCoord(tokens, 3, g.w, lineNo, 'scene');
    const y1 = this.cellCoord(tokens, 4, g.h, lineNo, 'scene');
    if (x0 > x1 || y0 > y1) throw new Reject(lineNo, tokenCol(tokens, 1), 'scene needs x0 <= x1 and y0 <= y1');
    if (this.scenes.some((s) => s.name === name)) throw new Reject(lineNo, 1, `duplicate scene '${name}'`);
    this.scenes.push({ name, x0, y0, x1, y1 });
  }

  end(lastLine: number): Level {
    this.finish(lastLine);
    this.requireBefore(SECTIONS.length, lastLine);
    if (this.players !== 1) throw new Reject(lastLine, 1, 'exactly one player is required');
    const grid = this.grid;
    if (grid === null) throw new Reject(lastLine, 1, 'missing [plan]');
    return { id: this.id, grid, things: this.things, links: this.links, scenes: this.scenes };
  }
}

/** Why a level over LEVEL_MAX_CHARS is refused, at 1:1. */
const TOO_LARGE = `level larger than ${LEVEL_MAX_CHARS} characters`;

function parseOrReject(raw: string): Level {
  // A CRLF line end reads as LF, before the size limit counts the text; a lone CR is left to the printable check. That at
  // most halves the text, so an input over twice the limit never fits: it is refused before it is read, never copied.
  if (raw.length > 2 * LEVEL_MAX_CHARS) throw new Reject(1, 1, TOO_LARGE);
  const text = raw.replaceAll('\r\n', '\n');
  if (text.length > LEVEL_MAX_CHARS) throw new Reject(1, 1, TOO_LARGE);
  const lines = text.split('\n');
  if (lines.length > 1 && lines.at(-1) === '') lines.pop();
  const p = new Parser();
  for (let k = 0; k < lines.length; k++) {
    const line = lines[k] ?? '';
    const lineNo = k + 1;
    if (line.length > LEVEL_MAX_LINE) throw new Reject(lineNo, LEVEL_MAX_LINE + 1, `line longer than ${LEVEL_MAX_LINE} characters`);
    const bad = line.search(RE_NOT_PRINTABLE);
    if (bad >= 0) throw new Reject(lineNo, bad + 1, 'non-printable or non-ASCII character');
    if (k === 0) {
      p.header(line);
      continue;
    }
    if (line === '' || line.startsWith(';')) continue;
    const m = RE_SECTION.exec(line);
    if (m !== null) p.enter(m[1] ?? '', lineNo);
    else p.body(line, lineNo);
  }
  return p.end(lines.length);
}

export function parseLevel(text: string): LevelParse {
  try {
    return { ok: true, level: parseOrReject(text) };
  } catch (err) {
    if (err instanceof Reject) return { ok: false, line: err.line, col: err.col, reason: err.reason };
    return { ok: false, line: 1, col: 1, reason: 'internal parser error' };
  }
}
