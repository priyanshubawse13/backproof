// Market data sources. Crypto candles are fetched directly by the browser from
// exchanges whose public APIs allow cross-origin requests. Stock history comes
// through a narrow edge proxy (/api/chart) because Yahoo Finance doesn't allow
// browser requests. Strategies and uploads never leave the device.
import type { StockInterval } from './yahoo';

export const INTERVALS = ['15m', '1h', '4h', '1d', '1w'] as const;
export type Interval = (typeof INTERVALS)[number];

export type Exchange = 'coinbase' | 'okx' | 'binanceus';

export const EXCHANGES: Record<Exchange, { name: string; intervals: Interval[]; example: string; popular: string[] }> = {
  coinbase: { name: 'Coinbase', intervals: ['15m', '1h', '1d'], example: 'BTC-USD', popular: ['BTC-USD', 'ETH-USD', 'SOL-USD', 'XRP-USD', 'DOGE-USD', 'ADA-USD', 'AVAX-USD', 'LINK-USD', 'LTC-USD'] },
  okx: { name: 'OKX', intervals: ['15m', '1h', '4h', '1d', '1w'], example: 'BTC-USDT', popular: ['BTC-USDT', 'ETH-USDT', 'SOL-USDT', 'XRP-USDT', 'DOGE-USDT', 'BNB-USDT', 'TON-USDT', 'ADA-USDT'] },
  binanceus: { name: 'Binance.US', intervals: ['15m', '1h', '4h', '1d', '1w'], example: 'BTCUSDT', popular: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BTCUSD', 'ETHUSD'] },
};

export interface DataSet {
  label: string;
  csv: string;
  source: 'crypto' | 'stock' | 'csv' | 'sample';
  exchange?: Exchange;
  symbol?: string;
  interval?: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function intervalSeconds(i: Interval): number {
  const n = parseInt(i, 10);
  const unit = i.slice(-1);
  return n * (unit === 'm' ? 60 : unit === 'h' ? 3600 : unit === 'd' ? 86400 : 7 * 86400);
}

/** GET a JSON API, waiting and retrying when the exchange says we're asking too often. */
async function getJson(url: string, attempt = 0): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url);
  } catch {
    throw new Error('network');
  }
  const text = await res.text();
  let body: unknown = null;
  try { body = JSON.parse(text); } catch { /* non-JSON error page */ }
  if (!res.ok) {
    if (res.status === 429 && attempt < 4) {
      await sleep(1000 * 2 ** attempt);
      return getJson(url, attempt + 1);
    }
    const msg = (body as { message?: string; msg?: string } | null)?.message ?? (body as { msg?: string } | null)?.msg;
    throw new Error(msg || `HTTP ${res.status}`);
  }
  return body;
}

type Row = [number, number, number, number, number, number]; // t(s), o, h, l, c, v

// ---------- Coinbase Exchange: 300 candles per request, newest first.
// Windows are time-based, so they're fetched 4 at a time (under the 10 req/s public limit).
async function coinbase(symbol: string, interval: Interval, maxBars: number, progress: (n: number) => void): Promise<Row[]> {
  const gran = intervalSeconds(interval);
  const rows = new Map<number, Row>();
  let end = Math.floor(Date.now() / 1000);
  const windows = Math.ceil(maxBars / 300) + 1;
  for (let w = 0; w < windows && rows.size < maxBars; w += 4) {
    const batch: Promise<[number, number, number, number, number, number][]>[] = [];
    for (let k = 0; k < 4 && w + k < windows; k++) {
      const e = end - k * gran * 300, st = e - gran * 300;
      batch.push(getJson(`https://api.exchange.coinbase.com/products/${encodeURIComponent(symbol)}/candles?granularity=${gran}&start=${new Date(st * 1000).toISOString()}&end=${new Date(e * 1000).toISOString()}`) as never);
    }
    const results = await Promise.all(batch);
    end -= batch.length * gran * 300;
    let got = 0;
    for (const data of results) {
      if (!Array.isArray(data)) continue;
      for (const [t, low, high, open, close, vol] of data) { rows.set(t, [t, open, high, low, close, vol]); got++; }
    }
    progress(rows.size);
    if (got === 0) break; // reached the product's listing date
    await sleep(350);
  }
  return [...rows.values()];
}

// ---------- OKX: 100 candles per request via history-candles, newest first.
const OKX_BAR: Record<Interval, string> = { '15m': '15m', '1h': '1H', '4h': '4H', '1d': '1Dutc', '1w': '1Wutc' };
async function okx(symbol: string, interval: Interval, maxBars: number, progress: (n: number) => void): Promise<Row[]> {
  const rows = new Map<number, Row>();
  let after = '';
  while (rows.size < maxBars) {
    const url = `https://www.okx.com/api/v5/market/history-candles?instId=${encodeURIComponent(symbol)}&bar=${OKX_BAR[interval]}&limit=100${after ? `&after=${after}` : ''}`;
    const body = (await getJson(url)) as { code: string; msg: string; data: string[][] };
    if (body.code !== '0') throw new Error(body.msg || 'OKX error');
    if (!body.data.length) break;
    for (const k of body.data) {
      if (k[8] === '0') continue; // candle still forming
      const t = Math.floor(Number(k[0]) / 1000);
      rows.set(t, [t, +k[1], +k[2], +k[3], +k[4], +k[5]]);
    }
    progress(rows.size);
    after = body.data[body.data.length - 1][0];
    if (body.data.length < 100) break;
    await sleep(110); // 20 requests / 2 s limit
  }
  return [...rows.values()];
}

