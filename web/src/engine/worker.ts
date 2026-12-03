/// <reference lib="webworker" />
// Each worker owns one engine instance (and one copy of the dataset). The UI
// thread never blocks: runs and sweeps happen here, sweeps fan out across workers.
import { BackproofWasm } from './wasm';

type Req =
  | { id: number; type: 'init'; wasmUrl: string }
  | { id: number; type: 'load'; csv: string; columns?: boolean }
  | { id: number; type: 'check'; src: string }
  | { id: number; type: 'run'; src: string; options: string }
  | { id: number; type: 'sweep'; src: string; options: string };

let engine: BackproofWasm | null = null;

self.onmessage = async (ev: MessageEvent<Req>) => {
  const msg = ev.data;
  const reply = (payload: unknown, transfer: Transferable[] = []) =>
    (self as unknown as Worker).postMessage({ id: msg.id, ok: true, payload }, transfer);
  try {
    if (msg.type === 'init') {
      engine = await BackproofWasm.instantiate(fetch(msg.wasmUrl));
      reply(true);
      return;
    }
    if (!engine) throw new Error('Engine not initialised');
    const t0 = performance.now();
    switch (msg.type) {
      case 'load': {
        const info = engine.load<Record<string, unknown>>(msg.csv);
        if (msg.columns && info.ok) {
          const cols = [0, 1, 2, 3, 4, 5].map((f) => engine!.column(f));
          reply({ info, cols }, cols.map((c) => c.buffer));
        } else {
          reply({ info });
        }
        break;
      }
      case 'check':
        reply(engine.check(msg.src));
        break;
      case 'run': {
        const r = engine.run<Record<string, unknown>>(msg.src, msg.options);
        r.elapsed_ms = performance.now() - t0;
        reply(r);
        break;
      }
      case 'sweep': {
        const r = engine.sweep<Record<string, unknown>>(msg.src, msg.options);
        r.elapsed_ms = performance.now() - t0;
        reply(r);
        break;
      }
    }
  } catch (e) {
    (self as unknown as Worker).postMessage({ id: msg.id, ok: false, error: String((e as Error)?.message ?? e) });
  }
};
