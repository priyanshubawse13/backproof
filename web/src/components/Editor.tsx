import { useEffect, useRef } from 'react';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap, lineNumbers, highlightActiveLine, drawSelection, placeholder } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { StreamLanguage, HighlightStyle, syntaxHighlighting, bracketMatching } from '@codemirror/language';
import { autocompletion, closeBrackets, type CompletionContext } from '@codemirror/autocomplete';
import { linter, lintGutter, type Diagnostic } from '@codemirror/lint';
import { tags as t } from '@lezer/highlight';
import type { EngineError } from '../engine/types';

const KEYWORDS = new Set(['entry', 'exit', 'long', 'short', 'when', 'param', 'in', 'step', 'stop_loss', 'take_profit', 'trailing_stop', 'size', 'max_bars', 'plot', 'as']);
const OPERATORS = new Set(['and', 'or', 'not', 'true', 'false']);
const SERIES = ['open', 'high', 'low', 'close', 'volume', 'hl2', 'hlc3', 'ohlc4', 'bar_index'];
export const FUNCTIONS: [string, string][] = [
  ['sma', 'sma(series, length) — simple moving average'],
  ['ema', 'ema(series, length) — exponential moving average'],
  ['wma', 'wma(series, length) — weighted moving average'],
  ['rma', "rma(series, length) — Wilder's moving average"],
  ['vwma', 'vwma(series, length) — volume-weighted average'],
  ['rsi', 'rsi(series, length = 14) — relative strength index (0–100)'],
  ['macd', 'macd(series, fast = 12, slow = 26) — MACD line'],
  ['macd_signal', 'macd_signal(series, fast, slow, signal = 9)'],
  ['macd_hist', 'macd_hist(series, fast, slow, signal = 9)'],
  ['bb_upper', 'bb_upper(series, length = 20, mult = 2) — upper Bollinger band'],
  ['bb_mid', 'bb_mid(series, length = 20)'],
  ['bb_lower', 'bb_lower(series, length = 20, mult = 2)'],
  ['atr', 'atr(length = 14) — average true range'],
  ['adx', 'adx(length = 14) — trend strength (0–100)'],
  ['plus_di', 'plus_di(length = 14)'],
  ['minus_di', 'minus_di(length = 14)'],
  ['stoch', 'stoch(length = 14) — stochastic %K'],
  ['obv', 'obv() — on-balance volume'],
  ['tr', 'tr() — true range'],
  ['highest', 'highest(series, length) — rolling max'],
  ['lowest', 'lowest(series, length) — rolling min'],
  ['stdev', 'stdev(series, length)'],
  ['zscore', 'zscore(series, length)'],
  ['roc', 'roc(series, length) — rate of change, %'],
  ['change', 'change(series, bars = 1)'],
  ['sum', 'sum(series, length)'],
  ['prev', 'prev(series, bars = 1) — same as series[bars]'],
  ['crossover', 'crossover(a, b) — a crosses above b'],
  ['crossunder', 'crossunder(a, b) — a crosses below b'],
  ['cross', 'cross(a, b) — either direction'],
  ['rising', 'rising(series, bars = 1)'],
  ['falling', 'falling(series, bars = 1)'],
  ['bars_since', 'bars_since(condition)'],
  ['abs', 'abs(x)'], ['min', 'min(a, b)'], ['max', 'max(a, b)'], ['log', 'log(x)'], ['sqrt', 'sqrt(x)'],
  ['sign', 'sign(x)'], ['nz', 'nz(x, replacement = 0)'], ['iff', 'iff(condition, then, else)'],
];
const FN_SET = new Set(FUNCTIONS.map((f) => f[0]));

