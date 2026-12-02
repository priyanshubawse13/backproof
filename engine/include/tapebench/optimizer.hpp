// Grid-search parameter optimisation with an in-sample / out-of-sample split.
#pragma once

#include <string>
#include <vector>

#include "tapebench/backtest.hpp"

namespace tb {

struct ParamGrid {
    std::vector<std::string> names;
    std::vector<std::vector<double>> values;  // per parameter
    std::size_t combos = 1;

    /// Mixed-radix decode of a combination index into parameter values.
    [[nodiscard]] ParamValues at(std::size_t index, const ParamValues& base) const;
};

Result<ParamGrid> build_grid(const Program& prog, std::size_t max_combos = 200000);

struct SegmentStats {
    double total_return = 0, cagr = 0, sharpe = 0, sortino = 0, calmar = 0, max_drawdown = 0;
    double win_rate = 0, profit_factor = 0;
    std::size_t trades = 0;
};

struct SweepRow {
    std::size_t index = 0;
    std::vector<double> values;  // aligned with ParamGrid::names
    SegmentStats in_sample, out_sample;
    bool has_oos = false;
};

struct SweepConfig {
    BacktestConfig backtest;
    double train_frac = 1.0;      // 1.0 = no out-of-sample segment
    std::size_t begin = 0, end = static_cast<std::size_t>(-1);  // combo index range
    unsigned threads = 1;
};

struct SweepResult {
    ParamGrid grid;
    std::vector<SweepRow> rows;   // unsorted, in combo order
    std::size_t split_bar = 0;
    std::size_t cache_hits = 0, cache_misses = 0;
};

Result<SweepResult> sweep(const Program& prog, const Bars& bars, const SweepConfig& cfg);

/// Objective used for ranking: "sharpe", "sortino", "calmar", "total_return", "cagr", "profit_factor".
double objective_value(const SegmentStats& s, const std::string& objective);

}  // namespace tb
