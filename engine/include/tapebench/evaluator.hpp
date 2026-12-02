// Compiles strategy expressions into vectorised series.
//
// Every AST node is evaluated over the whole bar history at once (one tight loop
// per node) rather than bar-by-bar, and results are memoised by a canonical key
// with parameter values substituted. During a parameter sweep this acts as
// common-subexpression elimination across runs: `sma(close, 20)` is computed once
// no matter how many values the other parameters take.
#pragma once

#include <memory>
#include <optional>
#include <vector>
#include <string>
#include <unordered_map>

#include "tapebench/core.hpp"
#include "tapebench/lang.hpp"

namespace tb {

using ParamValues = std::unordered_map<std::string, double>;
using SeriesPtr = std::shared_ptr<const Series>;

class SeriesCache {
public:
    explicit SeriesCache(std::size_t max_entries = 1024) : max_(max_entries) {}
    SeriesPtr get(const std::string& key) const {
        auto it = map_.find(key);
        if (it == map_.end()) return nullptr;
        ++hits_;
        return it->second;
    }
    void put(const std::string& key, SeriesPtr s) {
        if (map_.size() >= max_) map_.clear();  // simple bound; sweeps re-warm quickly
        map_.emplace(key, std::move(s));
        ++misses_;
    }
    [[nodiscard]] std::size_t hits() const { return hits_; }
    [[nodiscard]] std::size_t misses() const { return misses_; }
    [[nodiscard]] std::size_t size() const { return map_.size(); }

private:
    std::unordered_map<std::string, SeriesPtr> map_;
    std::size_t max_;
    mutable std::size_t hits_ = 0;
    std::size_t misses_ = 0;
};

class Evaluator {
public:
    Evaluator(const Bars& bars, const ParamValues& params, SeriesCache& cache)
        : bars_(bars), params_(params), cache_(cache) {}

    /// Evaluates an expression to a full-length series.
    Result<SeriesPtr> eval(const Node& n);

    /// Static check: resolves identifiers / functions / arity without running.
    static std::optional<Error> check(const Node& n, const Program& prog);

    /// Names of all built-in functions (for editor autocompletion).
    static std::vector<std::string> function_names();

private:
    struct Value {
        bool scalar = false;
        double s = 0;
        SeriesPtr v;
    };

    Result<Value> eval_value(const Node& n);
    Result<double> eval_const(const Node& n);
    Result<int> eval_window(const Node& n, const char* fn);
    SeriesPtr materialize(const Value& v);
    std::string key(const Node& n) const;
    SeriesPtr builtin_series(const std::string& name);

    const Bars& bars_;
    const ParamValues& params_;
    SeriesCache& cache_;
};

}  // namespace tb
