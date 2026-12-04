// The Session's dev formats (plan: "Session API and agent interfaces",
// "Determinism and golden frames"; the page-size follow-up, "Split them out of
// the production entry"): the golden and annotated frames, the plane hashes,
// state()'s sim summary, and the snapshot codec behind snapshot(), restore()
// and simHash(), which core/session.ts reads through SessionConfig devFormats;
// and the map's golden (mapGolden), read from Session.map: the map in the
// view's lower-right corner (render/map-plate.ts, at the user's request,
// before Stage 2) is in no cell, so the frame goldens leave it out.
//
// - Tests, tools, the browser harness and the dev and preview builds read
//   them. The production page never does: main.ts reads the frame as 'cells',
//   the copy path reads 'text', state()'s readers (the debug HUD and the agent
//   hook) are dev-only, and nothing in the page snapshots, restores or hashes
//   the sim (the replay hashes, the twin restores, tools/play.ts and agents
//   through the hook do). So main.ts passes DEV_FORMATS only behind
//   __DEV_TOOLS__, and a production build bundles none of this module and
//   none of the formats it reads (tests/build/dist.test.ts; tools/dist-check.ts
//   DEV_FORMAT_MARKS, and SNAPSHOT_CODEC_MARKS for the codec's refusals). Its
//   constants are pure calls, as are the role names of cells/annotate.ts, the
//   plane list of cells/planes.ts and the default golden header of
//   cells/text.ts, so a page where nothing reads them drops them. Core never
//   reads the flag.
// - The codec reaches the Session's state through its SessionIO
//   (core/session.ts), which only a Session given the formats builds: the
//   sim, the flash governor, the actor pass's render state, the shot and hit
//   records and the grid's projection, the option bits, the degrade step and
//   the untypeset ticks, a restore's set() and the Session's typeset. Its bytes
//   are SNAPSHOT_VERSION's layout (core/session.ts).
// - createSession here is core/session.ts createSession with them: every test,
//   tool and helper that reads them makes its Session through it (replay/run.ts,
//   tools/play.ts, the bots, web/harness.ts, the tests). The frames, the plane
//   hashes and the summary only read the Session's current frame, or its sim
//   and hit record, and the codec writes only on a restore, so a Session with
//   them serves everything else exactly as one without them
//   (tests/session/dev-formats.test.ts).

import { annotateFrame } from './cells/annotate.ts';
import { planeHashes, type PlateView } from './cells/planes.ts';
import { B64, serializeFrame, type GoldenHeader } from './cells/text.ts';
import { GEN_HASH as FONT_HASH } from './font/glyphs.gen.ts';
import { BAM_TURN } from './math/angle.ts';
import { fnv1a32, hex32 } from './math/hash.ts';
import { isDegradeStep, optionsFromBits } from './options.ts';
import { Species } from './render/contracts.ts';
import { createFlashGovernor, decodeGovernor, encodeGovernor } from './render/flash-governor.ts';
import { createHitRecord, decodeHitRecord, encodeHitRecord, type HitRecord } from './render/hit-record.ts';
import { createShotRecord, decodeShotRecord, encodeShotRecord } from './render/shot-record.ts';
import {
  createSession as createBareSession,
  SessionError,
  SNAPSHOT_VERSION,
  type ActorSummary,
  type DevFormats,
  type PickupSummary,
  type ProjectileSummary,
  type Session,
  type SessionConfig,
  type SessionIO,
  type SimSummary,
  type WarningSummary,
} from './session.ts';
// After session.ts, which imports it first: the page's module graph holds this module (main.ts imports it, behind
// __DEV_TOOLS__) though its bundle keeps none of it, and an import ahead of session.ts would move render/map-plate.ts
// in the bundle.
import { mapScale } from './render/map-plate.ts';
import { ACTOR_HEADER_BYTES, CreatureState, killCount, PICKUP_NAMES, pickupId, projectileId } from './sim/actors.ts';
import { creatureByteOffset, decodeSimInto, encodeSim, simHash, simStateBytes, type Sim } from './sim/state.ts';
import { NO_SLOT } from './sim/warn.ts';
import { TUNING } from './tuning.ts';
import { actorRenderValid, decodeActorRender, encodeActorRender, resetActorRender } from './typeset/actor-pass.ts';
import { SPECIES_LETTERS } from './typeset/classes.ts';
import { paletteTexture } from './typeset/palette.ts';
import { GEN_HASH as RAMP_HASH } from './typeset/tone-ramp.gen.ts';

const PHASES = ['rest', 'active', 'wait', 'returning', 'open'] as const;
const CREATURE_STATES = ['unaware', 'alerted', 'attacking', 'dead'] as const;

/**
 * The debug summary of a sim, with immortal mode's ledger from its hit record (render/hit-record.ts): the hits since
 * the switch-on; the would-be health, the health at the switch-on less what those hits would have taken (armor
 * absorbing its usual share while the would-be armor lasts), below 0 too; and the would-be armor, the armor at the
 * switch-on less that share. No pickup moves either, and while the mode is off they read 0 hits and the real health
 * and armor. Allocates; never on the per-frame path.
 */
