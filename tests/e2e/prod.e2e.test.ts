// The production build (requirement R24's labels and the fist, at the user's
// request: "Add a counter of monsters killed", show a clear "out of ammo"
// signal, and "a melee attack (use a fist, moving during a strike)"), as a
// player gets it: `vite build`, no dev tools, so no window.__glyph and no
// lockstep clock though the URL asks for both (?agent=1&lockstep=1), and
// main.ts's own rAF loop running the ticks from Start, as in play and in
// tests/e2e/frame-loop.e2e.test.ts. 1280x720 CSS px at dpr 1, real keys.
// Every wait is on the page's DOM (page.waitForFunction, polled on its
// animation frames), never a sleep; the frame is read as copy as text gives it
// to the player: Shift+C, whose clipboard write the init script records, and,
// for the fist's blow, the page's copy event on every animation frame, which
// gives the same text Shift+C writes.
// - Start: KILLS 0 at the view's bottom left, and no signal.
// - The dead card (R22, at the user's request): the top line, HP 100 AR 0
//   AM 50 W1 K---, at the view's top left, 4 px in and 4 px down; idle from
//   Start on the pumped loop, the death on tick 683 opens You died, HP 0 AR 0
//   AM 50 W1 K---, and stops the frames; Space and Escape do nothing; Enter
//   plays again at once, HP 100 AR 0 AM 50 W1 K--- and KILLS 0.
// - Shift+I: the IMMORTAL label (so the player, who dies at idle on tick 683,
//   lives through the refill's wait).
// - Space held: LOW AMMO / 2 needs 5, then OUT OF AMMO / +5 in 5s / 3 fist at
//   the bottom left, stacked over the counter (left-aligned with it, 4 px
//   above it: the map has the bottom right), the status line saying each once;
//   released, the countdown falls a second at a time to 1s, and the refill's 5
//   rounds turn the box to LOW AMMO in place: never hidden, nothing more said.
// - 3: the fist (the rifle's frame before it shows no knuckles), its knuckles
//   centred one row below its footprint's top; Space held: its blow raises
//   them to the top, seen on a frame read through the copy event (blowUntil);
//   the box still LOW AMMO, and no page error (the check after every test
//   makes sure of it too).
// - The key legend strip names 3 fist beside 1/2 weapon.
// The control is tools/e2e-mutants.ts's labels-dev-only mutant, built for
// production: ui/status.ts mounted only behind __DEV_TOOLS__, so every
// preview e2e file passes it, and here no counter shows.
//
// Immortal mode's stats (requirement R22's immortal mode, at the user's
// request: "in immortal mode the alternative stats should be shown with number
// of hits taken and health going negative accordingly", "where the indicator of
// immortal mode is shown"), in production too. The loop's ticks follow wall
// time, so the tick Shift+I lands on is unknown, and the box shows once a
// frame, after all of that frame's ticks: its first reading may already count
// a hit (the toggle on a hit's tick, or a frame of 2 or 3 ticks holding one).
// So this test asserts relations, never values (the exact ones are lockstep's,
// tests/e2e/immortal.e2e.test.ts):
// - Shift+I: the box shows IMMORTAL over its stats, HITS n over HP n, a plain
//   element (neither aria-hidden nor live), "Immortal mode on", the stats laid
//   out in a box of their own below IMMORTAL's line. Its first
//   reading (n0, hp0) is the baseline, whatever it reads: the health at the
//   switch-on, in (0, 100], is hp0 plus what the n0 hits took, 4 to 8 each
//   (a shell, a gunner's shot, a spit; the start has no armor, and no pickup
//   is in reach at idle), so hp0 + 4 n0 <= 100 and hp0 + 8 n0 > 0.
// - Every later write, until the hits have passed n0 and grown once more (a
//   frame can carry up to 3 ticks, a tick more than one hit, so no exact n is
//   waited for), reads more hits and less health: each took 4 to 8 health a
//   hit since the write before it, and so since the baseline.
// - Shift+I again: the box hidden, its stats cleared, "Immortal mode off".
// - No page error and no CSP violation.
// Its control is tools/e2e-mutants.ts's stats-dev-only mutant, built for
// production: the stats appended to the box only behind __DEV_TOOLS__, which
// every preview e2e file passes, and here the box has no stats.
//
// The keyboard's two turn and strafe rates (R22's keyboard stand-ins, at the
// user's request: "Turn and strafe should be done slower to be able to aim to
// the monsters far away, adding shift should allow to do it faster"), in
// production too, and exactly: the page's animation frames are pumped
// (page.ts openProduction({ pump: true })), so its own frame(), pace() and
// keyboard tick run one 60 Hz tick a frame. Start, its primed frame, 5 idle
// frames, the keys down, 30 frames, the keys up, 1 frame, then Shift+C: the
// copied frame is a Node twin's (the page's level, seed 0, the canvas's
// backing-store size) stepped through those 36 ticks at the keys' rate, and
// never the twin's at the other rate:
// - ArrowLeft: the slow profile (sim/input.ts keyTurnBam), the other rate
//   KEY_TURN_BAM_PER_TICK;
// - ShiftLeft+ArrowLeft: KEY_TURN_BAM_PER_TICK, the other the slow profile;
// - D: KEY_STRAFE_SLOW of a walk a tick, the other a walk;
// - ShiftRight+D: a walk a tick, the other KEY_STRAFE_SLOW of one.
// 37 frames a page, fewer than the pacing measures its period over
// (PACE_MEASURE_MS), so the degrade latch never sees one. No agent hook, no
// page error, no CSP violation. Its control is tools/e2e-mutants.ts's
// fast-prod mutant, built for production: Shift's level set by a keydown
// only behind __DEV_TOOLS__, which every preview e2e file passes, and here
// the Shift cases' frames are the slow twin's.
//
// The map in the view's lower-right corner (at the user's request, before
// Stage 2: "in the right lower corner a map of the warfield should be shown.
// It should rotate and move along with the player moving, so the player stays
// at the center."), in production, on the pumped frame loop too: after Start,
// its primed frame and 5 idle frames, every pixel of the map's square
// (core/render/map-plate.ts mapRect on the canvas's grid: 106x29 at s 2 on
// this 1280x701 stage, so 8 rows by 16 columns from column 90, row 21) on
// screen (page.ts rgbAt) is the CPU mirror of a Node twin's frame with its
// map at the canvas's backing-store size (page.ts mirrorRgb), and nothing of
// the page is painted over the square. Then ArrowLeft held 30 frames: on
// every frame the square is the twin's, stepped through the slow profile, and
// the arrowhead's box (page.ts arrowheadBox) the same device pixels, while the
// plate turns; a twin that never turned differs. No agent hook, no page
// error, and no CSP violation but WebKit's screenshot allowance (page.ts
// rgbAt). Its control is tools/e2e-mutants.ts's map-prod mutant, built for
// production: main.ts uploads the plate only behind __DEV_TOOLS__, which
// every preview e2e file passes, and here the square shows no map.
//
// The doors on the wall (origin R7 and R1's door frames, at the user's request
// before Stage 2: "I cannot find the door that the key opens. The doors should
// be clearly distinguishable on the wall. It should be also distinguishable on
// the map."), in production, on the pumped frame loop too: after Start and its
// primed frame, the route to the mech-room door by real keys, one 60 Hz tick a
// frame (W held east along the lit room; ShiftLeft+ArrowRight a quarter turn
// south at KEY_TURN_BAM_PER_TICK a tick; W held south out of the lit room and
// across the corridor, to 0.86 cells from the door: within USE_REACH, both
// posts in view). There the door is framed in a Node twin's frame at the
// canvas's backing-store size (its `=` sign, a post either side), and the
// door's region (its door cells' rectangle, a cell wider: page.ts cellsRect)
// and the map's square on screen are the CPU mirror of the twin's frame with
// its map, every pixel. E, then the 16 frames its leaf takes to rise: on every
// frame both are the twin's, the leaf leaving the view from the floor up
// while both posts keep their cells; a twin that never pressed E differs.
// The frames stay under the pacing's measuring period plus the degrade
// window, so the degrade latch never judges a window and every frame is a
// tick at the full range. No agent hook, no page error, and no CSP violation
// but WebKit's screenshot allowance. Its control: a production build without
// the Session's drawDoors call fails the compare.
//
// An opened door never closes (origin R24, at the user's request: "The door
// once opened by a player should never close"), in production, on the pumped
// frame loop too: the same route to the mech-room door by real keys, where the
// door's region on screen is the twin's mirror on the frame before E (its
// shut look); then E and 200 frames from it, its own the first (404 frames in
// all, still under the pacing's measuring period plus the degrade window):
// the door's region still differs from its shut look and is the CPU mirror of
// the Node twin's frame, whose door is open at its full travel, its leaf out
// of the view. No agent hook, no page error, and no CSP violation but WebKit's
// screenshot allowance. This is production evidence: the rule's own checks
// are on the preview page (tests/e2e/fire-use.e2e.test.ts), where the agent's
// clock reads the sim.
//
// The BOOM balloon (R9, at the user's request: "Design explosive weapon, when
// thrown it explodes when hits the floor, and then it draws a baloon saying
// BOOM, and all creatures are wiped in a reasonable distance"), in production,
// on the pumped frame loop too: after Start and its primed frame, 4 and Space
// by real keys, one tick a frame, then 39 frames more to the burst, in the
// bomb's 40th tick of flight. On the burst's frame the balloon's region (its
// cells in the Node twin's overlay at the canvas's backing-store size, a cell
// wider: page.ts cellsRect) on screen is the CPU mirror of the twin's frame,
// every pixel, its orange word and white edges among them, and a twin that
// never threw differs there; the strip names 4 bomb. No agent hook, no page
// error, and no CSP violation but WebKit's screenshot allowance. The
// balloon's pass is page-only (render/boom-look.ts, beside the door look):
// this is the production page drawing it.

