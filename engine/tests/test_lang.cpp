#include "backproof/lang.hpp"
#include "backproof/evaluator.hpp"
#include "test.hpp"

using namespace tb;

TEST("lang: full program parses") {
    const char* src = R"(
# golden cross
param fast = 20 in 5..50 step 5
param slow = 50 in 20..200 step 10
entry long when crossover(sma(close, fast), sma(close, slow)) and
    rsi(close, 14) < 70
exit long when crossunder(sma(close, fast), sma(close, slow))
stop_loss 5%
take_profit 0.12
trailing_stop 3
size 50%
max_bars 30
plot sma(close, fast) as "Fast MA"
plot sma(close, slow)
)";
    auto r = parse_program(src);
    REQUIRE(r.ok());
    const Program& p = r.value();
    CHECK(p.params.size() == 2);
    CHECK(p.params[0].has_range && p.params[0].lo == 5 && p.params[0].hi == 50 && p.params[0].step == 5);
    REQUIRE(p.entry_long != nullptr);
    CHECK(p.exit_long != nullptr);
    CHECK(p.entry_short == nullptr);
    CHECK_NEAR(*p.stop_loss, 0.05, 1e-12);
    CHECK_NEAR(*p.take_profit, 0.12, 1e-12);
    CHECK_NEAR(*p.trailing_stop, 0.03, 1e-12);
    CHECK_NEAR(*p.size, 0.5, 1e-12);
    CHECK(*p.max_bars == 30);
    REQUIRE(p.plots.size() == 2);
    CHECK(p.plots[0].label == "Fast MA");
    CHECK(p.plots[1].label == "sma(close, slow)");
}

TEST("lang: operator precedence round-trips") {
    auto expr = [](const char* e) {
        std::string src = std::string("entry long when ") + e;
        auto r = parse_program(src);
        return r.ok() ? to_source(*r.value().entry_long) : "ERR: " + r.error().message;
    };
    CHECK(expr("1 + 2 * 3") == "1 + 2 * 3");
    CHECK(expr("(1 + 2) * 3") == "(1 + 2) * 3");
    CHECK(expr("a - (b - c)") == "a - (b - c)");
    CHECK(expr("a - b - c") == "a - b - c");
    CHECK(expr("close > open and volume > 0 or high < low") == "close > open and volume > 0 or high < low");
    CHECK(expr("close > open and (volume > 0 or high < low)") == "close > open and (volume > 0 or high < low)");
    CHECK(expr("not close > open") == "not close > open");
    CHECK(expr("-close[1]") == "-close[1]");
    CHECK(expr("close > open && high != low || !false") == "close > open and high != low or not 0");
    CHECK(expr("rsi(close) < 30%") == "rsi(close) < 0.3");
}

TEST("lang: errors carry line and column") {
    auto r = parse_program("param x = 5\nentry long when close > \n");
    REQUIRE(!r.ok());
    CHECK(r.error().line == 2);

    auto r2 = parse_program("entry long when close > open\nfoo bar\n");
    REQUIRE(!r2.ok());
    CHECK(r2.error().line == 2);
    CHECK(r2.error().message.find("Unknown statement") != std::string::npos);

    auto r3 = parse_program("exit long when close > open\n");
    REQUIRE(!r3.ok());  // no entry rule

    auto r4 = parse_program("entry long when close > open\nentry long when close < open\n");
    REQUIRE(!r4.ok());
    CHECK(r4.error().message.find("Duplicate") != std::string::npos);

    auto r5 = parse_program("param close = 3\nentry long when close > 1\n");
    REQUIRE(!r5.ok());  // reserved name

    auto r6 = parse_program("entry long when close @ open\n");
    REQUIRE(!r6.ok());
    CHECK(r6.error().col == 23);

    auto r7 = parse_program("param a = 1 in 5..2\nentry long when close > a\n");
    REQUIRE(!r7.ok());
}

TEST("lang: semantic check catches unknown names and arity") {
    auto p = parse_program("entry long when sma(close) > foo\n");
    REQUIRE(p.ok());
    auto e = Evaluator::check(*p.value().entry_long, p.value());
    REQUIRE(e.has_value());
    CHECK(e->message.find("Usage") != std::string::npos);

    auto p2 = parse_program("entry long when close > fooo\n");
    REQUIRE(p2.ok());
    auto e2 = Evaluator::check(*p2.value().entry_long, p2.value());
    REQUIRE(e2.has_value());
    CHECK(e2->message.find("Unknown name") != std::string::npos);
    CHECK(e2->col == 25);
}
