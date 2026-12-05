// The e2e tests' page: the built preview (tests/e2e/setup.ts serves it) in one
// engine (GLYPH_E2E_ENGINE, set by each e2e Vitest project), driven from Node
// through the playwright library. The page is the real thing: main.ts, the
// bundle and its CSP, with public/_headers' headers.
//
// - useBrowser() launches the engine once per file (Chromium with the software
//   GL flags of the browser project and, unlike it, with LCD text off: see
//   launch()) and open() gives each test its own context and page: 1280x720 CSS
//   px at dpr 1, ?agent=1&lockstep=1 (open({ lockstep: false }): ?agent=1
//   alone, so main.ts's rAF loop runs the ticks, for
//   tests/e2e/frame-loop.e2e.test.ts; open({ mono: true }) adds ?mono=1, a
//   safety option every build honours) and no ?layout=, so the grid is the
//   measured one. (A preset keeps its own grid in any stage:
//   pixel4a-landscape's 2340x1080 device px would leave the weapon's rows past
//   this canvas, which shows only what fits.) open({ cvd: 'p' }) adds ?cvd=p,
//   the protan view (a dev and preview view, core/options.ts; 'd' and 't' the
//   deutan and tritan ones), which the twins take too. open() waits for the
//   Session and #stage[data-layout], and checks the grid fits the canvas.
// - openProduction() opens the production build (tests/e2e/setup.ts serves
//   both) the same way, at ?agent=1&lockstep=1, which it ignores: it has no
//   dev tools, so no window.__glyph and no lockstep clock, and main.ts's own
//   rAF loop runs the ticks from Start, as in play. It waits for the boot on
//   the DOM (the first layout's canvas, the start dialog's focused button);
//   a test reads only the DOM, copy as text (Shift+C's clipboard write, or
//   the page's copy event) and screenshots (rgbAt), with real keys
//   (tests/e2e/prod.e2e.test.ts).
//   openProduction({ pump: true }) adds the frame pump to its init scripts:
//   the page's requestAnimationFrame only queues its callback, and pump(n)
//   runs the queued callbacks n times, each frame 1000/60 ms of the page's
//   time after the one before, so main.ts's own frame(), pace() and keyboard
//   tick run one 60 Hz tick a frame, as a Node twin of those ticks can,
//   exactly. Its waits poll on an interval, never on animation frames, which
//   only the pump runs.
// - Init scripts run before the page's own and are exempt from its CSP: a
//   securitypolicyviolation recorder; a navigator.clipboard.writeText recorder
//   that resolves, or rejects on request (WebKit grants no clipboard
//   permission); and an optional key-eater, capture key listeners on the
//   window, added before the page's, that stop the given codes' keydown,
//   keypress and keyup and prevent their defaults (a focused button's own
//   activation too): a binding broken at the DOM with no rebuild. Its
//   keyup-only form (eatUp) stops a key's keyup alone: the key goes up where
//   the page never sees it, as a Shift keyup lost to the OS or another window
//   (tests/e2e/rates.e2e.test.ts).
// - After each test, every page it opened has logged no CSP violation and no
//   uncaught error, from before its boot on. allowCsp() and allowErrors() take
//   the ones a test planted and checked (the boot controls, and a WebKit
//   screenshot's violation: see rgbAt).
// - It reads only through read(), frameText(), layout() and the Session's
//   getters (overlay, frame('cells'), hurtBorder, map, simHash(),
//   planeHashes()), and the DOM (a Look carries the labels' text over the
//   view, the top line's among them: web/ui/status.ts, at the view's top left
//   in every build), never the Session's mutators; it steps only through the
//   agent's clock.
// - Screenshots (rgbAt, and inkAt over it, on either page): a region of the
//   composited page, the canvas with whatever the page's UI paints over it,
//   decoded in the page to R, G and B per pixel.
// - The map in the view's lower-right corner (core/render/map-plate.ts):
//   map() reads the page's Session.map (its square, its plate's pixels and
//   the room depths it was drawn from); mapSquare() is the square's
//   rectangle on the canvas, mirrorRgb() the CPU mirror of a Session's frame
//   with its map over a rectangle (render/frag-mirror.ts: the twin's map, as
//   the shader draws it, in the palette the page builds for the twin's
//   options, its ?cvd= row included), arrowheadBox() the player's fixed mark
//   with its halo, uiOver() the page's own elements painted over a
//   rectangle, and lineBox() the top line's box among them.
// - The doors on the wall (core/render/door-look.ts, origin R7): doorCells()
//   and sessionDoorCells() list a frame's cells of the door roles (a door, a
//   locked door, a switch, a lift: posts and lintels are door cells too),
//   postsOf() a door's posts among them and lowestRow() its leaf's lowest
//   row, cellsRect() the rectangle on the canvas that holds a list of cells,
//   and expectMirrored() holds a rectangle on screen to the mirror of a
//   Session's frame with its map, every pixel but those under the top line,
//   nothing else of the page over it: the line's box (at the view's top left,
//   over the canvas's top rows) is black in both (blackOut), so a test's
//   control compares the screen it returns with another mirror blacked out
//   in the same box.
// - The aim mark at every step: in 'start' and 'paused' (expectDialog) and after
//   every advance, both cells of the mark hold Role.aim with its glyph, and the
//   frame text shows that glyph wherever the composite gives the mark the cell
//   (cells/buffer.ts overlayWins: every scene actor but a creature body shows
//   through it).
// - The shot after every keyboard tick that fires (the sim's shot report,
//   state().player.shot, which a drop or a pickup taken on that tick cannot
//   hide): the next frame holds it. A rifle shot's trace starts at the muzzle
//   cell (cols >> 1, the drawn art's top row, typeset/weapon.ts muzzleRow) with
//   `'`, shown in the text there, and rises out of it; a launcher shot's streak
//   ends at its shell's `*` (the scene's projectile head wins that cell). Its
//   cost and cooldown are checked, the rounds the tick's takes gave counted. A
//   shot that is not on the advance's last tick (ammo spent with no shot on
//   it), or two shots in one advance, fail the step: every shot's first frame
//   is checked, so a test advances one tick at a time around a shot. A fist's
//   strike on the step's last tick (its strike bit and its fresh
//   FIST_PERIOD_TICKS cooldown) spends no round and draws no trace (none in
//   the frame, unless a shell of the player's is still in flight).
// - twin(): a Node Session on the page's level and seed 0 at the page's layout
//   and with its URL's options, stepped through every tick the page ran (the intents a test gave advance(),
//   and those it wants the keys to give advanceKeys()), one typeset a tick as
//   lockstep steps it: its state, hash and frames are then the page's.

import { readFileSync } from 'node:fs';
import { chromium, webkit, type Browser, type BrowserContext, type Page } from 'playwright';
import { afterAll, afterEach, beforeAll, expect, inject } from 'vitest';
import { overlayWins, type U8 } from '../../src/core/cells/buffer.ts';
import { Role } from '../../src/core/cells/roles.ts';
import { createSession } from '../../src/core/dev-formats.ts';
import { FONT_CELL_H } from '../../src/core/font/glyphs.gen.ts';
import type { DialogState } from '../../src/core/input/dialog.ts';
import type { Layout } from '../../src/core/layout/solve.ts';
import type { CvdKind, RenderOptions } from '../../src/core/options.ts';
import { createShotView } from '../../src/core/render/contracts.ts';
import { createMirrorScratch, shadePixel, type MirrorInput } from '../../src/core/render/frag-mirror.ts';
import { buildAtlas, PAL_W, PaletteRow } from '../../src/core/render/gpu-layout.ts';
import { MAP_PLAYER, MARK_PLAYER, type MapRect } from '../../src/core/render/map-plate.ts';
import { panPxFor } from '../../src/core/render/pixel-map.ts';
import type { Session, SimSummary } from '../../src/core/session.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { AMMO_DROP, AMMO_MAX, AMMO_PICKUP, BOMB_AMMO, BOMB_PERIOD_TICKS, FIST_PERIOD_TICKS, LAUNCHER_AMMO, LAUNCHER_PERIOD_TICKS, RIFLE_AMMO, RIFLE_PERIOD_TICKS } from '../../src/core/tuning.ts';
import { AIM_FG, AIM_FLAGS, AIM_GLYPH_EVEN, AIM_GLYPH_ODD, aimMarkCells } from '../../src/core/typeset/aim.ts';
import { cvdRow, paletteTexture } from '../../src/core/typeset/palette.ts';
import { SHOT_TRACE_GLYPH } from '../../src/core/typeset/shots.ts';
import { muzzleRow } from '../../src/core/typeset/weapon.ts';
import type { AgentRead } from '../../src/web/agent-hook.ts';
import { DIALOG_ID } from '../../src/web/ui/dialog.ts';
import { AMMO_ID, AMMO_STATUS_ID, HEALTH_ID, KILLS_ID } from '../../src/web/ui/status.ts';

