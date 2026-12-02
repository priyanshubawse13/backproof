import { useEffect, useRef } from 'react';
import {
  createChart,
  ColorType,
  CrosshairMode,
  LineStyle,
  type IChartApi,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import type { OhlcColumns, RunResult } from '../engine/types';

const PLOT_COLORS = ['#2346D8', '#B4462B', '#7A3FB8', '#0B6E8A', '#9A6400', '#4F6D2F', '#B83280', '#3A4A66'];

const fmtPrice = (p: number) =>
  p.toLocaleString(undefined, { maximumFractionDigits: Math.abs(p) < 10 ? 4 : Math.abs(p) < 1000 ? 2 : 0 });

function baseOptions(_el: HTMLElement) {
  return {
    autoSize: true,
    localization: { priceFormatter: fmtPrice },
    layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: '#66748C', fontFamily: '"IBM Plex Sans", sans-serif', fontSize: 11 },
    grid: { vertLines: { color: '#E4E9F0' }, horzLines: { color: '#E4E9F0' } },
    rightPriceScale: { borderColor: '#CDD5DF' },
    timeScale: { borderColor: '#CDD5DF', timeVisible: true, secondsVisible: false, minBarSpacing: 0.01 },
    crosshair: { mode: CrosshairMode.Normal },
  };
}

// autoSize measures the container asynchronously, so a fit done at creation can
// run against a zero-width canvas. Re-fit whenever the container is resized,
// until the user starts panning or zooming themselves.
function fitOnResize(el: HTMLElement, ...charts: IChartApi[]) {
  let touched = false;
  const mark = () => { touched = true; };
  el.addEventListener('wheel', mark, { passive: true });
  el.addEventListener('pointerdown', mark);
  const ro = new ResizeObserver(() => {
    if (!touched) requestAnimationFrame(() => charts.forEach((c) => c.timeScale().fitContent()));
  });
  ro.observe(el);
  return () => { ro.disconnect(); el.removeEventListener('wheel', mark); el.removeEventListener('pointerdown', mark); };
}

const ts = (t: number) => t as UTCTimestamp;

export function PriceChart({ cols, result }: { cols: OhlcColumns; result: RunResult | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const c = createChart(el, baseOptions(el));
    chart.current = c;
    const candles = c.addCandlestickSeries({
      upColor: '#0B7A55', downColor: '#C4372F', borderVisible: false, wickUpColor: '#0B7A55', wickDownColor: '#C4372F',
      priceFormat: { type: 'price', precision: 4, minMove: 0.0001 },
    });
    const n = cols.close.length;
    const data = new Array(n);
    for (let i = 0; i < n; i++) data[i] = { time: ts(cols.time[i]), open: cols.open[i], high: cols.high[i], low: cols.low[i], close: cols.close[i] };
    candles.setData(data);

    if (result?.ok) {
      // Overlay plots are aligned with the run window [start, end].
      const startIdx = lowerBound(cols.time, result.start);
      result.plots.forEach((p, k) => {
        const line = c.addLineSeries({ color: PLOT_COLORS[k % PLOT_COLORS.length], lineWidth: 2, priceLineVisible: false, lastValueVisible: false, title: p.label });
        const pts: { time: UTCTimestamp; value: number }[] = [];
        p.values.forEach((v, j) => {
          if (v !== null && Number.isFinite(v)) pts.push({ time: ts(cols.time[startIdx + j]), value: v });
        });
        line.setData(pts);
      });
      const markers: SeriesMarker<Time>[] = [];
      const trades = result.trades.length > 1500 ? result.trades.slice(-1500) : result.trades;
      for (const tr of trades) {
        const long = tr.side === 'long';
        markers.push({ time: ts(tr.entry_t), position: long ? 'belowBar' : 'aboveBar', color: '#2346D8', shape: long ? 'arrowUp' : 'arrowDown', text: '' });
        if (!tr.open) markers.push({ time: ts(tr.exit_t), position: long ? 'aboveBar' : 'belowBar', color: tr.pnl >= 0 ? '#0B7A55' : '#C4372F', shape: 'circle', text: '' });
      }
      markers.sort((a, b) => (a.time as number) - (b.time as number));
      candles.setMarkers(markers);
    }
    const stop = fitOnResize(el, c);
    return () => { stop(); c.remove(); chart.current = null; };
  }, [cols, result]);

  return <div ref={ref} className="h-full w-full" />;
}

export function EquityChart({ result }: { result: RunResult }) {
  const ref = useRef<HTMLDivElement>(null);
  const ddRef = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const ddChart = useRef<IChartApi | null>(null);

  useEffect(() => {
    const el = ref.current, ddEl = ddRef.current;
    if (!el || !ddEl) return;
    const c = createChart(el, { ...baseOptions(el), timeScale: { ...baseOptions(el).timeScale, visible: false } });
    const d = createChart(ddEl, {
      ...baseOptions(ddEl),
      layout: { ...baseOptions(ddEl).layout, attributionLogo: false },
      localization: { priceFormatter: (p: number) => `${p.toFixed(Math.abs(p) < 10 ? 1 : 0)}%` },
    });
    chart.current = c;
    ddChart.current = d;
    const { t, equity, benchmark, drawdown } = result.curve;
    const bench = c.addLineSeries({ color: '#8F9AAD', lineWidth: 1, lineStyle: LineStyle.Dashed, priceLineVisible: false, title: 'Buy & hold' });
    bench.setData(t.map((x, i) => ({ time: ts(x), value: benchmark[i] })));
    const eq = c.addAreaSeries({ lineColor: '#2346D8', topColor: 'rgba(35,70,216,0.16)', bottomColor: 'rgba(35,70,216,0.0)', lineWidth: 2, priceLineVisible: false, title: 'Strategy' });
    eq.setData(t.map((x, i) => ({ time: ts(x), value: equity[i] })));
    const dd = d.addAreaSeries({ lineColor: '#C4372F', topColor: 'rgba(196,55,47,0.0)', bottomColor: 'rgba(196,55,47,0.28)', lineWidth: 1, priceLineVisible: false, invertFilledArea: true, priceFormat: { type: 'percent' } } as never);
    dd.setData(t.map((x, i) => ({ time: ts(x), value: drawdown[i] * 100 })));
    // Keep both panes scrolled together.
    const sync = (from: IChartApi, to: IChartApi) =>
      from.timeScale().subscribeVisibleLogicalRangeChange((r) => { if (r) to.timeScale().setVisibleLogicalRange(r); });
    sync(c, d);
    sync(d, c);
    const stop = fitOnResize(el.parentElement ?? el, c, d);
    return () => { stop(); c.remove(); d.remove(); chart.current = null; ddChart.current = null; };
  }, [result]);

  return (
    <div className="flex h-full flex-col">
      <div ref={ref} className="min-h-0 flex-[3]" />
      <div className="border-t border-paper-line px-3 pt-2 text-xs text-ink-mute">Drawdown from peak</div>
      <div ref={ddRef} className="min-h-0 flex-1" />
    </div>
  );
}

function lowerBound(arr: Float64Array, x: number) {
  let lo = 0, hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
