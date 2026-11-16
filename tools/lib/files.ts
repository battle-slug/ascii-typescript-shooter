// Shared file access for tools and tests: levels by id, replays by path.
// Tools report failures as ToolError, which carries the exit code to use.

import { readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseReplay, type Replay } from '../../src/core/replay/format.ts';

export const ROOT = fileURLToPath(new URL('../../', import.meta.url));

export class ToolError extends Error {
  readonly code: number;
  constructor(message: string, code: number) {
    super(message);
    this.name = 'ToolError';
    this.code = code;
  }
}

const RE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** The text of levels/<id>.txt. */
export function readLevel(id: string): string {
  if (!RE_ID.test(id)) throw new ToolError(`bad level id '${id.slice(0, 64)}'`, 1);
  try {
    return readFileSync(resolve(ROOT, 'levels', `${id}.txt`), 'utf8');
  } catch {
    throw new ToolError(`no level '${id}' in levels/`, 1);
  }
}

/** A replay file, parsed; a parse error names the line. */
export function readReplay(path: string): Replay {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    throw new ToolError(`cannot read replay ${path}`, 1);
  }
  const r = parseReplay(text);
  if (!r.ok) throw new ToolError(`${path}:${r.line}: ${r.reason}`, 1);
  return r.replay;
}

/** tests/replays/turn-sweep.replay.txt → turn-sweep. */
export const replayName = (path: string): string => basename(path).replace(/\.replay\.txt$/, '');

/** The committed replays (tests/replays/<name>.replay.txt). */
export const replayPath = (name: string): string => resolve(ROOT, 'tests', 'replays', `${name}.replay.txt`);
