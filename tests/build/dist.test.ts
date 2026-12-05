// The dist checks (plan: "Size (origin R21) and build", "Security and supply
// chain"): the production dist/index.html has the agent hook, the perf recorder
// and the debug context loss compiled out, ships none of the Session's dev-only
// formats (the golden and annotated frames and the sim summary, which it never
// reads, and the snapshot codec behind snapshot(), restore() and the sim hash,
// which it never calls: the plan's page-size follow-up), and carries the Spleen
// BSD-2 notice.
// Builds production and preview into temporary directories, removed with the
// module lists beside them when the file finishes (as tests/e2e/setup.ts
// removes its own); the preview build is the control (it must contain what
// production must not). Neither build
// ships what BANNED lists: pointer lock, mouse look, a hidden cursor (the game
// is keyboard-only) or "doom" (an original game). Production ships the page
// shell, the start and pause dialog (the start's sentence on Shift among its
// text, which core/input/dialog.ts startIntro puts together at run time, so
// the page carries its sentences, not the whole intro), the key legend strip,
// immortal mode's label with its stats, and the kill counter and the
// out-of-ammo signal, which are production UI; the legend's dev group is
// compiled out.
// dist-check requires the counter's and the signal's ids and words, the
// stats' id and word, the start dialog's sentence on Shift, and the dead
// card's title and the top line's id (R22's stand-ins, at the user's
// request: the player dies and the card says so) (REQUIRED), so a production
// page built without them fails it, as it fails one without the font notice.
// It forbids location.reload: Play again reloads the page only under
// ?record=1, in dev and preview builds (the preview carries it, the control).

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSession } from '../../src/core/dev-formats.ts';
import { FONT_CREDITS } from '../../src/core/font/credits.ts';
import { DIALOG_TEXT, startIntro } from '../../src/core/input/dialog.ts';
import { IMMORTAL_LABEL, immortalMessage, immortalStats } from '../../src/core/input/immortal.ts';
import { FAST_HINT, PLAYER_LEGEND } from '../../src/core/input/legend.ts';
import { AMMO_BACK_MESSAGE, AMMO_LOW, AMMO_OUT, ammoText, killsText } from '../../src/core/input/status.ts';
import { SessionError, SNAPSHOT_VERSION } from '../../src/core/session.ts';
import { CVD_RGB, ENTRIES } from '../../src/core/typeset/palette.gen.ts';
import { stampCsp } from '../../tools/csp.ts';
import { BANNED, checkCsp, checkDist, DEATH_MARKS, DEV_FORMAT_MARKS, FAST_HINT_MARKS, FORBIDDEN, IMMORTAL_STATS_MARKS, NOTICE, REQUIRED, SNAPSHOT_CODEC_MARKS, STATUS_MARKS } from '../../tools/dist-check.ts';

/** The ?cvd= rows' creature entries under each simulation, as the minifier prints them (dev and preview only). */
const CVD_MARKS = [0, 1, 2].map((k) => [...CVD_RGB.subarray((k * ENTRIES + 28) * 3, (k * ENTRIES + 40) * 3)].join(','));

