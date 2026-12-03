import { describe, expect, it } from 'vitest';
import run from './__fixtures__/donchian-run.json';
import type { RunResult, Trade } from '../engine/types';
import { growthFactors, monteCarlo, pathStats, quantile } from './montecarlo';

const trade = (pnl: number, open = false): Trade => ({ side: 'long', entry_t: 0, entry_px: 1, exit_t: 0, exit_px: 1, qty: 1, pnl, ret: 0, fees: 0, bars: 1, reason: '', open });

describe('monte carlo', () => {
  it('rebuilds the engine’s final equity from the trade list (pnl is after fees)', () => {
    const r = run as unknown as RunResult;
    const f = growthFactors(r.trades, 10000);
    expect(f.length).toBe(r.trades.filter((t) => !t.open).length);
    expect(10000 * (1 + pathStats(f).total)).toBeCloseTo(r.metrics.final_equity, 3);
  });

  it('reshuffling never changes the final result, only the path', () => {
    const f = [1.1, 0.8, 1.05, 0.9, 1.2, 0.95];
    const total = pathStats(f).total;
    expect(pathStats([...f].reverse()).total).toBeCloseTo(total, 12);
    expect(pathStats([1.1, 1.2, 1.05, 0.8, 0.9, 0.95]).drawdown).toBeCloseTo(1 - 0.8 * 0.9 * 0.95, 12);
  });

  it('matches the exact permutation distribution on a small case', () => {
    // 5 trades -> 120 orders; compare the sampled 95th percentile with the exact one.
    const pnl = [300, -400, 250, -150, 500];
    const trades = pnl.map((p) => trade(p));
    const f = growthFactors(trades, 1000);
    const perms: number[][] = [];
    const permute = (rest: number[], acc: number[]) => {
      if (!rest.length) { perms.push(acc); return; }
      rest.forEach((x, i) => permute([...rest.slice(0, i), ...rest.slice(i + 1)], [...acc, x]));
    };
    permute(f, []);
    const exact = perms.map((p) => pathStats(p).drawdown).sort((a, b) => a - b);
    const mc = monteCarlo(trades, 1000, 40000, 3)!;
    // The sampled quantile must sit inside the exact distribution's 93rd–97th percentile band.
    expect(mc.drawdown95).toBeGreaterThanOrEqual(quantile(exact, 0.93) - 1e-9);
    expect(mc.drawdown95).toBeLessThanOrEqual(quantile(exact, 0.97) + 1e-9);
    expect(mc.drawdown99).toBeLessThanOrEqual(exact[exact.length - 1] + 1e-9);
  });

  it('reports certain loss and certain safety correctly', () => {
    const losers = monteCarlo([trade(-100), trade(-200), trade(-300)], 1000)!;
    expect(losers.lossChance).toBe(1);
    const winners = monteCarlo([trade(100), trade(50), trade(80)], 1000)!;
    expect(winners.lossChance).toBe(0);
    expect(winners.ruinChance).toBe(0);
    expect(winners.drawdown99).toBe(0);
    const wipe = monteCarlo([trade(-600), trade(-10), trade(5)], 1000)!; // the -600 trade alone is a 60% drop
    expect(wipe.ruinChance).toBeGreaterThan(0.6);
  });

  it('skips open trades and is repeatable with the same seed', () => {
    expect(growthFactors([trade(10), trade(5, true)], 100)).toEqual([1.1]);
    const r = run as unknown as RunResult;
    expect(monteCarlo(r.trades, 10000, 500, 9)).toEqual(monteCarlo(r.trades, 10000, 500, 9));
    expect(monteCarlo([trade(1)], 100)).toBeNull();
  });
});
