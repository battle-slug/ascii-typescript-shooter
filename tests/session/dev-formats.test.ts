// The Session's dev formats (src/core/dev-formats.ts; the plan's page-size
// follow-up, "Split them out of the production entry"): the golden and
// annotated frames, the plane hashes, the sim summary and the snapshot codec
// (snapshot(), restore() and the sim hash) are code the production page never
// reads, so src/web/main.ts gives them to its Session only behind
// __DEV_TOOLS__, and production bundles none of them
// (tests/build/dist.test.ts).
//
// - A Session made without them (core/session.ts createSession, as production
//   makes its own) throws SessionError for each, naming it and the dev
//   formats, and the throw changes nothing: run on beside a Session made with
//   them, it serves what that one serves.
// - Everything else it serves exactly as the Session made with them does, tick
//   for tick through a replay's hits, warnings, kills and frame border: the
//   copy text, the cells, the overlay, every getter (the kill count, the ammo
//   state and immortal mode's ledger, its hits taken and would-be health,
//   among them: the replay never turns the mode on, so the restores' case
//   turns it on at tick 2), the warning ids, option and layout changes,
//   re-renders and batches; and a Session made with them restored from a
//   snapshot serves it on the same.
// - The codec reaches the Session's state through its SessionIO, which only a
//   Session given the formats builds: a restore sets the options and the
//   degrade step it carries even where the Session has already read its
//   options (the `options` getter's object is rebuilt, never kept).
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

type Format = readonly [what: string, read: (s: Session) => unknown];

/** The four frame and summary formats, each read from a Session. */
const FORMATS: readonly Format[] = [
  ["frame('golden')", (s) => s.frame('golden')],
  ["frame('annotated')", (s) => s.frame('annotated')],
  ['planeHashes()', (s) => s.planeHashes()],
  ['state()', (s) => s.state()],
];

/** A snapshot of the replay's Session made with the dev formats, at tick 40 (built once). */
let snap40: Uint8Array | undefined;
const SNAP = (): Uint8Array => {
  if (snap40 === undefined) {
    const dev = createSession(CFG);
    dev.step(INTENTS.slice(0, 40), { render: 'every' });
    snap40 = dev.snapshot();
  }
  return snap40;
};

/** The snapshot codec's three, each called on a Session; restore() is given a snapshot of the Session made with them. */
const CODEC: readonly Format[] = [
  ['snapshot()', (s) => s.snapshot()],
  ['restore()', (s) => s.restore(SNAP())],
  ['simHash()', (s) => s.simHash()],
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

/** Everything a Session serves without the dev formats: its copy text, cells, overlay, getters and warning ids. */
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
  };
}

/**
 * Throws for `read` on a bare Session at tick 40: SessionError, naming the format and the dev formats. The throw
 * changes nothing: the Session serves what it served, and run on 40 ticks beside a Session made with the dev formats,
 * it serves what that one serves on every tick (a sim, record or render state a refused call had touched would show).
 */
function refusesAndChangesNothing(what: string, read: (s: Session) => unknown): void {
  const s = createBareSession(CFG);
  const dev = createSession(CFG);
  for (const x of [s, dev]) x.step(INTENTS.slice(0, 40), { render: 'every' });
  const before = served(s);
  expect(() => read(s), what).toThrow(SessionError);
  expect(() => read(s), what).toThrow(/needs the dev formats/);
  expect(() => read(s), what).toThrow(what);
  expect(served(s), `${what}: served after the throws`).toEqual(before);
  expect(served(s), `${what}: beside the Session made with them`).toEqual(served(dev));
  for (const intent of INTENTS.slice(40, 80)) {
    for (const x of [s, dev]) x.step(intent, { render: 'every' });
    expect(served(s), `${what}: tick ${s.tick}`).toEqual(served(dev));
  }
}

