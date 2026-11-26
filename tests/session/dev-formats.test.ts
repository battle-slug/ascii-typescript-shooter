// The Session's dev formats (src/core/dev-formats.ts; the plan's page-size
// follow-up, "Split them out of the production entry"): the golden and
// annotated frames, the plane hashes and the sim summary are code the
// production page never reads, so src/web/main.ts gives them to its Session
// only behind __DEV_TOOLS__, and production bundles none of them
// (tests/build/dist.test.ts).
//
// - A Session made without them (core/session.ts createSession, as production
//   makes its own) throws SessionError for each, naming the dev formats, and
//   the throw changes nothing.
// - Everything else it serves exactly as the Session made with them does, tick
//   for tick through a replay's hits, warnings, kills and frame border: the
//   copy text, the cells, the overlay, every getter (the kill count, the ammo
//   state and immortal mode's ledger, its hits taken and would-be health,
//   among them: the replay never turns the mode on, so the snapshots' case
//   turns it on at tick 2), the warning ids, the sim hash, snapshots both
//   ways, option and layout changes.
// - Tests, tools and the dev and preview builds make their Sessions with them
//   (dev-formats.ts createSession), and the formats read the frame the
//   Session holds.

import { describe, expect, it } from 'vitest';
import { createSession, DEV_FORMATS } from '../../src/core/dev-formats.ts';
import { optionsFromPairs } from '../../src/core/options.ts';
import { createSession as createBareSession, SessionError, type Session, type SessionConfig } from '../../src/core/session.ts';
import { WARN_MAX } from '../../src/core/tuning.ts';
import { level, replay, REPLAY_TIMEOUT_MS } from '../determinism/shared.ts';

const NAME = 'stress-arena';
const RP = replay(NAME);
const OPTIONS = optionsFromPairs(RP.header.options);
if (!OPTIONS.ok) throw new Error(OPTIONS.reason);
/** The replay's Session, as replay/run.ts sessionForReplay makes it. */
const CFG: SessionConfig = { level: level(RP.header.level), seed: RP.header.seed, layout: RP.header.layout, options: OPTIONS.options, degradeStep: OPTIONS.degradeStep, name: NAME };
const INTENTS = RP.runs.flatMap((r) => Array.from({ length: r.count }, () => r.intent));
/** The same with immortal mode turned on at tick 2 (after tick 1's armor pickups), so its ledger counts the hits from tick 16. */
const IMMORTAL = INTENTS.map((x, i) => (i === 1 ? { ...x, toggleImmortal: 1 as const } : x));
/** The ticks run side by side: the border shows on 169 of them, warnings are in progress on 75 and 5 land. */
const RUN = 300;

/** The four dev formats, each read from a Session. */
const FORMATS: readonly (readonly [string, (s: Session) => unknown])[] = [
  ["frame('golden')", (s) => s.frame('golden')],
  ["frame('annotated')", (s) => s.frame('annotated')],
  ['planeHashes()', (s) => s.planeHashes()],
  ['state()', (s) => s.state()],
];

/** An array's length and an fnv1a32 over its values (two bytes each), so a plane compares as two numbers. */
function planeOf(a: ArrayLike<number>): readonly [number, number] {
  let h = 0x811c9dc5;
  for (let i = 0; i < a.length; i++) {
    const v = a[i] ?? 0;
    h = Math.imul(h ^ (v & 0xff), 0x01000193) >>> 0;
    h = Math.imul(h ^ (v >>> 8), 0x01000193) >>> 0;
  }
  return [a.length, h];
}

/** Everything a Session serves without the dev formats: its copy text, cells, overlay, getters, warning ids and sim hash. */
function served(s: Session): Record<string, unknown> {
  const cells = s.frame('cells');
  const warn = new Uint32Array(WARN_MAX);
  const fired = new Uint32Array(WARN_MAX);
  const nWarn = s.warnIds(warn);
  const nFired = s.firedWarnIds(fired);
  return {
    tick: s.tick,
    layout: s.layout,
    layoutName: s.layoutName,
    options: s.options,
    typesets: s.typesets,
    phaseMs: [...s.phaseMs],
    text: s.frame('text'),
    meta: { ...cells.meta },
    gpu: planeOf(cells.gpu),
    entity: planeOf(cells.entity),
    depth: planeOf(cells.depth),
    overlay: planeOf(s.overlay.gpu),
    activeWarnings: s.activeWarnings,
    immortal: s.immortal,
    immortalHits: s.immortalHits,
    wouldHealth: s.wouldHealth,
    hurtBorder: s.hurtBorder,
    kills: s.kills,
    ammoState: s.ammoState,
    warnIds: [...warn.subarray(0, nWarn)],
    firedWarnIds: [...fired.subarray(0, nFired)],
    sim: s.simHash(),
  };
}

