// Drive the game from a terminal or an agent, through the Session in lockstep.
//
// Replay mode: run a replay to a tick and print its frame.
//   node tools/play.ts --replay <file> [--to <tick>] [--frame text|annotated|golden] [--layout <preset>] [--json]
//   --json prints { ok: true, tick, frame } on one line.
//
// REPL mode: JSON lines on stdin, one JSON line answered per command on stdout.
//   node tools/play.ts --repl [--replay <file> [--to <tick>]] [--level <id>] [--seed <n>] [--layout <preset>] [--record <out.replay.txt>]
//   Without --replay the session starts at tick 0 of --level (default typesetter-test),
//   --seed (default 42) and --layout (default pixel4a-portrait).
//   Commands (an optional "id" is echoed back):
//     {"cmd":"step","intent":{"move":1,"turnBam":0,...},"repeat":10,"render":"last"}
//     {"cmd":"step","intents":[{...},{...}]}         missing intent fields are 0
//     {"cmd":"step","intent":{"toggleImmortal":1}}   immortal mode, on its rising edge (a repeat toggles once)
//     {"cmd":"frame","format":"text"|"annotated"|"golden"}
//     {"cmd":"options","options":{"mono":true,"degradeStep":1}}
//     {"cmd":"layout","layout":"pixel4a-landscape"}   or {"devW":1000,"devH":700}
//     {"cmd":"snapshot"}                              → "snapshot": base64 (SNAPSHOT_VERSION's layout)
//     {"cmd":"restore","snapshot":"<base64>"}         another version's (an older build's) is a bad command
//     {"cmd":"state"}
//   Answers are { ok: true, tick, ... } or { ok: false, error }. A bad command does
//   not end the REPL. --record writes every tick taken (from tick 0) as a replay
//   when stdin closes (intent=v5 if some tick selects weapon 4, the bomb; else
//   v4 if one strafes a fraction of a walk; else v3 if one selects weapon 3, the
//   fist; else v2 if one toggles immortal mode; else v1); a restore takes the
//   recording back to the intents taken up to its snapshot (across branches),
//   and with --record only a snapshot this REPL took can be restored.
//
// Exit codes: 0 success; 1 an unreadable or invalid replay or level; 2 usage,
// or (REPL) at least one bad command. Errors are JSON with --json or in the
// REPL, never a stack trace on stdout.

import { writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { createSession } from '../src/core/dev-formats.ts';
import { optionPairs } from '../src/core/options.ts';
import { compressIntents, serializeReplay, type Replay } from '../src/core/replay/format.ts';
import { sessionForReplay } from '../src/core/replay/run.ts';
import { SessionError, type Session } from '../src/core/session.ts';
import { IDLE_INTENT, type TickIntent } from '../src/core/sim/input.ts';
import { emit, intValue, parseArgs, runTool, type Args } from './lib/cli.ts';
import { readLevel, readReplay, replayName, ToolError } from './lib/files.ts';

const FRAMES = ['text', 'annotated', 'golden'] as const;
type FrameKind = (typeof FRAMES)[number];

interface Started {
  readonly session: Session;
  /** The intents run so far, one per tick from tick 0. */
  taken: TickIntent[];
  readonly header: Replay['header'];
  /** With --record: the intents taken up to each snapshot this REPL took, by its base64 (snapshot bytes are deterministic). */
  readonly snapshots: Map<string, readonly TickIntent[]> | null;
}

function start(args: Args): Started {
  const replayFile = args.values.get('replay');
  const layout = args.values.get('layout');
  if (replayFile !== undefined) {
    const replay = readReplay(replayFile);
    const level = readLevel(replay.header.level);
    const session = wrap(() => sessionForReplay(replay, level, layout === undefined ? { name: replayName(replayFile) } : { name: replayName(replayFile), layout }), 1);
    const to = intValue(args, 'to', replay.ticks);
    if (to > replay.ticks) throw new ToolError(`--to ${to} is past the replay's ${replay.ticks} ticks`, 2);
    const taken: TickIntent[] = [];
    outer: for (const run of replay.runs) {
      for (let i = 0; i < run.count; i++) {
        if (taken.length >= to) break outer;
        taken.push(run.intent);
      }
    }
    session.step(taken, { render: 'last' });
    return { session, taken, header: { ...replay.header, layout: layout ?? replay.header.layout, build: null }, snapshots: args.values.has('record') ? new Map() : null };
  }
  const levelId = args.values.get('level') ?? 'typesetter-test';
  const seed = intValue(args, 'seed', 42);
  const preset = layout ?? 'pixel4a-portrait';
  const session = wrap(() => createSession({ level: readLevel(levelId), seed, layout: preset }), 2);
  return { session, taken: [], header: { level: levelId, seed, layout: preset, options: optionPairs(session.options, session.options.degradeStep), build: null }, snapshots: args.values.has('record') ? new Map() : null };
}

function wrap<T>(f: () => T, code: number): T {
  try {
    return f();
  } catch (err) {
    if (err instanceof SessionError) throw new ToolError(err.message, code);
    throw err;
  }
}

function frameOf(session: Session, kind: FrameKind): unknown {
  return kind === 'annotated' ? session.frame('annotated') : kind === 'golden' ? session.frame('golden') : session.frame('text');
}

function frameKind(v: unknown): FrameKind {
  const k = v ?? 'text';
  if (typeof k !== 'string' || !(FRAMES as readonly string[]).includes(k)) throw new ToolError(`frame must be one of ${FRAMES.join(', ')}`, 2);
  return k as FrameKind;
}

// ---------------------------------------------------------------------------
// REPL

class BadCommand extends Error {}

const INTENT_KEYS = ['move', 'strafe', 'turnBam', 'fire', 'use', 'weapon', 'toggleImmortal'] as const;

function intentOf(v: unknown): TickIntent {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new BadCommand('an intent must be an object');
  const o = v as Record<string, unknown>;
  for (const k of Object.keys(o)) if (!(INTENT_KEYS as readonly string[]).includes(k)) throw new BadCommand(`unknown intent field '${k.slice(0, 32)}'`);
  const out: Record<string, unknown> = { ...IDLE_INTENT };
  for (const k of INTENT_KEYS) if (Object.hasOwn(o, k)) out[k] = o[k];
  return out as unknown as TickIntent;
}

const RE_BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

function command(st: Started, line: string): Record<string, unknown> {
  let msg: unknown;
  try {
    msg = JSON.parse(line);
  } catch {
    throw new BadCommand('not JSON');
  }
  if (typeof msg !== 'object' || msg === null || Array.isArray(msg)) throw new BadCommand('a command must be a JSON object');
  const m = msg as Record<string, unknown>;
  const s = st.session;
  switch (m['cmd']) {
    case 'step': {
      const one = m['intent'];
      const many = m['intents'];
      if ((one === undefined) === (many === undefined)) throw new BadCommand('step needs exactly one of intent or intents');
      const base = many === undefined ? [intentOf(one)] : Array.isArray(many) ? many.map(intentOf) : [];
      if (many !== undefined && !Array.isArray(many)) throw new BadCommand('intents must be an array');
      const repeat = m['repeat'] ?? 1;
      if (typeof repeat !== 'number' || !Number.isInteger(repeat) || repeat < 1 || repeat * base.length > 216_000) throw new BadCommand('repeat must be an integer, at most 216000 ticks in all');
      const render = m['render'] ?? 'last';
      if (render !== 'every' && render !== 'last' && render !== 'none') throw new BadCommand("render must be 'every', 'last' or 'none'");
      const intents: TickIntent[] = [];
      for (let i = 0; i < repeat; i++) intents.push(...base);
      s.step(intents, { render });
      st.taken.push(...intents);
      return { tick: s.tick };
    }
    case 'frame':
      return { tick: s.tick, frameTick: s.frame('cells').meta.tick, frame: frameOf(s, frameKind(m['format'])) };
    case 'options':
      s.setOptions((m['options'] ?? {}) as Parameters<Session['setOptions']>[0]);
      return { tick: s.tick, options: s.options };
    case 'layout': {
      const l = m['layout'];
      s.setLayout(l as Parameters<Session['setLayout']>[0]);
      return { tick: s.tick, layout: { name: s.layoutName, cols: s.layout.cols, rows: s.layout.rows, s: s.layout.s } };
    }
    case 'snapshot': {
      const b64 = Buffer.from(s.snapshot()).toString('base64');
      st.snapshots?.set(b64, st.taken.slice());
      return { tick: s.tick, snapshot: b64 };
    }
    case 'restore': {
      const b = m['snapshot'];
      if (typeof b !== 'string' || !RE_BASE64.test(b)) throw new BadCommand('snapshot must be base64');
      const bytes = Buffer.from(b, 'base64');
      // A recording goes back to the intents taken up to the snapshot, whatever branch ran since.
      const taken = st.snapshots?.get(bytes.toString('base64'));
      if (st.snapshots !== null && taken === undefined) throw new BadCommand('--record can only restore a snapshot this REPL took (the intents before it are unknown)');
      s.restore(new Uint8Array(bytes));
      if (taken !== undefined) st.taken = taken.slice();
      return { tick: s.tick };
    }
    case 'state':
      return { tick: s.tick, state: s.state() };
    default:
      throw new BadCommand(`unknown cmd '${String(m['cmd']).slice(0, 32)}'`);
  }
}

async function repl(st: Started, record: string | undefined): Promise<number> {
  let bad = 0;
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const raw of rl) {
    const line = raw.trim();
    if (line === '') continue;
    let id: unknown;
    try {
      const probe: unknown = JSON.parse(line);
      if (typeof probe === 'object' && probe !== null) id = (probe as Record<string, unknown>)['id'];
    } catch {
      id = undefined;
    }
    const tag = id === undefined ? {} : { id };
    try {
      process.stdout.write(`${JSON.stringify({ ...tag, ok: true, ...command(st, line) })}\n`);
    } catch (err) {
      if (!(err instanceof BadCommand || err instanceof SessionError || err instanceof ToolError)) throw err;
      bad += 1;
      process.stdout.write(`${JSON.stringify({ ...tag, ok: false, error: err.message })}\n`);
    }
  }
  if (record !== undefined) {
    const replay: Replay = { header: st.header, runs: compressIntents(st.taken), marks: [], ticks: st.taken.length };
    writeFileSync(record, serializeReplay(replay));
  }
  return bad > 0 ? 2 : 0;
}

function main(argv: readonly string[]): number | Promise<number> {
  const args = parseArgs(argv, ['replay', 'to', 'frame', 'layout', 'level', 'seed', 'record'], ['repl']);
  if (args.positional.length > 0) throw new ToolError(`unexpected argument '${args.positional[0]}'`, 2);
  if (args.flags.has('repl')) return repl(start(args), args.values.get('record'));
  if (!args.values.has('replay')) throw new ToolError('usage: node tools/play.ts --replay <file> [--to <tick>] [--frame text|annotated|golden] [--json] | --repl ...', 2);
  if (args.values.has('record')) throw new ToolError('--record needs --repl', 2);
  const kind = frameKind(args.values.get('frame'));
  const st = start(args);
  const frame = frameOf(st.session, kind);
  emit(args.json, { ok: true, tick: st.session.tick, frame }, typeof frame === 'string' ? frame.replace(/\n$/, '') : JSON.stringify(frame));
  return 0;
}

runTool(import.meta.url, main);
