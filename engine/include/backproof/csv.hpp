// CSV / OHLCV ingestion with format auto-detection.
#pragma once

#include <string_view>

#include "backproof/core.hpp"

namespace tb {

struct CsvInfo {
    char delimiter = ',';
    std::size_t rows_read = 0;
    std::size_t rows_dropped = 0;   // unparseable / non-positive prices
    std::size_t duplicates = 0;     // repeated timestamps (last one wins)
    bool had_volume = false;
};

/// Parses OHLCV data. Recognises headers from Yahoo Finance, TradingView,
/// Binance, NSE/BSE exports and generic files ("date,open,high,low,close,volume").
/// Timestamps may be ISO dates, ISO date-times, DD-MM-YYYY, DD-Mon-YYYY,
/// MM/DD/YYYY, or unix epoch seconds / milliseconds.
/// Output is sorted ascending by time with duplicates removed.
Result<Bars> parse_csv(std::string_view text, CsvInfo* info = nullptr);

/// Parses a single timestamp string into unix seconds. Exposed for tests.
bool parse_timestamp(std::string_view s, int64_t& out);

/// Days since 1970-01-01 for a proleptic Gregorian date (Howard Hinnant's algorithm).
int64_t days_from_civil(int64_t y, unsigned m, unsigned d) noexcept;
/// Inverse of days_from_civil.
void civil_from_days(int64_t z, int64_t& y, unsigned& m, unsigned& d) noexcept;

}  // namespace tb
