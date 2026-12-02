import { useMemo, useState } from 'react';
import type { Metrics, RunResult, Trade } from '../engine/types';
import { date, dateTime, money, num, pct, price, profitFactor, signedPct } from '../lib/format';
import { METRIC_HELP, verdictFor, type Tone } from '../lib/verdict';

const TONE_TEXT: Record<Tone, string> = { gain: 'text-gain', loss: 'text-loss', neutral: 'text-ink', caution: 'text-caution' };
const valueTone = (v: number) => (v > 0 ? 'text-gain' : v < 0 ? 'text-loss' : 'text-ink');

export function VerdictBlock({ result }: { result: RunResult }) {
  const v = verdictFor(result);
  return (
    <div className="max-w-[68ch]">
      <h2 className={`text-xl font-semibold tracking-[-0.01em] ${TONE_TEXT[v.tone]}`}>{v.headline}</h2>
      <p className="mt-1 text-sm text-ink-soft">{v.detail}</p>
    </div>
  );
}

interface Stat {
  key: keyof Metrics;
  label: string;
  fmt: (m: Metrics) => string;
  colored?: boolean;
}

const STATS: Stat[] = [
  { key: 'total_return', label: 'Total return', fmt: (m) => signedPct(m.total_return), colored: true },
  { key: 'cagr', label: 'Per year', fmt: (m) => signedPct(m.cagr) },
  { key: 'max_drawdown', label: 'Worst drawdown', fmt: (m) => pct(m.max_drawdown) },
  { key: 'sharpe', label: 'Sharpe', fmt: (m) => num(m.sharpe) },
  { key: 'win_rate', label: 'Win rate', fmt: (m) => (m.num_trades ? pct(m.win_rate, 0) : '—') },
  { key: 'profit_factor', label: 'Profit factor', fmt: (m) => (m.num_trades ? profitFactor(m.profit_factor, m.win_rate) : '—') },
  { key: 'num_trades', label: 'Trades', fmt: (m) => m.num_trades.toLocaleString() },
  { key: 'exposure', label: 'Time in market', fmt: (m) => pct(m.exposure, 0) },
];

export function StatsGrid({ result }: { result: RunResult }) {
  const m = result.metrics, b = result.benchmark;
  const benchFor: Partial<Record<keyof Metrics, string>> = {
    total_return: signedPct(b.total_return),
    cagr: signedPct(b.cagr),
    max_drawdown: pct(b.max_drawdown),
    sharpe: num(b.sharpe),
  };
  return (
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded border border-paper-line bg-paper-line sm:grid-cols-4 xl:grid-cols-8">
      {STATS.map((s) => (
        <div key={s.key} className="bg-paper-raised px-4 py-3">
          <dt className="flex items-center gap-1 text-xs text-ink-mute">
            {s.label}
            <span className="group relative cursor-help text-ink-faint" tabIndex={0} aria-label={METRIC_HELP[s.key as string]}>
              <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.3" /><path d="M8 7.2v4M8 4.8v.2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
              <span role="tooltip" className="pointer-events-none absolute left-1/2 top-5 z-30 hidden w-60 -translate-x-1/2 rounded border border-paper-line bg-white p-2.5 text-xs leading-relaxed text-ink-soft shadow-lg group-hover:block group-focus:block">
                {METRIC_HELP[s.key as string]}
              </span>
            </span>
          </dt>
          <dd className={`num mt-0.5 text-lg font-semibold ${s.colored ? valueTone(m[s.key] as number) : 'text-ink'}`}>{s.fmt(m)}</dd>
          {benchFor[s.key] && <dd className="num text-xs text-ink-faint">Hold: {benchFor[s.key]}</dd>}
        </div>
      ))}
    </dl>
  );
}