// ---------- Binance.US: 1000 klines per request.
async function binanceUs(symbol: string, interval: Interval, maxBars: number, progress: (n: number) => void): Promise<Row[]> {
  const rows = new Map<number, Row>();
  let end: number | undefined;
  while (rows.size < maxBars) {
    const url = `https://api.binance.us/api/v3/klines?symbol=${encodeURIComponent(symbol)}&interval=${interval}&limit=1000${end ? `&endTime=${end}` : ''}`;
    const data = (await getJson(url)) as [number, string, string, string, string, string][];
    if (!Array.isArray(data) || !data.length) break;
    for (const k of data) {
      const t = Math.floor(k[0] / 1000);
      rows.set(t, [t, +k[1], +k[2], +k[3], +k[4], +k[5]]);
    }
    progress(rows.size);
    if (data.length < 1000) break;
    end = data[0][0] - 1;
  }
  return [...rows.values()];
}

export function normalizeSymbol(exchange: Exchange, raw: string): string {
  let s = raw.trim().toUpperCase().replace(/[^A-Z0-9-/]/g, '').replace('/', '-');
  if (exchange === 'binanceus') s = s.replace(/-/g, '');
  else if (!s.includes('-')) {
    // Accept "BTCUSDT" / "BTCUSD" style input for dash-separated venues.
    const m = /^([A-Z0-9]+?)(USDT|USDC|USD|EUR|GBP|BTC|ETH)$/.exec(s);
    if (m) s = `${m[1]}-${m[2]}`;
  }
  return s;
}

/** Fetches up to `maxBars` of the most recent completed candles. */
export async function loadCrypto(exchange: Exchange, rawSymbol: string, interval: Interval, maxBars = 5000, onProgress?: (n: number) => void): Promise<DataSet> {
  const symbol = normalizeSymbol(exchange, rawSymbol);
  const ex = EXCHANGES[exchange];
  if (!symbol) throw new Error(`Enter a pair, e.g. ${ex.example}`);
  if (!ex.intervals.includes(interval)) throw new Error(`${ex.name} doesn't offer ${interval} candles. Pick another interval or exchange.`);
  const progress = onProgress ?? (() => {});
  let rows: Row[];
  try {
    rows = exchange === 'coinbase' ? await coinbase(symbol, interval, maxBars, progress)
      : exchange === 'okx' ? await okx(symbol, interval, maxBars, progress)
      : await binanceUs(symbol, interval, maxBars, progress);
  } catch (e) {
    const m = (e as Error).message;
    if (m === 'network') throw new Error(exchange === 'binanceus'
      ? `Binance.US didn't return ${symbol}. Check the pair (e.g. ${ex.example}) or try another exchange.`
      : `Couldn't reach ${ex.name}. Check your connection or try another exchange.`);
    if (/not ?found|invalid|doesn't exist|instrument/i.test(m)) throw new Error(`${ex.name} doesn't list ${symbol}. Try ${ex.example}.`);
    throw new Error(`${ex.name}: ${m}`);
  }
  if (rows.length === 0) throw new Error(`${ex.name} returned no candles for ${symbol}. Try ${ex.example}.`);
  rows.sort((a, b) => a[0] - b[0]);
  // Drop a still-forming final candle so results don't change on refresh.
  const now = Date.now() / 1000;
  if (rows.length > 1 && rows[rows.length - 1][0] + intervalSeconds(interval) > now) rows.pop();
  const kept = rows.slice(-maxBars);
  let csv = 'time,open,high,low,close,volume\n';
  for (const r of kept) csv += `${r.join(',')}\n`;
  return { label: `${symbol} on ${ex.name}`, csv, source: 'crypto', exchange, symbol, interval };
}

/** Stocks, ETFs and indices via the /api/chart edge proxy (Yahoo Finance data). */
export async function loadStock(rawSymbol: string, interval: StockInterval): Promise<DataSet> {
  const symbol = rawSymbol.trim().toUpperCase();
  if (!/^[A-Z0-9^=.\-&]{1,24}$/.test(symbol)) throw new Error('Enter a ticker like AAPL, RELIANCE.NS or ^NSEI');
  let res: Response;
  try {
    res = await fetch(`/api/chart?symbol=${encodeURIComponent(symbol)}&interval=${interval}`);
  } catch {
    throw new Error("Couldn't reach the stock data service. Upload a CSV instead.");
  }
  if (!res.ok) {
    let msg = `Stock data unavailable (${res.status})`;
    try { msg = ((await res.json()) as { error?: string }).error ?? msg; } catch { /* ignore */ }
    if (res.status === 404 && !res.headers.get('content-type')?.includes('json')) msg = 'Stock data is only available on the live site. Upload a CSV here instead.';
    throw new Error(msg);
  }
  const csv = await res.text();
  const name = decodeURIComponent(res.headers.get('x-backproof-name') ?? '') || symbol;
  return { label: name === symbol ? symbol : `${name} (${symbol})`, csv, source: 'stock', symbol, interval };
}

/** Deterministic synthetic market (regime-switching GBM) used when offline. */
export function sampleData(bars = 2500, seed = 7): DataSet {
  let s = seed >>> 0;
  const rand = () => {
    s = (s + 0x6d2b79f5) >>> 0; // mulberry32
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const gauss = () => Math.sqrt(-2 * Math.log(rand() + 1e-12)) * Math.cos(2 * Math.PI * rand());
  let px = 100, drift = 0.0008, vol = 0.02;
  const start = Date.UTC(2018, 0, 1) / 1000;
  let csv = 'time,open,high,low,close,volume\n';
  for (let i = 0; i < bars; i++) {
    if (rand() < 0.01) { drift = (rand() - 0.45) * 0.004; vol = 0.012 + rand() * 0.03; }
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
