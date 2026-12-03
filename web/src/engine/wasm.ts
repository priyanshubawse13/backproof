// Thin, dependency-free loader for the engine's wasm32-wasi reactor module.
// The engine only needs three WASI imports (stdio plumbing pulled in by libc++),
// which we stub: it never actually writes to a file descriptor.

export interface BackproofExports {
  memory: WebAssembly.Memory;
  _initialize(): void;
  tb_alloc(n: number): number;
  tb_free(p: number): void;
  tb_load(p: number, n: number): number;
  tb_check(p: number, n: number): number;
  tb_run(p: number, n: number, op: number, on: number): number;
  tb_sweep(p: number, n: number, op: number, on: number): number;
  tb_bar_count(): number;
  tb_column(field: number): number;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export class BackproofWasm {
  private constructor(private readonly ex: BackproofExports) {}

  static async instantiate(source: BufferSource | Response | Promise<Response>): Promise<BackproofWasm> {
    let memory: WebAssembly.Memory | undefined;
    const wasi = {
      fd_close: () => 0,
      fd_seek: () => 0,
      fd_write: (_fd: number, _iovs: number, _n: number, nwritten: number) => {
        if (memory) new DataView(memory.buffer).setUint32(nwritten, 0, true);
        return 0;
      },
    };
    const imports = { wasi_snapshot_preview1: wasi };
    let instance: WebAssembly.Instance;
    const src = await source;
    if (src instanceof Response) {
      try {
        ({ instance } = await WebAssembly.instantiateStreaming(src.clone(), imports));
      } catch {
        // Fallback for servers that don't send application/wasm.
        ({ instance } = await WebAssembly.instantiate(await src.arrayBuffer(), imports));
      }
    } else {
      ({ instance } = await WebAssembly.instantiate(src, imports));
    }
    const ex = instance.exports as unknown as BackproofExports;
    memory = ex.memory;
    ex._initialize();
    return new BackproofWasm(ex);
  }

  private callJson<T>(fn: (...a: number[]) => number, ...strings: string[]): T {
    const ptrs: number[] = [];
    const args: number[] = [];
    try {
      for (const s of strings) {
        const bytes = encoder.encode(s);
        const p = this.ex.tb_alloc(bytes.length);
        new Uint8Array(this.ex.memory.buffer, p, bytes.length).set(bytes);
        ptrs.push(p);
        args.push(p, bytes.length);
      }
      const out = fn(...args);
      const heap = new Uint8Array(this.ex.memory.buffer);
      let end = out;
      while (heap[end] !== 0) end++;
      return JSON.parse(decoder.decode(heap.subarray(out, end))) as T;
    } finally {
      for (const p of ptrs) this.ex.tb_free(p);
    }
  }

  load<T>(csv: string): T {
    return this.callJson<T>(this.ex.tb_load, csv);
  }
  check<T>(src: string): T {
    return this.callJson<T>(this.ex.tb_check, src);
  }
  run<T>(src: string, options: string): T {
    return this.callJson<T>(this.ex.tb_run, src, options);
  }
  sweep<T>(src: string, options: string): T {
    return this.callJson<T>(this.ex.tb_sweep, src, options);
  }

  /** Copies an OHLCV column out of linear memory (field: 0=time … 5=volume). */
  column(field: number): Float64Array {
    const n = this.ex.tb_bar_count();
    const ptr = this.ex.tb_column(field);
    return new Float64Array(this.ex.memory.buffer, ptr, n).slice();
  }
}
