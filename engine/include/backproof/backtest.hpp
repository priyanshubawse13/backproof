// Event-driven portfolio simulation and performance analytics.
//
// Execution model (designed to make look-ahead bias impossible):
//   * Rules are evaluated on the CLOSE of bar t.
//   * Resulting market orders fill at the OPEN of bar t+1, adjusted for slippage.
//   * Stop-loss / take-profit / trailing stops are checked intrabar against the
//     high/low of each bar after entry. Gaps through a stop fill at the open.
//     If a bar touches both the stop and the target, the stop is assumed to
//     have filled first (the conservative choice).
#pragma once

#include <string>
#include <vector>

#include "backproof/core.hpp"
#include "backproof/evaluator.hpp"
#include "backproof/lang.hpp"

namespace tb {

struct BacktestConfig {
    double initial_capital = 10000.0;
    double fee_bps = 10.0;        // per side, on notional (10 bps = 0.10%)
    double slippage_bps = 5.0;    // adverse price adjustment per fill
    std::size_t start = 0;        // simulate bars in [start, end)
    std::size_t end = static_cast<std::size_t>(-1);
};

enum class ExitReason { Signal, StopLoss, TakeProfit, TrailingStop, MaxBars, Reverse, EndOfData };
const char* to_string(ExitReason r);

struct Trade {
    int side = 1;  // +1 long, -1 short
    std::size_t entry_bar = 0, exit_bar = 0;
    double entry_price = 0, exit_price = 0;
    double qty = 0;
    double pnl = 0;          // net of fees
    double ret = 0;          // pnl / entry notional
    double fees = 0;
    ExitReason reason = ExitReason::Signal;
    bool open = false;       // still open at end of data (marked to last close)
};

struct Metrics {
    double total_return = 0, cagr = 0, sharpe = 0, sortino = 0, calmar = 0;
    double max_drawdown = 0;              // negative fraction, e.g. -0.23
    std::size_t max_dd_duration_bars = 0;
    double volatility = 0;                // annualised
    double final_equity = 0;
    std::size_t num_trades = 0;
    double win_rate = 0, profit_factor = 0, expectancy = 0;
    double avg_win = 0, avg_loss = 0, best_trade = 0, worst_trade = 0;
    double avg_bars_held = 0, exposure = 0, total_fees = 0;
    double years = 0, bars_per_year = 0;
};

struct MonthlyReturn { int year; int month; double ret; };

struct BacktestResult {
    std::vector<double> equity;   // per bar in [start, end)
    std::vector<Trade> trades;
    Metrics metrics;
    Metrics benchmark;            // buy & hold over the same window (no fees)
    std::vector<MonthlyReturn> monthly;
    std::size_t start = 0, end = 0;
    std::vector<std::string> warnings;
};

/// Pre-evaluated rule signals, so sweeps can reuse indicator work.
struct Signals {
    SeriesPtr entry_long, exit_long, entry_short, exit_short;
};

Result<Signals> compute_signals(const Program& prog, const Bars& bars, const ParamValues& params, SeriesCache& cache);

BacktestResult simulate(const Program& prog, const Bars& bars, const Signals& sig, const BacktestConfig& cfg,
                        bool want_curve = true);

/// Annualisation helper: bars per year inferred from the data's time span.
double infer_bars_per_year(const Bars& bars, std::size_t start, std::size_t end);

Metrics compute_metrics(const std::vector<double>& equity, const std::vector<Trade>& trades, const Bars& bars,
                        std::size_t start, double initial_capital);

/// Resolves parameter defaults from the program.
ParamValues default_params(const Program& prog);

}  // namespace tb
