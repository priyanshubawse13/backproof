// Walk-forward test: tune the params on one stretch of history, trade the winners on the next
// stretch they never saw, then roll both windows forward. Each test window is "live" for the
// settings that were chosen without looking at it.

export interface Fold {
  trainFrom: number; // unix seconds, inclusive
  trainTo: number;
  testFrom: number;
  testTo: number;
  trainBars: number;
  testBars: number;
}

/**
 * Rolling folds over bar timestamps: each training window is twice as long as the test window
 * that follows it, and the test windows tile the last part of the data without overlapping.
 * With k folds over N bars, test windows are N/(k+2) bars and training windows 2N/(k+2).
 */
export function makeFolds(times: ArrayLike<number>, k = 4, minTestBars = 20): Fold[] {
  const n = times.length;
  const testLen = Math.floor(n / (k + 2));
  if (k < 1 || testLen < minTestBars) return [];
  const trainLen = 2 * testLen;
  const offset = n - (trainLen + k * testLen); // leftover bars go to the first training window's past
  const folds: Fold[] = [];
  for (let i = 0; i < k; i++) {
    const tr0 = offset + i * testLen, tr1 = tr0 + trainLen; // [tr0, tr1)
    const te0 = tr1, te1 = te0 + testLen;
    folds.push({ trainFrom: times[tr0], trainTo: times[tr1 - 1], testFrom: times[te0], testTo: times[te1 - 1], trainBars: trainLen, testBars: testLen });
  }
  return folds;
}

export interface FoldResult {
  fold: Fold;
  params: Record<string, number>;
  tuningScore: number;
  testReturn: number;
  holdReturn: number;
  trades: number;
  maxDrawdown: number;
}

export interface WalkForwardSummary {
  folds: number;
  profitable: number;
  beatHold: number;
  combinedReturn: number;
  combinedHold: number;
  /** How many folds chose the most common setting for each param (a stability hint). */
  stableParams: boolean;
  verdict: { tone: 'gain' | 'caution' | 'loss'; text: string };
}

export function summarize(results: FoldResult[]): WalkForwardSummary {
  const n = results.length;
  const profitable = results.filter((r) => r.testReturn > 0).length;
  const beatHold = results.filter((r) => r.testReturn > r.holdReturn).length;
  const combinedReturn = results.reduce((a, r) => a * (1 + r.testReturn), 1) - 1;
  const combinedHold = results.reduce((a, r) => a * (1 + r.holdReturn), 1) - 1;
  const names = Object.keys(results[0]?.params ?? {});
  const stableParams = n > 1 && names.every((name) => {
    const counts = new Map<number, number>();
    for (const r of results) counts.set(r.params[name], (counts.get(r.params[name]) ?? 0) + 1);
    return Math.max(...counts.values()) >= Math.ceil(n / 2);
  });
  let verdict: WalkForwardSummary['verdict'];
  if (combinedReturn <= 0 || profitable <= n / 2 - 0.5) {
    verdict = { tone: 'loss', text: `Traded on periods it was not tuned on, the strategy ${combinedReturn <= 0 ? 'lost money overall' : 'made money in only ' + profitable + ' of ' + n + ' periods'}. The edge you saw is probably curve-fitting.` };
  } else if (combinedReturn < combinedHold || profitable < n) {
    verdict = { tone: 'caution', text: `Out of sample it made money in ${profitable} of ${n} periods${combinedReturn < combinedHold ? ', but less than simply holding' : ''}. There may be an edge, but it is not a strong one.` };
  } else {
    verdict = { tone: 'gain', text: `It made money in every period it was not tuned on and beat holding overall. That is what a real edge looks like, though past results still don't guarantee future ones.` };
  }
  return { folds: n, profitable, beatHold, combinedReturn, combinedHold, stableParams, verdict };
}
