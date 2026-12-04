// ?record=1 (task 1.9; plan: "Session API and agent interfaces"): the browser
// records each tick's TickIntent into preallocated arrays and offers the run
// as .replay.txt text. The text parses, and replaying it gives the live run's
// per-tick simHash (the live Session is made with the dev formats,
// core/dev-formats.ts, which hold the sim hash); marks land at their tick; a
// full recorder keeps the start (a replay always runs from tick 0) and counts
// what it dropped. The text is the lowest intent= version that holds the run:
// v5 with the bomb, v4 with a fractional strafe, v3 with the fist, v2 with an
// immortal toggle, else v1.

import { describe, expect, it } from 'vitest';
import { createSession } from '../../src/core/dev-formats.ts';
import { DEFAULT_RENDER_OPTIONS, withOptions } from '../../src/core/options.ts';
import { expandReplay, parseReplay, REPLAY_COLUMNS_COMMENT, REPLAY_COLUMNS_COMMENT_V2, REPLAY_MAX_LINE, REPLAY_MAX_TICKS } from '../../src/core/replay/format.ts';
import { createIntentRecorder, MARK_NOTE_MAX, recordingHeader } from '../../src/core/replay/recorder.ts';
import { runReplay } from '../../src/core/replay/run.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { level, REPLAY_TIMEOUT_MS } from '../determinism/shared.ts';

const LEVEL = level('typesetter-test');
const intent = (t: number): TickIntent => ({
  move: ((t >> 4) % 3) - 1 as -1 | 0 | 1,
  strafe: ((t >> 5) % 3) - 1 as -1 | 0 | 1,
  turnBam: t % 7 === 0 ? -(t * 1_000_003) | 0 : 4_000_000,
  fire: (t >> 3) & 1 ? 1 : 0,
  use: t % 40 === 0 ? 1 : 0,
  weapon: t === 200 ? 2 : t === 260 ? 1 : 0,
});
const HEADER = recordingHeader({ level: 'typesetter-test', seed: 0, layout: 'pixel4a-portrait', options: withOptions(DEFAULT_RENDER_OPTIONS, { mono: true }), degradeStep: 0, build: 'dev' });

