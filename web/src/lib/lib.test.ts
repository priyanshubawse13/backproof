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
