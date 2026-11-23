// Plain-text replays (tests/replays/*.replay.txt): a TickIntent stream.
//
//   #replay format=v1 intent=v1 level=<id> seed=<uint32> layout=<id> [options=k:v,...] [build=<id>]
//   # move strafe turnBam fire use weapon  [xN repeats]
//   1 0 0 0 0 0 x60
//   # mark <note>
//   0 1 4194304 1 0 0 x30
//
// Grammar (fixed): line 1 is the header (keys in any order, each once; format=
// and intent= must match this build, build= is informational). Every later
// line is either a `#` comment, a `# mark <note>` (recorded at the current
// tick), or 6 canonical integers separated by single spaces with an optional
// ` xN` repeat (1 ≤ N ≤ REPLAY_MAX_TICKS). Only printable ASCII; no blank lines
// except one final newline. Limits: REPLAY_MAX_LINE characters per body line,
// REPLAY_MAX_HEADER for the header, REPLAY_MAX_TICKS ticks in all, and
// REPLAY_MAX_CHARS of text.
//
// The parser is a trust boundary: it returns { ok: false, line, reason } and
// never throws, never evaluates input, and never keys an object by an input string.

import { INT32_MAX, INT32_MIN } from '../math/angle.ts';
import { INTENT_VERSION, type TickIntent } from '../sim/input.ts';

export const REPLAY_FORMAT_VERSION = 'v1';
/** 1 hour at 60 ticks/s. Also the largest xN. */
export const REPLAY_MAX_TICKS = 216_000;
export const REPLAY_MAX_LINE = 128;
/** The header carries level, layout, options and build, so it gets a longer limit. */
export const REPLAY_MAX_HEADER = 256;
export const REPLAY_MAX_CHARS = 8 * 1024 * 1024;

export const REPLAY_COLUMNS_COMMENT = '# move strafe turnBam fire use weapon  [xN repeats]';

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
const RE_TICK = new RegExp(`^${RE_INT} ${RE_INT} ${RE_INT} ([01]) ([01]) ([012])(?: x([1-9][0-9]{0,5}))?$`);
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

function parseHeader(line: string): ReplayHeader {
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
  if (values.get('intent') !== INTENT_VERSION) throw new Reject(1, 'unsupported intent version');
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
  return { level, seed, layout, options: optionsText === undefined ? [] : parseOptions(optionsText), build: buildText ?? null };
}

function inRange(v: number, lo: number, hi: number): boolean {
  return v >= lo && v <= hi;
}

function parseTickLine(line: string, lineNo: number): ReplayRun {
  const m = RE_TICK.exec(line);
  if (m === null) throw new Reject(lineNo, 'expected 6 integers and an optional xN');
  const move = Number(m[1]);
  const strafe = Number(m[2]);
  const turnBam = Number(m[3]);
  const count = m[7] === undefined ? 1 : Number(m[7]);
  if (!inRange(move, -1, 1)) throw new Reject(lineNo, 'move must be -1, 0 or 1');
  if (!inRange(strafe, -1, 1)) throw new Reject(lineNo, 'strafe must be -1, 0 or 1');
  if (!inRange(turnBam, INT32_MIN, INT32_MAX)) throw new Reject(lineNo, 'turnBam must be an Int32');
  if (count > REPLAY_MAX_TICKS) throw new Reject(lineNo, `xN must be at most ${REPLAY_MAX_TICKS}`);
  const intent: TickIntent = {
    move: move as -1 | 0 | 1,
    strafe: strafe as -1 | 0 | 1,
    turnBam,
    fire: Number(m[4]) as 0 | 1,
    use: Number(m[5]) as 0 | 1,
    weapon: Number(m[6]) as 0 | 1 | 2,
    // Every parsed intent has the whole TickIntent's shape; intent=v1 has no toggle.
    toggleImmortal: 0,
  };
  return { intent, count };
}

function parseOrReject(text: string): Replay {
  if (text.length > REPLAY_MAX_CHARS) throw new Reject(1, `replay larger than ${REPLAY_MAX_CHARS} characters`);
  const lines = text.split('\n');
  if (lines.length > 1 && lines.at(-1) === '') lines.pop();
  const first = lines[0] ?? '';
  if (!RE_PRINTABLE.test(first)) throw new Reject(1, 'non-printable or non-ASCII character');
  const header = parseHeader(first);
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
    const run = parseTickLine(line, lineNo);
    ticks += run.count;
    if (ticks > REPLAY_MAX_TICKS) throw new Reject(lineNo, `replay longer than ${REPLAY_MAX_TICKS} ticks`);
    runs.push(run);
  }
  return { header, runs, marks, ticks };
}

export function parseReplay(text: string): ReplayParse {
  try {
    return { ok: true, replay: parseOrReject(text) };
  } catch (err) {
    if (err instanceof Reject) return { ok: false, line: err.line, reason: err.reason };
    return { ok: false, line: 0, reason: 'internal parser error' };
  }
}

const intentLine = (x: TickIntent): string => `${x.move} ${x.strafe} ${x.turnBam} ${x.fire} ${x.use} ${x.weapon}`;

/** Writes the canonical text: header, the columns comment, runs, with marks at their ticks. */
export function serializeReplay(r: Replay): string {
  const h = r.header;
  const head = [`#replay format=${REPLAY_FORMAT_VERSION}`, `intent=${INTENT_VERSION}`, `level=${h.level}`, `seed=${h.seed}`, `layout=${h.layout}`];
  if (h.options.length > 0) head.push(`options=${h.options.map((o) => `${o.key}:${o.value}`).join(',')}`);
  if (h.build !== null) head.push(`build=${h.build}`);
  const out = [head.join(' '), REPLAY_COLUMNS_COMMENT];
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

const sameIntent = (a: TickIntent, b: TickIntent): boolean =>
  a.move === b.move && a.strafe === b.strafe && a.turnBam === b.turnBam && a.fire === b.fire && a.use === b.use && a.weapon === b.weapon;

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
