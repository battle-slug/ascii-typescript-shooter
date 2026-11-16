import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseReplay } from '../../src/core/replay/format.ts';
import { runReplay } from '../../src/core/replay/run.ts';
import { readLevel, readReplay, replayPath } from '../../tools/lib/files.ts';

const TOOL = fileURLToPath(new URL('../../tools/play.ts', import.meta.url));
const LEVEL = readLevel('typesetter-test');
const DOOR = replayPath('door-use');

function play(args: string[], input = ''): { code: number; out: string; err: string } {
  try {
    const out = execFileSync(process.execPath, [TOOL, ...args], { encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'pipe'] });
    return { code: 0, out, err: '' };
  } catch (e) {
    const x = e as { status: number; stdout: string; stderr: string };
    return { code: x.status, out: x.stdout, err: x.stderr };
  }
}
const lines = (out: string): Record<string, unknown>[] => out.trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);

describe('play.ts --replay', () => {
  it('prints the frame at --to, equal to the Session frame there', () => {
    const r = play(['--replay', DOOR, '--to', '200']);
    expect(r.code).toBe(0);
    const s = runReplay(readReplay(DOOR), LEVEL, { to: 200 }).session;
    expect(r.out).toBe(`${s.frame('text')}\n`);
  });

  it('--frame golden names the replay; --json wraps the frame', () => {
    const golden = play(['--replay', DOOR, '--to', '3', '--frame', 'golden']);
    expect(golden.out).toMatch(/^frame-format=1 cell-buffer=1\nreplay=door-use seed=42 tick=3 /);
    const j = JSON.parse(play(['--replay', DOOR, '--to', '3', '--frame', 'annotated', '--json']).out);
    expect(j).toMatchObject({ ok: true, tick: 3, frame: { format: 'annotated-v1', tick: 3 } });
  });

  it('runs to the end without --to, and --layout overrides the header', () => {
    const j = JSON.parse(play(['--replay', DOOR, '--json', '--layout', 'desktop-1366']).out);
    expect(j.tick).toBe(readReplay(DOOR).ticks);
    expect((j.frame as string).split('\n')[0]!.length).toBeGreaterThan(100);
  });

  it('exits 1 for a missing or bad replay and 2 for usage errors, with JSON errors and no stack', () => {
    expect(play(['--replay', '/nope.replay.txt']).code).toBe(1);
    expect(play(['--replay', DOOR, '--frame', 'png']).code).toBe(2);
    expect(play(['--frobnicate']).code).toBe(2);
    expect(play([]).code).toBe(2);
    const r = play(['--replay', '/nope.replay.txt', '--json']);
    expect(JSON.parse(r.out)).toMatchObject({ ok: false });
    expect(r.out).not.toMatch(/\n\s+at /);
  });
});

describe('play.ts --repl', () => {
  it('answers one JSON line per command: step, frame, state, options, layout', () => {
    const cmds = [
      { id: 1, cmd: 'step', intent: { move: 1 }, repeat: 10 },
      { id: 2, cmd: 'state' },
      { id: 3, cmd: 'options', options: { mono: true } },
      { id: 4, cmd: 'layout', layout: 'pixel4a-landscape' },
      { id: 5, cmd: 'frame', format: 'text' },
      { id: 6, cmd: 'step', intents: [{ turnBam: 1000000 }, { strafe: -1 }], render: 'every' },
    ];
    const r = play(['--repl', '--level', 'typesetter-test', '--seed', '42', '--layout', 'pixel4a-portrait'], cmds.map((c) => JSON.stringify(c)).join('\n'));
    expect(r.code).toBe(0);
    const out = lines(r.out);
    expect(out.map((o) => o['id'])).toEqual([1, 2, 3, 4, 5, 6]);
    expect(out.every((o) => o['ok'] === true)).toBe(true);
    expect(out[0]).toMatchObject({ tick: 10 });
    expect((out[1]!['state'] as { player: { x: number } }).player.x).toBeGreaterThan(3.5);
    expect(out[2]).toMatchObject({ options: { mono: true, degradeStep: 0 } });
    expect(out[3]).toMatchObject({ layout: { name: 'pixel4a-landscape' } });
    expect(typeof out[4]!['frame']).toBe('string');
    expect(out[5]).toMatchObject({ tick: 12 });
  });

  it('snapshot and restore round-trip through base64', () => {
    const input = [{ cmd: 'step', intent: { move: 1 }, repeat: 5 }, { cmd: 'snapshot' }].map((c) => JSON.stringify(c)).join('\n');
    const first = lines(play(['--repl', '--level', 'typesetter-test'], input).out);
    const snap = first[1]!['snapshot'] as string;
    const second = lines(
      play(['--repl', '--level', 'typesetter-test'], [{ cmd: 'restore', snapshot: snap }, { cmd: 'state' }].map((c) => JSON.stringify(c)).join('\n')).out,
    );
    expect(second[0]).toMatchObject({ ok: true, tick: 5 });
    expect((second[1]!['state'] as { tick: number }).tick).toBe(5);
  });

  it('a bad command gets a JSON error, the REPL goes on, and the exit code is 2', () => {
    const input = ['not json', JSON.stringify({ cmd: 'fly' }), JSON.stringify({ cmd: 'step', intent: { move: 3 } }), JSON.stringify({ cmd: 'restore', snapshot: 'AAAA' }), JSON.stringify({ cmd: 'state' })].join('\n');
    const r = play(['--repl', '--level', 'typesetter-test'], input);
    expect(r.code).toBe(2);
    const out = lines(r.out);
    expect(out.map((o) => o['ok'])).toEqual([false, false, false, false, true]);
    expect(out.every((o) => o['ok'] === true || typeof o['error'] === 'string')).toBe(true);
    expect((out[4]!['state'] as { tick: number }).tick).toBe(0);
  });

  it('starts from a replay at --to, and --record writes the steps it took as a replay', () => {
    const dir = mkdtempSync(join(tmpdir(), 'play-'));
    const rec = join(dir, 'out.replay.txt');
    const input = [{ cmd: 'step', intent: { move: 1 }, repeat: 4 }, { cmd: 'step', intent: { use: 1 } }].map((c) => JSON.stringify(c)).join('\n');
    const r = play(['--repl', '--replay', DOOR, '--to', '100', '--record', rec], input);
    expect(r.code).toBe(0);
    const parsed = parseReplay(readFileSync(rec, 'utf8'));
    if (!parsed.ok) throw new Error(parsed.reason);
    expect(parsed.replay.ticks).toBe(105);
    expect(parsed.replay.header).toMatchObject({ level: 'typesetter-test', seed: 42, layout: 'pixel4a-portrait' });
    // Replaying the recording reaches the REPL's last state.
    const end = runReplay(parsed.replay, LEVEL).session;
    const live = lines(play(['--repl', '--replay', DOOR, '--to', '100'], `${input}\n${JSON.stringify({ cmd: 'state' })}`).out);
    expect(end.state()).toEqual(live[2]!['state']);
  });
});
