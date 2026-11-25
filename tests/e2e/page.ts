// The e2e tests' page: the built preview (tests/e2e/setup.ts serves it) in one
// engine (GLYPH_E2E_ENGINE, set by each e2e Vitest project), driven from Node
// through the playwright library. The page is the real thing: main.ts, the
// bundle and its CSP, with public/_headers' headers.
//
// - useBrowser() launches the engine once per file (Chromium with the software
//   GL flags of the browser project) and open() gives each test its own context
//   and page: 1280x720 CSS px at dpr 1, ?agent=1&lockstep=1 (open({ lockstep:
//   false }): ?agent=1 alone, so main.ts's rAF loop runs the ticks, for
//   tests/e2e/frame-loop.e2e.test.ts; open({ mono: true }) adds ?mono=1, a
//   safety option every build honours) and no ?layout=, so the grid is the
//   measured one. (A preset keeps its own grid in any stage:
//   pixel4a-landscape's 2340x1080 device px would leave the weapon's rows past
//   this canvas, which shows only what fits.) open() waits for the Session and
//   #stage[data-layout], and checks the grid fits the canvas.
// - Init scripts run before the page's own and are exempt from its CSP: a
//   securitypolicyviolation recorder; a navigator.clipboard.writeText recorder
//   that resolves, or rejects on request (WebKit grants no clipboard
//   permission); and an optional key-eater, capture key listeners on the
//   window, added before the page's, that stop the given codes' keydown,
//   keypress and keyup and prevent their defaults (a focused button's own
//   activation too): a binding broken at the DOM with no rebuild.
// - After each test, every page it opened has logged no CSP violation and no
//   uncaught error, from before its boot on. allowCsp() and allowErrors() take
//   the ones a test planted and checked (the boot controls, and a WebKit
//   screenshot's violation: see rgbAt).
// - It reads only through read(), frameText(), layout() and the Session's
//   getters (overlay, frame('cells'), hurtBorder, simHash(), planeHashes()),
//   never the Session's mutators; it steps only through the agent's clock.
// - Screenshots (rgbAt, and inkAt over it): a region of the composited page,
//   the canvas with whatever the page's UI paints over it, decoded in the page
//   to R, G and B per pixel.
// - The aim mark at every step: in 'start' and 'paused' (expectDialog) and after
//   every advance, both cells of the mark hold Role.aim with its glyph, and the
//   frame text shows that glyph wherever the composite gives the mark the cell
//   (cells/buffer.ts overlayWins: every scene actor but a creature body shows
//   through it).
// - The shot after every keyboard tick that fires (its ammo spent): the next
//   frame holds it. A rifle shot's trace starts at the muzzle cell (cols >> 1, the drawn
//   art's top row, typeset/weapon.ts muzzleRow) with `'`, shown in the text
//   there, and rises out of it; a launcher shot's streak ends at its shell's `*`
//   (the scene's projectile head wins that cell). A shot that is not on the
//   advance's last tick, or two shots in one advance, fail the step: every
//   shot's first frame is checked, so a test advances one tick at a time
//   around a shot.
// - twin(): a Node Session on the page's level and seed 0 at the page's layout
//   and with its URL's options, stepped through every tick the page ran (the intents a test gave advance(),
//   and those it wants the keys to give advanceKeys()), one typeset a tick as
//   lockstep steps it: its state, hash and frames are then the page's.

import { readFileSync } from 'node:fs';
import { chromium, webkit, type Browser, type BrowserContext, type Page } from 'playwright';
import { afterAll, afterEach, beforeAll, expect, inject } from 'vitest';
import { overlayWins } from '../../src/core/cells/buffer.ts';
import { Role } from '../../src/core/cells/roles.ts';
import { createSession } from '../../src/core/dev-formats.ts';
import type { DialogState } from '../../src/core/input/dialog.ts';
import type { Layout } from '../../src/core/layout/solve.ts';
import type { RenderOptions } from '../../src/core/options.ts';
import { createShotView } from '../../src/core/render/contracts.ts';
import type { Session, SimSummary } from '../../src/core/session.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { LAUNCHER_AMMO, LAUNCHER_PERIOD_TICKS, RIFLE_AMMO, RIFLE_PERIOD_TICKS } from '../../src/core/tuning.ts';
import { AIM_FG, AIM_FLAGS, AIM_GLYPH_EVEN, AIM_GLYPH_ODD, aimMarkCells } from '../../src/core/typeset/aim.ts';
import { SHOT_TRACE_GLYPH } from '../../src/core/typeset/shots.ts';
import { muzzleRow } from '../../src/core/typeset/weapon.ts';
import type { AgentRead } from '../../src/web/agent-hook.ts';
import { DIALOG_ID } from '../../src/web/ui/dialog.ts';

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

