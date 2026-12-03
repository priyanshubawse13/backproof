// backproof — command-line front end to the backtesting engine.
//
//   backproof run    <data.csv> <strategy.bp> [--opt "fee_bps=10;capital=10000"] [--json]
//   backproof sweep  <data.csv> <strategy.bp> [--opt "train=0.7;objective=sharpe"] [--threads N] [--top K] [--json]
//   backproof check  <strategy.bp>
#include <algorithm>
#include <chrono>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <iostream>
#include <sstream>
#include <string>
#include <thread>

#include "backproof/api.hpp"
#include "backproof/backtest.hpp"
#include "backproof/lang.hpp"
#include "backproof/optimizer.hpp"

namespace {

bool read_file(const std::string& path, std::string& out) {
    std::ifstream f(path, std::ios::binary);
    if (!f) return false;
    std::ostringstream ss;
    ss << f.rdbuf();
    out = ss.str();
    return true;
}

int usage() {
    std::fprintf(stderr,
                 "usage:\n"
                 "  backproof run   <data.csv> <strategy.bp> [--opt \"k=v;...\"] [--json]\n"
                 "  backproof sweep <data.csv> <strategy.bp> [--opt \"train=0.7;objective=sharpe\"] [--threads N] [--top K] [--json]\n"
                 "  backproof check <strategy.bp>\n");
    return 2;
}

void print_metric(const char* name, double strat, double bench, bool pct) {
    if (pct) std::printf("  %-18s %12.2f%% %12.2f%%\n", name, strat * 100, bench * 100);
    else std::printf("  %-18s %13.3f %13.3f\n", name, strat, bench);
}

std::string fmt_date(int64_t t) {
    int64_t y; unsigned m, d;
    tb::civil_from_days(t / 86400, y, m, d);
    char buf[16];
    std::snprintf(buf, sizeof buf, "%04lld-%02u-%02u", static_cast<long long>(y), m, d);
    return buf;
}

}  // namespace