describe('the intent recorder', () => {
  it('records a live run whose replay text reproduces every tick of it', () => {
    const live = createSession({ level: LEVEL, seed: 0, layout: 'pixel4a-portrait' });
    const rec = createIntentRecorder();
    const sims = [live.simHash()];
    for (let t = 0; t < 400; t++) {
      const x = intent(t);
      rec.record(x);
      live.step(x, { render: 'none' });
      sims.push(live.simHash());
    }
    expect(rec.ticks).toBe(400);
    const parsed = parseReplay(rec.text(HEADER));
    if (!parsed.ok) throw new Error(`${parsed.line}: ${parsed.reason}`);
    expect(parsed.replay.ticks).toBe(400);
    expect(parsed.replay.header).toMatchObject({ level: 'typesetter-test', seed: 0, layout: 'pixel4a-portrait', build: 'dev' });
    expect(parsed.replay.header.options).toContainEqual({ key: 'mono', value: 1 });
    expect(runReplay(parsed.replay, LEVEL).hashes.ticks.map((h) => h.sim)).toEqual(sims);
  }, REPLAY_TIMEOUT_MS);

  it('records the immortal toggle: the text is intent=v2 with each toggle on its tick, and replaying it gives every simHash of the live run', () => {
    const toggles = new Set([5, 6, 150, 151, 152, 300]);
    const live = createSession({ level: LEVEL, seed: 0, layout: 'pixel4a-portrait' });
    const rec = createIntentRecorder();
    const sims = [live.simHash()];
    const modes: boolean[] = [];
    for (let t = 0; t < 400; t++) {
      const x: TickIntent = { ...intent(t), toggleImmortal: toggles.has(t) ? 1 : 0 };
      rec.record(x);
      live.step(x, { render: 'none' });
      sims.push(live.simHash());
      modes.push(live.immortal);
    }
    // Rising edges at 5, 150 and 300: on, off, on.
    expect([modes[4], modes[5], modes[149], modes[150], modes[299], modes[300]]).toEqual([false, true, true, false, false, true]);
    const text = rec.text(HEADER);
    expect(text.split('\n')[0]).toMatch(/^#replay format=v1 intent=v2 /);
    const parsed = parseReplay(text);
    if (!parsed.ok) throw new Error(`${parsed.line}: ${parsed.reason}`);
    expect(expandReplay(parsed.replay).flatMap((x, t) => (x.toggleImmortal === 1 ? [t] : []))).toEqual([...toggles]);
    expect(runReplay(parsed.replay, LEVEL).hashes.ticks.map((h) => h.sim)).toEqual(sims);
    // The control: with the toggles dropped the replay is another run (the mode is in the sim hash).
    const dropped = { ...parsed.replay, runs: parsed.replay.runs.map((r) => ({ ...r, intent: { ...r.intent, toggleImmortal: 0 as const } })) };
    expect(runReplay(dropped, LEVEL).hashes.ticks.map((h) => h.sim)).not.toEqual(sims);
  }, REPLAY_TIMEOUT_MS);

  it('records the fist: a run that selects weapon 3 is intent=v3 text with the v2 columns comment, every field kept (the toggle too), and replaying it gives every simHash of the live run', () => {
    const fist = new Set([20, 150, 300]);
    const live = createSession({ level: LEVEL, seed: 0, layout: 'pixel4a-portrait' });
    const rec = createIntentRecorder();
    const sims = [live.simHash()];
    const taken: TickIntent[] = [];
    for (let t = 0; t < 400; t++) {
      const x: TickIntent = { ...intent(t), weapon: fist.has(t) ? 3 : intent(t).weapon, toggleImmortal: t === 1 ? 1 : 0 };
      rec.record(x);
      taken.push(x);
      live.step(x, { render: 'none' });
      sims.push(live.simHash());
    }
    const text = rec.text(HEADER);
    expect(text.split('\n').slice(0, 2)).toEqual([expect.stringMatching(/^#replay format=v1 intent=v3 /), REPLAY_COLUMNS_COMMENT_V2]);
    const parsed = parseReplay(text);
    if (!parsed.ok) throw new Error(`${parsed.line}: ${parsed.reason}`);
    expect(expandReplay(parsed.replay)).toEqual(taken);
    expect(runReplay(parsed.replay, LEVEL).hashes.ticks.map((h) => h.sim)).toEqual(sims);
    // The control: with weapon 3 left out the replay is another run (the fist strikes where the rifle would fire).
    const rifle = { ...parsed.replay, runs: parsed.replay.runs.map((r) => ({ ...r, intent: { ...r.intent, weapon: r.intent.weapon === 3 ? (0 as const) : r.intent.weapon } })) };
    expect(runReplay(rifle, LEVEL).hashes.ticks.map((h) => h.sim)).not.toEqual(sims);
  }, REPLAY_TIMEOUT_MS);

  it('records the strafe as an amount: ±1, ±½ and ±⅛ come back exactly beside every other field of the tick (move, fire, use, weapon, the toggle), offered as intent=v4 text with the v2 columns comment that replays every simHash of the live run', () => {
    const strafes = [1, 0.5, 0.125, 0, -0.125, -0.5, -1];
    const live = createSession({ level: LEVEL, seed: 0, layout: 'pixel4a-portrait' });
    const rec = createIntentRecorder();
    const sims = [live.simHash()];
    const taken: TickIntent[] = [];
    for (let t = 0; t < 400; t++) {
      const x: TickIntent = { ...intent(t), strafe: strafes[(t >> 2) % strafes.length] ?? 0, weapon: t === 90 ? 3 : intent(t).weapon, toggleImmortal: t === 1 || t === 300 ? 1 : 0 };
      rec.record(x);
      taken.push(x);
      live.step(x, { render: 'none' });
      sims.push(live.simHash());
    }
    const text = rec.text(HEADER);
    expect(text.split('\n').slice(0, 2)).toEqual([expect.stringMatching(/^#replay format=v1 intent=v4 /), REPLAY_COLUMNS_COMMENT_V2]);
    const parsed = parseReplay(text);
    if (!parsed.ok) throw new Error(`${parsed.line}: ${parsed.reason}`);
    expect(expandReplay(parsed.replay)).toEqual(taken);
    expect(new Set(expandReplay(parsed.replay).map((x) => x.strafe))).toEqual(new Set(strafes));
    expect(runReplay(parsed.replay, LEVEL).hashes.ticks.map((h) => h.sim)).toEqual(sims);
    // The control: with each fractional strafe made whole the replay is another run (the sim steps the amount).
    const whole = { ...parsed.replay, runs: parsed.replay.runs.map((r) => ({ ...r, intent: { ...r.intent, strafe: Math.sign(r.intent.strafe) } })) };
    expect(runReplay(whole, LEVEL).hashes.ticks.map((h) => h.sim)).not.toEqual(sims);
  }, REPLAY_TIMEOUT_MS);

  it('records the bomb: a run that selects weapon 4 is intent=v5 text with the v2 columns comment, every field kept (the toggle, the fist and a half strafe too), and replaying it gives every simHash of the live run', () => {
    // The bomb on tick 10, thrown while fire is held (the start's rounds allow two throws), the fist on 150, the bomb
    // again on 300 (refused: fewer than BOMB_AMMO rounds are left by then), a half strafe on every fourth tick.
    const live = createSession({ level: LEVEL, seed: 0, layout: 'pixel4a-portrait' });
    const rec = createIntentRecorder();
    const sims = [live.simHash()];
    const taken: TickIntent[] = [];
    const thrown: number[] = [];
    for (let t = 0; t < 400; t++) {
      const x: TickIntent = { ...intent(t), weapon: t === 10 || t === 300 ? 4 : t === 150 ? 3 : intent(t).weapon, strafe: t % 4 === 0 ? 0.5 : intent(t).strafe, toggleImmortal: t === 1 ? 1 : 0 };
      rec.record(x);
      taken.push(x);
      live.step(x, { render: 'none' });
      sims.push(live.simHash());
      if (live.state().player.shot === 4) thrown.push(t);
    }
    expect(thrown.length, 'it threw').toBeGreaterThan(0);
    const text = rec.text(HEADER);
    expect(text.split('\n').slice(0, 2)).toEqual([expect.stringMatching(/^#replay format=v1 intent=v5 /), REPLAY_COLUMNS_COMMENT_V2]);
    const parsed = parseReplay(text);
    if (!parsed.ok) throw new Error(`${parsed.line}: ${parsed.reason}`);
    expect(expandReplay(parsed.replay)).toEqual(taken);
    expect(runReplay(parsed.replay, LEVEL).hashes.ticks.map((h) => h.sim)).toEqual(sims);
    // The control: with weapon 4 left out the replay is another run (the rifle fires where the bomb was thrown).
    const rifle = { ...parsed.replay, runs: parsed.replay.runs.map((r) => ({ ...r, intent: { ...r.intent, weapon: r.intent.weapon === 4 ? (0 as const) : r.intent.weapon } })) };
    expect(runReplay(rifle, LEVEL).hashes.ticks.map((h) => h.sim)).not.toEqual(sims);
  }, REPLAY_TIMEOUT_MS);

  it('a recording whose strafes are all whole keeps its version: v1, v2 or v3 as before', () => {
    const rec = createIntentRecorder();
    for (let t = 0; t < 50; t++) rec.record({ ...intent(t), strafe: [-1, 0, 1][t % 3] ?? 0 });
    expect(rec.text(HEADER).split('\n')[0]).toMatch(/^#replay format=v1 intent=v1 /);
    rec.record({ ...IDLE_INTENT, strafe: -0.5 });
    expect(rec.text(HEADER).split('\n')[0]).toMatch(/^#replay format=v1 intent=v4 /);
  });

  it('a recording that never toggles is intent=v1, as before; one that toggles but never selects weapon 3 is v2', () => {
    const rec = createIntentRecorder();
    for (let t = 0; t < 50; t++) rec.record(intent(t));
    expect(rec.text(HEADER).split('\n').slice(0, 2)).toEqual([expect.stringMatching(/^#replay format=v1 intent=v1 /), REPLAY_COLUMNS_COMMENT]);
    rec.record({ ...IDLE_INTENT, weapon: 2, toggleImmortal: 1 });
    expect(rec.text(HEADER).split('\n').slice(0, 2)).toEqual([expect.stringMatching(/^#replay format=v1 intent=v2 /), REPLAY_COLUMNS_COMMENT_V2]);
  });

  it('negative control: a replay of different intents does not reproduce the live run', () => {
    const rec = createIntentRecorder();
    for (let t = 0; t < 100; t++) rec.record(t === 50 ? { ...intent(t), move: 1, turnBam: 1 << 26 } : intent(t));
    const live = createSession({ level: LEVEL, seed: 0, layout: 'pixel4a-portrait' });
    for (let t = 0; t < 100; t++) live.step(intent(t), { render: 'none' });
    const parsed = parseReplay(rec.text(HEADER));
    if (!parsed.ok) throw new Error(parsed.reason);
    expect(runReplay(parsed.replay, LEVEL).session.simHash()).not.toBe(live.simHash());
  }, REPLAY_TIMEOUT_MS);

  it('marks land at the current tick, with a printable note of at most MARK_NOTE_MAX characters', () => {
    const rec = createIntentRecorder();
    rec.mark();
    for (let t = 0; t < 10; t++) rec.record(IDLE_INTENT);
    rec.mark('door\nopens é');
    rec.mark('x'.repeat(500));
    rec.record({ ...IDLE_INTENT, move: 1 });
    const text = rec.text(HEADER);
    for (const line of text.split('\n').slice(1)) expect(line.length).toBeLessThanOrEqual(REPLAY_MAX_LINE);
    const parsed = parseReplay(text);
    if (!parsed.ok) throw new Error(parsed.reason);
    expect(parsed.replay.marks).toEqual([
      { tick: 0, note: 'n1' },
      { tick: 10, note: 'door?opens ?' },
      { tick: 10, note: 'x'.repeat(MARK_NOTE_MAX) },
    ]);
  });

  it('a full recorder keeps the first `capacity` ticks and counts the rest as dropped', () => {
    const rec = createIntentRecorder(5);
    for (let t = 0; t < 8; t++) rec.record(intent(t));
    expect(rec.ticks).toBe(5);
    expect(rec.dropped).toBe(3);
    const parsed = parseReplay(rec.text(HEADER));
    if (!parsed.ok) throw new Error(parsed.reason);
    expect(parsed.replay.ticks).toBe(5);
    expect(createIntentRecorder().capacity).toBe(REPLAY_MAX_TICKS);
  });

  it('an empty recording is a valid replay of 0 ticks', () => {
    const parsed = parseReplay(createIntentRecorder(4).text(HEADER));
    expect(parsed.ok && parsed.replay.ticks).toBe(0);
  });
});
