// Every rule set the menus can produce must compile and run in the real engine.
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { BackproofWasm } from '../engine/wasm';
import { sampleData } from './data';
import { DEFAULT_RULES, OPERANDS, OPS, fromCode, problems, toCode, type Condition, type Operand, type Rules } from './rules';

let engine: BackproofWasm;
beforeAll(async () => {
  engine = await BackproofWasm.instantiate(readFileSync(new URL('../../public/backproof.wasm', import.meta.url)));
  const info = engine.load<{ ok: boolean }>(sampleData().csv);
  expect(info.ok).toBe(true);
});

let s = 7;
const rnd = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = <T,>(a: readonly T[]) => a[Math.floor(rnd() * a.length)];
const operand = (): Operand => {
  const kind = pick(OPERANDS).kind;
  return kind === 'number' ? { kind, value: Math.round((rnd() * 200 - 50) * 100) / 100 } : { kind, len: 1 + Math.floor(rnd() * 250) };
};
const cond = (): Condition => ({ left: operand(), op: pick(OPS).op, right: operand() });
const maybe = (v: number) => (rnd() < 0.5 ? v : null);
const rules = (): Rules => ({
  direction: rnd() < 0.8 ? 'long' : 'short',
  entry: Array.from({ length: 1 + Math.floor(rnd() * 3) }, cond),
  exit: Array.from({ length: Math.floor(rnd() * 3) }, cond),
  stopLoss: maybe(1 + Math.round(rnd() * 20)), takeProfit: maybe(1 + Math.round(rnd() * 50)),
  trailingStop: maybe(1 + Math.round(rnd() * 20)), maxBars: maybe(1 + Math.round(rnd() * 100)),
});

describe('rule builder', () => {
  it('produces code that compiles and runs for 2,000 random rule sets', () => {
    for (let i = 0; i < 2000; i++) {
      const r = rules();
      const code = toCode(r);
      const c = engine.check<{ ok: boolean; error?: { message: string } }>(code);
      expect(c.ok, `${c.error?.message}\n${code}`).toBe(true);
      if (i % 20 === 0) {
        const run = engine.run<{ ok: boolean; error?: { message: string } }>(code, 'capital=10000');
        expect(run.ok, `${run.error?.message}\n${code}`).toBe(true);
      }
      expect(fromCode(code)).toEqual(r);
    }
  });

  it('writes the expected code for the starter rules', () => {
    const code = toCode(DEFAULT_RULES);
    expect(code).toContain('entry long when crossover(close, sma(close, 50))');
    expect(code).toContain('exit long when crossunder(close, sma(close, 50))');
    expect(code).toContain('stop_loss 8%');
    expect(code).toContain('plot sma(close, 50) as "50-bar average"');
    expect(code).toContain('# Buy when price crosses above the 50-bar average.');
    const two = toCode({ ...DEFAULT_RULES, entry: [{ left: { kind: 'rsi', len: 14 }, op: 'crosses_above', right: { kind: 'number', value: 30 } }, { left: { kind: 'close' }, op: 'above', right: { kind: 'sma', len: 200 } }] });
    expect(two).toContain('entry long when crossover(rsi(close, 14), 30) and close > sma(close, 200)');
    expect(two).toContain('# Buy when RSI(14) crosses above 30 and price is above the 200-bar average.');
  });

  it('hands control back to the code editor once the code is edited by hand', () => {
    const code = toCode(DEFAULT_RULES);
    expect(fromCode(code)).toEqual(DEFAULT_RULES);
    expect(fromCode(code.replace('stop_loss 8%', 'stop_loss 9%'))).toBeNull();
    expect(fromCode('entry long when close > 1')).toBeNull();
  });

  it('explains rules a beginner can’t run yet', () => {
    expect(problems({ ...DEFAULT_RULES, entry: [] })[0]).toMatch(/when to buy/);
    expect(problems({ ...DEFAULT_RULES, exit: [], stopLoss: null })[0]).toMatch(/way out/);
    expect(problems({ ...DEFAULT_RULES, entry: [{ left: { kind: 'close' }, op: 'above', right: { kind: 'rsi', len: 14 } }] })[0]).toMatch(/different scales/);
    expect(problems(DEFAULT_RULES)).toEqual([]);
  });

  it('starter rules trade on the sample data', () => {
    const run = engine.run<{ ok: boolean; metrics: { num_trades: number } }>(toCode(DEFAULT_RULES), 'capital=10000');
    expect(run.ok).toBe(true);
    expect(run.metrics.num_trades).toBeGreaterThan(3);
  });
});
