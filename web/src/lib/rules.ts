// The no-code rule builder's model. Rules made from menus are turned into ordinary strategy
// code; a comment line at the top stores the menu choices so the builder can reopen them. If
// the code is later edited by hand, the stored choices no longer match and the builder steps
// aside instead of overwriting the user's edits.

export type OperandKind =
  | 'close' | 'open' | 'high' | 'low'
  | 'sma' | 'ema' | 'rsi' | 'macd' | 'macd_signal'
  | 'bb_upper' | 'bb_lower' | 'highest' | 'lowest'
  | 'volume' | 'avg_volume' | 'number';

/** A range for the optimizer to try instead of one fixed number. */
export interface Range { from: number; to: number; step: number }
export interface Operand { kind: OperandKind; len?: number; value?: number; tune?: Range }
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

/** `name` replaces the length (or the number) with a parameter the optimizer can vary. */
export function operandCode(o: Operand, name?: string): string {
  const n: string | number = name ?? clampLen(o.len, info(o.kind).defaultLen);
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
    case 'number': return name ?? fmtNum(o.value);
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

export function conditionCode(c: Condition, names?: { left?: string; right?: string }): string {
  const a = operandCode(c.left, names?.left), b = operandCode(c.right, names?.right);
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

/** True when an operand has a number the optimizer can vary (a length or a fixed level). */
export const tunable = (o: Operand) => info(o.kind).hasLen || o.kind === 'number';

export interface TunedSlot { name: string; side: 'entry' | 'exit'; index: number; part: 'left' | 'right'; operand: Operand }

/** Every operand with a range, with the parameter name its code uses. Names are stable for a given rule set. */
export function tunedSlots(r: Rules): TunedSlot[] {
  const out: TunedSlot[] = [];
  const used = new Set<string>();
  for (const side of ['entry', 'exit'] as const) {
    r[side].forEach((c, index) => {
      for (const part of ['left', 'right'] as const) {
        const o = c[part];
        if (!o.tune || !tunable(o)) continue;
        let name = `${side}${index + 1}_${o.kind === 'number' ? 'level' : o.kind}`;
        if (used.has(name)) name += '_b';
        used.add(name);
        out.push({ name, side, index, part, operand: o });
      }
    });
  }
  return out;
}

const SHORT: Partial<Record<OperandKind, string>> = {
  sma: 'average length', ema: 'exp. average length', rsi: 'RSI length', bb_upper: 'band length', bb_lower: 'band length',
  highest: 'high lookback', lowest: 'low lookback', avg_volume: 'volume average length', number: 'level',
};
/** Plain-English names for the optimizer's parameters, e.g. "Buy: average length". */
export function paramLabels(r: Rules): Record<string, string> {
  const out: Record<string, string> = {};
  for (const t of tunedSlots(r)) {
    const verb = t.side === 'entry' ? (r.direction === 'long' ? 'Buy' : 'Short') : (r.direction === 'long' ? 'Sell' : 'Cover');
    out[t.name] = `${verb}: ${SHORT[t.operand.kind] ?? t.operand.kind}`;
  }
  return out;
}

/** The rules without any ranges, to tell a real change from ticking "test a range". */
export function withoutRanges(r: Rules): string {
  return JSON.stringify(r, (k, v) => (k === 'tune' ? undefined : v));
}

/** A sensible range around the current number, for when someone first ticks "test a range". */
export function suggestRange(o: Operand): Range {
  if (o.kind === 'number') {
    const v = Number.isFinite(o.value) ? (o.value as number) : 0;
    const span = Math.abs(v) >= 1 ? Math.abs(v) / 3 : 1;
    const step = niceStep(span / 3);
    return { from: roundTo(v - span, step), to: roundTo(v + span, step), step };
  }
  const v = clampLen(o.len, info(o.kind).defaultLen);
  const from = Math.max(2, Math.round(v / 2)), to = Math.min(500, Math.max(from + 2, Math.round(v * 2)));
  return { from, to, step: Math.max(1, niceStep((to - from) / 8)) };
}
function niceStep(x: number): number {
  if (!(x > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(x));
  const m = x / p;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
}
const roundTo = (v: number, step: number) => Math.round(Math.round(v / step) * step * 1e6) / 1e6;

/** How many runs the ranges add up to. */
export function rangeCount(t: Range): number {
  if (!(t.step > 0) || t.to < t.from) return 0;
  return Math.floor((t.to - t.from) / t.step + 1e-9) + 1;
}

/** Puts optimizer results back into the rules, so the menus show the chosen numbers. */
export function applyTuned(r: Rules, values: Record<string, number>): Rules {
  const next: Rules = JSON.parse(JSON.stringify(r));
  for (const slot of tunedSlots(r)) {
    const v = values[slot.name];
    if (!Number.isFinite(v)) continue;
    const o = next[slot.side][slot.index][slot.part];
    if (o.kind === 'number') o.value = v;
    else o.len = clampLen(v);
  }
  return next;
}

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
  const slots = tunedSlots(r);
  const nameOf = (s: 'entry' | 'exit', i: number) => ({
    left: slots.find((x) => x.side === s && x.index === i && x.part === 'left')?.name,
    right: slots.find((x) => x.side === s && x.index === i && x.part === 'right')?.name,
  });
  for (const t of slots) {
    const o = t.operand, rg = o.tune!;
    const cur = o.kind === 'number' ? fmtNum(o.value) : String(clampLen(o.len, info(o.kind).defaultLen));
    const lo = o.kind === 'number' ? fmtNum(rg.from) : String(clampLen(rg.from));
    const hi = o.kind === 'number' ? fmtNum(rg.to) : String(Math.max(clampLen(rg.from), clampLen(rg.to)));
    const st = o.kind === 'number' ? fmtNum(rg.step > 0 ? rg.step : 1) : String(Math.max(1, Math.round(rg.step)));
    lines.push(`param ${t.name} = ${cur} in ${lo}..${hi} step ${st}`);
  }
  if (slots.length) lines.push('');
  if (r.entry.length) lines.push(`entry ${side} when ${r.entry.map((c, i) => conditionCode(c, nameOf('entry', i))).join(' and ')}`);
  if (r.exit.length) lines.push(`exit ${side} when ${r.exit.map((c, i) => conditionCode(c, nameOf('exit', i))).join(' or ')}`);
  const risk: string[] = [];
  if (r.stopLoss !== null) risk.push(`stop_loss ${fmtNum(r.stopLoss)}%`);
  if (r.takeProfit !== null) risk.push(`take_profit ${fmtNum(r.takeProfit)}%`);
  if (r.trailingStop !== null) risk.push(`trailing_stop ${fmtNum(r.trailingStop)}%`);
  if (r.maxBars !== null) risk.push(`max_bars ${Math.max(1, Math.round(r.maxBars))}`);
  if (risk.length) lines.push('', ...risk);
  // Draw the price-scale lines the rules use on the price chart.
  const plotted = new Map<string, string>();
  const named: [Condition, { left?: string; right?: string }][] = [
    ...r.entry.map((c, i) => [c, nameOf('entry', i)] as [Condition, { left?: string; right?: string }]),
    ...r.exit.map((c, i) => [c, nameOf('exit', i)] as [Condition, { left?: string; right?: string }]),
  ];
  for (const [c, nm] of named) {
    for (const part of ['left', 'right'] as const) {
      const o = c[part];
      if (info(o.kind).scale === 'price' && !['close', 'open', 'high', 'low'].includes(o.kind)) {
        const code = operandCode(o, nm[part]);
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
