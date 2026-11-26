// The e2e mutants (the third planned layer: every e2e control test fails when its
// control is broken). Each mutant replaces one exact string in one module of
// the page; the tool builds the preview with that change (a transform plugin
// through tools/lib/preview-server.ts buildPage), serves it, and runs the
// one e2e test that must catch it against that URL (GLYPH_E2E_URL: the e2e
// globalSetup builds nothing then), in Chromium by default. A mutant is killed
// when its test fails.
//
// - The build fails unless the find string occurs exactly once in its module
//   and that module is in the bundle, so a drifted mutant is never a silent
//   no-op (tests/tools/e2e-mutants.test.ts checks the strings without
//   building).
// - First the unmutated baseline must pass every mutant's test, and each test's
//   title must select exactly one test: a renamed test fails the run loudly.
// - Each test is named by its file and exact title; the run selects it with
//   Vitest's -t (the suites, ' > ', then the title, at the end of the name).
//
// Usage: node tools/e2e-mutants.ts [--only id,id] [--engine chromium|webkit] [--json]
// Exit codes: 0 the baseline passed and every mutant was killed; 1 a mutant
// survived or the baseline failed; 2 usage, a failed build, or a test that did
// not run as named.

import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Plugin } from 'vite';
import { emit, parseArgs, runTool, ToolError } from './lib/cli.ts';
import { ROOT } from './lib/files.ts';
import { buildPage, serveDir } from './lib/preview-server.ts';

export interface Mutant {
  readonly id: string;
  /** The module, relative to the repo. */
  readonly file: string;
  /** The exact text to replace: it must occur exactly once in the module. */
  readonly find: string;
  readonly replace: string;
  /** What the mutant breaks. */
  readonly breaks: string;
  /** The e2e test that must fail: its file in tests/e2e/ and its exact title. */
  readonly test: { readonly file: string; readonly title: string };
}

const CONTROLS = 'src/core/input/controls.ts';
const SESSION = 'src/core/session.ts';

/** The tests the mutants run (their exact titles in tests/e2e/). */
const T = Object.freeze({
  w: { file: 'move.e2e.test.ts', title: 'KeyW moves 0.08 forward a tick while held, and nothing once released' },
  a: { file: 'move.e2e.test.ts', title: 'KeyA strafes 0.08 left a tick while held, and nothing once released' },
  left: { file: 'move.e2e.test.ts', title: 'ArrowLeft turns KEY_TURN_BAM_PER_TICK left a tick while held, and nothing once released' },
  space: { file: 'fire-use.e2e.test.ts', title: 'Space held fires the rifle: ammo 49 from tick 1, a shot on ticks 1, 7 and 13; the first, at the east wall, and its impact are the twin frames' },
  hit: {
    file: 'fire-use.e2e.test.ts',
    title: "ArrowLeft for 7 ticks and W for 20, then a tap of Space: gunner 1, 6 cells off, is hit, and the hit's impact sits below the eye (at its mid-height); the frames of the hit and its impact are the twin frames",
  },
  door: { file: 'fire-use.e2e.test.ts', title: "E at the mech-room door (door-use's first 186 ticks): the door opens on that tick, by DOOR_SPEED" },
  launcher: { file: 'weapon.e2e.test.ts', title: 'the rifle at Start, then 2: the launcher at rest at the bottom centre, the twin frame, the same on screen; Space fires it' },
  lowered: { file: 'weapon.e2e.test.ts', title: 'after a launcher shot, 1 with Space held: the rifle lowered by the cooldown left, rising a row a tick to rest, its first shot 40 ticks after the launcher (the shared cooldown)' },
  immortal: { file: 'immortal.e2e.test.ts', title: "Shift+I: on at the next tick, the label and the status line say so, gunner 1's hit on tick 16 lands and lowers nothing; Shift+I again turns it off; one write each per toggle" },
  pause: { file: 'pause.e2e.test.ts', title: 'latched presses wait out the pause while nothing new latches, blurred or on the button; Esc resumes and the first tick is idle: the resume dropped them' },
  click: { file: 'start.e2e.test.ts', title: 'a real click on the Start button: the dialog closes and the first keyboard tick is idle' },
  spaceStart: { file: 'start.e2e.test.ts', title: 'Space, the Start button blurred: the dialog closes and the first keyboard tick is idle' },
  copy: { file: 'copy.e2e.test.ts', title: 'Shift+C writes the frame text, the status line reads the copy message for the grid, and no tick runs' },
  death: { file: 'death.e2e.test.ts', title: 'idle, the player dies on tick 683: the rifle at rest and the aim mark stay, behind the pause dialog, after the resume and a tick later' },
  boot: { file: 'boot.e2e.test.ts', title: 'no text screen, window.__glyph, the start dialog at tick 0 with the clock stopped, the grid inside the canvas, the aim mark, no CSP violation' },
  frame: { file: 'frame-loop.e2e.test.ts', title: 'after Start the page runs its own ticks: Shift+I turns immortal mode on and shows the IMMORTAL label, 2 selects the launcher, and a tap of Space fires it' },
  border: {
    file: 'hurt-border.e2e.test.ts',
    title: "idle: black through tick 15; gunner 1's hit on tick 16 turns the band red over its black pixels only, ink kept and nothing else changed; red to tick 31, then black on tick 32",
  },
  borderImmortal: { file: 'hurt-border.e2e.test.ts', title: "immortal mode (Shift+I first): gunner 1's hit on tick 16 lowers nothing, and the band is red" },
  borderPaused: {
    file: 'hurt-border.e2e.test.ts',
    title: "paused on tick 20 (Esc): no tick runs, the band stays red under the dialog's backdrop, dimmed and unchanged across 10 screenshots; resumed, the count runs on: black on tick 32",
  },
  borderDead: {
    file: 'hurt-border.e2e.test.ts',
    title: "dead (the idle stream's death, by a spit): the killing hit turns the band red, black BORDER_TICKS ticks later, and no later tick turns it red",
  },
  tint: {
    file: 'hurt-creature.e2e.test.ts',
    title:
      "ArrowLeft for 7 ticks, then a tap of Space: gunner 1, hit on tick 8 (20 to 15), is red for HURT_TICKS ticks in its attack pose, then its pain pose, its warning letter in a hit warning's ink, its body's pixels redder by 30 or more; back on tick 20; the frames the twin's",
  },
  kill: {
    file: 'hurt-creature.e2e.test.ts',
    title: 'Space held after 7 ticks of ArrowLeft: hits on ticks 8, 14, 20 and 26 kill gunner 1, which stays drawn where it fell, red and in pain, on every typeset before M (40), and is gone from M',
  },
  tintMono: {
    file: 'hurt-creature.e2e.test.ts',
    title: "mono (?mono=1): the same hit darkens gunner 1's body to the tint's grey for HURT_TICKS ticks, and its warning letter's ink to a hit warning's grey while the warning lasts; back on tick 20",
  },
});

