// Plain-text replays (tests/replays/*.replay.txt): a TickIntent stream.
//
//   #replay format=v1 intent=v1 level=<id> seed=<uint32> layout=<id> [options=k:v,...] [build=<id>]
//   # move strafe turnBam fire use weapon  [xN repeats]
//   1 0 0 0 0 0 x60
//   # mark <note>
//   0 1 4194304 1 0 0 x30
//
// Grammar (fixed): line 1 is the header (keys in any order, each once; format=
// must match this build, intent= is one it reads, v1 to v5; build= is
// informational). Every later line is either a `#` comment, a `# mark <note>`
// (recorded at the current tick), or 6 canonical integers separated by single
// spaces (the second, the strafe, may be a decimal under v4 and v5) with an optional
// ` xN` repeat (1 ≤ N ≤ REPLAY_MAX_TICKS). Only
// printable ASCII; no blank lines except one final newline. Limits:
// REPLAY_MAX_LINE characters per body line, REPLAY_MAX_HEADER for the header,
// REPLAY_MAX_TICKS ticks in all, and REPLAY_MAX_CHARS of text.
//
// intent=v2 adds a seventh field, toggleImmortal, before the xN: written ` 1`
// on a toggling tick's line and left out at 0 (so `0` is no valid seventh
// field), and accepted under v2 to v5: under v1 a seventh field fails its
// line. intent=v3 is v2 plus weapon 3, the fist: the weapon field takes 0 to
// 3, and under v1 and v2 a line that selects 3 fails ('weapon 3 needs
// intent=v3'). intent=v4 is v3 plus a fractional strafe: the strafe field is
// an amount (TickIntent.strafe, a multiple of 1/8 of a walk), written as an
// integer, -1, 0 or 1 as before, or as the canonical decimal of an eighth
// strictly between -1 and 1, the one a number prints as (0.5, -0.125). A
// decimal of that form (-?0.[0-9]{1,3}) fails its line outside v4 and v5 ('a
// fractional strafe needs intent=v4'), and inside them unless it is canonical
// and an eighth ('strafe must be a multiple of 1/8, written canonically'), so
// 0.0, -0.0, 0.000, 0.50 and 0.3 never parse; any other decimal (.5, 1.5)
// fails the line's grammar, as does a decimal in another field. intent=v5 is
// v4 plus weapon 4, the bomb (R24, at the user's request): the weapon field
// takes 0 to 4, and under v1 to v4 a line that selects 4 fails ('weapon 4
// needs intent=v5'). The writer says the lowest version that holds the stream:
// v5, with REPLAY_COLUMNS_COMMENT_V2 (its columns are v2's), only when some
// tick selects weapon 4; else v4, with that comment, only when some tick
// strafes a fraction of a walk; else v3, with that comment, only when some
// tick selects weapon 3; else v2, with that comment, only when some tick
// toggles; every other stream is written v1, byte for byte as before. So a
// build that reads only v1 rejects a toggling file at line 1, one that reads
// only v1 and v2 a file with the fist in it, one that reads only v1 to v3 a
// file with a fractional strafe, and one that reads only v1 to v4 a file with
// the bomb in it, never silently; and a `#` comment never carries a toggle.
//
// The parser is a trust boundary: it returns { ok: false, line, reason } and
// never throws, never evaluates input, and never keys an object by an input string.

import { INT32_MAX, INT32_MIN } from '../math/angle.ts';
import { INTENT_VERSIONS, type IntentVersion, type TickIntent } from '../sim/input.ts';

export const REPLAY_FORMAT_VERSION = 'v1';
/** 1 hour at 60 ticks/s. Also the largest xN. */
export const REPLAY_MAX_TICKS = 216_000;
export const REPLAY_MAX_LINE = 128;
/** The header carries level, layout, options and build, so it gets a longer limit. */
export const REPLAY_MAX_HEADER = 256;
export const REPLAY_MAX_CHARS = 8 * 1024 * 1024;

export const REPLAY_COLUMNS_COMMENT = '# move strafe turnBam fire use weapon  [xN repeats]';
/** The columns comment of a stream that toggles immortal mode (intent=v2), selects the fist (intent=v3), strafes a fraction of a walk (intent=v4) or selects the bomb (intent=v5), whose columns are v2's. */
export const REPLAY_COLUMNS_COMMENT_V2 = '# move strafe turnBam fire use weapon [toggleImmortal]  [xN repeats]';

export interface ReplayOption {
  readonly key: string;
  readonly value: number;
}

export interface ReplayHeader {
  readonly level: string;
  readonly seed: number;
  readonly layout: string;
  readonly options: readonly ReplayOption[];
  readonly build: string | null;
}