/** The removed debug health readout's element id (src/web/debug-hud.ts, until the top line took its place): in no build. */
const DEBUG_HUD_ID = 'glyph-debug-hud';
/** src/web/replay-ui.ts REPLAY_UI_ID: the ?record=1 export bar's element id (dev and preview only). */
const REPLAY_UI_ID = 'glyph-replay-ui';
/** The font-trial harness (task 0.3, dev and preview only): its bar's element id, its log format and the bakeoff level. */
const TRIAL_MARKS = ['glyph-trial-ui', 'font-trial-v1', 'id=bakeoff'];
/** src/web/ui/dialog.ts DIALOG_ID: the start and pause dialog's element id (production UI). */
const DIALOG_ID = 'glyph-dialog';
/** src/web/ui/status.ts HEALTH_ID: the top line's element id (production UI). */
const HEALTH_ID = 'glyph-health';
/** src/web/main.ts restart(): Play again reloads the page under ?record=1 (dev and preview only). */
const RELOAD_MARK = 'location.reload';
/** src/web/ui/legend.ts: the key legend's dev group (Shift+L's action), dev and preview only. */
const DEV_LEGEND_MARK = 'context loss';
/** src/web/ui/immortal.ts IMMORTAL_ID and IMMORTAL_STATUS_ID: immortal mode's label and status line (production UI). */
const IMMORTAL_IDS = ['glyph-immortal', 'glyph-immortal-status'];
/** src/web/ui/immortal.ts IMMORTAL_STATS_ID: the label's stats, the hits and the would-be health (production UI). */
const IMMORTAL_STATS_ID = 'glyph-immortal-stats';
/** The stats' two words, with the space before each number (core/input/immortal.ts immortalStats). */
const STATS_WORDS = immortalStats(0, 0).split('\n').map((line) => line.replace(/\d+$/, ''));
/** src/web/ui/status.ts KILLS_ID, AMMO_ID and AMMO_STATUS_ID: the kill counter, the out-of-ammo signal and its status line (production UI). */
const STATUS_IDS = ['glyph-kills', 'glyph-ammo', 'glyph-ammo-status'];
/** src/core/session.ts: the SessionError a Session made without the dev formats throws for each (tests/session/dev-formats.test.ts). */
const DEV_FORMATS_REFUSAL = 'needs the dev formats';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const VITE = join(ROOT, 'node_modules/vite/bin/vite.js');
const LEVEL = readFileSync(join(ROOT, 'levels/typesetter-test.txt'), 'utf8');

/** The temporary builds' directories (each with a module list beside it, <dir>.modules.json: tools/vite-modules.ts). */
const builds: string[] = [];
afterAll(() => {
  for (const dir of builds.splice(0)) {
    // Retries: on Windows a scanner may still hold a file of the build (EBUSY, EPERM).
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    rmSync(`${dir}.modules.json`, { force: true });
  }
});

/** Builds as `npm run build` does: vite, then the CSP stamp (tools/csp.ts) on the page; the build is removed after the file. */
function build(mode: 'production' | 'preview'): string {
  const out = mkdtempSync(join(tmpdir(), `glyph-${mode}-`));
  builds.push(out);
  execFileSync(process.execPath, [VITE, 'build', '--mode', mode, '--outDir', out, '--emptyOutDir', '--logLevel', 'error'], { cwd: ROOT, stdio: ['ignore', 'ignore', 'pipe'] });
  execFileSync(process.execPath, [join(ROOT, 'tools/csp.ts'), join(out, 'index.html')], { cwd: ROOT, stdio: ['ignore', 'ignore', 'pipe'] });
  return readFileSync(join(out, 'index.html'), 'utf8');
}

// An independent sha256 (node:crypto here, not tools/csp.ts hashSource).
const sha = (text: string): string => `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`;

const PAGE = [
  '<!doctype html><html><head><meta charset="utf-8" /><title>t</title>',
  '<style>body{margin:0}</style><script type="module">console.log(1)</script>',
  '</head><body><script>let a = 2;</script></body></html>',
].join('\n');

