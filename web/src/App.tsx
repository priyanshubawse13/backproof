import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EngineClient } from './engine/client';
import type { CheckResult, EngineError, LoadResult, Objective, OhlcColumns, RunResult, SweepResult } from './engine/types';
import Editor from './components/Editor';
import DataPicker from './components/DataPicker';
import { EquityChart, PriceChart } from './components/Charts';
import { EmptyState, MonthlyTable, StatsGrid, TradesTable, VerdictBlock, Warnings, tradesToCsv } from './components/Results';
import Optimize from './components/Optimize';
import Guide from './components/Guide';
import RuleBuilder from './components/RuleBuilder';
import StressTest from './components/StressTest';
import RightNow from './components/RightNow';
import { DEFAULT_RULES, applyTuned, withoutRanges, fromCode, isBuilderCode, toCode, type Rules } from './lib/rules';
import { EXCHANGES, loadCrypto, loadStock, sampleData, type DataSet, type Exchange, type Interval } from './lib/data';
import type { StockInterval } from './lib/yahoo';
import { TEMPLATES } from './lib/templates';
import { decodeShare, encodeShare, storage } from './lib/share';
import { initAnalytics, track } from './lib/analytics';
import { date } from './lib/format';

const MAX_SRC = 20000;
const GITHUB_URL = 'https://github.com/priyanshubawse13/backproof';

let engineSingleton: EngineClient | null = null;
const engine = () => (engineSingleton ??= new EngineClient());

type Tab = 'equity' | 'price' | 'trades' | 'monthly' | 'stress' | 'optimize';
const TABS: { id: Tab; label: string }[] = [
  { id: 'equity', label: 'Equity' },
  { id: 'price', label: 'Price and trades' },
  { id: 'trades', label: 'Trade list' },
  { id: 'monthly', label: 'Monthly returns' },
  { id: 'stress', label: 'Stress test' },
  { id: 'optimize', label: 'Optimize' },
];

const INTERVAL_WORD: Record<string, string> = { '15m': '15-minute', '1h': 'hourly', '4h': '4-hour', '1d': 'daily', '1w': 'weekly', '1wk': 'weekly' };

function toUnixDay(d: string, endOfDay = false): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
  const t = Date.parse(`${d}T00:00:00Z`) / 1000;
  return Number.isFinite(t) ? t + (endOfDay ? 86399 : 0) : null;
}