import { describe, expect, it } from 'vitest';
import { ROLE, TEXEL_BYTES } from '../../src/core/cells/buffer.ts';
import { Role } from '../../src/core/cells/roles.ts';
import { createSession } from '../../src/core/dev-formats.ts';
import { DIALOG_TEXT } from '../../src/core/input/dialog.ts';
import { IMMORTAL_LABEL, immortalMessage } from '../../src/core/input/immortal.ts';
import { killsText, lineText } from '../../src/core/input/status.ts';
import { BOOM_FG } from '../../src/core/render/boom-look.ts';
import { PaletteRow } from '../../src/core/render/gpu-layout.ts';
import { MAP_ROWS_MIN } from '../../src/core/render/map-plate.ts';
import type { Session, SimSummary } from '../../src/core/session.ts';
import { keyTurnBam, type TickIntent } from '../../src/core/sim/input.ts';
import { DEGRADE_WINDOW_MS, DOOR_SPEED, DT_MS, GUNNER_DAMAGE, KEY_STRAFE_SLOW, LAUNCHER_AMMO, PACE_MEASURE_MS, PLAYER_MAX_HEALTH, PLAYER_START_AMMO, REFILL_AMMO, REFILL_TICKS, SPAWNER_DAMAGE, SPIT_DAMAGE, TICK_HZ } from '../../src/core/tuning.ts';
import { DIALOG_ID } from '../../src/web/ui/dialog.ts';
import { IMMORTAL_ID, IMMORTAL_STATS_ID, IMMORTAL_STATUS_ID } from '../../src/web/ui/immortal.ts';
import { AMMO_ID, AMMO_STATUS_ID, HEALTH_ID, KILLS_ID } from '../../src/web/ui/status.ts';
import { e2eTimeout } from '../../tools/lib/e2e-timeout.ts';
import { idle, intent } from './keys.ts';
import { expectStatsLaidOut } from './labels.ts';
import { blackOut, cellsRect, ENGINE, expectArrowhead, expectMirrored, framesPass, LEVEL, lineBox, lowestRow, mapSquare, mirrorRgb, paletteRgb, postsOf, PUMP_POLL_MS, rgbDiff, sessionDoorCells, uiOver, useBrowser, type ProductionGame } from './page.ts';
import { SHOT_FG } from '../../src/core/typeset/shots.ts';
import { pieceOn } from './weapon-art.ts';

/** The signal's lines, as the player reads them: low, and out with a gun in hand, `s` whole seconds to the refill. */
const LOW_TEXT = `LOW AMMO\n2 needs ${LAUNCHER_AMMO}`;
const outText = (s: number): string => `OUT OF AMMO\n+${REFILL_AMMO} in ${s}s\n3 fist`;
/** What its status line says, once each in a dry spell: the low, and the spell's first out. */
const SAYS_LOW = `Low ammo: 2 needs ${LAUNCHER_AMMO}.`;
const SAYS_OUT = `Out of ammo. ${REFILL_AMMO} more in ${REFILL_TICKS / TICK_HZ} seconds; 3 is the fist; kills drop ammo.`;
/** The countdown's seconds, REFILL_TICKS / TICK_HZ down to 1. */
const SECONDS = Array.from({ length: REFILL_TICKS / TICK_HZ }, (_, i) => REFILL_TICKS / TICK_HZ - i);
/** The fist's knuckles as the frame text shows them: its art's top row at every size (art/weapons/fist.ts). */
const KNUCKLES = '(_)(_)(_)(_)';
/** Each wait: polled on the page's animation frames, bounded for a loaded machine (the drain and the refill's wait take about 5 s each). */
const WAIT = Object.freeze({ timeout: 30_000, polling: 'raf' as const });

/** What the signal showed, each change in order (its text, or null while hidden), and the texts its status line was given. */
interface SignalLog {
  readonly shown: (string | null)[];
  readonly said: string[];
}

declare global {
  interface Window {
    __prodSignal?: SignalLog;
    /** The texts the IMMORTAL label's stats were given, in order, one a write ('' for the clear at the switch-off). */
    __prodStats?: string[];
    /** The frame text blowUntil read last. */
    __prodBlow?: string;
  }
}

/** Starts logging the signal's changes: one MutationObserver over the signal (its text and hidden attribute), one over its status line. */
function watchSignal(p: ProductionGame): Promise<void> {
  return p.page.evaluate(
    ({ ammo, status }) => {
      const signal = document.getElementById(ammo);
      const line = document.getElementById(status);
      if (signal === null || line === null) throw new Error(`no #${ammo} or #${status}`);
      const log: SignalLog = { shown: [], said: [] };
      Object.defineProperty(window, '__prodSignal', { value: log });
      let last = signal.hidden ? null : signal.textContent;
      new MutationObserver(() => {
        const now = signal.hidden ? null : signal.textContent;
        if (now !== last) log.shown.push((last = now));
      }).observe(signal, { attributes: true, attributeFilter: ['hidden'], childList: true, characterData: true, subtree: true });
      new MutationObserver((records) => {
        for (const r of records) if (r.type === 'childList' && r.addedNodes.length > 0) log.said.push([...r.addedNodes].map((n) => n.textContent ?? '').join(''));
      }).observe(line, { childList: true, characterData: true, subtree: true });
    },
    { ammo: AMMO_ID, status: AMMO_STATUS_ID },
  );
}

/** The signal's log so far. */
async function signalLog(p: ProductionGame): Promise<SignalLog> {
  const log = await p.page.evaluate(() => window.__prodSignal ?? null);
  if (log === null) throw new Error('watchSignal() first');
  return log;
}

