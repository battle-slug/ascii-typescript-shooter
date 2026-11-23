// The frame recorder (plan: "Performance"; `?perf=1`, dev and preview builds
// only). Allocation-free per frame: every column is a preallocated Float32Array
// ring sized for 10 minutes at 120 Hz. The run header records the timer
// granularity (the smallest positive step over 2,000 back-to-back
// performance.now() reads) and crossOriginIsolated. Per warning id it also
// logs the frames presented while the warning was active and whether its shot
// landed (core/perf/warn-log.ts, a preallocated ring), exported as the run's
// `warnings`; the summary flags any fired warning presented on fewer than
// WARN_MIN_PRESENTED frames. Mid-run events (core/perf/stats.ts
// PERF_EVENT_KINDS) go in a preallocated ring too; a `pause` (the game paused
// mid-run) makes the run INVALID, as a visibility change does. Export is JSON,
// by a copy button or a file download; there is no upload endpoint. The
// verdict uses core/perf/stats.ts, the same code as tools/perf-report.ts.

import { createWarnLog, exportWarnLog, logWarnFired, logWarnFrame, type WarnLog } from '../../core/perf/warn-log.ts';
import { evaluateRun, FRAME_COLUMNS, PERF_EVENT_KINDS, PERF_FORMAT, probeTimerGranularity, type FrameColumn, type PerfEvent, type PerfHeader, type PerfRun, type Profile } from '../../core/perf/stats.ts';

/** 10 minutes at 120 Hz. */
export const RECORDER_FRAMES = 10 * 60 * 120;
const EVENT_CAPACITY = 4096;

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
  const evT = new Float64Array(EVENT_CAPACITY);
  const evKind = new Uint8Array(EVENT_CAPACITY);
  const evValue = new Float32Array(EVENT_CAPACITY);
  let events = 0;
  const warnLog: WarnLog = createWarnLog();
  const sample: FrameSample = { t: 0, delta: 0, work: 0, sim: 0, cast: 0, typeset: 0, upload: 0, submit: 0, ticks: 0, dropped: 0, tier: 0 };

  const event = (t: number, kind: PerfEvent['kind'], value: number): void => {
    if (events >= EVENT_CAPACITY) return;
    evT[events] = t;
    evKind[events] = PERF_EVENT_KINDS.indexOf(kind);
    evValue[events] = value;
    events++;
  };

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
      for (let k = 0; k < events; k++) ev.push({ t: evT[k] ?? 0, kind: PERF_EVENT_KINDS[evKind[k] ?? 0] ?? 'hitch', value: evValue[k] ?? 0 });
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