export interface ReplayRun {
  readonly intent: TickIntent;
  readonly count: number;
}

export interface ReplayMark {
  readonly tick: number;
  readonly note: string;
}

export interface Replay {
  readonly header: ReplayHeader;
  readonly runs: readonly ReplayRun[];
  readonly marks: readonly ReplayMark[];
  readonly ticks: number;
}

export type ReplayParse = { readonly ok: true; readonly replay: Replay } | { readonly ok: false; readonly line: number; readonly reason: string };

class Reject {
  readonly line: number;
  readonly reason: string;
  constructor(line: number, reason: string) {
    this.line = line;
    this.reason = reason;
  }
}

const RE_PRINTABLE = /^[\x20-\x7e]*$/;
const RE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const RE_BUILD = /^[0-9A-Za-z._-]{1,64}$/;
const RE_UINT = /^(?:0|[1-9][0-9]{0,9})$/;
const RE_OPTION = /^([A-Za-z][A-Za-z0-9]{0,31}):(0|[1-9][0-9]{0,5})$/;
const RE_INT = '(0|-?[1-9][0-9]{0,9})';
/** The strafe field: an integer, or a decimal of an eighth's form, which parseTickLine takes only under v4 and only canonical. */
const RE_STRAFE = '(0|-?[1-9][0-9]{0,9}|-?0\\.[0-9]{1,3})';
const RE_TICK = new RegExp(`^${RE_INT} ${RE_STRAFE} ${RE_INT} ([01]) ([01]) ([0-4])(?: (1))?(?: x([1-9][0-9]{0,5}))?$`);
const RE_MARK = /^# mark(?: (.*))?$/;

const HEADER_KEYS = ['format', 'intent', 'level', 'seed', 'layout', 'options', 'build'] as const;
type HeaderKey = (typeof HEADER_KEYS)[number];
const REQUIRED: readonly HeaderKey[] = ['format', 'intent', 'level', 'seed', 'layout'];

function parseOptions(value: string): ReplayOption[] {
  const options: ReplayOption[] = [];
  for (const item of value.split(',')) {
    const m = RE_OPTION.exec(item);
    if (m === null) throw new Reject(1, `bad options item '${item.slice(0, 32)}'`);
    const key = m[1] ?? '';
    if (options.some((o) => o.key === key)) throw new Reject(1, `duplicate options key '${key}'`);
    options.push({ key, value: Number(m[2]) });
  }
  return options;
}

/** The header, and what its intent= allows in the body: the seventh field, toggleImmortal (v2 on), weapon 3, the fist (v3 on), a fractional strafe (v4 on), and weapon 4, the bomb (v5). */
interface ParsedHeader {
  readonly header: ReplayHeader;
  readonly toggle: boolean;
  readonly fist: boolean;
  readonly fraction: boolean;
  readonly bomb: boolean;
}

function parseHeader(line: string): ParsedHeader {
  if (line.length > REPLAY_MAX_HEADER) throw new Reject(1, `header too long (> ${REPLAY_MAX_HEADER} characters)`);
  const tokens = line.split(' ');
  if (tokens[0] !== '#replay') throw new Reject(1, "missing '#replay' header");
  const values = new Map<HeaderKey, string>();
  for (const token of tokens.slice(1)) {
    const eq = token.indexOf('=');
    const name = eq < 0 ? token : token.slice(0, eq);
    const key = HEADER_KEYS.find((k) => k === name);
    if (eq < 1 || key === undefined) throw new Reject(1, `unknown header key '${name.slice(0, 32)}'`);
    if (values.has(key)) throw new Reject(1, `duplicate header key '${key}'`);
    values.set(key, token.slice(eq + 1));
  }
  for (const key of REQUIRED) if (!values.has(key)) throw new Reject(1, `missing ${key}=`);
  if (values.get('format') !== REPLAY_FORMAT_VERSION) throw new Reject(1, 'unsupported format version');
  const intent = INTENT_VERSIONS.find((v) => v === values.get('intent'));
  if (intent === undefined) throw new Reject(1, 'unsupported intent version');
  const level = values.get('level') ?? '';
  const layout = values.get('layout') ?? '';
  const seedText = values.get('seed') ?? '';
  if (!RE_ID.test(level)) throw new Reject(1, 'bad level id');
  if (!RE_ID.test(layout)) throw new Reject(1, 'bad layout id');
  const seed = Number(seedText);
  if (!RE_UINT.test(seedText) || seed > 0xffffffff) throw new Reject(1, 'bad seed (uint32 expected)');
  const optionsText = values.get('options');
  const buildText = values.get('build');
  if (buildText !== undefined && !RE_BUILD.test(buildText)) throw new Reject(1, 'bad build id');
  const header = { level, seed, layout, options: optionsText === undefined ? [] : parseOptions(optionsText), build: buildText ?? null };
  // Each version is the one before it plus one thing: v2 the seventh field, v3 weapon 3, v4 a fractional strafe, v5
  // weapon 4.
  return { header, toggle: intent !== 'v1', fist: intent === 'v3' || intent === 'v4' || intent === 'v5', fraction: intent === 'v4' || intent === 'v5', bomb: intent === 'v5' };
}