/** Runs `wait`, a page.waitForFunction with WAIT's options; on its timeout, fails naming `what` and what the signal showed. */
async function until(p: ProductionGame, what: string, wait: (o: typeof WAIT) => Promise<unknown>): Promise<void> {
  try {
    await wait(WAIT);
  } catch (err) {
    const log = await p.page.evaluate(() => window.__prodSignal ?? null);
    throw new Error(`${what}: not within ${WAIT.timeout} ms (${err instanceof Error ? (err.message.split('\n')[0] ?? '') : String(err)}); the signal showed ${JSON.stringify(log?.shown ?? null)}`);
  }
}

/** Element `id`'s text, the corner of #view its box's centre is in, and whether #view holds its box; null when it is missing or hidden. */
function placed(p: ProductionGame, id: string): Promise<{ text: string; corner: string; inside: boolean } | null> {
  return p.page.evaluate((id) => {
    const e = document.getElementById(id);
    const r = e?.getClientRects()[0];
    const v = document.getElementById('view')?.getBoundingClientRect();
    if (e === null || e.hidden || r === undefined || v === undefined) return null;
    const x = (r.left + r.right) / 2;
    const y = (r.top + r.bottom) / 2;
    return {
      text: e.textContent ?? '',
      corner: `${y > (v.top + v.bottom) / 2 ? 'bottom' : 'top'} ${x < (v.left + v.right) / 2 ? 'left' : 'right'}`,
      inside: r.left >= v.left && r.right <= v.right && r.top >= v.top && r.bottom <= v.bottom,
    };
  }, id);
}

/** Shift+C: the frame on screen as copy as text writes it (one line a grid row), once the write is in. */
async function copied(p: ProductionGame): Promise<string> {
  const n = (await p.writes()).length;
  await p.press('Shift+KeyC');
  await p.page.waitForFunction((n) => (window.__e2e?.writes.length ?? 0) > n, n, WAIT);
  return (await p.writes()).at(-1) ?? '';
}

/** A frame text's grid, and the rows that show the fist's knuckles centred under the aim (columns (cols − 12) >> 1 on). */
function knuckles(text: string): { readonly cols: number; readonly rows: number; readonly at: readonly number[] } {
  const lines = text.split('\n');
  const cols = lines[0]?.length ?? 0;
  const c = (cols - KNUCKLES.length) >> 1;
  return { cols, rows: lines.length, at: lines.flatMap((line, r) => (line.slice(c, c + KNUCKLES.length) === KNUCKLES ? [r] : [])) };
}

/** Copies the frame, a frame of the page's apart, until `want` holds for the rows its knuckles show on; that copy. For a pose that stays, as the fist's at rest: a pose of the blow passes in a few frames (blowUntil). */
async function copyUntil(p: ProductionGame, want: (at: readonly number[]) => boolean, what: string): Promise<string> {
  const t0 = performance.now();
  for (;;) {
    const text = await copied(p);
    const { at } = knuckles(text);
    if (want(at)) return text;
    if (performance.now() - t0 > WAIT.timeout) throw new Error(`${what}: not within ${WAIT.timeout} ms; the last frame's knuckles on rows [${at.join(', ')}]:\n${text}`);
    await framesPass(p, 1, 0);
  }
}

/**
 * Reads the frame on screen on every animation frame, as copy as text gives it, until its knuckles show on row `top`
 * alone; fails naming `what` and the knuckles of the last frame read. Each read dispatches the page's own copy event
 * with a DataTransfer of the test's, into which ui/copy.ts puts the text Shift+C writes. So every frame presented is
 * read, the blow's top among them: each pose of the blow lasts more than MAX_TICKS_PER_FRAME ticks of its
 * FIST_PERIOD_TICKS (typeset/weapon.ts), so a frame of every strike shows it. copyUntil cannot promise that: on a
 * slow page its copies, each a Shift+C's round trips and a frame after the one before, come about ten of the page's
 * frames apart, 10, 20 or 30 ticks at 1, 2 or 3 ticks a frame, and can meet the 20-tick blow at the same one or two
 * phases off its top every time (CI run 47351632553: no copy in 30 s had the knuckles at the top, and the last had
 * them on row 22, at rest).
 */
async function blowUntil(p: ProductionGame, top: number, what: string): Promise<void> {
  try {
    await p.page.waitForFunction(
      ({ top, glyphs }) => {
        const data = new DataTransfer();
        document.dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }));
        const text = data.getData('text/plain');
        window.__prodBlow = text;
        // knuckles(text).at, in the page.
        const lines = text.split('\n');
        const c = ((lines[0]?.length ?? 0) - glyphs.length) >> 1;
        const at = lines.flatMap((line, r) => (line.slice(c, c + glyphs.length) === glyphs ? [r] : []));
        return at.length === 1 && at[0] === top;
      },
      { top, glyphs: KNUCKLES },
      WAIT,
    );
  } catch (err) {
    const text = await p.page.evaluate(() => window.__prodBlow ?? '');
    throw new Error(`${what}: not within ${WAIT.timeout} ms (${err instanceof Error ? (err.message.split('\n')[0] ?? '') : String(err)}); the last frame's knuckles on rows [${knuckles(text).at.join(', ')}]:\n${text}`);
  }
}

/** The IMMORTAL label's stats as the player reads them: the hits since the switch-on, then the would-be health, below 0 too. */
const STATS = /^HITS (\d+)\nHP (-?\d+)$/;
/** What a hit takes from the would-be health with no armor: a spawner's shell the least, a spit the most. */
const HIT_MIN = Math.min(SPAWNER_DAMAGE, GUNNER_DAMAGE, SPIT_DAMAGE);
const HIT_MAX = Math.max(SPAWNER_DAMAGE, GUNNER_DAMAGE, SPIT_DAMAGE);

/** A stats text's hits and health. */
function reading(text: string): readonly [number, number] {
  const m = STATS.exec(text);
  if (m === null) throw new Error(`not HITS n over HP n: ${JSON.stringify(text)}`);
  return [Number(m[1]), Number(m[2])];
}

/** Starts logging the texts the IMMORTAL label's stats are given: a MutationObserver over #glyph-immortal-stats, which must sit inside the box. */
function watchStats(p: ProductionGame): Promise<void> {
  return p.page.evaluate(
    ({ label, stats }) => {
      const box = document.getElementById(label);
      const s = document.getElementById(stats);
      if (box === null || s === null || !box.contains(s)) throw new Error(`no #${stats} inside #${label}: the box has no stats`);
      const said: string[] = [];
      Object.defineProperty(window, '__prodStats', { value: said });
      new MutationObserver((records) => {
        for (const r of records) if (r.type === 'childList') said.push([...r.addedNodes].map((n) => n.textContent ?? '').join(''));
      }).observe(s, { childList: true, characterData: true, subtree: true });
    },
    { label: IMMORTAL_ID, stats: IMMORTAL_STATS_ID },
  );
}

/** The box now, in one read: hidden or not, its text, its attributes for a screen reader, the status line's text, and the stats' log. */
function immortalBox(p: ProductionGame): Promise<{ hidden: boolean; text: string; plain: (string | null)[]; status: string; said: string[] }> {
  return p.page.evaluate(
    ({ label, status }) => {
      const e = document.getElementById(label);
      if (e === null) throw new Error(`no #${label}`);
      return {
        hidden: e.hidden === true,
        text: e.textContent ?? '',
        plain: ['aria-hidden', 'role', 'aria-live'].map((a) => e.getAttribute(a)),
        status: document.getElementById(status)?.textContent ?? '',
        said: window.__prodStats?.slice() ?? [],
      };
    },
    { label: IMMORTAL_ID, status: IMMORTAL_STATUS_ID },
  );
}

