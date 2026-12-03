#include <array>
#include <numeric>
#include <set>

#include "fixtures.hpp"
#include "backproof/api.hpp"
#include "backproof/backtest.hpp"
#include "backproof/optimizer.hpp"
#include "test.hpp"

using namespace tb;

namespace {
BacktestResult run_src(const char* src, const Bars& b, BacktestConfig cfg = {}, ParamValues overrides = {}) {
    auto prog = parse_program(src);
    if (!prog.ok()) { std::fprintf(stderr, "parse: %s\n", prog.error().message.c_str()); std::abort(); }
    static std::vector<Program> keep;  // keep ASTs alive for the duration of the test binary
    keep.push_back(std::move(prog).value());
    const Program& p = keep.back();
    ParamValues pv = default_params(p);
    for (auto& [k, v] : overrides) pv[k] = v;
    SeriesCache cache;
    auto sig = compute_signals(p, b, pv, cache);
    if (!sig.ok()) { std::fprintf(stderr, "eval: %s\n", sig.error().message.c_str()); std::abort(); }
    return simulate(p, b, sig.value(), cfg);
}

BacktestConfig frictionless(double capital = 1000) {
    BacktestConfig c;
    c.initial_capital = capital;
    c.fee_bps = 0;
    c.slippage_bps = 0;
    return c;
}

Bars manual(std::initializer_list<std::array<double, 4>> ohlc) {
    Bars b;
    int64_t t = 1704067200;
    for (const auto& r : ohlc) { b.push(t, r[0], r[1], r[2], r[3], 100); t += 86400; }
    return b;
}
}  // namespace

TEST("backtest: signals fill at the next bar's open (no look-ahead)") {
    Bars b = tbt::bars_from_closes({10, 10, 11, 12, 13, 12, 11});
    auto r = run_src("entry long when close > close[1]\nexit long when close < close[1]\n", b, frictionless());
    REQUIRE(r.trades.size() == 1);
    const Trade& t = r.trades[0];
    CHECK(t.entry_bar == 3);              // signal on bar 2's close → bar 3's open
    CHECK_NEAR(t.entry_price, 11, 1e-12);
    CHECK(t.exit_bar == 6);
    CHECK_NEAR(t.exit_price, 12, 1e-12);
    CHECK_NEAR(t.pnl, 1000.0 / 11.0, 1e-9);
    CHECK_NEAR(r.equity.back(), 1000 + 1000.0 / 11.0, 1e-9);
    CHECK(!t.open);
}

TEST("backtest: stop-loss fills at the open on a gap, at the level otherwise") {
    // Bar1 signals, bar2 fills at 100, bar3 gaps to 90 (below the 5% stop at 95).
    Bars gap = manual({{100, 100, 100, 100}, {100, 101, 99, 101}, {100, 102, 99, 100}, {90, 91, 85, 88}, {88, 89, 87, 88}});
    auto r = run_src("entry long when bar_index == 1\nstop_loss 5%\n", gap, frictionless());
    REQUIRE(!r.trades.empty());
    CHECK(r.trades[0].reason == ExitReason::StopLoss);
    CHECK_NEAR(r.trades[0].exit_price, 90, 1e-12);

    Bars touch = manual({{100, 100, 100, 100}, {100, 101, 99, 101}, {100, 102, 99, 100}, {99, 100, 94, 97}, {97, 98, 96, 97}});
    auto r2 = run_src("entry long when bar_index == 1\nstop_loss 5%\n", touch, frictionless());
    REQUIRE(!r2.trades.empty());
    CHECK_NEAR(r2.trades[0].exit_price, 95, 1e-12);
}

TEST("backtest: stop wins when a bar hits both stop and target") {
    Bars b = manual({{100, 100, 100, 100}, {100, 100, 100, 100}, {100, 100, 100, 100}, {100, 120, 80, 100}});
    auto r = run_src("entry long when bar_index == 1\nstop_loss 10%\ntake_profit 10%\n", b, frictionless());
    REQUIRE(!r.trades.empty());
    CHECK(r.trades[0].reason == ExitReason::StopLoss);
    CHECK_NEAR(r.trades[0].exit_price, 90, 1e-12);
}