/** The planned mutants: one exact string each, and the test that must catch it. */
export const MUTANTS: readonly Mutant[] = Object.freeze([
  { id: 'w-back', file: CONTROLS, find: "['KeyW', Button.Forward],", replace: "['KeyW', Button.Back],", breaks: 'W drives Back', test: T.w },
  {
    id: 'a-d-swap',
    file: CONTROLS,
    find: "['KeyA', Button.StrafeLeft],\n    ['KeyD', Button.StrafeRight],",
    replace: "['KeyA', Button.StrafeRight],\n    ['KeyD', Button.StrafeLeft],",
    breaks: 'A and D swapped',
    test: T.a,
  },
  {
    id: 'left-right-swap',
    file: CONTROLS,
    find: "['ArrowLeft', Button.TurnLeft],\n    ['ArrowRight', Button.TurnRight],",
    replace: "['ArrowLeft', Button.TurnRight],\n    ['ArrowRight', Button.TurnLeft],",
    breaks: 'Left and Right swapped',
    test: T.left,
  },
  { id: 'space-use', file: CONTROLS, find: "['Space', Button.Fire],", replace: "['Space', Button.Use],", breaks: 'Space drives Use', test: T.space },
  { id: 'e-fire', file: CONTROLS, find: "['KeyE', Button.Use],", replace: "['KeyE', Button.Fire],", breaks: 'E drives Fire', test: T.door },
  { id: 'digit2-rifle', file: CONTROLS, find: "['Digit2', 2],", replace: "['Digit2', 1],", breaks: '2 picks the rifle', test: T.launcher },
  { id: 'shift-i', file: CONTROLS, find: 'if (shift) toggleImmortal', replace: 'if (!shift) toggleImmortal', breaks: 'I toggles without Shift, never with it', test: T.immortal },
  { id: 'immortal-guard', file: 'src/core/sim/actors.ts', find: 'if (a.immortal === 1) return;', replace: '', breaks: 'immortal mode lowers health', test: T.immortal },
  { id: 'resume-drop', file: 'src/web/main.ts', find: 'dropControls(controls);', replace: '', breaks: 'a resume keeps the queued input', test: T.pause },
  {
    id: 'keyboard-first',
    file: 'src/web/main.ts',
    find: 'takeIntent(controls.pending, first)',
    replace: 'takeIntent(controls.pending, false)',
    breaks: "the keyboard tick (frame()'s and the agent's 'keys') never takes the latched presses",
    test: T.launcher,
  },
  {
    id: 'frame-first',
    file: 'src/web/main.ts',
    find: 'keyboardTick(i === 0)',
    replace: 'keyboardTick(false)',
    breaks: "the rAF loop's frames never take the latched presses (the weapon, the immortal toggle, a tap); the agent's 'keys' still do",
    test: T.frame,
  },
  { id: 'devices-active', file: 'src/web/input/devices.ts', find: '!active() ||', replace: '', breaks: 'keys latch while paused', test: T.pause },
  {
    id: 'pause-key',
    file: 'src/core/input/dialog.ts',
    find: 'return k.code === PAUSE_KEY_CODE && !chord(k)',
    replace: "return k.code === 'F12' && !chord(k)",
    breaks: 'Esc never pauses',
    test: T.pause,
  },
  { id: 'dialog-click', file: 'src/web/ui/dialog.ts', find: "button.addEventListener('click', resume, opts);", replace: '', breaks: 'a click on Start does nothing', test: T.click },
  { id: 'dialog-stop', file: 'src/web/ui/dialog.ts', find: 'e.stopImmediatePropagation();', replace: '', breaks: "the dialog's keys reach the game", test: T.spaceStart },
  { id: 'copy-shift', file: 'src/core/input/copy.ts', find: 'k.shiftKey', replace: '!k.shiftKey', breaks: 'C copies without Shift, never with it', test: T.copy },
  {
    id: 'launcher-art',
    file: 'src/core/typeset/weapon.ts',
    find: 'WEAPON_PIECES[f.weapon]?.[size]',
    replace: 'WEAPON_PIECES[f.weapon === 2 ? 1 : f.weapon]?.[size]',
    breaks: 'the launcher drawn as the rifle',
    test: T.launcher,
  },
  { id: 'no-wait', file: SESSION, find: 'out.wait = a.fireCooldown > period ? a.fireCooldown - period : 0;', replace: 'out.wait = 0;', breaks: 'the rifle never lowered after a launcher shot', test: T.lowered },
  {
    id: 'no-record',
    file: SESSION,
    find: 'stepSim(sim, intent);\n    recordShots(shots, sim);',
    replace: 'stepSim(sim, intent);',
    breaks: "a tick's shot never recorded (no trace)",
    test: T.space,
  },
  { id: 'dead-weapon', file: SESSION, find: 'out.weapon = hidden ? 0 : a.weapon;', replace: 'out.weapon = hidden || a.health <= 0 ? 0 : a.weapon;', breaks: 'the weapon hidden when dead', test: T.death },
  { id: 'dead-aim', file: SESSION, find: 'out.aim = hidden ? 0 : 1;', replace: 'out.aim = hidden || a.health <= 0 ? 0 : 1;', breaks: 'the aim mark hidden when dead', test: T.death },
  { id: 'hit-eye-z', file: 'src/core/render/shot-record.ts', find: 'at[o + 5] = tz / 16;', replace: 'at[o + 5] = oz / 16;', breaks: "a hit's trace ends at the eye's height", test: T.hit },
  {
    id: 'walls-pass',
    file: 'src/core/render/shot-record.ts',
    find: 'if (ceil <= floor || oz <= floor || oz >= ceil) {',
    replace: 'if (ceil > floor && (oz <= floor || oz >= ceil)) {',
    breaks: "the shot's wall walk passes closed cells",
    test: T.space,
  },
  { id: 'no-aim', file: 'src/core/typeset/typesetter.ts', find: 'drawAim(overlay, view);', replace: '', breaks: 'no aim mark', test: T.boot },
  { id: 'label-hidden', file: 'src/web/ui/immortal.ts', find: 'hidden = !on', replace: 'hidden = true', breaks: 'the IMMORTAL label never shows', test: T.immortal },
  // The red cues: R15's frame border on a player hit, and R9's tint and dying hold on a hit creature.
  { id: 'border-off', file: SESSION, find: 'return borderOn(hits, sim.tick);', replace: 'return false;', breaks: 'Session.hurtBorder never holds: no border', test: T.border },
  { id: 'border-on', file: SESSION, find: 'return borderOn(hits, sim.tick);', replace: 'return true;', breaks: 'Session.hurtBorder always holds: the border never ends', test: T.borderDead },
  { id: 'border-unset', file: 'src/web/main.ts', find: 'renderer.setBorder(session.hurtBorder);', replace: 'renderer.setBorder(false);', breaks: 'the page never shows the border it is told', test: T.borderPaused },
  {
    id: 'band-over-ink',
    file: 'src/web/gl/shader.ts',
    find: 'if (!ink && !reverse) return;',
    // Inside the band while it shows, ink keeps the ground the band painted: the band covers glyphs (reverse grounds still win).
    replace: 'if (!reverse && (!ink || (uBorder != 0 && (px < b || py < b || px >= uGrid.x * uCell.x - b || py >= uGrid.y * uCell.y - b)))) return;',
    breaks: "the band paints over the glyphs' ink",
    test: T.border,
  },
  { id: 'no-hurt', file: 'src/core/sim/actors.ts', find: 'a.hurtN += 1;', replace: '', breaks: "the player's landed hits never counted: no border", test: T.border },
  {
    id: 'immortal-unhurt',
    file: 'src/core/sim/actors.ts',
    find: 'a.hurtN += 1;\n  if (a.immortal === 1) return;',
    replace: 'if (a.immortal === 1) return;\n  a.hurtN += 1;',
    breaks: "immortal mode's hits never counted, though they land: no border while immortal",
    test: T.borderImmortal,
  },
  { id: 'no-hits', file: SESSION, find: 'recordHits(hits, sim);\n    untypeset += 1;', replace: 'untypeset += 1;', breaks: "a tick's hits never recorded: no tint, no border", test: T.tintMono },
  {
    id: 'tint-species',
    file: 'src/core/typeset/actor-pass.ts',
    find: 'const fg = cue === CUE_NONE ? (SPECIES_FG0[sp] ?? 0) + visShade(vis) : HURT_TINT;',
    replace: 'const fg = (SPECIES_FG0[sp] ?? 0) + visShade(vis);',
    breaks: "a hit creature in its species' colour, not the tint",
    test: T.tint,
  },
  { id: 'no-dying', file: 'src/core/typeset/actor-pass.ts', find: 'for (let k = 0; k < hurt.count; k++) {', replace: 'for (let k = 0; k < 0; k++) {', breaks: 'a killed creature never held: the dying rows skipped', test: T.kill },
].map((m) => Object.freeze(m)));

