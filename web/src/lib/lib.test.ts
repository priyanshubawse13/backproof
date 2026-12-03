import { describe, expect, it } from 'vitest';
import { decodeShare, encodeShare } from './share';
import { verdictFor } from './verdict';
import type { Metrics, RunResult } from '../engine/types';

describe('share links', () => {
  it('round-trips unicode strategies and settings', () => {
    const state = { src: '# ₹ strategy — test\nentry long when close > open\n', capital: 50000, fee: 0.03, symbol: 'SOLUSDT', interval: '1h' };
    expect(decodeShare(encodeShare(state))).toEqual(state);
  });
  it('rejects malformed or oversized payloads', () => {
    expect(decodeShare('#s=!!!')).toBeNull();
    expect(decodeShare('#s=eyJmb28iOjF9')).toBeNull(); // {"foo":1}: no src
    expect(decodeShare('#other')).toBeNull();
  });
});

const m = (over: Partial<Metrics>): Metrics => ({
  total_return: 0, cagr: 0, sharpe: 0, sortino: 0, calmar: 0, max_drawdown: -0.2, max_dd_duration_bars: 0, volatility: 0,
  final_equity: 10000, num_trades: 40, win_rate: 0.5, profit_factor: 1.2, expectancy: 0, avg_win: 0, avg_loss: 0,
  best_trade: 0, worst_trade: 0, avg_bars_held: 0, exposure: 0.5, total_fees: 0, years: 3, bars_per_year: 365, ...over,
});
const run = (s: Partial<Metrics>, b: Partial<Metrics>) => ({ metrics: m(s), benchmark: m(b) }) as RunResult;

describe('verdict', () => {
  it('never calls a losing strategy a win', () => {
    const v = verdictFor(run({ total_return: -0.15 }, { total_return: -0.22 }));
    expect(v.tone).toBe('caution');
    expect(v.headline).toMatch(/^Lost 15\.0%/);
  });
  it('reports outperformance with the drawdown comparison', () => {
    const v = verdictFor(run({ total_return: 0.8, max_drawdown: -0.1 }, { total_return: 0.3, max_drawdown: -0.5 }));
    expect(v.tone).toBe('gain');
    expect(v.headline).toBe('Beat buy & hold by 50 percentage points, with less than half the worst drawdown');
  });
  it('flags underperformance and no-trade runs', () => {
    expect(verdictFor(run({ total_return: 0.1 }, { total_return: 0.5 })).tone).toBe('caution');
    expect(verdictFor(run({ total_return: -0.1 }, { total_return: 0.5 })).tone).toBe('loss');
    expect(verdictFor(run({ num_trades: 0 }, {})).headline).toBe('No trades were taken');
  });
});

import { yahooQuery, yahooToCsv } from './yahoo';

describe('yahoo chart conversion', () => {
  it('asks for full daily and weekly history as a period, not range=max (which returns monthly bars)', () => {
    expect(yahooQuery('1d', 1796400000.7)).toBe('period1=-2208988800&period2=1796400000&interval=1d&includePrePost=false&events=div%2Csplits');
    expect(yahooQuery('1wk', 1796400000)).toContain('interval=1wk');
    expect(yahooQuery('1h', 1796400000)).toBe('range=730d&interval=1h&includePrePost=false&events=div%2Csplits');
    for (const i of ['1d', '1wk', '1h'] as const) expect(yahooQuery(i, 1796400000)).not.toContain('range=max');
  });
  it('refuses candles of a different size than requested', () => {
    const monthly = { chart: { result: [{ meta: { dataGranularity: '1mo' }, timestamp: [1191196800], indicators: { quote: [{ open: [1], high: [1], low: [1], close: [1], volume: [0] }] } }] } };
    expect(() => yahooToCsv(monthly, '1d')).toThrow(/sent 1mo candles instead of 1d/);
  });
  const sample = {
    chart: {
      result: [{
        meta: { gmtoffset: 19800, symbol: '^NSEI', currency: 'INR', longName: 'NIFTY 50' },
        timestamp: [1795664700, 1795751100, 1796010300],
        indicators: { quote: [{ open: [25873.2, 25839.25, null], high: [25974.9, 25909.1, null], low: [25733.5, 25565.9, null], close: [25884.5, 25607.2, null], volume: [385200, 316500, null] }] },
      }],
      error: null,
    },
  };
  it('snaps daily bars to the exchange-local date and skips empty sessions', () => {
    const out = yahooToCsv(sample, '1d');
    expect(out.rows).toBe(2);
    expect(out.name).toBe('NIFTY 50');
    const first = out.csv.split('\n')[1].split(',');
    // 1795664700 = 09:15 IST; the bar must land on that IST calendar date at 00:00 UTC.
    expect(Number(first[0]) % 86400).toBe(0);
    expect(new Date(Number(first[0]) * 1000).toISOString().slice(0, 10)).toBe(new Date((1795664700 + 19800) * 1000).toISOString().slice(0, 10));
    expect(first[4]).toBe('25884.5');
  });
  it('surfaces provider errors', () => {
    expect(() => yahooToCsv({ chart: { result: null, error: { code: 'Not Found', description: 'No data found, symbol may be delisted' } } }, '1d')).toThrow(/delisted/);
  });
});