interface E2eHooks {
  readonly csp: CspEntry[];
  /** Every navigator.clipboard.writeText text, in order. */
  readonly writes: string[];
}

declare global {
  interface Window {
    __e2e?: E2eHooks;
  }
}

export interface OpenOptions {
  /** KeyboardEvent.code values the key-eater stops before the page sees any of their events. */
  readonly eat?: readonly string[];
  /** What navigator.clipboard.writeText does after recording the text (default: resolve). */
  readonly clipboard?: 'resolve' | 'reject';
  /**
   * ?lockstep=1 (default true): the agent's clock runs every tick. False: main.ts's own rAF loop runs them from Start, as in
   * play, and advance() runs nothing (a blur or a hidden page then pauses, as in play).
   */
  readonly lockstep?: boolean;
  /** ?mono=1 (a safety option, honoured in every build): the page draws in the mono palette row. The twins take it too. */
  readonly mono?: boolean;
}

interface InitArgs {
  readonly eat: readonly string[];
  readonly clipboard: 'resolve' | 'reject';
}

/** Runs in the page before its scripts (context.addInitScript): the recorders and the key-eater. Self-contained. */
function initPage(a: InitArgs): void {
  const hooks: E2eHooks = { csp: [], writes: [] };
  Object.defineProperty(window, '__e2e', { value: hooks });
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
}

/** One texel: glyph (ASCII − 0x20), fg, role and flags. */
export interface Texel {
  readonly glyph: number;
  readonly fg: number;
  readonly role: number;
  readonly flags: number;
}

/** One look at the page's current frame, in one round trip: read(), the overlay and scene texels, and the copy text. */
export interface Look {
  readonly read: AgentRead;
  readonly cols: number;
  readonly rows: number;
  /** The scene's row stride, cols + 2 (a spare column each side: cells/buffer.ts cellIndex). */
  readonly stride: number;
  readonly viewRow0: number;
  readonly overlay: readonly number[];
  readonly scene: readonly number[];
  /** The scene's entity plane, one id per cell (stride as the scene's; 0: none): which actor claimed the cell. */
  readonly entity: readonly number[];
  readonly text: string;
  /** Session.hurtBorder: the frame border shows a player hit (main.ts sets the renderer's border from it on every upload). */
  readonly hurtBorder: boolean;
}

interface LookData {
  readonly ran: number;
  readonly look: Look;
}

/** In the page: optionally advances the clock, then takes a Look. Self-contained (it is serialized into the page). */
function lookInPage(step: { readonly ticks: number; readonly intent: TickIntent | 'keys' | null }): LookData {
  const g = window.__glyph;
  if (g === undefined) throw new Error('no window.__glyph');
  const ran = step.intent === null ? 0 : g.clock.advance(step.ticks, step.intent);
  const s = g.session;
  if (s === null) throw new Error('no Session');
  const f = s.frame('cells');
  return {
    ran,
    look: {
      read: g.read(),
      cols: s.overlay.cols,
      rows: s.overlay.rows,
      stride: f.meta.stride,
      viewRow0: f.meta.viewRow0,
      overlay: Array.from(s.overlay.gpu),
      scene: Array.from(f.gpu),
      entity: Array.from(f.entity),
      text: g.frameText(),
      hurtBorder: s.hurtBorder,
    },
  };
}

const texel = (gpu: readonly number[], i: number): Texel => ({ glyph: gpu[i * 4] ?? -1, fg: gpu[i * 4 + 1] ?? -1, role: gpu[i * 4 + 2] ?? -1, flags: gpu[i * 4 + 3] ?? -1 });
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

