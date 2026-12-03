import type { Metrics, RunResult } from '../engine/types';

export type Tone = 'gain' | 'loss' | 'neutral' | 'caution';

export interface Verdict {
  headline: string;
  detail: string;
  tone: Tone;
}

const pts = (v: number) => `${Math.abs(v * 100).toLocaleString('en-US', { maximumFractionDigits: Math.abs(v) < 0.1 ? 1 : 0, minimumFractionDigits: Math.abs(v) < 0.1 ? 1 : 0 })} percentage points`;

function riskClause(s: Metrics, b: Metrics): string {
  const sd = Math.abs(s.max_drawdown), bd = Math.abs(b.max_drawdown);
  if (bd < 1e-9) return '';
  const r = sd / bd;
  if (r < 0.5) return ', with less than half the worst drawdown';
  if (r < 0.85) return ', with a smaller worst drawdown';
  if (r <= 1.15) return ', with a similar worst drawdown';
  if (r < 2) return ', but with a deeper worst drawdown';
  return `, but with ${r.toFixed(1)}× the worst drawdown`;
}

export function verdictFor(r: RunResult): Verdict {
  const s = r.metrics, b = r.benchmark;
  const years = s.years >= 1 ? `${s.years.toFixed(1)} years` : `${Math.max(1, Math.round(s.years * 12))} months`;
  if (s.num_trades === 0) {
    return {
      headline: 'No trades were taken',
      detail: `Your entry rule was never true across ${years} of data. Loosen a condition or pick a longer date range.`,
      tone: 'neutral',
    };
  }
  const diff = s.total_return - b.total_return;
  const won = Math.round(s.win_rate * 100);
  const detail = `${s.num_trades} trade${s.num_trades === 1 ? '' : 's'} over ${years}, ${won}% of them profitable. ` +
    `Strategy returned ${fmt(s.total_return)} against ${fmt(b.total_return)} for simply holding.`;
  if (s.final_equity <= 0) return { headline: 'This strategy wiped out the account', detail, tone: 'loss' };
  if (Math.abs(diff) < 0.005) return { headline: `Matched buy & hold${riskClause(s, b)}`, detail, tone: 'neutral' };
  if (diff > 0 && s.total_return < 0)
    return { headline: `Lost ${Math.abs(s.total_return * 100).toFixed(1)}%, but that's ${pts(diff)} better than buy & hold`, detail, tone: 'caution' };
  if (diff > 0) return { headline: `Beat buy & hold by ${pts(diff)}${riskClause(s, b)}`, detail, tone: 'gain' };
  if (s.total_return > 0) return { headline: `Made money, but trailed buy & hold by ${pts(diff)}${riskClause(s, b)}`, detail, tone: 'caution' };
  return { headline: `Lost money and trailed buy & hold by ${pts(diff)}`, detail, tone: 'loss' };
}

function fmt(v: number) {
  return `${v > 0 ? '+' : ''}${(v * 100).toFixed(1)}%`;
}

/** Short, plain-language explanations shown beside each metric. */
export const METRIC_HELP: Record<string, string> = {
  total_return: 'How much the account grew or shrank over the whole test, after fees and slippage.',
  cagr: 'The steady yearly growth rate that would produce the same total return.',
  max_drawdown: 'The biggest fall from a high point to a later low. This is the pain you would have sat through.',
  sharpe: 'Return per unit of volatility, yearly. Above 1 is good, above 2 is rare. Below 0.5 is mostly noise.',
  sortino: 'Like Sharpe, but only counts downside volatility as risk.',
  calmar: 'Yearly return divided by the worst drawdown. Higher means more reward for the pain.',
  win_rate: 'Share of trades that made money. Trend systems often win under 50% and still profit.',
  profit_factor: 'Money won on winning trades divided by money lost on losing ones. Above 1.5 is solid.',
  exposure: 'Share of the time the strategy held a position.',
  num_trades: 'Fewer than about 30 trades is too small a sample to trust.',
  expectancy: 'Average return per trade.',
  volatility: 'How much returns swing, scaled to a year.',
};
