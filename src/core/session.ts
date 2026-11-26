// The Session (plan: "Session API and agent interfaces"): the one DOM-free
// entry point. src/web/main.ts, the frame goldens, replay/run.ts, the tools
// (play, bench, alloc-check), the browser harness and window.__glyph all drive
// the game through it.
//
// - Lockstep: step() runs one sim tick per TickIntent and typesets once, at the
//   last tick (render 'last'), at every tick ('every'), or not at all ('none').
//   createLockstepClock is the manual clock: advance(n) runs n ticks with one
//   typeset per tick, telling its intent source which tick is the call's
//   first (a frame's first tick takes the keyboard's latches), and is a no-op
//   while paused.
// - The frame is the last typeset tick's, read as copy text, annotated JSON, the
//   cell view, or a golden frame whose header names the replay, seed, layout,
//   degrade step and content hashes.
// - The dev formats (core/dev-formats.ts DEV_FORMATS: the golden and annotated
//   frames, the plane hashes and state()'s summary) come in SessionConfig,
//   since the production page never reads them: main.ts passes them only
//   behind __DEV_TOOLS__, so production bundles none of their code (the
//   plan's page-size follow-up). Without them each throws SessionError; the
//   copy text, the cells, snapshots, the sim hash and every getter are the
//   same either way. Tests, tools and the dev and preview builds make their
//   Sessions with them (dev-formats.ts createSession).
// - setOptions and setLayout re-render at the current tick and never touch the
//   sim. The degradation latch is off here: the degrade step is set explicitly.
// - snapshot() is the sim state (sim/state.ts) plus the render state (options,
//   degrade step, the flash governor, the actor pass's state between frames,
//   the shot record, the hit record), as deterministic bytes; restore()
//   validates before it changes anything, and a run on from it is the
//   uninterrupted run, frame for frame. Restored into another grid, it is a
//   layout change at the snapshot's tick, and the run on is that layout
//   change's, byte for byte, but for its frames' layoutId (cells/buffer.ts
//   FrameMeta), which counts the session's own layouts.
// - The flash governor (render/flash-governor.ts) scales the sim's LightEvents
//   before every typeset, advanced by the ticks since the last one; it lives
//   for the session, so a layout change keeps its envelope.
// - The shot record (render/shot-record.ts) keeps the player's last shots from
//   the sim's derived shot report, read after every sim tick on every step()
//   path (one intent, a list, any render mode), so a batch misses none. It
//   lives for the session like the governor, and holds world points, so a
//   layout change keeps it.
// - The hit record (render/hit-record.ts) keeps each creature's and the
//   player's last hit tick, taken around every sim tick on the same paths (the
//   creatures' health before and after, the sim's derived hurtN), and immortal
//   mode's ledger: the hits since the switch-on and the health and armor the
//   mode kept off them (the sim's derived hurtDamage and hurtAbsorb). Before
//   every typeset it fills the frame's HurtView (fillHurtView, at the frame's
//   tick), and hurtBorder reads it: the frame border's R15 cue for a player
//   hit. immortalHits and wouldHealth read the ledger, the hits taken and the
//   would-be health of R22's immortal mode, and state() reads it too. It lives
//   for the session and holds ticks and counts, so a layout change keeps it.
// - A probe view (dev only: the font-trial harness, trial/bakeoff.ts) is a
//   typesetter input the caller owns and changes between typesets; it never
//   touches the sim and is not in the snapshot.
// - The overlay holds the selected weapon and the aim mark (typeset/weapon.ts,
//   typeset/aim.ts) on every typeset, alive or dead: render() fills one
//   OverlayFrame from sim state that is already encoded (the weapon, the shared
//   fire cooldown, the muzzle count, the strike bit, health), so a re-render, a
//   layout change or a restore draws the same weapon with nothing new in the
//   snapshot. A session with a probe view (the dev bakeoff) draws neither. The frame's
//   ShotView comes from the shot record (fillShotView, at the frame's tick),
//   so the shot traces and impact marks (typeset/shots.ts) are drawn on every
//   typeset too, from the snapshot's record after a restore.
// - Every input from outside (level text, layout, options, intents, snapshot
//   bytes) is validated; a bad one throws SessionError and changes nothing.

import type { FrameJSON } from './cells/annotate.ts';
import { createCellBuffer, createOverlayBuffer, type CellBuffer, type CellView, type OverlayBuffer, type OverlayView } from './cells/buffer.ts';
import type { PlaneHashes } from './cells/planes.ts';
import { toClipboardText, type GoldenHeader } from './cells/text.ts';
import { ammoStateOf } from './input/status.ts';
import { governorNThr } from './layout/flash-area.ts';
import { presetDpr, presetLayout } from './layout/presets.ts';
import { fovFor, layoutError, solveLayout, type Layout, type LayoutRequest } from './layout/solve.ts';
import { parseLevel } from './level/format.ts';
import { createRenderYawSlot, INT32_MAX, INT32_MIN } from './math/angle.ts';
import { checkOptionPatch, DEFAULT_RENDER_OPTIONS, DEGRADE_MAX, isDegradeStep, leverActive, optionBits, optionsFromBits, withOptions, type RenderOptions } from './options.ts';
import { castFrame, createCaster, type Caster } from './render/caster.ts';
import { createHurtView, createShotView, type ProbeView } from './render/contracts.ts';
import { createFlashGovernor, decodeGovernor, encodeGovernor, governLights, type FlashGovernor } from './render/flash-governor.ts';
import { borderOn, createHitRecord, decodeHitRecord, encodeHitRecord, fillHurtView, hitBeforeTick, recordHits, type HitRecord } from './render/hit-record.ts';
import { createProjection, renderYawOf } from './render/projection.ts';
import { createShotRecord, decodeShotRecord, encodeShotRecord, fillShotView, recordShots, SHOT_VIEW_ROWS } from './render/shot-record.ts';
import { ACTOR_HEADER_BYTES, killCount, type PICKUP_NAMES } from './sim/actors.ts';
import type { TickIntent } from './sim/input.ts';
import { poseInto } from './sim/player.ts';
import { activeWarnIds, activeWarnings, firedWarnIds } from './sim/warn.ts';
import { createSim, creatureByteOffset, decodeSimInto, encodeSim, simHash, simStateBytes, stepSim, type Sim } from './sim/state.ts';
import { FIST_PERIOD_TICKS, LAUNCHER_PERIOD_TICKS, MAX_RANGE, MAX_RANGE_CUT, RIFLE_PERIOD_TICKS } from './tuning.ts';
import { actorRenderValid, carryActorRender, decodeActorRender, encodeActorRender, resetActorRender } from './typeset/actor-pass.ts';
import { createTypesetter, typesetFrame, type OverlayFrame, type Typesetter } from './typeset/typesetter.ts';