/** A Vite plugin that applies `m` to its module (before the TypeScript transform), failing the build unless the string occurs once there and the module is bundled. */
export function mutantPlugin(m: Mutant): Plugin {
  const target = resolve(ROOT, m.file);
  let applied = 0;
  return {
    name: `glyph:e2e-mutant:${m.id}`,
    enforce: 'pre',
    buildStart() {
      applied = 0;
    },
    transform(code, id) {
      if (id.split('?')[0] !== target) return null;
      const n = code.split(m.find).length - 1;
      if (n !== 1) this.error(`mutant ${m.id}: ${JSON.stringify(m.find)} occurs ${n} times in ${m.file}, not once`);
      applied++;
      return { code: code.replace(m.find, () => m.replace), map: null };
    },
    buildEnd(err) {
      if (err === undefined && applied !== 1) this.error(`mutant ${m.id}: ${m.file} was not in the bundle (transformed ${applied} times)`);
    },
  };
}

/** Vitest's -t pattern for the test titled exactly `title`: its full name is the suites, ' > ', the title. */
export const testPattern = (title: string): string => `> ${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`;

type Engine = 'chromium' | 'webkit';

/** One test's outcome in a Vitest JSON report. */
interface Outcome {
  readonly file: string;
  readonly title: string;
  readonly status: string;
  readonly failure: string;
}