export type Engine = 'chromium' | 'webkit';

/** The engine of this Vitest project (vitest.config.ts sets GLYPH_E2E_ENGINE). */
export const ENGINE: Engine = (() => {
  const e = process.env['GLYPH_E2E_ENGINE'];
  if (e !== 'chromium' && e !== 'webkit') throw new Error(`GLYPH_E2E_ENGINE must be chromium or webkit, not ${String(e)}`);
  return e;
})();

/** The page's level (main.ts loads only this one, at seed 0). */
export const LEVEL = readFileSync(new URL('../../levels/typesetter-test.txt', import.meta.url), 'utf8');

/** The CSS viewport, at dpr 1 (CSS px are device px, so a screenshot's pixels are the canvas's). */
export const VIEWPORT = Object.freeze({ width: 1280, height: 720 });

/** A pixel counts as ink above this in any channel; every palette entry is far above it (the darkest is 23,46,43), black is 0. */
const INK_MIN = 20;

/** One CSP violation the page logged (the init script's recorder). */
export interface CspEntry {
  readonly directive: string;
  readonly blocked: string;
  readonly sample: string;
}

/** What the frame pump has run (openProduction({ pump: true })): the callbacks of its last pump(n), and its frames in all. */
export interface Pumped {
  readonly ran: number;
  readonly frames: number;
}

interface E2eHooks {
  readonly csp: CspEntry[];
  /** Every navigator.clipboard.writeText text, in order. */
  readonly writes: string[];
  /** The frame pump, when the page has it: runs the queued animation frames n times, a frame 1000/60 ms of the page's time after the one before. */
  readonly pump?: (n: number) => Pumped;
}

declare global {
  interface Window {
    __e2e?: E2eHooks;
  }
}

export interface OpenOptions {
  /** KeyboardEvent.code values the key-eater stops before the page sees any of their events. */
  readonly eat?: readonly string[];
  /**
   * KeyboardEvent.code values whose keyup alone the key-eater stops (and its default): the key released where the page
   * never saw it, as a keyup lost to the OS or another window is. Its keydown still reaches the page.
   */
  readonly eatUp?: readonly string[];
  /** What navigator.clipboard.writeText does after recording the text (default: resolve). */
  readonly clipboard?: 'resolve' | 'reject';
  /**
   * ?lockstep=1 (default true): the agent's clock runs every tick. False: main.ts's own rAF loop runs them from Start, as in
   * play, and advance() runs nothing (a blur or a hidden page then pauses, as in play).
   */
  readonly lockstep?: boolean;
  /** ?mono=1 (a safety option, honoured in every build): the page draws in the mono palette row. The twins take it too. */
  readonly mono?: boolean;
  /**
   * ?cvd=p, d or t (a debug view the preview build reads, core/options.ts): the page draws in palette row 3, the colour
   * row under a protan, deutan or tritan simulation. The twins take it too.
   */
  readonly cvd?: CvdKind;
}

interface InitArgs {
  readonly eat: readonly string[];
  readonly eatUp: readonly string[];
  readonly clipboard: 'resolve' | 'reject';
  /** The frame pump in place of the page's animation frames. */
  readonly pump: boolean;
}

