// The dist checks on a production build (plan: "Size (origin R21) and build").
// dist/index.html must not contain the dev and preview tools (window.__glyph,
// WEBGL_lose_context, the perf recorder's export format, the ?record=1 export
// bar's element id, the font-trial harness's bar id, log format and bakeoff
// level, the key legend's dev group (its Shift+L action, 'context loss'), an
// unreplaced __DEV_TOOLS__, and location.reload, which Play again calls only
// under ?record=1), nor the
// Session's dev-only formats (DEV_FORMAT_MARKS: the golden frame, the
// annotated frame and the sim summary, which production never reads; and
// SNAPSHOT_CODEC_MARKS: the snapshot codec behind snapshot(), restore() and
// simHash(), which production never calls), nor what no page may ever ship
// (BANNED: pointer lock, mouse look or a hidden cursor, since the game is
// keyboard-only, and "doom" in any case, since it is an original game), and
// must carry the full Spleen BSD-2 notice (font/credits.ts),
// so a single-file distribution keeps it, and the kill counter and the
// out-of-ammo signal (STATUS_MARKS), immortal mode's stats in the IMMORTAL
// label (IMMORTAL_STATS_MARKS), the start dialog's sentence on Shift
// (FAST_HINT_MARKS), and the dead card's title and the top line's id
// (DEATH_MARKS), production UI. Its CSP (stamped by tools/csp.ts) is
// checked from the page itself: the hashes recomputed from every inline script
// and style are exactly the policy's, one policy meta precedes them all, and
// nothing is 'unsafe-*'.
//
// Usage: node tools/dist-check.ts [dist/index.html] [--json]
// Exit codes: 0 clean, 1 a forbidden or banned string present, a notice missing or a CSP mismatch, 2 an unreadable file.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { emit, parseArgs, runTool, ToolError } from './lib/cli.ts';
import { ROOT } from './lib/files.ts';

/**
 * One string each of the Session's dev-only formats, which production never reads (main.ts reads the frame as
 * 'cells', the copy path as 'text'): the golden frame's first header key (core/cells/text.ts serializeFrame), the
 * annotated frame's format (core/cells/annotate.ts annotateFrame) and a field of the sim summary (Session.state()).
 * The plane hashes have no string of their own.
 */
export const DEV_FORMAT_MARKS = Object.freeze(['frame-format', 'annotated-v1', 'warnQueue']);

/**
 * The snapshot codec's refusals (core/dev-formats.ts, the dev format behind Session.snapshot(), restore() and
 * simHash(), which production never calls: nothing in the page snapshots, restores or hashes the sim): one each for
 * a restore's header, its version, its lengths, the flash governor, the render section, the shot and hit records, the
 * degrade step and the option bits, then two of the sim state's decoder behind it (sim/state.ts decodeSimInto, which
 * only a restore reaches), in the order a restore checks them.
 */
export const SNAPSHOT_CODEC_MARKS = Object.freeze([
  'not a session snapshot',
  'unsupported snapshot version',
  'snapshot length does not match its header',
  'snapshot has a bad flash governor state',
  'snapshot has a bad render state',
  'snapshot has a bad shot record',
  'snapshot has a bad hit record',
  'snapshot has a bad degrade step',
  'snapshot has unknown option bits',
  'not a sim state',
  'sim state is for another level',
]);

/** The dev and preview tools, and the Session's dev formats and snapshot codec: never in production (the preview build, the control, carries them). */
export const FORBIDDEN = Object.freeze(['__glyph', 'WEBGL_lose_context', '__DEV_TOOLS__', 'perf-v1', 'glyph-replay-ui', 'glyph-trial-ui', 'font-trial-v1', 'id=bakeoff', 'context loss', 'location.reload', ...DEV_FORMAT_MARKS, ...SNAPSHOT_CODEC_MARKS]);

/** A string no page may ship, in any build, by the name a report gives it. */
export interface Banned {
  readonly id: string;
  readonly re: RegExp;
}