int main(int argc, char** argv) {
    if (argc < 3) return usage();
    const std::string cmd = argv[1];
    std::string opt;
    bool json = false;
    unsigned threads = std::max(1u, std::thread::hardware_concurrency());
    std::size_t top = 10;
    std::vector<std::string> pos;
    for (int i = 2; i < argc; ++i) {
        if (!std::strcmp(argv[i], "--opt") && i + 1 < argc) opt = argv[++i];
        else if (!std::strcmp(argv[i], "--json")) json = true;
        else if (!std::strcmp(argv[i], "--threads") && i + 1 < argc) threads = static_cast<unsigned>(std::max(1, std::atoi(argv[++i])));
        else if (!std::strcmp(argv[i], "--top") && i + 1 < argc) top = static_cast<std::size_t>(std::max(1, std::atoi(argv[++i])));
        else pos.emplace_back(argv[i]);
    }

    if (cmd == "check") {
        std::string src;
        if (pos.empty() || !read_file(pos[0], src)) { std::fprintf(stderr, "cannot read strategy\n"); return 1; }
        std::cout << tb::api::check(src) << "\n";
        return 0;
    }
    if (pos.size() < 2) return usage();

    std::string csv, src;
    if (!read_file(pos[0], csv)) { std::fprintf(stderr, "cannot read %s\n", pos[0].c_str()); return 1; }
    if (!read_file(pos[1], src)) { std::fprintf(stderr, "cannot read %s\n", pos[1].c_str()); return 1; }

    tb::api::Session session;
    auto t0 = std::chrono::steady_clock::now();
    std::string loaded = tb::api::load(session, csv);
    if (session.bars.empty()) { std::cerr << loaded << "\n"; return 1; }

    if (cmd == "run") {
        if (json) { std::cout << tb::api::run(session, src, opt) << "\n"; return 0; }
        auto prog = tb::parse_program(src);
        if (!prog) {
            std::fprintf(stderr, "strategy error (line %d:%d): %s\n", prog.error().line, prog.error().col, prog.error().message.c_str());
            return 1;
        }
        tb::SeriesCache cache;
        auto pv = tb::default_params(prog.value());
        auto sig = tb::compute_signals(prog.value(), session.bars, pv, cache);
        if (!sig) {
            std::fprintf(stderr, "strategy error (line %d:%d): %s\n", sig.error().line, sig.error().col, sig.error().message.c_str());
            return 1;
        }
        tb::BacktestConfig cfg;
        auto r = tb::simulate(prog.value(), session.bars, sig.value(), cfg, true);
        auto t1 = std::chrono::steady_clock::now();
        const auto& m = r.metrics;
        const auto& b = r.benchmark;
        std::printf("Backproof — %zu bars, %s → %s\n\n", session.bars.size(), fmt_date(session.bars.ts.front()).c_str(),
                    fmt_date(session.bars.ts.back()).c_str());
        std::printf("  %-18s %13s %13s\n", "", "Strategy", "Buy & Hold");
        print_metric("Total return", m.total_return, b.total_return, true);
        print_metric("CAGR", m.cagr, b.cagr, true);
        print_metric("Max drawdown", m.max_drawdown, b.max_drawdown, true);
        print_metric("Sharpe", m.sharpe, b.sharpe, false);
        print_metric("Sortino", m.sortino, b.sortino, false);
        print_metric("Calmar", m.calmar, b.calmar, false);
        std::printf("\n  Trades %zu · win rate %.1f%% · profit factor %.2f · exposure %.1f%%\n", m.num_trades,
                    m.win_rate * 100, m.profit_factor, m.exposure * 100);
        for (const auto& w : r.warnings) std::printf("  ! %s\n", w.c_str());
        std::printf("\n  completed in %.2f ms\n",
                    std::chrono::duration<double, std::milli>(t1 - t0).count());
        return 0;
    }

    if (cmd == "sweep") {
        if (json) { std::cout << tb::api::sweep(session, src, opt, threads) << "\n"; return 0; }
        auto prog = tb::parse_program(src);
        if (!prog) { std::fprintf(stderr, "strategy error: %s\n", prog.error().message.c_str()); return 1; }
        tb::SweepConfig cfg;
        cfg.threads = threads;
        cfg.train_frac = 0.7;
        if (auto p = opt.find("train="); p != std::string::npos) cfg.train_frac = std::atof(opt.c_str() + p + 6);
        auto r = tb::sweep(prog.value(), session.bars, cfg);
        auto t1 = std::chrono::steady_clock::now();
        if (!r) { std::fprintf(stderr, "sweep error: %s\n", r.error().message.c_str()); return 1; }
        auto& rows = r.value().rows;
        std::sort(rows.begin(), rows.end(), [](const auto& a, const auto& b) { return a.in_sample.sharpe > b.in_sample.sharpe; });
        const double ms = std::chrono::duration<double, std::milli>(t1 - t0).count();
        std::printf("Swept %zu combinations on %u threads in %.1f ms (%.0f backtests/s, cache hit rate %.0f%%)\n\n",
                    r.value().grid.combos, threads, ms, static_cast<double>(r.value().grid.combos) / (ms / 1000.0),
                    100.0 * static_cast<double>(r.value().cache_hits) /
                        std::max<double>(1, static_cast<double>(r.value().cache_hits + r.value().cache_misses)));
        std::printf("  %-28s %10s %10s %10s %10s\n", "params", "IS sharpe", "IS return", "OOS sharpe", "OOS return");
        for (std::size_t k = 0; k < std::min(top, rows.size()); ++k) {
            std::string ps;
            for (std::size_t q = 0; q < rows[k].values.size(); ++q) {
                char buf[64];
                std::snprintf(buf, sizeof buf, "%s%s=%g", q ? " " : "", r.value().grid.names[q].c_str(), rows[k].values[q]);
                ps += buf;
            }
            std::printf("  %-28s %10.2f %9.1f%% %10.2f %9.1f%%\n", ps.c_str(), rows[k].in_sample.sharpe,
                        rows[k].in_sample.total_return * 100, rows[k].out_sample.sharpe, rows[k].out_sample.total_return * 100);
        }
        return 0;
    }
    return usage();
}