TEST("backtest: take-profit and trailing stop") {
    Bars b = manual({{100, 100, 100, 100}, {100, 100, 100, 100}, {100, 104, 99, 103}, {103, 111, 102, 110}, {110, 112, 109, 111}});
    auto r = run_src("entry long when bar_index == 1\ntake_profit 10%\n", b, frictionless());
    REQUIRE(!r.trades.empty());
    CHECK(r.trades[0].reason == ExitReason::TakeProfit);
    CHECK_NEAR(r.trades[0].exit_price, 110, 1e-9);

    // Peak high 120 on bar 3 → 5% trail = 114; bar 4 trades down through it.
    Bars t = manual({{100, 100, 100, 100}, {100, 100, 100, 100}, {100, 110, 99, 109}, {109, 120, 108, 119}, {118, 118, 110, 111}});
    auto r2 = run_src("entry long when bar_index == 1\ntrailing_stop 5%\n", t, frictionless());
    REQUIRE(!r2.trades.empty());
    CHECK(r2.trades[0].reason == ExitReason::TrailingStop);
    CHECK_NEAR(r2.trades[0].exit_price, 114, 1e-9);
}

TEST("backtest: short trades profit when price falls") {
    Bars b = tbt::bars_from_closes({100, 100, 90, 80, 70, 70});
    auto r = run_src("entry short when close < close[1]\nexit short when bar_index == 3\n", b, frictionless());
    REQUIRE(!r.trades.empty());
    const Trade& t = r.trades[0];
    CHECK(t.side == -1);
    CHECK_NEAR(t.entry_price, 90, 1e-12);
    CHECK_NEAR(t.exit_price, 80, 1e-12);  // exit signal on bar 3 fills at bar 4 open
    CHECK(t.pnl > 0);
}

TEST("backtest: equity is conserved — final equity equals capital plus trade P&L") {
    Bars b = tbt::random_bars(1500, 99);
    BacktestConfig cfg;  // with fees and slippage
    auto r = run_src(
        "entry long when crossover(ema(close, 10), ema(close, 30))\n"
        "entry short when crossunder(ema(close, 10), ema(close, 30))\n"
        "stop_loss 8%\n",
        b, cfg);
    REQUIRE(r.trades.size() > 10);
    double pnl = 0;
    for (const auto& t : r.trades) pnl += t.pnl;
    // Open trades are marked without exit fees, matching mark-to-market equity.
    CHECK_NEAR(r.equity.back(), cfg.initial_capital + pnl, 1e-6);
    CHECK(r.metrics.total_fees > 0);
}

TEST("backtest: fees and slippage strictly reduce returns") {
    Bars b = tbt::random_bars(800, 5);
    const char* src = "entry long when rsi(close, 14) < 40\nexit long when rsi(close, 14) > 60\n";
    auto free_r = run_src(src, b, frictionless(10000));
    BacktestConfig costly = frictionless(10000);
    costly.fee_bps = 20;
    costly.slippage_bps = 10;
    auto cost_r = run_src(src, b, costly);
    REQUIRE(free_r.trades.size() == cost_r.trades.size());
    CHECK(cost_r.metrics.final_equity < free_r.metrics.final_equity);
}

TEST("backtest: metrics sanity on buy & hold") {
    // Doubling over exactly one year with a straight line.
    std::vector<double> closes;
    for (int i = 0; i <= 365; ++i) closes.push_back(100.0 * std::pow(2.0, i / 365.0));
    Bars b = tbt::bars_from_closes(closes);
    auto r = run_src("entry long when bar_index == 0\n", b, frictionless(1000));
    // Benchmark: exactly 100% return over ~1 year, zero drawdown.
    CHECK_NEAR(r.benchmark.total_return, 1.0, 1e-9);
    CHECK_NEAR(r.benchmark.cagr, std::pow(2.0, 365.25 / 365.0) - 1.0, 1e-6);
    CHECK_NEAR(r.benchmark.max_drawdown, 0, 1e-12);
    CHECK(r.trades.size() == 1 && r.trades[0].open);
    CHECK(!r.monthly.empty());
}