/**
 * Never in any page, production or preview. The game is keyboard-only and
 * never captures or hides the cursor: no pointer lock, no mouse look, no
 * `cursor: none` (CSS, or the CSSOM's `cursor: "none"`). And it is an original
 * game: "doom", in any case, stays off the page (the source lint in
 * tests/lint/page-forbidden.test.ts covers the same APIs before the build).
 */
export const BANNED: readonly Banned[] = Object.freeze([
  { id: 'requestPointerLock', re: /requestPointerLock/ },
  { id: 'exitPointerLock', re: /exitPointerLock/ },
  { id: 'pointerLockElement', re: /pointerLockElement/ },
  { id: 'pointerlockchange', re: /pointerlockchange/ },
  { id: 'pointerlockerror', re: /pointerlockerror/ },
  { id: 'movementX', re: /movementX/ },
  { id: 'cursor: none', re: /cursor["'`]?\s*[:=,]\s*["'`]?none/i },
  { id: 'doom', re: /doom/i },
]);

/** The Spleen BSD-2 notice (font/credits.ts), which a single-file distribution must carry. */
export const NOTICE = Object.freeze([
  'Frederic Cambus',
  'glyphs modified',
  'Redistributions in binary form must reproduce the above copyright',
  'THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS',
  'POSSIBILITY OF SUCH DAMAGE',
]);

/**
 * The kill counter and the out-of-ammo signal, production UI in every build (src/web/ui/status.ts, its text
 * core/input/status.ts): the three ids and the labels' words. A production page without them, a mount left behind
 * __DEV_TOOLS__, fails here as well as in the browser.
 */
export const STATUS_MARKS = Object.freeze(['glyph-kills', 'glyph-ammo', 'glyph-ammo-status', 'KILLS', 'OUT OF AMMO', 'LOW AMMO']);

/**
 * Immortal mode's stats in the IMMORTAL label, production UI in every build (src/web/ui/immortal.ts, its text
 * core/input/immortal.ts): the span's id and the hits' word. A production page without them, the span left behind
 * __DEV_TOOLS__, fails here as well as in the browser.
 */
export const IMMORTAL_STATS_MARKS = Object.freeze(['glyph-immortal-stats', 'HITS ']);

/**
 * The start dialog's sentence on Shift, production UI in every build (core/input/legend.ts FAST_HINT, which
 * src/web/ui/dialog.ts puts in the start's intro: R22's keyboard stand-ins). A production page without it, the hint left
 * behind __DEV_TOOLS__, fails here as well as in the browser.
 */
export const FAST_HINT_MARKS = Object.freeze(['Hold Shift to turn and strafe fast.']);

/**
 * The dead card and the top line, production UI in every build (R22's stand-ins, at the user's request: the player
 * dies and the card says so, and one full line shows the health, armor, ammo, weapon and keys): the card's title
 * (core/input/dialog.ts DIALOG_TEXT.dead) and the line's id (src/web/ui/status.ts HEALTH_ID). A production page without
 * them, the dead state or the line's mount left behind __DEV_TOOLS__, fails here as well as in the browser.
 */
export const DEATH_MARKS = Object.freeze(['You died', 'glyph-health']);

/** What every production page must carry: the font notice, the labels, immortal mode's stats, the start dialog's Shift sentence, the dead card and the top line. */
export const REQUIRED = Object.freeze([...NOTICE, ...STATUS_MARKS, ...IMMORTAL_STATS_MARKS, ...FAST_HINT_MARKS, ...DEATH_MARKS]);

export interface DistCheck {
  readonly ok: boolean;
  readonly forbidden: readonly string[];
  /** The ids of the BANNED entries found. */
  readonly banned: readonly string[];
  readonly missing: readonly string[];
}

export function checkDist(html: string): DistCheck {
  // The notice is a JS string in the bundle: line breaks may be literal or `\n` escapes.
  const flat = html.replace(/\\n/g, ' ').replace(/\s+/g, ' ');
  const forbidden = FORBIDDEN.filter((s) => html.includes(s));
  const banned = BANNED.filter((b) => b.re.test(html)).map((b) => b.id);
  const missing = REQUIRED.filter((s) => !flat.includes(s));
  return { ok: forbidden.length === 0 && banned.length === 0 && missing.length === 0, forbidden, banned, missing };
}

export interface CspCheck {
  readonly ok: boolean;
  readonly errors: readonly string[];
}

const RE_CSP_META = /<meta\s[^>]*http-equiv\s*=\s*["']?content-security-policy["']?[^>]*>/gi;
const RE_CONTENT = /\bcontent\s*=\s*"([^"]*)"/i;
const RE_INLINE = /<(script|style)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi;

/** sha256 of an inline body as the browser hashes it (CRLF normalized to LF). Computed here, not with tools/csp.ts. */
const inlineHash = (body: string): string => `'sha256-${createHash('sha256').update(body.replace(/\r\n?/g, '\n'), 'utf8').digest('base64')}'`;

/** Recomputes the page's CSP hashes and checks them against its policy meta (see the header). */
export function checkCsp(html: string): CspCheck {
  const errors: string[] = [];
  const metas = [...html.matchAll(RE_CSP_META)];
  if (metas.length === 0) return { ok: false, errors: ['no CSP meta'] };
  if (metas.length > 1) errors.push(`more than one CSP meta (${metas.length})`);
  const meta = metas[0]!;
  const content = RE_CONTENT.exec(meta[0])?.[1] ?? '';
  const directives = new Map<string, string[]>();
  for (const d of content.split(';')) {
    const [name, ...sources] = d.trim().split(/\s+/);
    if (name !== undefined && name !== '') directives.set(name.toLowerCase(), sources);
  }
  if (/'unsafe-/i.test(content)) errors.push(`the policy has an unsafe source: ${content}`);
  const used = { script: new Set<string>(), style: new Set<string>() };
  for (const m of html.matchAll(RE_INLINE)) {
    const kind = (m[1] ?? '').toLowerCase() as 'script' | 'style';
    if ((m.index ?? 0) < (meta.index ?? 0)) errors.push(`a ${kind} comes before the CSP meta`);
    if (kind === 'script' && /(?:^|\s)src\s*=/i.test(m[2] ?? '')) {
      errors.push(`an external script: <script${m[2] ?? ''}>`);
      continue;
    }
    const h = inlineHash(m[3] ?? '');
    used[kind].add(h);
    if (!(directives.get(`${kind}-src`) ?? []).includes(h)) errors.push(`an inline ${kind} hashes to ${h}, which is not in ${kind}-src`);
  }
  for (const kind of ['script', 'style'] as const) {
    for (const src of directives.get(`${kind}-src`) ?? []) if (src.startsWith("'sha256-") && !used[kind].has(src)) errors.push(`${kind}-src has an unused hash ${src}`);
  }
  return { ok: errors.length === 0, errors };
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
  const csp = checkCsp(html);
  const clean = r.ok && csp.ok;
  emit(
    args.json,
    { ok: true, file, clean, forbidden: r.forbidden, banned: r.banned, missing: r.missing, csp: csp.errors },
    clean
      ? `dist-check: ${file} is clean, carries the font notice, the labels, immortal mode's stats, the start dialog's Shift sentence, the dead card and the top line, and its CSP hashes match the page`
      : [
          `dist-check: ${file}`,
          ...r.forbidden.map((s) => `  forbidden: ${s}`),
          ...r.banned.map((s) => `  banned: ${s}`),
          ...r.missing.map((s) => `  missing: ${s}`),
          ...csp.errors.map((s) => `  csp: ${s}`),
        ].join('\n'),
  );
  return clean ? 0 : 1;
}

runTool(import.meta.url, main);
