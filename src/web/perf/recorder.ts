// The frame recorder (plan: "Performance"; `?perf=1`, dev and preview builds
// only). Allocation-free per frame: every column is a preallocated Float32Array
// ring sized for 10 minutes at 120 Hz. The run header records the timer
// granularity (the smallest positive step over 2,000 back-to-back
// performance.now() reads) and crossOriginIsolated. Per warning id it also
// logs the frames presented while the warning was active and whether its shot
// landed (core/perf/warn-log.ts, a preallocated ring), exported as the run's
// `warnings`; the summary flags any fired warning presented on fewer than
// WARN_MIN_PRESENTED frames. Mid-run events (core/perf/stats.ts
// PERF_EVENT_KINDS) go in preallocated stores too, each kept until it is full:
// the log, for the hitches and the tier changes, and slots of their own for
// the events that void the run (stats.ts VOIDING_EVENT_KINDS: a visibility,
// DPR or size change, and a `pause`, the game paused mid-run), so a log full
// of hitches never drops one. The export lists both, oldest first. Export is
// JSON, by a copy button or a file download; there is no upload endpoint. The
// verdict uses core/perf/stats.ts, the same code as tools/perf-report.ts.

import { createWarnLog, exportWarnLog, logWarnFired, logWarnFrame, type WarnLog } from '../../core/perf/warn-log.ts';
import {
  evaluateRun,
  FRAME_COLUMNS,
  PERF_EVENT_KINDS,
  PERF_FORMAT,
  probeTimerGranularity,
  voidsRun,
  type FrameColumn,
  type PerfEvent,
  type PerfEventKind,
  type PerfHeader,
  type PerfRun,
  type Profile,
} from '../../core/perf/stats.ts';

/** 10 minutes at 120 Hz. */
export const RECORDER_FRAMES = 10 * 60 * 120;
/** The event log: hitches (Long Animation Frames) and tier changes. Once it is full, a later one is dropped. */
export const EVENT_CAPACITY = 4096;
/** The slots of the events that void a run (stats.ts voidsRun), apart from the log, so no hitch takes one: the first 256 are kept, and one is enough. */
export const VOID_EVENT_CAPACITY = 256;

/** A preallocated event store, appended to until it is full. */
interface EventStore {
  readonly t: Float64Array;
  readonly kind: Uint8Array;
  readonly value: Float32Array;
  n: number;
}

const createEventStore = (capacity: number): EventStore => ({ t: new Float64Array(capacity), kind: new Uint8Array(capacity), value: new Float32Array(capacity), n: 0 });

function append(s: EventStore, t: number, kind: PerfEventKind, value: number): void {
  if (s.n >= s.t.length) return;
  s.t[s.n] = t;
  s.kind[s.n] = PERF_EVENT_KINDS.indexOf(kind);
  s.value[s.n] = value;
  s.n++;
}

export interface FrameSample {
  t: number;
  delta: number;
  work: number;
  sim: number;
  cast: number;
  typeset: number;
  upload: number;
  submit: number;
  ticks: number;
  dropped: number;
  tier: number;
}

export interface Recorder {
  /** A reusable sample: fill it, then call commit(). */
  readonly sample: FrameSample;
  commit(): void;
  /** After a sim tick: the first n of ids fired (Session.firedWarnIds). */
  warnFired(ids: Uint32Array, n: number): void;
  /** Once a frame: the first n of ids are in progress (Session.warnIds); presented when the frame typeset and presented. */
  warnFrame(ids: Uint32Array, n: number, presented: boolean): void;
  /** A mid-run event at rAF time t: one that voids the run (stats.ts voidsRun) in its own slots, any other in the log. */
  event(t: number, kind: PerfEvent['kind'], value: number): void;
  /** The run so far, oldest frame first (allocates: export only). */
  toRun(): PerfRun;
  dispose(): void;
}

export interface RecorderHeader {
  readonly requestedTier: 60 | 30;
  readonly dpr: number;
  readonly devW: number;
  readonly devH: number;
  readonly layout: string;
}

