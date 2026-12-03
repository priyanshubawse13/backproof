// Micro-benchmarks for the hot paths. Run: ./backproof_bench [bars]
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <string>
#include <thread>

#include "../tests/fixtures.hpp"
#include "backproof/api.hpp"
#include "backproof/backtest.hpp"
#include "backproof/indicators.hpp"
#include "backproof/optimizer.hpp"

using clk = std::chrono::steady_clock;

template <typename F>
double time_ms(F&& f, int reps = 5) {
    double best = 1e300;
    for (int r = 0; r < reps; ++r) {
        auto t0 = clk::now();
        f();
        best = std::min(best, std::chrono::duration<double, std::milli>(clk::now() - t0).count());
    }
    return best;
}

int main(int argc, char** argv) {
    const std::size_t n = argc > 1 ? static_cast<std::size_t>(std::atoll(argv[1])) : 1'000'000;
    tb::Bars b = tbt::random_bars(n, 1);
    std::printf("Backproof benchmarks — %zu bars (best of 5)\n\n", n);

    volatile double sink = 0;
    auto per_bar = [&](double ms) { return ms * 1e6 / static_cast<double>(n); };
    double ms;
    ms = time_ms([&] { sink = sink + tb::ind::sma(b.close, 50).back(); });
    std::printf("  %-34s %9.2f ms  %6.2f ns/bar\n", "sma(close, 50)", ms, per_bar(ms));
    ms = time_ms([&] { sink = sink + tb::ind::ema(b.close, 50).back(); });
    std::printf("  %-34s %9.2f ms  %6.2f ns/bar\n", "ema(close, 50)", ms, per_bar(ms));
    ms = time_ms([&] { sink = sink + tb::ind::rsi(b.close, 14).back(); });
    std::printf("  %-34s %9.2f ms  %6.2f ns/bar\n", "rsi(close, 14)", ms, per_bar(ms));
    ms = time_ms([&] { sink = sink + tb::ind::highest(b.high, 200).back(); });
    std::printf("  %-34s %9.2f ms  %6.2f ns/bar\n", "highest(high, 200) [deque]", ms, per_bar(ms));
    ms = time_ms([&] { sink = sink + tb::ind::adx(b, 14).back(); });
    std::printf("  %-34s %9.2f ms  %6.2f ns/bar\n", "adx(14)", ms, per_bar(ms));

    const char* src =
        "param fast = 20 in 5..50 step 5\nparam slow = 100 in 60..200 step 20\n"
        "entry long when crossover(ema(close, fast), ema(close, slow)) and rsi(close, 14) < 70\n"
        "exit long when crossunder(ema(close, fast), ema(close, slow))\nstop_loss 5%\ntrailing_stop 8%\n";
    auto prog = tb::parse_program(src);
    if (!prog) { std::fprintf(stderr, "%s\n", prog.error().message.c_str()); return 1; }

    ms = time_ms([&] {
        tb::SeriesCache cache;
        auto sig = tb::compute_signals(prog.value(), b, tb::default_params(prog.value()), cache);
        auto r = tb::simulate(prog.value(), b, sig.value(), {}, true);
        sink = sink + r.metrics.sharpe;
    });
    std::printf("  %-34s %9.2f ms  %6.2f ns/bar\n", "full backtest (compile+sim+stats)", ms, per_bar(ms));

    // Parameter sweep: 10 x 8 = 80 backtests.
    for (unsigned threads : {1u, std::max(1u, std::thread::hardware_concurrency())}) {
        tb::SweepConfig cfg;
        cfg.threads = threads;
        cfg.train_frac = 0.7;
        std::size_t combos = 0, hits = 0, misses = 0;
        ms = time_ms([&] {
            auto r = tb::sweep(prog.value(), b, cfg);
            combos = r.value().grid.combos;
            hits = r.value().cache_hits;
            misses = r.value().cache_misses;
        }, 3);
        std::printf("  sweep %zu combos, %u thread(s)       %9.2f ms  %6.0f backtests/s  (%.1fM bar-evals/s, cache hit %.0f%%)\n",
                    combos, threads, ms, combos / (ms / 1000), combos * static_cast<double>(n) / (ms / 1000) / 1e6,
                    100.0 * hits / std::max<std::size_t>(1, hits + misses));
    }
    return sink == 12345.678 ? 1 : 0;
}
