import { describe, expect, it } from 'vitest';
import { makeFolds, summarize, type FoldResult } from './walkforward';

const times = (n: number) => Array.from({ length: n }, (_, i) => 1000 + i * 86400);

describe('walk-forward folds', () => {
  it('tiles the data: no overlap, test windows back to back, train = 2 × test', () => {
    for (const n of [120, 121, 600, 1234, 5000]) {
      for (const k of [2, 3, 4, 5]) {
        const t = times(n);
        const f = makeFolds(t, k, 5);
        expect(f.length).toBe(k);
        const idx = (x: number) => t.indexOf(x);
        for (let i = 0; i < k; i++) {
          expect(f[i].trainBars).toBe(2 * f[i].testBars);
          expect(idx(f[i].trainTo) - idx(f[i].trainFrom) + 1).toBe(f[i].trainBars);
          expect(idx(f[i].testTo) - idx(f[i].testFrom) + 1).toBe(f[i].testBars);
          expect(idx(f[i].testFrom)).toBe(idx(f[i].trainTo) + 1); // test starts right after training
          if (i > 0) expect(idx(f[i].testFrom)).toBe(idx(f[i - 1].testTo) + 1);
        }
        expect(idx(f[k - 1].testTo)).toBe(n - 1); // ends on the last bar
      }
    }
  });
  it('refuses when windows would be too short', () => {
    expect(makeFolds(times(100), 4, 20)).toEqual([]);
  });
});

const r = (testReturn: number, holdReturn: number, fast = 10): FoldResult => ({
  fold: { trainFrom: 0, trainTo: 0, testFrom: 0, testTo: 0, trainBars: 2, testBars: 1 }, params: { fast }, tuningScore: 1, testReturn, holdReturn, trades: 3, maxDrawdown: 0.1,
});

describe('walk-forward summary', () => {
  it('compounds the test windows', () => {
    const s = summarize([r(0.1, 0.05), r(-0.05, 0.02), r(0.2, 0.1)]);
    expect(s.combinedReturn).toBeCloseTo(1.1 * 0.95 * 1.2 - 1, 12);
    expect(s.combinedHold).toBeCloseTo(1.05 * 1.02 * 1.1 - 1, 12);
    expect(s.profitable).toBe(2);
    expect(s.beatHold).toBe(2);
    expect(s.verdict.tone).toBe('caution');
  });
  it('calls a strong and a failed result for what they are', () => {
    expect(summarize([r(0.1, 0.01), r(0.1, 0.02), r(0.1, 0.03)]).verdict.tone).toBe('gain');
    expect(summarize([r(-0.1, 0.1), r(0.02, 0.1), r(-0.05, 0.1)]).verdict.tone).toBe('loss');
  });
  it('flags unstable parameter choices', () => {
    expect(summarize([r(0.1, 0, 10), r(0.1, 0, 10), r(0.1, 0, 30)]).stableParams).toBe(true);
    expect(summarize([r(0.1, 0, 10), r(0.1, 0, 20), r(0.1, 0, 30), r(0.1, 0, 40)]).stableParams).toBe(false);
  });
});
