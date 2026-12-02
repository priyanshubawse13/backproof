// Market data sources. Everything is fetched directly from the browser; nothing
// is proxied through a Tapebench server (there isn't one).

export const INTERVALS = ['15m', '1h', '4h', '1d', '1w'] as const;
export type Interval = (typeof INTERVALS)[number];

export const POPULAR_SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT', 'ADAUSDT', 'AVAXUSDT', 'LINKUSDT', 'MATICUSDT'];

const BINANCE_HOSTS = ['https://data-api.binance.vision', 'https://api.binance.com'];

export interface DataSet {
  label: string;
  csv: string;
  source: 'binance' | 'csv' | 'sample';
  symbol?: string;
  interval?: Interval;
}

type Kline = [number, string, string, string, string, string, ...unknown[]];

async function fetchKlines(host: string, symbol: string, interval: Interval, endTime?: number): Promise<Kline[]> {
  const params = new URLSearchParams({ symbol, interval, limit: '1000' });
  if (endTime !== undefined) params.set('endTime', String(endTime));
  const res = await fetch(`${host}/api/v3/klines?${params}`);
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const body = await res.json();
      if (body?.msg) msg = body.msg;
    } catch { /* ignore */ }
    throw new Error(msg);
  }
  return res.json();
}

/** Fetches up to `maxBars` most-recent candles, paging backwards 1000 at a time. */
export async function loadBinance(
  symbol: string,
  interval: Interval,
  maxBars = 5000,
  onProgress?: (n: number) => void,
): Promise<DataSet> {
  symbol = symbol.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!symbol) throw new Error('Enter a symbol, e.g. BTCUSDT');
  let lastErr: unknown = null;
  for (const host of BINANCE_HOSTS) {
    try {
      const all: Kline[] = [];
      let end: number | undefined;
      while (all.length < maxBars) {
        const batch = await fetchKlines(host, symbol, interval, end);
        if (batch.length === 0) break;
        all.unshift(...batch);
        onProgress?.(all.length);
        if (batch.length < 1000) break;
        end = batch[0][0] - 1;
      }
      if (all.length === 0) throw new Error(`No data for ${symbol}`);
      const rows = all.slice(-maxBars);
      // Drop the still-forming last candle so results don't change on refresh.
      const now = Date.now();
      const ms = intervalMs(interval);
      if (rows.length > 1 && rows[rows.length - 1][0] + ms > now) rows.pop();
      let csv = 'time,open,high,low,close,volume\n';
      for (const k of rows) csv += `${Math.floor(k[0] / 1000)},${k[1]},${k[2]},${k[3]},${k[4]},${k[5]}\n`;
      return { label: `${symbol} · ${interval} · Binance`, csv, source: 'binance', symbol, interval };
    } catch (e) {
      lastErr = e;
      if (e instanceof Error && /Invalid symbol/i.test(e.message)) throw new Error(`Binance doesn't list "${symbol}" — try a pair like BTCUSDT`);
    }
  }
  throw new Error(`Couldn't reach Binance (${(lastErr as Error)?.message ?? 'network error'}). Try uploading a CSV instead.`);
}

export function intervalMs(i: Interval): number {
  const n = parseInt(i, 10);
  const unit = i.slice(-1);
  const mult = unit === 'm' ? 60e3 : unit === 'h' ? 3600e3 : unit === 'd' ? 86400e3 : 7 * 86400e3;
  return n * mult;
}

/** Deterministic synthetic market (regime-switching GBM) used when offline. */
export function sampleData(bars = 2500, seed = 7): DataSet {
  let s = seed >>> 0;
  const rand = () => {
    // mulberry32
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const gauss = () => Math.sqrt(-2 * Math.log(rand() + 1e-12)) * Math.cos(2 * Math.PI * rand());
  let px = 100;
  let drift = 0.0008;
  let vol = 0.02;
  const start = Date.UTC(2018, 0, 1) / 1000;
  let csv = 'time,open,high,low,close,volume\n';
  for (let i = 0; i < bars; i++) {
    if (rand() < 0.01) {
      drift = (rand() - 0.45) * 0.004;
      vol = 0.012 + rand() * 0.03;
    }
    const o = px;
    const c = o * Math.exp(drift + vol * gauss());
    const h = Math.max(o, c) * (1 + Math.abs(gauss()) * vol * 0.4);
    const l = Math.min(o, c) * (1 - Math.abs(gauss()) * vol * 0.4);
    const v = 1e6 * (0.5 + rand()) * (1 + Math.abs(c / o - 1) * 20);
    csv += `${start + i * 86400},${o.toFixed(4)},${h.toFixed(4)},${l.toFixed(4)},${c.toFixed(4)},${v.toFixed(0)}\n`;
    px = c;
  }
  return { label: 'Synthetic sample (not real prices)', csv, source: 'sample' };
}
