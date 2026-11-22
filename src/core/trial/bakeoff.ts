// The font-trial harness (task 0.3; docs/testing/device-protocol.md "Setup"),
// dev and preview builds only. It drives the bakeoff scene (levels/bakeoff.txt)
// through a Session created with its `probe`:
//
// - The views: the level's 3 `view` things, in order alone, brick and tone
//   flankers, sharing the player's start and facing a multiple of 90°. A
//   view's slots are BAKEOFF_DISTANCE cells ahead at 0°, ±2° and ±4° from its
//   facing (positive is screen-right); the level's `letter` things mark them.
// - show(): one glyph at one slot, at eye height (the horizon row), in the
//   role that may draw it (probeRoleFor: a creature letter, a reserved
//   glyph's owner, or a pickup for a shared look-alike), every glyph in one
//   colour (a lit unaware creature's), so only the shape tells a pair apart
//   and the case. A letter is a creature letter, so the actor pass outlines it.
//   The reticle, `>` `<` two rows above and below the 0° slot, stays while the
//   view is blank. A new selection blanks the view.
// - intent(): the tick intent that turns the player to the selected view (one
//   tick), then idle: in bakeoff mode it replaces the controls.
// - reveal(tick): pressed while tick is the current frame, it shows the view on
//   ticks tick+1 .. tick+BAKEOFF_REVEAL_TICKS (250 ms), then blanks it: the
//   window is in sim ticks, so the browser, lockstep and Node agree.
// - The trials (trial/trials.ts generateTrials(seed)) and the log: each
//   trial's number, glyph, slot position, font id and reveal ticks, as JSON
//   (TRIAL_LOG_FORMAT). The tester's answers go on the printed sheet.

import { Role, ROLE_RULES } from '../cells/roles.ts';
import { parseLevel, type Level } from '../level/format.ts';
import { BAM_TURN, simYaw, yawDiff, type SimYaw } from '../math/angle.ts';
import { createProbeView, ProbeFlag, type ProbeView } from '../render/contracts.ts';
import { IDLE_INTENT, type TickIntent } from '../sim/input.ts';
import { EYE_HEIGHT } from '../tuning.ts';
import { Family, SHADES } from '../typeset/palette.gen.ts';
import { creatureVisibility, visShade } from '../typeset/visibility.ts';
import { ECCENTRICITIES, FLANKERS, generateTrials, IDENTITY_CANDIDATES, RESERVED_PAIRS, TRIAL_COUNT, type Eccentricity, type Flanker, type Trial } from './trials.ts';

/** Ticks a reveal shows the view (250 ms at 60 Hz). */
export const BAKEOFF_REVEAL_TICKS = 15;
/** Cells from a view to its slots, along its facing. */
export const BAKEOFF_DISTANCE = 12;
/** The trial log's format id (tools/dist-check.ts forbids it in production). */
export const TRIAL_LOG_FORMAT = 'font-trial-v1';

/** tan of each eccentricity (src/core has no Math.tan; tests/trial/bakeoff.test.ts checks them). */
const TAN: Readonly<Record<Eccentricity, number>> = Object.freeze({ [-4]: -0.06992681194351041, [-2]: -0.03492076949174773, 0: 0, 2: 0.03492076949174773, 4: 0.06992681194351041 });
/** Unit facing vectors for 0°, 90°, 180° and 270° (0 = +x, 90 = +y). */
const FACING: readonly (readonly [number, number])[] = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
];
/** Height digits are 1/16 cell. */
const HEIGHT_UNITS = 16;

/** Probe rows: the trial glyph, then the reticle. */
const GLYPH_ROW = 0;
const RETICLE = [
  ['>', -1, -2],
  ['<', 1, -2],
  ['>', -1, 2],
  ['<', 1, 2],
] as const;
/** Probe entity ids, above every sim entity. */
const GLYPH_ENTITY = 0xffff;
const RETICLE_FG = Family.marker * SHADES + SHADES - 1;

export interface BakeoffView {
  readonly flanker: Flanker;
  readonly x: number;
  readonly y: number;
  /** Facing in degrees: 0, 90, 180 or 270. */
  readonly deg: number;
}

export interface SlotPoint {
  readonly x: number;
  readonly y: number;
}

