// The no-code rule builder's model. Rules made from menus are turned into ordinary strategy
// code; a comment line at the top stores the menu choices so the builder can reopen them. If
// the code is later edited by hand, the stored choices no longer match and the builder steps
// aside instead of overwriting the user's edits.

export type OperandKind =
  | 'close' | 'open' | 'high' | 'low'
  | 'sma' | 'ema' | 'rsi' | 'macd' | 'macd_signal'
  | 'bb_upper' | 'bb_lower' | 'highest' | 'lowest'
  | 'volume' | 'avg_volume' | 'number';

export interface Operand { kind: OperandKind; len?: number; value?: number }
export type Op = 'crosses_above' | 'crosses_below' | 'above' | 'below';
export interface Condition { left: Operand; op: Op; right: Operand }

export interface Rules {
  direction: 'long' | 'short';
  entry: Condition[]; // all must be true
  exit: Condition[]; // any one is enough
  stopLoss: number | null; // percent
  takeProfit: number | null;
  trailingStop: number | null;
  maxBars: number | null;
}

export interface OperandInfo { kind: OperandKind; label: string; hasLen: boolean; defaultLen?: number; scale: 'price' | 'oscillator' | 'volume' | 'number' }

export const OPERANDS: OperandInfo[] = [
  { kind: 'close', label: 'Price (close)', hasLen: false, scale: 'price' },
  { kind: 'sma', label: 'Simple moving average', hasLen: true, defaultLen: 50, scale: 'price' },
  { kind: 'ema', label: 'Exponential moving average', hasLen: true, defaultLen: 20, scale: 'price' },
  { kind: 'rsi', label: 'RSI', hasLen: true, defaultLen: 14, scale: 'oscillator' },
  { kind: 'macd', label: 'MACD line', hasLen: false, scale: 'oscillator' },
  { kind: 'macd_signal', label: 'MACD signal line', hasLen: false, scale: 'oscillator' },
  { kind: 'bb_upper', label: 'Upper Bollinger band', hasLen: true, defaultLen: 20, scale: 'price' },
  { kind: 'bb_lower', label: 'Lower Bollinger band', hasLen: true, defaultLen: 20, scale: 'price' },
  { kind: 'highest', label: 'Highest high of last N bars', hasLen: true, defaultLen: 20, scale: 'price' },
  { kind: 'lowest', label: 'Lowest low of last N bars', hasLen: true, defaultLen: 20, scale: 'price' },
  { kind: 'open', label: 'Open price', hasLen: false, scale: 'price' },
  { kind: 'high', label: 'High price', hasLen: false, scale: 'price' },
  { kind: 'low', label: 'Low price', hasLen: false, scale: 'price' },
  { kind: 'volume', label: 'Volume', hasLen: false, scale: 'volume' },
  { kind: 'avg_volume', label: 'Average volume', hasLen: true, defaultLen: 20, scale: 'volume' },
  { kind: 'number', label: 'A number', hasLen: false, scale: 'number' },
];

export const OPS: { op: Op; label: string }[] = [
  { op: 'crosses_above', label: 'crosses above' },
  { op: 'crosses_below', label: 'crosses below' },
  { op: 'above', label: 'is above' },
  { op: 'below', label: 'is below' },
];

export const info = (k: OperandKind) => OPERANDS.find((o) => o.kind === k)!;

const clampLen = (n: number | undefined, d = 14) => Math.min(500, Math.max(1, Math.round(Number.isFinite(n) ? (n as number) : d)));
const fmtNum = (v: number | undefined) => {
  const x = Number.isFinite(v) ? (v as number) : 0;
  return String(Math.round(x * 1e6) / 1e6);
};

export function operandCode(o: Operand): string {
  const n = clampLen(o.len, info(o.kind).defaultLen);
  switch (o.kind) {
    case 'close': case 'open': case 'high': case 'low': case 'volume': return o.kind;
    case 'sma': return `sma(close, ${n})`;
    case 'ema': return `ema(close, ${n})`;
    case 'rsi': return `rsi(close, ${n})`;
    case 'macd': return 'macd(close, 12, 26)';
    case 'macd_signal': return 'macd_signal(close, 12, 26, 9)';
    case 'bb_upper': return `bb_upper(close, ${n}, 2)`;
    case 'bb_lower': return `bb_lower(close, ${n}, 2)`;
    // [1] = up to the previous bar, so today's high can't be compared with itself.
    case 'highest': return `highest(high, ${n})[1]`;
    case 'lowest': return `lowest(low, ${n})[1]`;
    case 'avg_volume': return `sma(volume, ${n})`;
    case 'number': return fmtNum(o.value);
  }
}

export function operandWords(o: Operand): string {
  const n = clampLen(o.len, info(o.kind).defaultLen);
  switch (o.kind) {
    case 'close': return 'price';
    case 'open': case 'high': case 'low': return `the ${o.kind} price`;
    case 'sma': return `the ${n}-bar average`;
    case 'ema': return `the ${n}-bar exponential average`;
    case 'rsi': return `RSI(${n})`;
    case 'macd': return 'the MACD line';
    case 'macd_signal': return 'the MACD signal line';
    case 'bb_upper': return `the upper Bollinger band (${n})`;
    case 'bb_lower': return `the lower Bollinger band (${n})`;
    case 'highest': return `the highest high of the last ${n} bars`;
    case 'lowest': return `the lowest low of the last ${n} bars`;
    case 'volume': return 'volume';
    case 'avg_volume': return `the ${n}-bar average volume`;
    case 'number': return fmtNum(o.value);
  }
}