const backproofLang = StreamLanguage.define<{ inString: boolean }>({
  startState: () => ({ inString: false }),
  token(stream) {
    if (stream.eatSpace()) return null;
    if (stream.match('#') || stream.match('//')) { stream.skipToEnd(); return 'comment'; }
    if (stream.match(/^"[^"]*"?/) || stream.match(/^'[^']*'?/)) return 'string';
    if (stream.match(/^\d+(\.\d+)?([eE][+-]?\d+)?%?/) || stream.match(/^\.\d+%?/)) return 'number';
    if (stream.match(/^[A-Za-z_][A-Za-z0-9_]*/)) {
      const w = stream.current();
      if (KEYWORDS.has(w)) return 'keyword';
      if (OPERATORS.has(w)) return 'operatorKeyword';
      if (SERIES.includes(w)) return 'atom';
      if (FN_SET.has(w)) return 'function';
      return 'variableName';
    }
    if (stream.match(/^(\.\.|<=|>=|==|!=|&&|\|\||[-+*/<>=!%[\](),])/)) return 'operator';
    stream.next();
    return null;
  },
  languageData: { commentTokens: { line: '#' } },
});

const highlight = HighlightStyle.define([
  { tag: t.comment, color: '#7A869B', fontStyle: 'italic' },
  { tag: t.keyword, color: '#2346D8', fontWeight: '600' },
  { tag: t.operatorKeyword, color: '#7A3FB8', fontWeight: '500' },
  { tag: t.atom, color: '#0B6E8A' },
  { tag: t.function(t.variableName), color: '#0B7A55' },
  { tag: t.number, color: '#B4462B' },
  { tag: t.string, color: '#9A6400' },
  { tag: t.operator, color: '#66748C' },
  { tag: t.variableName, color: '#14213D' },
]);

const theme = EditorView.theme({
  '&': { height: '100%', fontSize: '13px', backgroundColor: '#F7F9FB', color: '#14213D' },
  '.cm-scroller': { fontFamily: '"IBM Plex Mono", ui-monospace, monospace', lineHeight: '1.7' },
  '.cm-content': { caretColor: '#2346D8', padding: '12px 0' },
  '.cm-gutters': { backgroundColor: '#F7F9FB', border: 'none', color: '#AEB7C5' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 10px 0 14px' },
  '.cm-activeLine': { backgroundColor: '#EEF2F8' },
  '.cm-activeLineGutter': { backgroundColor: '#EEF2F8', color: '#3A4A66' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: '#D3DCF7 !important' },
  '&.cm-focused': { outline: 'none' },
  '.cm-placeholder': { color: '#AEB7C5' },
  '.cm-tooltip': { backgroundColor: '#FFFFFF', border: '1px solid #CDD5DF', color: '#14213D', borderRadius: '5px', boxShadow: '0 6px 20px rgba(20,33,61,0.12)' },
  '.cm-tooltip-autocomplete > ul': { fontFamily: '"IBM Plex Mono", monospace', fontSize: '12.5px' },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: '#E1E7FB', color: '#14213D' },
  '.cm-completionDetail': { color: '#66748C', fontStyle: 'normal', marginLeft: '8px', fontFamily: '"IBM Plex Sans", sans-serif' },
  '.cm-diagnostic': { fontFamily: '"IBM Plex Sans", sans-serif', fontSize: '13px', padding: '6px 10px' },
  '.cm-diagnostic-error': { borderLeft: '3px solid #C4372F' },
  '.cm-lintRange-error': { backgroundImage: 'none', textDecoration: 'underline wavy #C4372F', textUnderlineOffset: '3px', textDecorationSkipInk: 'none' },
  '.cm-lint-marker-error': { content: 'none' },
});

function completions(ctx: CompletionContext) {
  const word = ctx.matchBefore(/[A-Za-z_]\w*/);
  if (!word || (word.from === word.to && !ctx.explicit)) return null;
  const doc = ctx.state.doc.toString();
  const params = [...doc.matchAll(/^\s*param\s+([A-Za-z_]\w*)/gm)].map((m) => m[1]);
  return {
    from: word.from,
    options: [
      ...FUNCTIONS.map(([label, detail]) => ({ label, type: 'function', detail: detail.replace(/^\w+/, ''), apply: `${label}(` })),
      ...SERIES.map((label) => ({ label, type: 'variable', detail: 'price series' })),
      ...params.map((label) => ({ label, type: 'constant', detail: 'param', boost: 2 })),
      ...[...KEYWORDS].map((label) => ({ label, type: 'keyword' })),
    ],
    validFor: /^\w*$/,
  };
}

interface Props {
  value: string;
  onChange: (v: string) => void;
  onRun: () => void;
  check: (src: string) => Promise<EngineError | null>;
}

export default function Editor({ value, onChange, onRun, check }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const cbs = useRef({ onChange, onRun, check });
  cbs.current = { onChange, onRun, check };

  useEffect(() => {
    if (!host.current) return;
    const engineLinter = linter(
      async (v) => {
        const src = v.state.doc.toString();
        const err = await cbs.current.check(src);
        if (!err) return [];
        const doc = v.state.doc;
        let from = 0;
        let to = doc.length;
        if (err.line > 0 && err.line <= doc.lines) {
          const line = doc.line(err.line);
          from = Math.min(line.to, line.from + Math.max(0, err.col - 1));
          const rest = doc.sliceString(from, line.to);
          const m = /^[\w.]+|^./.exec(rest);
          to = Math.max(from + 1, Math.min(line.to, from + (m ? m[0].length : 1)));
          if (from >= line.to) { from = Math.max(line.from, line.to - 1); to = line.to; }
        }
        const d: Diagnostic = { from, to, severity: 'error', message: err.message };
        return [d];
      },
      { delay: 250 },
    );
    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(),
        history(),
        drawSelection(),
        highlightActiveLine(),
        bracketMatching(),
        closeBrackets(),
        backproofLang,
        syntaxHighlighting(highlight),
        autocompletion({ override: [completions], icons: false }),
        lintGutter(),
        engineLinter,
        placeholder('entry long when crossover(sma(close, 20), sma(close, 50))'),
        keymap.of([
          { key: 'Mod-Enter', run: () => { cbs.current.onRun(); return true; } },
          indentWithTab,
          ...defaultKeymap,
          ...historyKeymap,
        ]),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) cbs.current.onChange(u.state.doc.toString());
        }),
        EditorView.lineWrapping,
        theme,
      ],
    });
    view.current = new EditorView({ state, parent: host.current });
    return () => view.current?.destroy();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // External updates (template picked, shared link, param applied).
  useEffect(() => {
    const v = view.current;
    if (v && v.state.doc.toString() !== value) {
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } });
    }
  }, [value]);

  return <div ref={host} className="h-full overflow-hidden" />;
}