/** The level's 3 views, as alone, brick and tone. Throws a RangeError for a level that is not a bakeoff scene. */
export function bakeoffViews(level: Level): readonly BakeoffView[] {
  const things = level.things.filter((t) => t.kind === 'view');
  const player = level.things.find((t) => t.kind === 'player');
  if (things.length !== FLANKERS.length) throw new RangeError(`a bakeoff level has ${FLANKERS.length} views, got ${things.length}`);
  return Object.freeze(
    things.map((t, k) => {
      if (t.deg % 90 !== 0) throw new RangeError(`bakeoff view ${k + 1} faces ${t.deg}°, not a multiple of 90°`);
      if (player === undefined || player.x !== t.x || player.y !== t.y) throw new RangeError(`bakeoff view ${k + 1} is not at the player start`);
      return Object.freeze({ flanker: FLANKERS[k] ?? 'alone', x: t.x, y: t.y, deg: t.deg });
    }),
  );
}

/** The slot `ecc` degrees from `view`'s facing (positive is screen-right), BAKEOFF_DISTANCE cells ahead. */
export function slotOf(view: BakeoffView, ecc: Eccentricity): SlotPoint {
  const [fx, fy] = FACING[(view.deg / 90) % 4] ?? [1, 0];
  const lateral = BAKEOFF_DISTANCE * TAN[ecc];
  // Screen-right is the facing turned a quarter clockwise on the map: (−fy, fx).
  return { x: view.x + BAKEOFF_DISTANCE * fx - lateral * fy, y: view.y + BAKEOFF_DISTANCE * fy + lateral * fx };
}

const isLetter = (ch: string): boolean => ch.length === 1 && IDENTITY_CANDIDATES.includes(ch.toLowerCase());
const isPairGlyph = (ch: string): boolean => RESERVED_PAIRS.some((p) => p.includes(ch));

/** The role a probe glyph draws in: a creature letter, a reserved glyph's owner, else a pickup (shared ink). */
export function probeRoleFor(ch: string): number {
  if (isLetter(ch)) return Role.creatureLetter;
  for (const r of Object.values(ROLE_RULES)) if (r.id !== Role.creatureLetter && r.owns.includes(ch)) return r.id;
  return Role.pickup;
}

export interface ProbeShow {
  readonly glyph: string;
  readonly ecc: Eccentricity;
  readonly flanker: Flanker;
}

export interface TrialLogEntry {
  readonly n: number;
  readonly glyph: string;
  readonly kind: Trial['kind'];
  readonly ecc: Eccentricity;
  readonly flanker: Flanker;
  /** The slot's world position, in cells. */
  readonly x: number;
  readonly y: number;
  readonly font: string;
  /** The first shown tick of each reveal of this trial. */
  readonly reveals: readonly number[];
}

export interface TrialLog {
  readonly format: typeof TRIAL_LOG_FORMAT;
  readonly seed: number;
  readonly font: string;
  readonly layout: string;
  readonly revealTicks: number;
  readonly trials: readonly TrialLogEntry[];
}

export interface BakeoffConfig {
  /** The trial order's seed (DEFAULT_TRIAL_SEED for the trials). */
  readonly seed: number;
  /** The glyph atlas's font id, for the log. */
  readonly font: string;
  /** The layout id (or 'measured'), for the log. */
  readonly layout: string;
}

export interface Bakeoff {
  readonly views: readonly BakeoffView[];
  /** Pass to createSession({ probe }). */
  readonly probe: ProbeView;
  readonly trials: readonly Trial[];
  /** The selected trial's index, or −1 (none, or a free show()). */
  readonly index: number;
  /** Shows a given glyph at a slot (the selected trial's, or any candidate letter or pair glyph); blanks the view. */
  show(s: ProbeShow): void;
  /** Selects trial `index` (0-based) and shows it; blanks the view. */
  select(index: number): void;
  /** Selects the next trial (stays on the last). */
  next(): void;
  /** The current frame is `tick`: show the view on the next BAKEOFF_REVEAL_TICKS ticks. */
  reveal(tick: number): void;
  /** This tick's intent: the turn to the selected view, once; then idle. */
  intent(): TickIntent;
  log(): TrialLog;
  logText(): string;
}