/** Runs in the page before its scripts (context.addInitScript): the recorders, the key-eater and the frame pump. Self-contained. */
function initPage(a: InitArgs): void {
  // The frame pump: requestAnimationFrame only queues, and pump(n) runs the queue n times. Each frame runs the callbacks
  // queued before it (a callback's own request waits for the next frame), on the time of its frame.
  const queue = new Map<number, FrameRequestCallback>();
  let lastId = 0;
  let frames = 0;
  let t0 = -1;
  const pump = (n: number): Pumped => {
    if (t0 < 0) t0 = performance.now();
    let ran = 0;
    for (let i = 0; i < n; i++) {
      frames++;
      const t = t0 + (frames * 1000) / 60;
      const due = [...queue.values()];
      queue.clear();
      for (const cb of due) {
        cb(t);
        ran++;
      }
    }
    return { ran, frames };
  };
  const hooks: E2eHooks = a.pump ? { csp: [], writes: [], pump } : { csp: [], writes: [] };
  Object.defineProperty(window, '__e2e', { value: hooks });
  if (a.pump) {
    Object.defineProperty(window, 'requestAnimationFrame', {
      configurable: true,
      writable: true,
      value: (cb: FrameRequestCallback): number => {
        lastId++;
        queue.set(lastId, cb);
        return lastId;
      },
    });
    Object.defineProperty(window, 'cancelAnimationFrame', {
      configurable: true,
      writable: true,
      value: (id: number): void => {
        queue.delete(id);
      },
    });
  }
  document.addEventListener(
    'securitypolicyviolation',
    (e) => {
      hooks.csp.push({ directive: e.violatedDirective, blocked: e.blockedURI, sample: e.sample });
    },
    true,
  );
  const writeText = (text: string): Promise<void> => {
    hooks.writes.push(String(text));
    return a.clipboard === 'reject' ? Promise.reject(new DOMException('rejected by the e2e recorder', 'NotAllowedError')) : Promise.resolve();
  };
  const clip = (navigator as { clipboard?: Clipboard }).clipboard;
  if (clip === undefined) Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  else Object.defineProperty(clip, 'writeText', { configurable: true, value: writeText });
  if (a.eat.length > 0) {
    // The key's every event, and its default (a focused button's own Enter and Space activation): it never happened.
    const eat = (e: KeyboardEvent): void => {
      if (!a.eat.includes(e.code)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    for (const type of ['keydown', 'keypress', 'keyup'] as const) window.addEventListener(type, eat, true);
  }
  if (a.eatUp.length > 0) {
    // Only the keyup, and its default: the key went up where the page never saw it.
    window.addEventListener(
      'keyup',
      (e) => {
        if (!a.eatUp.includes(e.code)) return;
        e.preventDefault();
        e.stopImmediatePropagation();
      },
      true,
    );
  }
}

/** One texel: glyph (ASCII − 0x20), fg, role and flags. */
export interface Texel {
  readonly glyph: number;
  readonly fg: number;
  readonly role: number;
  readonly flags: number;
}

/**
 * The page's labels over the 3D view (src/web/ui/status.ts): the kill counter's text (#glyph-kills), the out-of-ammo
 * signal's while it shows (#glyph-ammo; null while hidden), and its status line's (#glyph-ammo-status).
 */
export interface Labels {
  readonly kills: string;
  readonly ammo: string | null;
  readonly status: string;
}

/** The labels' ids, handed to the page. */
const LABEL_IDS = Object.freeze({ kills: KILLS_ID, ammo: AMMO_ID, status: AMMO_STATUS_ID });

/** One look at the page's current frame, in one round trip: read(), the overlay and scene texels, the copy text, the labels and the top line. */
export interface Look {
  readonly read: AgentRead;
  readonly cols: number;
  readonly rows: number;
  /** The scene's row stride, cols + 2 (a spare column each side: cells/buffer.ts cellIndex). */
  readonly stride: number;
  readonly viewRow0: number;
  readonly overlay: Uint8Array;
  readonly scene: Uint8Array;
  /** The scene's entity plane, one id per cell (stride as the scene's; 0: none): which actor claimed the cell. */
  readonly entity: Uint16Array;
  readonly text: string;
  /** Session.hurtBorder: the frame border shows a player hit (main.ts sets the renderer's border from it on every upload). */
  readonly hurtBorder: boolean;
  /** The labels over the view, as this frame's upload left them. */
  readonly labels: Labels;
  /**
   * The top line (web/ui/status.ts, core/input/status.ts lineText: HP n AR n AM n Wn K123, the health never below 0,
   * each key's number while it is held, else `-`), as this frame's upload left it: written on the upload of the frame
   * whose tick changed one of its numbers. Null when the page mounts none.
   */
  readonly line: string | null;
}

/** A Look as the page hands it over: its planes' bytes in base64 (an array of numbers crosses the protocol about ten times slower). */
type LookWire = Omit<Look, 'overlay' | 'scene' | 'entity'> & { readonly overlay: string; readonly scene: string; readonly entity: string };

interface LookData {
  readonly ran: number;
  readonly look: LookWire;
}

/** In the page: optionally advances the clock, then takes a Look. Self-contained (it is serialized into the page). */
function lookInPage(step: { readonly ticks: number; readonly intent: TickIntent | 'keys' | null; readonly ids: typeof LABEL_IDS; readonly line: string }): LookData {
  const g = window.__glyph;
  if (g === undefined) throw new Error('no window.__glyph');
  const ran = step.intent === null ? 0 : g.clock.advance(step.ticks, step.intent);
  const s = g.session;
  if (s === null) throw new Error('no Session');
  const f = s.frame('cells');
  const label = (id: string): HTMLElement => {
    const e = document.getElementById(id);
    if (e === null) throw new Error(`no #${id}`);
    return e;
  };
  const b64 = (a: ArrayBufferView): string => {
    const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
    let t = '';
    for (let i = 0; i < u.length; i += 0x2000) t += String.fromCharCode(...u.subarray(i, i + 0x2000));
    return btoa(t);
  };
  const signal = label(step.ids.ammo);
  return {
    ran,
    look: {
      read: g.read(),
      cols: s.overlay.cols,
      rows: s.overlay.rows,
      stride: f.meta.stride,
      viewRow0: f.meta.viewRow0,
      overlay: b64(s.overlay.gpu),
      scene: b64(f.gpu),
      entity: b64(f.entity),
      text: g.frameText(),
      hurtBorder: s.hurtBorder,
      labels: { kills: label(step.ids.kills).textContent ?? '', ammo: signal.hidden ? null : (signal.textContent ?? ''), status: label(step.ids.status).textContent ?? '' },
      line: document.getElementById(step.line)?.textContent ?? null,
    },
  };
}

/** A plane's bytes from the page's base64, in an ArrayBuffer of their own. */
const bytesOf = (b64: string): Uint8Array => new Uint8Array(Buffer.from(b64, 'base64'));
/** The Look the page handed over, its planes decoded. */
const unwire = (w: LookWire): Look => ({ ...w, overlay: bytesOf(w.overlay), scene: bytesOf(w.scene), entity: new Uint16Array(bytesOf(w.entity).buffer) });

const texel = (gpu: ArrayLike<number>, i: number): Texel => ({ glyph: gpu[i * 4] ?? -1, fg: gpu[i * 4 + 1] ?? -1, role: gpu[i * 4 + 2] ?? -1, flags: gpu[i * 4 + 3] ?? -1 });
/** The overlay texel at column c, row r. */
export const overlayAt = (v: Look, c: number, r: number): Texel => texel(v.overlay, r * v.cols + c);
/** The scene texel at logical column c, row r. */
export const sceneAt = (v: Look, c: number, r: number): Texel => texel(v.scene, r * v.stride + c + 1);
/** The copy text's character at column c, row r, or undefined outside the view band. */
export const charAt = (v: Look, c: number, r: number): string | undefined => v.text.split('\n')[r - v.viewRow0]?.[c];
/** A glyph index's character. */
export const glyphChar = (glyph: number): string => String.fromCharCode(glyph + 0x20);
/** What the composite shows at (c, r) when the overlay texel there has `role`: the overlay's glyph if it wins the cell, else the scene's. */
export function shown(v: Look, c: number, r: number, overlayGlyph: number, role: number): string {
  const s = sceneAt(v, c, r);
  return glyphChar(overlayWins(s.flags, s.role, role) ? overlayGlyph : s.glyph);
}
/** Every overlay cell holding `role`, [column, row]. */
export function cellsOf(v: Look, role: number): [number, number][] {
  const out: [number, number][] = [];
  for (let r = 0; r < v.rows; r++) for (let c = 0; c < v.cols; c++) if (overlayAt(v, c, r).role === role) out.push([c, r]);
  return out;
}
/** The look's sim state (read().state, there once the Session exists). */
export function stateOf(v: Look): SimSummary {
  const s = v.read.state;
  if (s === null) throw new Error('no state: the Session does not exist');
  return s;
}

/** Both cells of the aim mark hold it, and the text shows it wherever it wins the cell. */
export function expectAim(v: Look, where: string): void {
  const glyph = (v.rows & 1) === 1 ? AIM_GLYPH_ODD : AIM_GLYPH_EVEN;
  const cells = aimMarkCells(v.cols, v.rows);
  expect(cells, `${where}: the mark has two cells on a ${v.cols}x${v.rows} grid`).toHaveLength(2);
  for (const [c, r] of cells) {
    expect(overlayAt(v, c, r), `${where}: the aim mark's texel at (${c}, ${r})`).toEqual({ glyph, fg: AIM_FG, role: Role.aim, flags: AIM_FLAGS });
    expect(charAt(v, c, r), `${where}: the text at the aim mark's (${c}, ${r})`).toBe(shown(v, c, r, glyph, Role.aim));
  }
}

/** By weapon id (tuning.ts): its period, and the rounds a shot costs; the fist's strike costs none, the bomb's throw BOMB_AMMO. */
const PERIOD = [0, RIFLE_PERIOD_TICKS, LAUNCHER_PERIOD_TICKS, FIST_PERIOD_TICKS, BOMB_PERIOD_TICKS] as const;
const AMMO = [0, RIFLE_AMMO, LAUNCHER_AMMO, 0, BOMB_AMMO] as const;

/**
 * The ammo after `from` rounds took the pickups and drops taken between two states, in the sim's order
 * (sim/actors.ts takePickups): each ammo pickup of the level's newly taken, AMMO_PICKUP rounds, then each drop gone from
 * the list, AMMO_DROP, each up to AMMO_MAX.
 */
function afterTakes(before: SimSummary, after: SimSummary, from: number): number {
  let ammo = from;
  const was = new Map(before.pickups.map((p) => [p.id, p.taken]));
  const now = new Set(after.pickups.map((p) => p.id));
  for (const p of after.pickups) if (p.kind === 'ammo' && p.from === undefined && p.taken && was.get(p.id) === false) ammo = Math.min(AMMO_MAX, ammo + AMMO_PICKUP);
  for (const p of before.pickups) if (p.from !== undefined && !now.has(p.id)) ammo = Math.min(AMMO_MAX, ammo + AMMO_DROP);
  return ammo;
}

/** The fist struck on the tick `p` is after: its strike bit, and its cooldown fresh (a strike sets PERIOD[3], every live tick lowers it). */
export const struckNow = (p: SimSummary['player']): boolean => p.weapon === 3 && p.struck && p.alive && p.fireCooldown === PERIOD[3];

/** The muzzle row of `weapon` drawn at rest on the look's grid (typeset/weapon.ts muzzleRow): a shot's first frame has no wait. */
export const muzzleOf = (v: Look, weapon: 1 | 2): number => muzzleRow(v.cols, v.rows, { weapon, sinceShot: 0, wait: 0, aim: 1, shots: createShotView(0) });

/**
 * The frame after the tick that fired `weapon`: a rifle trace from the muzzle cell up, `'` in the text there, or a
 * launcher streak ending at its new shell's `*`: the player's nearest shell in flight (any older one flew
 * LAUNCHER_PERIOD_TICKS at least), whose head the scene draws in a cell of its own (the entity plane), where a streak
 * cell of the overlay ends (a streak's end, or an older shell's impact drawn over it: shells fired along one line end
 * in one cell) and the streak runs into it from a cell beside it.
 */
export function expectShot(v: Look, weapon: 1 | 2, where: string): void {
  const m = muzzleOf(v, weapon);
  const mc = v.cols >> 1;
  expect(m, `${where}: the weapon is drawn (a muzzle row inside the grid)`).toBeLessThan(v.rows);
  if (weapon === 1) {
    expect(overlayAt(v, mc, m), `${where}: the trace at the muzzle cell (${mc}, ${m})`).toMatchObject({ glyph: SHOT_TRACE_GLYPH, role: Role.shotTrace });
    expect(charAt(v, mc, m), `${where}: the text at the muzzle cell`).toBe(shown(v, mc, m, SHOT_TRACE_GLYPH, Role.shotTrace));
    const rises = [mc - 1, mc, mc + 1].some((c) => overlayAt(v, c, m - 1).role === Role.shotTrace);
    expect(rises, `${where}: the trace rises out of the muzzle cell`).toBe(true);
    return;
  }
  const s = stateOf(v);
  const p = s.player;
  const shells = s.projectiles.filter((q) => q.fromPlayer && q.bomb !== true);
  expect(shells.length, `${where}: the launcher's shell in flight`).toBeGreaterThan(0);
  const d = (q: (typeof shells)[number]): number => (q.x - p.x) ** 2 + (q.y - p.y) ** 2;
  const shell = shells.reduce((a, b) => (d(b) < d(a) ? b : a));
  const head: [number, number][] = [];
  for (let r = 0; r < v.rows; r++) for (let c = 0; c < v.cols; c++) if (v.entity[r * v.stride + c + 1] === shell.id && sceneAt(v, c, r).role === Role.projectileHead) head.push([c, r]);
  expect(head.length, `${where}: the new shell's head, one cell`).toBe(1);
  const [hc, hr] = head[0] as [number, number];
  const end = overlayAt(v, hc, hr).role;
  const inGrid = (c: number, r: number): boolean => c >= 0 && c < v.cols && r >= 0 && r < v.rows;
  const fed = [-1, 0, 1].some((dr) => [-1, 0, 1].some((dc) => (dc !== 0 || dr !== 0) && inGrid(hc + dc, hr + dr) && overlayAt(v, hc + dc, hr + dr).role === Role.shotTrace));
  expect({ text: charAt(v, hc, hr), end: end === Role.shotTrace || end === Role.shotImpact, fed }, `${where}: the streak ends at the new shell's head (${hc}, ${hr}), its \`*\` shown`).toEqual({ text: '*', end: true, fed: true });
}

/** No shot trace or streak anywhere in the frame (no shot this tick, and none in the last few). */
export function expectNoShot(v: Look, where: string): void {
  expect(cellsOf(v, Role.shotTrace), `${where}: no trace or streak`).toEqual([]);
}

/** JSON's view of a value (as read() hands it over): -0 is 0, undefined fields gone. */
const json = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** The page's frame at a tick, as a twin can give it: the state and sim hash, the frame text, the planes and the overlay texels. */
export interface Capture {
  readonly tick: number;
  readonly layout: Layout | null;
  readonly state: SimSummary | null;
  readonly sim: number;
  readonly text: string;
  readonly planes: unknown;
  readonly overlay: readonly number[];
}

/** In the page: the Capture of the current frame, its overlay's bytes in base64 (as a Look's planes). Self-contained. */
function captureInPage(): Omit<Capture, 'overlay'> & { readonly overlay: string } {
  const g = window.__glyph;
  const s = g?.session;
  if (g === undefined || s === null || s === undefined) throw new Error('no Session');
  const u = s.overlay.gpu;
  let t = '';
  for (let i = 0; i < u.length; i += 0x2000) t += String.fromCharCode(...u.subarray(i, i + 0x2000));
  return { tick: s.tick, layout: g.layout(), state: g.read().state, sim: s.simHash(), text: g.frameText(), planes: s.planeHashes(), overlay: btoa(t) };
}

/** A rectangle of the canvas in device px (CSS px at dpr 1): x and y its top-left pixel, w × h pixels. */
export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** The map's square (core/render/map-plate.ts mapRect: 2h columns by h rows from column c0, row r0) on the layout's grid, in device px. */
export const mapSquare = (L: Layout, r: Readonly<MapRect>): Rect => ({ x: L.marginX + r.c0 * L.cellW, y: L.marginY + r.r0 * L.cellH, w: 2 * r.h * L.cellW, h: r.h * L.cellH });

/**
 * The player's mark on the map, fixed: map-plate.ts stamps MARK_PLAYER upright at the plate's centre (size >> 1, the
 * plate a map row a cell high), placed as every mark is (its top-left the centre less half its size, rounded), in a
 * one-pixel black halo, after every other mark. Its box, the halo included, on the canvas in device px, and the box's
 * ink, one byte a device pixel, row-major: 1 on the mark, 0 on its halo.
 */
export function arrowheadBox(L: Layout, r: Readonly<MapRect>): { readonly box: Rect; readonly ink: Uint8Array } {
  const sq = mapSquare(L, r);
  const c = (FONT_CELL_H * r.h) >> 1;
  const { w, h, ink } = MARK_PLAYER;
  const u0 = Math.round(c - w / 2) - 1;
  const t0 = Math.round(c - h / 2) - 1;
  const box = { x: sq.x + u0 * L.s, y: sq.y + t0 * L.s, w: (w + 2) * L.s, h: (h + 2) * L.s };
  const out = new Uint8Array(box.w * box.h);
  for (let j = 0; j < box.h; j++) {
    for (let i = 0; i < box.w; i++) {
      const u = Math.floor(i / L.s) - 1;
      const t = Math.floor(j / L.s) - 1;
      out[j * box.w + i] = u >= 0 && u < w && t >= 0 && t < h ? (ink[t * w + u] ?? 0) : 0;
    }
  }
  return { box, ink: out };
}

/**
 * On a screenshot `screen` of the map's square (rgbAt over mapSquare(L, r)): the arrowhead's box holds the mark in
 * MAP_PLAYER's colour in palette row `row`, in its black halo, each font px L.s × L.s device px. The box's pixels, R, G
 * and B a pixel, row-major, to hold against another frame's.
 */
export function expectArrowhead(screen: Uint8Array, L: Layout, r: Readonly<MapRect>, what: string, row: number = PaletteRow.color): Uint8Array {
  const sq = mapSquare(L, r);
  const { box, ink } = arrowheadBox(L, r);
  const white = paletteRgb(MAP_PLAYER - 1, row);
  const out = new Uint8Array(box.w * box.h * 3);
  const bad: string[] = [];
  for (let j = 0; j < box.h; j++) {
    for (let i = 0; i < box.w; i++) {
      const o = ((box.y - sq.y + j) * sq.w + box.x - sq.x + i) * 3;
      const px = [screen[o] ?? -1, screen[o + 1] ?? -1, screen[o + 2] ?? -1] as const;
      out.set(px, (j * box.w + i) * 3);
      const want = ink[j * box.w + i] === 1 ? white : ([0, 0, 0] as const);
      if (px[0] !== want[0] || px[1] !== want[1] || px[2] !== want[2]) bad.push(`(${box.x + i}, ${box.y + j}): ${px.join(',')}, not ${want.join(',')}`);
    }
  }
  expect(bad.slice(0, 5), `${what}: the arrowhead at the square's centre, in its halo (${bad.length} pixels off)`).toEqual([]);
  return out;
}

const ATLAS = buildAtlas();
const PALETTE = paletteTexture();

/** The palette textures with a ?cvd= row 3, by view, built once each. */
const CVD_PALETTES = new Map<CvdKind, U8>();

/**
 * The palette texture a preview page draws with for options `o` (web/render-options.ts paletteFor, its dev views
 * read): row 3 the ?cvd= view's simulation, else a copy of the colour row. The e2e twins keep the default threat
 * preset.
 */
function paletteFor(o: Pick<RenderOptions, 'cvd'>): U8 {
  if (o.cvd === null) return PALETTE;
  let p = CVD_PALETTES.get(o.cvd);
  if (p === undefined) {
    p = paletteTexture('default', cvdRow(o.cvd));
    CVD_PALETTES.set(o.cvd, p);
  }
  return p;
}

/**
 * Palette entry `entry`'s colour in palette row `row`, as the shader looks it up (gpu-layout.ts: PAL_W entries a row,
 * RGBA), in the palette the page builds for options `o` (a twin's: its ?cvd= row 3; none, the default palette).
 */
export function paletteRgb(entry: number, row: number = PaletteRow.color, o: Pick<RenderOptions, 'cvd'> = { cvd: null }): readonly [number, number, number] {
  const p = paletteFor(o);
  const i = (row * PAL_W + entry) * 4;
  return [p[i] ?? 0, p[i + 1] ?? 0, p[i + 2] ?? 0];
}

/**
 * The CPU mirror of Session `t`'s current frame (render/frag-mirror.ts, the shader's, line for line) over `r` on its
 * layout's canvas, with its map (t.map.plate) and its frame border as t.hurtBorder says (the page sets both from its
 * Session on every upload), in palette row `row` of the palette the page builds for t's options (its ?cvd= row
 * included): R, G and B for each pixel, row-major (rgbAt's format). `{ map: false }` leaves the map out: a control.
 */
export function mirrorRgb(t: Session, r: Rect, row: number = PaletteRow.color, o: { readonly map?: boolean } = {}): Uint8Array {
  const L = t.layout;
  const cells = t.frame('cells');
  const f: MirrorInput = {
    grid: L,
    devW: L.devW,
    devH: L.devH,
    scene: cells.gpu,
    overlay: t.overlay.gpu,
    atlas: ATLAS,
    palette: paletteFor(t.options),
    paletteRow: row,
    panPx: panPxFor(cells.meta.frac, L.cellW),
    shakeX: 0,
    shakeY: 0,
    border: t.hurtBorder,
    ...(o.map === false ? {} : { map: t.map.plate }),
  };
  const k = createMirrorScratch();
  const px = new Uint8Array(4);
  const out = new Uint8Array(r.w * r.h * 3);
  for (let j = 0; j < r.h; j++) {
    for (let i = 0; i < r.w; i++) {
      shadePixel(f, r.x + i, r.y + j, k, px, 0);
      const o = (j * r.w + i) * 3;
      out[o] = px[0] ?? 0;
      out[o + 1] = px[1] ?? 0;
      out[o + 2] = px[2] ?? 0;
    }
  }
  return out;
}

/** Where two RGB images of rectangle `r` differ: the pixels that do, and the first few named. */
export function rgbDiff(a: Uint8Array, b: Uint8Array, r: Rect): { readonly differ: number; readonly examples: readonly string[] } {
  let differ = 0;
  const examples: string[] = [];
  for (let i = 0; i < r.w * r.h; i++) {
    const o = i * 3;
    if (a[o] === b[o] && a[o + 1] === b[o + 1] && a[o + 2] === b[o + 2]) continue;
    differ++;
    if (examples.length < 5) examples.push(`(${r.x + (i % r.w)}, ${r.y + Math.floor(i / r.w)}): ${a[o] ?? -1},${a[o + 1] ?? -1},${a[o + 2] ?? -1} against ${b[o] ?? -1},${b[o + 1] ?? -1},${b[o + 2] ?? -1}`);
  }
  return { differ, examples };
}

/**
 * The boxes of the page's own elements painted over `r`, in device px: every visible element but the canvas, its
 * ancestors and the dialog's backdrop, a translucent layer over the whole view that dims what it covers. None means a
 * screenshot of `r` is the canvas's pixels (dimmed while a dialog is up).
 */
export function uiOver(page: Page, r: Rect): Promise<Rect[]> {
  return page.evaluate(
    ({ r, dialogId }) => {
      const canvas = document.querySelector('#stage canvas');
      if (canvas === null) throw new Error('no canvas');
      const skip = new Set<Element>([canvas]);
      for (let e = canvas.parentElement; e !== null; e = e.parentElement) skip.add(e);
      const backdrop = document.getElementById(dialogId);
      if (backdrop !== null) skip.add(backdrop);
      const out: { x: number; y: number; w: number; h: number }[] = [];
      for (const el of document.body.querySelectorAll('*')) {
        if (skip.has(el) || getComputedStyle(el).visibility !== 'visible') continue;
        for (const b of el.getClientRects()) {
          if (b.width <= 0 || b.height <= 0 || b.right <= r.x || b.left >= r.x + r.w || b.bottom <= r.y || b.top >= r.y + r.h) continue;
          out.push({ x: Math.floor(b.left), y: Math.floor(b.top), w: Math.ceil(b.right) - Math.floor(b.left), h: Math.ceil(b.bottom) - Math.floor(b.top) });
        }
      }
      return out;
    },
    { r, dialogId: DIALOG_ID },
  );
}

/**
 * The door roles (cells/roles.ts), which only the door look draws (core/render/door-look.ts): a plain door's sign and
 * every door's frame, its posts `[ ]` and its lintel `_` (door); a switch's sign (switch); a lift's (lift); a locked
 * door's sign (keyDoor).
 */
export const DOOR_ROLES: readonly number[] = Object.freeze([Role.door, Role.switch, Role.lift, Role.keyDoor]);

/** A cell of a door role in a frame's scene: its logical column and row, its glyph's character, its fg and its role. */
export interface DoorCell {
  readonly c: number;
  readonly r: number;
  readonly ch: string;
  readonly fg: number;
  readonly role: number;
}

/** The door cells of a scene's logical window: cols × rows, a row `stride` texels (a spare column each side). */
function doorCellsIn(scene: ArrayLike<number>, cols: number, rows: number, stride: number): DoorCell[] {
  const out: DoorCell[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const t = texel(scene, r * stride + c + 1);
      if (DOOR_ROLES.includes(t.role)) out.push({ c, r, ch: glyphChar(t.glyph), fg: t.fg, role: t.role });
    }
  }
  return out;
}

/** The door cells of the page's frame, as a look took it. */
export const doorCells = (v: Look): DoorCell[] => doorCellsIn(v.scene, v.cols, v.rows, v.stride);

/** The door cells of Session `t`'s current frame (a twin's: a production page's frame is only on screen). */
export function sessionDoorCells(t: Session): DoorCell[] {
  const f = t.frame('cells');
  return doorCellsIn(f.gpu, f.meta.cols, f.meta.rows, f.meta.stride);
}

/** A door's posts among `cells`: the places of its `[` cells and of its `]` cells, `c,r`. */
export function postsOf(cells: readonly DoorCell[]): { readonly left: string[]; readonly right: string[] } {
  return { left: cells.filter((x) => x.ch === '[').map((x) => `${x.c},${x.r}`), right: cells.filter((x) => x.ch === ']').map((x) => `${x.c},${x.r}`) };
}

/** The lowest row among `cells` holding the sign `ch` (a door's leaf), or −1 with none in view. */
export const lowestRow = (cells: readonly DoorCell[], ch: string): number => cells.reduce((m, x) => (x.ch === ch ? Math.max(m, x.r) : m), -1);

/**
 * The rectangle of the canvas, in device px, that holds `cells` on layout L's grid: their bounding box widened by `pad`
 * cells on each side (the scene's sub-cell pan moves a column by up to a cell), inside the grid.
 */
export function cellsRect(L: Layout, cells: readonly Pick<DoorCell, 'c' | 'r'>[], pad = 1): Rect {
  if (cells.length === 0) throw new Error('cellsRect: no cells');
  let c0 = L.cols;
  let c1 = -1;
  let r0 = L.rows;
  let r1 = -1;
  for (const { c, r } of cells) {
    c0 = Math.min(c0, c);
    c1 = Math.max(c1, c);
    r0 = Math.min(r0, r);
    r1 = Math.max(r1, r);
  }
  c0 = Math.max(0, c0 - pad);
  c1 = Math.min(L.cols - 1, c1 + pad);
  r0 = Math.max(0, r0 - pad);
  r1 = Math.min(L.rows - 1, r1 + pad);
  return { x: L.marginX + c0 * L.cellW, y: L.marginY + r0 * L.cellH, w: (c1 - c0 + 1) * L.cellW, h: (r1 - r0 + 1) * L.cellH };
}

/** The top line's box (web/ui/status.ts HEALTH_ID, at the view's top left in every build) as uiOver gives boxes, or null while the page shows none. */
export function lineBox(page: Page): Promise<Rect | null> {
  return page.evaluate((id) => {
    const b = document.getElementById(id)?.getClientRects()[0];
    return b === undefined ? null : { x: Math.floor(b.left), y: Math.floor(b.top), w: Math.ceil(b.right) - Math.floor(b.left), h: Math.ceil(b.bottom) - Math.floor(b.top) };
  }, HEALTH_ID);
}

/** `px` (R, G and B per pixel over `r`), in a copy, with every pixel inside any of `boxes` black. */
export function blackOut(px: Uint8Array, r: Rect, ...boxes: readonly (Rect | null)[]): Uint8Array {
  const out = Uint8Array.from(px);
  for (const b of boxes) {
    if (b === null) continue;
    for (let y = Math.max(r.y, b.y); y < Math.min(r.y + r.h, b.y + b.h); y++) {
      for (let x = Math.max(r.x, b.x); x < Math.min(r.x + r.w, b.x + b.w); x++) out.fill(0, ((y - r.y) * r.w + (x - r.x)) * 3, ((y - r.y) * r.w + (x - r.x) + 1) * 3);
    }
  }
  return out;
}

/**
 * Rectangle `r` of the canvas on screen (rgbAt, on either page) is the CPU mirror of Session `t`'s current frame with
 * its map (mirrorRgb) in palette row `row`, every pixel but the top line's: nothing of the page is painted over it but
 * that line (at the view's top left in every build, over the canvas's top rows: at 1280x720 it covers part of the
 * mech-room door's region at the end of prod.e2e's route), whose box (lineBox) is black in both the screenshot and the
 * mirror. The screenshot, that box black: a control that compares it with another mirror blacks out the same box in
 * that mirror (blackOut).
 */
export async function expectMirrored(
  g: { readonly page: Page; rgbAt(x: number, y: number, w: number, h: number): Promise<Uint8Array> },
  t: Session,
  r: Rect,
  what: string,
  row: number = PaletteRow.color,
): Promise<Uint8Array> {
  const line = await lineBox(g.page);
  const same = (b: Rect): boolean => line !== null && b.x === line.x && b.y === line.y && b.w === line.w && b.h === line.h;
  expect((await uiOver(g.page, r)).filter((b) => !same(b)), `${what}: nothing of the page over it but the top line`).toEqual([]);
  const screen = blackOut(await g.rgbAt(r.x, r.y, r.w, r.h), r, line);
  const d = rgbDiff(screen, blackOut(mirrorRgb(t, r, row), r, line), r);
  expect(d.differ, `${what}: every pixel but the top line's is the twin's mirror with its map (screen against mirror): ${d.examples.join('; ')}`).toBe(0);
  return screen;
}

/** The page's Session.map now (core/render/map-plate.ts MapView): its square, its plate's side and pixels, and the room depths the plate was drawn from. */
export interface PageMap {
  readonly rect: MapRect;
  readonly size: number;
  /** The plate's size × size pixels, row-major: 0 black, else a palette entry + 1. */
  readonly px: Uint8Array;
  /** Each level cell's depth in rooms from the player's cell (render/map-rooms.ts roomDepths): the rooms drawn. */
  readonly depth: Uint8Array;
}

/** In the page: the Session's map, its bytes in base64. Self-contained (it is serialized into the page). */
function mapInPage(): Omit<PageMap, 'px' | 'depth'> & { readonly px: string; readonly depth: string } {
  const m = window.__glyph?.session?.map;
  if (m === undefined) throw new Error('no Session');
  const b64 = (u: Uint8Array): string => {
    let t = '';
    for (let i = 0; i < u.length; i += 0x2000) t += String.fromCharCode(...u.subarray(i, i + 0x2000));
    return btoa(t);
  };
  const size = m.plate.size;
  return { rect: { c0: m.rect.c0, r0: m.rect.r0, h: m.rect.h }, size, px: b64(m.plate.px.subarray(0, size * size)), depth: b64(m.plate.depth) };
}

export interface Game {
  readonly page: Page;
  readonly context: BrowserContext;
  /** The layout applied at open (__glyph.layout()); a twin check fails if it changed. */
  readonly layout: Layout;
  /** Every tick the page ran: the intent given to advance(), or the one advanceKeys() wanted the keys to give. */
  readonly ran: readonly TickIntent[];
  /** A look at the current frame, with no tick; the aim mark checked. */
  look(where: string): Promise<Look>;
  read(): Promise<AgentRead>;
  /**
   * __glyph.clock.advance(n, intent): setup, the agent's intents (the page's IDLE default when `intent` is undefined);
   * the ticks it ran (0 while paused). The aim mark checked after it.
   */
  advance(n: number, intent?: TickIntent): Promise<number>;
  /** advance(n, intent), all of whose ticks must run, and a look at the frame it ends on, in one round trip; the aim mark checked. */
  advanceLook(n: number, intent?: TickIntent): Promise<Look>;
  /**
   * __glyph.clock.advance(want.length, 'keys'): the keyboard's ticks, all of which must run; the twin takes `want` for
   * them. The aim mark checked after it, and the shot if the keys fired (on the step's last tick, and only one).
   */
  advanceKeys(...want: TickIntent[]): Promise<Look>;
  frameText(): Promise<string>;
  /** page.keyboard (Playwright key names: KeyW, ArrowLeft, Space, Digit2, Shift+KeyI, Escape, NumpadEnter). */
  press(key: string): Promise<void>;
  down(key: string): Promise<void>;
  up(key: string): Promise<void>;
  /** A real click on the dialog's backdrop, outside its box: the focus moves to the body, so the next key targets it. */
  blurDialog(): Promise<void>;
  /** read().dialog is `state`; the aim mark checked. */
  expectDialog(state: DialogState | null): Promise<Look>;
  /** The CSP violations the page logged. */
  csp(): Promise<CspEntry[]>;
  /** Vouches for the first n violations logged (a test that planted and checked them); the check after the test allows only those. */
  allowCsp(n: number): void;
  /** The page's uncaught errors so far, from before its boot on. */
  pageErrors(): readonly string[];
  /** Vouches for the first n uncaught errors (a test that planted and checked them). */
  allowErrors(n: number): void;
  /** Every text written to the clipboard. */
  writes(): Promise<string[]>;
  /** The twin, stepped through `ran`. */
  twin(): Session;
  /** The page's state and sim hash are the twin's. */
  expectTwin(what: string): Promise<void>;
  /** The current frame, to compare with a twin's later (expectCaptures). */
  capture(): Promise<Capture>;
  /** Each capture is a twin's at its tick (stepped through `ran` to there): the state, the hash, the frame text, the planes and the overlay. */
  expectCaptures(captures: readonly Capture[], what: string): void;
  /** expectCaptures of the current frame. */
  expectTwinFrame(what: string): Promise<void>;
  /** The page's Session.map now: its square, its plate's pixels and the room depths the plate was drawn from. */
  map(): Promise<PageMap>;
  /**
   * The page's pixels over a rectangle of the canvas, in device px (CSS px at dpr 1), from a page.screenshot: 1 for
   * ink, 0 for black, row-major. Decoded in the page (createImageBitmap and a 2D canvas), so no PNG decoder is needed.
   */
  inkAt(x: number, y: number, w: number, h: number): Promise<Uint8Array>;
  /** The same screenshot's colours, decoded as inkAt's are: R, G and B for each pixel, row-major (3·w·h bytes). */
  rgbAt(x: number, y: number, w: number, h: number): Promise<Uint8Array>;
}

/**
 * The production build, as players get it (useBrowser().openProduction(), tests/e2e/prod.e2e.test.ts): no dev tools,
 * so no window.__glyph and no lockstep clock, and main.ts's own rAF loop runs the ticks from Start. A test reads its DOM,
 * copy as text (its clipboard writes, or its copy event) and its screenshots (rgbAt), and plays it with real keys.
 */
export interface ProductionGame {
  readonly page: Page;
  readonly context: BrowserContext;
  /** page.keyboard (Playwright key names: Enter, Shift+KeyI, Space, Digit3, Shift+KeyC). */
  press(key: string): Promise<void>;
  down(key: string): Promise<void>;
  up(key: string): Promise<void>;
  /** The CSP violations the page logged. */
  csp(): Promise<CspEntry[]>;
  /** The page's uncaught errors so far, from before its boot on. */
  pageErrors(): readonly string[];
  /** Every text written to the clipboard. */
  writes(): Promise<string[]>;
  /**
   * With the frame pump (openProduction({ pump: true })): runs the queued animation frames n times, a frame 1000/60 ms of
   * the page's time after the one before, so main.ts's frame() runs once a frame while the game runs (its own request is
   * the one queued); the callbacks it ran, and the frames pumped in all.
   */
  pump(n: number): Promise<Pumped>;
  /** Game.rgbAt on this page: the screenshot's R, G and B for each pixel of a rectangle of the canvas, in device px, the canvas's CSS box its backing store at dpr 1. */
  rgbAt(x: number, y: number, w: number, h: number): Promise<Uint8Array>;
}

/** The production page's options (useBrowser().openProduction()). */
export interface ProductionOptions {
  /** The frame pump (default false): the page's requestAnimationFrame only queues, and pump(n) runs its frames. */
  readonly pump?: boolean;
}

/** A pumped page's waits: polled on an interval, never on animation frames, which only the pump runs. */
export const PUMP_POLL_MS = 20;

/** A fresh context and page at 1280x720 CSS px and dpr 1, the init scripts in and its uncaught errors logged from before its boot on, at `url`. */
async function newPage(browser: Browser, init: InitArgs, url: string): Promise<{ readonly context: BrowserContext; readonly page: Page; readonly errors: string[] }> {
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 });
  try {
    await context.addInitScript(initPage, init);
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(url);
    return { context, page, errors };
  } catch (err) {
    await context.close();
    throw err;
  }
}

