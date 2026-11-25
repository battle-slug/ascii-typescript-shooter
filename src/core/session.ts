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
// - setOptions and setLayout re-render at the current tick and never touch the
//   sim. The degradation latch is off here: the degrade step is set explicitly.
// - snapshot() is the sim state (sim/state.ts) plus the render state (options,
//   degrade step, the flash governor, the actor pass's state between frames,
//   the shot record, the hit record), as deterministic bytes; restore()
//   validates before it changes anything, and a run on from it is the
//   uninterrupted run, frame for frame. Restored into another grid, it is a
//   layout change at the snapshot's tick, and the run on is that layout
//   change's, byte for byte.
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
//   creatures' health before and after, the sim's derived hurtN). Before every
//   typeset it fills the frame's HurtView (fillHurtView, at the frame's tick),
//   and hurtBorder reads it: the frame border's R15 cue for a player hit. It
//   lives for the session and holds ticks, so a layout change keeps it.
// - A probe view (dev only: the font-trial harness, trial/bakeoff.ts) is a
//   typesetter input the caller owns and changes between typesets; it never
//   touches the sim and is not in the snapshot.
// - The overlay holds the selected weapon and the aim mark (typeset/weapon.ts,
//   typeset/aim.ts) on every typeset, alive or dead: render() fills one
//   OverlayFrame from sim state that is already encoded (the weapon, the shared
//   fire cooldown, the muzzle count, health), so a re-render, a layout change
//   or a restore draws the same weapon with nothing new in the snapshot. A
//   session with a probe view (the dev bakeoff) draws neither. The frame's
//   ShotView comes from the shot record (fillShotView, at the frame's tick),
//   so the shot traces and impact marks (typeset/shots.ts) are drawn on every
//   typeset too, from the snapshot's record after a restore.
// - Every input from outside (level text, layout, options, intents, snapshot
//   bytes) is validated; a bad one throws SessionError and changes nothing.

import { annotateFrame, type FrameJSON } from './cells/annotate.ts';
import { createCellBuffer, createOverlayBuffer, type CellBuffer, type CellView, type OverlayBuffer, type OverlayView } from './cells/buffer.ts';
import { planeHashes, type PlaneHashes } from './cells/planes.ts';
import { serializeFrame, toClipboardText, type GoldenHeader } from './cells/text.ts';
import { GEN_HASH as FONT_HASH } from './font/glyphs.gen.ts';
import { governorNThr } from './layout/flash-area.ts';
import { presetDpr, presetLayout } from './layout/presets.ts';
import { fovFor, layoutError, solveLayout, type Layout, type LayoutRequest } from './layout/solve.ts';
import { parseLevel } from './level/format.ts';
import { BAM_TURN, createRenderYawSlot, INT32_MAX, INT32_MIN } from './math/angle.ts';
import { fnv1a32, hex32 } from './math/hash.ts';
import { checkOptionPatch, DEFAULT_RENDER_OPTIONS, DEGRADE_MAX, isDegradeStep, leverActive, optionBits, optionsFromBits, withOptions, type RenderOptions } from './options.ts';
import { castFrame, createCaster, type Caster } from './render/caster.ts';
import { createHurtView, createShotView, Species, type ProbeView } from './render/contracts.ts';
import { createFlashGovernor, decodeGovernor, encodeGovernor, governLights, type FlashGovernor } from './render/flash-governor.ts';
import { borderOn, createHitRecord, decodeHitRecord, encodeHitRecord, fillHurtView, hitBeforeTick, recordHits } from './render/hit-record.ts';
import { createProjection, renderYawOf } from './render/projection.ts';
import { createShotRecord, decodeShotRecord, encodeShotRecord, fillShotView, recordShots, SHOT_VIEW_ROWS } from './render/shot-record.ts';
import { PICKUP_NAMES, pickupId, projectileId } from './sim/actors.ts';
import type { TickIntent } from './sim/input.ts';
import { poseInto } from './sim/player.ts';
import { activeWarnIds, activeWarnings, firedWarnIds, NO_SLOT } from './sim/warn.ts';
import { createSim, decodeSimInto, encodeSim, simHash, stepSim, type Sim } from './sim/state.ts';
import { LAUNCHER_PERIOD_TICKS, MAX_RANGE, MAX_RANGE_CUT, RIFLE_PERIOD_TICKS, TUNING } from './tuning.ts';
import { GEN_HASH as RAMP_HASH } from './typeset/tone-ramp.gen.ts';
import { SPECIES_LETTERS } from './typeset/classes.ts';
import { paletteTexture } from './typeset/palette.ts';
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
  /** 1 the rapid-fire hitscan, 2 the projectile launcher. */
  readonly weapon: 1 | 2;
  /** The Tag.key1..3 bits held. */
  readonly keys: number;
  readonly alive: boolean;
  /** Immortal mode (TickIntent.toggleImmortal): while on, no hit lowers health or armor. */
  readonly immortal: boolean;
  /** Ticks until the weapon may fire again; shared by both weapons, so a switch keeps the last shot's recovery. */
  readonly fireCooldown: number;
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