describe('checkCsp', () => {
  const stamped = (): string => {
    const r = stampCsp(PAGE);
    if (!r.ok) throw new Error(JSON.stringify(r.errors));
    return r.html;
  };

  it('a stamped page passes: every inline script and style hash, and only those, is in its policy', () => {
    const html = stamped();
    expect(checkCsp(html)).toEqual({ ok: true, errors: [] });
    expect(html).toContain(sha('console.log(1)'));
    expect(html).toContain(sha('let a = 2;'));
    expect(html).toContain(sha('body{margin:0}'));
  });

  it('negative controls: an edited body, a dropped or extra hash, no policy, two policies, or a policy after a script each fail', () => {
    const html = stamped();
    const cases: [string, string, RegExp][] = [
      ['an edited script', html.replace('console.log(1)', 'console.log(2)'), /script.*not in script-src/],
      ['an edited style', html.replace('body{margin:0}', 'body{margin:1px}'), /style.*not in style-src/],
      ['a dropped hash', html.replace(` ${sha('let a = 2;')}`, ''), /not in script-src/],
      ['an extra hash', html.replace("script-src ", `script-src ${sha('alert(1)')} `), /unused/],
      ['no policy', html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, ''), /no CSP meta/],
      ['two policies', html.replace(/(<meta http-equiv="Content-Security-Policy"[^>]*>)/, '$1$1'), /more than one/],
      ['a policy after a script', html.replace(/(<meta http-equiv="Content-Security-Policy"[^>]*>)([\s\S]*?<\/script>)/, '$2$1'), /before/],
      ['an unsafe source', html.replace("script-src ", "script-src 'unsafe-inline' "), /unsafe/],
    ];
    for (const [what, page, why] of cases) {
      const r = checkCsp(page);
      expect(r.ok, what).toBe(false);
      expect(r.errors.join('\n'), what).toMatch(why);
    }
  });
});