export function Warnings({ items }: { items: string[] }) {
  if (!items.length) return null;
  return (
    <ul className="space-y-1">
      {items.map((w) => (
        <li key={w} className="flex gap-2 rounded border border-caution/30 bg-caution-tint px-3 py-2 text-sm text-ink-soft">
          <svg width="16" height="16" viewBox="0 0 16 16" className="mt-0.5 shrink-0 text-caution" aria-hidden="true"><path d="M8 1.5 15 14H1L8 1.5Z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" /><path d="M8 6v3.5M8 11.5v.3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
          {w}
        </li>
      ))}
    </ul>
  );
}

const REASON: Record<string, string> = {
  signal: 'Exit rule', stop_loss: 'Stop-loss', take_profit: 'Take-profit', trailing_stop: 'Trailing stop',
  max_bars: 'Time limit', reverse: 'Reversed', end_of_data: 'Still open',
};

type SortKey = 'entry_t' | 'ret' | 'pnl' | 'bars';

export function TradesTable({ result, onExport }: { result: RunResult; onExport: () => void }) {
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'entry_t', desc: true });
  const rows = useMemo(() => {
    const r = [...result.trades];
    r.sort((a, b) => (sort.desc ? b[sort.key] - a[sort.key] : a[sort.key] - b[sort.key]));
    return r.slice(0, 1000);
  }, [result, sort]);

  if (!result.trades.length) return <EmptyState title="No trades to show" body="When your entry rule fires, every trade will be listed here with its entry, exit and result." />;

  const head = (key: SortKey | null, label: string, right = false) => (
    <th scope="col" className={`sticky top-0 z-10 border-b border-paper-line bg-paper px-3 py-2 font-medium ${right ? 'text-right' : 'text-left'}`}
      aria-sort={key && sort.key === key ? (sort.desc ? 'descending' : 'ascending') : undefined}>
      {key ? (
        <button className="inline-flex items-center gap-1 hover:text-ink" onClick={() => setSort((s) => ({ key, desc: s.key === key ? !s.desc : true }))}>
          {label}{sort.key === key && <span aria-hidden="true">{sort.desc ? '↓' : '↑'}</span>}
        </button>
      ) : label}
    </th>
  );

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between px-1 pb-2">
        <p className="text-sm text-ink-mute">
          {result.trades.length.toLocaleString()} trades{result.trades.length > 1000 ? ', showing 1,000' : ''}. Fees paid: {money(result.metrics.total_fees)}.
        </p>
        <button className="btn-quiet h-8" onClick={onExport}>Download CSV</button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto rounded border border-paper-line bg-paper-raised">
        <table className="num w-full text-sm">
          <thead className="text-xs text-ink-mute">
            <tr>{head(null, 'Side')}{head('entry_t', 'Entry')}{head(null, 'Entry price', true)}{head(null, 'Exit')}{head(null, 'Exit price', true)}{head('bars', 'Bars', true)}{head('ret', 'Return', true)}{head('pnl', 'P&L', true)}{head(null, 'Closed by')}</tr>
          </thead>
          <tbody>
            {rows.map((t: Trade, i) => (
              <tr key={`${t.entry_t}-${i}`} className="border-b border-paper-grid last:border-0 hover:bg-paper">
                <td className="px-3 py-1.5">{t.side === 'long' ? 'Long' : 'Short'}</td>
                <td className="whitespace-nowrap px-3 py-1.5 text-ink-soft">{dateTime(t.entry_t)}</td>
                <td className="px-3 py-1.5 text-right">{price(t.entry_px)}</td>
                <td className="whitespace-nowrap px-3 py-1.5 text-ink-soft">{t.open ? '—' : dateTime(t.exit_t)}</td>
                <td className="px-3 py-1.5 text-right">{price(t.exit_px)}</td>
                <td className="px-3 py-1.5 text-right text-ink-soft">{t.bars}</td>
                <td className={`px-3 py-1.5 text-right font-medium ${valueTone(t.ret)}`}>{signedPct(t.ret, 2)}</td>
                <td className={`px-3 py-1.5 text-right ${valueTone(t.pnl)}`}>{t.pnl.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                <td className="px-3 py-1.5 text-ink-mute">{REASON[t.reason] ?? t.reason}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function MonthlyTable({ result }: { result: RunResult }) {
  const years = useMemo(() => {
    const map = new Map<number, (number | null)[]>();
    for (const [y, m, r] of result.monthly) {
      if (!map.has(y)) map.set(y, Array(12).fill(null));
      map.get(y)![m - 1] = r;
    }
    return [...map.entries()].sort((a, b) => b[0] - a[0]);
  }, [result]);
  const cell = (r: number | null) => {
    if (r === null) return { bg: 'transparent', fg: '#AEB7C5' };
    if (Math.abs(r) < 0.0005) return { bg: '#E3E8EE', fg: '#8F9AAD' };
    const a = Math.min(1, Math.abs(r) / 0.15);
    return r >= 0
      ? { bg: `rgba(11,122,85,${0.08 + a * 0.55})`, fg: a > 0.55 ? '#fff' : '#0B5C40' }
      : { bg: `rgba(196,55,47,${0.08 + a * 0.55})`, fg: a > 0.55 ? '#fff' : '#9B2A23' };
  };
  return (
    <div className="h-full overflow-auto">
      <table className="num w-full border-separate border-spacing-[3px] text-xs">
        <thead>
          <tr className="text-ink-mute">
            <th scope="col" className="px-2 py-1 text-left font-medium">Year</th>
            {MONTHS.map((m) => <th scope="col" key={m} className="px-1 py-1 font-medium">{m}</th>)}
            <th scope="col" className="px-2 py-1 text-right font-medium">Year</th>
          </tr>
        </thead>
        <tbody>
          {years.map(([y, months]) => {
            const total = months.reduce<number>((acc, r) => (r === null ? acc : (1 + acc) * (1 + r) - 1), 0);
            return (
              <tr key={y}>
                <th scope="row" className="px-2 text-left font-medium text-ink-soft">{y}</th>
                {months.map((r, i) => {
                  const c = cell(r);
                  return (
                    <td key={i} className="h-8 rounded-sm text-center" style={{ background: c.bg, color: c.fg }} title={r === null ? '' : `${MONTHS[i]} ${y}: ${signedPct(r, 2)}`}>
                      {r === null ? '' : (r * 100).toFixed(1)}
                    </td>
                  );
                })}
                <td className={`px-2 text-right font-semibold ${valueTone(total)}`}>{signedPct(total)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-3 text-xs text-ink-mute">Monthly returns in percent, from the strategy's equity at each month end (UTC).</p>
    </div>
  );
}

export function EmptyState({ title, body, children }: { title: string; body: string; children?: React.ReactNode }) {
  return (
    <div className="graph-paper flex h-full min-h-[420px] items-center justify-center rounded border border-paper-line p-8">
      <div className="max-w-sm rounded border border-paper-line bg-paper-raised p-5 text-center">
        <p className="font-medium text-ink">{title}</p>
        <p className="mt-1 text-sm text-ink-mute">{body}</p>
        {children}
      </div>
    </div>
  );
}

export function tradesToCsv(r: RunResult): string {
  const head = 'side,entry_time,entry_price,exit_time,exit_price,quantity,bars_held,return_pct,pnl,fees,closed_by,open';
  const esc = (v: string | number | boolean) => String(v);
  const lines = r.trades.map((t) =>
    [t.side, new Date(t.entry_t * 1000).toISOString(), t.entry_px, t.open ? '' : new Date(t.exit_t * 1000).toISOString(), t.exit_px,
      t.qty, t.bars, (t.ret * 100).toFixed(4), t.pnl.toFixed(4), t.fees.toFixed(4), t.reason, t.open].map(esc).join(','));
  return [head, ...lines].join('\n');
}

export { date };