describe('a Session made without the dev formats', () => {
  it("throws SessionError for frame('golden'), frame('annotated'), planeHashes() and state(), naming the dev formats, and the throws change nothing", () => {
    const s = createBareSession(CFG);
    s.step(INTENTS.slice(0, 40), { render: 'every' });
    const before = { served: served(s), snapshot: [...s.snapshot()] };
    for (const [what, read] of FORMATS) {
      expect(() => read(s), what).toThrow(SessionError);
      expect(() => read(s), what).toThrow(/dev formats/);
      expect(() => read(s), what).toThrow(what);
    }
    expect({ served: served(s), snapshot: [...s.snapshot()] }).toEqual(before);
  });

  it('the control: the Session made with them serves each, and each is the dev format of the frame the Session holds', () => {
    const s = createSession(CFG);
    s.step(INTENTS.slice(0, 40), { render: 'every' });
    for (const [what, read] of FORMATS) expect(() => read(s), what).not.toThrow();
    const cells = s.frame('cells');
    expect(s.frame('annotated')).toEqual(DEV_FORMATS.annotated(cells, s.overlay));
    expect(s.planeHashes()).toEqual(DEV_FORMATS.planeHashes(cells, s.overlay));
    expect(s.frame('golden')).toBe(DEV_FORMATS.golden(cells, s.overlay, { replay: NAME, seed: RP.header.seed, layout: RP.header.layout, degrade: OPTIONS.degradeStep }));
    // The bare Session given them is the same Session.
    const given = createBareSession({ ...CFG, devFormats: DEV_FORMATS });
    given.step(INTENTS.slice(0, 40), { render: 'every' });
    for (const [what, read] of FORMATS) expect(read(given), what).toEqual(read(s));
  });

  it(
    `serves everything else as the Session made with them does, at every tick of ${NAME}'s first ${RUN} ticks: the copy text, the cells, the overlay, every getter, the warning ids and the sim hash`,
    () => {
      const bare = createBareSession(CFG);
      const dev = createSession(CFG);
      expect(served(bare)).toEqual(served(dev));
      const seen = { border: 0, warnings: 0, fired: 0, kills: 0 };
      for (const intent of INTENTS.slice(0, RUN)) {
        bare.step(intent, { render: 'every' });
        dev.step(intent, { render: 'every' });
        const b = served(bare);
        expect(b, `tick ${bare.tick}`).toEqual(served(dev));
        if (bare.hurtBorder) seen.border++;
        if (bare.activeWarnings > 0) seen.warnings++;
        if ((b['firedWarnIds'] as readonly number[]).length > 0) seen.fired++;
        if (bare.kills > 0) seen.kills++;
      }
      expect(bare.tick).toBe(RUN);
      // Never vacuous: the run shows the frame border, warnings in progress and landed warnings, and counts kills.
      expect(seen.border).toBeGreaterThan(0);
      expect(seen.warnings).toBeGreaterThan(0);
      expect(seen.fired).toBeGreaterThan(0);
      expect(seen.kills).toBeGreaterThan(0);
    },
    REPLAY_TIMEOUT_MS,
  );

  it("its snapshots are the other's, both ways, immortal mode's ledger in them; restores, option and layout changes, re-renders and batches serve the same", { timeout: REPLAY_TIMEOUT_MS }, () => {
    const bare = createBareSession(CFG);
    const dev = createSession(CFG);
    for (const s of [bare, dev]) s.step(IMMORTAL.slice(0, 120), { render: 'every' });
    // Never vacuous: the ledger has hits, and the would-be health is below the real one.
    expect([dev.immortal, dev.immortalHits > 0, dev.wouldHealth < dev.state().player.health]).toEqual([true, true, true]);
    expect([...bare.snapshot()]).toEqual([...dev.snapshot()]);
    // Each restores the other's snapshot into a fresh Session, and both run on from it.
    const twinBare = createBareSession(CFG);
    const twinDev = createSession(CFG);
    twinBare.restore(dev.snapshot());
    twinDev.restore(bare.snapshot());
    expect(served(twinBare)).toEqual(served(twinDev));
    for (const s of [bare, dev, twinBare, twinDev]) {
      s.step(IMMORTAL.slice(120, 160), { render: 'last' });
      s.setOptions({ mono: true, degradeStep: 1 });
      s.setLayout('pixel4a-landscape');
      s.render();
      s.step(IMMORTAL.slice(160, 200), { render: 'none' });
      s.step(IMMORTAL[200]!);
    }
    expect(bare.typesets).toBe(dev.typesets);
    expect(twinBare.typesets).toBe(twinDev.typesets);
    // The twins' typeset counts start afresh; everything else is the source's.
    const want = { ...served(dev), typesets: 0 };
    for (const [what, s] of [['bare', bare], ['twin of bare', twinBare], ['twin of dev', twinDev]] as const) {
      expect({ ...served(s), typesets: 0 }, what).toEqual(want);
      expect([...s.snapshot()], what).toEqual([...dev.snapshot()]);
    }
  });
});
