import { useEffect, useMemo, useRef, useState } from 'react';
import type { CheckResult, Objective, RunResult } from '../engine/types';
import type { EngineClient } from '../engine/client';
import { monteCarlo } from '../lib/montecarlo';
import { makeFolds, summarize, type FoldResult } from '../lib/walkforward';
import { BASKETS, parseTickers, summarizeMarkets, type MarketRow } from '../lib/baskets';
import { loadCrypto, loadStock } from '../lib/data';
import { date, pct, signedPct } from '../lib/format';
import { track } from '../lib/analytics';
import { isBuilderCode } from '../lib/rules';

interface Props {
  result: RunResult;
  check: CheckResult | null;
  src: string;
  times: Float64Array | null;
  capital: number;
  /** Capital, fees and slippage only: no date window. */
  costOptions: () => string;
  engine: () => EngineClient;
}

const TONE: Record<'gain' | 'caution' | 'loss', string> = {
  gain: 'border-gain/30 bg-gain-tint',
  caution: 'border-caution/30 bg-caution-tint',
  loss: 'border-loss/30 bg-loss-tint',
};

export default function StressTest(props: Props) {
  return (
    <div className="space-y-5">
      <p className="max-w-[68ch] text-sm text-ink-soft">
        A good-looking backtest can still be luck. These three checks try to break it the way real markets would. None of them
        prove a strategy works, but failing one is a strong hint that it doesn't.
      </p>
      <BadLuck result={props.result} capital={props.capital} />
      <WalkForward {...props} />
      <OtherMarkets {...props} />
    </div>
  );
}

function Card({ title, question, children }: { title: string; question: string; children: React.ReactNode }) {
  return (
    <section className="rounded border border-paper-line bg-paper-raised p-4">
      <h3 className="font-semibold">{title}</h3>
      <p className="mb-3 text-sm text-ink-mute">{question}</p>
      {children}
    </section>
  );
}

function Verdict({ tone, children }: { tone: 'gain' | 'caution' | 'loss'; children: React.ReactNode }) {
  return <p className={`rounded border px-3 py-2 text-sm text-ink ${TONE[tone]}`}>{children}</p>;
}

function Figure({ label, value, note, cls = '' }: { label: string; value: string; note?: string; cls?: string }) {
  return (
    <div className="rounded bg-paper px-3 py-2">
      <p className="text-xs text-ink-mute">{label}</p>
      <p className={`num text-lg font-semibold ${cls}`}>{value}</p>
      {note && <p className="text-xs text-ink-faint">{note}</p>}
    </div>
  );
}

/* 1. Monte Carlo ------------------------------------------------------------------------------ */

function BadLuck({ result, capital }: { result: RunResult; capital: number }) {
  const mc = useMemo(() => (result.trades_truncated ? null : monteCarlo(result.trades, capital)), [result, capital]);
  const seen = useRef(false);
  useEffect(() => { if (mc && !seen.current) { seen.current = true; track('montecarlo_viewed'); } }, [mc]);

  const title = 'Bad-luck test';
  const question = 'What if the same trades had come in a different order, or you got a different mix of them? Based on 2,000 simulated runs.';
  if (result.trades_truncated) return <Card title={title} question={question}><p className="text-sm text-ink-mute">This run has too many trades to keep them all, so this test is off. Shorten the date range to use it.</p></Card>;
  if (!mc) return <Card title={title} question={question}><p className="text-sm text-ink-mute">Needs at least 2 closed trades.</p></Card>;

  const worse = mc.drawdown95 > mc.actualDrawdown * 1.5 && mc.drawdown95 - mc.actualDrawdown > 0.05;
  const tone: 'gain' | 'caution' | 'loss' = mc.ruinChance >= 0.05 || mc.lossChance >= 0.3 ? 'loss' : mc.lossChance >= 0.1 || worse ? 'caution' : 'gain';
  const text =
    tone === 'loss'
      ? `Risky. In ${pct(mc.lossChance, 0)} of the simulated runs you ended with less money than you started, and ${pct(mc.ruinChance, 0)} lost half the account at some point.`
      : tone === 'caution'
        ? `Shaky. Measured between trades, your worst fall was ${pct(mc.actualDrawdown)}, but with unlucky ordering 1 run in 20 fell ${pct(mc.drawdown95)} or more. Be ready for that.`
        : `Holds up. Even with unlucky ordering, 19 runs in 20 fell no more than ${pct(mc.drawdown95)}, and only ${pct(mc.lossChance, 0)} ended below where they started.`;

  return (
    <Card title={title} question={question}>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <Figure label="Worst fall between trades" value={pct(mc.actualDrawdown)} note={`within trades: ${pct(Math.abs(result.metrics.max_drawdown))}`} />
        <Figure label="Worst fall, 1-in-20 bad luck" value={pct(mc.drawdown95)} note={`1-in-100: ${pct(mc.drawdown99)}`} cls="text-loss" />
        <Figure label="Typical total return" value={signedPct(mc.return50)} note={`range ${signedPct(mc.return5)} to ${signedPct(mc.return95)}`} />
        <Figure label="Chance of losing money" value={pct(mc.lossChance, 0)} note={`lost half at some point: ${pct(mc.ruinChance, 0)}`} cls={mc.lossChance >= 0.1 ? 'text-loss' : ''} />
      </div>
      <div className="mt-3"><Verdict tone={tone}>{text}</Verdict></div>
      {mc.trades < 30 && (
        <p className="mt-2 text-sm text-caution">Only {mc.trades} closed trades. With fewer than 30, these numbers are rough guesses.</p>
      )}
    </Card>
  );
}

