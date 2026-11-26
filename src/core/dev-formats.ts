// The Session's dev formats (plan: "Session API and agent interfaces",
// "Determinism and golden frames"; the page-size follow-up, "Split them out of
// the production entry"): the golden and annotated frames, the plane hashes and
// state()'s sim summary, which core/session.ts reads through SessionConfig
// devFormats.
//
// - Tests, tools, the browser harness and the dev and preview builds read
//   them. The production page never does: main.ts reads the frame as 'cells',
//   the copy path reads 'text', and state()'s readers (the debug HUD and the
//   agent hook) are dev-only. So main.ts passes DEV_FORMATS only behind
//   __DEV_TOOLS__, and a production build bundles none of this module and
//   none of the formats it reads (tests/build/dist.test.ts; tools/dist-check.ts
//   DEV_FORMAT_MARKS). Its constants are pure calls, as are the role names of
//   cells/annotate.ts, the plane list of cells/planes.ts and the default
//   golden header of cells/text.ts, so a page where nothing reads them drops
//   them. Core never reads the flag.
// - createSession here is core/session.ts createSession with them: every test,
//   tool and helper that reads them makes its Session through it (replay/run.ts,
//   tools/play.ts, the bots, web/harness.ts, the tests). The formats only read
//   the Session's current frame, or its sim and hit record, so a Session with
//   them serves everything else exactly as one without them
//   (tests/session/dev-formats.test.ts).

import { annotateFrame } from './cells/annotate.ts';
import { planeHashes } from './cells/planes.ts';
import { serializeFrame, type GoldenHeader } from './cells/text.ts';
import { GEN_HASH as FONT_HASH } from './font/glyphs.gen.ts';
import { BAM_TURN } from './math/angle.ts';
import { fnv1a32, hex32 } from './math/hash.ts';
import { Species } from './render/contracts.ts';
import type { HitRecord } from './render/hit-record.ts';
import { createSession as createBareSession, type ActorSummary, type DevFormats, type PickupSummary, type ProjectileSummary, type Session, type SessionConfig, type SimSummary, type WarningSummary } from './session.ts';
import { CreatureState, killCount, PICKUP_NAMES, pickupId, projectileId } from './sim/actors.ts';
import type { Sim } from './sim/state.ts';
import { NO_SLOT } from './sim/warn.ts';
import { TUNING } from './tuning.ts';
import { SPECIES_LETTERS } from './typeset/classes.ts';
import { paletteTexture } from './typeset/palette.ts';
import { GEN_HASH as RAMP_HASH } from './typeset/tone-ramp.gen.ts';

const PHASES = ['rest', 'active', 'wait', 'returning'] as const;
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
    if (a.pAlive[k] === 1) projectiles.push({ id: projectileId(a, k), x: a.pX[k] ?? 0, y: a.pY[k] ?? 0, z: a.pZ[k] ?? 0, fromPlayer: a.pFromPlayer[k] === 1 });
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

// Pure calls, so a production build, where nothing reads them, drops them.
/** Content hashes for golden headers; lut is '-' until typeset/edge-lut.ts exists (Stage 2). */
export const CONTENT_HASHES = /* @__PURE__ */ contentHashes();

/** The Session's dev formats (core/session.ts DevFormats). */
export const DEV_FORMATS: DevFormats = /* @__PURE__ */ Object.freeze<DevFormats>({
  golden: (cells, overlay, run) => serializeFrame(cells, { overlay, header: { ...run, ...CONTENT_HASHES } }),
  annotated: annotateFrame,
  planeHashes,
  summary: summarise,
});

/** core/session.ts createSession with the dev formats: the whole Session API, for tests, tools and the dev and preview builds. */
export function createSession(cfg: SessionConfig): Session {
  return createBareSession({ ...cfg, devFormats: DEV_FORMATS });
}
