# Backproof

**A free, private strategy backtester that runs entirely in your browser.**
Build trading rules from menus or write them in plain language, test them on years of crypto or stock prices in milliseconds,
and find out honestly whether they would have worked. No sign-up and no account. Your strategies and data never leave your device.

**Live:** https://backproof.vercel.app

![Backproof: a Donchian breakout strategy backtested against buy & hold](docs/screenshot.png)

```
param entry_len = 20 in 10..60 step 10
param exit_len  = 10 in 5..30 step 5

entry long when close > highest(high, entry_len)[1]
exit long when close < lowest(low, exit_len)[1]
trailing_stop 12%
```

## Why

Retail traders mostly test ideas in one of two ways: eyeballing charts, or paid platforms that lock
backtesting behind subscriptions and upload your data to their servers. Backproof is a third option.
It's a real event-driven backtesting engine written in C++20 and compiled to WebAssembly, so it runs
locally, for free, at native speed.

## Features

- **No-code rule builder for beginners.** Pick "buy when price crosses above the 50-day average", add a stop-loss, done.
  The menus write real strategy code you can switch to and keep editing, and they warn about rules that can't work
  (no way out, comparing price with RSI). 2,000 random rule sets are compiled and run against the real engine in the tests.
- **Optimizer without code.** In the Optimize tab, tick any length or level from the menus to try a range of values;
  the winners go straight back into the menus. A plain-English line under the headline says what was tested and what
  the rules would be doing as of the last candle.