/** The root URL of the page `key` names (tests/e2e/setup.ts), failing clearly in a run that serves only the other build (an e2e mutant's). */
function servedUrl(key: 'e2eUrl' | 'e2eProdUrl'): string {
  const url = inject(key);
  if (url === '') throw new Error(`this run serves no ${key === 'e2eUrl' ? 'preview' : 'production'} page (tests/e2e/setup.ts: an e2e mutant's run serves its own build only)`);
  return url;
}

/** What every page a test opens has (useBrowser): its context, real keys, its logs from before its boot on, and the check after the test. */
class OpenedPage {
  readonly context: BrowserContext;
  readonly page: Page;
  private allowed = 0;
  private allowedErrors = 0;
  /** The page's uncaught errors, from before its boot on. */
  private readonly errors: string[];
  protected constructor(context: BrowserContext, page: Page, errors: string[]) {
    this.context = context;
    this.page = page;
    this.errors = errors;
  }

  async press(key: string): Promise<void> {
    await this.page.keyboard.press(key);
  }
  async down(key: string): Promise<void> {
    await this.page.keyboard.down(key);
  }
  async up(key: string): Promise<void> {
    await this.page.keyboard.up(key);
  }

  async csp(): Promise<CspEntry[]> {
    return this.page.evaluate(() => window.__e2e?.csp.slice() ?? [{ directive: 'no recorder', blocked: '', sample: '' }]);
  }

