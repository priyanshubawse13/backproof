import { useRef, useState } from 'react';
import { INTERVALS, POPULAR_SYMBOLS, type Interval } from '../lib/data';

export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

interface Props {
  busy: boolean;
  symbol: string;
  interval: Interval;
  onBinance: (symbol: string, interval: Interval, bars: number) => void;
  onFile: (name: string, text: string) => void;
  onSample: () => void;
  onError: (msg: string) => void;
}

const INTERVAL_LABEL: Record<Interval, string> = { '15m': '15 minutes', '1h': '1 hour', '4h': '4 hours', '1d': 'Daily', '1w': 'Weekly' };

export default function DataPicker({ busy, symbol, interval, onBinance, onFile, onSample, onError }: Props) {
  const [mode, setMode] = useState<'crypto' | 'file'>('crypto');
  const [sym, setSym] = useState(symbol);
  const [iv, setIv] = useState<Interval>(interval);
  const [bars, setBars] = useState(5000);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const readFile = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > MAX_UPLOAD_BYTES) return onError(`That file is ${(f.size / 1e6).toFixed(0)} MB. The limit is 50 MB — trim older rows and try again.`);
    if (!/\.(csv|txt|tsv)$/i.test(f.name) && f.type && !f.type.startsWith('text/')) return onError('Upload a .csv file with date, open, high, low, close and volume columns.');
    const text = await f.text();
    if (text.includes('\u0000')) return onError("That file doesn't look like text. Export your data as CSV and try again.");
    onFile(f.name, text);
  };

  return (
    <div>
      <div role="tablist" aria-label="Data source" className="mb-3 flex gap-5 border-b border-paper-line">
        <button role="tab" aria-selected={mode === 'crypto'} className="tab" onClick={() => setMode('crypto')}>Crypto prices</button>
        <button role="tab" aria-selected={mode === 'file'} className="tab" onClick={() => setMode('file')}>Your CSV</button>
      </div>

      {mode === 'crypto' ? (
        <form
          className="grid grid-cols-[1fr_auto] gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            onBinance(sym, iv, bars);
          }}
        >
          <div className="col-span-2">
            <label className="field-label" htmlFor="sym">Binance pair</label>
            <input id="sym" className="field uppercase" list="symbols" value={sym} maxLength={20} spellCheck={false}
              onChange={(e) => setSym(e.target.value.toUpperCase())} />
            <datalist id="symbols">{POPULAR_SYMBOLS.map((s) => <option key={s} value={s} />)}</datalist>
          </div>
          <div>
            <label className="field-label" htmlFor="iv">Candles</label>
            <select id="iv" className="field" value={iv} onChange={(e) => setIv(e.target.value as Interval)}>
              {INTERVALS.map((i) => <option key={i} value={i}>{INTERVAL_LABEL[i]}</option>)}
            </select>
          </div>
          <div>
            <label className="field-label" htmlFor="bars">History</label>
            <select id="bars" className="field" value={bars} onChange={(e) => setBars(Number(e.target.value))}>
              {[1000, 2000, 5000, 10000, 20000].map((b) => <option key={b} value={b}>{b.toLocaleString()} bars</option>)}
            </select>
          </div>
          <button type="submit" className="btn-quiet col-span-2 mt-1" disabled={busy}>
            {busy ? 'Loading…' : 'Load prices'}
          </button>
        </form>
      ) : (
        <div>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => { e.preventDefault(); setDragging(false); readFile(e.dataTransfer.files[0]); }}
            className={`flex w-full flex-col items-center justify-center rounded border border-dashed px-4 py-6 text-center transition-colors ${dragging ? 'border-signal bg-signal-tint' : 'border-ink-faint bg-paper-raised hover:border-signal'}`}
          >
            <span className="text-sm font-medium text-ink">Drop a CSV here or choose a file</span>
            <span className="mt-1 text-xs text-ink-mute">Stays on your device. Never uploaded.</span>
          </button>
          <input ref={fileRef} type="file" accept=".csv,.txt,.tsv,text/csv" className="hidden" onChange={(e) => { readFile(e.target.files?.[0]); e.target.value = ''; }} />
          <p className="mt-3 text-xs leading-relaxed text-ink-mute">
            Works with exports from Yahoo Finance, NSE/BSE, TradingView, Zerodha and Binance. Needs a date column and a
            close column; open, high, low and volume are used when present.
          </p>
          <button type="button" className="mt-2 text-xs font-medium text-signal hover:underline" onClick={onSample}>
            No file handy? Use a synthetic sample
          </button>
        </div>
      )}
    </div>
  );
}
