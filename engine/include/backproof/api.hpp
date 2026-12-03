// High-level, JSON-in/JSON-out facade shared by the CLI and the WebAssembly build.
#pragma once

#include <string>
#include <string_view>

#include "backproof/core.hpp"
#include "backproof/csv.hpp"

namespace tb::api {

struct Session {
    Bars bars;
    CsvInfo info;
};

/// Options are passed as "key=value" pairs separated by ';' or newlines:
///   capital=10000; fee_bps=10; slippage_bps=5; from=1609459200; to=1700000000;
///   objective=sharpe; train=0.7; begin=0; end=500; p.fast=20; max_points=3000
std::string load(Session& s, std::string_view csv);
std::string check(std::string_view strategy);
std::string run(const Session& s, std::string_view strategy, std::string_view options);
std::string sweep(const Session& s, std::string_view strategy, std::string_view options, unsigned threads = 1);

}  // namespace tb::api