/** A LAYOUT_PRESETS id (layout/presets.ts). */
export type LayoutPresetId = string;
/** A stage size in device pixels to solve, or an already solved (and settled) layout. */
export type LayoutInput = LayoutRequest | Layout;

export interface SessionConfig {
  /** The level text (levels/*.txt). */
  readonly level: string;
  /** uint32. */
  readonly seed: number;
  readonly layout: LayoutPresetId | LayoutInput;
  readonly options?: Partial<RenderOptions>;
  readonly degradeStep?: number;
  /** The replay name for golden headers ('-' when not from a replay). */
  readonly name?: string;
  /**
   * A clock in ms (performance.now in the browser and the tools) for phaseMs.
   * Never read by the sim; without it phaseMs stays 0.
   */
  readonly now?: () => number;
  /**
   * false runs without the flash governor (render/flash-governor.ts): the flash
   * checker's negative control only. Not a render option: no URL, key or
   * setOptions call can reach it.
   */
  readonly governor?: boolean;
  /**
   * Dev only: the font-trial harness's probe glyphs (trial/bakeoff.ts), drawn
   * by the actor pass; outside their reveal ticks the view is blank. Render
   * only: never in the sim, the snapshot or a replay.
   */
  readonly probe?: ProbeView;
  /**
   * The dev formats (core/dev-formats.ts DEV_FORMATS), which frame('golden'),
   * frame('annotated'), planeHashes() and state() read through; without them
   * each throws SessionError. The production page never reads them, and
   * main.ts passes them only behind __DEV_TOOLS__.
   */
  readonly devFormats?: DevFormats;
}

/** What a golden frame's header takes from the Session; the dev formats add the content hashes. */
export type GoldenRun = Pick<GoldenHeader, 'replay' | 'seed' | 'layout' | 'degrade'>;

/**
 * The Session's dev-only formats (core/dev-formats.ts DEV_FORMATS), for tests,
 * tools and the dev and preview builds. Each reads the Session's current frame,
 * or its sim and hit record, and never changes them.
 */
export interface DevFormats {
  /** frame('golden'): the composite frame as a golden frame (cells/text.ts serializeFrame), its header naming `run` and the content hashes. */
  golden(cells: CellView, overlay: OverlayView, run: GoldenRun): string;
  /** frame('annotated') (cells/annotate.ts annotateFrame). */
  annotated(cells: CellView, overlay: OverlayView): FrameJSON;
  /** planeHashes() (cells/planes.ts). */
  planeHashes(cells: CellView, overlay: OverlayView): PlaneHashes;
  /** state(): the debug summary of the sim, immortal mode's ledger read from the hit record (allocates; never on the per-frame path). */
  summary(sim: Sim, record: HitRecord): SimSummary;
}

/** Indices into Session.phaseMs. */
export const PhaseIndex = Object.freeze({ sim: 0, cast: 1, typeset: 2 } as const);

export interface SessionOptions extends RenderOptions {
  readonly degradeStep: number;
}

export type RenderMode = 'every' | 'last' | 'none';

export interface StepOptions {
  readonly render?: RenderMode;
}

export interface MoverSummary {
  readonly kind: 'door' | 'lift';
  readonly phase: 'rest' | 'active' | 'wait' | 'returning';
  readonly travel: number;
  readonly span: number;
  /** The mover's first cell, as [x, y]. */
  readonly at: readonly [number, number];
}