/** The weapon's period and ammo a shot (tuning.ts). */
const PERIOD = [0, RIFLE_PERIOD_TICKS, LAUNCHER_PERIOD_TICKS] as const;
const AMMO = [0, RIFLE_AMMO, LAUNCHER_AMMO] as const;

/** The muzzle row of `weapon` drawn at rest on the look's grid (typeset/weapon.ts muzzleRow): a shot's first frame has no wait. */
export const muzzleOf = (v: Look, weapon: 1 | 2): number => muzzleRow(v.cols, v.rows, { weapon, sinceShot: 0, wait: 0, aim: 1, shots: createShotView(0) });

/**
 * The frame after the tick that fired `weapon`: a rifle trace from the muzzle cell up, `'` in the text there, or a
 * launcher streak ending at its shell's `*`.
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
  const streak = cellsOf(v, Role.shotTrace);
  expect(streak.length, `${where}: the launcher's streak`).toBeGreaterThan(0);
  const far = streak.reduce((a, b) => ((b[0] - v.cols / 2) ** 2 + (b[1] - m) ** 2 > (a[0] - v.cols / 2) ** 2 + (a[1] - m) ** 2 ? b : a));
  expect({ text: charAt(v, far[0], far[1]), role: sceneAt(v, far[0], far[1]).role }, `${where}: the streak's far cell (${far[0]}, ${far[1]}) is the shell's head`).toEqual({ text: '*', role: Role.projectileHead });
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

/** In the page: the Capture of the current frame. Self-contained. */
function captureInPage(): Capture {
  const g = window.__glyph;
  const s = g?.session;
  if (g === undefined || s === null || s === undefined) throw new Error('no Session');
  return { tick: s.tick, layout: g.layout(), state: g.read().state, sim: s.simHash(), text: g.frameText(), planes: s.planeHashes(), overlay: Array.from(s.overlay.gpu) };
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
  /**
   * The page's pixels over a rectangle of the canvas, in device px (CSS px at dpr 1), from a page.screenshot: 1 for
   * ink, 0 for black, row-major. Decoded in the page (createImageBitmap and a 2D canvas), so no PNG decoder is needed.
   */
  inkAt(x: number, y: number, w: number, h: number): Promise<Uint8Array>;
  /** The same screenshot's colours, decoded as inkAt's are: R, G and B for each pixel, row-major (3·w·h bytes). */
  rgbAt(x: number, y: number, w: number, h: number): Promise<Uint8Array>;
}

class GamePage implements Game {
  readonly context: BrowserContext;
  readonly page: Page;
  readonly layout: Layout;
  readonly ran: TickIntent[] = [];
  private allowed = 0;
  private allowedErrors = 0;
  /** The page's uncaught errors, from before its boot on. */
  private readonly errors: string[];
  private twinSession: Session | null = null;
  private twinAt = 0;
  /** The render options the page's URL turned on, which its twins take too (?mono=1). */
  private readonly options: Partial<RenderOptions>;
  private constructor(context: BrowserContext, page: Page, layout: Layout, errors: string[], options: Partial<RenderOptions>) {
    this.context = context;
    this.page = page;
    this.layout = layout;
    this.errors = errors;
    this.options = options;
  }