/* 2. Walk-forward ----------------------------------------------------------------------------- */

const OBJECTIVES: { id: Objective; label: string }[] = [
  { id: 'sharpe', label: 'Sharpe ratio' },
  { id: 'calmar', label: 'Return ÷ worst drawdown' },
  { id: 'total_return', label: 'Total return' },
];

function WalkForward({ check, src, times, costOptions, engine }: Props) {
  const [objective, setObjective] = useState<Objective>('sharpe');
  const [rows, setRows] = useState<FoldResult[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState('');
  const [error, setError] = useState<string | null>(null);
  const ranged = check?.params?.filter((p) => p.has_range) ?? [];
  const folds = useMemo(() => (times ? makeFolds(times, 4) : []), [times]);
  const ranFor = useRef('');
  useEffect(() => { if (ranFor.current && ranFor.current !== src) { setRows(null); ranFor.current = ''; } }, [src]);

  const title = 'Walk-forward test';
  const question = 'Tune the settings on older prices, then trade them on the next stretch they never saw. Repeated 4 times across your data. This is how the strategy would really have been used.';

  if (!check?.ok) return <Card title={title} question={question}><p className="text-sm text-ink-mute">Fix the strategy first.</p></Card>;
  if (!ranged.length) {
    return (
      <Card title={title} question={question}>
        {isBuilderCode(src) ? (
          <p className="text-sm text-ink-mute">There's nothing to tune yet. Open the Optimize tab and tick the numbers you want to test, then come back.</p>
        ) : (
          <>
            <p className="text-sm text-ink-mute">There's nothing to tune yet. Give a setting a range in the code, for example:</p>
            <pre className="mt-2 rounded bg-paper-sunk p-2 font-mono text-xs text-ink">param fast = 20 in 5..50 step 5</pre>
          </>
        )}
      </Card>
    );
  }
  if (!folds.length) return <Card title={title} question={question}><p className="text-sm text-ink-mute">Needs more history: at least 120 candles.</p></Card>;

  const run = async () => {
    setBusy(true);
    setError(null);
    setRows(null);
    try {
      const base = costOptions();
      const out: FoldResult[] = [];
      for (let i = 0; i < folds.length; i++) {
        const f = folds[i];
        setStep(`Round ${i + 1} of ${folds.length}: tuning on ${date(f.trainFrom)} to ${date(f.trainTo)}`);
        const sw = await engine().sweep(src, `${base};from=${f.trainFrom};to=${f.trainTo};train=1`, objective);
        if (!sw.ok || !sw.rows.length) throw new Error(sw.error?.message ?? 'The tuning step returned nothing');
        const best = sw.rows[0];
        const params = Object.fromEntries(sw.names.map((n, j) => [n, best.v[j]]));
        setStep(`Round ${i + 1} of ${folds.length}: trading ${date(f.testFrom)} to ${date(f.testTo)}`);
        const overrides = Object.entries(params).map(([n, v]) => `p.${n}=${v}`).join(';');
        const r = await engine().run(src, `${base};from=${f.testFrom};to=${f.testTo}${overrides ? `;${overrides}` : ''}`);
        if (!r.ok) throw new Error(r.error?.message ?? 'The test step failed');
        const tuning = objective === 'total_return' ? best.is.total_return : (best.is[objective] as number);
        out.push({ fold: f, params, tuningScore: tuning, testReturn: r.metrics.total_return, holdReturn: r.benchmark.total_return, trades: r.metrics.num_trades, maxDrawdown: r.metrics.max_drawdown });
      }
      setRows(out);
      ranFor.current = src;
      track('walkforward_run', objective);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      setStep('');
    }
  };

  const sum = rows ? summarize(rows) : null;

  return (
    <Card title={title} question={question}>
      <div className="flex flex-wrap items-end gap-2">
        <div>
          <label className="field-label" htmlFor="wf-obj">Pick settings by</label>
          <select id="wf-obj" className="field h-9 w-auto" value={objective} onChange={(e) => setObjective(e.target.value as Objective)} disabled={busy}>
            {OBJECTIVES.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
        </div>
        <button className="btn-primary h-9" onClick={run} disabled={busy}>{busy ? 'Testing…' : rows ? 'Run again' : 'Run walk-forward'}</button>
        <p className="text-xs text-ink-mute">Uses all loaded data and ignores the date range. Tests {check.combos.toLocaleString()} combinations per round.</p>
      </div>
      {busy && <p className="mt-3 text-sm text-ink-mute" aria-live="polite">{step}</p>}
      {error && <p className="mt-3 text-sm text-loss">{error}</p>}
      {sum && rows && (
        <>
          <div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-4">
            <Figure label="Unseen stretches that made money" value={`${sum.profitable} of ${sum.folds}`} />
            <Figure label="Beat buy-and-hold" value={`${sum.beatHold} of ${sum.folds}`} />
            <Figure label="Combined return, unseen data" value={signedPct(sum.combinedReturn)} cls={sum.combinedReturn >= 0 ? 'text-gain' : 'text-loss'} />
            <Figure label="Buy-and-hold, same stretches" value={signedPct(sum.combinedHold)} />
          </div>
          <div className="mt-3"><Verdict tone={sum.verdict.tone}>{sum.verdict.text}</Verdict></div>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead className="text-left text-xs text-ink-mute">
                <tr><th className="py-1.5 pr-3 font-medium">Traded on (unseen)</th><th className="pr-3 font-medium">Settings picked</th><th className="pr-3 text-right font-medium">Return</th><th className="pr-3 text-right font-medium">Buy and hold</th><th className="text-right font-medium">Trades</th></tr>
              </thead>
              <tbody className="num">
                {rows.map((r, i) => (
                  <tr key={i} className="border-t border-paper-line">
                    <td className="py-1.5 pr-3 whitespace-nowrap">{date(r.fold.testFrom)} to {date(r.fold.testTo)}</td>
                    <td className="pr-3 font-mono text-xs">{Object.entries(r.params).map(([n, v]) => `${n}=${v}`).join(', ')}</td>
                    <td className={`pr-3 text-right ${r.testReturn >= 0 ? 'text-gain' : 'text-loss'}`}>{signedPct(r.testReturn)}</td>
                    <td className="pr-3 text-right">{signedPct(r.holdReturn)}</td>
                    <td className="text-right">{r.trades}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!sum.stableParams && <p className="mt-2 text-sm text-ink-mute">The best settings changed a lot from round to round. That usually means the tuning is chasing noise.</p>}
        </>
      )}
    </Card>
  );
}

/* 3. Other markets ---------------------------------------------------------------------------- */

function OtherMarkets({ check, src, costOptions, engine }: Props) {
  const [basket, setBasket] = useState(BASKETS[0].id);
  const [custom, setCustom] = useState('');
  const [rows, setRows] = useState<MarketRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const title = 'Other markets test';
  const question = 'Run the exact same rules on other markets with daily candles. A real edge usually shows up in more than one place.';
  if (!check?.ok) return <Card title={title} question={question}><p className="text-sm text-ink-mute">Fix the strategy first.</p></Card>;

  const run = async () => {
    const chosen = BASKETS.find((b) => b.id === basket);
    let list: { symbol: string; crypto: boolean }[];
    if (basket === 'custom') {
      const { symbols, invalid } = parseTickers(custom);
      setNote(invalid.length ? `Skipped: ${invalid.slice(0, 5).join(', ')}` : null);
      if (!symbols.length) { setNote('Type at least one ticker, like AAPL or TCS.NS.'); return; }
      list = symbols.map((s) => ({ symbol: s, crypto: false }));
    } else {
      setNote(null);
      list = chosen!.symbols.map((s) => ({ symbol: s, crypto: chosen!.kind === 'crypto' }));
    }
    setBusy(true);
    const out: MarketRow[] = list.map((m) => ({ symbol: m.symbol, ok: false, error: 'Waiting…' }));
    setRows([...out]);
    const options = costOptions();
    let next = 0;
    const worker = async () => {
      while (next < list.length) {
        const i = next++;
        const m = list[i];
        out[i] = { symbol: m.symbol, ok: false, error: 'Loading…' };
        setRows([...out]);
        try {
          const ds = m.crypto ? await loadCrypto('coinbase', m.symbol, '1d', 5000) : await loadStock(m.symbol, '1d');
          const r = await engine().runOn(ds.csv, src, options);
          out[i] = r.ok
            ? { symbol: m.symbol, ok: true, totalReturn: r.metrics.total_return, holdReturn: r.benchmark.total_return, cagr: r.metrics.cagr, maxDrawdown: r.metrics.max_drawdown, trades: r.metrics.num_trades, years: r.metrics.years }
            : { symbol: m.symbol, ok: false, error: r.error?.message ?? 'Run failed' };
        } catch (e) {
          out[i] = { symbol: m.symbol, ok: false, error: (e as Error).message };
        }
        setRows([...out]);
      }
    };
    // Crypto exchanges rate-limit hard and each coin takes ~17 requests, so fetch those one at a time.
    await Promise.all(list[0]?.crypto ? [worker()] : [worker(), worker()]);
    setBusy(false);
    track('markets_run', basket);
  };

  const done = !busy && rows.length > 0;
  const sum = done ? summarizeMarkets(rows) : null;

  return (
    <Card title={title} question={question}>
      <div className="flex flex-wrap items-end gap-2">
        <div>
          <label className="field-label" htmlFor="mk-basket">Markets</label>
          <select id="mk-basket" className="field h-9 w-auto" value={basket} onChange={(e) => setBasket(e.target.value)} disabled={busy}>
            {BASKETS.map((b) => <option key={b.id} value={b.id}>{b.name} ({b.symbols.length})</option>)}
            <option value="custom">Type my own tickers…</option>
          </select>
        </div>
        {basket === 'custom' && (
          <div className="min-w-[200px] flex-1">
            <label className="field-label" htmlFor="mk-custom">Tickers, up to 15</label>
            <input id="mk-custom" className="field h-9" placeholder="AAPL, TCS.NS, ^NSEI" value={custom} onChange={(e) => setCustom(e.target.value)} disabled={busy} />
          </div>
        )}
        <button className="btn-primary h-9" onClick={run} disabled={busy}>{busy ? 'Testing…' : 'Run on these markets'}</button>
      </div>
      {basket !== 'custom' && <p className="mt-1.5 text-xs text-ink-mute">{BASKETS.find((b) => b.id === basket)?.symbols.join(', ')}</p>}
      {note && <p className="mt-2 text-sm text-caution">{note}</p>}

      {sum && (
        <div className="mt-3">
          <Verdict tone={sum.tone}>
            {sum.text}
            {sum.tested > 0 && ` Median yearly return ${signedPct(sum.medianCagr)}.`}
          </Verdict>
        </div>
      )}
      {rows.length > 0 && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[520px] text-sm">
            <thead className="text-left text-xs text-ink-mute">
              <tr><th className="py-1.5 pr-3 font-medium">Market</th><th className="pr-3 text-right font-medium">Return</th><th className="pr-3 text-right font-medium">Buy and hold</th><th className="pr-3 text-right font-medium">Per year</th><th className="pr-3 text-right font-medium">Worst fall</th><th className="text-right font-medium">Trades</th></tr>
            </thead>
            <tbody className="num">
              {rows.map((r) => (
                <tr key={r.symbol} className="border-t border-paper-line">
                  <td className="py-1.5 pr-3 font-medium">{r.symbol}</td>
                  {r.ok ? (
                    <>
                      <td className={`pr-3 text-right ${(r.totalReturn ?? 0) >= 0 ? 'text-gain' : 'text-loss'}`}>{signedPct(r.totalReturn)}</td>
                      <td className="pr-3 text-right">{signedPct(r.holdReturn)}</td>
                      <td className="pr-3 text-right">{signedPct(r.cagr)}</td>
                      <td className="pr-3 text-right">{pct(r.maxDrawdown)}</td>
                      <td className="text-right">{r.trades}</td>
                    </>
                  ) : (
                    <td colSpan={5} className="text-right font-sans text-ink-mute">{r.error}</td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {done && (
        <p className="mt-2 text-xs text-ink-faint">
          These lists are today's big names, so they skip companies that shrank or disappeared. Real results on a random pick of stocks would likely be worse.
        </p>
      )}
    </Card>
  );
}
