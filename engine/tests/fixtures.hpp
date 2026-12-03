#pragma once

#include <cstdint>
#include <random>

#include "backproof/core.hpp"

namespace tbt {

/// Bars from a list of closes (open = previous close, high/low = max/min of the two).
inline tb::Bars bars_from_closes(const std::vector<double>& closes, int64_t start = 1704067200, int64_t step = 86400) {
    tb::Bars b;
    double prev = closes.empty() ? 0 : closes[0];
    for (std::size_t i = 0; i < closes.size(); ++i) {
        double o = prev, c = closes[i];
        b.push(start + static_cast<int64_t>(i) * step, o, std::max(o, c), std::min(o, c), c, 1000);
        prev = c;
    }
    return b;
}

/// Deterministic geometric random walk.
inline tb::Bars random_bars(std::size_t n, uint32_t seed = 42) {
    std::mt19937 rng(seed);
    std::normal_distribution<double> nd(0.0003, 0.02);
    std::uniform_real_distribution<double> ud(0.0, 0.01);
    tb::Bars b;
    double px = 100;
    for (std::size_t i = 0; i < n; ++i) {
        double o = px;
        double c = o * std::exp(nd(rng));
        double h = std::max(o, c) * (1 + ud(rng));
        double l = std::min(o, c) * (1 - ud(rng));
        b.push(1600000000 + static_cast<int64_t>(i) * 86400, o, h, l, c, 1000 + 10 * static_cast<double>(i % 7));
        px = c;
    }
    return b;
}

}  // namespace tbt
