#include <algorithm>
#include <random>

#include "fixtures.hpp"
#include "backproof/evaluator.hpp"
#include "backproof/indicators.hpp"
#include "test.hpp"

using namespace tb;

namespace {
Series random_series(std::size_t n, uint32_t seed) {
    std::mt19937 rng(seed);
    std::normal_distribution<double> nd(0, 1);
    Series s(n);
    double x = 50;
    for (auto& v : s) { x += nd(rng); v = x; }
    return s;
}
}  // namespace

TEST("indicators: sma matches definition") {
    Series x = {1, 2, 3, 4, 5, 6};
    Series s = ind::sma(x, 3);
    CHECK(std::isnan(s[0]) && std::isnan(s[1]));
    CHECK_NEAR(s[2], 2, 1e-12);
    CHECK_NEAR(s[5], 5, 1e-12);
}

TEST("indicators: rolling functions match brute force") {
    Series x = random_series(3000, 7);
    for (int n : {1, 2, 5, 17, 64}) {
        Series hi = ind::highest(x, n), lo = ind::lowest(x, n), sm = ind::sma(x, n), wm = ind::wma(x, n),
               sd = ind::stdev(x, n);
        for (std::size_t i = static_cast<std::size_t>(n) - 1; i < x.size(); i += 13) {
            double bh = -1e300, bl = 1e300, sum = 0, wsum = 0, sq = 0;
            for (int k = 0; k < n; ++k) {
                double v = x[i - static_cast<std::size_t>(k)];
                bh = std::max(bh, v); bl = std::min(bl, v); sum += v; wsum += (n - k) * v;
            }
            double mean = sum / n;
            for (int k = 0; k < n; ++k) sq += (x[i - static_cast<std::size_t>(k)] - mean) * (x[i - static_cast<std::size_t>(k)] - mean);
            CHECK_NEAR(hi[i], bh, 1e-12);
            CHECK_NEAR(lo[i], bl, 1e-12);
            CHECK_NEAR(sm[i], mean, 1e-9);
            CHECK_NEAR(wm[i], wsum / (n * (n + 1) / 2.0), 1e-7);
            CHECK_NEAR(sd[i], std::sqrt(sq / n), 1e-7);
        }
    }
}

TEST("indicators: ema seeds with sma then smooths") {
    Series x = {2, 4, 6, 8, 10};
    Series e = ind::ema(x, 3);
    CHECK(std::isnan(e[1]));
    CHECK_NEAR(e[2], 4, 1e-12);                 // SMA seed
    CHECK_NEAR(e[3], 0.5 * 8 + 0.5 * 4, 1e-12); // alpha = 2/(3+1)
}

TEST("indicators: rsi is bounded and saturates") {
    Series up(50), down(50);
    for (int i = 0; i < 50; ++i) { up[static_cast<std::size_t>(i)] = i; down[static_cast<std::size_t>(i)] = 100 - i; }
    CHECK_NEAR(ind::rsi(up, 14).back(), 100, 1e-9);
    CHECK_NEAR(ind::rsi(down, 14).back(), 0, 1e-9);
    Series r = ind::rsi(random_series(2000, 3), 14);
    for (double v : r) CHECK(std::isnan(v) || (v >= 0 && v <= 100));
    // Wilder RSI warm-up: first value at index n.
    CHECK(std::isnan(r[13]) && !std::isnan(r[14]));
}

TEST("indicators: crossover fires once per cross") {
    Series a = {1, 2, 3, 2, 1, 2, 3};
    Series b = {2, 2, 2, 2, 2, 2, 2};
    Series co = ind::crossover(a, b), cu = ind::crossunder(a, b);
    CHECK(co[2] == 1 && co[6] == 1);
    CHECK(co[1] == 0 && co[5] == 0);  // touching is not crossing
    CHECK(cu[4] == 1);
    double total = 0;
    for (double v : co) total += v;
    CHECK(total == 2);
}

TEST("indicators: atr/adx/stoch are finite after warm-up") {
    Bars b = tbt::random_bars(500);
    Series atr = ind::atr(b, 14), adx = ind::adx(b, 14), st = ind::stoch_k(b, 14);
    CHECK(!std::isnan(atr[13]));
    for (std::size_t i = 60; i < b.size(); ++i) {
        CHECK(atr[i] > 0);
        CHECK(adx[i] >= 0 && adx[i] <= 100);
        CHECK(st[i] >= 0 && st[i] <= 100);
    }
}

TEST("indicators: causal — appending bars never changes history") {
    Bars full = tbt::random_bars(400, 11);
    Bars head = full;
    for (auto* v : {&head.open, &head.high, &head.low, &head.close, &head.volume}) v->resize(300);
    head.ts.resize(300);
    const char* exprs[] = {"sma(close, 20)", "ema(close, 9)", "rsi(close, 14)", "atr(14)", "adx(14)",
                           "macd_hist(close)", "bb_upper(close, 20, 2)", "highest(high, 30)", "zscore(close, 50)"};
    for (const char* e : exprs) {
        auto prog = parse_program(std::string("entry long when ") + e + " > 0\n");
        REQUIRE(prog.ok());
        const Node& lhs = *prog.value().entry_long->kids[0];
        ParamValues pv;
        SeriesCache c1, c2;
        Evaluator ev1(full, pv, c1), ev2(head, pv, c2);
        auto s1 = ev1.eval(lhs);
        auto s2 = ev2.eval(lhs);
        REQUIRE(s1.ok() && s2.ok());
        for (std::size_t i = 0; i < 300; ++i) CHECK_NEAR((*s1.value())[i], (*s2.value())[i], 1e-9);
    }
}

TEST("evaluator: cache shares sub-expressions across params") {
    Bars b = tbt::random_bars(300);
    auto prog = parse_program("param fast = 10\nparam slow = 30\nentry long when sma(close, fast) > sma(close, slow)\n");
    REQUIRE(prog.ok());
    SeriesCache cache;
    ParamValues pv{{"fast", 10}, {"slow", 30}};
    Evaluator ev(b, pv, cache);
    REQUIRE(ev.eval(*prog.value().entry_long).ok());
    std::size_t misses = cache.misses();
    ParamValues pv2{{"fast", 10}, {"slow", 40}};
    Evaluator ev2(b, pv2, cache);
    REQUIRE(ev2.eval(*prog.value().entry_long).ok());
    // close and sma(close,10) are reused; only sma(close,40) and the comparison are new.
    CHECK(cache.misses() - misses == 2);
    CHECK(cache.hits() >= 2);
}

TEST("evaluator: rejects look-ahead and non-constant windows") {
    Bars b = tbt::random_bars(50);
    ParamValues pv;
    SeriesCache cache;
    Evaluator ev(b, pv, cache);
    auto p1 = parse_program("entry long when close[-1] > close\n");
    REQUIRE(p1.ok());
    CHECK(!ev.eval(*p1.value().entry_long).ok());
    auto p2 = parse_program("entry long when sma(close, close) > close\n");
    REQUIRE(p2.ok());
    CHECK(!ev.eval(*p2.value().entry_long).ok());
    auto p3 = parse_program("entry long when sma(close, 2.5) > close\n");
    REQUIRE(p3.ok());
    CHECK(!ev.eval(*p3.value().entry_long).ok());
}