export interface PickupSummary {
  readonly id: number;
  readonly kind: (typeof PICKUP_NAMES)[number];
  readonly x: number;
  readonly y: number;
  readonly taken: boolean;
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
   * The frame border shows a player hit: a hit landed within the last BORDER_TICKS ticks (render/hit-record.ts),
   * immortal mode's included. No allocation, so the page can read it on every upload.
   */
  readonly hurtBorder: boolean;
  /** The ids of the hitscan warnings in progress, in slot order (at most WARN_MAX), into out; returns how many. No allocation (the ?perf=1 warning log). */
  warnIds(out: Uint32Array): number;
  /** The ids of the warnings whose shot landed on the last sim tick, into out; returns how many. No allocation. */
  firedWarnIds(out: Uint32Array): number;
  step(intents: readonly TickIntent[] | TickIntent, opts?: StepOptions): void;
  /** Typesets the current tick again (no sim tick). */
  render(): void;
  frame(format: 'text'): string;
  frame(format: 'annotated'): FrameJSON;
  frame(format: 'cells'): CellView;
  frame(format: 'golden'): string;
  setOptions(o: Partial<RenderOptions> & { readonly degradeStep?: number }): void;
  setLayout(l: LayoutPresetId | LayoutInput): void;
  snapshot(): Uint8Array<ArrayBuffer>;
  restore(bytes: Uint8Array): void;
  state(): SimSummary;
  /** fnv1a32 of the sim state (sim/state.ts simHash). */
  simHash(): number;
  /** Per-plane hashes of the current frame. */
  planeHashes(): PlaneHashes;
}

export class SessionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SessionError';
  }
}

const PHASES = ['rest', 'active', 'wait', 'returning'] as const;
const CREATURE_STATES = ['unaware', 'alerted', 'attacking', 'dead'] as const;

/** The debug summary of a sim (allocates; never on the per-frame path). */
function summarise(sim: Sim): SimSummary {
  const b = sim.player.body;
  const w = sim.world.grid.w;
  const a = sim.act;
  const actors: ActorSummary[] = [];
  for (let i = 0; i < a.n; i++) {
    const c = a.cBody[i]!;
    const hitscan = a.cSpecies[i] === Species.hitscan;
    const state = CREATURE_STATES[a.cState[i] ?? 0] ?? 'dead';
    const windup = state !== 'attacking' ? 0 : hitscan ? (a.warn.count[i] ?? 0) : (a.cAttackT[i] ?? 0);
    actors.push({ id: a.cId[i] ?? 0, kind: hitscan ? 'gunner' : 'spitter', letter: hitscan ? SPECIES_LETTERS.hitscan : SPECIES_LETTERS.projectile, x: c.x, y: c.y, z: c.z, health: a.cHealth[i] ?? 0, state, windup });
  }
  const ws = a.warn;
  const warnings: WarningSummary[] = [];
  for (let s = 0; s < ws.slot.length; s++) {
    const i = ws.slot[s] ?? NO_SLOT;
    if (i !== NO_SLOT) warnings.push({ id: ws.id[i] ?? 0, attacker: a.cId[i] ?? 0, ticks: ws.count[i] ?? 0, slot: s });
  }
  const warnQueue = [...ws.queue.subarray(0, ws.qLen)].map((i) => a.cId[i] ?? 0);
  const hits = [...a.hitBy.subarray(0, a.hitN)];
  const projectiles: ProjectileSummary[] = [];
  for (let k = 0; k < a.pAlive.length; k++) {
    if (a.pAlive[k] === 1) projectiles.push({ id: projectileId(a, k), x: a.pX[k] ?? 0, y: a.pY[k] ?? 0, z: a.pZ[k] ?? 0, fromPlayer: a.pFromPlayer[k] === 1 });
  }
  const pickups: PickupSummary[] = [];
  for (let k = 0; k < a.nPickups; k++) pickups.push({ id: pickupId(a, k), kind: PICKUP_NAMES[a.kKind[k] ?? 0] ?? 'health', x: a.kX[k] ?? 0, y: a.kY[k] ?? 0, taken: a.kTaken[k] === 1 });
  return {
    tick: sim.tick,
    seed: sim.seed,
    player: {
      x: b.x, y: b.y, z: b.z, yaw: sim.player.yaw, yawDeg: (sim.player.yaw * 360) / BAM_TURN, health: a.health, armor: a.armor, ammo: a.ammo, weapon: a.weapon, keys: sim.keys,
      alive: a.health > 0, immortal: a.immortal === 1, fireCooldown: a.fireCooldown,
    },
    movers: sim.world.movers.map((m) => {
      const c = m.cells[0] ?? 0;
      return { kind: m.kind, phase: PHASES[m.phase], travel: m.travel, span: m.span, at: [c % w, Math.floor(c / w)] as const };
    }),
    actors,
    projectiles,
    pickups,
    warnings,
    warnQueue,
    hits,
  };
}

