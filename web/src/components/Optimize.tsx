import { useMemo, useState } from 'react';
import type { CheckResult, Objective, SweepResult, SweepRow } from '../engine/types';
import { objectiveValue } from '../engine/client';
import { num, signedPct } from '../lib/format';
import { EmptyState } from './Results';
import { track } from '../lib/analytics';
import { conditionWords, info, paramLabels, rangeCount, suggestRange, tunable, type Range, type Rules } from '../lib/rules';

const OBJECTIVES: { id: Objective; label: string }[] = [
  { id: 'sharpe', label: 'Sharpe ratio (risk-adjusted)' },
  { id: 'sortino', label: 'Sortino ratio' },
  { id: 'calmar', label: 'Return ÷ worst drawdown' },
  { id: 'total_return', label: 'Total return' },
  { id: 'profit_factor', label: 'Profit factor' },
];

interface Props {
  check: CheckResult | null;
  result: SweepResult | null;
  running: boolean;
  progress: number;
  onRun: (objective: Objective, train: number) => void;
  onApply: (values: Record<string, number>) => void;
  /** Set when the strategy was made with the menus: lets people pick numbers to test without code. */
  rules?: Rules | null;
  onRulesChange?: (r: Rules) => void;
}

/** Lists every number in a menu-made strategy that can be varied, with a range to try for each. */
function TunePicker({ rules, onChange }: { rules: Rules; onChange: (r: Rules) => void }) {
  const slots: { side: 'entry' | 'exit'; i: number; part: 'left' | 'right' }[] = [];
  for (const side of ['entry', 'exit'] as const)
    rules[side].forEach((c, i) => (['left', 'right'] as const).forEach((part) => { if (tunable(c[part])) slots.push({ side, i, part }); }));
  if (!slots.length) return <p className="text-sm text-ink-mute">This strategy has no lengths or levels to vary. Add a moving average, RSI or a number to a condition first.</p>;

  const update = (side: 'entry' | 'exit', i: number, part: 'left' | 'right', tune: Range | undefined) => {
    const next: Rules = JSON.parse(JSON.stringify(rules));
    if (tune) next[side][i][part].tune = tune; else delete next[side][i][part].tune;
    onChange(next);
  };
  const total = slots.reduce((n, s) => { const t = rules[s.side][s.i][s.part].tune; return t ? n * Math.max(1, rangeCount(t)) : n; }, 1);
  const anyOn = slots.some((s) => rules[s.side][s.i][s.part].tune);

  return (
    <fieldset className="rounded border border-paper-line bg-paper-raised p-3">
      <legend className="px-1 text-sm font-medium">Numbers to test</legend>
      <p className="mb-2 text-sm text-ink-mute">Tick the numbers you want to try other values for. Two at most keeps it quick and shows a heatmap.</p>
      <ul className="space-y-2">
        {slots.map(({ side, i, part }) => {
          const c = rules[side][i], o = c[part], t = o.tune;
          const id = `tune-${side}-${i}-${part}`;
          const isLen = o.kind !== 'number';
          return (
            <li key={id} className={`rounded px-2 py-2 ${t ? 'bg-paper' : ''}`}>
              <label htmlFor={id} className="flex items-start gap-2 text-sm">
                <input id={id} type="checkbox" className="mt-0.5 accent-signal" checked={!!t} onChange={(e) => { if (e.target.checked) track('range_picked', o.kind); update(side, i, part, e.target.checked ? suggestRange(o) : undefined); }} />
                <span>
                  <span className="font-medium">{isLen ? `Length of the ${info(o.kind).label.replace(/^(\w)(?=[a-z])/, (m) => m.toLowerCase())}` : 'The level'}</span>
                  <span className="text-ink-mute"> in “{conditionWords(c)}” ({side === 'entry' ? (rules.direction === 'long' ? 'buy' : 'sell short') : (rules.direction === 'long' ? 'sell' : 'buy back')} rule)</span>
                </span>
              </label>
              {t && (
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 pl-6 text-sm">
                  <span className="text-ink-mute">from</span>
                  <input aria-label="From" type="number" step="any" className="field num h-8 w-20" value={t.from} onChange={(e) => update(side, i, part, { ...t, from: Number(e.target.value) })} />
                  <span className="text-ink-mute">to</span>
                  <input aria-label="To" type="number" step="any" className="field num h-8 w-20" value={t.to} onChange={(e) => update(side, i, part, { ...t, to: Number(e.target.value) })} />
                  <span className="text-ink-mute">step</span>
                  <input aria-label="Step" type="number" min={isLen ? 1 : 0} step="any" className="field num h-8 w-16" value={t.step} onChange={(e) => update(side, i, part, { ...t, step: Number(e.target.value) })} />
                  <span className="text-xs text-ink-faint">{rangeCount(t)} values</span>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {anyOn && <p className="mt-2 text-xs text-ink-mute">{total.toLocaleString()} combinations in total.</p>}
    </fieldset>
  );
}

export default function Optimize({ check, result, running, progress, onRun, onApply, rules, onRulesChange }: Props) {
  const [objective, setObjective] = useState<Objective>('sharpe');
  const [train, setTrain] = useState(70);
  const ranged = check?.params?.filter((p) => p.has_range) ?? [];
  const combos = check?.combos ?? 0;

  const fmtObj = (row: SweepRow, seg: 'is' | 'oos') => {
    const v = objectiveValue(row, objective, seg);
    if (!Number.isFinite(v)) return '—';
    return objective === 'total_return' ? signedPct(v) : num(v);
  };

  const health = useMemo(() => {
    if (!result?.ok || !result.rows.length || !result.rows[0].oos) return null;
    const top = result.rows.slice(0, Math.min(10, result.rows.length));
    const isAvg = top.reduce((a, r) => a + objectiveValue(r, objective, 'is'), 0) / top.length;
    const oosAvg = top.reduce((a, r) => a + objectiveValue(r, objective, 'oos'), 0) / top.length;
    if (!Number.isFinite(isAvg) || !Number.isFinite(oosAvg)) return null;
    const keep = isAvg > 0 ? oosAvg / isAvg : 0;
    if (oosAvg <= 0) return { tone: 'loss', text: 'The best settings fell apart on unseen data. This looks like curve-fitting rather than a real edge.' };
    if (keep < 0.5) return { tone: 'caution', text: `On unseen data the top settings kept only ${(keep * 100).toFixed(0)}% of their score. Treat these results with suspicion.` };
    return { tone: 'gain', text: `The top settings held up on unseen data, keeping ${(Math.min(keep, 9.99) * 100).toFixed(0)}% of their score.` };
  }, [result, objective]);

  const picker = rules && onRulesChange ? <TunePicker rules={rules} onChange={onRulesChange} /> : null;
  if (!check?.ok) return <div className="space-y-4">{picker}<EmptyState title="Fix the strategy first" body="The optimizer needs a strategy without errors." /></div>;
  if (!ranged.length && picker) return <div className="space-y-4">{picker}<p className="text-sm text-ink-mute">The optimizer runs the strategy once for every combination, then checks the best ones on data it didn't tune on.</p></div>;
  if (!ranged.length) {
    return (
      <EmptyState title="Nothing to optimize yet" body="Give a param a range and the optimizer will test every combination.">
        <pre className="mt-3 rounded bg-paper-sunk p-2 text-left font-mono text-xs text-ink">param fast = 20 in 5..50 step 5</pre>
      </EmptyState>
    );
  }

  const twoD = result?.ok && result.names.length === 2 ? result : null;
  const labels = rules ? paramLabels(rules) : {};
  const nameOf = (n: string) => labels[n] ?? n;
  const mono = (n: string) => (labels[n] ? '' : 'font-mono');

  return (
    <div className="flex flex-col gap-4">
      {picker}
      <div className="flex flex-wrap items-end gap-4">
        <div className="min-w-[220px]">
          <label className="field-label" htmlFor="obj">Rank settings by</label>
          <select id="obj" className="field" value={objective} onChange={(e) => setObjective(e.target.value as Objective)}>
            {OBJECTIVES.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
        </div>
        <div className="min-w-[240px]">
          <label className="field-label" htmlFor="train">Tune on the first {train}%, check on the last {100 - train}%</label>
          <input id="train" type="range" min={50} max={100} step={5} value={train} onChange={(e) => setTrain(Number(e.target.value))} className="w-full accent-signal" />
        </div>
        <button className="btn-primary" disabled={running || combos > 200000} onClick={() => onRun(objective, train / 100)}>
          {running ? `Testing… ${Math.round(progress * 100)}%` : `Test ${combos.toLocaleString()} combinations`}
        </button>
      </div>
      {combos > 200000 && <p className="text-sm text-loss">That's more than 200,000 combinations. Use larger steps.</p>}
      {running && (
        <div className="h-1 overflow-hidden rounded bg-paper-sunk" role="progressbar" aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100}>
          <div className="h-full bg-signal transition-[width]" style={{ width: `${progress * 100}%` }} />
        </div>
      )}
      {result && !result.ok && <p className="text-sm text-loss">{result.error?.message}</p>}

      {result?.ok && (
        <>
          <p className="text-sm text-ink-mute">
            Tested {result.combos.toLocaleString()} combinations in {((result.elapsed_ms ?? 0) / 1000).toFixed(2)} s on {result.workers} CPU thread{result.workers === 1 ? '' : 's'}.
          </p>
          {health && (
            <p className={`rounded border px-3 py-2 text-sm ${health.tone === 'gain' ? 'border-gain/30 bg-gain-tint text-ink' : health.tone === 'loss' ? 'border-loss/30 bg-loss-tint text-ink' : 'border-caution/30 bg-caution-tint text-ink'}`}>
              {health.text}
            </p>
          )}
          {twoD && <Heatmap result={twoD} objective={objective} nameOf={nameOf} mono={mono} onPick={(r) => onApply(Object.fromEntries(twoD.names.map((n, i) => [n, r.v[i]])))} />}
          <div className="overflow-auto rounded border border-paper-line bg-paper-raised">
            <table className="num w-full text-sm">
              <thead className="text-xs text-ink-mute">
                <tr className="border-b border-paper-line">
                  <th scope="col" className="px-3 py-2 text-left font-medium">Rank</th>
                  {result.names.map((n) => <th scope="col" key={n} className={`px-3 py-2 text-right font-normal ${mono(n)}`}>{nameOf(n)}</th>)}
                  <th scope="col" className="px-3 py-2 text-right font-medium">Tuning score</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Tuning return</th>
                  {result.rows[0]?.oos && <th scope="col" className="px-3 py-2 text-right font-medium">Unseen score</th>}
                  {result.rows[0]?.oos && <th scope="col" className="px-3 py-2 text-right font-medium">Unseen return</th>}
                  <th scope="col" className="px-3 py-2 text-right font-medium">Trades</th>
                  <th scope="col" className="px-3 py-2"><span className="sr-only">Action</span></th>
                </tr>
              </thead>
              <tbody>
                {result.rows.slice(0, 25).map((r, k) => (
                  <tr key={r.i} className="border-b border-paper-grid last:border-0 hover:bg-paper">
                    <td className="px-3 py-1.5 text-ink-mute">{k + 1}</td>
                    {r.v.map((v, j) => <td key={j} className="px-3 py-1.5 text-right font-mono">{v}</td>)}
                    <td className="px-3 py-1.5 text-right font-medium">{fmtObj(r, 'is')}</td>
                    <td className={`px-3 py-1.5 text-right ${r.is.total_return >= 0 ? 'text-gain' : 'text-loss'}`}>{signedPct(r.is.total_return)}</td>
                    {r.oos && <td className="px-3 py-1.5 text-right font-medium">{fmtObj(r, 'oos')}</td>}
                    {r.oos && <td className={`px-3 py-1.5 text-right ${r.oos.total_return >= 0 ? 'text-gain' : 'text-loss'}`}>{signedPct(r.oos.total_return)}</td>}
                    <td className="px-3 py-1.5 text-right text-ink-soft">{r.is.trades + (r.oos?.trades ?? 0)}</td>
                    <td className="px-3 py-1.5 text-right">
                      <button className="text-sm font-medium text-signal hover:underline" onClick={() => onApply(Object.fromEntries(result.names.map((n, i) => [n, r.v[i]])))}>
                        Use these
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

function Heatmap({ result, objective, onPick, nameOf, mono }: { result: SweepResult; objective: Objective; onPick: (r: SweepRow) => void; nameOf: (n: string) => string; mono: (n: string) => string }) {
  const [n0, n1] = [nameOf(result.names[0]), nameOf(result.names[1])];
  const { xs, ys, grid, lo, hi } = useMemo(() => {
    const xs = [...new Set(result.rows.map((r) => r.v[0]))].sort((a, b) => a - b);
    const ys = [...new Set(result.rows.map((r) => r.v[1]))].sort((a, b) => b - a);
    const grid = new Map<string, SweepRow>();
    let lo = Infinity, hi = -Infinity;
    for (const r of result.rows) {
      grid.set(`${r.v[0]}|${r.v[1]}`, r);
      const v = objectiveValue(r, objective);
      if (Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    }
    return { xs, ys, grid, lo, hi };
  }, [result, objective]);
  if (xs.length * ys.length > 2500) return null;
  const color = (v: number) => {
    if (!Number.isFinite(v)) return '#E3E8EE';
    const zero = Math.max(Math.abs(lo), Math.abs(hi)) || 1;
    const a = Math.min(1, Math.abs(v) / zero);
    return v >= 0 ? `rgba(11,122,85,${0.1 + 0.8 * a})` : `rgba(196,55,47,${0.1 + 0.8 * a})`;
  };
  return (
    <figure>
      <figcaption className="mb-2 text-sm text-ink-soft">
        Tuning score for every pair of <span className={`font-medium ${mono(result.names[0])}`}>{n0}</span> and <span className={`font-medium ${mono(result.names[1])}`}>{n1}</span>.
        A broad green plateau is more trustworthy than a single bright cell. Click a cell to use it.
      </figcaption>
      <div className="overflow-x-auto">
        <div className="grid min-w-[420px] gap-[2px]" style={{ gridTemplateColumns: `auto repeat(${xs.length}, minmax(14px, 1fr))` }}>
          {ys.map((y) => (
            <div key={y} className="contents">
              <span className="pr-2 text-right font-mono text-[11px] leading-5 text-ink-mute">{y}</span>
              {xs.map((x) => {
                const r = grid.get(`${x}|${y}`);
                const v = r ? objectiveValue(r, objective) : NaN;
                return (
                  <button key={`${x}|${y}`} disabled={!r} onClick={() => r && onPick(r)}
                    className="h-5 rounded-[2px] hover:outline hover:outline-2 hover:outline-ink"
                    style={{ background: color(v) }}
                    title={`${n0} = ${x}, ${n1} = ${y}: ${Number.isFinite(v) ? v.toFixed(2) : 'no trades'}`}
                    aria-label={`${n0} ${x}, ${n1} ${y}, score ${Number.isFinite(v) ? v.toFixed(2) : 'none'}`} />
                );
              })}
            </div>
          ))}
          <span className={`pr-2 text-right text-[11px] text-ink-faint ${mono(result.names[1])}`}>{n1} ↑</span>
          {xs.map((x, i) => (
            <span key={x} className="text-center font-mono text-[11px] text-ink-mute">
              {xs.length <= 14 || i % Math.ceil(xs.length / 10) === 0 ? x : ''}
            </span>
          ))}
        </div>
        <p className={`mt-1 text-center text-[11px] text-ink-faint ${mono(result.names[0])}`}>{n0} →</p>
      </div>
    </figure>
  );
}
