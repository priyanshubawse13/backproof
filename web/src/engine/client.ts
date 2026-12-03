// Main-thread facade over a pool of engine workers.
import type { CheckResult, LoadResult, Objective, OhlcColumns, RunResult, SweepResult, SweepRow } from './types';

class WorkerHandle {
  private seq = 0;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  readonly worker: Worker;
  ready: Promise<unknown>;
  loadedCsv: string | null = null;
  busy = false;

  constructor(wasmUrl: string) {
    this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (ev) => {
      const { id, ok, payload, error } = ev.data;
      const p = this.pending.get(id);
      if (!p) return;
      this.pending.delete(id);
      if (ok) p.resolve(payload);
      else p.reject(new Error(error));
    };
    this.ready = this.call({ type: 'init', wasmUrl });
  }

  call<T>(msg: Record<string, unknown>): Promise<T> {
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.worker.postMessage({ id, ...msg });
    });
  }

  async ensureLoaded(csv: string) {
    await this.ready;
    if (this.loadedCsv === csv) return;
    await this.call({ type: 'load', csv });
    this.loadedCsv = csv;
  }

  terminate() {
    this.worker.terminate();
  }
}

export function objectiveValue(row: SweepRow, objective: Objective, segment: 'is' | 'oos' = 'is'): number {
  const s = segment === 'is' ? row.is : row.oos;
  if (!s) return -Infinity;
  const v = objective === 'profit_factor' ? (s.profit_factor ?? 1e9) : (s[objective] as number);
  return Number.isFinite(v) ? v : -Infinity;
}

export class EngineClient {
  private main: WorkerHandle;
  private pool: WorkerHandle[] = [];
  private side: WorkerHandle[] = [];
  private csv: string | null = null;
  private readonly wasmUrl: string;

  constructor(wasmUrl = new URL('backproof.wasm', document.baseURI).href) {
    this.wasmUrl = wasmUrl;
    this.main = new WorkerHandle(wasmUrl);
  }

  async load(csv: string): Promise<{ info: LoadResult; cols?: OhlcColumns }> {
    await this.main.ready;
    const r = await this.main.call<{ info: LoadResult; cols?: Float64Array[] }>({ type: 'load', csv, columns: true });
    this.main.loadedCsv = r.info.ok ? csv : null;
    if (r.info.ok) this.csv = csv;
    const cols = r.cols
      ? { time: r.cols[0], open: r.cols[1], high: r.cols[2], low: r.cols[3], close: r.cols[4], volume: r.cols[5] }
      : undefined;
    return { info: r.info, cols };
  }

  async check(src: string): Promise<CheckResult> {
    await this.main.ready;
    return this.main.call<CheckResult>({ type: 'check', src });
  }

  async run(src: string, options: string): Promise<RunResult> {
    await this.main.ready;
    return this.main.call<RunResult>({ type: 'run', src, options });
  }

  /**
   * Runs a backtest on other data without disturbing the loaded data set: each call uses one of
   * two side workers, which load the given CSV themselves.
   */
  async runOn(csv: string, src: string, options: string): Promise<RunResult> {
    while (this.side.length < 2) this.side.push(new WorkerHandle(this.wasmUrl));
    const w = this.side.find((x) => !x.busy) ?? this.side[0];
    w.busy = true;
    try {
      await w.ensureLoaded(csv);
      return await w.call<RunResult>({ type: 'run', src, options });
    } finally {
      w.busy = false;
    }
  }

  /** Splits the parameter grid across up to N workers and merges the ranked results. */
  async sweep(src: string, options: string, objective: Objective, onProgress?: (done: number, total: number) => void): Promise<SweepResult> {
    if (!this.csv) throw new Error('Load data first');
    const check = await this.check(src);
    if (!check.ok) return { ok: false, error: check.error } as SweepResult;
    const combos = check.combos;
    const hw = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
    const want = Math.max(1, Math.min(8, hw - 1, Math.ceil(combos / 8)));
    while (this.pool.length < want) this.pool.push(new WorkerHandle(this.wasmUrl));
    const workers = this.pool.slice(0, want);

    const t0 = performance.now();
    // Chunk finer than the worker count so progress updates smoothly and load balances.
    const chunks = Math.min(combos, want * 4);
    const ranges: [number, number][] = [];
    for (let c = 0; c < chunks; c++) ranges.push([Math.floor((combos * c) / chunks), Math.floor((combos * (c + 1)) / chunks)]);

    let done = 0;
    let next = 0;
    const parts: SweepResult[] = [];
    let failure: SweepResult | null = null;
    await Promise.all(
      workers.map(async (w) => {
        await w.ensureLoaded(this.csv!);
        while (next < ranges.length && !failure) {
          const [b, e] = ranges[next++];
          const r = await w.call<SweepResult>({ type: 'sweep', src, options: `${options};objective=${objective};begin=${b};end=${e}` });
          if (!r.ok) { failure = r; return; }
          parts.push(r);
          done += e - b;
          onProgress?.(done, combos);
        }
      }),
    );
    if (failure) return failure;
    const rows = parts.flatMap((p) => p.rows);
    rows.sort((a, b) => objectiveValue(b, objective) - objectiveValue(a, objective));
    const base = parts[0];
    return {
      ...base,
      rows,
      cache_hits: parts.reduce((s, p) => s + p.cache_hits, 0),
      cache_misses: parts.reduce((s, p) => s + p.cache_misses, 0),
      elapsed_ms: performance.now() - t0,
      workers: workers.length,
    };
  }
}
