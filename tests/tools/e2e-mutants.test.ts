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
//   catches it;
// - the map's mutants (the Session's raster, the page's upload, the rooms two
//   doorways deep, the heading, the shut door's fill, the square's share): the
//   map e2e file catches each, on the test of the step it breaks; and the
//   upload behind __DEV_TOOLS__ is built for production, where prod.e2e's map
//   test alone catches it;
// - the doors' mutants (the Session's door pass, a locked door's key entry,
//   the posts' ray step, the open height taken from the live grid): the doors
//   e2e file catches each in the preview, on the test of the step it breaks
//   (the key doors, the plain door from the corridor's side, its opening);
// - the doors' rule's mutants (origin R24, at the user's request: an opened
//   door never closes, and the use that opens a locked door takes its key):
//   the latch at a door's full travel turned back into a return, and the key
//   kept; both in sim/world.ts, each caught in the preview by the fire-use e2e
//   file's case for it (the mech-room door watched 200 ticks after E, and the
//   ? door used with key 2), which no other mutant names;
// - the dead card's mutants (R22, at the user's request: the player dies and
//   the card says so): the death's check removed, the check also run in
//   lockstep, Space closing the card, Play again not starting a new game,
//   the degrade step not carried, and the top line never written; in the
//   preview, each caught by the restart e2e file's case for it, the lockstep
//   one by its lockstep case, which waits for the page's frames;
// - the bomb's mutants (R9 and R24, at the user's request: a thrown bomb
//   bursts on the floor, a balloon says BOOM, and the creatures near it die):
//   4 unbound, the legend's entry gone, 4 refused at any ammo, a free throw,
//   a harmless blast, the Session's balloon pass gone, the balloon's clamp
//   over the aim mark's row gone, the bomb resting at its footprint's top;
//   each caught in the preview by the bomb e2e file's case for it; and the
//   balloon's pass behind __DEV_TOOLS__, built for production, by prod.e2e's
//   balloon test alone. Those five, the labels' mount, the stats', Shift's
//   level, the map's upload and the balloon's pass, are the only mutants
//   built for production;
// - a mutant's build reaches its test: the run gives the e2e globalSetup that
//   build's URL, '' for the other, which it takes as given, building nothing;
// - the transform plugin replaces the one occurrence in its module only, and
//   fails the build when the string occurs 0 or 2 times, or when the module was
//   never transformed (not in the bundle);
// - the test pattern selects the test by its exact title, and the tool rejects
//   bad usage with exit 2 (the run itself, which builds the page, is CI's
//   e2e-mutants job).

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, win32, type PlatformPath } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildOf, MUTANTS, mutantPlugin, pageEnv, testPattern, type Mutant } from '../../tools/e2e-mutants.ts';
import { ROOT } from '../../tools/lib/files.ts';
import { givenPages } from '../../tools/lib/preview-server.ts';

const occurrences = (text: string, find: string): number => text.split(find).length - 1;

/** R22's immortal-mode stats mutants, by id. */
const STATS = ['hurt-damage', 'ledger-health', 'ledger-reset', 'stats-dev-only', 'stats-write'];
/** R22's keyboard rates mutants, by id: the turn and strafe rates, Shift's level, and Shift in the legend, the dialog and the pause. */
const RATES = ['dialog-hint', 'fast-prod', 'fast-rate', 'fine-phase', 'hold-reset', 'legend-fast', 'shift-keyup', 'shift-level', 'shift-pause', 'shown-keys', 'slow-strafe'];
/** The map's mutants, by id: the raster, the upload, the depths, the heading, the doors, the share, and the upload in production. */
const MAP = ['map-depth', 'map-door', 'map-heading', 'map-off', 'map-prod', 'map-share', 'map-upload'];
/** The doors' mutants, by id: a key's entry, the Session's door pass, the posts' step, the open height. */
const DOORS = ['door-key-colour', 'door-off', 'door-posts', 'door-top'];
/** The doors' rule's mutants, by id: an opened door's latch, and the key a locked door's use takes. */
const LATCH = ['door-closes', 'key-kept'];
/** The dead card's mutants, by id: the check, its place, Space, Play again, the degrade step, the top line's write. */
const DEATH = ['dead-space', 'death-check', 'death-lockstep', 'hp-unwritten', 'no-restart', 'step-dropped'];
/** The bomb's mutants, by id: key 4, its legend entry, its refusal, its cost, the blast, the balloon's pass, its clamp, its rest, and the pass in production. */
const BOMB = ['balloon-dev-only', 'balloon-low', 'bomb-refused', 'bomb-rest-top', 'digit4-unbound', 'free-throw', 'harmless-blast', 'no-balloon', 'no-bomb-entry'];

