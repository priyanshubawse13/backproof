// Ready-made groups of markets for "Test on other markets". The point is a quick check that a
// rule isn't a one-market fluke, not a portfolio backtest: each market is tested on its own.
//
// These are today's large, well-known names, so they are survivors by definition. A rule that
// works on them may still have failed on companies that shrank or disappeared (survivorship bias).
import type { Exchange } from './data';

export interface Basket {
  id: string;
  name: string;
  kind: 'stock' | 'crypto';
  exchange?: Exchange;
  symbols: string[];
}

export const BASKETS: Basket[] = [
  { id: 'nifty', name: 'Indian large caps (NSE)', kind: 'stock', symbols: ['RELIANCE.NS', 'TCS.NS', 'HDFCBANK.NS', 'INFY.NS', 'ICICIBANK.NS', 'HINDUNILVR.NS', 'ITC.NS', 'SBIN.NS', 'BHARTIARTL.NS', 'LT.NS'] },
  { id: 'us', name: 'US large caps', kind: 'stock', symbols: ['AAPL', 'MSFT', 'AMZN', 'GOOGL', 'META', 'NVDA', 'JPM', 'XOM', 'JNJ', 'WMT'] },
  { id: 'indices', name: 'World indices', kind: 'stock', symbols: ['^NSEI', '^NSEBANK', '^GSPC', '^IXIC', '^DJI', '^FTSE', '^GDAXI', '^N225'] },
  { id: 'crypto', name: 'Major crypto (Coinbase)', kind: 'crypto', exchange: 'coinbase', symbols: ['BTC-USD', 'ETH-USD', 'SOL-USD', 'XRP-USD', 'DOGE-USD', 'ADA-USD', 'LINK-USD', 'LTC-USD'] },
];

/** Reads a typed list like "AAPL, tcs.ns  ^NSEI" into unique upper-case tickers (max 15). */
export function parseTickers(text: string): { symbols: string[]; invalid: string[] } {
  const seen = new Set<string>();
  const symbols: string[] = [], invalid: string[] = [];
  for (const raw of text.split(/[\s,;]+/)) {
    const s = raw.trim().toUpperCase();
    if (!s || seen.has(s)) continue;
    seen.add(s);
    if (/^[A-Z0-9^=.\-&]{1,24}$/.test(s)) symbols.push(s);
    else invalid.push(raw.trim());
  }
  return { symbols: symbols.slice(0, 15), invalid };
}

export interface MarketRow {
  symbol: string;
  ok: boolean;
  error?: string;
  totalReturn?: number;
  holdReturn?: number;
  cagr?: number;
  maxDrawdown?: number;
  trades?: number;
  years?: number;
}

export function summarizeMarkets(rows: MarketRow[]) {
  const ok = rows.filter((r) => r.ok && (r.trades ?? 0) > 0);
  const n = ok.length;
  const profitable = ok.filter((r) => (r.totalReturn ?? 0) > 0).length;
  const beatHold = ok.filter((r) => (r.totalReturn ?? 0) > (r.holdReturn ?? 0)).length;
  const cagrs = ok.map((r) => r.cagr ?? 0).sort((a, b) => a - b);
  const median = n ? (n % 2 ? cagrs[(n - 1) / 2] : (cagrs[n / 2 - 1] + cagrs[n / 2]) / 2) : NaN;
  let tone: 'gain' | 'caution' | 'loss' = 'loss';
  let text = 'No market produced any trades.';
  if (n) {
    if (profitable / n >= 0.7 && beatHold / n < 0.5) { tone = 'caution'; text = `Made money on ${profitable} of ${n} markets, but simply buying and holding did better on ${beatHold === 0 ? 'all' : n - beatHold} of them. The rule works in many places, it just doesn't add much.`; }
    else if (profitable / n >= 0.7) { tone = 'gain'; text = `Made money on ${profitable} of ${n} markets and beat buying and holding on ${beatHold}. The rule isn't just a fluke of one chart.`; }
    else if (profitable / n >= 0.5) { tone = 'caution'; text = `Made money on ${profitable} of ${n} markets. Mixed: it may only suit some markets.`; }
    else { text = `Made money on only ${profitable} of ${n} markets. The result on your chart is likely luck.`; }
  }
  return { tested: n, failed: rows.filter((r) => !r.ok).length, noTrades: rows.filter((r) => r.ok && !r.trades).length, profitable, beatHold, medianCagr: median, tone, text };
}