/** The harness over the bakeoff level (its text or parsed level). */
export function createBakeoff(level: string | Level, cfg: BakeoffConfig): Bakeoff {
  let lv: Level;
  if (typeof level === 'string') {
    const r = parseLevel(level);
    if (!r.ok) throw new RangeError(`bakeoff level error at ${r.line}:${r.col}: ${r.reason}`);
    lv = r.level;
  } else lv = level;
  const views = bakeoffViews(lv);
  const trials = generateTrials(cfg.seed);
  const view0 = views[0] as BakeoffView;
  const g = lv.grid;
  const cell = Math.floor(view0.y) * g.w + Math.floor(view0.x);
  const eyeZ = ((g.floorH[cell] ?? 0) + EYE_HEIGHT) / HEIGHT_UNITS;
  const player = lv.things.find((t) => t.kind === 'player');
  const bam = (deg: number): SimYaw => simYaw(Math.round((deg / 360) * BAM_TURN));
  let yaw = bam(player?.deg ?? 0);
  let target = yaw;
  let index = -1;
  const reveals: number[][] = trials.map(() => []);

  const probe = createProbeView(1 + RETICLE.length);
  probe.count = 1 + RETICLE.length;
  for (const [k, [ch, dc, dr]] of RETICLE.entries()) {
    const row = 1 + k;
    probe.glyph[row] = ch.charCodeAt(0) - 0x20;
    probe.fg[row] = RETICLE_FG;
    probe.role[row] = Role.marker;
    probe.flags[row] = ProbeFlag.keep | ProbeFlag.noDepth;
    probe.entity[row] = GLYPH_ENTITY - row;
    probe.dCol[row] = dc;
    probe.dRow[row] = dr;
    probe.z[row] = eyeZ;
  }
  probe.entity[GLYPH_ROW] = GLYPH_ENTITY;
  probe.z[GLYPH_ROW] = eyeZ;

  function viewOf(f: Flanker): BakeoffView {
    const v = views.find((x) => x.flanker === f);
    if (v === undefined) throw new RangeError(`no bakeoff view for flanker '${String(f).slice(0, 16)}'`);
    return v;
  }

  function show(s: ProbeShow): void {
    if (!isLetter(s.glyph) && !isPairGlyph(s.glyph)) throw new RangeError(`'${String(s.glyph).slice(0, 4)}' is not a candidate letter or a reserved-pair glyph`);
    if (!ECCENTRICITIES.includes(s.ecc)) throw new RangeError(`eccentricity must be one of ${ECCENTRICITIES.join(', ')}, got ${s.ecc}`);
    const v = viewOf(s.flanker);
    const p = slotOf(v, s.ecc);
    const centre = slotOf(v, 0);
    const light = g.staticLight[Math.floor(p.y) * g.w + Math.floor(p.x)] ?? 0;
    probe.x[GLYPH_ROW] = p.x;
    probe.y[GLYPH_ROW] = p.y;
    probe.glyph[GLYPH_ROW] = s.glyph.charCodeAt(0) - 0x20;
    probe.role[GLYPH_ROW] = probeRoleFor(s.glyph);
    probe.fg[GLYPH_ROW] = Family.threatA * SHADES + visShade(creatureVisibility(false, BAKEOFF_DISTANCE, light));
    for (let row = 1; row < probe.count; row++) {
      probe.x[row] = centre.x;
      probe.y[row] = centre.y;
    }
    target = bam(v.deg);
    probe.from = 0;
    probe.until = 0;
  }

  const entry = (t: Trial, k: number): TrialLogEntry => {
    const p = slotOf(viewOf(t.flanker), t.ecc);
    return { n: t.n, glyph: t.glyph, kind: t.kind, ecc: t.ecc, flanker: t.flanker, x: p.x, y: p.y, font: cfg.font, reveals: [...(reveals[k] ?? [])] };
  };

  const bakeoff: Bakeoff = {
    views,
    probe,
    trials,
    get index() {
      return index;
    },
    show(s) {
      show(s);
      index = -1;
    },
    select(i) {
      const t = trials[i];
      if (!Number.isInteger(i) || t === undefined) throw new RangeError(`trial index must be 0..${TRIAL_COUNT - 1}, got ${i}`);
      show(t);
      index = i;
    },
    next() {
      bakeoff.select(Math.min(TRIAL_COUNT - 1, index + 1));
    },
    reveal(tick) {
      probe.from = tick + 1;
      probe.until = tick + 1 + BAKEOFF_REVEAL_TICKS;
      if (index >= 0) reveals[index]?.push(probe.from);
    },
    intent() {
      const turn = yawDiff(yaw, target);
      if (turn === 0) return IDLE_INTENT;
      yaw = target;
      return { ...IDLE_INTENT, turnBam: turn };
    },
    log() {
      return { format: TRIAL_LOG_FORMAT, seed: cfg.seed, font: cfg.font, layout: cfg.layout, revealTicks: BAKEOFF_REVEAL_TICKS, trials: trials.map(entry) };
    },
    logText() {
      return `${JSON.stringify(bakeoff.log(), null, 1)}\n`;
    },
  };
  return bakeoff;
}
