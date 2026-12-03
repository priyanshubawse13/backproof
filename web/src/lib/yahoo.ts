// Converts a Yahoo Finance v8 chart response into the engine's CSV format.
// Shared by the edge proxy (api/chart.ts) and unit tests.

export const STOCK_INTERVALS = { '1d': 'max', '1wk': 'max', '1h': '730d' } as const;
export type StockInterval = keyof typeof STOCK_INTERVALS;

/**
 * Query string for Yahoo's v8 chart endpoint. Yahoo answers `range=max` with monthly candles
 * whatever interval is asked for, so full history is requested as an explicit period
 * (from 1900 to now) instead. Hourly data only exists for the last 730 days.
 */
export function yahooQuery(interval: StockInterval, nowSec: number): string {
  const span = interval === '1h' ? 'range=730d' : `period1=-2208988800&period2=${Math.floor(nowSec)}`;
  return `${span}&interval=${interval}&includePrePost=false&events=div%2Csplits`;
}

export const SYMBOL_RE = /^[A-Za-z0-9^=.\-&]{1,24}$/;

interface YahooChart {
  chart?: {
    result?: {
      meta?: { gmtoffset?: number; symbol?: string; currency?: string; longName?: string; shortName?: string; dataGranularity?: string };
      timestamp?: number[];
      indicators?: { quote?: { open?: (number | null)[]; high?: (number | null)[]; low?: (number | null)[]; close?: (number | null)[]; volume?: (number | null)[] }[] };
    }[] | null;
    error?: { code?: string; description?: string } | null;
  };
}

export interface ConvertedChart {
  csv: string;
  rows: number;
  name: string;
  currency: string;
}

export function yahooToCsv(json: YahooChart, interval: StockInterval): ConvertedChart {
  const err = json.chart?.error;
  if (err) throw new Error(err.description || err.code || 'Unknown symbol');
  const r = json.chart?.result?.[0];
  const ts = r?.timestamp ?? [];
  const q = r?.indicators?.quote?.[0];
  if (!r || !q || ts.length === 0) throw new Error('No price history for that symbol');
  // Never pass off candles of another size as the ones requested (Yahoo has silently done this).
  const g = r.meta?.dataGranularity;
  if (g && g !== interval) throw new Error(`The price provider sent ${g} candles instead of ${interval}. Try another interval or upload a CSV.`);
  const off = r.meta?.gmtoffset ?? 0;
  const lines = ['time,open,high,low,close,volume'];
  for (let i = 0; i < ts.length; i++) {
    const c = q.close?.[i];
    if (c === null || c === undefined || !Number.isFinite(c) || c <= 0) continue; // holidays / halted sessions
    const o = q.open?.[i] ?? c, h = q.high?.[i] ?? c, l = q.low?.[i] ?? c, v = q.volume?.[i] ?? 0;
    // Daily and weekly bars are stamped at the exchange's open (e.g. 09:15 IST). Snap them to the
    // exchange-local calendar date so each bar lands on the right day in UTC.
    const t = interval === '1h' ? ts[i] : Math.floor((ts[i] + off) / 86400) * 86400;
    lines.push(`${t},${o},${h},${l},${c},${v}`);
  }
  if (lines.length < 2) throw new Error('No price history for that symbol');
  return {
    csv: lines.join('\n') + '\n',
    rows: lines.length - 1,
    name: r.meta?.longName || r.meta?.shortName || r.meta?.symbol || '',
    currency: r.meta?.currency || '',
  };
}
