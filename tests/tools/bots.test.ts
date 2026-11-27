// The replay-recording bots (tools/bots/): each reproduces its committed
// replay byte for byte, marks and comments included. The negative controls
// change one parameter of the invocation and get a different replay.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CROWD_BOT, recordCrowdAlert } from '../../tools/bots/crowd-alert.ts';
import { DRY_BOT, recordDryRun } from '../../tools/bots/dry-run.ts';
import { KEY_BOT, recordKeyDoors } from '../../tools/bots/key-doors.ts';
import { recordStressArena, STRESS_BOT } from '../../tools/bots/stress-arena.ts';
import { replayPath } from '../../tools/lib/files.ts';

const committed = (name: string): string => readFileSync(replayPath(name), 'utf8');

describe('tools/bots', () => {
  it('crowd-alert: the bot reproduces the committed replay; one waypoint moved by 0.1 does not', () => {
    expect(recordCrowdAlert()).toBe(committed('crowd-alert'));
    const moved = CROWD_BOT.waypoints.map(([x, y], i) => [x, i === 1 ? y - 0.1 : y] as const);
    expect(recordCrowdAlert({ ...CROWD_BOT, waypoints: moved })).not.toBe(committed('crowd-alert'));
  }, 30_000);

  it('stress-arena: the bot reproduces the committed replay; at the keyboard turn rate it does not', () => {
    expect(recordStressArena()).toBe(committed('stress-arena'));
    expect(recordStressArena({ ...STRESS_BOT, turnFactor: 1 })).not.toBe(committed('stress-arena'));
  }, 30_000);

  it('dry-run: the bot reproduces the committed replay; its doorway point moved by 0.1 does not', () => {
    expect(recordDryRun()).toBe(committed('dry-run'));
    expect(recordDryRun({ ...DRY_BOT, door: [DRY_BOT.door[0], DRY_BOT.door[1] - 0.1] })).not.toBe(committed('dry-run'));
  }, 30_000);

  it('key-doors: the bot reproduces the committed replay; the wait after its refused use a tick longer does not', () => {
    expect(recordKeyDoors()).toBe(committed('key-doors'));
    expect(recordKeyDoors({ ...KEY_BOT, refusedWait: KEY_BOT.refusedWait + 1 })).not.toBe(committed('key-doors'));
  }, 30_000);

  it.each(['crowd-alert', 'dry-run', 'key-doors'])('%s: --check exits 0 and says so in JSON', (name) => {
    const tool = fileURLToPath(new URL(`../../tools/bots/${name}.ts`, import.meta.url));
    const out = execFileSync(process.execPath, [tool, '--check', '--json'], { encoding: 'utf8' });
    expect(JSON.parse(out)).toEqual({ ok: true, replay: name, identical: true });
  }, 30_000);
});