function inRange(v: number, lo: number, hi: number): boolean {
  return v >= lo && v <= hi;
}

/** A line outside the grammar of its header's version. */
function lineGrammar(h: ParsedHeader): string {
  if (h.fraction) return 'expected 6 fields (the strafe an integer or a decimal eighth), an optional 1 (toggleImmortal) and an optional xN';
  return h.toggle ? 'expected 6 integers, an optional 1 (toggleImmortal) and an optional xN' : 'expected 6 integers and an optional xN';
}

function parseTickLine(line: string, lineNo: number, h: ParsedHeader): ReplayRun {
  const m = RE_TICK.exec(line);
  // Under v1 a seventh field fails the line as it always did.
  if (m === null || (!h.toggle && m[7] !== undefined)) throw new Reject(lineNo, lineGrammar(h));
  const move = Number(m[1]);
  const strafeText = m[2] ?? '';
  const strafe = Number(strafeText);
  const turnBam = Number(m[3]);
  const weapon = Number(m[6]);
  const count = m[8] === undefined ? 1 : Number(m[8]);
  if (!inRange(move, -1, 1)) throw new Reject(lineNo, 'move must be -1, 0 or 1');
  if (strafeText.includes('.')) {
    // Gated on the token's form, not its value: 0.0 and -0.0 are no 0, nor 0.50 a 0.5.
    if (!h.fraction) throw new Reject(lineNo, 'a fractional strafe needs intent=v4');
    if (String(strafe) !== strafeText || !Number.isInteger(strafe * 8) || !(Math.abs(strafe) > 0 && Math.abs(strafe) < 1)) throw new Reject(lineNo, 'strafe must be a multiple of 1/8, written canonically');
  } else if (!inRange(strafe, -1, 1)) throw new Reject(lineNo, 'strafe must be -1, 0 or 1');
  if (!inRange(turnBam, INT32_MIN, INT32_MAX)) throw new Reject(lineNo, 'turnBam must be an Int32');
  if (weapon === 3 && !h.fist) throw new Reject(lineNo, 'weapon 3 needs intent=v3');
  if (weapon === 4 && !h.bomb) throw new Reject(lineNo, 'weapon 4 needs intent=v5');
  if (count > REPLAY_MAX_TICKS) throw new Reject(lineNo, `xN must be at most ${REPLAY_MAX_TICKS}`);
  const intent: TickIntent = {
    move: move as -1 | 0 | 1,
    strafe,
    turnBam,
    fire: Number(m[4]) as 0 | 1,
    use: Number(m[5]) as 0 | 1,
    weapon: weapon as 0 | 1 | 2 | 3 | 4,
    // Always set, as takeIntent sets it: 1 on a toggling line, else 0.
    toggleImmortal: m[7] === undefined ? 0 : 1,
  };
  return { intent, count };
}

function parseOrReject(text: string): Replay {
  if (text.length > REPLAY_MAX_CHARS) throw new Reject(1, `replay larger than ${REPLAY_MAX_CHARS} characters`);
  const lines = text.split('\n');
  if (lines.length > 1 && lines.at(-1) === '') lines.pop();
  const first = lines[0] ?? '';
  if (!RE_PRINTABLE.test(first)) throw new Reject(1, 'non-printable or non-ASCII character');
  const parsed = parseHeader(first);
  const runs: ReplayRun[] = [];
  const marks: ReplayMark[] = [];
  let ticks = 0;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const lineNo = i + 1;
    if (line.length > REPLAY_MAX_LINE) throw new Reject(lineNo, `line longer than ${REPLAY_MAX_LINE} characters`);
    if (!RE_PRINTABLE.test(line)) throw new Reject(lineNo, 'non-printable or non-ASCII character');
    if (line === '') throw new Reject(lineNo, 'blank line');
    if (line.startsWith('#')) {
      const mark = RE_MARK.exec(line);
      if (mark !== null) marks.push({ tick: ticks, note: mark[1] ?? '' });
      continue;
    }
    const run = parseTickLine(line, lineNo, parsed);
    ticks += run.count;
    if (ticks > REPLAY_MAX_TICKS) throw new Reject(lineNo, `replay longer than ${REPLAY_MAX_TICKS} ticks`);
    runs.push(run);
  }
  return { header: parsed.header, runs, marks, ticks };
}

