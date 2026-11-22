// The dist checks on a production build (plan: "Size (origin R21) and build").
// dist/index.html must not contain the dev and preview tools (window.__glyph,
// WEBGL_lose_context, the perf recorder's export format, the debug health
// readout's and the ?record=1 export bar's element ids, the font-trial
// harness's bar id, log format and bakeoff level, an unreplaced __DEV_TOOLS__),
// and must carry the full Spleen BSD-2 notice (font/credits.ts),
// so a single-file distribution keeps it.
//
// Usage: node tools/dist-check.ts [dist/index.html] [--json]
// Exit codes: 0 clean, 1 a forbidden string present or a notice missing, 2 an unreadable file.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { emit, parseArgs, runTool, ToolError } from './lib/cli.ts';
import { ROOT } from './lib/files.ts';

export const FORBIDDEN = Object.freeze(['__glyph', 'WEBGL_lose_context', '__DEV_TOOLS__', 'perf-v1', 'glyph-debug-hud', 'glyph-replay-ui', 'glyph-trial-ui', 'font-trial-v1', 'id=bakeoff']);
export const REQUIRED = Object.freeze([
  'Frederic Cambus',
  'glyphs modified',
  'Redistributions in binary form must reproduce the above copyright',
  'THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS',
  'POSSIBILITY OF SUCH DAMAGE',
]);

export interface DistCheck {
  readonly ok: boolean;
  readonly forbidden: readonly string[];
  readonly missing: readonly string[];
}

export function checkDist(html: string): DistCheck {
  // The notice is a JS string in the bundle: line breaks may be literal or `\n` escapes.
  const flat = html.replace(/\\n/g, ' ').replace(/\s+/g, ' ');
  const forbidden = FORBIDDEN.filter((s) => html.includes(s));
  const missing = REQUIRED.filter((s) => !flat.includes(s));
  return { ok: forbidden.length === 0 && missing.length === 0, forbidden, missing };
}

function main(argv: readonly string[]): number {
  const args = parseArgs(argv, []);
  if (args.positional.length > 1) throw new ToolError('usage: node tools/dist-check.ts [dist/index.html] [--json]', 2);
  const file = resolve(args.positional[0] ?? resolve(ROOT, 'dist/index.html'));
  let html: string;
  try {
    html = readFileSync(file, 'utf8');
  } catch {
    throw new ToolError(`cannot read ${file} (run \`npm run build\` first)`, 2);
  }
  const r = checkDist(html);
  emit(
    args.json,
    { ok: true, file, clean: r.ok, forbidden: r.forbidden, missing: r.missing },
    r.ok ? `dist-check: ${file} is clean and carries the font notice` : [`dist-check: ${file}`, ...r.forbidden.map((s) => `  forbidden: ${s}`), ...r.missing.map((s) => `  missing: ${s}`)].join('\n'),
  );
  return r.ok ? 0 : 1;
}

runTool(import.meta.url, main);
