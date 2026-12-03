// Vectorised technical indicators. Every function is causal (output[i] only
// depends on inputs[0..i]) and O(n); warm-up periods are NaN.
#pragma once

#include "backproof/core.hpp"

namespace tb::ind {

Series shift(const Series& x, int k);                 // x[i-k]
Series sma(const Series& x, int n);
Series ema(const Series& x, int n);
Series rma(const Series& x, int n);                   // Wilder's smoothing
Series wma(const Series& x, int n);
Series sum(const Series& x, int n);
Series stdev(const Series& x, int n);                 // population std-dev
Series highest(const Series& x, int n);               // monotonic-deque, O(n) total
Series lowest(const Series& x, int n);
Series rsi(const Series& x, int n);
Series roc(const Series& x, int n);                   // percent
Series change(const Series& x, int n);
Series zscore(const Series& x, int n);
Series vwma(const Series& x, const Series& vol, int n);
Series true_range(const Bars& b);
Series atr(const Bars& b, int n);
Series stoch_k(const Bars& b, int n);
Series adx(const Bars& b, int n);
Series plus_di(const Bars& b, int n);
Series minus_di(const Bars& b, int n);
Series obv(const Bars& b);
Series crossover(const Series& a, const Series& b);
Series crossunder(const Series& a, const Series& b);
Series rising(const Series& x, int n);
Series falling(const Series& x, int n);
Series bars_since(const Series& cond);

}  // namespace tb::ind
