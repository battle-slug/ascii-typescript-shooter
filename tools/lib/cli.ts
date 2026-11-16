// The shared tool contract: `--json` prints one JSON object per result on
// stdout (errors as { ok: false, reason }), otherwise text; every tool has
// documented, distinct exit codes, and 2 always means usage or bad input.
// Stack traces never reach stdout.

import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ToolError } from './files.ts';

export { ToolError };

export interface Args {
  readonly json: boolean;
  readonly flags: ReadonlySet<string>;
  readonly values: ReadonlyMap<string, string>;
  readonly positional: readonly string[];
}

/** Parses `--flag`, `--key value` (for keys in `valued`) and positionals; unknown flags are usage errors. */
export function parseArgs(argv: readonly string[], valued: readonly string[], booleans: readonly string[] = []): Args {
  const flags = new Set<string>();
  const values = new Map<string, string>();
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? '';
    if (!a.startsWith('--')) {
      positional.push(a);
      continue;
    }
    const eq = a.indexOf('=');
    const key = eq < 0 ? a.slice(2) : a.slice(2, eq);
    if (valued.includes(key)) {
      const v = eq < 0 ? argv[++i] : a.slice(eq + 1);
      if (v === undefined) throw new ToolError(`--${key} needs a value`, 2);
      values.set(key, v);
    } else if (key === 'json' || booleans.includes(key)) flags.add(key);
    else throw new ToolError(`unknown option --${key}`, 2);
  }
  return { json: flags.has('json'), flags, values, positional };
}

/** Writes a result: JSON (one line) with --json, else the text form. */
export function emit(json: boolean, value: unknown, text: string): void {
  if (json) process.stdout.write(`${JSON.stringify(value)}\n`);
  else if (text !== '') process.stdout.write(`${text}\n`);
}

/** An integer option, or `fallback`. */
export function intValue(args: Args, key: string, fallback: number, min = 0): number {
  const v = args.values.get(key);
  if (v === undefined) return fallback;
  if (!/^\d+$/.test(v) || Number(v) < min) throw new ToolError(`--${key} must be an integer ≥ ${min}`, 2);
  return Number(v);
}

/**
 * Runs `main` when `metaUrl` is the entry script. A ToolError prints as
 * { ok: false, reason } (or to stderr) and exits with its code; anything else
 * exits 2 with its message, never a stack trace on stdout.
 */
export function runTool(metaUrl: string, main: (argv: readonly string[]) => number | Promise<number>): void {
  const entry = process.argv[1];
  if (entry === undefined || resolve(entry) !== fileURLToPath(metaUrl)) return;
  const argv = process.argv.slice(2);
  const json = argv.includes('--json');
  const name = fileURLToPath(metaUrl).replace(/^.*\//, '').replace(/\.ts$/, '');
  const fail = (err: unknown): void => {
    const code = err instanceof ToolError ? err.code : 2;
    const reason = err instanceof Error ? err.message : String(err);
    if (json) process.stdout.write(`${JSON.stringify({ ok: false, reason })}\n`);
    else process.stderr.write(`${name}: ${reason}\n`);
    process.exitCode = code;
  };
  try {
    const r = main(argv);
    if (typeof r === 'number') process.exitCode = r;
    else r.then((code) => (process.exitCode = code), fail);
  } catch (err) {
    fail(err);
  }
}
