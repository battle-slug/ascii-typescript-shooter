// tools/e2e-mutants.ts, the third planned layer, checked without building:
// - every mutant's find string occurs exactly once in its module and its
//   replacement changes the module, so no mutant is a silent no-op and a
//   drifted one fails here before it fails a build;
// - the list is the planned one: each module it names is mutated, the ids are unique, and
//   each mutant names an e2e test file that exists;
// - the red cues' mutants (R15's border, R9's tint and dying hold) are all
//   there, and each of the cues' seven e2e tests must catch one at least;
// - R24's mutants (the out-of-ammo signal, the refill, the switch, the fist,
//   the drops and the kill counter): each of their five e2e files catches one
//   at least, and the labels' mount behind __DEV_TOOLS__ is built for
//   production, the one build that can catch it (prod.e2e's control);
// - R22's immortal-mode stats mutants (the sim's damage sum, the ledger's
//   health and its reset at the switch-off, the stats' write): the immortal
//   e2e test catches each, on its exact numbers; and the stats' mount behind
//   __DEV_TOOLS__ is built for production, where prod.e2e's stats test, not
//   the labels' one, catches it;
// - R22's keyboard rates mutants (the full rate with Shift, the fine start,
//   the hold's end, the slow strafe, Shift's level and its keyup, the
//   legend's Shift fast and its one Shift key, the start dialog's sentence,
//   Esc with Shift): the rates e2e file catches each, but Esc's, which
//   pause.e2e's Shift+Esc test catches; and Shift's level set behind
//   __DEV_TOOLS__ is built for production, where prod.e2e's rates test
//   catches it. Those three, the labels' mount, the stats' and Shift's level,
//   are the only mutants built for production;
// - a mutant's build reaches its test: the run gives the e2e globalSetup that
//   build's URL, '' for the other, which it takes as given, building nothing;
// - the transform plugin replaces the one occurrence in its module only, and
//   fails the build when the string occurs 0 or 2 times, or when the module was
//   never transformed (not in the bundle);
// - the test pattern selects the test by its exact title, and the tool rejects
//   bad usage with exit 2 (the run itself builds the page: CI's chromium job).

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildOf, MUTANTS, mutantPlugin, pageEnv, testPattern, type Mutant } from '../../tools/e2e-mutants.ts';
import { ROOT } from '../../tools/lib/files.ts';
import { givenPages } from '../../tools/lib/preview-server.ts';

const occurrences = (text: string, find: string): number => text.split(find).length - 1;

/** R22's immortal-mode stats mutants, by id. */
const STATS = ['hurt-damage', 'ledger-health', 'ledger-reset', 'stats-dev-only', 'stats-write'];
/** R22's keyboard rates mutants, by id: the turn and strafe rates, Shift's level, and Shift in the legend, the dialog and the pause. */
const RATES = ['dialog-hint', 'fast-prod', 'fast-rate', 'fine-phase', 'hold-reset', 'legend-fast', 'shift-keyup', 'shift-level', 'shift-pause', 'shown-keys', 'slow-strafe'];

/** The plugin hooks with a context whose error() throws, as the bundler's does. */
function hooks(m: Mutant): { transform: (code: string, id: string) => { code: string } | null; buildStart: () => void; buildEnd: (err?: Error) => void } {
  const p = mutantPlugin(m) as unknown as {
    transform: (this: unknown, code: string, id: string) => { code: string } | null;
    buildStart: (this: unknown) => void;
    buildEnd: (this: unknown, err?: Error) => void;
  };
  const ctx = {
    error(msg: string): never {
      throw new Error(msg);
    },
  };
  return { transform: (code, id) => p.transform.call(ctx, code, id), buildStart: () => p.buildStart.call(ctx), buildEnd: (err) => p.buildEnd.call(ctx, err) };
}