export interface PlayerSummary {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly yawDeg: number;
  readonly health: number;
  readonly armor: number;
  readonly ammo: number;
  /** 1 the rapid-fire hitscan, 2 the projectile launcher, 3 the fist. */
  readonly weapon: 1 | 2 | 3;
  /** The Tag.key1..3 bits held. */
  readonly keys: number;
  readonly alive: boolean;
  /**
   * Immortal mode (TickIntent.toggleImmortal): while on, nothing changes health or armor: no hit lowers them, and no
   * health or armor pickup is taken.
   */
  readonly immortal: boolean;
  /** Ticks until the weapon may fire or strike again; shared by every weapon, so a switch keeps the last shot's or strike's recovery. */
  readonly fireCooldown: number;
  /**
   * The refill count (sim/actors.ts stepRefill): the ticks the live player has been out of ammo, 1 on the tick the
   * last round goes, up to REFILL_TICKS on the tick before REFILL_AMMO rounds land; 0 with rounds, and kept once dead.
   */
  readonly refill: number;
  /** This tick's shot (the sim's shot report): 0 none (a fist's strike is no shot), 1 the rifle, 2 the launcher. */
  readonly shot: 0 | 1 | 2;
  /** The strike bit (sim/actors.ts): the player's last attack was the fist's strike, landed or not; a gun's shot clears it. */
  readonly struck: boolean;
  /** The creatures killed (Session.kills). */
  readonly kills: number;
  /** Immortal mode's hits (Session.immortalHits): those landed since the switch-on, at most LEDGER_MAX (render/hit-record.ts); 0 while the mode is off. */
  readonly immortalHits: number;
  /**
   * Immortal mode's would-be health (Session.wouldHealth): the health at the switch-on less what the hits since would
   * have taken (armor absorbing its usual share while the would-be armor lasts), below 0 too; no pickup moves it; the
   * real health while the mode is off.
   */
  readonly wouldHealth: number;
  /**
   * Immortal mode's would-be armor: the armor at the switch-on less the share the hits since would have taken from it
   * (their usual share, while it lasts; never below 0); no pickup moves it; the real armor while the mode is off. Kept
   * for agents; the page never shows it.
   */
  readonly wouldArmor: number;
}

/** A stand-in creature (sim/actors.ts). Its id is its entity id in the frame. */
export interface ActorSummary {
  readonly id: number;
  readonly kind: 'gunner' | 'spitter';
  /** Its identity letter (typeset/classes.ts SPECIES_LETTERS), lowercase. */
  readonly letter: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly health: number;
  readonly state: 'unaware' | 'alerted' | 'attacking' | 'dead';
  /** Ticks into the attack wind-up (0 unless attacking). */
  readonly windup: number;
}

export interface ProjectileSummary {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly fromPlayer: boolean;
}

/** A hitscan warning in progress (sim/warn.ts): the attacker's letter draws in reverse video. */
export interface WarningSummary {
  /** Unique per warning, increasing. */
  readonly id: number;
  /** The attacker's id (its entity id in the frame). */
  readonly attacker: number;
  /** Ticks since it began (0 on its first tick); the shot lands at WARN_TICKS. */
  readonly ticks: number;
  /** Its warn slot, 0..WARN_MAX − 1. */
  readonly slot: number;
}

/** A pickup: a level's (listed taken or not), or ammo a killed creature dropped where it fell (listed until taken). */
export interface PickupSummary {
  readonly id: number;
  readonly kind: (typeof PICKUP_NAMES)[number];
  readonly x: number;
  readonly y: number;
  readonly taken: boolean;
  /** A drop's: the id of the creature that dropped it. A level pickup has none. */
  readonly from?: number;
}

/** Debug truth for agents: what the sim knows, not what the frame shows. */
export interface SimSummary {
  readonly tick: number;
  readonly seed: number;
  readonly player: PlayerSummary;
  readonly movers: readonly MoverSummary[];
  /** Every creature, dead ones too, by id. */
  readonly actors: readonly ActorSummary[];
  /** The live projectiles, by id. */
  readonly projectiles: readonly ProjectileSummary[];
  readonly pickups: readonly PickupSummary[];
  /** The hitscan warnings in progress, by slot. */
  readonly warnings: readonly WarningSummary[];
  /** Attackers waiting for a warn slot, FIFO head first. */
  readonly warnQueue: readonly number[];
  /** Attackers whose hitscan shot hit the player on this tick. */
  readonly hits: readonly number[];
}

export interface Session {
  readonly tick: number;
  readonly layout: Layout;
  /** The preset id, or 'custom' for a measured size. */
  readonly layoutName: string;
  /** Frozen; the same object until the options or the degrade step change (the browser reads it every frame). */
  readonly options: SessionOptions;
  /** Typesets since creation (a lockstep check: one per tick in 'every'). */
  readonly typesets: number;
  /** [sim, cast, typeset] ms of the last step() or render(), by the injected clock (PhaseIndex). */
  readonly phaseMs: Float64Array;
  /** The overlay layer of the current frame (the GPU sink uploads it with frame('cells')). */
  readonly overlay: OverlayView;
  /** Hitscan warnings in progress (no allocation: the browser's degrade latch reads it every frame). */
  readonly activeWarnings: number;
  /** Immortal mode is on (no allocation, unlike state(), so the page can read it every frame). */
  readonly immortal: boolean;
  /**
   * The creatures killed: those in state dead, every one the player's kill (sim/actors.ts killCount). Counted from
   * the encoded sim state, so a restore restores it and nothing within a session resets it; no allocation, so the
   * page can read it on every upload.
   */
  readonly kills: number;
  /**
   * The out-of-ammo signal's state (core/input/status.ts ammoStateOf): one integer from the encoded player, its
   * health, ammo, weapon and refill count, so a restore restores it. 0 while the signal is off (LAUNCHER_AMMO + 1
   * rounds or more); low at 1 to LAUNCHER_AMMO; out at 0 with a gun or the fist in hand, with the seconds to the
   * refill; dead. No allocation, so the page can read it on every upload.
   */
  readonly ammoState: number;
  /**
   * The frame border shows a player hit: a hit landed within the last BORDER_TICKS ticks (render/hit-record.ts),
   * immortal mode's included. No allocation, so the page can read it on every upload.
   */
  readonly hurtBorder: boolean;
  /**
   * Immortal mode's hits: those landed on the player since the switch-on (render/hit-record.ts, its ledger), at most
   * LEDGER_MAX; 0 while the mode is off. A restore restores it. No allocation, so the page can read it on every upload.
   */
  readonly immortalHits: number;
  /**
   * Immortal mode's would-be health: the health at the switch-on less what the hits since would have taken (armor
   * absorbing its usual share while the would-be armor lasts), below 0 too; no pickup moves it; the real health while
   * the mode is off. A restore restores it. No allocation, so the page can read it on every upload.
   */
  readonly wouldHealth: number;
  /** The ids of the hitscan warnings in progress, in slot order (at most WARN_MAX), into out; returns how many. No allocation (the ?perf=1 warning log). */
  warnIds(out: Uint32Array): number;
  /** The ids of the warnings whose shot landed on the last sim tick, into out; returns how many. No allocation. */
  firedWarnIds(out: Uint32Array): number;
  step(intents: readonly TickIntent[] | TickIntent, opts?: StepOptions): void;
  /** Typesets the current tick again (no sim tick). */
  render(): void;
  frame(format: 'text'): string;
  /** A dev format: SessionError without SessionConfig.devFormats. */
  frame(format: 'annotated'): FrameJSON;
  frame(format: 'cells'): CellView;
  /** A dev format: SessionError without SessionConfig.devFormats. */
  frame(format: 'golden'): string;
  setOptions(o: Partial<RenderOptions> & { readonly degradeStep?: number }): void;
  setLayout(l: LayoutPresetId | LayoutInput): void;
  snapshot(): Uint8Array<ArrayBuffer>;
  restore(bytes: Uint8Array): void;
  /** Debug truth for agents (allocates). A dev format: SessionError without SessionConfig.devFormats. */
  state(): SimSummary;
  /** fnv1a32 of the sim state (sim/state.ts simHash). */
  simHash(): number;
  /** Per-plane hashes of the current frame. A dev format: SessionError without SessionConfig.devFormats. */
  planeHashes(): PlaneHashes;
}