export default function App() {
  const shared = useMemo(() => decodeShare(window.location.hash), []);
  // New visitors start in the menus; returning ones get whatever they left behind.
  const [src, setSrc] = useState(() => (shared?.src ?? storage.get('tb.src') ?? toCode(DEFAULT_RULES)).slice(0, MAX_SRC));
  const [mode, setMode] = useState<'menus' | 'code'>(() => (isBuilderCode(src) ? 'menus' : 'code'));
  const builderRules = useMemo(() => fromCode(src), [src]);
  const builderTracked = useRef(false);
  const [check, setCheck] = useState<CheckResult | null>(null);
  const [dataset, setDataset] = useState<DataSet | null>(null);
  const [info, setInfo] = useState<LoadResult | null>(null);
  const [cols, setCols] = useState<OhlcColumns | null>(null);
  const [loadingData, setLoadingData] = useState(false);
  const [loadNote, setLoadNote] = useState<string | null>(null);
  const [capital, setCapital] = useState(shared?.capital ?? 10000);
  const [feePct, setFeePct] = useState(shared?.fee ?? 0.1);
  const [slipPct, setSlipPct] = useState(shared?.slip ?? 0.05);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [result, setResult] = useState<RunResult | null>(null);
  const [runError, setRunError] = useState<EngineError | null>(null);
  const [running, setRunning] = useState(false);
  const [stale, setStale] = useState(false);
  const [tab, setTab] = useState<Tab>('equity');
  const [sweep, setSweep] = useState<SweepResult | null>(null);
  const [sweeping, setSweeping] = useState(false);
  const [sweepProgress, setSweepProgress] = useState(0);
  const [guide, setGuide] = useState(false);
  const [toast, setToast] = useState<{ text: string; tone: 'ok' | 'err' } | null>(null);
  const [template, setTemplate] = useState<string>(() => TEMPLATES.find((t) => t.src === src)?.id ?? '');

  const state = useRef({ src, capital, feePct, slipPct, from, to });
  state.current = { src, capital, feePct, slipPct, from, to };

  const notify = useCallback((text: string, tone: 'ok' | 'err' = 'ok') => {
    setToast({ text, tone });
    window.setTimeout(() => setToast((t) => (t?.text === text ? null : t)), 4200);
  }, []);

  const options = useCallback(() => {
    const s = state.current;
    const parts = [`capital=${Math.max(1, s.capital || 10000)}`, `fee_bps=${(s.feePct || 0) * 100}`, `slippage_bps=${(s.slipPct || 0) * 100}`];
    const f = toUnixDay(s.from), t = toUnixDay(s.to, true);
    if (f !== null) parts.push(`from=${f}`);
    if (t !== null) parts.push(`to=${t}`);
    return parts.join(';');
  }, []);

  const costOptions = useCallback(() => options().split(';').filter((p) => !p.startsWith('from=') && !p.startsWith('to=')).join(';'), [options]);

  const runBacktest = useCallback(async () => {
    setRunning(true);
    setRunError(null);
    try {
      const r = await engine().run(state.current.src, options());
      if (r.ok) {
        setResult(r);
        setStale(false);
        track('backtest_run');
      } else {
        setRunError(r.error ?? { message: 'Unknown error', line: 0, col: 0 });
      }
    } catch (e) {
      setRunError({ message: (e as Error).message, line: 0, col: 0 });
    } finally {
      setRunning(false);
    }
  }, [options]);

  const loadDataset = useCallback(async (ds: DataSet) => {
    setLoadingData(true);
    try {
      const { info: i, cols: c } = await engine().load(ds.csv);
      if (!i.ok) {
        notify(i.error?.message ?? "Couldn't read that data", 'err');
        return false;
      }
      setDataset(ds);
      setInfo(i);
      setCols(c ?? null);
      setFrom('');
      setTo('');
      setSweep(null);
      await runBacktest();
      return true;
    } finally {
      setLoadingData(false);
    }
  }, [notify, runBacktest]);

  const loadFromExchange = useCallback(async (exchange: Exchange, symbol: string, interval: Interval, bars: number) => {
    setLoadingData(true);
    setLoadNote(`Loading from ${EXCHANGES[exchange].name}…`);
    try {
      const ds = await loadCrypto(exchange, symbol, interval, bars, (n) => setLoadNote(`Fetched ${n.toLocaleString()} candles…`));
      setLoadNote(null);
      if (await loadDataset(ds)) track('data_crypto', exchange);
    } catch (e) {
      setLoadNote(null);
      notify((e as Error).message, 'err');
    } finally {
      setLoadingData(false);
    }
  }, [notify, loadDataset]);

  const loadFromStock = useCallback(async (symbol: string, interval: StockInterval) => {
    setLoadingData(true);
    setLoadNote(`Loading ${symbol}…`);
    try {
      const ds = await loadStock(symbol, interval);
      setLoadNote(null);
      if (await loadDataset(ds)) track('data_stock', interval);
    } catch (e) {
      setLoadNote(null);
      notify((e as Error).message, 'err');
    } finally {
      setLoadingData(false);
    }
  }, [notify, loadDataset]);

  // First load: shared link or BTC daily, falling back to the offline sample.
  useEffect(() => {
    initAnalytics();
    if (shared) track('share_link_opened');
    (async () => {
      try {
        setLoadingData(true);
        let ds: DataSet;
        if (shared?.source === 'stock' && shared.symbol) {
          setLoadNote(`Loading ${shared.symbol}…`);
          ds = await loadStock(shared.symbol, (shared.interval as StockInterval) ?? '1d');
        } else {
          const ex: Exchange = shared?.exchange && shared.exchange in EXCHANGES ? (shared.exchange as Exchange) : 'coinbase';
          setLoadNote(`Loading ${shared?.symbol ?? 'BTC-USD'} from ${EXCHANGES[ex].name}…`);
          ds = await loadCrypto(ex, shared?.symbol ?? 'BTC-USD', (shared?.interval as Interval) ?? '1d', 5000,
            (n) => setLoadNote(`Fetched ${n.toLocaleString()} candles…`));
        }
        setLoadNote(null);
        await loadDataset(ds);
      } catch {
        setLoadNote(null);
        await loadDataset(sampleData());
        notify("Couldn't load live prices, so you're looking at synthetic sample data.", 'err');
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => storage.set('tb.src', src), [src]);

  const onSrcChange = useCallback((v: string) => {
    setSrc(v.slice(0, MAX_SRC));
    setStale(true);
    setTemplate((t) => (TEMPLATES.find((x) => x.id === t)?.src === v ? t : ''));
  }, []);

  const lint = useCallback(async (s: string) => {
    if (s.length > MAX_SRC) return { message: `Strategies are limited to ${MAX_SRC.toLocaleString()} characters`, line: 0, col: 0 };
    const c = await engine().check(s);
    setCheck(c);
    return c.ok ? null : c.error ?? null;
  }, []);

  // The editor checks the code as you type; in the menus nothing does, so check here.
  useEffect(() => {
    if (mode !== 'menus') return;
    const id = window.setTimeout(() => { lint(src); }, 150);
    return () => window.clearTimeout(id);
  }, [mode, src, lint]);

  const onRulesChange = (r: Rules) => {
    const code = toCode(r);
    const prev = fromCode(state.current.src);
    setSrc(code);
    state.current.src = code;
    // Ticking "test a range" changes the code but not the result, so don't ask for a re-run.
    if (!prev || withoutRanges(prev) !== withoutRanges(r)) setStale(true);
    setTemplate('');
    setSweep(null);
    if (!builderTracked.current) { builderTracked.current = true; track('builder_used'); }
  };

  const startInMenus = () => {
    onRulesChange(DEFAULT_RULES);
    setMode('menus');
    if (info?.ok) runBacktest();
  };

  const pickTemplate = (id: string) => {
    const t = TEMPLATES.find((x) => x.id === id);
    if (!t) return;
    setMode('code');
    setTemplate(id);
    setSrc(t.src);
    state.current.src = t.src;
    setSweep(null);
    track('template_used', id);
    if (info?.ok) runBacktest();
  };

  const applyParams = (values: Record<string, number>) => {
    // Menu-made strategies: put the numbers back into the menus so they stay editable there.
    const fromMenus = fromCode(state.current.src);
    if (fromMenus) {
      const code = toCode(applyTuned(fromMenus, values));
      setSrc(code);
      state.current.src = code;
      track('params_applied');
      setTab('equity');
      runBacktest();
      return;
    }
    let next = state.current.src;
    for (const [name, v] of Object.entries(values)) {
      const re = new RegExp(`^(\\s*param\\s+${name}\\s*=\\s*)(-?[\\d.]+(?:e[+-]?\\d+)?)`, 'm');
      next = next.replace(re, `$1${v}`);
    }
    setSrc(next);
    state.current.src = next;
    track('params_applied');
    setTab('equity');
    runBacktest();
  };

  const runSweep = async (objective: Objective, train: number) => {
    setSweeping(true);
    setSweepProgress(0);
    try {
      const r = await engine().sweep(state.current.src, `${options()};train=${train}`, objective, (d, n) => setSweepProgress(d / n));
      setSweep(r);
      if (r.ok) track('optimize_run', objective);
    } catch (e) {
      notify((e as Error).message, 'err');
    } finally {
      setSweeping(false);
    }
  };

  const share = async () => {
    const hash = encodeShare({
      src, capital, fee: feePct, slip: slipPct,
      ...(dataset?.source === 'crypto' || dataset?.source === 'stock'
        ? { source: dataset.source, exchange: dataset.exchange, symbol: dataset.symbol, interval: dataset.interval }
        : {}),
    });
    const url = `${window.location.origin}${window.location.pathname}${hash}`;
    try {
      await navigator.clipboard.writeText(url);
      window.history.replaceState(null, '', hash);
      notify(dataset?.source === 'csv' || dataset?.source === 'sample' ? 'Link copied. Your data is not included, so others will see BTC prices.' : 'Link copied');
      track('share_link_copied');
    } catch {
      window.history.replaceState(null, '', hash);
      notify('Copy the link from the address bar');
    }
  };

  const exportTrades = () => {
    if (!result) return;
    const blob = new Blob([tradesToCsv(result)], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'strategy-trades.csv';
    a.click();
    URL.revokeObjectURL(a.href);
    track('trades_exported');
  };

  const dataSummary = info?.ok && dataset
    ? `${dataset.label}${dataset.interval ? `, ${INTERVAL_WORD[dataset.interval] ?? dataset.interval} candles` : ''}: ${info.bars.toLocaleString()} bars from ${date(info.first)} to ${date(info.last)}`
    : null;

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-14 shrink-0 items-center gap-4 border-b border-paper-line bg-paper-raised px-4 lg:px-6">
        <a href="./" className="flex items-center gap-2.5" aria-label="Backproof home">
          <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="6" fill="#14213D" /><path d="M6 22 L12 14 L17 18 L26 8" stroke="#EEF1F5" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <span className="text-md font-semibold tracking-[-0.01em]">Backproof</span>
        </a>
        <p className="hidden text-sm text-ink-mute md:block">Test trading rules on years of prices, privately in your browser.</p>
        <nav className="ml-auto flex items-center gap-1.5">
          <button className="btn-quiet h-8 whitespace-nowrap" onClick={() => { setGuide(true); track('guide_opened'); }}>
            <span className="sm:hidden">Guide</span><span className="hidden sm:inline">How it works</span>
          </button>
          <button className="btn-quiet h-8 whitespace-nowrap" onClick={share}>
            <span className="sm:hidden">Share</span><span className="hidden sm:inline">Copy share link</span>
          </button>
          <a className="btn-quiet hidden h-8 sm:inline-flex" href={GITHUB_URL} target="_blank" rel="noopener noreferrer">Source code</a>
        </nav>
      </header>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* Bench: strategy, data, costs */}
        <aside className="flex w-full shrink-0 flex-col border-paper-line bg-paper lg:w-[420px] lg:border-r xl:w-[460px]">
          <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-4 py-5 lg:px-5">
            <section aria-labelledby="strategy-h">
              <div className="mb-2 flex items-center justify-between gap-3">
                <h2 id="strategy-h" className="font-semibold">Strategy</h2>
                <select aria-label="Start from a template" className="field h-8 w-auto max-w-[230px]" value={template} onChange={(e) => pickTemplate(e.target.value)}>
                  <option value="">Start from a template…</option>
                  {TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              </div>
              {template && <p className="mb-2 text-sm text-ink-mute">{TEMPLATES.find((t) => t.id === template)?.blurb}</p>}
              <div role="radiogroup" aria-label="How to write the strategy" className="mb-2 inline-flex rounded border border-paper-line bg-paper-raised p-0.5 text-sm">
                {(['menus', 'code'] as const).map((m) => (
                  <button key={m} role="radio" aria-checked={mode === m} onClick={() => setMode(m)}
                    className={`press rounded-sm px-3 py-1 font-medium ${mode === m ? 'bg-ink text-white' : 'text-ink-mute hover:text-ink'}`}>
                    {m === 'menus' ? 'Menus' : 'Code'}
                  </button>
                ))}
              </div>
              {mode === 'menus' ? (
                builderRules ? (
                  <RuleBuilder rules={builderRules} onChange={onRulesChange} />
                ) : (
                  <div className="rounded border border-paper-line bg-paper-raised p-4 text-sm">
                    <p className="text-ink">This strategy was written in code, so the menus can't show it.</p>
                    <p className="mt-1 text-ink-mute">Keep editing it under Code, or start a new one here. Starting over replaces the current code.</p>
                    <div className="mt-3 flex gap-2">
                      <button className="btn-primary h-8" onClick={startInMenus}>Start over in menus</button>
                      <button className="btn-quiet h-8" onClick={() => setMode('code')}>Back to code</button>
                    </div>
                  </div>
                )
              ) : (
                <>
                  {isBuilderCode(src) && builderRules && <p className="mb-2 text-sm text-ink-mute">This code was made by the menus. Editing it here turns the menus off for this strategy.</p>}
                  <div className="h-[340px] overflow-hidden rounded border border-paper-line lg:h-[380px]">
                    <Editor value={src} onChange={onSrcChange} onRun={runBacktest} check={lint} />
                  </div>
                </>
              )}
              {runError && (check?.ok ?? true) && (
                <p className="mt-2 text-sm text-loss">
                  {runError.line > 0 && <span className="font-medium">Line {runError.line}: </span>}{runError.message}
                </p>
              )}
              {check && !check.ok && check.error && (
                <p className="mt-2 text-sm text-loss">
                  {check.error.line > 0 && <span className="font-medium">Line {check.error.line}: </span>}{check.error.message}
                </p>
              )}
            </section>

            <section aria-labelledby="data-h">
              <h2 id="data-h" className="mb-1 font-semibold">Price data</h2>
              <p className="mb-3 min-h-[19px] text-sm text-ink-mute" aria-live="polite">{loadNote ?? dataSummary ?? 'No data loaded yet'}</p>
              <DataPicker
                busy={loadingData}
                onCrypto={loadFromExchange}
                onStock={loadFromStock}
                onFile={async (name, text) => { if (await loadDataset({ label: name, csv: text, source: 'csv' })) track('data_csv'); }}
                onSample={async () => { if (await loadDataset(sampleData())) track('data_sample'); }}
                onError={(m) => notify(m, 'err')}
              />
            </section>

            <details className="group" open>
              <summary className="cursor-pointer list-none font-semibold marker:hidden">
                <span className="inline-flex items-center gap-2">
                  Costs and date range
                  <svg width="12" height="12" viewBox="0 0 12 12" className="text-ink-mute transition-transform group-open:rotate-90" aria-hidden="true"><path d="M4 2l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>
                </span>
              </summary>
              <div className="mt-3 grid grid-cols-3 gap-2">
                <div>
                  <label className="field-label" htmlFor="cap">Starting cash</label>
                  <input id="cap" type="number" min={1} step={1000} className="field num" value={capital} onChange={(e) => { setCapital(Number(e.target.value)); setStale(true); }} />
                </div>
                <div>
                  <label className="field-label" htmlFor="fee">Fee per trade, %</label>
                  <input id="fee" type="number" min={0} max={5} step={0.01} className="field num" value={feePct} onChange={(e) => { setFeePct(Number(e.target.value)); setStale(true); }} />
                </div>
                <div>
                  <label className="field-label" htmlFor="slip">Slippage, %</label>
                  <input id="slip" type="number" min={0} max={5} step={0.01} className="field num" value={slipPct} onChange={(e) => { setSlipPct(Number(e.target.value)); setStale(true); }} />
                </div>
                <div className="col-span-3 grid grid-cols-2 gap-2 sm:col-span-3">
                  <div>
                    <label className="field-label" htmlFor="from">From</label>
                    <input id="from" type="date" className="field" value={from} min={info?.ok ? date(info.first) : undefined} max={info?.ok ? date(info.last) : undefined} onChange={(e) => { setFrom(e.target.value); setStale(true); }} />
                  </div>
                  <div>
                    <label className="field-label" htmlFor="to">To</label>
                    <input id="to" type="date" className="field" value={to} min={info?.ok ? date(info.first) : undefined} max={info?.ok ? date(info.last) : undefined} onChange={(e) => { setTo(e.target.value); setStale(true); }} />
                  </div>
                </div>
              </div>
            </details>
          </div>

          <div className="border-t border-paper-line bg-paper-raised px-4 py-3 lg:px-5">
            <button className="btn-primary h-10 w-full text-base" onClick={runBacktest} disabled={running || !info?.ok || (check !== null && !check.ok)}>
              {running ? 'Running…' : 'Run backtest'}
              <kbd className="rounded-sm bg-white/15 px-1.5 py-0.5 font-sans text-xs font-normal">{navigator.platform?.includes('Mac') ? '⌘' : 'Ctrl'} Enter</kbd>
            </button>
          </div>
        </aside>

        {/* Results */}
        <main className="min-w-0 flex-1 px-4 py-5 lg:overflow-y-auto lg:px-6">
          {result ? (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <VerdictBlock result={result} />
                {stale && (
                  <button className="btn-quiet h-8 border-signal/40 text-signal" onClick={runBacktest}>Settings changed. Run again</button>
                )}
              </div>
              {dataset && (
                <RightNow
                  result={result}
                  market={`${dataset.label}${dataset.interval ? `, ${INTERVAL_WORD[dataset.interval] ?? dataset.interval} candles` : ''}`}
                  dataEnd={info?.ok ? info.last : null}
                  onChangeMarket={() => {
                    track('market_change_clicked');
                    const h = document.getElementById('data-h');
                    h?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
                    h?.parentElement?.querySelector<HTMLElement>('[role=tab], input, select')?.focus({ preventScroll: true });
                  }}
                />
              )}
              <div className="mt-4"><StatsGrid result={result} /></div>
              {result.warnings.length > 0 && <div className="mt-3"><Warnings items={result.warnings} /></div>}

              <div role="tablist" aria-label="Result views" className="mt-5 flex shrink-0 gap-6 overflow-x-auto border-b border-paper-line">
                {TABS.map((t) => (
                  <button key={t.id} role="tab" id={`tab-${t.id}`} aria-controls={`panel-${t.id}`} aria-selected={tab === t.id} className="tab whitespace-nowrap" onClick={() => setTab(t.id)}>
                    {t.label}
                  </button>
                ))}
              </div>
              <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className={`pt-4 ${tab === 'equity' || tab === 'price' ? 'h-[min(520px,70vh)] min-h-[360px] shrink-0' : tab === 'trades' ? 'h-[560px] shrink-0' : ''}`}>
                {tab === 'equity' && <EquityChart result={result} />}
                {tab === 'price' && cols && <PriceChart cols={cols} result={result} />}
                {tab === 'trades' && <TradesTable result={result} onExport={exportTrades} />}
                {tab === 'monthly' && <MonthlyTable result={result} />}
                {tab === 'stress' && <StressTest result={result} check={check} src={src} times={cols?.time ?? null} capital={Math.max(1, capital || 10000)} costOptions={costOptions} engine={engine} />}
                {tab === 'optimize' && <Optimize check={check} result={sweep} running={sweeping} progress={sweepProgress} onRun={runSweep} onApply={applyParams} rules={builderRules} onRulesChange={onRulesChange} />}
              </div>
              <p className="mt-4 text-xs text-ink-faint">
                Simulated {result.bars.toLocaleString()} bars in {Math.max(1, Math.round(result.elapsed_ms ?? 0))} ms. Past results don't predict future returns.
              </p>
            </>
          ) : (
            <EmptyState
              title={running || loadingData ? 'Setting up the bench…' : runError ? 'The backtest could not run' : 'Load prices to begin'}
              body={runError ? runError.message : 'Pick a template, load prices and press Run backtest. Results appear here.'}
            />
          )}
        </main>
      </div>

      <Guide open={guide} onClose={() => setGuide(false)} />
      {toast && (
        <div role="status" className={`fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded border px-4 py-2.5 text-sm shadow-lg ${toast.tone === 'err' ? 'border-loss/30 bg-loss-tint text-ink' : 'border-paper-line bg-ink text-white'}`}>
          {toast.text}
        </div>
      )}
    </div>
  );
}