/** Waits until the stats read more than `n` hits (polled on the page's animation frames); the first such reading. */
async function hitsPass(p: ProductionGame, n: number): Promise<readonly [number, number]> {
  try {
    await p.page.waitForFunction(
      (n) =>
        (window.__prodStats ?? []).some((t) => {
          const m = /^HITS (\d+)\n/.exec(t);
          return m !== null && Number(m[1]) > n;
        }),
      n,
      WAIT,
    );
  } catch (err) {
    const said = await p.page.evaluate(() => window.__prodStats ?? null);
    throw new Error(`the stats' hits passing ${n}: not within ${WAIT.timeout} ms (${err instanceof Error ? (err.message.split('\n')[0] ?? '') : String(err)}); the stats said ${JSON.stringify(said)}`);
  }
  const said = (await immortalBox(p)).said.filter((t) => t !== '').map(reading);
  const r = said.find(([hits]) => hits > n);
  if (r === undefined) throw new Error(`no reading past ${n} hits in ${JSON.stringify(said)}`);
  return r;
}

/** The pumped frames after Start's primed one: idle ones, the ones the keys are held through, and one after their release. */
const PUMP = Object.freeze({ idle: 5, held: 30, after: 1 });
/** The tick the idle player dies on, on typesetter-test at seed 0. */
const DEATH_TICK = 683;
/** A pumped page's waits: polled on an interval (page.ts PUMP_POLL_MS), never on its animation frames, which only the pump runs. */
const PUMP_WAIT = Object.freeze({ timeout: 30_000, polling: PUMP_POLL_MS });

/** A pumped hold: its keys (Playwright key names, pressed in order, released in reverse) and the intent of its nth held tick at its rate and at the other one. */
interface PumpCase {
  readonly keys: readonly string[];
  readonly at: (n: number) => TickIntent;
  readonly other: (n: number) => TickIntent;
}
const slowLeft = (n: number): TickIntent => intent({ turnBam: -keyTurnBam(n, false) });
const fullLeft = (n: number): TickIntent => intent({ turnBam: -keyTurnBam(n, true) });
const PUMP_CASES: readonly PumpCase[] = [
  { keys: ['ArrowLeft'], at: slowLeft, other: fullLeft },
  { keys: ['ShiftLeft', 'ArrowLeft'], at: fullLeft, other: slowLeft },
  { keys: ['KeyD'], at: () => intent({ strafe: KEY_STRAFE_SLOW }), other: () => intent({ strafe: 1 }) },
  { keys: ['ShiftRight', 'KeyD'], at: () => intent({ strafe: 1 }), other: () => intent({ strafe: KEY_STRAFE_SLOW }) },
];

/** The frame text a Node Session on the page's level, seed 0 and stage size shows after the pumped ticks: the idle ones, `held` for each held tick, then the one after. */
function twinText(size: { readonly devW: number; readonly devH: number }, held: (n: number) => TickIntent): string {
  const t = createSession({ level: LEVEL, seed: 0, layout: size });
  t.step([...idle(PUMP.idle), ...Array.from({ length: PUMP.held }, (_, i) => held(i + 1)), ...idle(PUMP.after)], { render: 'every' });
  return t.frame('text');
}

/** Shift+C on a pumped page: the frame on screen as copy as text writes it, once the write is in (no animation frame runs meanwhile). */
async function pumpedCopy(p: ProductionGame): Promise<string> {
  const n = (await p.writes()).length;
  await p.press('Shift+KeyC');
  await p.page.waitForFunction((n) => (window.__e2e?.writes.length ?? 0) > n, n, PUMP_WAIT);
  return (await p.writes()).at(-1) ?? '';
}

/**
 * The pumped route to the mech-room door by real keys, in frames of one tick: W held east along the lit room to the
 * door's column; ShiftLeft+ArrowRight a quarter turn south (45 ticks of KEY_TURN_BAM_PER_TICK, 19 BAM short of
 * BAM_TURN / 4); W held south out of the lit room by its exit and across the corridor, to 0.86 cells from the door
 * (within USE_REACH, both posts in view). Then E and the frames the leaf takes to rise (its travel, 32/16 cell, at
 * DOOR_SPEED a tick).
 */
const DOOR_ROUTE = Object.freeze({ east: 50, turn: 45, south: 108, opening: 16 });
const WALK = intent({ move: 1 });

/** The mech-room door's mover, at its first cell (7, 16). */
const mechDoor = (s: SimSummary): { phase: string; travel: number } => {
  const m = s.movers.find((x) => x.kind === 'door' && x.at[0] === 7 && x.at[1] === 16);
  return { phase: m?.phase ?? '-', travel: m?.travel ?? NaN };
};
/** The mech-room door's full travel (its mover's span). */
const mechSpan = (s: SimSummary): number => s.movers.find((x) => x.kind === 'door' && x.at[0] === 7 && x.at[1] === 16)?.span ?? NaN;

/** The pumped frames from E at the mech-room door, its own first, after which the door is still open (origin R24: an opened door never closes). */
const STAYS_OPEN_FRAMES = 200;

/**
 * Plays a pumped production page from its start dialog to the mech-room door by real keys: Enter, Start's primed
 * frame, then DOOR_ROUTE's holds, one tick a frame. Node twin `t` steps through every tick the keys give; those ticks,
 * in order.
 */
async function toMechDoor(p: ProductionGame, t: Session): Promise<TickIntent[]> {
  await p.press('Enter');
  await p.page.waitForFunction(
    (id) => {
      const d = document.getElementById(id);
      return d !== null && getComputedStyle(d).display === 'none';
    },
    DIALOG_ID,
    PUMP_WAIT,
  );
  expect(await p.pump(1), "Start's primed frame").toEqual({ ran: 1, frames: 1 });
  const route: TickIntent[] = [];
  /** Holds `keys` (pressed in order, released in reverse) through `n` pumped frames, one tick each; the twin steps `at(i)` for the ith. */
  const hold = async (keys: readonly string[], n: number, at: (i: number) => TickIntent): Promise<void> => {
    for (const k of keys) await p.down(k);
    expect((await p.pump(n)).ran, `${keys.join('+')} held ${n} frames`).toBe(n);
    for (const k of [...keys].reverse()) await p.up(k);
    const ticks = Array.from({ length: n }, (_, i) => at(i + 1));
    t.step(ticks, { render: 'every' });
    route.push(...ticks);
  };
  await hold(['KeyW'], DOOR_ROUTE.east, () => WALK);
  await hold(['ShiftLeft', 'ArrowRight'], DOOR_ROUTE.turn, (n) => intent({ turnBam: keyTurnBam(n, true) }));
  await hold(['KeyW'], DOOR_ROUTE.south, () => WALK);
  return route;
}

