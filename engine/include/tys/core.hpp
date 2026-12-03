// Test Your Strategy — core types shared across the engine.
// The engine is built with -fno-exceptions so it can target WebAssembly
// without a C++ exception runtime; fallible operations return Result<T>.
#pragma once

#include <cmath>
#include <cstdint>
#include <limits>
#include <string>
#include <utility>
#include <variant>
#include <vector>

namespace tb {

inline constexpr double kNaN = std::numeric_limits<double>::quiet_NaN();

struct Error {
    std::string message;
    int line = 0;  // 1-based; 0 = not tied to a source location
    int col = 0;
};

template <typename T>
class Result {
public:
    Result(T value) : v_(std::move(value)) {}            // NOLINT(implicit)
    Result(Error err) : v_(std::move(err)) {}            // NOLINT(implicit)

    [[nodiscard]] bool ok() const noexcept { return v_.index() == 0; }
    explicit operator bool() const noexcept { return ok(); }

    T& value() & { return std::get<0>(v_); }
    const T& value() const& { return std::get<0>(v_); }
    T&& value() && { return std::get<0>(std::move(v_)); }
    const Error& error() const { return std::get<1>(v_); }

private:
    std::variant<T, Error> v_;
};

inline Error make_error(std::string msg, int line = 0, int col = 0) {
    return Error{std::move(msg), line, col};
}

/// Columnar OHLCV storage. Columnar layout keeps each indicator pass a tight,
/// cache-friendly loop over a single contiguous array.
struct Bars {
    std::vector<int64_t> ts;  // unix seconds (UTC)
    std::vector<double> open, high, low, close, volume;

    [[nodiscard]] std::size_t size() const noexcept { return close.size(); }
    [[nodiscard]] bool empty() const noexcept { return close.empty(); }

    void reserve(std::size_t n) {
        ts.reserve(n); open.reserve(n); high.reserve(n);
        low.reserve(n); close.reserve(n); volume.reserve(n);
    }
    void push(int64_t t, double o, double h, double l, double c, double v) {
        ts.push_back(t); open.push_back(o); high.push_back(h);
        low.push_back(l); close.push_back(c); volume.push_back(v);
    }
};

using Series = std::vector<double>;

inline bool truthy(double x) noexcept { return !std::isnan(x) && x != 0.0; }

}  // namespace tb