interface Report {
  readonly testResults?: readonly { readonly name: string; readonly assertionResults: readonly { readonly title: string; readonly status: string; readonly failureMessages?: readonly string[] }[] }[];
}

/** Runs `tests` (file, title) against `url` in one Vitest run of the engine's e2e project; their outcomes, the tests that ran. */
function runTests(url: string, engine: Engine, tests: readonly Mutant['test'][], dir: string): Promise<Outcome[]> {
  const files = [...new Set(tests.map((t) => `tests/e2e/${t.file}`))];
  const pattern = [...new Set(tests.map((t) => testPattern(t.title)))].map((p) => `(?:${p})`).join('|');
  const report = join(dir, 'report.json');
  const args = [join(ROOT, 'node_modules/vitest/vitest.mjs'), 'run', '--project', `e2e-${engine}`, ...files, '-t', pattern, '--reporter=json', `--outputFile=${report}`];
  return new Promise((done, fail) => {
    // Asynchronous: this process serves the page the browser loads meanwhile.
    const child = spawn(process.execPath, args, { cwd: ROOT, env: { ...process.env, CI: '1', GLYPH_E2E_URL: url }, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
    child.on('error', fail);
    child.on('close', () => {
      let parsed: Report;
      try {
        parsed = JSON.parse(readFileSync(report, 'utf8')) as Report;
      } catch {
        fail(new ToolError(`vitest wrote no report: ${stderr.trim().slice(-2000)}`, 2));
        return;
      }
      const out: Outcome[] = [];
      for (const f of parsed.testResults ?? []) {
        for (const a of f.assertionResults) {
          if (a.status !== 'passed' && a.status !== 'failed') continue;
          out.push({ file: f.name, title: a.title, status: a.status, failure: (a.failureMessages?.[0] ?? '').split('\n')[0] ?? '' });
        }
      }
      done(out);
    });
  });
}

/** The one outcome of a test, or a ToolError: it must run exactly once. */
function outcomeOf(outcomes: readonly Outcome[], t: Mutant['test']): Outcome {
  const hits = outcomes.filter((o) => o.title === t.title && o.file.endsWith(`/tests/e2e/${t.file}`));
  if (hits.length !== 1) throw new ToolError(`the test ${JSON.stringify(t.title)} in ${t.file} ran ${hits.length} times, not once (renamed?)`, 2);
  return hits[0] as Outcome;
}

/** Builds (with `plugins`), serves and runs `tests`; the outcomes. The build is removed after. */
async function buildAndRun(dir: string, name: string, engine: Engine, tests: readonly Mutant['test'][], plugins: readonly Plugin[]): Promise<Outcome[]> {
  const site = join(dir, name);
  try {
    await buildPage(site, 'preview', plugins);
  } catch (err) {
    throw new ToolError(`${name}: the build failed: ${err instanceof Error ? err.message : String(err)}`, 2);
  }
  const served = await serveDir(site);
  try {
    return await runTests(served.url, engine, tests, dir);
  } finally {
    await served.close();
    rmSync(site, { recursive: true, force: true });
    rmSync(`${site}.modules.json`, { force: true });
  }
}

async function main(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv, ['only', 'engine']);
  if (args.positional.length > 0) throw new ToolError(`unexpected argument ${args.positional[0] ?? ''}`, 2);
  const engine = args.values.get('engine') ?? 'chromium';
  if (engine !== 'chromium' && engine !== 'webkit') throw new ToolError(`--engine must be chromium or webkit, not ${engine.slice(0, 32)}`, 2);
  const only = args.values.get('only')?.split(',');
  for (const id of only ?? []) if (!MUTANTS.some((m) => m.id === id)) throw new ToolError(`no mutant '${id.slice(0, 64)}'`, 2);
  const mutants = only === undefined ? MUTANTS : MUTANTS.filter((m) => only.includes(m.id));
  const dir = mkdtempSync(join(tmpdir(), 'glyph-mutants-'));
  try {
    const t0 = performance.now();
    const base = await buildAndRun(dir, 'baseline', engine, mutants.map((m) => m.test), []);
    const failing = mutants.map((m) => outcomeOf(base, m.test)).filter((o) => o.status !== 'passed');
    const baseline = failing.length === 0 ? 'passed' : 'failed';
    emit(args.json, { kind: 'baseline', engine, result: baseline, tests: new Set(mutants.map((m) => m.test.title)).size, failing: failing.map((o) => ({ title: o.title, failure: o.failure })), ms: Math.round(performance.now() - t0) }, `baseline (${engine}): ${baseline}${failing.map((o) => `\n  failing: ${o.title}: ${o.failure}`).join('')}`);
    if (failing.length > 0) return 1;
    let survived = 0;
    for (const m of mutants) {
      const t1 = performance.now();
      const o = outcomeOf(await buildAndRun(dir, m.id, engine, [m.test], [mutantPlugin(m)]), m.test);
      const result = o.status === 'failed' ? 'killed' : 'survived';
      if (result === 'survived') survived++;
      emit(args.json, { kind: 'mutant', id: m.id, file: m.file, breaks: m.breaks, test: m.test, result, reason: o.failure, ms: Math.round(performance.now() - t1) }, `${result.padEnd(8)} ${m.id.padEnd(16)} ${m.breaks} (${m.test.file}${result === 'killed' ? `: ${o.failure}` : ''})`);
    }
    emit(args.json, { kind: 'summary', ok: survived === 0, mutants: mutants.length, killed: mutants.length - survived, survived }, `${mutants.length - survived} of ${mutants.length} mutants killed${survived > 0 ? `, ${survived} survived` : ''}`);
    return survived === 0 ? 0 : 1;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

runTool(import.meta.url, main);
