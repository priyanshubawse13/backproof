#include "tapebench/optimizer.hpp"

#include <algorithm>
#include <cmath>
#include <thread>

namespace tb {

ParamValues ParamGrid::at(std::size_t index, const ParamValues& base) const {
    ParamValues pv = base;
    for (std::size_t k = names.size(); k-- > 0;) {
        const auto& vals = values[k];
        pv[names[k]] = vals[index % vals.size()];
        index /= vals.size();
    }
    return pv;
}

Result<ParamGrid> build_grid(const Program& prog, std::size_t max_combos) {
    ParamGrid g;
    for (const auto& p : prog.params) {
        if (!p.has_range) continue;
        std::vector<double> vals;
        const double eps = p.step * 1e-9;
        for (double v = p.lo; v <= p.hi + eps; v += p.step) {
            vals.push_back(std::round(v * 1e9) / 1e9);
            if (vals.size() > 10000) return make_error("Parameter '" + p.name + "' range has too many steps", p.line);
        }
        if (vals.empty()) vals.push_back(p.lo);
        g.combos *= vals.size();
        if (g.combos > max_combos)
            return make_error("Parameter grid has more than " + std::to_string(max_combos) +
                              " combinations — widen the step sizes", p.line);
        g.names.push_back(p.name);
        g.values.push_back(std::move(vals));
    }
    if (g.names.empty()) return make_error("No sweepable params — add a range, e.g. 'param fast = 20 in 5..50 step 5'");
    return g;
}

namespace {

SegmentStats summarize(const std::vector<double>& equity, std::size_t from, std::size_t to,
                       const std::vector<Trade>& all_trades, const Bars& bars, std::size_t bar_offset,
                       double initial) {
    SegmentStats s;
    if (to <= from) return s;
    std::vector<double> seg(equity.begin() + static_cast<std::ptrdiff_t>(from), equity.begin() + static_cast<std::ptrdiff_t>(to));
    std::vector<Trade> trades;
    for (const auto& t : all_trades)
        if (t.entry_bar >= bar_offset + from && t.entry_bar < bar_offset + to) trades.push_back(t);
    Metrics m = compute_metrics(seg, trades, bars, bar_offset + from, initial);
    s.total_return = m.total_return;
    s.cagr = m.cagr;
    s.sharpe = m.sharpe;
    s.sortino = m.sortino;
    s.calmar = m.calmar;
    s.max_drawdown = m.max_drawdown;
    s.win_rate = m.win_rate;
    s.profit_factor = m.profit_factor;
    s.trades = m.num_trades;
    return s;
}

}  // namespace

double objective_value(const SegmentStats& s, const std::string& objective) {
    double v;
    if (objective == "sortino") v = s.sortino;
    else if (objective == "calmar") v = s.calmar;
    else if (objective == "total_return") v = s.total_return;
    else if (objective == "cagr") v = s.cagr;
    else if (objective == "profit_factor") v = std::isfinite(s.profit_factor) ? s.profit_factor : 1e9;
    else v = s.sharpe;
    return std::isfinite(v) ? v : -1e18;
}

Result<SweepResult> sweep(const Program& prog, const Bars& bars, const SweepConfig& cfg) {
    auto g = build_grid(prog);
    if (!g) return g.error();
    SweepResult out;
    out.grid = std::move(g).value();

    const std::size_t begin = std::min(cfg.begin, out.grid.combos);
    const std::size_t end = std::min(cfg.end, out.grid.combos);
    const std::size_t lo = std::min(cfg.backtest.start, bars.size());
    const std::size_t hi = std::min(cfg.backtest.end, bars.size());
    if (hi <= lo + 10) return make_error("Not enough bars in the selected range to optimise");
    const double tf = std::clamp(cfg.train_frac, 0.1, 1.0);
    const std::size_t span = hi - lo;
    const std::size_t split_rel = tf >= 1.0 ? span : static_cast<std::size_t>(static_cast<double>(span) * tf);
    out.split_bar = lo + split_rel;

    const ParamValues base = default_params(prog);
    out.rows.resize(end - begin);

    unsigned threads = std::max(1u, cfg.threads);
    threads = static_cast<unsigned>(std::min<std::size_t>(threads, std::max<std::size_t>(1, end - begin)));

    std::vector<std::optional<Error>> errors(threads);
    std::vector<std::size_t> hits(threads), misses(threads);

    // Each worker owns a contiguous slice of combos and a private cache: no locks
    // on the hot path, and neighbouring combos share most sub-expressions.
    auto work = [&](unsigned tid) {
        SeriesCache cache(2048);
        const std::size_t n = end - begin;
        const std::size_t a = begin + n * tid / threads, b = begin + n * (tid + 1) / threads;
        for (std::size_t c = a; c < b; ++c) {
            ParamValues pv = out.grid.at(c, base);
            auto sig = compute_signals(prog, bars, pv, cache);
            if (!sig) { errors[tid] = sig.error(); return; }
            BacktestResult r = simulate(prog, bars, sig.value(), cfg.backtest, /*want_curve=*/false);
            SweepRow& row = out.rows[c - begin];
            row.index = c;
            for (const auto& name : out.grid.names) row.values.push_back(pv[name]);
            const double initial = cfg.backtest.initial_capital;
            row.in_sample = summarize(r.equity, 0, split_rel, r.trades, bars, lo, initial);
            if (split_rel < span) {
                const double seg_start = split_rel > 0 ? r.equity[split_rel - 1] : initial;
                row.out_sample = summarize(r.equity, split_rel, span, r.trades, bars, lo, seg_start > 0 ? seg_start : initial);
                row.has_oos = true;
            }
        }
        hits[tid] = cache.hits();
        misses[tid] = cache.misses();
    };

#if defined(__wasi__) || defined(__EMSCRIPTEN__)
    threads = 1;
    work(0);
#else
    if (threads == 1) {
        work(0);
    } else {
        std::vector<std::thread> pool;
        pool.reserve(threads);
        for (unsigned t = 0; t < threads; ++t) pool.emplace_back(work, t);
        for (auto& t : pool) t.join();
    }
#endif
    for (unsigned t = 0; t < threads; ++t) {
        if (errors[t]) return *errors[t];
        out.cache_hits += hits[t];
        out.cache_misses += misses[t];
    }
    return out;
}

}  // namespace tb
