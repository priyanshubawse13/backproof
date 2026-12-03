import { describe, expect, it } from 'vitest';
import { BASKETS, parseTickers, summarizeMarkets, type MarketRow } from './baskets';

describe('parseTickers', () => {
  it('splits on commas and spaces, upper-cases and removes duplicates', () => {
    expect(parseTickers('aapl, tcs.ns  ^nsei;AAPL\nbtc-usd')).toEqual({ symbols: ['AAPL', 'TCS.NS', '^NSEI', 'BTC-USD'], invalid: [] });
  });
  it('reports junk and caps the list at 15', () => {
    const many = Array.from({ length: 20 }, (_, i) => `T${i}`).join(' ');
    const r = parseTickers(`${many} <script> a$b`);
    expect(r.symbols).toHaveLength(15);
    expect(r.invalid).toEqual(['<script>', 'a$b']);
  });
  it('every basket ticker parses as valid', () => {
    for (const b of BASKETS) expect(parseTickers(b.symbols.join(',')).symbols).toEqual(b.symbols);
  });
});

describe('summarizeMarkets', () => {
  const row = (symbol: string, totalReturn: number, holdReturn: number, cagr: number, trades = 5): MarketRow =>
    ({ symbol, ok: true, totalReturn, holdReturn, cagr, maxDrawdown: 0.2, trades, years: 10 });

  it('counts wins, failures and markets with no trades, and takes the median yearly return', () => {
    const s = summarizeMarkets([
      row('A', 0.5, 0.1, 0.04), row('B', -0.1, 0.2, -0.01), row('C', 0.3, 0.1, 0.03), row('D', 0.2, 0.5, 0.02),
      row('E', 0, 0, 0, 0), { symbol: 'F', ok: false, error: 'not found' },
    ]);
    expect(s).toMatchObject({ tested: 4, failed: 1, noTrades: 1, profitable: 3, beatHold: 2, tone: 'gain' });
    expect(s.medianCagr).toBeCloseTo(0.025, 10);
  });
  it("doesn't call it a win when buying and holding did better almost everywhere", () => {
    const s = summarizeMarkets([row('A', 1, 2, 0.1), row('B', 1, 2, 0.1), row('C', 1, 0.5, 0.1), row('D', 1, 3, 0.1)]);
    expect(s.tone).toBe('caution');
    expect(s.text).toMatch(/buying and holding did better on 3 of them/);
    expect(summarizeMarkets([row('A', 1, 2, 0.1), row('B', 1, 2, 0.1), row('C', 1, 3, 0.1)]).text).toMatch(/did better on all of them/);
  });
  it('calls it mixed at 50-69% and luck below that', () => {
    expect(summarizeMarkets([row('A', 1, 0, 0.1), row('B', -1, 0, -0.1)]).tone).toBe('caution');
    expect(summarizeMarkets([row('A', 1, 0, 0.1), row('B', -1, 0, -0.1), row('C', -1, 0, -0.1)]).tone).toBe('loss');
  });
  it('handles nothing usable', () => {
    const s = summarizeMarkets([{ symbol: 'X', ok: false, error: 'x' }]);
    expect(s.tested).toBe(0);
    expect(s.tone).toBe('loss');
    expect(Number.isNaN(s.medianCagr)).toBe(true);
  });
});
