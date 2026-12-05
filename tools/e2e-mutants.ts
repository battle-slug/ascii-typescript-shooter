// The e2e mutants (the third planned layer: every e2e control test fails when its
// control is broken). Each mutant replaces one exact string in one module of
// the page; the tool builds the page with that change (a transform plugin
// through tools/lib/preview-server.ts buildPage) in the mutant's build mode,
// the preview by default, or production for a change only the production
// build shows (the labels' mount, the IMMORTAL label's stats, Shift's level,
// or the map's upload, put behind __DEV_TOOLS__, which a preview build
// keeps), serves it, and runs the one e2e test that must catch it
// against that URL (GLYPH_E2E_URL, or GLYPH_E2E_PROD_URL for production: the
// e2e globalSetup builds nothing then), in Chromium by default. A mutant is
// killed when its test fails.
//
// - The build fails unless the find string occurs exactly once in its module
//   and that module is in the bundle, so a drifted mutant is never a silent
//   no-op (tests/tools/e2e-mutants.test.ts checks the strings without
//   building).
// - First the unmutated baseline, built in every mode the mutants use, must
//   pass every mutant's test, and each test's title must select exactly one
//   test: a renamed test fails the run loudly.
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
import { join, relative, sep, type PlatformPath } from 'node:path';
import type { Plugin } from 'vite';
import { emit, parseArgs, runTool, ToolError } from './lib/cli.ts';
import { ROOT } from './lib/files.ts';
import { buildPage, PAGE_URL_ENV, serveDir, type BuildMode, type Served } from './lib/preview-server.ts';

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
  /** The build it is made in and its test runs on: the preview, by default, or production (tests/e2e/prod.e2e.test.ts's page). */
  readonly build?: BuildMode;
}

const CONTROLS = 'src/core/input/controls.ts';
const SESSION = 'src/core/session.ts';
const ACTORS = 'src/core/sim/actors.ts';
const HIT_RECORD = 'src/core/render/hit-record.ts';
const IMMORTAL_UI = 'src/web/ui/immortal.ts';
const SIM_INPUT = 'src/core/sim/input.ts';
const DEVICES = 'src/web/input/devices.ts';
const LEGEND = 'src/core/input/legend.ts';
const MAIN = 'src/web/main.ts';
const MAP_PLATE = 'src/core/render/map-plate.ts';
const DOOR_LOOK = 'src/core/render/door-look.ts';
const WORLD = 'src/core/sim/world.ts';
const BOOM_LOOK = 'src/core/render/boom-look.ts';