  allowCsp(n: number): void {
    this.allowed += n;
  }

  pageErrors(): readonly string[] {
    return this.errors.slice();
  }

  allowErrors(n: number): void {
    this.allowedErrors += n;
  }

  async writes(): Promise<string[]> {
    return this.page.evaluate(() => window.__e2e?.writes.slice() ?? []);
  }

  /** The check after each test: no CSP violation but those a test vouched for, and no uncaught page error. */
  async expectClean(): Promise<void> {
    const log = await this.csp();
    expect(log.slice(this.allowed), 'no CSP violation').toEqual([]);
    expect(this.errors.slice(this.allowedErrors), 'no uncaught error in the page').toEqual([]);
  }

  /** The canvas's backing store a screenshot's page must have (a GamePage's layout's), or null for whatever the canvas has. */
  protected expectedStage(): { readonly devW: number; readonly devH: number } | null {
    return null;
  }

  async inkAt(x: number, y: number, w: number, h: number): Promise<Uint8Array> {
    const rgb = await this.rgbAt(x, y, w, h);
    const ink = new Uint8Array(w * h);
    for (let i = 0; i < ink.length; i++) ink[i] = Math.max(rgb[i * 3] ?? 0, rgb[i * 3 + 1] ?? 0, rgb[i * 3 + 2] ?? 0) > INK_MIN ? 1 : 0;
    return ink;
  }