describe('checkDist', () => {
  it('forbids the dev-only strings and requires the font notice', () => {
    expect(FORBIDDEN).toEqual(expect.arrayContaining(['__glyph', 'WEBGL_lose_context', REPLAY_UI_ID, ...TRIAL_MARKS, DEV_LEGEND_MARK, ...DEV_FORMAT_MARKS, ...SNAPSHOT_CODEC_MARKS]));
    expect(NOTICE).toEqual(expect.arrayContaining(['Frederic Cambus', 'THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS']));
    for (const r of NOTICE) expect(FONT_CREDITS.replace(/\s+/g, ' ')).toContain(r);
  });

  it("requires the kill counter's and the out-of-ammo signal's ids and words too, which production UI ships in every build (none a dev-only string): a page without them fails", () => {
    expect(STATUS_MARKS).toEqual([...STATUS_IDS, killsText(0).split(' ')[0], ammoText(AMMO_OUT + 5).split('\n')[0], ammoText(AMMO_LOW).split('\n')[0]]);
    expect(REQUIRED).toEqual([...NOTICE, ...STATUS_MARKS, ...IMMORTAL_STATS_MARKS, ...FAST_HINT_MARKS, ...DEATH_MARKS]);
    expect(FORBIDDEN.filter((f) => STATUS_MARKS.some((m: string) => m.includes(f)))).toEqual([]);
    const rest = [...NOTICE, ...IMMORTAL_STATS_MARKS, ...FAST_HINT_MARKS, ...DEATH_MARKS].join(' ');
    expect(checkDist(`<script>${rest}</script>`)).toEqual({ ok: false, forbidden: [], banned: [], missing: [...STATUS_MARKS] });
    expect(checkDist(`<script>${rest} ${STATUS_MARKS.join(' ')}</script>`).ok).toBe(true);
  });

  it("requires immortal mode's stats too, the span's id and HITS, which production UI ships in every build (none a dev-only string): a page without them fails", () => {
    expect(IMMORTAL_STATS_MARKS).toEqual([IMMORTAL_STATS_ID, STATS_WORDS[0]]);
    expect(STATS_WORDS).toEqual(['HITS ', 'HP ']);
    expect(FORBIDDEN.filter((f) => IMMORTAL_STATS_MARKS.some((m: string) => m.includes(f)))).toEqual([]);
    const rest = [...NOTICE, ...STATUS_MARKS, ...FAST_HINT_MARKS, ...DEATH_MARKS].join(' ');
    expect(checkDist(`<script>${rest}</script>`)).toEqual({ ok: false, forbidden: [], banned: [], missing: [...IMMORTAL_STATS_MARKS] });
    expect(checkDist(`<script>${rest} ${IMMORTAL_STATS_MARKS.join(' ')}</script>`).ok).toBe(true);
  });

  it("requires the start dialog's sentence on Shift too (core/input/legend.ts FAST_HINT), which production UI ships in every build (no dev-only string): a page without it fails", () => {
    expect(FAST_HINT_MARKS).toEqual([FAST_HINT]);
    expect(FORBIDDEN.filter((f) => FAST_HINT_MARKS.some((m: string) => m.includes(f)))).toEqual([]);
    const rest = [...NOTICE, ...STATUS_MARKS, ...IMMORTAL_STATS_MARKS, ...DEATH_MARKS].join(' ');
    expect(checkDist(`<script>${rest}</script>`)).toEqual({ ok: false, forbidden: [], banned: [], missing: [...FAST_HINT_MARKS] });
    expect(checkDist(`<script>${rest} ${FAST_HINT_MARKS.join(' ')}</script>`).ok).toBe(true);
  });

  it("requires the dead card's title and the top line's id too (R22's stand-ins), which production UI ships in every build (none a dev-only string): a page without them fails; it forbids location.reload, Play again's ?record=1 reload", () => {
    expect(DEATH_MARKS).toEqual([DIALOG_TEXT.dead.title, HEALTH_ID]);
    expect(FORBIDDEN.filter((f) => DEATH_MARKS.some((m: string) => m.includes(f)))).toEqual([]);
    const rest = [...NOTICE, ...STATUS_MARKS, ...IMMORTAL_STATS_MARKS, ...FAST_HINT_MARKS].join(' ');
    expect(checkDist(`<script>${rest}</script>`)).toEqual({ ok: false, forbidden: [], banned: [], missing: [...DEATH_MARKS] });
    expect(checkDist(`<script>${rest} ${DEATH_MARKS.join(' ')}</script>`).ok).toBe(true);
    expect(FORBIDDEN).toContain(RELOAD_MARK);
    expect(checkDist(`<script>${REQUIRED.join(' ')} ${RELOAD_MARK}()</script>`)).toEqual({ ok: false, forbidden: [RELOAD_MARK], banned: [], missing: [] });
  });

  it("the dev formats' marks are their own output: the golden frame's first header key, the annotated frame's format and a field of the sim summary", () => {
    const s = createSession({ level: LEVEL, seed: 0, layout: 'pixel4a-portrait' });
    const [golden, annotated, summary] = DEV_FORMAT_MARKS;
    expect(s.frame('golden').split('\n')[0]?.split(' ')[0]?.split('=')[0]).toBe(golden);
    expect(s.frame('annotated').format).toBe(annotated);
    expect(Object.keys(s.state())).toContain(summary);
  });

  it("the snapshot codec's marks are its own refusals, in the order a restore checks them: a Session made with the dev formats refuses a snapshot broken at each check with a SessionError carrying that check's mark, and nothing changes", () => {
    const s = createSession({ level: LEVEL, seed: 0, layout: 'pixel4a-portrait' });
    const snap = s.snapshot();
    const v = new DataView(snap.buffer);
    // SNAPSHOT_VERSION's layout (core/session.ts): the sim from byte 12; then the option bits, the degrade step, the
    // untypeset ticks and the governor's length; the governor; the render section's length, its grid, then its bytes;
    // the shot record's length, then its bytes; the hit record's length, then its bytes (u32 player, u32 n, ...).
    const t = 12 + v.getUint32(8, true);
    const r = t + 13 + v.getUint32(t + 9, true);
    const q = r + 4 + v.getUint32(r, true);
    const h = q + 4 + v.getUint32(q, true);
    const broken = (edit: (b: Uint8Array, w: DataView) => void): Uint8Array => {
      const b = snap.slice();
      edit(b, new DataView(b.buffer));
      return b;
    };
    const cases: readonly (readonly [string, Uint8Array])[] = [
      ['bad magic', broken((b) => (b[0] = 0))],
      ['another version', broken((_, w) => w.setUint32(4, SNAPSHOT_VERSION + 1, true))],
      ['a byte short', snap.subarray(0, snap.length - 1)],
      ['a governor of another source count', broken((_, w) => w.setUint32(t + 13, w.getUint32(t + 13, true) + 1, true))],
      ['a render section whose sticky offsets run past it', broken((_, w) => w.setUint16(r + 10, 0xffff, true))],
      ["a shot record's head past the ring", broken((b) => (b[q + 4] = 0xff))],
      ['a hit record of another creature count', broken((_, w) => w.setUint32(h + 8, w.getUint32(h + 8, true) + 1, true))],
      ['degrade step 255', broken((_, w) => w.setUint8(t + 4, 255))],
      ['every option bit set', broken((_, w) => w.setUint32(t, 0xffffffff, true))],
      ["the sim state's magic", broken((b) => (b[12] = (b[12] ?? 0) ^ 0xff))],
      ["the sim state's level", broken((b) => (b[20] = (b[20] ?? 0) ^ 0xff))],
    ];
    expect(cases.map(([what]) => what)).toHaveLength(SNAPSHOT_CODEC_MARKS.length);
    const before = [...s.snapshot()];
    cases.forEach(([what, bytes], k) => {
      expect(() => s.restore(bytes), what).toThrow(SessionError);
      expect(() => s.restore(bytes), what).toThrow(SNAPSHOT_CODEC_MARKS[k] ?? '-');
    });
    expect([...s.snapshot()], 'the Session after the refusals').toEqual(before);
    // The control: the snapshot itself restores.
    expect(() => s.restore(snap)).not.toThrow();
  });

  it('reports each forbidden string present and each required one missing', () => {
    const notice = REQUIRED.join(' ');
    expect(checkDist(`<script>${notice}</script>`)).toEqual({ ok: true, forbidden: [], banned: [], missing: [] });
    const r = checkDist('<script>window.__glyph = 1; gl.getExtension("WEBGL_lose_context")</script>');
    expect(r.ok).toBe(false);
    expect(r.forbidden).toEqual(expect.arrayContaining(['__glyph', 'WEBGL_lose_context']));
    expect(r.missing).toEqual([...REQUIRED]);
  });

  it('bans pointer lock, mouse look, a hidden cursor and "doom", apart from the dev-only list', () => {
    expect(BANNED.map((b) => b.id)).toEqual(['requestPointerLock', 'exitPointerLock', 'pointerLockElement', 'pointerlockchange', 'pointerlockerror', 'movementX', 'cursor: none', 'doom']);
    for (const b of BANNED) expect(FORBIDDEN, b.id).not.toContain(b.id);
  });

  it('reports each banned string in its minified forms, in any case for the cursor and the name; near misses pass', () => {
    const notice = REQUIRED.join(' ');
    const planted: [string, string][] = [
      ['s.requestPointerLock({unadjustedMovement:!0})', 'requestPointerLock'],
      ['document.exitPointerLock()', 'exitPointerLock'],
      ['document.pointerLockElement===s', 'pointerLockElement'],
      ['addEventListener("pointerlockchange",f)', 'pointerlockchange'],
      ['document.onpointerlockerror=f', 'pointerlockerror'],
      ['f(e.movementX)', 'movementX'],
      ['<style>#stage{cursor:none}</style>', 'cursor: none'],
      ['<style>#stage { CURSOR: NONE; }</style>', 'cursor: none'],
      ['Object.assign(e.style,{cursor:"none"})', 'cursor: none'],
      ['e.style.cursor="none"', 'cursor: none'],
      ['e.style.setProperty("cursor","none")', 'cursor: none'],
      ['<title>doom</title>', 'doom'],
      ['"An original Doom-style shooter"', 'doom'],
      ['const DOOM=1', 'doom'],
    ];
    for (const [text, id] of planted) {
      const r = checkDist(`<script>${notice} ${text}</script>`);
      expect(r.banned, text).toEqual([id]);
      expect(r.ok, text).toBe(false);
    }
    // Near misses: other cursors, other properties set to none, pointer events, the working name.
    const clean = '<style>#stage{cursor:pointer;user-select:none;pointer-events:none}</style><title>glyph</title>';
    expect(checkDist(`${clean}<script>${notice} addEventListener("pointerdown",f);e.style.cursor="default"</script>`)).toEqual({ ok: true, forbidden: [], banned: [], missing: [] });
  });
});