/** The tests the mutants run (their exact titles in tests/e2e/). */
const T = Object.freeze({
  w: { file: 'move.e2e.test.ts', title: 'KeyW moves 0.08 forward a tick while held, and nothing once released' },
  a: { file: 'move.e2e.test.ts', title: 'Shift+KeyA strafes 0.08 left a tick while held, and nothing once released' },
  left: { file: 'move.e2e.test.ts', title: 'Shift+ArrowLeft turns KEY_TURN_BAM_PER_TICK left a tick while held, and nothing once released' },
  space: { file: 'fire-use.e2e.test.ts', title: 'Space held fires the rifle: ammo 49 from tick 1, a shot on ticks 1, 7 and 13; the first, at the east wall, and its impact are the twin frames' },
  hit: {
    file: 'fire-use.e2e.test.ts',
    title: "Shift+ArrowLeft for 7 ticks and W for 20, then a tap of Space: gunner 1, 6 cells off, is hit, and the hit's impact sits below the eye (at its mid-height); the frames of the hit and its impact are the twin frames",
  },
  door: { file: 'fire-use.e2e.test.ts', title: "E at the mech-room door (door-use's first 186 ticks): the door opens on that tick, by DOOR_SPEED" },
  doorStays: {
    file: 'fire-use.e2e.test.ts',
    title:
      "E at the mech-room door (door-use's first 186 ticks), then 200 idle ticks: it rises by DOOR_SPEED a tick, is open at its full travel from its 16th tick to the last, and its leaf, in the view while it was shut, never comes back into it; the frames the twin's",
  },
  keyUsed: {
    file: 'fire-use.e2e.test.ts',
    title:
      "E at the ? door holding key 2 (key-doors' first 943 ticks): on that tick state().player.keys goes from 16 to 0 and the door rises by DOOR_SPEED; the top line reads K-2- before and K--- from E's frame on; E again at the open door changes nothing; the frames the twin's",
  },
  launcher: { file: 'weapon.e2e.test.ts', title: 'the rifle at Start, then 2: the launcher at rest at the bottom centre, the twin frame, the same on screen; Space fires it' },
  lowered: { file: 'weapon.e2e.test.ts', title: 'after a launcher shot, 1 with Space held: the rifle lowered by the cooldown left, rising a row a tick to rest, its first shot 40 ticks after the launcher (the shared cooldown)' },
  immortal: {
    file: 'immortal.e2e.test.ts',
    title:
      "Shift+I: on at the next tick, the label shows IMMORTAL over HITS 0 and HP 100 and the status line says so; gunner 1's hit on tick 16 lands, lowers nothing and reads HITS 1 / HP 94; Shift+I again turns it off and clears the stats; on again, HITS 0 / HP 100; the box and the status line written once a toggle, the stats once a change",
  },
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
      "Shift+ArrowLeft for 7 ticks, then a tap of Space: gunner 1, hit on tick 8 (20 to 15), is red for HURT_TICKS ticks in its attack pose, then its pain pose, its warning letter in a hit warning's ink, its body's pixels redder by 30 or more; back on tick 20; the frames the twin's",
  },
  kill: {
    file: 'hurt-creature.e2e.test.ts',
    title: 'Space held after 7 ticks of Shift+ArrowLeft: hits on ticks 8, 14, 20 and 26 kill gunner 1, which stays drawn where it fell, red and in pain, on every typeset before M (40), and is gone from M',
  },
  tintMono: {
    file: 'hurt-creature.e2e.test.ts',
    title: "mono (?mono=1): the same hit darkens gunner 1's body to the tint's grey for HURT_TICKS ticks, and its warning letter's ink to a hit warning's grey while the warning lasts; back on tick 20",
  },
  kills: {
    file: 'kills.e2e.test.ts',
    title: "the fire test's hit path kills gunner 1 on tick 26: KILLS 0 until then and KILLS 1 on that frame, the dead count of state().actors on every frame; one text write, and no live region written",
  },
  drain: {
    file: 'economy.e2e.test.ts',
    title:
      "the agent's fire drains the rifle: LOW AMMO at 5 rounds and OUT OF AMMO on the last round's frame, each said once; the rifle whole and at rest through the wait, its countdown in sim time, frozen by a pause; the refill's 5 rounds turn the box to LOW in place, OUT again says nothing, and the death at 0 hides it silently",
  },
  drainImmortal: {
    file: 'economy.e2e.test.ts',
    title:
      'immortal mode (Shift+I on tick 1): the same ticks, no hit lowering health or armor; fire held on past tick 683, where the mortal player dies, alive at full health, the box shown and counting down to the next refill, nothing more said',
  },
  refused: { file: 'switch.e2e.test.ts', title: 'spent to 5 rounds: LOW AMMO / 2 needs 5, and 2 still selects the launcher; at 4, after 1, 2 is refused and the rifle stays in hand at rest' },
  takeover: {
    file: 'switch.e2e.test.ts',
    title: 'from 50 rounds, 2 and Space held: the launcher to its tenth shell, the rifle from the next tick, lowered by the shared cooldown and rising a row a tick to rest; OUT OF AMMO from the tenth shell',
  },
  fistLegend: { file: 'fist.e2e.test.ts', title: "the key legend strip and the start dialog list 3 fist beside 1/2 weapon, the dialog's list the strip's" },
  fist: { file: 'fist.e2e.test.ts', title: "3 selects the fist: at rest, its knuckles one row below its footprint's top in the frame text, the twin frame, the same on screen" },
  strike: { file: 'fist.e2e.test.ts', title: "a tap of Space strikes: the knuckles at the footprint's top for 8 ticks, two rows below it for 4, then one below again; no round spent, no trace" },
  blows: {
    file: 'fist.e2e.test.ts',
    title:
      "the agent's scripted steering at gunner 1, fire held: two blows take it from 20 to 10 to 0, each turning it red, the second on the kill frame with KILLS 1; held red where it fell until M, gone from M; walking on takes its drop, 10 rounds",
  },
  prod: {
    file: 'prod.e2e.test.ts',
    title: "Start: KILLS 0 at the bottom left, no signal; Shift+I, then Space held: LOW AMMO, then OUT OF AMMO counting down to the refill's LOW AMMO; 3, then Space: the fist drawn, striking, no page error; the strip names 3 fist",
  },
  prodStats: {
    file: 'prod.e2e.test.ts',
    title:
      'Shift+I: IMMORTAL over its stats, HITS n over HP n, the first reading the baseline whatever it reads; every later one more hits and 4 to 8 less health a hit since; Shift+I again hides the box, clears its stats and says so; no page error, no CSP violation',
  },
  ratesLegend: {
    file: 'rates.e2e.test.ts',
    title: "the key legend strip lists Shift fast right after Left/Right turn, one Shift key box for either Shift key, and the dialog's list is the strip's; the start dialog's intro says to hold Shift",
  },
  ratesTurn: {
    file: 'rates.e2e.test.ts',
    title:
      'timed turn holds: ArrowLeft 60 ticks without Shift turns the slow profile (keyTurnBam: the fine start, the ramp, the cruise), with ShiftLeft KEY_TURN_BAM_PER_TICK a tick, and ArrowRight with ShiftRight the same to the right; 153 ticks the profile; a tap between two ticks after that long hold one fine tick, a new hold starting fine; the fine start its KEY_FINE_TURN_TICKS ticks',
  },
  ratesMidHold: {
    file: 'rates.e2e.test.ts',
    title: "Shift mid-hold: ArrowLeft held 80 ticks with ShiftLeft over ticks 41 to 60 turns the slow profile, then KEY_TURN_BAM_PER_TICK a tick, then the profile's value for the hold's age: Shift never resets the hold",
  },
  ratesStrafe: {
    file: 'rates.e2e.test.ts',
    title: 'timed strafe holds: D held 10 ticks without Shift strafes KEY_STRAFE_SLOW of a walk a tick, A with ShiftLeft a whole walk; W+D 5 ticks steps forward the same with Shift and without, and strafes KEY_STRAFE_SLOW as far without',
  },
  shiftPause: { file: 'pause.e2e.test.ts', title: 'Shift+Esc pauses and resumes, either Shift key held, as Esc does; Ctrl, Meta or Alt with Esc and an Escape key repeat do not pause' },
  prodRates: {
    file: 'prod.e2e.test.ts',
    title:
      "the production build's own frame loop, pumped one 60 Hz tick a frame: ArrowLeft, ShiftLeft+ArrowLeft, D and ShiftRight+D held 30 frames, each copied frame the Node twin's at its rate, never the other rate's; no agent hook, no page error, no CSP violation",
  },
  mapStart: {
    file: 'map.e2e.test.ts',
    title:
      "behind the start dialog and after Start, every pixel of the map's square is the CPU mirror of the twin's frame with its map: dimmed by the dialog's backdrop, then as drawn at tick 0 and on tick 16, R15's band red over its edges; the arrowhead at its centre",
  },
  mapTurn: {
    file: 'map.e2e.test.ts',
    title: "Shift+ArrowLeft held 30 ticks: every frame the square is the twin's mirror, the plate turning under the arrowhead, which keeps its device pixels; a twin that never turned differs on every frame",
  },
  mapWalk: {
    file: 'map.e2e.test.ts',
    title:
      "walk-route's path to the corridor: on the frame the player's cell crosses from the lit room into the corridor's mouth, the rooms drawn change as the twin's do, the dark room's cell drawn before and not after, the first closet's after and not before; the square the twin's there and after the quarter turns",
  },
  mapDoor: {
    file: 'map.e2e.test.ts',
    title: "door-use's path: the mech-room door's block drawn ahead of the arrowhead while it is shut, gone on the frame its cell opens; a twin that never used it still draws it there",
  },
  prodMap: {
    file: 'prod.e2e.test.ts',
    title:
      "the production build draws the map: after Start its square is the CPU mirror of a Node twin's frame at the canvas's backing-store size; ArrowLeft held 30 pumped frames, every frame the twin's as the plate turns, the arrowhead's pixels staying; no agent hook, no page error, no CSP violation but WebKit's screenshot allowance",
  },
  doorsKeys: {
    file: 'doors.e2e.test.ts',
    title:
      "key-doors' path to tick 680, no key held: every locked door's sign its key's in its key's map entry, the rest of every door door brown; the ? door 12 cells or more, [ and ] either side of each row, its lintel over it; the twin's frame; a twin without the door look differs, drawing no door cell",
  },
  doorsCorridor: {
    file: 'doors.e2e.test.ts',
    title:
      "door-use's path to tick 100, the mech-room door from the corridor's side: 40 = cells or more, door brown in role door, a [ column and a ] column either side, no lintel and no key's sign; the twin's frame; a twin without the door look differs, drawing no door cell",
  },
  doorsOpen: {
    file: 'doors.e2e.test.ts',
    title:
      "E at the mech-room door with real keys (door-use's first 164 ticks: 0.86 cells from it, facing it, both posts in view): it opens on that tick, by DOOR_SPEED; within the 16 ticks of its rise the leaf leaves the view from the floor up, and both posts keep their cells; every frame the twin's",
  },
  // The dead card (R22, at the user's request: the player dies and the card says so), on the page's own loop.
  deadCard: {
    file: 'restart.e2e.test.ts',
    title: "the death opens the card on its frame: You died, the line, the prompt and Play again, focused; HP 0 AR 0 AM 50 W1 K---; the frame the twin's, which Shift+C copies; Space and Escape do nothing",
  },
  deadLockstep: {
    file: 'restart.e2e.test.ts',
    title: "in lockstep the death opens no card: the page's frames run on after it, the dialog stays closed, and Escape pauses as before",
  },
  playAgain: {
    file: 'restart.e2e.test.ts',
    title: "Play again: Enter starts a new game at once, the fresh twin's at its tick, every door shut, KILLS 0 and HP 100 AR 0 AM 50 W1 K---, the degrade step kept; idle, the player dies again, and a click on Play again does the same",
  },
  // The bomb (R9 and R24, at the user's request): key 4, its legend entry, the throw, the blast and the BOOM balloon.
  bombLegend: { file: 'bomb.e2e.test.ts', title: "the key legend strip and the start dialog list 4 bomb right after 3 fist, the dialog's list the strip's" },
  bomb: { file: 'bomb.e2e.test.ts', title: "4 selects the bomb: at rest, one row below its footprint's top, the twin's frame, the same on screen" },
  bombThrow: {
    file: 'bomb.e2e.test.ts',
    title: "Space throws: BOMB_AMMO rounds, the cooldown, the report's weapon 4; the art at the footprint's top for 8 ticks, two rows below it for 4, then at rest; no trace",
  },
  burst: {
    file: 'bomb.e2e.test.ts',
    title:
      'the burst on tick 41: the lit room’s pair dies, gunner 1 red; KILLS 2 from its frame, written once, no live region; the balloon’s 118 cells over the aim mark’s row for 60 frames, gone on the 61st; on screen the CPU mirror of the twin’s frame, its orange and its white there, and a twin that never threw differs',
  },
  ledgeThrow: {
    file: 'bomb.e2e.test.ts',
    title:
      "thrown down from the mech room's platform (lift-ride's path, then a half turn south): the bomb falls over the ledge and bursts below; its balloon kept whole in the rows over the aim mark's row, its bottom row the one right over it, the twin's frame, its region on screen the twin's mirror",
  },
  prodBoom: {
    file: 'prod.e2e.test.ts',
    title:
      "the production build draws the BOOM balloon: 4 and Space by real keys on the pumped frame loop, the bomb thrown on the second tick; on the burst's frame its region on screen is the CPU mirror of a Node twin's frame at the canvas's backing-store size, its orange word and white edges there, and a twin that never threw differs; the strip names 4 bomb; no agent hook, no page error, no CSP violation but WebKit's screenshot allowance",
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
  {
    id: 'dying-moved',
    file: 'src/core/typeset/actor-pass.ts',
    find: 'f[F_AX] = hurt.x[k] ?? 0;',
    replace: 'f[F_AX] = (hurt.x[k] ?? 0) + 0.6;',
    breaks: 'a killed creature held 0.6 cells east of where it fell',
    test: T.kill,
  },
  // R24's: the kill counter, the out-of-ammo signal, the refill, the launcher's rule and the switch, the fist and the drops.
  { id: 'kills-zero', file: SESSION, find: 'get kills() {\n      return killCount(sim.act);', replace: 'get kills() {\n      return 0;', breaks: 'Session.kills reads 0: the counter never counts a kill', test: T.kills },
  { id: 'status-unshown', file: 'src/web/main.ts', find: 'statusUi.show(session.kills, session.ammoState);', replace: '', breaks: "the page never shows the Session's kills and ammo state: no signal", test: T.drain },
  { id: 'no-refill', file: 'src/core/sim/state.ts', find: 'stepRefill(act);', replace: '', breaks: 'no refill: out of ammo stays out', test: T.drainImmortal },
  { id: 'no-switch', file: ACTORS, find: 'if (a.weapon === 2 && a.ammo < LAUNCHER_AMMO) a.weapon = 1;', replace: '', breaks: 'the launcher kept under LAUNCHER_AMMO rounds: no switch to the rifle', test: T.takeover },
  { id: 'no-refusal', file: ACTORS, find: '(weapon === 2 && a.ammo >= LAUNCHER_AMMO)', replace: 'weapon === 2', breaks: '2 selects the launcher under LAUNCHER_AMMO rounds', test: T.refused },
  { id: 'fist-harmless', file: ACTORS, find: 'damageCreature(a, target, FIST_DAMAGE, bodies);', replace: '{}', breaks: "the fist's blow never lands", test: T.blows },
  { id: 'digit3-rifle', file: CONTROLS, find: "['Digit3', 3],", replace: "['Digit3', 1],", breaks: '3 picks the rifle', test: T.fist },
  { id: 'drop-untaken', file: ACTORS, find: 'a.ammo = Math.min(AMMO_MAX, a.ammo + AMMO_DROP);\n    a.cDrop[i] = 1;', replace: 'continue;', breaks: "a kill's drop is never taken", test: T.blows },
  {
    id: 'out-blank',
    file: 'src/core/input/status.ts',
    find: 'return kind === AMMO_OUT >> 3 ? `${countdown}\\n${FIST_KEY} fist` : countdown;',
    replace: "return '';",
    breaks: 'the out-of-ammo signal shows a blank box',
    test: T.drain,
  },
  {
    id: 'fist-rest-top',
    file: 'src/core/typeset/weapon.ts',
    find: 'export const WEAPON_REST: Uint8Array = Uint8Array.of(0, 0, 0, 1, 1);',
    replace: 'export const WEAPON_REST: Uint8Array = Uint8Array.of(0, 0, 0, 0, 1);',
    breaks: "the fist rests at its footprint's top, where its blow is",
    test: T.strike,
  },
  {
    id: 'labels-dev-only',
    file: 'src/web/main.ts',
    find: 'const statusUi = mountStatus(view ?? document.body, hint);',
    replace: 'const statusUi = __DEV_TOOLS__ ? mountStatus(view ?? document.body, hint) : { show() {}, dispose() {} };',
    breaks: 'the kill counter and the out-of-ammo signal in dev and preview builds only, never in production',
    test: T.prod,
    build: 'production' as const,
  },
  { id: 'no-fist-entry', file: 'src/core/input/legend.ts', find: "entry('fist', weaponKeys(FIST, FIST)),", replace: '', breaks: 'the legend never names the fist', test: T.fistLegend },
  // R22's immortal-mode stats: the sim's damage sum, the ledger's health and its reset, the stats' write and their mount.
  { id: 'hurt-damage', file: ACTORS, find: 'a.hurtDamage += dmg;', replace: '', breaks: "a landed hit's damage never summed: the box's health never falls", test: T.immortal },
  { id: 'ledger-health', file: HIT_RECORD, find: 'r.keptHealth + a.hurtDamage - absorbed', replace: 'r.keptHealth', breaks: "the ledger keeps no health off the hits: HP stays the switch-on's", test: T.immortal },
  { id: 'ledger-reset', file: HIT_RECORD, find: 'r.immHits = 0;', replace: '', breaks: "the ledger's hits never zeroed while the mode is off: HITS carries over to the next switch-on", test: T.immortal },
  { id: 'stats-write', file: IMMORTAL_UI, find: 'stats.textContent = immortalStats(hits, health);', replace: '', breaks: 'the IMMORTAL label never shows its stats', test: T.immortal },
  {
    id: 'stats-dev-only',
    file: IMMORTAL_UI,
    find: "label.append('\\n', stats);",
    replace: "if (__DEV_TOOLS__) label.append('\\n', stats);",
    breaks: "the IMMORTAL label's stats in dev and preview builds only, never in production",
    test: T.prodStats,
    build: 'production' as const,
  },
  // R22's keyboard stand-ins: the slow and the full turn and strafe rates, Shift's level and its keyup, and Shift in the legend, the dialog and the pause.
  { id: 'fast-rate', file: SIM_INPUT, find: 'if (fast) return KEY_TURN_BAM_PER_TICK;', replace: '', breaks: 'Shift held turns at the slow profile, not KEY_TURN_BAM_PER_TICK', test: T.ratesTurn },
  {
    id: 'fine-phase',
    file: SIM_INPUT,
    find: 'if (j <= 0) return KEY_FINE_TURN_BAM_PER_TICK;',
    replace: 'if (j <= 0) return KEY_SLOW_TURN_BAM_PER_TICK;',
    breaks: 'no fine start: a hold without Shift turns at the cruise from its first tick',
    test: T.ratesTurn,
  },
  {
    id: 'hold-reset',
    file: SIM_INPUT,
    find: 'p.turn = turn === 0 ? 0 :',
    replace: 'p.turn = turn === 0 ? p.turn :',
    breaks: "a turn key's hold never ends: after a long hold the next starts at the cruise, not fine",
    test: T.ratesTurn,
  },
  { id: 'slow-strafe', file: SIM_INPUT, find: '* (fast ? 1 : KEY_STRAFE_SLOW)', replace: '', breaks: 'the strafe a whole walk without Shift', test: T.ratesStrafe },
  { id: 'shift-level', file: DEVICES, find: 'syncShift(c, e.shiftKey);', replace: '', breaks: "no keydown sets Shift's level: Shift held turns and strafes at the slow rates", test: T.ratesTurn },
  { id: 'shift-keyup', file: DEVICES, find: 'shiftUp(c, e.code, e.shiftKey);', replace: '', breaks: "no keyup clears Shift's level: Shift released mid-hold, the turn stays at the full rate", test: T.ratesMidHold },
  { id: 'legend-fast', file: LEGEND, find: "['fast', [Button.Fast]],", replace: '', breaks: 'the legend never names Shift: no Shift fast in the strip or the dialog', test: T.ratesLegend },
  {
    id: 'shown-keys',
    file: LEGEND,
    find: 'e.keys.filter((k, i) => k.label !== e.keys[i - 1]?.label)',
    replace: 'e.keys',
    breaks: 'either Shift key shown: Shift/Shift fast',
    test: T.ratesLegend,
  },
  {
    id: 'dialog-hint',
    file: 'src/web/ui/dialog.ts',
    find: "const intro = s === 'start' ? startIntro(hint) : t.intro;",
    replace: 'const intro = t.intro;',
    breaks: "the start dialog's intro never says to hold Shift",
    test: T.ratesLegend,
  },
  { id: 'shift-pause', file: 'src/core/input/dialog.ts', find: '!chord(k) && !k.repeat', replace: '!chord(k) && !k.shiftKey && !k.repeat', breaks: 'Esc with Shift held never pauses', test: T.shiftPause },
  {
    id: 'fast-prod',
    file: DEVICES,
    find: 'syncShift(c, e.shiftKey);',
    replace: 'if (__DEV_TOOLS__) syncShift(c, e.shiftKey);',
    breaks: "Shift's level set by a keydown in dev and preview builds only, never in production: Shift held turns and strafes slow there",
    test: T.prodRates,
    build: 'production' as const,
  },
  // The map in the view's lower-right corner (at the user's request, before Stage 2): the Session's raster and the page's upload, the rooms two doorways deep, the heading, the shut door's fill, the square's share of the rows, and the upload in production.
  { id: 'map-off', file: SESSION, find: 'drawMap(map.plate, map.kinds, sim.world.grid, pose, sim.player, sim.actors, sim.pickups);', replace: '', breaks: 'the Session never draws the map: its square stays black', test: T.mapStart },
  { id: 'map-upload', file: MAIN, find: 'session.map.plate)', replace: 'undefined)', breaks: 'the page never uploads the map: its square shows the 3D view', test: T.mapStart },
  { id: 'map-depth', file: 'src/core/render/map-rooms.ts', find: 'd <= 3; d++', replace: 'd <= 1; d++', breaks: 'the rooms two doorways away keep only the cells the search first steps into', test: T.mapWalk },
  {
    id: 'map-heading',
    file: MAP_PLATE,
    find: 'detSinCosIn(sc, BAM_TURN);',
    replace: 'detSinCosIn(sc, BAM_TURN);\n  sc[0] = -(sc[0] ?? 0);',
    breaks: "the yaw's sine negated: the map turns the other way as the player turns (the same at the start, facing east)",
    test: T.mapTurn,
  },
  {
    id: 'map-door',
    file: MAP_PLATE,
    find: '(tag & Tag.door) !== 0 && (g.ceilH[i] ?? 0) <= (g.floorH[i] ?? 0)',
    replace: '(tag & Tag.door) !== 0 && (g.ceilH[i] ?? 0) > (g.floorH[i] ?? 0)',
    breaks: "the shut test inverted: a shut door's cell drawn as a gap in walls, an open one filled",
    test: T.mapDoor,
  },
  { id: 'map-share', file: MAP_PLATE, find: 'rows * 0.3', replace: 'rows * 0.2', breaks: 'the map takes 20% of the rows, not 30%: a smaller square', test: T.mapStart },
  {
    id: 'map-prod',
    file: MAIN,
    find: 'session.map.plate)',
    replace: '__DEV_TOOLS__ ? session.map.plate : undefined)',
    breaks: 'the map uploaded in dev and preview builds only, never in production',
    test: T.prodMap,
    build: 'production' as const,
  },
  // The doors on the wall (origin R7 and R1's door frames, at the user's request before Stage 2): the Session's door pass, a locked door's key entry, the posts' ray step, and the open height the leaf and the header split at.
  {
    id: 'door-off',
    file: SESSION,
    find: 'if (drawsDoors) drawDoors(doors, caster, sim.world.grid, sim.level.grid.ceilH, pose, buf);',
    replace: '',
    breaks: 'the Session never draws the doors: every door, switch and lift the plain wall beside it',
    test: T.doorsKeys,
  },
  { id: 'door-key-colour', file: DOOR_LOOK, find: 'Family.keyB * 4', replace: 'Family.wood * 4', breaks: "key 2's door's sign `?` in door brown, not its key's entry", test: T.doorsKeys },
  { id: 'door-posts', file: DOOR_LOOK, find: 'POST_STEP = 0.125', replace: 'POST_STEP = 0', breaks: 'no ray step is small enough for a post: no door has its posts (the lintel stays)', test: T.doorsOpen },
  {
    id: 'door-top',
    file: SESSION,
    find: 'sim.level.grid.ceilH',
    replace: 'sim.world.grid.ceilH',
    breaks: "the open height from the live grid, where a shut door's ceiling is its floor: the whole face header, no sign and no post",
    test: T.doorsCorridor,
  },
  // The doors' rule (origin R24, at the user's request: an opened door never closes, and the use that opens a locked door takes its key): the latch at a door's full travel, and the key the use takes.
  {
    id: 'door-closes',
    file: WORLD,
    find: 'm.phase = MoverPhase.open',
    replace: 'm.phase = MoverPhase.returning',
    breaks: 'an opened door turns back at its full travel instead of staying open: it closes, unless a body over it sends it up again',
    test: T.doorStays,
  },
  { id: 'key-kept', file: WORLD, find: 'keys & ~m.key', replace: 'keys', breaks: 'the use that opens a locked door keeps its key', test: T.keyUsed },
  // The dead card: the death's check (after lockstep's return), Space in 'dead', Play again's new game and its step, the top line.
  { id: 'death-check', file: MAIN, find: 'if (s.ammoState === AMMO_DEAD) dialog?.die();', replace: '', breaks: 'a death opens no card: the game freezes behind nothing', test: T.deadCard },
  {
    id: 'death-lockstep',
    file: MAIN,
    find: 'if (lockstep || session === null) {',
    replace: 'if (session?.ammoState === AMMO_DEAD) dialog?.die();\n    if (lockstep || session === null) {',
    breaks: "the death's check runs in lockstep too: an agent's clock meets the card",
    test: T.deadLockstep,
  },
  { id: 'dead-space', file: 'src/core/input/dialog.ts', find: " || (state === 'dead' && k.code === 'Space')", replace: '', breaks: 'Space closes the dead card: a player firing as they die skips it', test: T.deadCard },
  { id: 'hp-unwritten', file: 'src/web/ui/status.ts', find: 'hp.textContent = lineText(h, a, m, w, k);', replace: '', breaks: 'the top line is never written', test: T.deadCard },
  { id: 'no-restart', file: MAIN, find: "if (state === 'dead' && !restart()) return;", replace: '', breaks: 'Play again resumes the dead game: no new game', test: T.playAgain },
  { id: 'step-dropped', file: MAIN, find: 'newGame(layout, o, degradeStep)', replace: 'newGame(layout, o, 0)', breaks: "Play again drops the degrade step: the new game's is 0", test: T.playAgain },
  // The bomb (R9 and R24, at the user's request: "Design explosive weapon, when thrown it explodes when hits the floor, and then it draws a baloon saying BOOM, and all creatures are wiped in a reasonable distance").
  { id: 'digit4-unbound', file: CONTROLS, find: "['Digit4', 4],", replace: '', breaks: '4 picks nothing: the bomb never in hand', test: T.bomb },
  { id: 'no-bomb-entry', file: LEGEND, find: "entry('bomb', weaponKeys(BOMB, BOMB)),", replace: '', breaks: 'the legend never names the bomb', test: T.bombLegend },
  { id: 'bomb-refused', file: ACTORS, find: '(weapon === 4 && a.ammo >= BOMB_AMMO)', replace: 'false', breaks: '4 refused at any ammo', test: T.bomb },
  { id: 'free-throw', file: ACTORS, find: 'const cost = rifle ? RIFLE_AMMO : bomb ? BOMB_AMMO : LAUNCHER_AMMO;', replace: 'const cost = rifle ? RIFLE_AMMO : bomb ? 0 : LAUNCHER_AMMO;', breaks: 'a throw costs no rounds', test: T.bombThrow },
  { id: 'harmless-blast', file: ACTORS, find: 'damageCreature(a, i, a.cHealth[i] ?? 0, bodies);', replace: '{}', breaks: "the blast kills nothing: the lit room's pair lives", test: T.burst },
  { id: 'no-balloon', file: SESSION, find: 'drawBooms(typesetter.shots, typesetter.actors, caster, pose, ry, view.shots, overlay);', replace: '', breaks: 'the Session never draws the BOOM balloon', test: T.burst },
  { id: 'balloon-low', file: BOOM_LOOK, find: 'Math.min(((ov.rows - 1) >> 1) - BALLOON_H,', replace: 'Math.min(ov.rows - BALLOON_H,', breaks: "the balloon kept in the grid only, not over the aim mark's row: a burst below that row sinks it into the weapon's rows", test: T.ledgeThrow },
  {
    id: 'bomb-rest-top',
    file: 'src/core/typeset/weapon.ts',
    find: 'export const WEAPON_REST: Uint8Array = Uint8Array.of(0, 0, 0, 1, 1);',
    replace: 'export const WEAPON_REST: Uint8Array = Uint8Array.of(0, 0, 0, 1, 0);',
    breaks: "the bomb rests at its footprint's top, where its throw's blow is",
    test: T.bomb,
  },
  {
    id: 'balloon-dev-only',
    file: SESSION,
    find: 'drawBooms(typesetter.shots, typesetter.actors, caster, pose, ry, view.shots, overlay);',
    replace: 'if (__DEV_TOOLS__) drawBooms(typesetter.shots, typesetter.actors, caster, pose, ry, view.shots, overlay);',
    breaks: 'the BOOM balloon drawn in dev and preview builds only, never in production',
    test: T.prodBoom,
    build: 'production' as const,
  },
].map((m) => Object.freeze(m)));