export function createRecorder(h: RecorderHeader, capacity: number = RECORDER_FRAMES): Recorder {
  const header: PerfHeader = {
    build: __BUILD_KIND__,
    requestedTier: h.requestedTier,
    timerGranularityMs: probeTimerGranularity(() => performance.now()),
    crossOriginIsolated: globalThis.crossOriginIsolated === true,
    topIsSelf: window.top === window.self,
    dpr: h.dpr,
    devW: h.devW,
    devH: h.devH,
    layout: h.layout,
    userAgent: navigator.userAgent,
  };
  // rAF times run to hours: they go in a Float64Array; the other columns fit Float32.
  const cols = new Map<FrameColumn, Float32Array>();
  for (const c of FRAME_COLUMNS) if (c !== 't') cols.set(c, new Float32Array(capacity));
  const col = (c: FrameColumn): Float32Array => cols.get(c) as Float32Array;
  const cDelta = col('delta');
  const cWork = col('work');
  const cSim = col('sim');
  const cCast = col('cast');
  const cTypeset = col('typeset');
  const cUpload = col('upload');
  const cSubmit = col('submit');
  const cTicks = col('ticks');
  const cDropped = col('dropped');
  const cTier = col('tier');
  const t64 = new Float64Array(capacity);
  let head = 0;
  let n = 0;
  const log = createEventStore(EVENT_CAPACITY);
  const voiding = createEventStore(VOID_EVENT_CAPACITY);
  const warnLog: WarnLog = createWarnLog();
  const sample: FrameSample = { t: 0, delta: 0, work: 0, sim: 0, cast: 0, typeset: 0, upload: 0, submit: 0, ticks: 0, dropped: 0, tier: 0 };

  const event = (t: number, kind: PerfEventKind, value: number): void => append(voidsRun(kind) ? voiding : log, t, kind, value);

  // Long Animation Frames (Chromium): a hitch log.
  let loaf: PerformanceObserver | null = null;
  if (typeof PerformanceObserver !== 'undefined' && PerformanceObserver.supportedEntryTypes.includes('long-animation-frame')) {
    loaf = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) event(e.startTime, 'hitch', e.duration);
    });
    loaf.observe({ type: 'long-animation-frame', buffered: false });
  }

  return {
    sample,
    commit() {
      const i = head;
      t64[i] = sample.t;
      cDelta[i] = sample.delta;
      cWork[i] = sample.work;
      cSim[i] = sample.sim;
      cCast[i] = sample.cast;
      cTypeset[i] = sample.typeset;
      cUpload[i] = sample.upload;
      cSubmit[i] = sample.submit;
      cTicks[i] = sample.ticks;
      cDropped[i] = sample.dropped;
      cTier[i] = sample.tier;
      head = head + 1 === capacity ? 0 : head + 1;
      if (n < capacity) n++;
    },
    warnFired: (ids, n) => logWarnFired(warnLog, ids, n),
    warnFrame: (ids, n, presented) => logWarnFrame(warnLog, ids, n, presented),
    event,
    toRun() {
      const start = n < capacity ? 0 : head;
      const order = (src: ArrayLike<number>): number[] => Array.from({ length: n }, (_, k) => Math.round((src[(start + k) % capacity] ?? 0) * 1000) / 1000);
      const frames = { n } as { n: number } & Record<FrameColumn, number[]>;
      for (const c of FRAME_COLUMNS) frames[c] = order(c === 't' ? t64 : col(c));
      const ev: PerfEvent[] = [];
      for (const s of [log, voiding]) for (let k = 0; k < s.n; k++) ev.push({ t: s.t[k] ?? 0, kind: PERF_EVENT_KINDS[s.kind[k] ?? 0] ?? 'hitch', value: s.value[k] ?? 0 });
      // Oldest first: the two stores interleave (a stable sort keeps the order of equal times).
      ev.sort((a, b) => a.t - b.t);
      const g = header.timerGranularityMs;
      return { format: PERF_FORMAT, header: { ...header, timerGranularityMs: Number.isFinite(g) ? g : (null as unknown as number) }, events: ev, frames, warnings: exportWarnLog(warnLog) };
    },
    dispose() {
      loaf?.disconnect();
    },
  };
}

/** The export: JSON text plus the page's own verdict for the profile. */
export function exportRun(r: Recorder, profile: Profile): string {
  const run = r.toRun();
  const verdict = evaluateRun({ ...run, header: { ...run.header, timerGranularityMs: run.header.timerGranularityMs ?? Infinity } }, profile);
  return JSON.stringify({ ...run, pageVerdict: { profile, verdict: verdict.verdict, reasons: verdict.reasons, warnings: verdict.warnings } });
}

/** Copy and download buttons (styles through the CSSOM: the CSP has no 'unsafe-inline'). */
export function mountRecorderUi(r: Recorder, profile: () => Profile): () => void {
  const bar = document.createElement('div');
  Object.assign(bar.style, { position: 'fixed', right: '4px', top: '4px', zIndex: '10', display: 'flex', gap: '4px', font: '12px ui-monospace, monospace' });
  const button = (label: string, onClick: () => void): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.addEventListener('click', () => {
      onClick();
      b.blur(); // the keyboard ignores keys aimed at a button: give them back to the game
    });
    bar.append(b);
    return b;
  };
  const copy = button('copy perf', () => {
    void navigator.clipboard.writeText(exportRun(r, profile())).then(
      () => (copy.textContent = 'copied'),
      () => (copy.textContent = 'copy failed'),
    );
  });
  button('save perf', () => {
    const url = URL.createObjectURL(new Blob([exportRun(r, profile())], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `perf-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  document.body.append(bar);
  return () => bar.remove();
}
