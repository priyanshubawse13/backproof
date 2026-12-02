import { useRef, useState } from 'react';
import { EXCHANGES, type Exchange, type Interval } from '../lib/data';
import type { StockInterval } from '../lib/yahoo';

export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

type Mode = 'crypto' | 'stock' | 'file';

interface Props {
  busy: boolean;
  onCrypto: (exchange: Exchange, symbol: string, interval: Interval, bars: number) => void;
  onStock: (symbol: string, interval: StockInterval) => void;
  onFile: (name: string, text: string) => void;
  onSample: () => void;
  onError: (msg: string) => void;
}

const INTERVAL_LABEL: Record<Interval, string> = { '15m': '15 minutes', '1h': '1 hour', '4h': '4 hours', '1d': 'Daily', '1w': 'Weekly' };
const STOCK_EXAMPLES = [
  { s: '^NSEI', label: 'Nifty 50' },
  { s: 'RELIANCE.NS', label: 'Reliance' },
  { s: 'SPY', label: 'S&P 500 ETF' },
  { s: 'AAPL', label: 'Apple' },
];

export default function DataPicker({ busy, onCrypto, onStock, onFile, onSample, onError }: Props) {
  const [mode, setMode] = useState<Mode>('crypto');
  const [exchange, setExchange] = useState<Exchange>('coinbase');
  const [pair, setPair] = useState('BTC-USD');
  const [iv, setIv] = useState<Interval>('1d');
  const [bars, setBars] = useState(5000);
  const [ticker, setTicker] = useState('^NSEI');
  const [stockIv, setStockIv] = useState<StockInterval>('1d');
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const ex = EXCHANGES[exchange];

  const readFile = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > MAX_UPLOAD_BYTES) return onError(`That file is ${(f.size / 1e6).toFixed(0)} MB. The limit is 50 MB, so trim older rows and try again.`);
    if (!/\.(csv|txt|tsv)$/i.test(f.name) && f.type && !f.type.startsWith('text/')) return onError('Upload a .csv file with date, open, high, low, close and volume columns.');
    const text = await f.text();
    if (text.includes('\u0000')) return onError("That file doesn't look like text. Export your data as CSV and try again.");
    onFile(f.name, text);
  };

  const switchExchange = (e: Exchange) => {
    setExchange(e);
    setPair(EXCHANGES[e].example);
    if (!EXCHANGES[e].intervals.includes(iv)) setIv('1d');
  };

  return (
    <div>
      <div role="tablist" aria-label="Data source" className="mb-3 flex gap-5 border-b border-paper-line">
        <button role="tab" aria-selected={mode === 'crypto'} className="tab" onClick={() => setMode('crypto')}>Crypto</button>
        <button role="tab" aria-selected={mode === 'stock'} className="tab" onClick={() => setMode('stock')}>Stocks and indices</button>
        <button role="tab" aria-selected={mode === 'file'} className="tab" onClick={() => setMode('file')}>Your CSV</button>
      </div>

      {mode === 'crypto' && (
        <form className="grid grid-cols-2 gap-2" onSubmit={(e) => { e.preventDefault(); onCrypto(exchange, pair, iv, bars); }}>
          <div>
            <label className="field-label" htmlFor="ex">Exchange</label>
            <select id="ex" className="field" value={exchange} onChange={(e) => switchExchange(e.target.value as Exchange)}>
              {(Object.keys(EXCHANGES) as Exchange[]).map((k) => <option key={k} value={k}>{EXCHANGES[k].name}</option>)}
            </select>
          </div>
          <div>
            <label className="field-label" htmlFor="pair">Pair</label>
            <input id="pair" className="field uppercase" list="pairs" value={pair} maxLength={20} spellCheck={false} autoComplete="off"
              onChange={(e) => setPair(e.target.value.toUpperCase())} />
            <datalist id="pairs">{ex.popular.map((s) => <option key={s} value={s} />)}</datalist>
          </div>
          <div>
            <label className="field-label" htmlFor="iv">Candles</label>
            <select id="iv" className="field" value={iv} onChange={(e) => setIv(e.target.value as Interval)}>
              {ex.intervals.map((i) => <option key={i} value={i}>{INTERVAL_LABEL[i]}</option>)}
            </select>
          </div>
          <div>
            <label className="field-label" htmlFor="bars">History</label>
            <select id="bars" className="field" value={bars} onChange={(e) => setBars(Number(e.target.value))}>
              {[1000, 2000, 5000, 10000, 20000].map((b) => <option key={b} value={b}>Up to {b.toLocaleString()} bars</option>)}
            </select>
          </div>
          <button type="submit" className="btn-quiet col-span-2 mt-1" disabled={busy}>{busy ? 'Loading…' : 'Load prices'}</button>
        </form>
      )}

      {mode === 'stock' && (
        <form className="grid grid-cols-[1fr_auto] gap-2" onSubmit={(e) => { e.preventDefault(); onStock(ticker, stockIv); }}>
          <div>
            <label className="field-label" htmlFor="tk">Ticker</label>
            <input id="tk" className="field uppercase" value={ticker} maxLength={24} spellCheck={false} autoComplete="off"
              onChange={(e) => setTicker(e.target.value.toUpperCase())} />
          </div>
          <div>
            <label className="field-label" htmlFor="siv">Candles</label>
            <select id="siv" className="field" value={stockIv} onChange={(e) => setStockIv(e.target.value as StockInterval)}>
              <option value="1d">Daily</option>
              <option value="1wk">Weekly</option>
              <option value="1h">Hourly, last 2 years</option>
            </select>
          </div>
          <div className="col-span-2 flex flex-wrap gap-1.5">
            {STOCK_EXAMPLES.map((x) => (
              <button key={x.s} type="button" onClick={() => setTicker(x.s)}
                className={`rounded border px-2 py-0.5 text-xs ${ticker === x.s ? 'border-signal bg-signal-tint text-ink' : 'border-paper-line bg-paper-raised text-ink-soft hover:border-ink-faint'}`}>
                {x.label}
              </button>
            ))}
          </div>
          <button type="submit" className="btn-quiet col-span-2 mt-1" disabled={busy}>{busy ? 'Loading…' : 'Load prices'}</button>
          <p className="col-span-2 text-xs leading-relaxed text-ink-mute">
            Use Yahoo Finance tickers: <span className="font-mono">.NS</span> for NSE, <span className="font-mono">.BO</span> for BSE,
            plain symbols for US stocks. Prices aren't adjusted for splits or dividends.
          </p>
        </form>
      )}

      {mode === 'file' && (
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
            <span className="mt-1 text-xs text-ink-mute">It stays on your device and is never uploaded.</span>
          </button>
          <input ref={fileRef} type="file" accept=".csv,.txt,.tsv,text/csv" className="hidden" onChange={(e) => { readFile(e.target.files?.[0]); e.target.value = ''; }} />
          <p className="mt-3 text-xs leading-relaxed text-ink-mute">
            Works with exports from Yahoo Finance, NSE/BSE, TradingView, Zerodha and Binance. It needs a date column and a
            close column. Open, high, low and volume are used when present.
          </p>
          <button type="button" className="mt-2 text-xs font-medium text-signal hover:underline" onClick={onSample}>
            No file handy? Use a synthetic sample
          </button>
        </div>
      )}
    </div>
  );
}