/** A mutant's build mode: Mutant.build, the preview by default. */
export const buildOf = (m: Mutant): BuildMode => m.build ?? 'preview';

/** The modes a run builds, in this order. */
const MODES: readonly BuildMode[] = ['preview', 'production'];

/** The e2e globalSetup's variables for a run serving `urls` (lib/preview-server.ts PAGE_URL_ENV, read by its givenPages): '' for a mode it does not serve. */
export function pageEnv(urls: Partial<Record<BuildMode, string>>): Record<string, string> {
  return Object.fromEntries(MODES.map((mode) => [PAGE_URL_ENV[mode], urls[mode] ?? '']));
}

/**
 * A Vite plugin that applies `m` to its module (before the TypeScript transform), failing the build unless the string
 * occurs once there and the module is bundled. A module is `m`'s when its path under `root`, with '/', is `m.file`
 * (`paths.relative`, as tools/vite-modules.ts names the bundle's modules): on Windows Vite's ids use '/' and the case
 * on disk (realpathSync.native), the root '\' and the case the shell was given, and node:path's relative ignores case
 * there. `paths` is node:path for this platform; the tests pass path.win32.
 */
export function mutantPlugin(m: Mutant, root: string = ROOT, paths: Pick<PlatformPath, 'relative' | 'sep'> = { relative, sep }): Plugin {
  let applied = 0;
  return {
    name: `glyph:e2e-mutant:${m.id}`,
    enforce: 'pre',
    buildStart() {
      applied = 0;
    },
    transform(code, id) {
      if (paths.relative(root, id.split('?')[0] ?? '').split(paths.sep).join('/') !== m.file) return null;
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

/** Runs `tests` (file, title) against the pages `urls` serves, by build mode, in one Vitest run of the engine's e2e project; their outcomes, the tests that ran. */
function runTests(urls: Partial<Record<BuildMode, string>>, engine: Engine, tests: readonly Mutant['test'][], dir: string): Promise<Outcome[]> {
  const files = [...new Set(tests.map((t) => `tests/e2e/${t.file}`))];
  const pattern = [...new Set(tests.map((t) => testPattern(t.title)))].map((p) => `(?:${p})`).join('|');
  const report = join(dir, 'report.json');
  const args = [join(ROOT, 'node_modules/vitest/vitest.mjs'), 'run', '--project', `e2e-${engine}`, ...files, '-t', pattern, '--reporter=json', `--outputFile=${report}`];
  return new Promise((done, fail) => {
    // Asynchronous: this process serves the pages the browser loads meanwhile.
    const child = spawn(process.execPath, args, { cwd: ROOT, env: { ...process.env, CI: '1', ...pageEnv(urls) }, stdio: ['ignore', 'ignore', 'pipe'] });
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

/** Builds the page in each of `modes` (with `plugins`), serves each and runs `tests` on them; the outcomes. The builds are removed after. */
async function buildAndRun(dir: string, name: string, engine: Engine, tests: readonly Mutant['test'][], modes: readonly BuildMode[], plugins: readonly Plugin[]): Promise<Outcome[]> {
  const sites: string[] = [];
  const served: Served[] = [];
  const urls: Partial<Record<BuildMode, string>> = {};
  try {
    for (const mode of modes) {
      const site = join(dir, `${name}-${mode}`);
      sites.push(site);
      try {
        await buildPage(site, mode, plugins);
      } catch (err) {
        throw new ToolError(`${name}: the ${mode} build failed: ${err instanceof Error ? err.message : String(err)}`, 2);
      }
      const s = await serveDir(site);
      served.push(s);
      urls[mode] = s.url;
    }
    return await runTests(urls, engine, tests, dir);
  } finally {
    for (const s of served) await s.close();
    for (const site of sites) {
      // Retries: on Windows a scanner may still hold a file of the build (EBUSY, EPERM).
      rmSync(site, { recursive: true, force: true, maxRetries: 5 });
      rmSync(`${site}.modules.json`, { force: true });
    }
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
    // The baseline: every mode the mutants use, unmutated, each mutant's test on its own build's page.
    const builds = MODES.filter((mode) => mutants.some((m) => buildOf(m) === mode));
    const base = await buildAndRun(dir, 'baseline', engine, mutants.map((m) => m.test), builds, []);
    const failing = mutants.map((m) => outcomeOf(base, m.test)).filter((o) => o.status !== 'passed');
    const baseline = failing.length === 0 ? 'passed' : 'failed';
    emit(args.json, { kind: 'baseline', engine, builds, result: baseline, tests: new Set(mutants.map((m) => m.test.title)).size, failing: failing.map((o) => ({ title: o.title, failure: o.failure })), ms: Math.round(performance.now() - t0) }, `baseline (${engine}; ${builds.join(' and ')}): ${baseline}${failing.map((o) => `\n  failing: ${o.title}: ${o.failure}`).join('')}`);
    if (failing.length > 0) return 1;
    let survived = 0;
    for (const m of mutants) {
      const t1 = performance.now();
      const build = buildOf(m);
      const o = outcomeOf(await buildAndRun(dir, m.id, engine, [m.test], [build], [mutantPlugin(m)]), m.test);
      const result = o.status === 'failed' ? 'killed' : 'survived';
      if (result === 'survived') survived++;
      emit(args.json, { kind: 'mutant', id: m.id, file: m.file, build, breaks: m.breaks, test: m.test, result, reason: o.failure, ms: Math.round(performance.now() - t1) }, `${result.padEnd(8)} ${m.id.padEnd(16)} ${m.breaks} (${build === 'production' ? 'production: ' : ''}${m.test.file}${result === 'killed' ? `: ${o.failure}` : ''})`);
    }
    emit(args.json, { kind: 'summary', ok: survived === 0, mutants: mutants.length, killed: mutants.length - survived, survived }, `${mutants.length - survived} of ${mutants.length} mutants killed${survived > 0 ? `, ${survived} survived` : ''}`);
    return survived === 0 ? 0 : 1;
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

runTool(import.meta.url, main);