function summarise(sim: Sim, record: HitRecord): SimSummary {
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
    if (a.pAlive[k] === 1) projectiles.push({ id: projectileId(a, k), x: a.pX[k] ?? 0, y: a.pY[k] ?? 0, z: a.pZ[k] ?? 0, fromPlayer: a.pFromPlayer[k] !== 0, ...(a.pFromPlayer[k] === 2 ? { bomb: true } : {}) });
  }
  const pickups: PickupSummary[] = [];
  for (let k = 0; k < a.nPickups; k++) pickups.push({ id: pickupId(a, k), kind: PICKUP_NAMES[a.kKind[k] ?? 0] ?? 'health', x: a.kX[k] ?? 0, y: a.kY[k] ?? 0, taken: a.kTaken[k] === 1 });
  // The drops not yet taken, by creature, their entity ids continuing the pickups'.
  for (let i = 0; i < a.n; i++) {
    if (a.cState[i] === CreatureState.dead && a.cDrop[i] === 0) pickups.push({ id: pickupId(a, a.nPickups + i), kind: 'ammo', x: a.dX[i] ?? 0, y: a.dY[i] ?? 0, taken: false, from: a.cId[i] ?? 0 });
  }
  return {
    tick: sim.tick,
    seed: sim.seed,
    player: {
      x: b.x, y: b.y, z: b.z, yaw: sim.player.yaw, yawDeg: (sim.player.yaw * 360) / BAM_TURN, health: a.health, armor: a.armor, ammo: a.ammo, weapon: a.weapon, keys: sim.keys,
      alive: a.health > 0, immortal: a.immortal === 1, fireCooldown: a.fireCooldown, refill: a.refillT, shot: a.shotWeapon, struck: a.struck === 1, kills: killCount(a),
      immortalHits: record.immHits, wouldHealth: a.health - record.keptHealth, wouldArmor: a.armor - record.keptArmor,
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

/** The content hashes golden headers name. */
function contentHashes(): Readonly<Pick<GoldenHeader, 'font' | 'ramp' | 'palette' | 'tuning' | 'lut'>> {
  return Object.freeze({
    font: FONT_HASH,
    ramp: RAMP_HASH,
    palette: hex32(fnv1a32(paletteTexture())),
    tuning: hex32(fnv1a32(ascii(JSON.stringify(TUNING)))),
    lut: '-',
  });
}

// The snapshot codec (core/session.ts SNAPSHOT_VERSION's layout).
const SNAP_MAGIC = [0x47, 0x53, 0x45, 0x53] as const;
const SNAP_HEAD = 12;
const SNAP_TAIL = 13;
/** The render section's grid prefix: cols, rows, M. */
const RENDER_GRID = 6;

/** Session.snapshot(): the sim, the options, the degrade step, the untypeset ticks, the governor, the render section behind its grid, the shot record and the hit record. */
function encodeSnapshot(io: SessionIO): Uint8Array<ArrayBuffer> {
  const governor = io.governor;
  const p = io.proj;
  const s = encodeSim(io.sim);
  const gv = governor === null ? new Uint8Array(0) : encodeGovernor(governor);
  const ar = encodeActorRender(io.actors);
  const rn = RENDER_GRID + ar.length;
  const sr = encodeShotRecord(io.shots);
  const hr = encodeHitRecord(io.hits);
  const out = new Uint8Array(SNAP_HEAD + s.length + SNAP_TAIL + gv.length + 4 + rn + 4 + sr.length + 4 + hr.length);
  const v = new DataView(out.buffer);
  out.set(SNAP_MAGIC, 0);
  v.setUint32(4, SNAPSHOT_VERSION, true);
  v.setUint32(8, s.length, true);
  out.set(s, SNAP_HEAD);
  const t = SNAP_HEAD + s.length;
  v.setUint32(t, io.bits, true);
  v.setUint8(t + 4, io.step);
  v.setUint32(t + 5, io.waiting, true);
  v.setUint32(t + 9, gv.length, true);
  out.set(gv, t + SNAP_TAIL);
  const r = t + SNAP_TAIL + gv.length;
  v.setUint32(r, rn, true);
  v.setUint16(r + 4, p.N, true);
  v.setUint16(r + 6, p.rows, true);
  v.setUint16(r + 8, p.M, true);
  out.set(ar, r + 4 + RENDER_GRID);
  const q = r + 4 + rn;
  v.setUint32(q, sr.length, true);
  out.set(sr, q + 4);
  const h = q + 4 + sr.length;
  v.setUint32(h, hr.length, true);
  out.set(hr, h + 4);
  return out;
}

/**
 * Session.restore(): every section is checked before anything changes (a bad one throws SessionError), then the sim,
 * the governor, both records and the render section are decoded into the Session, the options, the degrade step and
 * the untypeset ticks set, and the restore's typeset run. On the snapshot's own grid the render state then goes back
 * to the snapshot's; on another grid the Session keeps what that typeset leaves, as a layout change does.
 */
function restoreSnapshot(io: SessionIO, bytes: Uint8Array): void {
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
  const { sim, governor } = io;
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
  if (optionsFromBits(bits) === null) throw new SessionError('snapshot has unknown option bits');
  const res = decodeSimInto(sim, bytes.subarray(SNAP_HEAD, SNAP_HEAD + n));
  if (!res.ok) throw new SessionError(`snapshot: ${res.reason}`);
  if (governor !== null) decodeGovernor(governor, gv);
  // World points, ticks and counts: kept on any grid. Typesets read them and never write them, so they need no second decode below.
  decodeShotRecord(io.shots, sb);
  decodeHitRecord(io.hits, hb, sim.act.immortal === 1, sim.act.armor);
  const p = io.proj;
  const sameGrid = v.getUint16(r + 4, true) === p.N && v.getUint16(r + 6, true) === p.rows && v.getUint16(r + 8, true) === p.M;
  // On another grid the latches carry, and the bearing-keyed offsets and the size list reset, as on a layout change.
  decodeActorRender(io.actors, ar);
  if (!sameGrid) resetActorRender(io.actors);
  io.set(bits, step, waiting);
  io.render();
  // On the snapshot's own grid that typeset only shows the restored state: the
  // render state goes back to the snapshot's, so the next typeset continues
  // from it as the source would. On another grid it is the typeset of a layout
  // change at this tick, and the session keeps all it leaves, as a layout
  // change does: the size list and the sticky offsets it latched afresh, the
  // latches it moved, the governor advanced by the untypeset ticks. So the run
  // on is that layout change's, byte for byte, but for the frames' layoutId,
  // which counts each session's own layouts.
  if (sameGrid) {
    io.set(bits, step, waiting);
    if (governor !== null) decodeGovernor(governor, gv);
    decodeActorRender(io.actors, ar);
  }
}

// Pure calls, so a production build, where nothing reads them, drops them.
/** Content hashes for golden headers; lut is '-' until typeset/edge-lut.ts exists (Stage 2). */
export const CONTENT_HASHES = /* @__PURE__ */ contentHashes();

/** The Session's dev formats (core/session.ts DevFormats). */
export const DEV_FORMATS: DevFormats = /* @__PURE__ */ Object.freeze<DevFormats>({
  golden: (cells, overlay, run) => serializeFrame(cells, { overlay, header: { ...run, ...CONTENT_HASHES } }),
  annotated: annotateFrame,
  planeHashes,
  summary: summarise,
  snapshot: encodeSnapshot,
  restore: restoreSnapshot,
  simHash: (io) => simHash(io.sim),
});

/** The map golden's format (tests/golden/map/<scene>.map.txt). */
export const MAP_FORMAT_VERSION = 1;

/** What a map golden's header names of its run. */
export interface MapGoldenRun {
  readonly replay: string;
  readonly tick: number;
  readonly layout: string;
}

const goldenToken = (key: string, v: string): string => {
  if (!/^[!-~]+$/.test(v)) throw new RangeError(`map golden header ${key}=${JSON.stringify(v)} must be non-empty printable ASCII without spaces`);
  return v;
};

/**
 * The map's golden (format MAP_FORMAT_VERSION; tests/golden/map/<scene>.map.txt): the plate the sink draws in the
 * view's lower-right corner (Session.map; render/map-plate.ts), LF line endings and a final newline:
 *
 *   map-format=1
 *   replay=<name> tick=<n> layout=<preset> size=<side, font px> k=<font px a world cell; '-' with no map>
 *   <size lines of size characters: '.' black, else the cell format's base-64 digit of the palette entry>
 *
 * So a golden's diff shows the map itself. Allocates; never on the per-frame path.
 */
export function mapGolden(map: { readonly plate: PlateView }, run: MapGoldenRun): string {
  const { size, px } = map.plate;
  if (!Number.isInteger(run.tick) || run.tick < 0) throw new RangeError(`map golden header tick=${run.tick} must be a tick`);
  const lines = [`map-format=${MAP_FORMAT_VERSION}`, `replay=${goldenToken('replay', run.replay)} tick=${run.tick} layout=${goldenToken('layout', run.layout)} size=${size} k=${size === 0 ? '-' : mapScale(size)}`];
  for (let t = 0; t < size; t++) {
    let row = '';
    for (let u = 0; u < size; u++) {
      const v = px[t * size + u] ?? 0;
      if (v > B64.length) throw new RangeError(`map plate value ${v} at (${u}, ${t}) is no palette entry + 1`);
      row += v === 0 ? '.' : B64[v - 1];
    }
    lines.push(row);
  }
  return `${lines.join('\n')}\n`;
}

/** core/session.ts createSession with the dev formats: the whole Session API, for tests, tools and the dev and preview builds. */
export function createSession(cfg: SessionConfig): Session {
  return createBareSession({ ...cfg, devFormats: DEV_FORMATS });
}