  async rgbAt(x: number, y: number, w: number, h: number): Promise<Uint8Array> {
    const canvas = await this.page.evaluate(() => {
      const c = document.querySelector('#stage canvas');
      if (!(c instanceof HTMLCanvasElement)) return null;
      const r = c.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height, dpr: window.devicePixelRatio, devW: c.width, devH: c.height };
    });
    if (canvas === null) throw new Error('no canvas');
    // At dpr 1 with the canvas's CSS box its backing size, a screenshot pixel is a canvas pixel.
    const stage = this.expectedStage() ?? canvas;
    expect(canvas, "the canvas's CSS box is its backing store, at dpr 1").toEqual({ x: 0, y: 0, w: stage.devW, h: stage.devH, dpr: 1, devW: stage.devW, devH: stage.devH });
    const logged = (await this.csp()).length;
    const png = await this.page.screenshot({ clip: { x, y, width: w, height: h }, type: 'png', caret: 'initial', animations: 'allow' });
    if (ENGINE === 'webkit') {
      // Playwright's WebKit screenshot toggles a style sheet in the page to sync its animations (screenshotter.ts
      // inPagePrepareForScreenshots: `<style>body {}</style>` appended to the head, then removed), which the page's CSP
      // blocks: one style-src-elem violation of an inline style, Playwright's, not the page's.
      await expect.poll(async () => (await this.csp()).slice(logged), { timeout: 5000 }).toEqual([{ directive: 'style-src-elem', blocked: 'inline', sample: '' }]);
      this.allowCsp(1);
    }
    // The PNG decoded in the page, its RGB handed back as base64 (one byte a channel, no alpha: the canvas is opaque).
    const rgb = await this.page.evaluate(
      async ({ b64, w, h }) => {
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        if (ctx === null) throw new Error('no 2d context');
        ctx.drawImage(bmp, 0, 0);
        const d = ctx.getImageData(0, 0, w, h).data;
        const out = new Uint8Array(w * h * 3);
        for (let i = 0; i < w * h; i++) {
          out[i * 3] = d[i * 4] ?? 0;
          out[i * 3 + 1] = d[i * 4 + 1] ?? 0;
          out[i * 3 + 2] = d[i * 4 + 2] ?? 0;
        }
        let s = '';
        for (let i = 0; i < out.length; i += 0x2000) s += String.fromCharCode(...out.subarray(i, i + 0x2000));
        return btoa(s);
      },
      { b64: png.toString('base64'), w, h },
    );
    const out = new Uint8Array(Buffer.from(rgb, 'base64'));
    expect(out.length, 'the screenshot decoded: 3 bytes a pixel').toBe(w * h * 3);
    return out;
  }
}

