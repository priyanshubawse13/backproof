// Monte Carlo on the closed trades of a backtest: how bad could it have looked if the same
// trades had come in a different order, or if you'd drawn a different mix of them?
//
// Each trade is turned into an equity growth factor (1 + pnl / equity before the trade), so the
// effect of position sizing as a share of equity is kept. Drawdowns here are measured trade by
// trade (equity after each closed trade), so they can be smaller than the bar-by-bar drawdown
// in the main results.
import type { Trade } from '../engine/types';

export interface MonteCarloResult {
  trades: number;
  runs: number;
  /** Max drawdown (as a positive fraction) of the actual trade sequence. */
  actualDrawdown: number;
  /** Reshuffled order: the drawdown exceeded in only 5% / 1% of runs. */
  drawdown95: number;
  drawdown99: number;
  /** Resampled trades (bootstrap): total return percentiles. */
  return5: number;
  return50: number;
  return95: number;
  /** Share of resampled runs that ended with less money than they started with. */
  lossChance: number;
  /** Share of resampled runs that fell 50% or more from a peak at some point. */
  ruinChance: number;
  ruinLevel: number;
}

export function growthFactors(trades: Trade[], capital: number): number[] {
  const out: number[] = [];
  let equity = capital;
  for (const t of trades) {
    if (t.open) continue;
    if (!(equity > 0)) break;
    out.push(Math.max(0, 1 + t.pnl / equity));
    equity += t.pnl;
  }
  return out;
}

/** Max drawdown (positive fraction) and total return of a sequence of growth factors. */
export function pathStats(factors: ArrayLike<number>): { drawdown: number; total: number } {
  let eq = 1, peak = 1, dd = 0;
  for (let i = 0; i < factors.length; i++) {
    eq *= factors[i];
    if (eq > peak) peak = eq;
    const d = 1 - eq / peak;
    if (d > dd) dd = d;
  }
  return { drawdown: dd, total: eq - 1 };
}

function mulberry32(seed: number) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Value at quantile q (0..1) of an ascending-sorted array, by linear interpolation. */
export function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export function monteCarlo(trades: Trade[], capital: number, runs = 2000, seed = 1, ruinLevel = 0.5): MonteCarloResult | null {
  const f = growthFactors(trades, capital);
  const n = f.length;
  if (n < 2) return null;
  const rnd = mulberry32(seed);
  const shuffled = Float64Array.from(f);
  const drawn = new Float64Array(n);
  const dds: number[] = [];
  const rets: number[] = [];
  let losses = 0, ruins = 0;
  for (let r = 0; r < runs; r++) {
    // Same trades, different order (Fisher–Yates).
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      const tmp = shuffled[i]; shuffled[i] = shuffled[j]; shuffled[j] = tmp;
    }
    dds.push(pathStats(shuffled).drawdown);
    // A different draw of trades from the same pool (with replacement).
    for (let i = 0; i < n; i++) drawn[i] = f[Math.floor(rnd() * n)];
    const s = pathStats(drawn);
    rets.push(s.total);
    if (s.total < 0) losses++;
    if (s.drawdown >= ruinLevel) ruins++;
  }
  dds.sort((a, b) => a - b);
  rets.sort((a, b) => a - b);
  return {
    trades: n,
    runs,
    actualDrawdown: pathStats(f).drawdown,
    drawdown95: quantile(dds, 0.95),
    drawdown99: quantile(dds, 0.99),
    return5: quantile(rets, 0.05),
    return50: quantile(rets, 0.5),
    return95: quantile(rets, 0.95),
    lossChance: losses / runs,
    ruinChance: ruins / runs,
    ruinLevel,
  };
}
