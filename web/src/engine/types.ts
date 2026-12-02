// Shapes of the JSON documents produced by the C++ engine (engine/src/api.cpp).

export interface EngineError {
  message: string;
  line: number;
  col: number;
}

export interface LoadResult {
  ok: boolean;
  error?: EngineError;
  bars: number;
  first: number;
  last: number;
  rows_read: number;
  rows_dropped: number;
  duplicates: number;
  has_volume: boolean;
}

export interface ParamInfo {
  name: string;
  value: number;
  has_range: boolean;
  lo?: number;
  hi?: number;
  step?: number;
}

export interface CheckResult {
  ok: boolean;
  error?: EngineError;
  params: ParamInfo[];
  combos: number;
  shorts: boolean;
  plots: number;
}

export interface Metrics {
  total_return: number;
  cagr: number;
  sharpe: number;
  sortino: number;
  calmar: number;
  max_drawdown: number;
  max_dd_duration_bars: number;
  volatility: number;
  final_equity: number;
  num_trades: number;
  win_rate: number;
  profit_factor: number | null;
  expectancy: number;
  avg_win: number;
  avg_loss: number;
  best_trade: number;
  worst_trade: number;
  avg_bars_held: number;
  exposure: number;
  total_fees: number;
  years: number;
  bars_per_year: number;
}

export interface Trade {
  side: 'long' | 'short';
  entry_t: number;
  entry_px: number;
  exit_t: number;
  exit_px: number;
  qty: number;
  pnl: number;
  ret: number;
  fees: number;
  bars: number;
  reason: string;
  open: boolean;
}

export interface RunResult {
  ok: boolean;
  error?: EngineError;
  params: Record<string, number>;
  start: number;
  end: number;
  bars: number;
  stride: number;
  metrics: Metrics;
  benchmark: Metrics;
  curve: { t: number[]; equity: number[]; benchmark: number[]; drawdown: number[] };
  plots: { label: string; values: (number | null)[] }[];
  trades: Trade[];
  trades_truncated: boolean;
  monthly: [number, number, number][];
  warnings: string[];
  elapsed_ms?: number;
}

export interface Segment {
  total_return: number;
  cagr: number;
  sharpe: number;
  sortino: number;
  calmar: number;
  max_drawdown: number;
  win_rate: number;
  profit_factor: number | null;
  trades: number;
}

export interface SweepRow {
  i: number;
  v: number[];
  is: Segment;
  oos?: Segment;
}

export interface SweepResult {
  ok: boolean;
  error?: EngineError;
  combos: number;
  objective: string;
  split_t: number;
  cache_hits: number;
  cache_misses: number;
  names: string[];
  rows: SweepRow[];
  elapsed_ms?: number;
  workers?: number;
}

export interface OhlcColumns {
  time: Float64Array;
  open: Float64Array;
  high: Float64Array;
  low: Float64Array;
  close: Float64Array;
  volume: Float64Array;
}

export type Objective = 'sharpe' | 'sortino' | 'calmar' | 'total_return' | 'cagr' | 'profit_factor';