class ProductionPage extends OpenedPage implements ProductionGame {
  private readonly pumped: boolean;
  private constructor(context: BrowserContext, page: Page, errors: string[], pumped: boolean) {
    super(context, page, errors);
    this.pumped = pumped;
  }

  /** Opens the production page at ?agent=1&lockstep=1, which it ignores, and waits for its boot: the first layout applied, the start dialog up. */
  static async open(browser: Browser, o: ProductionOptions): Promise<ProductionPage> {
    const pumped = o.pump === true;
    const { context, page, errors } = await newPage(browser, { eat: [], eatUp: [], clipboard: 'resolve', pump: pumped }, `${servedUrl('e2eProdUrl')}?agent=1&lockstep=1`);
    try {
      // The first layout gives the canvas's backing store the stage's size (CSS px are device px at dpr 1); the dialog opens with its button focused.
      await page.waitForFunction(
        (id) => {
          const stage = document.getElementById('stage');
          const canvas = stage?.querySelector('canvas');
          const dialog = document.getElementById(id);
          if (stage === null || stage.hidden || canvas === null || canvas === undefined || dialog === null) return false;
          return canvas.width === stage.clientWidth && canvas.height === stage.clientHeight && getComputedStyle(dialog).display !== 'none' && dialog.contains(document.activeElement);
        },
        DIALOG_ID,
        { timeout: 30_000, polling: pumped ? PUMP_POLL_MS : 'raf' },
      );
      return new ProductionPage(context, page, errors, pumped);
    } catch (err) {
      await context.close();
      throw err;
    }
  }

  async pump(n: number): Promise<Pumped> {
    if (!this.pumped) throw new Error('no frame pump: openProduction({ pump: true })');
    return this.page.evaluate((n) => {
      const pump = window.__e2e?.pump;
      if (pump === undefined) throw new Error('no frame pump in the page');
      return pump(n);
    }, n);
  }
}

class GamePage extends OpenedPage implements Game {
  readonly layout: Layout;
  readonly ran: TickIntent[] = [];
  private twinSession: Session | null = null;
  private twinAt = 0;
  /** The render options the page's URL turned on, which its twins take too (?mono=1). */
  private readonly options: Partial<RenderOptions>;
  private constructor(context: BrowserContext, page: Page, layout: Layout, errors: string[], options: Partial<RenderOptions>) {
    super(context, page, errors);
    this.layout = layout;
    this.options = options;
  }

  static async open(browser: Browser, o: OpenOptions): Promise<GamePage> {
    const url = `${servedUrl('e2eUrl')}?agent=1${o.lockstep === false ? '' : '&lockstep=1'}${o.mono === true ? '&mono=1' : ''}${o.cvd !== undefined ? `&cvd=${o.cvd}` : ''}`;
    const { context, page, errors } = await newPage(browser, { eat: [...(o.eat ?? [])], eatUp: [...(o.eatUp ?? [])], clipboard: o.clipboard ?? 'resolve', pump: false }, url);
    try {
      await page.waitForFunction(() => window.__glyph?.session != null && document.querySelector('#stage[data-layout]') !== null, undefined, { timeout: 30_000 });
      const layout = await page.evaluate(() => window.__glyph?.layout() ?? null);
      if (layout === null) throw new Error('no layout after boot');
      expect(layout.rows * layout.cellH, 'the grid fits the canvas: rows').toBeLessThanOrEqual(layout.devH);
      expect(layout.cols * layout.cellW, 'the grid fits the canvas: columns').toBeLessThanOrEqual(layout.devW);
      const options: Partial<RenderOptions> = { ...(o.mono === true ? { mono: true } : {}), ...(o.cvd !== undefined ? { cvd: o.cvd } : {}) };
      const on = await page.evaluate(() => {
        const s = window.__glyph?.session;
        return s === null || s === undefined ? null : { mono: s.options.mono, cvd: s.options.cvd };
      });
      expect(on?.mono, 'the Session draws in mono exactly when ?mono=1 asks').toBe(o.mono === true);
      expect(on?.cvd, 'the Session draws the ?cvd= view exactly when the URL asks for one').toBe(o.cvd ?? null);
      const g = new GamePage(context, page, layout, errors, options);
      await g.expectDialog('start');
      return g;
    } catch (err) {
      await context.close();
      throw err;
    }
  }

  private async step(ticks: number, intent: TickIntent | 'keys' | null): Promise<{ readonly ran: number; readonly look: Look }> {
    const { ran, look } = await this.page.evaluate(lookInPage, { ticks, intent, ids: LABEL_IDS, line: HEALTH_ID });
    return { ran, look: unwire(look) };
  }

  /** After a keyboard step: the aim mark, and the shot or the strike on its last tick, if any (`before` the state before it). */
  private checkKeysStep(before: SimSummary | null, v: Look, where: string): void {
    expectAim(v, where);
    const after = v.read.state;
    if (before === null || after === null) return;
    const p = after.player;
    if (p.shot !== 0) {
      // The shot report is the step's last tick's: the shot's weapon in hand, its cost (the step's takes counted) and its cooldown.
      const want = { weapon: p.shot, ammo: afterTakes(before, after, before.player.ammo - AMMO[p.shot]), cooldown: PERIOD[p.shot] };
      expect({ weapon: p.weapon, ammo: p.ammo, cooldown: p.fireCooldown }, `${where}: one shot, on the step's last tick (its first frame is this one)`).toEqual(want);
      // A throw draws no trace or streak (the bomb flies as any projectile does).
      if (p.shot !== 4) expectShot(v, p.shot, where);
      return;
    }
    // Only a shot spends a round (the fist's strike costs AMMO[3], none): with no shot on the last tick, a round gone
    // went to one before it, whose first frame went unchecked.
    expect(before.player.ammo - p.ammo, `${where}: no round spent before the step's last tick`).toBeLessThanOrEqual(AMMO[3]);
    // A strike is no shot: no trace (a shell of the player's still in flight keeps its streak; a bomb draws none).
    if (struckNow(p) && !after.projectiles.some((s) => s.fromPlayer && s.bomb !== true)) expectNoShot(v, `${where}: the strike`);
  }