describe('the production build: no dev tools, its own rAF loop', () => {
  const browser = useBrowser();

  it("Start: KILLS 0 at the bottom left, no signal; Shift+I, then Space held: LOW AMMO, then OUT OF AMMO counting down to the refill's LOW AMMO; 3, then Space: the fist drawn, striking, no page error; the strip names 3 fist", async () => {
    const p = await browser.openProduction();
    expect(await p.page.evaluate(() => window.__glyph === undefined), 'no agent hook, though the URL asks for one').toBe(true);

    await p.press('Enter');
    await until(p, 'Enter: the start dialog closes', (o) =>
      p.page.waitForFunction(
        (id) => {
          const d = document.getElementById(id);
          return d !== null && getComputedStyle(d).display === 'none';
        },
        DIALOG_ID,
        o,
      ),
    );
    expect(await placed(p, KILLS_ID), 'the kill counter').toEqual({ text: 'KILLS 0', corner: 'bottom left', inside: true });
    expect(await placed(p, AMMO_ID), 'no signal at the starting rounds').toBeNull();

    await p.press('Shift+KeyI');
    await until(p, 'Shift+I: the IMMORTAL label', (o) =>
      p.page.waitForFunction(
        ({ id, label }) => {
          const e = document.getElementById(id);
          return e !== null && !e.hidden && (e.textContent ?? '').split('\n')[0] === label;
        },
        { id: IMMORTAL_ID, label: IMMORTAL_LABEL },
        o,
      ),
    );

    // The drain, with Space held to the last round; then the refill's wait.
    await watchSignal(p);
    await p.down('Space');
    const out = outText(SECONDS[0] ?? 0);
    await until(p, 'Space held: OUT OF AMMO', (o) => p.page.waitForFunction((out) => window.__prodSignal?.shown.includes(out) === true, out, o));
    await p.up('Space');
    expect(await placed(p, AMMO_ID), 'the signal').toMatchObject({ corner: 'bottom left', inside: true });
    const [kills, signal] = await p.page.evaluate(
      (ids) =>
        ids.map((id) => {
          const r = document.getElementById(id)?.getBoundingClientRect();
          return r === undefined ? null : { left: r.left, top: r.top, bottom: r.bottom };
        }),
      [KILLS_ID, AMMO_ID],
    );
    if (kills == null || signal == null) throw new Error('no box for the counter or the signal');
    expect({ over: signal.bottom <= kills.top - 2, left: Math.abs(signal.left - kills.left) < 0.5 }, `the signal ${JSON.stringify(signal)} over the counter ${JSON.stringify(kills)}, at least 2 px from it, left-aligned with it`).toEqual({ over: true, left: true });
    await until(p, "the refill's LOW AMMO", (o) =>
      p.page.waitForFunction(
        ({ out, low }) => {
          const s = window.__prodSignal?.shown ?? [];
          return s.at(-1) === low && s.includes(out);
        },
        { out, low: LOW_TEXT },
        o,
      ),
    );
    const log = await signalLog(p);
    expect(log.shown, "LOW AMMO, OUT OF AMMO counting down a second at a time, the refill's LOW AMMO: never hidden").toEqual([LOW_TEXT, ...SECONDS.map(outText), LOW_TEXT]);
    expect(log.said, 'the status line: the low, then the first out, once each').toEqual([SAYS_LOW, SAYS_OUT]);

    // The fist.
    const rifle = knuckles(await copied(p));
    expect(rifle.at, 'the rifle in hand: no knuckles').toEqual([]);
    const top = rifle.rows - pieceOn(rifle, 3).p.h;
    await p.press('Digit3');
    const rest = knuckles(await copyUntil(p, (at) => at.length > 0, '3: the fist'));
    expect(rest.at, "3: the fist at rest, its knuckles one row below its footprint's top").toEqual([top + 1]);
    await p.down('Space');
    await blowUntil(p, top, "Space held: the blow, the knuckles at the footprint's top");
    await p.up('Space');
    expect(await placed(p, AMMO_ID), 'the signal after the strike').toMatchObject({ text: LOW_TEXT });
    expect(p.pageErrors(), 'no page error').toEqual([]);

    const strip = await p.page.evaluate(() =>
      [...document.querySelectorAll('#legend li[data-group="player"]')].map((li) => ({ text: li.textContent ?? '', keys: [...li.querySelectorAll('kbd')].map((k) => k.textContent ?? '') })),
    );
    expect(strip.find((i) => i.text.endsWith(' fist')), 'the strip: 3 fist').toEqual({ text: '3 fist', keys: ['3'] });
    expect(strip.find((i) => i.text.endsWith(' weapon')), 'the strip: 1/2 weapon').toEqual({ text: '1/2 weapon', keys: ['1', '2'] });
  }, e2eTimeout(120_000));

  it("Shift+I: IMMORTAL over its stats, HITS n over HP n, the first reading the baseline whatever it reads; every later one more hits and 4 to 8 less health a hit since; Shift+I again hides the box, clears its stats and says so; no page error, no CSP violation", async () => {
    const p = await browser.openProduction();
    expect(await p.page.evaluate(() => window.__glyph === undefined), 'no agent hook, though the URL asks for one').toBe(true);
    await p.press('Enter');
    await until(p, 'Enter: the start dialog closes', (o) =>
      p.page.waitForFunction(
        (id) => {
          const d = document.getElementById(id);
          return d !== null && getComputedStyle(d).display === 'none';
        },
        DIALOG_ID,
        o,
      ),
    );
    // Before the toggle, so its first write is seen.
    await watchStats(p);
    expect(await immortalBox(p), 'mortal: the box hidden, its stats empty').toMatchObject({ hidden: true, text: `${IMMORTAL_LABEL}\n`, said: [] });

    await p.press('Shift+KeyI');
    await until(p, 'Shift+I: the IMMORTAL label', (o) =>
      p.page.waitForFunction(
        ({ id, label }) => {
          const e = document.getElementById(id);
          return e !== null && !e.hidden && (e.textContent ?? '').split('\n')[0] === label;
        },
        { id: IMMORTAL_ID, label: IMMORTAL_LABEL },
        o,
      ),
    );
    // show() writes the stats before it shows the box, in one call: they are there once the box is.
    const on = await immortalBox(p);
    expect(on.said.length, 'the stats written as the box shows').toBeGreaterThan(0);
    expect({ text: on.text, plain: on.plain, status: on.status }, 'IMMORTAL over the stats last written, a plain element, the status line saying so').toEqual({
      text: `${IMMORTAL_LABEL}\n${on.said.at(-1) ?? ''}`,
      plain: [null, null, null],
      status: immortalMessage(true),
    });
    // Laid out, not only in the page: a box of their own inside the label's, below IMMORTAL's line.
    await expectStatsLaidOut(p.page, 'on');
    const [n0, hp0] = reading(on.said[0] ?? '');
    // The switch-on health, in (0, 100], is hp0 plus what the n0 hits took, HIT_MIN to HIT_MAX each.
    expect(hp0 + HIT_MIN * n0, `the baseline HITS ${n0} / HP ${hp0}: a switch-on health at most 100`).toBeLessThanOrEqual(PLAYER_MAX_HEALTH);
    expect(hp0 + HIT_MAX * n0, `the baseline HITS ${n0} / HP ${hp0}: a switch-on health above 0`).toBeGreaterThan(0);

    const [n1] = await hitsPass(p, n0);
    await hitsPass(p, n1);
    const shown = await immortalBox(p);
    expect(shown.text, 'the box shows the stats last written').toBe(`${IMMORTAL_LABEL}\n${shown.said.at(-1) ?? ''}`);
    const log = shown.said.map(reading);
    expect(log.length, 'the baseline and two growths at least').toBeGreaterThanOrEqual(3);
    for (let i = 1; i < log.length; i++) {
      const [pn, php] = log[i - 1] ?? [0, 0];
      const [n, hp] = log[i] ?? [0, 0];
      const step = { hits: n - pn, taken: php - hp };
      expect(step.hits > 0 && HIT_MIN * step.hits <= step.taken && step.taken <= HIT_MAX * step.hits, `write ${i}, HITS ${n} / HP ${hp} after HITS ${pn} / HP ${php}: more hits, ${HIT_MIN} to ${HIT_MAX} health each`).toBe(true);
      expect(HIT_MIN * (n - n0) <= hp0 - hp && hp0 - hp <= HIT_MAX * (n - n0), `write ${i}, HITS ${n} / HP ${hp} against the baseline HITS ${n0} / HP ${hp0}`).toBe(true);
    }

    await p.press('Shift+KeyI');
    await until(p, 'Shift+I again: the box hidden, and the status line says so', (o) =>
      p.page.waitForFunction(
        ({ id, status, off }) => document.getElementById(id)?.hidden === true && document.getElementById(status)?.textContent === off,
        { id: IMMORTAL_ID, status: IMMORTAL_STATUS_ID, off: immortalMessage(false) },
        o,
      ),
    );
    const off = await immortalBox(p);
    expect({ text: off.text, cleared: off.said.at(-1) }, 'off: the stats cleared, IMMORTAL alone in the hidden box').toEqual({ text: `${IMMORTAL_LABEL}\n`, cleared: '' });
    expect(off.said.slice(0, -1).every((t) => STATS.test(t)), 'every write while on was HITS n over HP n').toBe(true);
    expect(p.pageErrors(), 'no page error').toEqual([]);
    expect(await p.csp(), 'no CSP violation').toEqual([]);
  }, e2eTimeout(120_000));

  it("the production build's own frame loop, pumped one 60 Hz tick a frame: ArrowLeft, ShiftLeft+ArrowLeft, D and ShiftRight+D held 30 frames, each copied frame the Node twin's at its rate, never the other rate's; no agent hook, no page error, no CSP violation", async () => {
    for (const c of PUMP_CASES) {
      const name = c.keys.join('+');
      const p = await browser.openProduction({ pump: true });
      expect(await p.page.evaluate(() => window.__glyph === undefined), `${name}: no agent hook, though the URL asks for one`).toBe(true);
      // The stage the page solved its layout for: the canvas's backing store (CSS px are device px at dpr 1).
      const size = await p.page.evaluate(() => {
        const canvas = document.querySelector('#stage canvas');
        if (!(canvas instanceof HTMLCanvasElement)) throw new Error('no canvas');
        return { devW: canvas.width, devH: canvas.height };
      });
      await p.press('Enter');
      await p.page.waitForFunction(
        (id) => {
          const d = document.getElementById(id);
          return d !== null && getComputedStyle(d).display === 'none';
        },
        DIALOG_ID,
        PUMP_WAIT,
      );
      // One callback a frame: frame()'s own request, which every frame makes again for the next.
      expect(await p.pump(1), `${name}: Start's primed frame`).toEqual({ ran: 1, frames: 1 });
      expect((await p.pump(PUMP.idle)).ran, `${name}: the idle frames`).toBe(PUMP.idle);
      for (const k of c.keys) await p.down(k);
      expect((await p.pump(PUMP.held)).ran, `${name}: the frames the keys are held through`).toBe(PUMP.held);
      for (const k of [...c.keys].reverse()) await p.up(k);
      const last = await p.pump(PUMP.after);
      expect(last.ran, `${name}: the frame after the release`).toBe(PUMP.after);
      expect(last.frames, `${name}: fewer frames than the pacing measures its period over, so the degrade latch never sees one`).toBeLessThan(PACE_MEASURE_MS / DT_MS);
      const text = await pumpedCopy(p);
      // Soft: every case runs, and a failure names each case that fails.
      expect.soft(text, `${name}: the copied frame is the twin's at the keys' rate`).toBe(twinText(size, c.at));
      expect.soft(text, `${name}: and not the twin's at the other rate`).not.toBe(twinText(size, c.other));
      expect(p.pageErrors(), `${name}: no page error`).toEqual([]);
      expect(await p.csp(), `${name}: no CSP violation`).toEqual([]);
    }
  }, e2eTimeout(120_000));

  it("the production build draws the map: after Start its square is the CPU mirror of a Node twin's frame at the canvas's backing-store size; ArrowLeft held 30 pumped frames, every frame the twin's as the plate turns, the arrowhead's pixels staying; no agent hook, no page error, no CSP violation but WebKit's screenshot allowance", async () => {
    const p = await browser.openProduction({ pump: true });
    expect(await p.page.evaluate(() => window.__glyph === undefined), 'no agent hook, though the URL asks for one').toBe(true);
    // The stage the page solved its layout for: the canvas's backing store (CSS px are device px at dpr 1).
    const size = await p.page.evaluate(() => {
      const canvas = document.querySelector('#stage canvas');
      if (!(canvas instanceof HTMLCanvasElement)) throw new Error('no canvas');
      return { devW: canvas.width, devH: canvas.height };
    });
    const t = createSession({ level: LEVEL, seed: 0, layout: size });
    const rect = { ...t.map.rect };
    expect(rect.h, 'a map on this grid').toBeGreaterThanOrEqual(MAP_ROWS_MIN);
    const sq = mapSquare(t.layout, rect);
    await p.press('Enter');
    await p.page.waitForFunction(
      (id) => {
        const d = document.getElementById(id);
        return d !== null && getComputedStyle(d).display === 'none';
      },
      DIALOG_ID,
      PUMP_WAIT,
    );
    expect(await uiOver(p.page, sq), 'nothing of the page over the square').toEqual([]);
    expect(await p.pump(1), "Start's primed frame").toEqual({ ran: 1, frames: 1 });
    expect((await p.pump(PUMP.idle)).ran, 'the idle frames').toBe(PUMP.idle);
    t.step(idle(PUMP.idle), { render: 'every' });
    /** The square on screen against the twin's mirror, every pixel. */
    const look = async (what: string): Promise<Uint8Array> => {
      const screen = await p.rgbAt(sq.x, sq.y, sq.w, sq.h);
      const d = rgbDiff(screen, mirrorRgb(t, sq), sq);
      expect(d.differ, `${what}: every pixel of the square is the twin's mirror (screen against mirror): ${d.examples.join('; ')}`).toBe(0);
      return screen;
    };
    const first = await look(`tick ${PUMP.idle}`);
    const head = expectArrowhead(first, t.layout, rect, `tick ${PUMP.idle}`);
    const plate = t.map.plate.px.slice(0, t.map.plate.size ** 2);
    await p.down('ArrowLeft');
    let last = first;
    for (let n = 1; n <= PUMP.held; n++) {
      expect((await p.pump(1)).ran, `held frame ${n}`).toBe(1);
      t.step(slowLeft(n), { render: 'every' });
      last = await look(`held frame ${n}`);
      const box = expectArrowhead(last, t.layout, rect, `held frame ${n}`);
      expect(box.every((v, i) => v === head[i]), `held frame ${n}: the arrowhead's box, the same device pixels`).toBe(true);
    }
    await p.up('ArrowLeft');
    // The screen is the twin's on every frame, and the twin's plate turned: most of its lit pixels moved (the creatures' dots alone move a few).
    const lit = plate.reduce((n, v) => (v !== 0 ? n + 1 : n), 0);
    const moved = t.map.plate.px.subarray(0, plate.length).reduce((n, v, i) => (v !== plate[i] ? n + 1 : n), 0);
    expect(moved, `the plate turned: a quarter of its ${lit} lit pixels or more changed`).toBeGreaterThanOrEqual(lit / 4);
    // The control: a twin that never turned.
    const still = createSession({ level: LEVEL, seed: 0, layout: size });
    still.step(idle(PUMP.idle + PUMP.held), { render: 'every' });
    expect(rgbDiff(last, mirrorRgb(still, sq), sq).differ, 'the control: a twin that never turned differs').toBeGreaterThan(0);
    expect(p.pageErrors(), 'no page error').toEqual([]);
    const shots = 1 + PUMP.held;
    expect(await p.csp(), "no CSP violation but WebKit's screenshot allowance, one a screenshot (page.ts rgbAt)").toEqual(ENGINE === 'webkit' ? Array.from({ length: shots }, () => ({ directive: 'style-src-elem', blocked: 'inline', sample: '' })) : []);
  }, e2eTimeout(120_000));

  it("the production build draws the doors: the route to the mech-room door by real keys on the pumped frame loop, the door framed; its region and the map's square on screen the CPU mirror of a Node twin's frame with its map at the canvas's backing-store size; E opens it, every frame the twin's as the leaf rises out of the view and both posts stay; a twin that never pressed E differs; no agent hook, no page error, no CSP violation but WebKit's screenshot allowance", async () => {
    const p = await browser.openProduction({ pump: true });
    expect(await p.page.evaluate(() => window.__glyph === undefined), 'no agent hook, though the URL asks for one').toBe(true);
    // The stage the page solved its layout for: the canvas's backing store (CSS px are device px at dpr 1).
    const size = await p.page.evaluate(() => {
      const canvas = document.querySelector('#stage canvas');
      if (!(canvas instanceof HTMLCanvasElement)) throw new Error('no canvas');
      return { devW: canvas.width, devH: canvas.height };
    });
    const t = createSession({ level: LEVEL, seed: 0, layout: size });
    // Every tick the keys give, in order, for the twin and the control's twin.
    const route = await toMechDoor(p, t);

    // At the door, shut and framed in the twin's frame: its sign and a post either side.
    expect(mechDoor(t.state()), 'at the door: shut').toEqual({ phase: 'rest', travel: 0 });
    const cells = sessionDoorCells(t);
    const posts = postsOf(cells);
    expect({ sign: cells.filter((x) => x.ch === '=').length >= 40, left: posts.left.length > 0, right: posts.right.length > 0 }, "at the door: 40 = cells or more, and both posts, in the twin's frame").toEqual({ sign: true, left: true, right: true });
    const region = cellsRect(t.layout, cells);
    const square = mapSquare(t.layout, t.map.rect);
    let shots = 0;
    /** The door's region and the map's square on screen against the twin's mirror with its map, every pixel; the region's screenshot. */
    const look = async (what: string): Promise<Uint8Array> => {
      const screen = await expectMirrored(p, t, region, `${what}: the door's region`);
      const map = await expectMirrored(p, t, square, `${what}: the map's square`);
      shots += 2;
      expect(rgbDiff(map, blackOut(mirrorRgb(t, square, PaletteRow.color, { map: false }), square, await lineBox(p.page)), square).differ, `${what}, the control: the mirror without the map differs in the map's square`).toBeGreaterThan(0);
      return screen;
    };
    await look('at the door, shut');

    // E, then the frames the leaf takes to rise: on every frame the screen is the twin's.
    await p.press('KeyE');
    let last: Uint8Array = new Uint8Array(0);
    const bottoms: number[] = [];
    for (let n = 1; n <= DOOR_ROUTE.opening; n++) {
      expect((await p.pump(1)).ran, `opening frame ${n}`).toBe(1);
      t.step(n === 1 ? intent({ use: 1 }) : idle(1), { render: 'every' });
      if (n === 1) expect(mechDoor(t.state()), "E's tick: the door opens, by DOOR_SPEED").toEqual({ phase: 'active', travel: DOOR_SPEED });
      last = await look(`opening frame ${n}`);
      const now = sessionDoorCells(t);
      expect(postsOf(now), `opening frame ${n}: both posts keep their cells`).toEqual(posts);
      bottoms.push(lowestRow(now, '='));
    }
    expect(
      bottoms.every((r, i) => i === 0 || r <= (bottoms[i - 1] ?? -1)) && bottoms.at(-1) === -1,
      `the leaf's lowest row never falls, and the leaf has left the view (by frame: ${bottoms.join(', ')})`,
    ).toBe(true);
    // The control: a twin that never pressed E.
    const shut = createSession({ level: LEVEL, seed: 0, layout: size });
    shut.step([...route, ...idle(DOOR_ROUTE.opening)], { render: 'every' });
    expect(rgbDiff(last, blackOut(mirrorRgb(shut, region), region, await lineBox(p.page)), region).differ, 'the control: a twin that never pressed E differs').toBeGreaterThan(0);
    const frames = 1 + DOOR_ROUTE.east + DOOR_ROUTE.turn + DOOR_ROUTE.south + DOOR_ROUTE.opening;
    expect(frames, "fewer frames than the pacing's measuring period and the degrade window take, so the latch never judges one").toBeLessThan((PACE_MEASURE_MS + DEGRADE_WINDOW_MS) / DT_MS);
    expect(p.pageErrors(), 'no page error').toEqual([]);
    expect(await p.csp(), "no CSP violation but WebKit's screenshot allowance, one a screenshot (page.ts rgbAt)").toEqual(ENGINE === 'webkit' ? Array.from({ length: shots }, () => ({ directive: 'style-src-elem', blocked: 'inline', sample: '' })) : []);
  }, e2eTimeout(120_000));

  it("the production build keeps an opened door open: the route to the mech-room door by real keys on the pumped frame loop, then E; 200 frames from E the door's region on screen still differs from its shut look, the frame before E, and is the CPU mirror of a Node twin's frame, its door open; no agent hook, no page error, no CSP violation but WebKit's screenshot allowance", async () => {
    const p = await browser.openProduction({ pump: true });
    expect(await p.page.evaluate(() => window.__glyph === undefined), 'no agent hook, though the URL asks for one').toBe(true);
    // The stage the page solved its layout for: the canvas's backing store (CSS px are device px at dpr 1).
    const size = await p.page.evaluate(() => {
      const canvas = document.querySelector('#stage canvas');
      if (!(canvas instanceof HTMLCanvasElement)) throw new Error('no canvas');
      return { devW: canvas.width, devH: canvas.height };
    });
    const t = createSession({ level: LEVEL, seed: 0, layout: size });
    await toMechDoor(p, t);
    expect(mechDoor(t.state()), 'at the door: shut').toEqual({ phase: 'rest', travel: 0 });
    const region = cellsRect(t.layout, sessionDoorCells(t));
    // Its shut look: the frame before E, on screen the twin's.
    const shut = await expectMirrored(p, t, region, "the frame before E: the door's region");
    const shutLine = await lineBox(p.page);

    // E, its own frame first, then the rest of the frames, one tick each.
    await p.press('KeyE');
    expect((await p.pump(STAYS_OPEN_FRAMES)).ran, `E's frame and ${STAYS_OPEN_FRAMES - 1} more`).toBe(STAYS_OPEN_FRAMES);
    t.step([intent({ use: 1 }), ...idle(STAYS_OPEN_FRAMES - 1)], { render: 'every' });
    expect(mechDoor(t.state()), `${STAYS_OPEN_FRAMES} frames from E: the twin's door open at its full travel`).toEqual({ phase: 'open', travel: mechSpan(t.state()) });
    const open = await expectMirrored(p, t, region, `${STAYS_OPEN_FRAMES} frames from E: the door's region`);
    expect(lowestRow(sessionDoorCells(t), '='), `${STAYS_OPEN_FRAMES} frames from E: in the twin's frame, which the screen shows, the door's leaf out of the view`).toBe(-1);
    // Each look blacked out where the other's top line was too, so only pixels both screenshots hold of the canvas count.
    expect(rgbDiff(blackOut(open, region, shutLine), blackOut(shut, region, await lineBox(p.page)), region).differ, `${STAYS_OPEN_FRAMES} frames from E: the door's region still differs from its shut look`).toBeGreaterThan(0);
    const frames = 1 + DOOR_ROUTE.east + DOOR_ROUTE.turn + DOOR_ROUTE.south + STAYS_OPEN_FRAMES;
    expect(frames, "fewer frames than the pacing's measuring period and the degrade window take, so the latch never judges one").toBeLessThan((PACE_MEASURE_MS + DEGRADE_WINDOW_MS) / DT_MS);
    expect(p.pageErrors(), 'no page error').toEqual([]);
    expect(await p.csp(), "no CSP violation but WebKit's screenshot allowance, one a screenshot (page.ts rgbAt)").toEqual(ENGINE === 'webkit' ? Array.from({ length: 2 }, () => ({ directive: 'style-src-elem', blocked: 'inline', sample: '' })) : []);
  }, e2eTimeout(120_000));
  // The dead card (R22, at the user's request: the player dies and the card says so), as a player meets it: idle from
  // Start, without Shift+I, on the pumped frame loop (a 60 Hz tick a frame), so the idle death on tick 683 comes in 683
  // frames of the page's time rather than 11.4 s of the clock.
  it("the production build's dead card: HP 100 AR 0 AM 50 W1 K--- at the view's top left, 4 px in and 4 px down, behind the start dialog; idle from Start, the death opens You died over its frame, focused, with HP 0 AR 0 AM 50 W1 K---, and no frame runs; Space and Escape do nothing; Enter plays again at once: HP 100 AR 0 AM 50 W1 K---, KILLS 0, the frames running; no agent hook, no page error, no CSP violation", async () => {
    const p = await browser.openProduction({ pump: true });
    expect(await p.page.evaluate(() => window.__glyph === undefined), 'no agent hook, though the URL asks for one').toBe(true);
    const hp = (): Promise<{ text: string; left: number; top: number } | null> =>
      p.page.evaluate((id) => {
        const e = document.getElementById(id);
        const r = e?.getBoundingClientRect();
        const v = document.getElementById('view')?.getBoundingClientRect();
        return e === null || r === undefined || v === undefined ? null : { text: e.textContent ?? '', left: Math.round(r.left - v.left), top: Math.round(r.top - v.top) };
      }, HEALTH_ID);
    const card = (): Promise<{ shown: boolean; title: string; line: string; prompt: string; button: string; focused: boolean }> =>
      p.page.evaluate((id) => {
        const d = document.getElementById(id);
        const q = (sel: string): string => d?.querySelector(sel)?.textContent ?? '';
        return { shown: d !== null && getComputedStyle(d).display !== 'none', title: q('h2'), line: q('#glyph-dialog-text'), prompt: q('#glyph-dialog-prompt'), button: q('button'), focused: d?.querySelector('button') === document.activeElement };
      }, DIALOG_ID);
    expect(await hp(), "behind the start dialog: the view's top left, 4 px in and 4 px down").toEqual({ text: lineText(PLAYER_MAX_HEALTH, 0, PLAYER_START_AMMO, 1, 0), left: 4, top: 4 });
    await p.press('Enter');
    await p.page.waitForFunction(
      (id) => {
        const d = document.getElementById(id);
        return d !== null && getComputedStyle(d).display === 'none';
      },
      DIALOG_ID,
      PUMP_WAIT,
    );
    expect(await p.pump(1), "Start's primed frame").toEqual({ ran: 1, frames: 1 });
    await p.pump(DEATH_TICK + 30);
    const t = DIALOG_TEXT.dead;
    expect(await card(), 'the death opens the dead card, its button focused').toEqual({ shown: true, title: t.title, line: t.intro.join(''), prompt: t.prompt, button: t.button, focused: true });
    expect((await hp())?.text, 'the health ran out').toBe(lineText(0, 0, PLAYER_START_AMMO, 1, 0));
    expect((await p.pump(5)).ran, 'paused: no frame runs behind the card').toBe(0);
    await p.press('Space');
    await p.press('Escape');
    expect((await card()).shown, 'Space and Escape do nothing').toBe(true);
    await p.press('Enter');
    expect((await card()).shown, 'Enter plays again at once').toBe(false);
    expect(await hp(), 'a new game').toEqual({ text: lineText(PLAYER_MAX_HEALTH, 0, PLAYER_START_AMMO, 1, 0), left: 4, top: 4 });
    expect(await placed(p, KILLS_ID)).toMatchObject({ text: killsText(0), corner: 'bottom left' });
    expect((await p.pump(5)).ran, 'the frames run again').toBe(5);
    expect(p.pageErrors(), 'no page error').toEqual([]);
    expect(await p.csp(), 'no CSP violation').toEqual([]);
  }, e2eTimeout(120_000));

  it("the production build draws the BOOM balloon: 4 and Space by real keys on the pumped frame loop, the bomb thrown on the second tick; on the burst's frame its region on screen is the CPU mirror of a Node twin's frame at the canvas's backing-store size, its orange word and white edges there, and a twin that never threw differs; the strip names 4 bomb; no agent hook, no page error, no CSP violation but WebKit's screenshot allowance", async () => {
    const p = await browser.openProduction({ pump: true });
    expect(await p.page.evaluate(() => window.__glyph === undefined), 'no agent hook, though the URL asks for one').toBe(true);
    const size = await p.page.evaluate(() => {
      const canvas = document.querySelector('#stage canvas');
      if (!(canvas instanceof HTMLCanvasElement)) throw new Error('no canvas');
      return { devW: canvas.width, devH: canvas.height };
    });
    const t = createSession({ level: LEVEL, seed: 0, layout: size });
    await p.press('Enter');
    await p.page.waitForFunction(
      (id) => {
        const d = document.getElementById(id);
        return d !== null && getComputedStyle(d).display === 'none';
      },
      DIALOG_ID,
      PUMP_WAIT,
    );
    expect(await p.pump(1), "Start's primed frame").toEqual({ ran: 1, frames: 1 });
    /** `key` pressed, then one pumped frame of one tick; the twin steps `x`. */
    const tick = async (key: string, x: TickIntent): Promise<void> => {
      await p.press(key);
      expect((await p.pump(1)).ran, `${key}: one frame`).toBe(1);
      t.step(x, { render: 'every' });
    };
    await tick('Digit4', intent({ weapon: 4 }));
    await tick('Space', intent({ fire: 1 }));
    expect(t.state().player, "the twin: the throw's tick").toMatchObject({ weapon: 4, shot: 4 });
    // To the burst, in the bomb's 40th tick of flight: 39 frames more, a tick each.
    const toBurst = 39;
    expect((await p.pump(toBurst)).ran, 'to the burst').toBe(toBurst);
    t.step(idle(toBurst), { render: 'every' });
    const ov = t.overlay;
    const cells: { c: number; r: number }[] = [];
    for (let i = 0; i < ov.cols * ov.rows; i++) if (ov.gpu[i * TEXEL_BYTES + ROLE] === Role.boom) cells.push({ c: i % ov.cols, r: Math.floor(i / ov.cols) });
    expect(cells.length, "the twin's balloon on the burst's frame, every cell").toBe(118);
    const region = cellsRect(t.layout, cells);
    const screen = await expectMirrored(p, t, region, "the balloon's region");
    const has = (entry: number): boolean => {
      const [r, g, b] = paletteRgb(entry, PaletteRow.color);
      for (let i = 0; i < screen.length; i += 3) if (screen[i] === r && screen[i + 1] === g && screen[i + 2] === b) return true;
      return false;
    };
    expect([has(BOOM_FG), has(SHOT_FG)], 'the orange word and the white edges on screen').toEqual([true, true]);
    const none = createSession({ level: LEVEL, seed: 0, layout: size });
    none.step(idle(2 + toBurst), { render: 'every' });
    expect(rgbDiff(screen, blackOut(mirrorRgb(none, region), region, await lineBox(p.page)), region).differ, 'the control: a twin that never threw differs there').toBeGreaterThan(0);
    const strip = await p.page.evaluate(() =>
      [...document.querySelectorAll('#legend li[data-group="player"]')].map((li) => ({ text: li.textContent ?? '', keys: [...li.querySelectorAll('kbd')].map((k) => k.textContent ?? '') })),
    );
    expect(strip.find((i) => i.text.endsWith(' bomb')), 'the strip: 4 bomb').toEqual({ text: '4 bomb', keys: ['4'] });
    expect(1 + 2 + toBurst, "fewer frames than the pacing's measuring period and the degrade window take, so the latch never judges one").toBeLessThan((PACE_MEASURE_MS + DEGRADE_WINDOW_MS) / DT_MS);
    expect(p.pageErrors(), 'no page error').toEqual([]);
    expect(await p.csp(), "no CSP violation but WebKit's screenshot allowance, one a screenshot (page.ts rgbAt)").toEqual(ENGINE === 'webkit' ? [{ directive: 'style-src-elem', blocked: 'inline', sample: '' }] : []);
  }, e2eTimeout(120_000));
});