- **Stress test tab: three checks that try to break a good-looking backtest.**
  - *Bad-luck test (Monte Carlo):* 2,000 reshuffled and resampled versions of your trades give the drawdown you
    should be ready for (1-in-20 and 1-in-100), the spread of outcomes, and the chance of losing money or half the account.
  - *Walk-forward test:* tunes the settings on older data, trades them on the next unseen stretch, and rolls forward 4 times.
    This is what paid platforms charge for; here it runs locally on the parallel optimizer.
  - *Other markets test:* runs the same rules on Indian or US large caps, world indices, major crypto or your own ticker list,
    and reports how many markets it made money on (with a survivorship-bias warning, since those lists are today's winners).
- **Strategy language with a real compiler.** Rules read like English (`entry long when rsi(close, 14) < 30`).
  The editor checks your strategy on every keystroke and points at the exact column of any error.
- **Honest simulation.** Orders fill at the next bar's open, so look-ahead is impossible by construction.
  It models fees and slippage per side, stop-loss / take-profit / trailing stops checked intrabar with gap handling,
  time-based exits, long/short reversals and position sizing.
- **40+ built-in functions and indicators:** SMA/EMA/WMA/RMA/VWMA, RSI, MACD, Bollinger, ATR, ADX/DI, stochastic, OBV, z-score, rolling highs/lows and more.
- **Professional analytics:** total return, CAGR, Sharpe, Sortino, Calmar, max drawdown and its duration,
  win rate, profit factor, expectancy and exposure, all compared with buy & hold, plus a monthly returns heatmap and a full trade log (CSV export).
- **Overfitting guard.** The grid-search optimizer tunes on the first part of the data and re-checks every combination
  on a held-out period, then tells you in plain words whether the edge survived. A 2-D heatmap shows whether you've found
  a robust plateau or a lucky spike.
- **Parallel optimization.** Parameter sweeps are split across a pool of Web Workers (one WASM instance each).
- **Any market:** crypto candles fetched directly by the browser from Coinbase, OKX or Binance.US; stocks, ETFs and
  indices worldwide (Nifty 50, NSE/BSE via `.NS`/`.BO`, US equities) through a small edge relay; or CSV exports from
  Yahoo Finance, NSE/BSE, TradingView, Zerodha or Binance. Delimiter, column names, date format and row order are auto-detected.
- **Shareable links** that store the strategy in the URL fragment, which is never sent to any server.

![Stress test tab: bad-luck test, walk-forward and other markets](docs/screenshot-stress.png)

![Optimizer with in-sample / out-of-sample check](docs/screenshot-optimize.png)

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[React + TypeScript UI<br/>CodeMirror editor, Lightweight Charts]
    subgraph Workers[Web Worker pool]
      W1[WASM engine #1]
      W2[WASM engine #2..N]
    end
    UI -- postMessage --> W1
    UI -- sweep slices --> W2
  end
  Exchanges[(Coinbase / OKX / Binance.US<br/>public APIs)] -- candles over HTTPS --> UI
  Edge[Vercel Edge Function /api/chart<br/>whitelisted, cached] -- daily/weekly/hourly CSV --> UI
  Yahoo[(Yahoo Finance)] --> Edge
  CSV[(Local CSV file)] --> UI
```

```
engine/                     C++20, no dependencies, builds native + wasm32-wasi
  src/csv.cpp               format-sniffing OHLCV loader (BOM, delimiters, 9 date formats, epoch s/ms/µs)
  src/lang.cpp              lexer + Pratt parser → AST (line/column diagnostics)
  src/evaluator.cpp         vectorised AST evaluation with a memoising series cache
  src/indicators.cpp        O(n) causal indicators (monotonic-deque rolling max/min, incremental WMA)
  src/backtest.cpp          event-driven broker simulation + performance metrics
  src/optimizer.cpp         grid search, mixed-radix decoding, IS/OOS split, std::thread pool
  src/api.cpp               JSON-in/JSON-out facade shared by the CLI and the WASM build
  wasm/bindings.cpp         C ABI exports; OHLCV columns exposed zero-copy to JS
  cli/main.cpp              `backproof run|sweep|check`
  tests/                    32 unit tests + an independent reference cross-check
  bench/                    micro-benchmarks
api/chart.ts                Edge function: validated, cached stock-history relay (sees only the ticker)
web/                        Vite + React + TypeScript + Tailwind
  src/engine/               WASM loader, worker protocol, worker-pool client
  e2e/smoke.py              Playwright end-to-end tests against the production build
```

**Key design decisions**

| Decision | Why |
| --- | --- |
| C++ engine compiled to WASM instead of a JS engine or a server | Native-speed loops, zero hosting cost, and user data stays private. The same code runs as a CLI. |
| Built with `-fno-exceptions`, errors returned as `Result<T>` | No exception runtime in WASM (smaller, faster), and failure paths are explicit. |
| Columnar `Bars` storage and whole-series evaluation | Each indicator is one tight, cache-friendly loop instead of per-bar virtual dispatch. |
| Memoised sub-expressions keyed by parameter-substituted canonical text | In a sweep, `sma(close, 20)` is computed once and reused across every value of the other params (60%+ cache hit rate in benchmarks). |
| Each sweep worker owns a private cache | No locks on the hot path. Workers take contiguous combo ranges so neighbours share sub-expressions. |
| Signals on close, fills on next open, stop-first tie-break | Removes look-ahead bias by construction and errs on the side of worse results. |
| Zig's bundled clang + libc++ for the wasm32-wasi build | Reproducible WASM builds from `pip install ziglang`, with no Emscripten toolchain. |

## Accuracy

Backtests that flatter you are worse than useless, so correctness is tested from several angles:

- **32 unit tests** (`engine/tests`) cover hand-computed fills, gap-through stops, stop/target tie-breaks, trailing
  stops, shorts, fee/slippage monotonicity, conservation of equity (final equity = capital + Σ trade P&L),
  CAGR on a known curve, CSV edge cases, parser precedence and error locations.
- **Indicators vs brute force:** every rolling indicator is checked against a naive O(n·k) implementation on random data.
- **Causality test:** appending future bars must never change any past indicator value.
- **Independent reference cross-check:** `engine/tests/reference/crosscheck.py` is a separate Python backtester written
  from the spec alone. On 25 randomised datasets and parameter sets it agrees with the C++ engine on every trade,
  exit reason and price, with final equity within 1e-9.
- **Stress-test maths:** the Monte Carlo replay of the actual trade order reproduces the engine's final equity, and its
  drawdown percentile matches an exact enumeration of every ordering of a small trade set. Walk-forward folds are checked
  to tile the data without overlap.
- **AddressSanitizer + UndefinedBehaviorSanitizer** builds run the whole suite in CI.
- **End-to-end tests** (`web/e2e/smoke.py`) drive the production build in Chrome: rule builder ↔ code,
  Monte Carlo, walk-forward, multi-market runs (stock service mocked), optimizer → apply params, live error reporting, CSV upload, share-link round trip, mobile layout and CSP violations.

## Performance

`engine/build/backproof_bench 1000000` (1M bars, measured on a 2-vCPU cloud VM):

| Operation | Time | Per bar |
| --- | --- | --- |
| `sma(close, 50)` | 2.1 ms | 2.1 ns |
| `ema(close, 50)` | 1.9 ms | 1.9 ns |
| `rsi(close, 14)` | 13 ms | 13 ns |
| `highest(high, 200)` (monotonic deque) | 14 ms | 14 ns |
| Full backtest: compile + signals + simulation + metrics | 66 ms | 66 ns |
| 80-combination sweep, 2 threads | 1.7 s | ≈47M bar-evaluations/s |

In the browser, a 70-combination sweep over 2,500 daily bars finishes in about 40 ms.

## Security and privacy

- No accounts and no database: there's no user data on a server to breach.
- Strategies, uploaded files and results never leave the browser. CSV parsing happens in the WASM sandbox.
- The one server-side piece, `/api/chart`, is a stateless relay for public stock prices. It accepts only a
  regex-validated ticker and an enum interval, uses fixed upstream URLs (no SSRF surface), and is edge-cached.
- Strict Content-Security-Policy: scripts only from the site itself (plus `'wasm-unsafe-eval'` for the engine),
  network access only to the three exchanges' public market-data APIs and the site itself. `frame-ancestors 'none'`, `object-src 'none'`, HSTS,
  `nosniff`, and a locked-down Permissions-Policy. `vite preview` serves the same headers so CSP regressions are caught locally.
- Untrusted input is bounded: 50 MB upload cap, 20k-character strategies, 200k-combination sweep cap,
  window lengths validated, no `eval`, and share links validated before use.
- Analytics are cookieless and record only feature names (for example "backtest_run"), never strategy text or data.

## Running locally

```bash
# Engine: build, test, benchmark (the command-line tool is `backproof`)
cmake -S engine -B engine/build -DCMAKE_BUILD_TYPE=Release
cmake --build engine/build -j
engine/build/backproof_tests
python3 engine/tests/reference/crosscheck.py engine/build/backproof
engine/build/backproof run examples/synthetic_daily.csv examples/golden_cross.bp
engine/build/backproof sweep examples/synthetic_daily.csv examples/golden_cross.bp --opt "train=0.7"

# Web app (needs: pip install ziglang)
cd web
npm ci
npm run wasm        # compiles engine/ to public/backproof.wasm
npm run dev
```

## Strategy language reference

| Statement | Meaning |
| --- | --- |
| `entry long when <condition>` | Buy at the next open when the condition is true |
| `exit long when <condition>` | Sell at the next open |
| `entry short when …` / `exit short when …` | Same for short positions. An opposite entry reverses the position |
| `stop_loss 5%` · `take_profit 15%` · `trailing_stop 10%` | Protective exits, checked intrabar |
| `max_bars 20` | Close the trade after 20 bars |
| `size 50%` | Fraction of equity per position (default 100%) |
| `param name = 20 in 5..50 step 5` | Named constant with an optional optimizer range |
| `plot <expr> as "Label"` | Overlay a line on the price chart |

Expressions support `+ - * /`, comparisons, `and` / `or` / `not`, history indexing (`close[1]`) and the built-in
functions listed in the app's *How it works* panel.

## License

MIT. Backtest results describe the past and are not financial advice.