describe('a Session made without the dev formats', () => {
  // Each of the four runs two Sessions through 80 ticks of the replay, typeset every tick: a replay's length of work, timed as one.
  it("throws SessionError for frame('golden'), frame('annotated'), planeHashes() and state(), naming the dev formats, and the throws change nothing", { timeout: REPLAY_TIMEOUT_MS }, () => {
    for (const [what, read] of FORMATS) refusesAndChangesNothing(what, read);
  });

  it.each(CODEC)(
    'throws SessionError for %s, the snapshot codec, naming it and the dev formats, and the throw changes nothing',
    (what, read) => {
      refusesAndChangesNothing(what, read);
    },
    REPLAY_TIMEOUT_MS,
  );

  it('the control: the Session made with them serves each, and each is the dev format of the frame the Session holds; the bare Session given them is the same Session', { timeout: REPLAY_TIMEOUT_MS }, () => {
    const s = createSession(CFG);
    s.step(INTENTS.slice(0, 40), { render: 'every' });
    for (const [what, read] of [...FORMATS, ...CODEC]) expect(() => read(s), what).not.toThrow();
    const cells = s.frame('cells');
    expect(s.frame('annotated')).toEqual(DEV_FORMATS.annotated(cells, s.overlay));
    expect(s.planeHashes()).toEqual(DEV_FORMATS.planeHashes(cells, s.overlay, s.map.plate));
    expect(s.frame('golden')).toBe(DEV_FORMATS.golden(cells, s.overlay, { replay: NAME, seed: RP.header.seed, layout: RP.header.layout, degrade: OPTIONS.degradeStep }));
    // Restored to its own tick-40 snapshot (CODEC's restore), it snapshots those bytes again.
    expect([...s.snapshot()]).toEqual([...SNAP()]);
    // The bare Session given them is the same Session: every format, the codec's three among them.
    const given = createBareSession({ ...CFG, devFormats: DEV_FORMATS });
    given.step(INTENTS.slice(0, 40), { render: 'every' });
    for (const [what, read] of FORMATS) expect(read(given), what).toEqual(read(s));
    expect(given.simHash()).toBe(s.simHash());
    expect([...given.snapshot()]).toEqual([...s.snapshot()]);
  });

  it(
    `serves everything else as the Session made with them does, at every tick of ${NAME}'s first ${RUN} ticks: the copy text, the cells, the overlay, every getter and the warning ids`,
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

  it("option and layout changes, re-renders and batches serve the same, immortal mode's ledger in them; a Session made with them, restored from the other's snapshot, serves it on the same", { timeout: REPLAY_TIMEOUT_MS }, () => {
    const bare = createBareSession(CFG);
    const dev = createSession(CFG);
    for (const s of [bare, dev]) s.step(IMMORTAL.slice(0, 120), { render: 'every' });
    // Never vacuous: the ledger has hits, and the would-be health is below the real one.
    expect([dev.immortal, dev.immortalHits > 0, dev.wouldHealth < dev.state().player.health]).toEqual([true, true, true]);
    expect(served(bare)).toEqual(served(dev));
    // A fresh Session made with them restores the snapshot, and the bare Session given them does too.
    const twin = createSession(CFG);
    const given = createBareSession({ ...CFG, devFormats: DEV_FORMATS });
    for (const s of [twin, given]) s.restore(dev.snapshot());
    expect(served(given)).toEqual(served(twin));
    expect({ ...served(twin), typesets: 0 }).toEqual({ ...served(dev), typesets: 0 });
    for (const s of [bare, dev, twin, given]) {
      s.step(IMMORTAL.slice(120, 160), { render: 'last' });
      s.setOptions({ mono: true, degradeStep: 1 });
      s.setLayout('pixel4a-landscape');
      s.render();
      s.step(IMMORTAL.slice(160, 200), { render: 'none' });
      s.step(IMMORTAL[200]!);
    }
    expect(bare.typesets).toBe(dev.typesets);
    expect(twin.typesets).toBe(given.typesets);
    // The restored Sessions' typeset counts start afresh; everything else is the source's.
    const want = { ...served(dev), typesets: 0 };
    for (const [what, s] of [['bare', bare], ['restored', twin], ['restored, the bare Session given them', given]] as const) {
      expect({ ...served(s), typesets: 0 }, what).toEqual(want);
    }
    for (const s of [twin, given]) expect([...s.snapshot()]).toEqual([...dev.snapshot()]);
  });
});

describe('the snapshot codec writes through the SessionIO of a Session made with the dev formats', () => {
  it("a restore sets the options and the degrade step it carries over options already read: a snapshot taken in mono at degrade step 1, restored into a Session in colour at step 0 that has read its options, reads back mono and step 1, draws the source's frame and is in its state, byte for byte, tick by tick on", { timeout: REPLAY_TIMEOUT_MS }, () => {
    const cfg: SessionConfig = { level: CFG.level, seed: CFG.seed, layout: CFG.layout, name: NAME };
    const src = createSession(cfg);
    src.setOptions({ mono: true, degradeStep: 1 });
    src.step(INTENTS.slice(0, 60), { render: 'every' });
    const snap = src.snapshot();
    const dst = createSession(cfg);
    dst.step(INTENTS.slice(0, 20), { render: 'every' });
    // Read first, so the getter's object is filled: a restore that kept it would read back colour at step 0.
    expect(dst.options).toMatchObject({ mono: false, degradeStep: 0 });
    dst.restore(snap);
    expect(dst.options).toMatchObject({ mono: true, degradeStep: 1 });
    expect(dst.options).toEqual(src.options);
    expect(dst.frame('golden')).toBe(src.frame('golden'));
    expect([...dst.snapshot()]).toEqual([...snap]);
    for (const intent of INTENTS.slice(60, 90)) {
      for (const s of [src, dst]) s.step(intent, { render: 'every' });
      expect(dst.frame('golden'), `tick ${dst.tick}`).toBe(src.frame('golden'));
    }
    expect([...dst.snapshot()]).toEqual([...src.snapshot()]);
  });
});