/** ASCII bytes of a string (core has no TextEncoder; the inputs are ASCII). */
function ascii(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

/** Content hashes for golden headers; lut is '-' until typeset/edge-lut.ts exists (Stage 2). */
export const CONTENT_HASHES = Object.freeze({
  font: FONT_HASH,
  ramp: RAMP_HASH,
  palette: hex32(fnv1a32(paletteTexture())),
  tuning: hex32(fnv1a32(ascii(JSON.stringify(TUNING)))),
  lut: '-',
});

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
const isBit = (v: unknown): boolean => v === 0 || v === 1;

function checkIntent(x: TickIntent, i: number): void {
  if (typeof x !== 'object' || x === null) throw new SessionError(`intent ${i} is not an object`);
  if (!isAxis(x.move)) throw new SessionError(`intent ${i}: move must be -1, 0 or 1`);
  if (!isAxis(x.strafe)) throw new SessionError(`intent ${i}: strafe must be -1, 0 or 1`);
  if (!Number.isInteger(x.turnBam) || x.turnBam < INT32_MIN || x.turnBam > INT32_MAX) throw new SessionError(`intent ${i}: turnBam must be an Int32`);
  if (!isBit(x.fire)) throw new SessionError(`intent ${i}: fire must be 0 or 1`);
  if (!isBit(x.use)) throw new SessionError(`intent ${i}: use must be 0 or 1`);
  if (x.weapon !== 0 && x.weapon !== 1 && x.weapon !== 2) throw new SessionError(`intent ${i}: weapon must be 0, 1 or 2`);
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
 * change's, byte for byte. The shot record (render/shot-record.ts
 * encodeShotRecord) holds world points and the hit record
 * (render/hit-record.ts encodeHitRecord: u32 player, u32 n, n × u32 creature
 * ticks) ticks, so both are kept. Version 3 added the render section;
 * version 4 the governor's area budget and fall spacing; version 5 the shot
 * record; version 6 the hit record, the size list and the shot record's 96
 * entries. A restore takes its own version only.
 */
export const SNAPSHOT_VERSION = 6;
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
  const phaseMs = new Float64Array(3);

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

  function goldenHeader(): GoldenHeader {
    return { replay: name, seed: sim.seed, layout: layoutName, degrade: degradeStep, ...CONTENT_HASHES };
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
        return annotateFrame(buf, overlay);
      case 'cells':
        return buf;
      case 'golden':
        return serializeFrame(buf, { overlay, header: goldenHeader() });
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
    get hurtBorder() {
      return borderOn(hits, sim.tick);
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
      // Its length, and a creature count equal to this level's.
      const hb = bytes.subarray(hq + 4);
      if (!decodeHitRecord(createHitRecord(sim.act.n), hb)) throw new SessionError('snapshot has a bad hit record');
      if (!isDegradeStep(step)) throw new SessionError('snapshot has a bad degrade step');
      const restored = optionsFromBits(bits);
      if (restored === null) throw new SessionError('snapshot has unknown option bits');
      const res = decodeSimInto(sim, bytes.subarray(SNAP_HEAD, SNAP_HEAD + n));
      if (!res.ok) throw new SessionError(`snapshot: ${res.reason}`);
      if (governor !== null) decodeGovernor(governor, gv);
      // World points and ticks: kept on any grid. Typesets read them and never write them, so they need no second decode below.
      decodeShotRecord(shots, sb);
      decodeHitRecord(hits, hb);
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
      // on is that layout change's, byte for byte.
      if (sameGrid) {
        untypeset = waiting;
        if (governor !== null) decodeGovernor(governor, gv);
        decodeActorRender(typesetter.actors, ar);
      }
    },
    state: () => summarise(sim),
    simHash: () => simHash(sim),
    planeHashes: () => planeHashes(buf, overlay),
  };
  return session;
}

/**
 * Fills the overlay passes' input for the frame of `sim`'s current tick:
 * - weapon: the selected weapon; 0 in the dev bakeoff (`hidden`), whose probe view stands in. A dead player keeps
 *   it, drawn as its frozen cooldown leaves it (playerFire runs only while alive): at rest, or still lowered;
 * - aim: the aim mark, but in the bakeoff (its reticle stands in);
 * - sinceShot: the frames since the selected weapon's own shot, while its cooldown is within its period (it equals
 *   the period on the frame after a shot) and the muzzle count shows a recent shot. The muzzle count is the
 *   player's shot recency (MUZZLE_TICKS, at least the longest kick), so a rifle selected after a launcher shot never
 *   kicks without a shot of its own; and a dead player's weapon never kicks (its cooldown freezes, the muzzle count
 *   does not); −1 for no kick;
 * - wait: the shared cooldown above the selected weapon's period, which lowers it (a rifle after a launcher shot
 *   rises to rest as the cooldown drains to 6, then fires in its own rhythm). A kick needs the cooldown within the
 *   period and a wait needs it above, so the two never meet.
 */
function overlayFrameInto(out: OverlayFrame, sim: Sim, hidden: boolean): void {
  const a = sim.act;
  const period = a.weapon === 1 ? RIFLE_PERIOD_TICKS : LAUNCHER_PERIOD_TICKS;
  out.weapon = hidden ? 0 : a.weapon;
  out.aim = hidden ? 0 : 1;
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