export function parseReplay(text: string): ReplayParse {
  try {
    return { ok: true, replay: parseOrReject(text) };
  } catch (err) {
    if (err instanceof Reject) return { ok: false, line: err.line, reason: err.reason };
    return { ok: false, line: 0, reason: 'internal parser error' };
  }
}

const intentLine = (x: TickIntent): string => `${x.move} ${x.strafe} ${x.turnBam} ${x.fire} ${x.use} ${x.weapon}${x.toggleImmortal === 1 ? ' 1' : ''}`;

/**
 * The lowest intent= version that holds the runs: v5 when a tick selects weapon 4, the bomb; else v4 when one strafes a
 * fraction of a walk; else v3 when one selects weapon 3, the fist; else v2 when one toggles immortal mode; else v1.
 */
function intentVersion(runs: readonly ReplayRun[]): IntentVersion {
  if (runs.some((run) => run.intent.weapon === 4)) return 'v5';
  if (runs.some((run) => !Number.isInteger(run.intent.strafe))) return 'v4';
  if (runs.some((run) => run.intent.weapon === 3)) return 'v3';
  return runs.some((run) => run.intent.toggleImmortal === 1) ? 'v2' : 'v1';
}

/**
 * Writes the canonical text: header, the columns comment, runs, with marks at their ticks, at the lowest intent= version
 * that holds the stream: v5 when it selects the bomb, v4 when it strafes a fraction of a walk, v3 when it selects the
 * fist, v2 when it toggles immortal mode (each with v2's columns comment), any other v1. A strafe prints as its number
 * does, the canonical decimal of an eighth (0.5, -0.125), and −0 as 0.
 */
export function serializeReplay(r: Replay): string {
  const h = r.header;
  const version = intentVersion(r.runs);
  const head = [`#replay format=${REPLAY_FORMAT_VERSION}`, `intent=${version}`, `level=${h.level}`, `seed=${h.seed}`, `layout=${h.layout}`];
  if (h.options.length > 0) head.push(`options=${h.options.map((o) => `${o.key}:${o.value}`).join(',')}`);
  if (h.build !== null) head.push(`build=${h.build}`);
  const out = [head.join(' '), version === 'v1' ? REPLAY_COLUMNS_COMMENT : REPLAY_COLUMNS_COMMENT_V2];
  const marks = [...r.marks].sort((a, b) => a.tick - b.tick);
  let m = 0;
  let tick = 0;
  const flushMarks = (upTo: number): void => {
    while (m < marks.length && (marks[m]?.tick ?? 0) <= upTo) {
      const note = marks[m]?.note ?? '';
      out.push(note === '' ? '# mark' : `# mark ${note}`);
      m += 1;
    }
  };
  for (const run of r.runs) {
    let left = run.count;
    while (left > 0) {
      flushMarks(tick);
      // Split the run at the next mark that falls inside it.
      const nextMark = marks[m]?.tick ?? Infinity;
      const n = Math.min(left, nextMark > tick ? nextMark - tick : left);
      out.push(n === 1 ? intentLine(run.intent) : `${intentLine(run.intent)} x${n}`);
      tick += n;
      left -= n;
    }
  }
  flushMarks(Infinity);
  return `${out.join('\n')}\n`;
}

/** Equal intents, an absent toggle being 0: a toggle tick never merges into a neighbour that does not toggle. */
const sameIntent = (a: TickIntent, b: TickIntent): boolean =>
  a.move === b.move && a.strafe === b.strafe && a.turnBam === b.turnBam && a.fire === b.fire && a.use === b.use && a.weapon === b.weapon && (a.toggleImmortal ?? 0) === (b.toggleImmortal ?? 0);

/** Merges equal neighbours into runs of at most REPLAY_MAX_TICKS. */
export function compressIntents(intents: readonly TickIntent[]): ReplayRun[] {
  const runs: { intent: TickIntent; count: number }[] = [];
  for (const intent of intents) {
    const last = runs.at(-1);
    if (last !== undefined && last.count < REPLAY_MAX_TICKS && sameIntent(last.intent, intent)) last.count += 1;
    else runs.push({ intent, count: 1 });
  }
  return runs;
}

/** One intent per tick. */
export function expandReplay(r: Replay): TickIntent[] {
  const out: TickIntent[] = [];
  for (const run of r.runs) for (let i = 0; i < run.count; i++) out.push(run.intent);
  return out;
}
