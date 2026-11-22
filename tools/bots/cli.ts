// The CLI the replay-recording bots share (tools/bots/*.ts): print the
// replay, write it with --out, or with --check compare it byte for byte with
// the committed tests/replays/<name>.replay.txt.

import { readFileSync, writeFileSync } from 'node:fs';
import { emit, parseArgs, ToolError } from '../lib/cli.ts';
import { replayPath } from '../lib/files.ts';

/** Exit codes: 0 written, or (--check) identical; 1 (--check) different; 2 usage. */
export function botMain(argv: readonly string[], name: string, record: () => string): number {
  const args = parseArgs(argv, ['out'], ['check']);
  if (args.positional.length > 0) throw new ToolError(`usage: node tools/bots/${name}.ts [--out <file>] [--check] [--json]`, 2);
  const text = record();
  if (args.flags.has('check')) {
    const committed = readFileSync(replayPath(name), 'utf8');
    const same = committed === text;
    emit(args.json, { ok: true, replay: name, identical: same }, same ? `${name}: the bot reproduces the committed replay byte for byte` : `${name}: the bot's replay differs from tests/replays/${name}.replay.txt`);
    return same ? 0 : 1;
  }
  const out = args.values.get('out');
  if (out === undefined) {
    if (args.json) emit(true, { ok: true, replay: name, text }, '');
    else process.stdout.write(text);
    return 0;
  }
  writeFileSync(out, text);
  emit(args.json, { ok: true, replay: name, file: out }, `${name}: wrote ${out}`);
  return 0;
}