export class SessionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SessionError';
  }
}

const RE_NAME = /^[!-~]{1,64}$/;

function resolveLayout(l: LayoutPresetId | LayoutInput): { layout: Layout; name: string } {
  if (typeof l === 'string') {
    const layout = presetLayout(l);
    if (layout === undefined) throw new SessionError(`unknown layout preset '${l.slice(0, 64)}'`);
    return { layout, name: l };
  }
  if (typeof l !== 'object' || l === null) throw new SessionError('layout must be a preset id or { devW, devH }');
  let layout: Layout;
  if ('cols' in l) layout = l;
  else {
    try {
      layout = solveLayout(l);
    } catch (err) {
      throw new SessionError(`bad layout size: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  const bad = layoutError(layout);
  if (bad !== null) throw new SessionError(`bad layout: ${bad}`);
  return { layout, name: 'custom' };
}

const isAxis = (v: unknown): boolean => v === -1 || v === 0 || v === 1;
/** TickIntent.strafe: a number, a multiple of 1/8 from −1 to 1 (so never a string, NaN or an infinity). */
const isStrafe = (v: unknown): boolean => typeof v === 'number' && Number.isInteger(v * 8) && v >= -1 && v <= 1;
const isBit = (v: unknown): boolean => v === 0 || v === 1;

function checkIntent(x: TickIntent, i: number): void {
  if (typeof x !== 'object' || x === null) throw new SessionError(`intent ${i} is not an object`);
  if (!isAxis(x.move)) throw new SessionError(`intent ${i}: move must be -1, 0 or 1`);
  if (!isStrafe(x.strafe)) throw new SessionError(`intent ${i}: strafe must be a multiple of 1/8 from -1 to 1`);
  if (!Number.isInteger(x.turnBam) || x.turnBam < INT32_MIN || x.turnBam > INT32_MAX) throw new SessionError(`intent ${i}: turnBam must be an Int32`);
  if (!isBit(x.fire)) throw new SessionError(`intent ${i}: fire must be 0 or 1`);
  if (!isBit(x.use)) throw new SessionError(`intent ${i}: use must be 0 or 1`);
  if (x.weapon !== 0 && x.weapon !== 1 && x.weapon !== 2 && x.weapon !== 3) throw new SessionError(`intent ${i}: weapon must be 0, 1, 2 or 3`);
  // Optional: an intent from before it has none, which is 0.
  if (x.toggleImmortal !== undefined && !isBit(x.toggleImmortal)) throw new SessionError(`intent ${i}: toggleImmortal must be 0 or 1`);
}

/**
 * Snapshot layout: "GSES", version, sim length, sim bytes, option bits, degrade
 * step, ticks since the last typeset, governor length, governor bytes (0
 * without one), render length, render bytes, shot-record length, shot-record
 * bytes, hit-record length, hit-record bytes (the last section). The render
 * section is the actor pass's state between frames (typeset/actor-pass.ts
 * encodeActorRender: the crowd's sticky offsets, the approach and pickup-form
 * latches, the art's size list) behind the grid it was typeset on (u16 cols,
 * rows, M). Restored into another grid, the snapshot is a layout change at its
 * tick: the latches carry, the sticky offsets and the size list start afresh,
 * the restore's typeset latches them on the new grid as the layout change's
 * typeset does, and the session keeps all that typeset leaves, the governor
 * advanced by the untypeset ticks too, so the run on from it is the layout
 * change's, byte for byte, but for its frames' layoutId, which counts the
 * session's own layouts. The shot record (render/shot-record.ts
 * encodeShotRecord) holds world points and the hit record
 * (render/hit-record.ts encodeHitRecord: u32 player, u32 n, n × u32 creature
 * ticks, then immortal mode's ledger, u32 hits, u32 health kept, u32 armor
 * kept) ticks and counts, so both are kept. A restore takes only a ledger the
 * snapshot's own sim can hold, against its immortal mode and armor. Version 3
 * added the render section; version 4 the governor's area budget and fall
 * spacing; version 5 the shot record; version 6 the hit record, the size list
 * and the shot record's 96 entries; version 7 the ledger. A restore takes its
 * own version only.
 */
export const SNAPSHOT_VERSION = 7;
const SNAP_MAGIC = [0x47, 0x53, 0x45, 0x53] as const;
const SNAP_HEAD = 12;
const SNAP_TAIL = 13;
/** The render section's grid prefix: cols, rows, M. */
const RENDER_GRID = 6;

export function createSession(cfg: SessionConfig): Session {
  const parsed = parseLevel(cfg.level);
  if (!parsed.ok) throw new SessionError(`level error at ${parsed.line}:${parsed.col}: ${parsed.reason}`);
  if (!Number.isInteger(cfg.seed) || cfg.seed < 0 || cfg.seed > 0xffffffff) throw new SessionError('seed must be a uint32');
  const name = cfg.name ?? '-';
  if (!RE_NAME.test(name)) throw new SessionError('name must be 1-64 printable ASCII characters without spaces');
  let degradeStep = cfg.degradeStep ?? 0;
  if (!isDegradeStep(degradeStep)) throw new SessionError(`degradeStep must be an integer in 0..${DEGRADE_MAX}`);
  const bad = checkOptionPatch(cfg.options ?? {});
  if (bad !== null) throw new SessionError(bad);
  let options = withOptions(DEFAULT_RENDER_OPTIONS, cfg.options ?? {});
  let { layout, name: layoutName } = resolveLayout(cfg.layout);

  const sim: Sim = createSim(parsed.level, cfg.seed);
  // The flash governor is render state that survives layout changes; it scales the sim's lights before the light pass.
  const governor: FlashGovernor | null = cfg.governor === false ? null : createFlashGovernor(sim.lights.sources.length);
  /** The player's last shots (render state like the governor: recorded after every sim tick, in the snapshot). */
  const shots = createShotRecord();
  /** Each creature's and the player's last hit (render state like the shot record: taken around every sim tick, in the snapshot). */
  const hits = createHitRecord(sim.act.n);
  /** The frame's hit cues, refilled from the hit record before every typeset. */
  const hurt = createHurtView(sim.act.n);
  /** Sim ticks since the last typeset (the governor's elapsed ticks; 0 for a re-render). */
  let untypeset = 0;
  let layoutId = 0;
  let caster: Caster = createCaster(createProjection(1, 1, 90)); // replaced by regrid()
  /** The sim's views never grow: the typesetter is sized for them once per layout. */
  const viewCaps = { actors: sim.actors.capacity, projectiles: sim.projectiles.capacity, pickups: sim.pickups.capacity };
  let typesetter: Typesetter = createTypesetter(caster, viewCaps);
  let buf: CellBuffer = createCellBuffer({ cols: 1, rows: 1 });
  let overlay: OverlayBuffer = createOverlayBuffer(1, 1);
  let typesets = 0;
  const now = cfg.now;
  const probe = cfg.probe;
  const dev = cfg.devFormats;
  const phaseMs = new Float64Array(3);

  /** The dev formats, for `what`; SessionError for a Session made without them. */
  function devFormats(what: string): DevFormats {
    if (dev === undefined) throw new SessionError(`${what} needs the dev formats (core/dev-formats.ts)`);
    return dev;
  }

  /**
   * A column, row or FOV change rebuilds M, the direction table and the
   * column-keyed buffers. Everything is built before anything is replaced, so
   * a throw leaves the session as it was.
   */
  function regrid(next: Layout, force: boolean): void {
    if (!force && next.cols === layout.cols && next.rows === layout.rows && fovFor(next) === fovFor(layout)) {
      layout = next;
      return;
    }
    let built: { caster: Caster; typesetter: Typesetter; buf: CellBuffer; overlay: OverlayBuffer };
    try {
      const proj = createProjection(next.cols, next.rows, fovFor(next));
      const c = createCaster(proj);
      built = { caster: c, typesetter: createTypesetter(c, viewCaps), buf: createCellBuffer({ cols: next.cols, rows: next.rows, M: proj.M }), overlay: createOverlayBuffer(next.cols, next.rows) };
      // The BANDS latches persist across layout changes; only the bearing-keyed sticky offsets and the size list reset.
      carryActorRender(typesetter.actors, built.typesetter.actors);
    } catch (err) {
      throw new SessionError(`bad layout: ${err instanceof Error ? err.message : String(err)}`);
    }
    layout = next;
    layoutId = (layoutId + 1) & 0xffff;
    ({ caster, typesetter, buf, overlay } = built);
  }

  // The frame path's objects, rewritten in place every typeset.
  const pose = { x: 0.5, y: 0.5, eyeZ: 0.5 };
  const rySlot = createRenderYawSlot();
  /** nThr: the governor's threshold for the live layout (a non-preset layout is taken at DPR 1, the strictest), set on each layout change. */
  const governView = { proj: caster.proj, pose, col0: 0, nThr: governorNThr(layout, presetDpr(layoutName)) };
  /** The `options` getter's object, rebuilt only when the options or the degrade step change. */
  let optionsView: SessionOptions | null = null;
  /** The overlay passes' input, refilled before every typeset (overlayFrameInto, and the shot record's view). */
  const view: OverlayFrame = { weapon: 1, sinceShot: -1, wait: 0, aim: 1, shots: createShotView(SHOT_VIEW_ROWS) };

  function render(): void {
    const c0 = now === undefined ? 0 : now();
    const ry = renderYawOf(caster.proj, sim.player, rySlot);
    poseInto(sim.player, pose);
    castFrame(caster, sim.world.grid, pose, ry, leverActive(degradeStep, 'degrade.rangeCut') ? MAX_RANGE_CUT : MAX_RANGE);
    const c1 = now === undefined ? 0 : now();
    let events = sim.lights.events;
    let count = sim.lights.count;
    if (governor !== null) {
      governView.proj = caster.proj;
      governView.col0 = ry.col0;
      governLights(governor, events, count, governView, untypeset);
      events = governor.events;
      count = governor.count;
    }
    untypeset = 0;
    overlayFrameInto(view, sim, probe !== undefined);
    fillShotView(shots, sim.tick, view.shots);
    fillHurtView(hits, sim, sim.tick, hurt);
    typesetFrame(typesetter, caster, sim.world.grid, pose, ry, events, count, sim.tick, layoutId, buf, optionBits(options), degradeStep, sim.actors, sim.projectiles, sim.pickups, probe, overlay, view, hurt);
    const c2 = now === undefined ? 0 : now();
    phaseMs[PhaseIndex.cast] = (phaseMs[PhaseIndex.cast] ?? 0) + (c1 - c0);
    phaseMs[PhaseIndex.typeset] = (phaseMs[PhaseIndex.typeset] ?? 0) + (c2 - c1);
    typesets += 1;
  }

  /** Runs one tick and records its shot and its hits, timing it. */
  function tick(intent: TickIntent): void {
    const s0 = now === undefined ? 0 : now();
    hitBeforeTick(hits, sim);
    stepSim(sim, intent);
    recordShots(shots, sim);
    recordHits(hits, sim);
    untypeset += 1;
    const s1 = now === undefined ? 0 : now();
    phaseMs[PhaseIndex.sim] = (phaseMs[PhaseIndex.sim] ?? 0) + (s1 - s0);
  }

  regrid(layout, true);
  render();
  phaseMs.fill(0);

  function frame(format: 'text'): string;
  function frame(format: 'annotated'): FrameJSON;
  function frame(format: 'cells'): CellView;
  function frame(format: 'golden'): string;
  function frame(format: 'text' | 'annotated' | 'cells' | 'golden'): string | FrameJSON | CellView {
    switch (format) {
      case 'text':
        return toClipboardText(buf, overlay);
      case 'annotated':
        return devFormats("frame('annotated')").annotated(buf, overlay);
      case 'cells':
        return buf;
      case 'golden':
        return devFormats("frame('golden')").golden(buf, overlay, { replay: name, seed: sim.seed, layout: layoutName, degrade: degradeStep });
      default:
        throw new SessionError(`unknown frame format '${String(format).slice(0, 32)}'`);
    }
  }

  const session: Session = {
    get tick() {
      return sim.tick;
    },
    get layout() {
      return layout;
    },
    get layoutName() {
      return layoutName;
    },
    get options() {
      if (optionsView === null) optionsView = Object.freeze({ ...options, degradeStep });
      return optionsView;
    },
    get typesets() {
      return typesets;
    },
    phaseMs,
    get overlay() {
      return overlay;
    },
    get activeWarnings() {
      return activeWarnings(sim.act.warn);
    },
    get immortal() {
      return sim.act.immortal === 1;
    },
    get kills() {
      return killCount(sim.act);
    },
    get ammoState() {
      const a = sim.act;
      return ammoStateOf(a.health > 0, a.ammo, a.weapon, a.refillT);
    },
    get hurtBorder() {
      return borderOn(hits, sim.tick);
    },
    get immortalHits() {
      return hits.immHits;
    },
    get wouldHealth() {
      return sim.act.health - hits.keptHealth;
    },
    warnIds: (out) => activeWarnIds(sim.act.warn, out),
    firedWarnIds: (out) => firedWarnIds(sim.act.warn, out),
    step(intents, opts) {
      const mode = opts?.render ?? 'last';
      if (mode !== 'every' && mode !== 'last' && mode !== 'none') throw new SessionError(`render must be 'every', 'last' or 'none'`);
      phaseMs.fill(0);
      if (!Array.isArray(intents)) {
        const one = intents as TickIntent;
        checkIntent(one, 0);
        tick(one);
        if (mode !== 'none') render();
        return;
      }
      const list = intents as readonly TickIntent[];
      for (let i = 0; i < list.length; i++) checkIntent(list[i] as TickIntent, i);
      if (mode === 'every') {
        for (let i = 0; i < list.length; i++) {
          tick(list[i] as TickIntent);
          render();
        }
        return;
      }
      const s0 = now === undefined ? 0 : now();
      for (let i = 0; i < list.length; i++) {
        hitBeforeTick(hits, sim);
        stepSim(sim, list[i] as TickIntent);
        recordShots(shots, sim);
        recordHits(hits, sim);
      }
      untypeset += list.length;
      const s1 = now === undefined ? 0 : now();
      phaseMs[PhaseIndex.sim] = s1 - s0;
      if (mode === 'last' && list.length > 0) render();
    },
    render() {
      phaseMs.fill(0);
      render();
    },
    frame,
    setOptions(o) {
      const bad = checkOptionPatch(o, ['degradeStep']);
      if (bad !== null) throw new SessionError(bad);
      const step = o.degradeStep ?? degradeStep;
      if (!isDegradeStep(step)) throw new SessionError(`degradeStep must be an integer in 0..${DEGRADE_MAX}`);
      options = withOptions(options, o);
      degradeStep = step;
      optionsView = null;
      render();
    },
    setLayout(l) {
      const next = resolveLayout(l);
      regrid(next.layout, false);
      layoutName = next.name;
      governView.nThr = governorNThr(layout, presetDpr(layoutName));
      render();
    },
    snapshot() {
      const s = encodeSim(sim);
      const gv = governor === null ? new Uint8Array(0) : encodeGovernor(governor);
      const ar = encodeActorRender(typesetter.actors);
      const rn = RENDER_GRID + ar.length;
      const sr = encodeShotRecord(shots);
      const hr = encodeHitRecord(hits);
      const out = new Uint8Array(SNAP_HEAD + s.length + SNAP_TAIL + gv.length + 4 + rn + 4 + sr.length + 4 + hr.length);
      const v = new DataView(out.buffer);
      out.set(SNAP_MAGIC, 0);
      v.setUint32(4, SNAPSHOT_VERSION, true);
      v.setUint32(8, s.length, true);
      out.set(s, SNAP_HEAD);
      const t = SNAP_HEAD + s.length;
      v.setUint32(t, optionBits(options), true);
      v.setUint8(t + 4, degradeStep);
      v.setUint32(t + 5, untypeset, true);
      v.setUint32(t + 9, gv.length, true);
      out.set(gv, t + SNAP_TAIL);
      const r = t + SNAP_TAIL + gv.length;
      v.setUint32(r, rn, true);
      v.setUint16(r + 4, caster.proj.N, true);
      v.setUint16(r + 6, caster.proj.rows, true);
      v.setUint16(r + 8, caster.proj.M, true);
      out.set(ar, r + 4 + RENDER_GRID);
      const q = r + 4 + rn;
      v.setUint32(q, sr.length, true);
      out.set(sr, q + 4);
      const h = q + 4 + sr.length;
      v.setUint32(h, hr.length, true);
      out.set(hr, h + 4);
      return out;
    },
    restore(bytes) {
      if (!(bytes instanceof Uint8Array) || bytes.length < SNAP_HEAD + SNAP_TAIL) throw new SessionError('not a session snapshot (too short)');
      const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      for (let i = 0; i < SNAP_MAGIC.length; i++) if (bytes[i] !== SNAP_MAGIC[i]) throw new SessionError('not a session snapshot (bad magic)');
      const version = v.getUint32(4, true);
      if (version !== SNAPSHOT_VERSION) throw new SessionError(`unsupported snapshot version ${version}: this build restores version ${SNAPSHOT_VERSION} only`);
      const n = v.getUint32(8, true);
      if (bytes.length < SNAP_HEAD + n + SNAP_TAIL) throw new SessionError('snapshot length does not match its header');
      const t = SNAP_HEAD + n;
      const gn = v.getUint32(t + 9, true);
      const r = t + SNAP_TAIL + gn;
      if (bytes.length < r + 4) throw new SessionError('snapshot length does not match its header');
      const rn = v.getUint32(r, true);
      const q = r + 4 + rn;
      if (bytes.length < q + 4 || rn < RENDER_GRID) throw new SessionError('snapshot length does not match its header');
      const qn = v.getUint32(q, true);
      const hq = q + 4 + qn;
      if (bytes.length < hq + 4) throw new SessionError('snapshot length does not match its header');
      // The hit record ends the snapshot.
      const hn = v.getUint32(hq, true);
      if (bytes.length !== hq + 4 + hn) throw new SessionError('snapshot length does not match its header');
      const bits = v.getUint32(t, true);
      const step = v.getUint8(t + 4);
      const waiting = v.getUint32(t + 5, true);
      const gv = bytes.subarray(t + SNAP_TAIL, r);
      if (governor === null ? gn !== 0 : !decodeGovernor(createFlashGovernor(governor.sources), gv)) throw new SessionError('snapshot has a bad flash governor state');
      const ar = bytes.subarray(r + 4 + RENDER_GRID, q);
      if (!actorRenderValid(ar)) throw new SessionError('snapshot has a bad render state');
      const sb = bytes.subarray(q + 4, hq);
      if (!decodeShotRecord(createShotRecord(), sb)) throw new SessionError('snapshot has a bad shot record');
      // Its length, a creature count equal to this level's, and a ledger the snapshot's own sim can hold: its immortal
      // mode and armor, the actor header's u8 @17 and i32 @4, read only from a sim section of this level's length
      // (from any other, off with no armor, which only an empty ledger passes; decodeSimInto then refuses it).
      const hb = bytes.subarray(hq + 4);
      const fits = n === simStateBytes(sim);
      const ah = SNAP_HEAD + creatureByteOffset(sim, 0) - ACTOR_HEADER_BYTES;
      if (!decodeHitRecord(createHitRecord(sim.act.n), hb, fits && v.getUint8(ah + 17) === 1, fits ? v.getInt32(ah + 4, true) : 0)) throw new SessionError('snapshot has a bad hit record');
      if (!isDegradeStep(step)) throw new SessionError('snapshot has a bad degrade step');
      const restored = optionsFromBits(bits);
      if (restored === null) throw new SessionError('snapshot has unknown option bits');
      const res = decodeSimInto(sim, bytes.subarray(SNAP_HEAD, SNAP_HEAD + n));
      if (!res.ok) throw new SessionError(`snapshot: ${res.reason}`);
      if (governor !== null) decodeGovernor(governor, gv);
      // World points, ticks and counts: kept on any grid. Typesets read them and never write them, so they need no second decode below.
      decodeShotRecord(shots, sb);
      decodeHitRecord(hits, hb, sim.act.immortal === 1, sim.act.armor);
      const p = caster.proj;
      const sameGrid = v.getUint16(r + 4, true) === p.N && v.getUint16(r + 6, true) === p.rows && v.getUint16(r + 8, true) === p.M;
      // On another grid the latches carry, and the bearing-keyed offsets and the size list reset, as on a layout change.
      decodeActorRender(typesetter.actors, ar);
      if (!sameGrid) resetActorRender(typesetter.actors);
      options = restored;
      degradeStep = step;
      optionsView = null;
      untypeset = waiting;
      render();
      // On the snapshot's own grid that typeset only shows the restored state: the
      // render state goes back to the snapshot's, so the next typeset continues
      // from it as the source would. On another grid it is the typeset of a layout
      // change at this tick, and the session keeps all it leaves, as a layout
      // change does: the size list and the sticky offsets it latched afresh, the
      // latches it moved, the governor advanced by the untypeset ticks. So the run
      // on is that layout change's, byte for byte, but for the frames' layoutId,
      // which counts each session's own layouts.
      if (sameGrid) {
        untypeset = waiting;
        if (governor !== null) decodeGovernor(governor, gv);
        decodeActorRender(typesetter.actors, ar);
      }
    },
    state: () => devFormats('state()').summary(sim, hits),
    simHash: () => simHash(sim),
    planeHashes: () => devFormats('planeHashes()').planeHashes(buf, overlay),
  };
  return session;
}

/**
 * Fills the overlay passes' input for the frame of `sim`'s current tick:
 * - weapon: the selected weapon; 0 in the dev bakeoff (`hidden`), whose probe view stands in. A dead player keeps
 *   it, drawn as its frozen cooldown leaves it (playerFire runs only while alive): at rest, or still lowered;
 * - aim: the aim mark, but in the bakeoff (its reticle stands in);
 * - a gun's sinceShot: the frames since the selected weapon's own shot, while its cooldown is within its period (it
 *   equals the period on the frame after a shot) and the muzzle count shows a recent shot. The muzzle count is the
 *   player's shot recency (MUZZLE_TICKS, at least the longest kick), so a rifle selected after a launcher shot, or
 *   after a strike, which lights none, never kicks without a shot of its own; and a dead player's weapon never kicks
 *   (its cooldown freezes, the muzzle count does not); −1 for no kick;
 * - a gun's wait: the shared cooldown above the selected weapon's period, which lowers it (a rifle after a launcher
 *   shot rises to rest as the cooldown drains to 6, then fires in its own rhythm). A kick needs the cooldown within
 *   the period and a wait needs it above, so the two never meet;
 * - the fist's, from the strike bit, which a strike sets and a gun's shot clears: while it is set, sinceShot is the
 *   ticks since the strike (FIST_PERIOD_TICKS less the cooldown, while that is above 0 and the player alive) and
 *   wait 0; while it is clear, the cooldown left is a gun's, and the fist draws no strike: it is lowered by the whole
 *   cooldown and rises to rest as it drains to 0, when the fist may strike. So a gun's cooldown running out plays no
 *   blow, and a dead player's fist rests.
 */
function overlayFrameInto(out: OverlayFrame, sim: Sim, hidden: boolean): void {
  const a = sim.act;
  out.weapon = hidden ? 0 : a.weapon;
  out.aim = hidden ? 0 : 1;
  if (a.weapon === 3) {
    const struck = a.struck === 1;
    out.sinceShot = struck && a.health > 0 && a.fireCooldown > 0 && a.fireCooldown <= FIST_PERIOD_TICKS ? FIST_PERIOD_TICKS - a.fireCooldown : -1;
    out.wait = struck ? 0 : a.fireCooldown;
    return;
  }
  const period = a.weapon === 1 ? RIFLE_PERIOD_TICKS : LAUNCHER_PERIOD_TICKS;
  out.sinceShot = a.health > 0 && sim.lights.muzzle > 0 && a.fireCooldown > 0 && a.fireCooldown <= period ? period - a.fireCooldown : -1;
  out.wait = a.fireCooldown > period ? a.fireCooldown - period : 0;
}

// ---------------------------------------------------------------------------
// Lockstep: the manual clock

export interface LockstepClock {
  readonly paused: boolean;
  pause(): void;
  resume(): void;
  /** Runs `ticks` ticks, one typeset each, unless paused. Returns the ticks run. */
  advance(ticks: number): number;
}

/**
 * A manual clock over a session: each tick takes `next(first)` as its intent,
 * runs one sim tick, typesets, then calls `onFrame` (the browser uploads and
 * draws there). `first` is true only for each advance() call's first tick, as
 * for a frame's first tick, which takes the keyboard's latched edges
 * (sim/input.ts takeIntent; main.ts advance(n, 'keys')).
 */
export function createLockstepClock(session: Session, next: (first: boolean) => TickIntent, onFrame?: () => void): LockstepClock {
  let paused = false;
  return {
    get paused() {
      return paused;
    },
    pause() {
      paused = true;
    },
    resume() {
      paused = false;
    },
    advance(ticks) {
      if (!Number.isInteger(ticks) || ticks < 0) throw new SessionError('advance(ticks) needs a non-negative integer');
      if (paused) return 0;
      for (let i = 0; i < ticks; i++) {
        session.step(next(i === 0), { render: 'every' });
        onFrame?.();
      }
      return ticks;
    },
  };
}