  static async open(browser: Browser, o: OpenOptions): Promise<GamePage> {
    const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 });
    try {
      await context.addInitScript(initPage, { eat: [...(o.eat ?? [])], clipboard: o.clipboard ?? 'resolve' });
      const page = await context.newPage();
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(`${inject('e2eUrl')}?agent=1${o.lockstep === false ? '' : '&lockstep=1'}${o.mono === true ? '&mono=1' : ''}`);
      await page.waitForFunction(() => window.__glyph?.session != null && document.querySelector('#stage[data-layout]') !== null, undefined, { timeout: 30_000 });
      const layout = await page.evaluate(() => window.__glyph?.layout() ?? null);
      if (layout === null) throw new Error('no layout after boot');
      expect(layout.rows * layout.cellH, 'the grid fits the canvas: rows').toBeLessThanOrEqual(layout.devH);
      expect(layout.cols * layout.cellW, 'the grid fits the canvas: columns').toBeLessThanOrEqual(layout.devW);
      const options: Partial<RenderOptions> = o.mono === true ? { mono: true } : {};
      const on = await page.evaluate(() => window.__glyph?.session?.options.mono ?? null);
      expect(on, 'the Session draws in mono exactly when ?mono=1 asks').toBe(o.mono === true);
      const g = new GamePage(context, page, layout, errors, options);
      await g.expectDialog('start');
      return g;
    } catch (err) {
      await context.close();
      throw err;
    }
  }

  private async step(ticks: number, intent: TickIntent | 'keys' | null): Promise<LookData> {
    return this.page.evaluate(lookInPage, { ticks, intent });
  }

  /** After a keyboard step: the aim mark, and the shot if one was fired (`before` the state before it). */
  private checkKeysStep(before: SimSummary | null, v: Look, where: string): void {
    expectAim(v, where);
    const after = v.read.state;
    if (before === null || after === null || after.player.ammo >= before.player.ammo) return;
    const w = after.player.weapon as 1 | 2;
    const spent = before.player.ammo - after.player.ammo;
    expect({ spent, cooldown: after.player.fireCooldown }, `${where}: one shot, on the step's last tick (its first frame is this one)`).toEqual({ spent: AMMO[w], cooldown: PERIOD[w] });
    expectShot(v, w, where);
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

  async press(key: string): Promise<void> {
    await this.page.keyboard.press(key);
  }
  async down(key: string): Promise<void> {
    await this.page.keyboard.down(key);
  }
  async up(key: string): Promise<void> {
    await this.page.keyboard.up(key);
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
    return this.page.evaluate(captureInPage);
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

  async inkAt(x: number, y: number, w: number, h: number): Promise<Uint8Array> {
    const rgb = await this.rgbAt(x, y, w, h);
    const ink = new Uint8Array(w * h);
    for (let i = 0; i < ink.length; i++) ink[i] = Math.max(rgb[i * 3] ?? 0, rgb[i * 3 + 1] ?? 0, rgb[i * 3 + 2] ?? 0) > INK_MIN ? 1 : 0;
    return ink;
  }

  async rgbAt(x: number, y: number, w: number, h: number): Promise<Uint8Array> {
    const canvas = await this.page.evaluate(() => {
      const r = document.querySelector('#stage canvas')?.getBoundingClientRect();
      return r === undefined ? null : { x: r.x, y: r.y, w: r.width, h: r.height, dpr: window.devicePixelRatio };
    });
    if (canvas === null) throw new Error('no canvas');
    // At dpr 1 with the canvas's CSS box its backing size, a screenshot pixel is a canvas pixel.
    expect(canvas, "the canvas's CSS box is its backing store, at dpr 1").toEqual({ x: 0, y: 0, w: this.layout.devW, h: this.layout.devH, dpr: 1 });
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

  /** The check after each test: no CSP violation but those a test vouched for, and no uncaught page error. */
  async expectClean(): Promise<void> {
    const log = await this.csp();
    expect(log.slice(this.allowed), 'no CSP violation').toEqual([]);
    expect(this.errors.slice(this.allowedErrors), 'no uncaught error in the page').toEqual([]);
  }
}

/** Launches this project's engine. */
async function launch(): Promise<Browser> {
  // Software GL (SwiftShader through ANGLE) stays available on a CPU-only runner, as in the browser project.
  if (ENGINE === 'chromium') return chromium.launch({ args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  return webkit.launch();
}

/** The engine for this file, and a fresh page per open(); every page a test opened is checked and closed after it. */
export function useBrowser(): { open(o?: OpenOptions): Promise<Game> } {
  let browser: Browser | null = null;
  const opened: GamePage[] = [];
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
  return {
    async open(o: OpenOptions = {}): Promise<Game> {
      if (browser === null) throw new Error('the browser is not launched (open() runs inside a test)');
      const g = await GamePage.open(browser, o);
      opened.push(g);
      return g;
    },
  };
}