export function conditionCode(c: Condition): string {
  const a = operandCode(c.left), b = operandCode(c.right);
  switch (c.op) {
    case 'crosses_above': return `crossover(${a}, ${b})`;
    case 'crosses_below': return `crossunder(${a}, ${b})`;
    case 'above': return `${a} > ${b}`;
    case 'below': return `${a} < ${b}`;
  }
}

export const conditionWords = (c: Condition) => `${operandWords(c.left)} ${OPS.find((o) => o.op === c.op)!.label} ${operandWords(c.right)}`;

/** Problems a beginner should fix before the rules can run. Empty when the rules are usable. */
export function problems(r: Rules): string[] {
  const out: string[] = [];
  if (!r.entry.length) out.push(`Add at least one condition for when to ${r.direction === 'long' ? 'buy' : 'sell short'}.`);
  if (!r.exit.length && r.stopLoss === null && r.takeProfit === null && r.trailingStop === null && r.maxBars === null)
    out.push('Add a way out: a sell condition, a stop-loss, a profit target, a trailing stop or a time limit.');
  for (const c of [...r.entry, ...r.exit]) {
    if (c.left.kind === 'number' && c.right.kind === 'number') out.push(`"${conditionWords(c)}" compares two numbers, so it never changes.`);
    const sl = info(c.left.kind).scale, sr = info(c.right.kind).scale;
    if (sl !== 'number' && sr !== 'number' && sl !== sr) out.push(`"${conditionWords(c)}" compares things on different scales (for example price with RSI), so it rarely means anything.`);
  }
  return [...new Set(out)];
}

const MARKER = '# @rules ';

export function toCode(r: Rules): string {
  const side = r.direction;
  const verbIn = side === 'long' ? 'Buy' : 'Sell short';
  const verbOut = side === 'long' ? 'Sell' : 'Buy back';
  const lines: string[] = [];
  lines.push(`${MARKER}${JSON.stringify(r)}`);
  lines.push('# Made with the rule builder. You can keep editing here, but then the menus will be turned off.');
  if (r.entry.length) lines.push(`# ${verbIn} when ${r.entry.map(conditionWords).join(' and ')}.`);
  if (r.exit.length) lines.push(`# ${verbOut} when ${r.exit.map(conditionWords).join(', or when ')}.`);
  lines.push('');
  if (r.entry.length) lines.push(`entry ${side} when ${r.entry.map(conditionCode).join(' and ')}`);
  if (r.exit.length) lines.push(`exit ${side} when ${r.exit.map(conditionCode).join(' or ')}`);
  const risk: string[] = [];
  if (r.stopLoss !== null) risk.push(`stop_loss ${fmtNum(r.stopLoss)}%`);
  if (r.takeProfit !== null) risk.push(`take_profit ${fmtNum(r.takeProfit)}%`);
  if (r.trailingStop !== null) risk.push(`trailing_stop ${fmtNum(r.trailingStop)}%`);
  if (r.maxBars !== null) risk.push(`max_bars ${Math.max(1, Math.round(r.maxBars))}`);
  if (risk.length) lines.push('', ...risk);
  // Draw the price-scale lines the rules use on the price chart.
  const plotted = new Map<string, string>();
  for (const c of [...r.entry, ...r.exit]) {
    for (const o of [c.left, c.right]) {
      if (info(o.kind).scale === 'price' && !['close', 'open', 'high', 'low'].includes(o.kind)) {
        const code = operandCode(o);
        if (!plotted.has(code)) plotted.set(code, operandWords(o).replace(/^the /, ''));
      }
    }
  }
  if (plotted.size) {
    lines.push('');
    // The engine draws up to 8 lines.
    for (const [code, label] of [...plotted].slice(0, 8)) lines.push(`plot ${code} as "${label.replace(/"/g, "'")}"`);
  }
  return lines.join('\n') + '\n';
}

/** The rules stored in builder-made code, or null if there are none or the code was edited by hand. */
export function fromCode(src: string): Rules | null {
  if (!src.startsWith(MARKER)) return null;
  const end = src.indexOf('\n');
  try {
    const r = JSON.parse(src.slice(MARKER.length, end < 0 ? undefined : end)) as Rules;
    return toCode(r) === src ? r : null;
  } catch {
    return null;
  }
}

export const isBuilderCode = (src: string) => src.startsWith(MARKER);

export const DEFAULT_RULES: Rules = {
  direction: 'long',
  entry: [{ left: { kind: 'close' }, op: 'crosses_above', right: { kind: 'sma', len: 50 } }],
  exit: [{ left: { kind: 'close' }, op: 'crosses_below', right: { kind: 'sma', len: 50 } }],
  stopLoss: 8,
  takeProfit: null,
  trailingStop: null,
  maxBars: null,
};