describe('the built page', () => {
  let production = '';
  let preview = '';
  beforeAll(() => {
    production = build('production');
    preview = build('preview');
  }, 60_000);

  it('production: no agent hook, perf recorder, debug context loss or font-trial harness; nothing banned; the BSD-2 notice ships', () => {
    expect(checkDist(production)).toEqual({ ok: true, forbidden: [], banned: [], missing: [] });
  });

  it("production ships the page shell and the start and pause dialog: its id, every string of its text (the start's intro sentence by sentence, the Shift sentence among them), and its tighter spacing in a view under 300 px tall", () => {
    /** A paragraph's sentences: startIntro puts the start's intro together at run time, so the page carries each sentence, not the whole. */
    const sentences = (p: string): string[] => p.split(/(?<=\.) /);
    const strings = Object.values(DIALOG_TEXT).flatMap((t) => [t.title, ...t.intro.flatMap(sentences), t.prompt, t.button]);
    const intro = startIntro(FAST_HINT).flatMap(sentences);
    expect(intro, "the start's intro as the box shows it").toEqual(['Keyboard only.', FAST_HINT, 'These keys stay listed at the bottom of the screen.']);
    for (const s of ['<div id="shell">', '<div id="view">', '<div id="stage" hidden>', DIALOG_ID, ...strings, ...intro]) expect(production, s).toContain(s);
    expect(FORBIDDEN.filter((f) => DIALOG_ID.includes(f) || 'shell view'.includes(f))).toEqual([]);
    // The minifier may write the query as (max-height:299px) or (height<=299px), and reorder the declarations.
    for (const [name, tight, full] of [['inset', '4px', '8px'], ['pad', '6px 16px', '12px 16px'], ['gap', '4px', '8px']] as const) {
      expect(production, name).toMatch(new RegExp(`@media[^{]*\\b299px\\)\\s*\\{\\s*#view\\s*\\{[^}]*--dialog-${name}:\\s*${tight}\\s*[;}]`));
      expect(production, name).toContain(`var(--dialog-${name}, ${full})`);
    }
  });

  it('production ships the key legend strip below the view, every player action, its 12 px text, under 600 px wide 10 px in compact lines and under 360 px 9 px in tight key boxes, and the iOS text-size rule; its dev group only in preview (the control)', () => {
    expect(production).toMatch(/<div id="view">[\s\S]*<\/div>\s*<div id="legend"><\/div>\s*<\/div>/);
    for (const e of PLAYER_LEGEND) expect(production, e.action).toContain(e.action);
    expect(production).toMatch(/#legend\s*\{[^}]*font:\s*12px\/1\.25 ui-monospace,\s*monospace/);
    // Under 600 px (a portrait phone, and a 568x320 phone at scale 1): 10 px in compact lines (line-height 1.1, no row gap, 1 px
    // vertical padding and side-only key boxes, through the properties ui/legend.ts reads). The minifier may write the query as
    // (max-width:599px) or (width<=599px), and reorders the declarations (the custom properties first).
    for (const [prop, value] of [['font-size', '10px'], ['line-height', '1\\.1'], ['--legend-gap', '0 1ch'], ['--legend-pad', '1px 4px'], ['--legend-key-border', '0 1px']] as const) {
      expect(production, prop).toMatch(new RegExp(`@media[^{]*\\b599px\\)\\s*\\{\\s*#legend\\s*\\{[^}]*${prop}:\\s*${value}\\s*[;}]`));
    }
    for (const d of ['var(--legend-key-border, 1px)', 'var(--legend-gap, 2px 1ch)', 'var(--legend-pad, 2px 4px)']) expect(production, d).toContain(d);
    // Narrower than the device matrix (a 320 px phone): 9 px, and no side padding in the key boxes, which read the property;
    // the minifier may reorder the two declarations.
    expect(production).toMatch(/@media[^{]*\b359px\)\s*\{\s*#legend\s*\{[^}]*\bfont-size:\s*9px/);
    expect(production).toMatch(/@media[^{]*\b359px\)\s*\{\s*#legend\s*\{[^}]*--legend-key-pad:\s*0\s*[;}]/);
    expect(production).toContain('var(--legend-key-pad, 0 1px)');
    expect(production).toMatch(/html\s*\{[^}]*-webkit-text-size-adjust:\s*100%/);
    expect(FORBIDDEN.filter((f) => 'legend'.includes(f) || PLAYER_LEGEND.some((e) => e.action.includes(f)))).toEqual([]);
    expect(production.includes(DEV_LEGEND_MARK)).toBe(false);
    expect(preview.includes(DEV_LEGEND_MARK)).toBe(true);
  });

  it("production ships immortal mode's label, its stats and its status line: their ids, the label, the stats' words and both messages; none of it is a dev-only string", () => {
    for (const t of [...IMMORTAL_IDS, IMMORTAL_STATS_ID, IMMORTAL_LABEL, ...STATS_WORDS, immortalMessage(true), immortalMessage(false)]) expect(production, t).toContain(t);
    expect(FORBIDDEN.filter((f) => [...IMMORTAL_IDS, IMMORTAL_STATS_ID].some((id) => id.includes(f)) || [IMMORTAL_LABEL, ...STATS_WORDS, immortalMessage(true), immortalMessage(false)].some((t) => t.includes(f)))).toEqual([]);
  });

  it("production ships the kill counter, the out-of-ammo signal and its status line: their ids, KILLS, OUT OF AMMO, LOW AMMO and the status messages' words, and the labels' font steps; the removed dev HUD's id is in neither build", () => {
    for (const t of [...STATUS_IDS, 'KILLS ', 'OUT OF AMMO', 'LOW AMMO', ' fist', ' needs ', AMMO_BACK_MESSAGE, 'Low ammo: ', 'Out of ammo. ', ' is the fist; kills drop ammo.']) expect(production, t).toContain(t);
    expect([production.includes(DEBUG_HUD_ID), preview.includes(DEBUG_HUD_ID)]).toEqual([false, false]);
    // index.html's --status-font steps (the minifier may write each query as (min-width:Npx) or (width>=Npx)) and the short view's one line.
    expect(production).toMatch(/@media[^{]*\b599px\)\s*\{[^@]*#view\s*\{[^}]*--status-font:\s*10px\s*[;}]/);
    expect(production).toMatch(/@media[^{]*\b359px\)\s*\{[^@]*#view\s*\{[^}]*--status-font:\s*9px\s*[;}]/);
    expect(production).toMatch(/@media[^{]*\b1600px\)\s*\{\s*#view\s*\{[^}]*--status-font:\s*16px\s*[;}]/);
    expect(production).toMatch(/@media[^{]*\b2400px\)\s*\{\s*#view\s*\{[^}]*--status-font:\s*20px\s*[;}]/);
    expect(production).toMatch(/@media[^{]*\b299px\)\s*\{\s*#view\s*\{[^}]*--status-ws:\s*normal\s*[;}]/);
    for (const d of ['var(--status-font, 12px)', 'var(--status-bottom, ', 'var(--status-ws, pre)', 'max(12px, var(--status-font, 12px))']) expect(production, d).toContain(d);
  });

  it("dist-check fails a production page without the labels (as a mount behind __DEV_TOOLS__ would build): each id and word it misses is reported, and nothing else", () => {
    let stripped = production;
    for (const m of [...STATUS_MARKS].sort((a: string, b: string) => b.length - a.length)) stripped = stripped.replaceAll(m, '');
    expect(checkDist(stripped)).toEqual({ ok: false, forbidden: [], banned: [], missing: [...STATUS_MARKS] });
  });

  it("dist-check fails a production page without immortal mode's stats (as the span mounted behind __DEV_TOOLS__ would build): their id and HITS are reported missing, and nothing else", () => {
    let stripped = production;
    for (const m of IMMORTAL_STATS_MARKS) stripped = stripped.replaceAll(m, '');
    expect(stripped.includes(IMMORTAL_IDS[0] ?? '-'), "IMMORTAL's own id stays").toBe(true);
    expect(checkDist(stripped)).toEqual({ ok: false, forbidden: [], banned: [], missing: [...IMMORTAL_STATS_MARKS] });
  });

  it("dist-check fails a production page without the dead card's title and the top line's id (as the line mounted behind __DEV_TOOLS__, or the dead state left out, would build): both are reported missing, and nothing else", () => {
    let stripped = production;
    for (const m of DEATH_MARKS) stripped = stripped.replaceAll(m, '');
    expect(stripped.includes('glyph-kills'), "the kill counter's id stays").toBe(true);
    expect(checkDist(stripped)).toEqual({ ok: false, forbidden: [], banned: [], missing: [...DEATH_MARKS] });
  });

  it("dist-check fails a production page without the start dialog's sentence on Shift (as the hint left behind __DEV_TOOLS__ would build): it is reported missing, and nothing else", () => {
    let stripped = production;
    for (const m of FAST_HINT_MARKS) stripped = stripped.replaceAll(m, '');
    expect(stripped.includes('Keyboard only.'), "the start's intro stays").toBe(true);
    expect(checkDist(stripped)).toEqual({ ok: false, forbidden: [], banned: [], missing: [...FAST_HINT_MARKS] });
  });

  it('production and preview, stamped: the CSP hashes recomputed from the page are exactly its policy', () => {
    expect(checkCsp(production)).toEqual({ ok: true, errors: [] });
    expect(checkCsp(preview)).toEqual({ ok: true, errors: [] });
  });

  it("production ships no golden, annotated or summary code: none of the Session's dev formats' marks; preview (the control) carries each", () => {
    for (const mark of DEV_FORMAT_MARKS) {
      expect(production.includes(mark), mark).toBe(false);
      expect(preview.includes(mark), mark).toBe(true);
    }
    // What production's Session does instead (core/session.ts): it refuses each, by SessionError.
    expect(production).toContain(DEV_FORMATS_REFUSAL);
  });

  it("production ships no snapshot codec: none of its marks, its Session refusing snapshot(), restore() and simHash() by name instead; preview (the control) carries each mark", () => {
    for (const mark of SNAPSHOT_CODEC_MARKS) {
      expect(production.includes(mark), mark).toBe(false);
      expect(preview.includes(mark), mark).toBe(true);
    }
    for (const what of ['snapshot()', 'restore()', 'simHash()']) expect(production, what).toContain(what);
    expect(production).toContain(DEV_FORMATS_REFUSAL);
  });

  it("dist-check fails a production page that ships the snapshot codec (as its Session serving snapshot(), restore() and simHash() itself would build, or the dev formats passed in production): each of its marks is reported forbidden, and nothing else", () => {
    const planted = production.replace('</script>', `;${SNAPSHOT_CODEC_MARKS.map((m) => JSON.stringify(m)).join(';')}</script>`);
    expect(planted).not.toBe(production);
    expect(checkDist(planted)).toEqual({ ok: false, forbidden: [...SNAPSHOT_CODEC_MARKS], banned: [], missing: [] });
  });

  it('production: the ?cvd= debug rows are compiled out; preview (the control) carries them', () => {
    for (const mark of CVD_MARKS) {
      expect(production.includes(mark), mark).toBe(false);
      expect(preview.includes(mark), mark).toBe(true);
    }
  });

  it('preview (the control): the dev tools are in the bundle, and still nothing banned', () => {
    const r = checkDist(preview);
    expect(r.forbidden).toEqual(expect.arrayContaining(['__glyph', 'WEBGL_lose_context', REPLAY_UI_ID, ...TRIAL_MARKS, DEV_LEGEND_MARK, ...DEV_FORMAT_MARKS, ...SNAPSHOT_CODEC_MARKS, RELOAD_MARK]));
    expect(r.banned).toEqual([]);
    expect(r.missing).toEqual([]);
  });
});