TEST("optimizer: grid decode covers every combination exactly once") {
    auto prog = parse_program("param a = 1 in 1..3\nparam b = 10 in 10..40 step 10\nentry long when close > a\n");
    REQUIRE(prog.ok());
    auto g = build_grid(prog.value());
    REQUIRE(g.ok());
    CHECK(g.value().combos == 12);
    std::set<std::pair<double, double>> seen;
    for (std::size_t i = 0; i < 12; ++i) {
        auto pv = g.value().at(i, {});
        seen.insert({pv["a"], pv["b"]});
    }
    CHECK(seen.size() == 12);
}

TEST("optimizer: sweep rows match standalone backtests, multi-threaded") {
    Bars b = tbt::random_bars(1200, 21);
    const char* src = "param f = 5 in 5..20 step 5\nparam s = 30 in 30..60 step 10\n"
                      "entry long when crossover(sma(close, f), sma(close, s))\nexit long when crossunder(sma(close, f), sma(close, s))\n";
    auto prog = parse_program(src);
    REQUIRE(prog.ok());
    SweepConfig cfg;
    cfg.threads = 4;
    cfg.train_frac = 1.0;
    auto r = sweep(prog.value(), b, cfg);
    REQUIRE(r.ok());
    CHECK(r.value().rows.size() == 16);
    CHECK(r.value().cache_hits > 0);
    for (const auto& row : r.value().rows) {
        auto single = run_src(src, b, BacktestConfig{}, {{"f", row.values[0]}, {"s", row.values[1]}});
        CHECK_NEAR(row.in_sample.total_return, single.metrics.total_return, 1e-9);
        CHECK(row.in_sample.trades == single.metrics.num_trades);
    }
}

TEST("api: run and sweep emit well-formed JSON") {
    Bars b = tbt::random_bars(300, 2);
    std::string csv = "time,open,high,low,close,volume\n";
    for (std::size_t i = 0; i < b.size(); ++i)
        csv += std::to_string(b.ts[i]) + "," + std::to_string(b.open[i]) + "," + std::to_string(b.high[i]) + "," +
               std::to_string(b.low[i]) + "," + std::to_string(b.close[i]) + "," + std::to_string(b.volume[i]) + "\n";
    api::Session s;
    std::string loaded = api::load(s, csv);
    CHECK(loaded.find("\"ok\":true") != std::string::npos);
    std::string run = api::run(s, "param n = 10 in 5..20 step 5\nentry long when close > sma(close, n)\nexit long when close < sma(close, n)\nplot sma(close, n)\n", "fee_bps=5;p.n=15");
    CHECK(run.find("\"ok\":true") != std::string::npos);
    CHECK(run.find("\"n\":15") != std::string::npos);
    CHECK(run.find("\"plots\":[{\"label\":\"sma(close, n)\"") != std::string::npos);
    std::string bad = api::run(s, "entry long when close >\n", "");
    CHECK(bad.find("\"ok\":false") != std::string::npos);
    std::string sw = api::sweep(s, "param n = 10 in 5..20 step 5\nentry long when close > sma(close, n)\n", "train=0.7");
    CHECK(sw.find("\"combos\":4") != std::string::npos);
    CHECK(sw.find("\"oos\"") != std::string::npos);
}

TEST("api: check catches evaluation-time errors while typing") {
    std::string r = api::check("entry long when close > close[-1]\n");
    CHECK(r.find("\"ok\":false") != std::string::npos);
    CHECK(r.find("future") != std::string::npos);
    std::string r2 = api::check("entry long when sma(close, close) > 1\n");
    CHECK(r2.find("\"ok\":false") != std::string::npos);
    std::string r3 = api::check("param n = 5\nentry long when sma(close, n) > 1\nplot ema(close, n)\n");
    CHECK(r3.find("\"ok\":true") != std::string::npos);
}