/** The plugin hooks with a context whose error() throws, as the bundler's does (`root` and `paths`: the plugin's, ROOT and node:path by default). */
function hooks(m: Mutant, root?: string, paths?: Pick<PlatformPath, 'relative' | 'sep'>): { transform: (code: string, id: string) => { code: string } | null; buildStart: () => void; buildEnd: (err?: Error) => void } {
  const p = mutantPlugin(m, root, paths) as unknown as {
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
      world: count('src/core/sim/world.ts'),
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
      statusUi: count('src/web/ui/status.ts'),
      legend: count('src/core/input/legend.ts'),
      simInput: count('src/core/sim/input.ts'),
      mapRooms: count('src/core/render/map-rooms.ts'),
      mapPlate: count('src/core/render/map-plate.ts'),
      doorLook: count('src/core/render/door-look.ts'),
      boomLook: count('src/core/render/boom-look.ts'),
    }).toEqual({
      controls: 9,
      actors: 11,
      hitRecord: 2,
      simState: 1,
      world: 2,
      main: 12,
      devices: 4,
      dialogRules: 3,
      dialogUi: 3,
      copy: 1,
      weapon: 3,
      session: 13,
      shotRecord: 2,
      typesetter: 1,
      immortalUi: 3,
      shader: 1,
      actorPass: 3,
      statusRules: 1,
      statusUi: 1,
      legend: 4,
      simInput: 4,
      mapRooms: 1,
      mapPlate: 3,
      doorLook: 2,
      boomLook: 1,
    });
    expect(MUTANTS).toHaveLength(91);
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
    const ours = MUTANTS.filter((m) => files.includes(m.test.file) && !STATS.includes(m.id) && !RATES.includes(m.id) && !MAP.includes(m.id) && !BOMB.includes(m.id));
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
    expect(MUTANTS.filter((m) => buildOf(m) === 'production').map((m) => m.id), "the mutants built for production: the labels' mount, the stats', Shift's level, the map's upload and the balloon's pass").toEqual([
      'labels-dev-only',
      'stats-dev-only',
      'fast-prod',
      'map-prod',
      'balloon-dev-only',
    ]);
    const dev = ours.find((m) => m.id === 'labels-dev-only');
    expect(dev).toMatchObject({ file: 'src/web/main.ts', build: 'production', test: { file: 'prod.e2e.test.ts' } });
    expect(dev?.replace).toMatch(/^const statusUi = __DEV_TOOLS__ \? mountStatus\(view \?\? document\.body, hint\) : /);
    expect(MUTANTS.filter((m) => m.build === undefined).length + 5, 'every other mutant is built in the preview, the default').toBe(MUTANTS.length);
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

  it("the map's mutants: the Session's raster, the page's upload and the square's share caught by the map e2e file's first test, the rooms two doorways deep by its walk, the heading by its turn, the shut door's fill by its door; the upload behind __DEV_TOOLS__, built for production, by prod.e2e's map test alone", () => {
    const ours = MUTANTS.filter((m) => MAP.includes(m.id));
    expect(ours.map((m) => m.id).sort()).toEqual(MAP);
    const byId = (id: string): Mutant | undefined => ours.find((m) => m.id === id);
    // The Session draws the plate on every typeset (session.ts render), and the page uploads it with every frame (main.ts uploadCurrent).
    expect(byId('map-off')).toMatchObject({ file: 'src/core/session.ts', find: 'drawMap(map.plate, map.kinds, sim.world.grid, pose, sim.player, sim.actors, sim.pickups);', replace: '' });
    expect(byId('map-upload')).toMatchObject({ file: 'src/web/main.ts', find: 'session.map.plate)', replace: 'undefined)' });
    // The depth search's last pass (render/map-rooms.ts roomDepths): bounded at 1, the rooms two away are only the cells first stepped into.
    expect(byId('map-depth')).toMatchObject({ file: 'src/core/render/map-rooms.ts', find: 'd <= 3; d++', replace: 'd <= 1; d++' });
    // The plate (render/map-plate.ts): the yaw's sine, the shut door's test, the square's share of the rows.
    expect(byId('map-heading')).toMatchObject({ file: 'src/core/render/map-plate.ts', find: 'detSinCosIn(sc, BAM_TURN);', replace: 'detSinCosIn(sc, BAM_TURN);\n  sc[0] = -(sc[0] ?? 0);' });
    expect(byId('map-door')).toMatchObject({ file: 'src/core/render/map-plate.ts', find: '(tag & Tag.door) !== 0 && (g.ceilH[i] ?? 0) <= (g.floorH[i] ?? 0)' });
    expect(byId('map-door')?.replace).toBe('(tag & Tag.door) !== 0 && (g.ceilH[i] ?? 0) > (g.floorH[i] ?? 0)');
    expect(byId('map-share')).toMatchObject({ file: 'src/core/render/map-plate.ts', find: 'rows * 0.3', replace: 'rows * 0.2' });
    // Each preview one by the map e2e file's test for the step it breaks: the square at Start, the turn, the walk to the corridor, the door.
    const preview = ours.filter((m) => m.id !== 'map-prod');
    expect(preview.map((m) => [m.test.file, buildOf(m)]), 'the map e2e file, in the preview').toEqual(preview.map(() => ['map.e2e.test.ts', 'preview']));
    const title = (id: string): string => byId(id)?.test.title ?? '';
    expect(new Set(['map-off', 'map-upload', 'map-share'].map(title)).size, "the raster, the upload and the share: the first test's square at Start").toBe(1);
    expect(new Set(preview.map((m) => m.test.title)).size, 'the depths, the heading and the door each by a test of its own').toBe(4);
    // The upload behind __DEV_TOOLS__: every preview build keeps it; production, where only prod.e2e's map test sees the square bare.
    const prod = byId('map-prod');
    expect(prod).toMatchObject({ file: 'src/web/main.ts', find: 'session.map.plate)', build: 'production', test: { file: 'prod.e2e.test.ts' } });
    expect(prod?.replace, "the upload's map in production only").toBe('__DEV_TOOLS__ ? session.map.plate : undefined)');
    expect(MUTANTS.filter((m) => m.test.title === prod?.test.title).map((m) => m.id), "prod.e2e's map test: the upload in production only").toEqual(['map-prod']);
  });

  it("the doors' mutants: the Session's door pass and a locked door's key entry caught by the doors e2e file's key doors test, the open height taken from the live grid by its plain door from the corridor's side, the posts' ray step by its opening; all in the preview", () => {
    const ours = MUTANTS.filter((m) => DOORS.includes(m.id));
    expect(ours.map((m) => m.id).sort()).toEqual(DOORS);
    const byId = (id: string): Mutant | undefined => ours.find((m) => m.id === id);
    // The pass (session.ts render): the call with its test-only guard, so the build is still valid with it gone; and
    // its open heights from the live grid, where a shut door's ceiling is its floor, so the whole face is header.
    expect(byId('door-off')).toMatchObject({ file: 'src/core/session.ts', find: 'if (drawsDoors) drawDoors(doors, caster, sim.world.grid, sim.level.grid.ceilH, pose, buf);', replace: '' });
    expect(byId('door-top')).toMatchObject({ file: 'src/core/session.ts', find: 'sim.level.grid.ceilH', replace: 'sim.world.grid.ceilH' });
    // The look (render/door-look.ts): key 2's sign in door brown, and no ray step small enough for a post.
    expect(byId('door-key-colour')).toMatchObject({ file: 'src/core/render/door-look.ts', find: 'Family.keyB * 4', replace: 'Family.wood * 4' });
    expect(byId('door-posts')).toMatchObject({ file: 'src/core/render/door-look.ts', find: 'POST_STEP = 0.125', replace: 'POST_STEP = 0' });
    // Each by the doors e2e file in the preview: the pass runs in every build alike, so no production build is needed.
    expect(ours.map((m) => [m.test.file, buildOf(m)]), 'the doors e2e file, in the preview').toEqual(ours.map(() => ['doors.e2e.test.ts', 'preview']));
    const title = (id: string): string => byId(id)?.test.title ?? '';
    expect(title('door-key-colour'), "the key's entry and the whole pass: the key doors' test").toBe(title('door-off'));
    expect(new Set(ours.map((m) => m.test.title)).size, 'the key doors, the plain door and its opening: a test each').toBe(3);
    expect(MUTANTS.filter((m) => m.test.file === 'doors.e2e.test.ts').map((m) => m.id).sort(), 'no other mutant names the doors e2e file').toEqual(DOORS);
  });

  it("the doors' rule's mutants: an opened door's latch turned back into a return, and the key a locked door's use takes kept, both in sim/world.ts, each caught in the preview by the fire-use e2e file's case for it, which no other mutant names", () => {
    const ours = MUTANTS.filter((m) => LATCH.includes(m.id));
    expect(ours.map((m) => m.id).sort()).toEqual(LATCH);
    const byId = (id: string): Mutant | undefined => ours.find((m) => m.id === id);
    // tickWorld at a door's full travel: it turns back, where it latches open.
    expect(byId('door-closes')).toMatchObject({ file: 'src/core/sim/world.ts', find: 'm.phase = MoverPhase.open', replace: 'm.phase = MoverPhase.returning' });
    // useCell's take: the press that starts a locked door from rest keeps its key.
    expect(byId('key-kept')).toMatchObject({ file: 'src/core/sim/world.ts', find: 'keys & ~m.key', replace: 'keys' });
    expect(MUTANTS.filter((m) => m.file === 'src/core/sim/world.ts').map((m) => m.id).sort(), 'no other mutant in sim/world.ts').toEqual(LATCH);
    // Each by its case in the fire-use e2e file, in the preview: the rule runs in every build alike, and the agent's clock reads it there.
    expect(ours.map((m) => [m.test.file, buildOf(m)]), 'the fire-use e2e file, in the preview').toEqual(ours.map(() => ['fire-use.e2e.test.ts', 'preview']));
    expect(byId('door-closes')?.test.title, "the latch: the mech-room door watched 200 ticks after E").toMatch(/^E at the mech-room door \(door-use's first 186 ticks\), then 200 idle ticks: /);
    expect(byId('key-kept')?.test.title, 'the key: the ? door used with key 2').toMatch(/^E at the \? door holding key 2 \(key-doors' first 943 ticks\): /);
    const source = readFileSync(join(ROOT, 'tests/e2e/fire-use.e2e.test.ts'), 'utf8');
    for (const m of ours) expect(source.includes(m.test.title), `${m.id}: its case's title, as written in the file`).toBe(true);
    const titles = new Set(ours.map((m) => m.test.title));
    expect(titles.size, 'a case each').toBe(2);
    expect(MUTANTS.filter((m) => titles.has(m.test.title)).map((m) => m.id).sort(), 'no other mutant names either case').toEqual(LATCH);
  });

  it("the dead card's mutants: the death's check removed or also run in lockstep, Space closing the card, Play again not starting a new game, the degrade step not carried, the top line never written; each caught in the preview by the restart e2e file's case for it, the lockstep one by death.e2e", () => {
    const ours = MUTANTS.filter((m) => DEATH.includes(m.id));
    expect(ours.map((m) => m.id).sort()).toEqual(DEATH);
    const byId = (id: string): Mutant | undefined => ours.find((m) => m.id === id);
    // The check at the end of frame(), after lockstep's return: removed, and run before that return as well.
    expect(byId('death-check')).toMatchObject({ file: 'src/web/main.ts', find: 'if (s.ammoState === AMMO_DEAD) dialog?.die();', replace: '' });
    expect(byId('death-lockstep')).toMatchObject({ file: 'src/web/main.ts', find: 'if (lockstep || session === null) {', test: { file: 'restart.e2e.test.ts' } });
    expect(byId('death-lockstep')?.replace).toMatch(/^if \(session\?\.ammoState === AMMO_DEAD\) dialog\?\.die\(\);\s+if \(lockstep \|\| session === null\) \{$/);
    // Space swallowed in 'dead' (core/input/dialog.ts dialogKeyAction), Play again's restart and its step, and the counter's write.
    expect(byId('dead-space')).toMatchObject({ file: 'src/core/input/dialog.ts', replace: '' });
    expect(byId('dead-space')?.find).toContain("state === 'dead' && k.code === 'Space'");
    expect(byId('no-restart')).toMatchObject({ file: 'src/web/main.ts', find: "if (state === 'dead' && !restart()) return;", replace: '' });
    expect(byId('step-dropped')).toMatchObject({ file: 'src/web/main.ts', find: 'newGame(layout, o, degradeStep)', replace: 'newGame(layout, o, 0)' });
    expect(byId('hp-unwritten')).toMatchObject({ file: 'src/web/ui/status.ts', find: 'hp.textContent = lineText(h, a, m, w, k);', replace: '' });
    expect(ours.map((m) => buildOf(m)), 'all in the preview').toEqual(ours.map(() => 'preview'));
    const restart = ours;
    expect(restart.map((m) => m.test.file), 'the restart e2e file').toEqual(restart.map(() => 'restart.e2e.test.ts'));
    const source = readFileSync(join(ROOT, 'tests/e2e/restart.e2e.test.ts'), 'utf8');
    for (const m of restart) expect(source.includes(m.test.title), `${m.id}: its case's title, as written in the file`).toBe(true);
    // The card's case catches the check, Space and the counter; Play again's case the restart and the step.
    const card = new Set(['death-check', 'dead-space', 'hp-unwritten'].map((id) => byId(id)?.test.title));
    const again = new Set(['no-restart', 'step-dropped'].map((id) => byId(id)?.test.title));
    expect([card.size, again.size], 'a case for each group').toEqual([1, 1]);
    expect([...card][0]).not.toBe([...again][0]);
    // In lockstep, the frames waited for in the page: death.e2e's Escape, which met the card only when a frame ran first, let it survive in WebKit.
    expect(byId('death-lockstep')?.test.title).toMatch(/^in lockstep the death opens no card: /);
    expect(MUTANTS.filter((m) => m.test.file === 'restart.e2e.test.ts').map((m) => m.id).sort(), 'no other mutant names the restart e2e file').toEqual(restart.map((m) => m.id).sort());
  });

  it("the bomb's mutants: 4 unbound, the legend's entry gone, 4 refused, a free throw, a harmless blast, the Session's balloon pass gone, the balloon's clamp over the aim mark's row gone and the bomb at rest at its footprint's top, each caught in the preview by the bomb e2e file's case for it; the balloon's pass behind __DEV_TOOLS__, built for production, by prod.e2e's balloon test alone", () => {
    const ours = MUTANTS.filter((m) => BOMB.includes(m.id));
    expect(ours.map((m) => m.id).sort()).toEqual(BOMB);
    const byId = (id: string): Mutant | undefined => ours.find((m) => m.id === id);
    // The key and the legend (core/input/controls.ts, legend.ts); the sim's refusal, cost and blast (sim/actors.ts).
    expect(byId('digit4-unbound')).toMatchObject({ file: 'src/core/input/controls.ts', find: "['Digit4', 4],", replace: '' });
    expect(byId('no-bomb-entry')).toMatchObject({ file: 'src/core/input/legend.ts', find: "entry('bomb', weaponKeys(BOMB, BOMB)),", replace: '' });
    expect(byId('bomb-refused')).toMatchObject({ file: 'src/core/sim/actors.ts', find: '(weapon === 4 && a.ammo >= BOMB_AMMO)', replace: 'false' });
    expect(byId('free-throw')).toMatchObject({ file: 'src/core/sim/actors.ts', replace: 'const cost = rifle ? RIFLE_AMMO : bomb ? 0 : LAUNCHER_AMMO;' });
    expect(byId('harmless-blast')).toMatchObject({ file: 'src/core/sim/actors.ts', find: 'damageCreature(a, i, a.cHealth[i] ?? 0, bodies);', replace: '{}' });
    // The balloon: the Session's call (session.ts render), the clamp over the aim mark's row (render/boom-look.ts), and the bomb's rest row (typeset/weapon.ts).
    expect(byId('no-balloon')).toMatchObject({ file: 'src/core/session.ts', find: 'drawBooms(typesetter.shots, typesetter.actors, caster, pose, ry, view.shots, overlay);', replace: '' });
    expect(byId('balloon-low')).toMatchObject({ file: 'src/core/render/boom-look.ts', find: 'Math.min(((ov.rows - 1) >> 1) - BALLOON_H,', replace: 'Math.min(ov.rows - BALLOON_H,' });
    expect(byId('bomb-rest-top')).toMatchObject({ file: 'src/core/typeset/weapon.ts', replace: 'export const WEAPON_REST: Uint8Array = Uint8Array.of(0, 0, 0, 1, 0);' });
    expect(byId('bomb-rest-top')?.find, "the fist's rest mutant's table, the bomb's row changed").toBe(MUTANTS.find((m) => m.id === 'fist-rest-top')?.find);
    // Each preview one by the bomb e2e file, in the preview: the pass, the sim and the art run in every build alike.
    const preview = ours.filter((m) => m.id !== 'balloon-dev-only');
    expect(preview.map((m) => [m.test.file, buildOf(m)]), 'the bomb e2e file, in the preview').toEqual(preview.map(() => ['bomb.e2e.test.ts', 'preview']));
    const title = (id: string): string => byId(id)?.test.title ?? '';
    expect(new Set(['digit4-unbound', 'bomb-refused', 'bomb-rest-top'].map(title)).size, "the key, the refusal and the rest: the case of 4's selection").toBe(1);
    expect(title('harmless-blast'), 'the blast and the pass: the burst case').toBe(title('no-balloon'));
    expect(title('balloon-low'), "the clamp: the platform case, the one whose burst projects under the aim mark's row").toMatch(/^thrown down from the mech room's platform/);
    expect(new Set(preview.map((m) => m.test.title)).size, "the legend, the selection, the throw, the burst and the platform: a case each").toBe(5);
    expect(MUTANTS.filter((m) => m.test.file === 'bomb.e2e.test.ts').map((m) => m.id).sort(), 'no other mutant names the bomb e2e file').toEqual(preview.map((m) => m.id).sort());
    // The pass behind __DEV_TOOLS__: every preview build keeps it; production, where only prod.e2e's balloon test sees it gone.
    const prod = byId('balloon-dev-only');
    expect(prod).toMatchObject({ file: 'src/core/session.ts', find: byId('no-balloon')?.find, build: 'production', test: { file: 'prod.e2e.test.ts' } });
    expect(prod?.replace).toBe(`if (__DEV_TOOLS__) ${prod?.find ?? ''}`);
    expect(MUTANTS.filter((m) => m.test.title === prod?.test.title).map((m) => m.id), "prod.e2e's balloon test: the pass in production only").toEqual(['balloon-dev-only']);
    const source = (file: string): string => readFileSync(join(ROOT, 'tests/e2e', file), 'utf8');
    for (const m of ours) expect(source(m.test.file).includes(m.test.title), `${m.id}: its case's title, as written in the file`).toBe(true);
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

  it("on Windows, the plugin finds its module whatever the separators and the case: Vite names it with '/' and the case on disk, the root has node:path's '\\' and the case the shell was given", () => {
    const m = MUTANTS[0] as Mutant;
    const cases: readonly (readonly [root: string, id: string])[] = [
      ['C:\\w\\glyph\\', `C:/w/glyph/${m.file}`],
      // A drive and folders typed in another case (`cd c:\w\glyph` in PowerShell); Vite's id has the case on disk (realpathSync.native).
      ['c:\\w\\glyph', `C:/W/Glyph/${m.file}`],
      ['C:\\W\\GLYPH\\', `C:/w/glyph/${m.file}`],
      // node:path's separators in the id too.
      ['C:\\w\\glyph', `C:\\w\\glyph\\${m.file.replaceAll('/', '\\')}`],
    ];
    for (const [root, id] of cases) {
      const h = hooks(m, root, win32);
      h.buildStart();
      expect(h.transform(`a;${m.find}b;`, `${id}?v=1`)?.code, `${root} ${id}`).toBe(`a;${m.replace}b;`);
      expect(() => h.buildEnd()).not.toThrow();
    }
    // The controls: the same path on another drive, and another module, are left alone.
    const h = hooks(m, 'C:\\w\\glyph', win32);
    h.buildStart();
    expect(h.transform(`a;${m.find}b;`, `D:/w/glyph/${m.file}`), 'another drive').toBeNull();
    expect(h.transform(`a;${m.find}b;`, `C:/w/glyph/${m.file}.other.ts`), 'another module').toBeNull();
    expect(() => h.buildEnd()).toThrow(/not in the bundle/);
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