describe('the e2e mutants', () => {
  it.each(MUTANTS.map((m) => [m.id, m] as const))('%s: its find string occurs exactly once in its module, and the replacement changes it', (_, m) => {
    const text = readFileSync(join(ROOT, m.file), 'utf8');
    expect(occurrences(text, m.find), `${m.file}: ${JSON.stringify(m.find)}`).toBe(1);
    expect(m.replace).not.toBe(m.find);
    expect(text.replace(m.find, m.replace)).not.toBe(text);
    expect(existsSync(join(ROOT, 'tests/e2e', m.test.file)), `tests/e2e/${m.test.file}`).toBe(true);
    expect(m.test.title.length, 'a test title').toBeGreaterThan(0);
  });

  it("is the planned list: every module it names mutated, the bindings each, the ids unique", () => {
    const ids = MUTANTS.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    const count = (file: string): number => MUTANTS.filter((m) => m.file === file).length;
    expect({
      controls: count('src/core/input/controls.ts'),
      actors: count('src/core/sim/actors.ts'),
      hitRecord: count('src/core/render/hit-record.ts'),
      simState: count('src/core/sim/state.ts'),
      main: count('src/web/main.ts'),
      devices: count('src/web/input/devices.ts'),
      dialogRules: count('src/core/input/dialog.ts'),
      dialogUi: count('src/web/ui/dialog.ts'),
      copy: count('src/core/input/copy.ts'),
      weapon: count('src/core/typeset/weapon.ts'),
      session: count('src/core/session.ts'),
      shotRecord: count('src/core/render/shot-record.ts'),
      typesetter: count('src/core/typeset/typesetter.ts'),
      immortalUi: count('src/web/ui/immortal.ts'),
      shader: count('src/web/gl/shader.ts'),
      actorPass: count('src/core/typeset/actor-pass.ts'),
      statusRules: count('src/core/input/status.ts'),
      legend: count('src/core/input/legend.ts'),
      simInput: count('src/core/sim/input.ts'),
    }).toEqual({
      controls: 8,
      actors: 8,
      hitRecord: 2,
      simState: 1,
      main: 6,
      devices: 4,
      dialogRules: 2,
      dialogUi: 3,
      copy: 1,
      weapon: 2,
      session: 8,
      shotRecord: 2,
      typesetter: 1,
      immortalUi: 3,
      shader: 1,
      actorPass: 3,
      statusRules: 1,
      legend: 3,
      simInput: 4,
    });
    expect(MUTANTS).toHaveLength(63);
    // frame()'s own first-tick flag, apart from the keyboard tick it shares with the agent's 'keys' (the rAF-loop test).
    expect(MUTANTS.find((m) => m.find === 'keyboardTick(i === 0)')).toMatchObject({ file: 'src/web/main.ts', replace: 'keyboardTick(false)', test: { file: 'frame-loop.e2e.test.ts' } });
  });

  it("the red cues' mutants (R9's tint and dying hold, R15's border): the border's getter both ways, its upload, the band's ink rule, the sim's count of a hit and immortal mode's, the tick's record, the tint, the hold and its place, one for each of the two cues' e2e tests at least", () => {
    const red = MUTANTS.filter((m) => m.test.file === 'hurt-border.e2e.test.ts' || m.test.file === 'hurt-creature.e2e.test.ts');
    expect(red.map((m) => m.id).sort()).toEqual(['band-over-ink', 'border-off', 'border-on', 'border-unset', 'dying-moved', 'immortal-unhurt', 'no-dying', 'no-hits', 'no-hurt', 'tint-species']);
    // The four border tests and the three creature tests: each catches one at least.
    expect(new Set(red.filter((m) => m.test.file === 'hurt-border.e2e.test.ts').map((m) => m.test.title)).size, 'the border tests').toBe(4);
    expect(new Set(red.filter((m) => m.test.file === 'hurt-creature.e2e.test.ts').map((m) => m.test.title)).size, 'the creature tests').toBe(3);
    // The band over ink, not every pixel: only inside the band while it shows does ink keep the ground.
    expect(red.find((m) => m.id === 'band-over-ink')).toMatchObject({ file: 'src/web/gl/shader.ts', find: 'if (!ink && !reverse) return;' });
    expect(red.find((m) => m.id === 'band-over-ink')?.replace).toContain('uBorder != 0');
    // recordHits dropped from tick() only, which every lockstep and rAF step runs: the batch loop keeps its own.
    expect(red.find((m) => m.id === 'no-hits')).toMatchObject({ file: 'src/core/session.ts', replace: 'untypeset += 1;' });
    // The hold's place: the dying row drawn off the point the creature fell on, which the kill test's cells catch.
    expect(red.find((m) => m.id === 'dying-moved')).toMatchObject({ file: 'src/core/typeset/actor-pass.ts', find: 'f[F_AX] = hurt.x[k] ?? 0;', test: { file: 'hurt-creature.e2e.test.ts' } });
    expect(red.find((m) => m.id === 'dying-moved')?.test).toEqual(red.find((m) => m.id === 'no-dying')?.test);
  });

  it("R24's mutants (the out-of-ammo signal, the refill, the switch, the fist, the drops and the kill counter): each of their five e2e files catches one at least, and the labels' mount behind __DEV_TOOLS__ is built for production", () => {
    const files = ['economy.e2e.test.ts', 'switch.e2e.test.ts', 'fist.e2e.test.ts', 'kills.e2e.test.ts', 'prod.e2e.test.ts'];
    const ours = MUTANTS.filter((m) => files.includes(m.test.file) && !STATS.includes(m.id) && !RATES.includes(m.id));
    expect(ours.map((m) => m.id).sort()).toEqual([
      'digit3-rifle',
      'drop-untaken',
      'fist-harmless',
      'fist-rest-top',
      'kills-zero',
      'labels-dev-only',
      'no-fist-entry',
      'no-refill',
      'no-refusal',
      'no-switch',
      'out-blank',
      'status-unshown',
    ]);
    for (const f of files) expect(ours.filter((m) => m.test.file === f).length, `${f} catches one at least`).toBeGreaterThan(0);
    // A preview build keeps the mount (__DEV_TOOLS__ is true there): only the production build can catch it, and prod.e2e must.
    expect(MUTANTS.filter((m) => buildOf(m) === 'production').map((m) => m.id), "the mutants built for production: the labels' mount, the stats' and Shift's level").toEqual([
      'labels-dev-only',
      'stats-dev-only',
      'fast-prod',
    ]);
    const dev = ours.find((m) => m.id === 'labels-dev-only');
    expect(dev).toMatchObject({ file: 'src/web/main.ts', build: 'production', test: { file: 'prod.e2e.test.ts' } });
    expect(dev?.replace).toMatch(/^const statusUi = __DEV_TOOLS__ \? mountStatus\(view \?\? document\.body, hint\) : /);
    expect(MUTANTS.filter((m) => m.build === undefined).length + 3, 'every other mutant is built in the preview, the default').toBe(MUTANTS.length);
  });

  it("R22's immortal-mode stats mutants: the sim's damage sum, the ledger's health and its reset at the switch-off, and the stats' write, each caught by the immortal e2e test's exact numbers; the stats' mount behind __DEV_TOOLS__, built for production, by prod.e2e's stats test, not the labels' one", () => {
    const ours = MUTANTS.filter((m) => STATS.includes(m.id));
    expect(ours.map((m) => m.id).sort()).toEqual(STATS);
    const byId = (id: string): Mutant | undefined => ours.find((m) => m.id === id);
    // The sum the ledger's health is kept from, and the ledger's two lines: the health kept, and the hits zeroed while the mode is off.
    expect(byId('hurt-damage')).toMatchObject({ file: 'src/core/sim/actors.ts', find: 'a.hurtDamage += dmg;', replace: '' });
    expect(byId('ledger-health')).toMatchObject({ file: 'src/core/render/hit-record.ts', find: 'r.keptHealth + a.hurtDamage - absorbed', replace: 'r.keptHealth' });
    expect(byId('ledger-reset')).toMatchObject({ file: 'src/core/render/hit-record.ts', find: 'r.immHits = 0;', replace: '' });
    expect(byId('stats-write')).toMatchObject({ file: 'src/web/ui/immortal.ts', find: 'stats.textContent = immortalStats(hits, health);', replace: '' });
    // One test catches the four in the preview: the immortal file's first, which reads HITS 0 / HP 100, HITS 1 / HP 94, the clear and HITS 0 again.
    const lockstep = ours.filter((m) => m.id !== 'stats-dev-only');
    expect(lockstep.map((m) => [m.test.file, buildOf(m)]), 'the immortal e2e file, in the preview').toEqual(lockstep.map(() => ['immortal.e2e.test.ts', 'preview']));
    expect(new Set(lockstep.map((m) => m.test.title)).size, 'one test').toBe(1);
    expect(MUTANTS.find((m) => m.id === 'shift-i')?.test, "the toggle's own mutant names it too").toEqual(lockstep[0]?.test);
    // The mount: the stats appended to the box only behind __DEV_TOOLS__, so every preview build keeps them; production, where only the stats' test sees them gone.
    const dev = byId('stats-dev-only');
    expect(dev).toMatchObject({ file: 'src/web/ui/immortal.ts', find: "label.append('\\n', stats);", build: 'production', test: { file: 'prod.e2e.test.ts' } });
    expect(dev?.replace).toBe(`if (__DEV_TOOLS__) ${dev?.find ?? ''}`);
    expect(dev?.test.title, "prod.e2e's stats test, not the labels' one (which waits for IMMORTAL alone, and passes it)").not.toBe(MUTANTS.find((m) => m.id === 'labels-dev-only')?.test.title);
  });

  it("R22's keyboard rates mutants: the full rate with Shift, the fine start, the hold's end, the slow strafe, Shift's level and its keyup, the legend's Shift fast and its one Shift key, and the start dialog's sentence, each caught by the rates e2e file; Esc with Shift by pause.e2e's Shift+Esc test; Shift's level behind __DEV_TOOLS__, built for production, by prod.e2e's rates test alone", () => {
    const ours = MUTANTS.filter((m) => RATES.includes(m.id));
    expect(ours.map((m) => m.id).sort()).toEqual(RATES);
    const byId = (id: string): Mutant | undefined => ours.find((m) => m.id === id);
    // The keyboard's rates (sim/input.ts keyTurnBam and takeIntent): the full rate with Shift, the fine start, the hold's end at a tick with no turn, the slow strafe.
    expect(byId('fast-rate')).toMatchObject({ file: 'src/core/sim/input.ts', find: 'if (fast) return KEY_TURN_BAM_PER_TICK;', replace: '' });
    expect(byId('fine-phase')).toMatchObject({ file: 'src/core/sim/input.ts', find: 'if (j <= 0) return KEY_FINE_TURN_BAM_PER_TICK;', replace: 'if (j <= 0) return KEY_SLOW_TURN_BAM_PER_TICK;' });
    expect(byId('hold-reset')).toMatchObject({ file: 'src/core/sim/input.ts', find: 'p.turn = turn === 0 ? 0 :', replace: 'p.turn = turn === 0 ? p.turn :' });
    expect(byId('slow-strafe')).toMatchObject({ file: 'src/core/sim/input.ts', find: '* (fast ? 1 : KEY_STRAFE_SLOW)', replace: '' });
    // Shift's level (devices.ts): set by every keydown the game takes, cleared by a keyup; and that keydown's line kept only behind __DEV_TOOLS__.
    expect(byId('shift-level')).toMatchObject({ file: 'src/web/input/devices.ts', find: 'syncShift(c, e.shiftKey);', replace: '' });
    expect(byId('shift-keyup')).toMatchObject({ file: 'src/web/input/devices.ts', find: 'shiftUp(c, e.code, e.shiftKey);', replace: '' });
    const prod = byId('fast-prod');
    expect(prod).toMatchObject({ file: 'src/web/input/devices.ts', find: 'syncShift(c, e.shiftKey);', build: 'production', test: { file: 'prod.e2e.test.ts' } });
    expect(prod?.replace).toBe(`if (__DEV_TOOLS__) ${prod?.find ?? ''}`);
    // Shift in the words: the legend's entry and its one Shift key (core/input/legend.ts), the start dialog's sentence (ui/dialog.ts), Esc with Shift (core/input/dialog.ts).
    expect(byId('legend-fast')).toMatchObject({ file: 'src/core/input/legend.ts', find: "['fast', [Button.Fast]],", replace: '' });
    expect(byId('shown-keys')).toMatchObject({ file: 'src/core/input/legend.ts', find: 'e.keys.filter((k, i) => k.label !== e.keys[i - 1]?.label)', replace: 'e.keys' });
    expect(byId('dialog-hint')).toMatchObject({ file: 'src/web/ui/dialog.ts', find: "const intro = s === 'start' ? startIntro(hint) : t.intro;", replace: 'const intro = t.intro;' });
    expect(byId('shift-pause')).toMatchObject({ file: 'src/core/input/dialog.ts', find: '!chord(k) && !k.repeat', replace: '!chord(k) && !k.shiftKey && !k.repeat', test: { file: 'pause.e2e.test.ts' } });
    // Every other one is caught in the preview by the rates e2e file; the production one by prod.e2e's rates test, which no other mutant names.
    const preview = ours.filter((m) => m.id !== 'shift-pause' && m.id !== 'fast-prod');
    expect(preview.map((m) => [m.test.file, buildOf(m)]), 'the rates e2e file, in the preview').toEqual(preview.map(() => ['rates.e2e.test.ts', 'preview']));
    expect(MUTANTS.filter((m) => m.test.title === prod?.test.title).map((m) => m.id), "prod.e2e's rates test: Shift's level in production only").toEqual(['fast-prod']);
  });

  it("a mutant's build reaches its test: the run gives the e2e globalSetup that build's URL, '' for the other, which it takes as given (preview-server.ts givenPages), building nothing", () => {
    expect(pageEnv({ production: 'http://127.0.0.1:1/' })).toEqual({ GLYPH_E2E_URL: '', GLYPH_E2E_PROD_URL: 'http://127.0.0.1:1/' });
    expect(pageEnv({ preview: 'http://127.0.0.1:2/' })).toEqual({ GLYPH_E2E_URL: 'http://127.0.0.1:2/', GLYPH_E2E_PROD_URL: '' });
    for (const urls of [{ production: 'http://127.0.0.1:1/' }, { preview: 'http://127.0.0.1:2/' }, { preview: 'http://127.0.0.1:2/', production: 'http://127.0.0.1:1/' }]) {
      expect(givenPages({ PATH: '/bin', ...pageEnv(urls) }), JSON.stringify(urls)).toEqual({ preview: urls.preview ?? '', production: urls.production ?? '' });
    }
    // The control: with neither given (unset or empty), the globalSetup builds both pages itself.
    expect(givenPages({ PATH: '/bin' })).toBeNull();
    expect(givenPages(pageEnv({}))).toBeNull();
  });

  it('the plugin replaces the one occurrence in its module, and leaves every other module alone', () => {
    const m = MUTANTS[0] as Mutant;
    const h = hooks(m);
    h.buildStart();
    const id = join(ROOT, m.file);
    const out = h.transform(`a;${m.find}b;`, `${id}?v=1`);
    expect(out?.code).toBe(`a;${m.replace}b;`);
    expect(h.transform(`a;${m.find}b;`, join(ROOT, 'src/web/main.ts.other.ts')), 'another module').toBeNull();
    expect(() => h.buildEnd()).not.toThrow();
  });

  it('negative controls: the build fails when the string occurs 0 or 2 times, or when its module was never transformed', () => {
    const m = MUTANTS[0] as Mutant;
    const id = join(ROOT, m.file);
    const h = hooks(m);
    h.buildStart();
    expect(() => h.transform('nothing to mutate', id)).toThrow(/occurs 0 times/);
    expect(() => h.transform(`${m.find}${m.find}`, id)).toThrow(/occurs 2 times/);
    const idle = hooks(m);
    idle.buildStart();
    expect(() => idle.buildEnd()).toThrow(/not in the bundle/);
    // A failed build reports its own error, not this one.
    expect(() => idle.buildEnd(new Error('another'))).not.toThrow();
  });

  it("the test pattern selects a test by its exact title: the suites, then ' > ' and the title, at the end", () => {
    const p = new RegExp(testPattern('W+D moves (0.08)'));
    expect(p.test('file > suite > W+D moves (0.08)')).toBe(true);
    expect(p.test('file > suite > KeyQ instead (W+D moves (0.08))')).toBe(false);
    expect(p.test('file > suite > W+D moves (0.08) twice')).toBe(false);
    expect(p.test('file > suite > WWD moves (0.08)')).toBe(false);
  });

  it('usage errors exit 2: an unknown flag, an unknown mutant, an unknown engine', () => {
    for (const args of [['--bogus'], ['--only', 'no-such-mutant'], ['--engine', 'firefox']]) {
      const r = spawnSync(process.execPath, [join(ROOT, 'tools/e2e-mutants.ts'), ...args, '--json'], { cwd: ROOT, encoding: 'utf8' });
      expect(r.status, args.join(' ')).toBe(2);
      expect(JSON.parse(r.stdout.trim().split('\n').at(-1) ?? '{}'), args.join(' ')).toMatchObject({ ok: false });
    }
  });
});
