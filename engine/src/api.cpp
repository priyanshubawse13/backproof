#include "tapebench/api.hpp"

#include <algorithm>
#include <cstdlib>
#include <unordered_map>

#include "tapebench/backtest.hpp"
#include "tapebench/json.hpp"
#include "tapebench/lang.hpp"
#include "tapebench/optimizer.hpp"

namespace tb::api {

namespace {

using Options = std::unordered_map<std::string, std::string>;

Options parse_options(std::string_view s) {
    Options o;
    std::size_t start = 0;
    for (std::size_t i = 0; i <= s.size(); ++i) {
        if (i == s.size() || s[i] == ';' || s[i] == '\n' || s[i] == '&') {
            std::string_view kv = s.substr(start, i - start);
            start = i + 1;
            auto eq = kv.find('=');
            if (eq == std::string_view::npos) continue;
            auto trim = [](std::string_view x) {
                while (!x.empty() && x.front() == ' ') x.remove_prefix(1);
                while (!x.empty() && x.back() == ' ') x.remove_suffix(1);
                return std::string(x);
            };
            o[trim(kv.substr(0, eq))] = trim(kv.substr(eq + 1));
        }
    }
    return o;
}

double opt_num(const Options& o, const char* k, double dflt) {
    auto it = o.find(k);
    if (it == o.end() || it->second.empty()) return dflt;
    char* end = nullptr;
    double v = std::strtod(it->second.c_str(), &end);
    return (end && *end == '\0' && std::isfinite(v)) ? v : dflt;
}

std::string opt_str(const Options& o, const char* k, const char* dflt) {
    auto it = o.find(k);
    return it == o.end() ? dflt : it->second;
}

std::string error_json(const Error& e) {
    JsonWriter j;
    j.begin_object().kv("ok", false).key("error").begin_object()
        .kv("message", e.message).kv("line", e.line).kv("col", e.col).end_object().end_object();
    return j.take();
}

// Resolves the [from, to) timestamp filter to bar indices.
void resolve_window(const Bars& b, const Options& o, std::size_t& start, std::size_t& end) {
    start = 0;
    end = b.size();
    double from = opt_num(o, "from", -1), to = opt_num(o, "to", -1);
    if (from >= 0)
        start = static_cast<std::size_t>(std::lower_bound(b.ts.begin(), b.ts.end(), static_cast<int64_t>(from)) - b.ts.begin());
    if (to >= 0)
        end = static_cast<std::size_t>(std::upper_bound(b.ts.begin(), b.ts.end(), static_cast<int64_t>(to)) - b.ts.begin());
    if (end < start) end = start;
}

BacktestConfig make_config(const Bars& b, const Options& o) {
    BacktestConfig c;
    c.initial_capital = std::max(1.0, opt_num(o, "capital", 10000));
    c.fee_bps = std::clamp(opt_num(o, "fee_bps", 10), 0.0, 1000.0);
    c.slippage_bps = std::clamp(opt_num(o, "slippage_bps", 5), 0.0, 1000.0);
    resolve_window(b, o, c.start, c.end);
    return c;
}

ParamValues params_with_overrides(const Program& prog, const Options& o) {
    ParamValues pv = default_params(prog);
    for (const auto& [k, v] : o) {
        if (k.rfind("p.", 0) != 0) continue;
        std::string name = k.substr(2);
        if (!prog.find_param(name)) continue;
        char* end = nullptr;
        double d = std::strtod(v.c_str(), &end);
        if (end && *end == '\0' && std::isfinite(d)) pv[name] = d;
    }
    return pv;
}

void write_metrics(JsonWriter& j, const Metrics& m) {
    j.begin_object()
        .kv("total_return", m.total_return).kv("cagr", m.cagr).kv("sharpe", m.sharpe).kv("sortino", m.sortino)
        .kv("calmar", m.calmar).kv("max_drawdown", m.max_drawdown).kv("max_dd_duration_bars", m.max_dd_duration_bars)
        .kv("volatility", m.volatility).kv("final_equity", m.final_equity).kv("num_trades", m.num_trades)
        .kv("win_rate", m.win_rate).kv("profit_factor", m.profit_factor).kv("expectancy", m.expectancy)
        .kv("avg_win", m.avg_win).kv("avg_loss", m.avg_loss).kv("best_trade", m.best_trade)
        .kv("worst_trade", m.worst_trade).kv("avg_bars_held", m.avg_bars_held).kv("exposure", m.exposure)
        .kv("total_fees", m.total_fees).kv("years", m.years).kv("bars_per_year", m.bars_per_year)
        .end_object();
}

void write_segment(JsonWriter& j, const SegmentStats& s) {
    j.begin_object()
        .kv("total_return", s.total_return).kv("cagr", s.cagr).kv("sharpe", s.sharpe).kv("sortino", s.sortino)
        .kv("calmar", s.calmar).kv("max_drawdown", s.max_drawdown).kv("win_rate", s.win_rate)
        .kv("profit_factor", s.profit_factor).kv("trades", s.trades)
        .end_object();
}

Result<Program> parse_and_check(std::string_view src) {
    auto prog = parse_program(src);
    if (!prog) return prog.error();
    const Program& p = prog.value();
    for (const NodePtr* n : {&p.entry_long, &p.exit_long, &p.entry_short, &p.exit_short})
        if (*n)
            if (auto e = Evaluator::check(**n, p)) return *e;
    for (const auto& pl : p.plots)
        if (auto e = Evaluator::check(*pl.expr, p)) return *e;
    // Dry-run every expression on a tiny synthetic series so errors that need
    // evaluation (non-constant lengths, look-ahead indexes, bad windows) surface
    // while typing instead of only when the backtest runs.
    static const Bars probe = [] {
        Bars b;
        for (int i = 0; i < 4; ++i) b.push(i * 86400, 1, 2, 0.5, 1.5, 10);
        return b;
    }();
    const ParamValues pv = default_params(p);
    SeriesCache cache;
    Evaluator ev(probe, pv, cache);
    for (const NodePtr* n : {&p.entry_long, &p.exit_long, &p.entry_short, &p.exit_short})
        if (*n)
            if (auto r = ev.eval(**n); !r) return r.error();
    for (const auto& pl : p.plots)
        if (auto r = ev.eval(*pl.expr); !r) return r.error();
    return prog;
}

}  // namespace

std::string load(Session& s, std::string_view csv) {
    CsvInfo info;
    auto r = parse_csv(csv, &info);
    if (!r) return error_json(r.error());
    s.bars = std::move(r).value();
    s.info = info;
    JsonWriter j;
    j.begin_object().kv("ok", true).kv("bars", s.bars.size())
        .kv("first", static_cast<long long>(s.bars.ts.front())).kv("last", static_cast<long long>(s.bars.ts.back()))
        .kv("rows_read", info.rows_read).kv("rows_dropped", info.rows_dropped).kv("duplicates", info.duplicates)
        .kv("has_volume", info.had_volume).end_object();
    return j.take();
}

std::string check(std::string_view strategy) {
    auto prog = parse_and_check(strategy);
    if (!prog) return error_json(prog.error());
    const Program& p = prog.value();
    JsonWriter j;
    j.begin_object().kv("ok", true).key("params").begin_array();
    std::size_t combos = 1;
    bool any_range = false;
    for (const auto& prm : p.params) {
        j.begin_object().kv("name", prm.name).kv("value", prm.value).kv("has_range", prm.has_range);
        if (prm.has_range) {
            j.kv("lo", prm.lo).kv("hi", prm.hi).kv("step", prm.step);
            auto steps = static_cast<std::size_t>(std::floor((prm.hi - prm.lo) / prm.step + 1e-9)) + 1;
            combos = static_cast<double>(combos) > 1e12 / static_cast<double>(steps) ? static_cast<std::size_t>(1e12) : combos * steps;
            any_range = true;
        }
        j.end_object();
    }
    j.end_array().kv("combos", any_range ? combos : 0).kv("shorts", p.entry_short != nullptr)
        .kv("plots", p.plots.size()).end_object();
    return j.take();
}

std::string run(const Session& s, std::string_view strategy, std::string_view options) {
    if (s.bars.empty()) return error_json(make_error("No data loaded"));
    auto prog_r = parse_and_check(strategy);
    if (!prog_r) return error_json(prog_r.error());
    const Program& prog = prog_r.value();
    const Options o = parse_options(options);
    const BacktestConfig cfg = make_config(s.bars, o);
    if (cfg.end <= cfg.start + 1) return error_json(make_error("The selected date range contains fewer than 2 bars"));

    ParamValues pv = params_with_overrides(prog, o);
    SeriesCache cache;
    auto sig = compute_signals(prog, s.bars, pv, cache);
    if (!sig) return error_json(sig.error());
    BacktestResult r = simulate(prog, s.bars, sig.value(), cfg, true);

    // Plot overlays.
    Evaluator ev(s.bars, pv, cache);
    std::vector<std::pair<std::string, SeriesPtr>> plots;
    for (const auto& pl : prog.plots) {
        auto v = ev.eval(*pl.expr);
        if (!v) return error_json(v.error());
        plots.emplace_back(pl.label, v.value());
    }

    const std::size_t n = r.equity.size();
    const auto max_points = static_cast<std::size_t>(std::clamp(opt_num(o, "max_points", 4000), 100.0, 200000.0));
    const std::size_t stride = std::max<std::size_t>(1, (n + max_points - 1) / max_points);

    JsonWriter j;
    j.begin_object().kv("ok", true);
    j.key("params").begin_object();
    for (const auto& p : prog.params) j.kv(p.name, pv[p.name]);
    j.end_object();
    j.kv("start", static_cast<long long>(s.bars.ts[r.start])).kv("end", static_cast<long long>(s.bars.ts[r.end - 1]));
    j.kv("bars", n).kv("stride", stride);
    j.key("metrics"); write_metrics(j, r.metrics);
    j.key("benchmark"); write_metrics(j, r.benchmark);

    // Down-sampled curves. The last point is always included.
    auto emit_indices = [&](auto&& fn) {
        for (std::size_t i = 0; i < n; i += stride) fn(i);
        if ((n - 1) % stride != 0) fn(n - 1);
    };
    j.key("curve").begin_object();
    j.key("t").begin_array();
    emit_indices([&](std::size_t i) { j.value(static_cast<long long>(s.bars.ts[r.start + i])); });
    j.end_array().key("equity").begin_array();
    emit_indices([&](std::size_t i) { j.value(r.equity[i], 8); });
    j.end_array().key("benchmark").begin_array();
    emit_indices([&](std::size_t i) { j.value(cfg.initial_capital * s.bars.close[r.start + i] / s.bars.close[r.start], 8); });
    j.end_array().key("drawdown").begin_array();
    {
        // Running peak must be tracked on every bar, not only the sampled ones.
        std::vector<double> dd(n);
        double peak = cfg.initial_capital;
        for (std::size_t i = 0; i < n; ++i) {
            peak = std::max(peak, r.equity[i]);
            dd[i] = r.equity[i] / peak - 1.0;
        }
        // Keep the worst drawdown in each stride bucket so deep troughs aren't skipped.
        emit_indices([&](std::size_t i) {
            double worst = dd[i];
            for (std::size_t k = i; k < std::min(n, i + stride); ++k) worst = std::min(worst, dd[k]);
            j.value(worst, 6);
        });
    }
    j.end_array().end_object();

    j.key("plots").begin_array();
    for (const auto& [label, series] : plots) {
        j.begin_object().kv("label", label).key("values").begin_array();
        // Overlays are drawn on the full-resolution price chart, so emit every bar in the window.
        for (std::size_t i = r.start; i < r.end; ++i) j.value((*series)[i], 8);
        j.end_array().end_object();
    }
    j.end_array();

    j.key("trades").begin_array();
    const std::size_t max_trades = 10000;
    for (std::size_t k = 0; k < r.trades.size() && k < max_trades; ++k) {
        const Trade& t = r.trades[k];
        j.begin_object().kv("side", t.side > 0 ? "long" : "short")
            .kv("entry_t", static_cast<long long>(s.bars.ts[t.entry_bar])).kv("entry_px", t.entry_price)
            .kv("exit_t", static_cast<long long>(s.bars.ts[t.exit_bar])).kv("exit_px", t.exit_price)
            .kv("qty", t.qty).kv("pnl", t.pnl).kv("ret", t.ret).kv("fees", t.fees)
            .kv("bars", t.exit_bar - t.entry_bar + 1).kv("reason", to_string(t.reason)).kv("open", t.open)
            .end_object();
    }
    j.end_array().kv("trades_truncated", r.trades.size() > max_trades);

    j.key("monthly").begin_array();
    for (const auto& m : r.monthly) j.begin_array().value(m.year).value(m.month).value(m.ret, 8).end_array();
    j.end_array();

    j.key("warnings").begin_array();
    for (const auto& w : r.warnings) j.value(w);
    j.end_array();
    j.kv("cache_entries", cache.size());
    j.end_object();
    return j.take();
}

std::string sweep(const Session& s, std::string_view strategy, std::string_view options, unsigned threads) {
    if (s.bars.empty()) return error_json(make_error("No data loaded"));
    auto prog_r = parse_and_check(strategy);
    if (!prog_r) return error_json(prog_r.error());
    const Program& prog = prog_r.value();
    const Options o = parse_options(options);

    SweepConfig cfg;
    cfg.backtest = make_config(s.bars, o);
    cfg.train_frac = opt_num(o, "train", 1.0);
    cfg.begin = static_cast<std::size_t>(std::max(0.0, opt_num(o, "begin", 0)));
    cfg.end = static_cast<std::size_t>(std::max(0.0, opt_num(o, "end", 1e15)));
    cfg.threads = threads;
    const std::string objective = opt_str(o, "objective", "sharpe");

    auto r = tb::sweep(prog, s.bars, cfg);
    if (!r) return error_json(r.error());
    SweepResult& res = r.value();

    // Rank this slice by the in-sample objective (callers merging slices re-rank).
    std::sort(res.rows.begin(), res.rows.end(), [&](const SweepRow& a, const SweepRow& b) {
        return objective_value(a.in_sample, objective) > objective_value(b.in_sample, objective);
    });

    JsonWriter j;
    j.begin_object().kv("ok", true).kv("combos", res.grid.combos).kv("objective", objective)
        .kv("split_t", static_cast<long long>(s.bars.ts[std::min(res.split_bar, s.bars.size() - 1)]))
        .kv("cache_hits", res.cache_hits).kv("cache_misses", res.cache_misses);
    j.key("names").begin_array();
    for (const auto& n : res.grid.names) j.value(n);
    j.end_array();
    j.key("rows").begin_array();
    for (const auto& row : res.rows) {
        j.begin_object().kv("i", row.index).key("v").begin_array();
        for (double v : row.values) j.value(v);
        j.end_array().key("is");
        write_segment(j, row.in_sample);
        if (row.has_oos) { j.key("oos"); write_segment(j, row.out_sample); }
        j.end_object();
    }
    j.end_array().end_object();
    return j.take();
}

}  // namespace tb::api