  async look(where: string): Promise<Look> {
    const { look } = await this.step(0, null);
    expectAim(look, where);
    return look;
  }

  async read(): Promise<AgentRead> {
    return this.page.evaluate(() => {
      const g = window.__glyph;
      if (g === undefined) throw new Error('no window.__glyph');
      return g.read();
    });
  }

  async advance(n: number, intent?: TickIntent): Promise<number> {
    const { ran, look } = await this.step(n, intent ?? IDLE_INTENT);
    if (ran > 0) this.ran.push(...Array<TickIntent>(ran).fill(intent ?? IDLE_INTENT));
    expectAim(look, `tick ${look.read.tick}, after advance(${n})`);
    return ran;
  }

  async advanceLook(n: number, intent?: TickIntent): Promise<Look> {
    const { ran, look } = await this.step(n, intent ?? IDLE_INTENT);
    expect(ran, `advance(${n}) runs every tick`).toBe(n);
    this.ran.push(...Array<TickIntent>(ran).fill(intent ?? IDLE_INTENT));
    expectAim(look, `tick ${look.read.tick}, after advance(${n})`);
    return look;
  }

  async advanceKeys(...want: TickIntent[]): Promise<Look> {
    const before = (await this.read()).state;
    const { ran, look } = await this.step(want.length, 'keys');
    expect(ran, `advance(${want.length}, 'keys') runs every tick`).toBe(want.length);
    this.ran.push(...want);
    this.checkKeysStep(before, look, `tick ${look.read.tick}, after advance(${want.length}, 'keys')`);
    return look;
  }

  async frameText(): Promise<string> {
    return this.page.evaluate(() => window.__glyph?.frameText() ?? '');
  }

  async blurDialog(): Promise<void> {
    const at = await this.page.evaluate((id) => {
      const overlay = document.getElementById(id);
      const box = overlay?.firstElementChild;
      if (overlay === null || box === null || box === undefined) throw new Error('no dialog');
      const o = overlay.getBoundingClientRect();
      const b = box.getBoundingClientRect();
      const inBox = (x: number, y: number): boolean => x >= b.left && x <= b.right && y >= b.top && y <= b.bottom;
      // The backdrop's bottom corners and the middles of its sides, inside its padding: the first one that is the backdrop itself.
      const points: [number, number][] = [[o.left + 12, o.bottom - 12], [o.right - 12, o.bottom - 12], [o.left + 12, (o.top + o.bottom) / 2], [o.right - 12, (o.top + o.bottom) / 2]];
      for (const [x, y] of points) if (!inBox(x, y) && document.elementFromPoint(x, y) === overlay) return [x, y] as const;
      return null;
    }, DIALOG_ID);
    if (at === null) throw new Error("no point on the dialog's backdrop outside its box");
    await this.page.mouse.click(at[0], at[1]);
    expect(await this.page.evaluate(() => document.activeElement === document.body), 'the backdrop click leaves the focus on the body').toBe(true);
  }

  async expectDialog(state: DialogState | null): Promise<Look> {
    const v = await this.look(`dialog ${String(state)}`);
    expect(v.read.dialog, 'the dialog').toBe(state);
    return v;
  }

  twin(): Session {
    this.twinSession ??= createSession({ level: LEVEL, seed: 0, layout: this.layout, options: this.options });
    if (this.twinAt < this.ran.length) {
      this.twinSession.step(this.ran.slice(this.twinAt), { render: 'every' });
      this.twinAt = this.ran.length;
    }
    return this.twinSession;
  }

  async expectTwin(what: string): Promise<void> {
    const t = this.twin();
    const page = await this.page.evaluate(() => {
      const g = window.__glyph;
      const s = g?.session;
      if (g === undefined || s === null || s === undefined) throw new Error('no Session');
      return { layout: g.layout(), state: g.read().state, sim: s.simHash() };
    });
    expect(page.layout, `${what}: the layout never changed`).toEqual(this.layout);
    expect(page.state, `${what}: the state is the twin's`).toEqual(json(t.state()));
    expect(page.sim, `${what}: the sim hash is the twin's`).toBe(t.simHash());
  }

  async capture(): Promise<Capture> {
    const c = await this.page.evaluate(captureInPage);
    return { ...c, overlay: Array.from(bytesOf(c.overlay)) };
  }

  expectCaptures(captures: readonly Capture[], what: string): void {
    // A twin of its own, stepped forward to each capture's tick in turn (the page's tick 0 is the twin's start).
    const t = createSession({ level: LEVEL, seed: 0, layout: this.layout, options: this.options });
    let at = 0;
    for (const c of [...captures].sort((a, b) => a.tick - b.tick)) {
      expect(c.tick, `${what}: a captured tick the page ran`).toBeLessThanOrEqual(this.ran.length);
      if (c.tick > at) t.step(this.ran.slice(at, c.tick), { render: 'every' });
      at = c.tick;
      const w = `${what}, tick ${c.tick}`;
      expect(c.layout, `${w}: the layout never changed`).toEqual(this.layout);
      expect(c.state, `${w}: the state is the twin's`).toEqual(json(t.state()));
      expect(c.sim, `${w}: the sim hash is the twin's`).toBe(t.simHash());
      expect(c.text, `${w}: the frame text is the twin's`).toBe(t.frame('text'));
      expect(c.planes, `${w}: the planes are the twin's`).toEqual(json(t.planeHashes()));
      expect(c.overlay, `${w}: the overlay texels are the twin's`).toEqual(Array.from(t.overlay.gpu));
    }
  }

  async expectTwinFrame(what: string): Promise<void> {
    this.expectCaptures([await this.capture()], what);
  }

  async map(): Promise<PageMap> {
    const m = await this.page.evaluate(mapInPage);
    return { ...m, px: bytesOf(m.px), depth: bytesOf(m.depth) };
  }

  protected override expectedStage(): { readonly devW: number; readonly devH: number } {
    return this.layout;
  }
}

/** Resolves after `frames` animation frames and at least `ms` of the page's time: the interval between two looks at a still page (the page's own clock, no timer). */
export function framesPass(g: { readonly page: Page }, frames: number, ms: number): Promise<void> {
  return g.page.evaluate(
    ({ frames, ms }) =>
      new Promise<void>((done) => {
        const t0 = performance.now();
        let n = 0;
        const step = (t: number): void => {
          n++;
          if (n >= frames && t - t0 >= ms) done();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    { frames, ms },
  );
}

/** Launches this project's engine. */
async function launch(): Promise<Browser> {
  // Software GL (SwiftShader through ANGLE) stays available on a CPU-only runner, as in the browser project.
  // --disable-lcd-text: Linux Chromium antialiases text in LCD subpixels, whose coloured fringes the neutral-label
  // checks (labels.ts expectNeutralOnScreen) read as colour; macOS draws grey edges. Only this browser's text
  // drawing changes: the page is the same.
  if (ENGINE === 'chromium') return chromium.launch({ args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-lcd-text'] });
  return webkit.launch();
}

/** The engine for this file, and a fresh page per open() or openProduction(); every page a test opened is checked and closed after it. */
export function useBrowser(): { open(o?: OpenOptions): Promise<Game>; openProduction(o?: ProductionOptions): Promise<ProductionGame> } {
  let browser: Browser | null = null;
  const opened: OpenedPage[] = [];
  beforeAll(async () => {
    browser = await launch();
  });
  afterEach(async () => {
    const games = opened.splice(0);
    try {
      for (const g of games) await g.expectClean();
    } finally {
      for (const g of games) await g.context.close();
    }
  });
  afterAll(async () => {
    await browser?.close();
  });
  const launched = (): Browser => {
    if (browser === null) throw new Error('the browser is not launched (open() runs inside a test)');
    return browser;
  };
  return {
    async open(o: OpenOptions = {}): Promise<Game> {
      const g = await GamePage.open(launched(), o);
      opened.push(g);
      return g;
    },
    async openProduction(o: ProductionOptions = {}): Promise<ProductionGame> {
      const p = await ProductionPage.open(launched(), o);
      opened.push(p);
      return p;
    },
  };
}
