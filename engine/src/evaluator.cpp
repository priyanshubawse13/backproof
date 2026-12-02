#include "tapebench/evaluator.hpp"

#include <algorithm>
#include <cstdio>

#include "tapebench/indicators.hpp"

namespace tb {

namespace {

struct FnSpec {
    const char* name;
    int min_args, max_args;
    const char* signature;  // for error messages / docs
};

// Window arguments (lengths) must be compile-time constants: numbers or params.
constexpr FnSpec kFunctions[] = {
    {"sma", 2, 2, "sma(series, length)"},
    {"ema", 2, 2, "ema(series, length)"},
    {"wma", 2, 2, "wma(series, length)"},
    {"rma", 2, 2, "rma(series, length)"},
    {"vwma", 2, 2, "vwma(series, length)"},
    {"sum", 2, 2, "sum(series, length)"},
    {"stdev", 2, 2, "stdev(series, length)"},
    {"highest", 2, 2, "highest(series, length)"},
    {"lowest", 2, 2, "lowest(series, length)"},
    {"rsi", 1, 2, "rsi(series, length = 14)"},
    {"roc", 2, 2, "roc(series, length)"},
    {"change", 1, 2, "change(series, length = 1)"},
    {"zscore", 2, 2, "zscore(series, length)"},
    {"prev", 1, 2, "prev(series, bars = 1)"},
    {"atr", 0, 1, "atr(length = 14)"},
    {"tr", 0, 0, "tr()"},
    {"stoch", 0, 1, "stoch(length = 14)"},
    {"adx", 0, 1, "adx(length = 14)"},
    {"plus_di", 0, 1, "plus_di(length = 14)"},
    {"minus_di", 0, 1, "minus_di(length = 14)"},
    {"obv", 0, 0, "obv()"},
    {"macd", 1, 3, "macd(series, fast = 12, slow = 26)"},
    {"macd_signal", 1, 4, "macd_signal(series, fast = 12, slow = 26, signal = 9)"},
    {"macd_hist", 1, 4, "macd_hist(series, fast = 12, slow = 26, signal = 9)"},
    {"bb_upper", 1, 3, "bb_upper(series, length = 20, mult = 2)"},
    {"bb_lower", 1, 3, "bb_lower(series, length = 20, mult = 2)"},
    {"bb_mid", 1, 2, "bb_mid(series, length = 20)"},
    {"crossover", 2, 2, "crossover(a, b)"},
    {"crossunder", 2, 2, "crossunder(a, b)"},
    {"cross", 2, 2, "cross(a, b)"},
    {"rising", 1, 2, "rising(series, bars = 1)"},
    {"falling", 1, 2, "falling(series, bars = 1)"},
    {"bars_since", 1, 1, "bars_since(condition)"},
    {"abs", 1, 1, "abs(x)"},
    {"min", 2, 2, "min(a, b)"},
    {"max", 2, 2, "max(a, b)"},
    {"log", 1, 1, "log(x)"},
    {"sqrt", 1, 1, "sqrt(x)"},
    {"sign", 1, 1, "sign(x)"},
    {"nz", 1, 2, "nz(x, replacement = 0)"},
    {"iff", 3, 3, "iff(condition, then, else)"},
};

const FnSpec* find_fn(const std::string& name) {
    for (const auto& f : kFunctions)
        if (name == f.name) return &f;
    return nullptr;
}

constexpr const char* kBuiltins[] = {"open", "high", "low", "close", "volume", "hl2", "hlc3", "ohlc4", "bar_index"};

bool is_builtin(const std::string& n) {
    return std::any_of(std::begin(kBuiltins), std::end(kBuiltins), [&](const char* b) { return n == b; });
}

std::string fmt(double v) {
    char buf[32];
    std::snprintf(buf, sizeof buf, "%.12g", v);
    return buf;
}

Error node_error(const Node& n, std::string msg) { return make_error(std::move(msg), n.line, n.col); }

}  // namespace

std::vector<std::string> Evaluator::function_names() {
    std::vector<std::string> out;
    for (const auto& f : kFunctions) out.emplace_back(f.signature);
    return out;
}

std::optional<Error> Evaluator::check(const Node& n, const Program& prog) {
    switch (n.kind) {
        case NodeKind::Number: return std::nullopt;
        case NodeKind::Ident:
            if (is_builtin(n.name) || prog.find_param(n.name)) return std::nullopt;
            if (find_fn(n.name)) return node_error(n, "'" + n.name + "' is a function — call it like " + find_fn(n.name)->signature);
            return node_error(n, "Unknown name '" + n.name + "' (declare it with 'param " + n.name + " = ...')");
        case NodeKind::Call: {
            const FnSpec* f = find_fn(n.name);
            if (!f) return node_error(n, "Unknown function '" + n.name + "'");
            int argc = static_cast<int>(n.kids.size());
            if (argc < f->min_args || argc > f->max_args)
                return node_error(n, std::string("Wrong number of arguments — usage: ") + f->signature);
            break;
        }
        default: break;
    }
    for (const auto& k : n.kids)
        if (auto e = check(*k, prog)) return e;
    return std::nullopt;
}

std::string Evaluator::key(const Node& n) const {
    switch (n.kind) {
        case NodeKind::Number: return fmt(n.number);
        case NodeKind::Ident: {
            auto it = params_.find(n.name);
            return it != params_.end() ? fmt(it->second) : n.name;
        }
        case NodeKind::Unary: return "(" + n.name + " " + key(*n.kids[0]) + ")";
        case NodeKind::Binary: return "(" + key(*n.kids[0]) + " " + n.name + " " + key(*n.kids[1]) + ")";
        case NodeKind::Index: return key(*n.kids[0]) + "[" + key(*n.kids[1]) + "]";
        case NodeKind::Call: {
            std::string s = n.name + "(";
            for (std::size_t i = 0; i < n.kids.size(); ++i) {
                if (i) s += ",";
                s += key(*n.kids[i]);
            }
            return s + ")";
        }
    }
    return {};
}

Result<double> Evaluator::eval_const(const Node& n) {
    switch (n.kind) {
        case NodeKind::Number: return n.number;
        case NodeKind::Ident: {
            auto it = params_.find(n.name);
            if (it != params_.end()) return it->second;
            return node_error(n, "'" + n.name + "' must be a constant here (a number or a param)");
        }
        case NodeKind::Unary:
            if (n.name == "-") {
                auto v = eval_const(*n.kids[0]);
                if (!v) return v.error();
                return -v.value();
            }
            break;
        case NodeKind::Binary: {
            auto a = eval_const(*n.kids[0]);
            if (!a) return a.error();
            auto b = eval_const(*n.kids[1]);
            if (!b) return b.error();
            if (n.name == "+") return a.value() + b.value();
            if (n.name == "-") return a.value() - b.value();
            if (n.name == "*") return a.value() * b.value();
            if (n.name == "/") {
                if (b.value() == 0) return node_error(n, "Division by zero in constant expression");
                return a.value() / b.value();
            }
            break;
        }
        default: break;
    }
    return node_error(n, "Expected a constant (a number or a param)");
}

Result<int> Evaluator::eval_window(const Node& n, const char* fn) {
    auto v = eval_const(n);
    if (!v) return v.error();
    double d = v.value();
    if (d < 1 || d > 100000 || d != static_cast<double>(static_cast<long long>(d)))
        return node_error(n, std::string(fn) + ": length must be a whole number >= 1 (got " + fmt(d) + ")");
    return static_cast<int>(d);
}

SeriesPtr Evaluator::materialize(const Value& v) {
    if (!v.scalar) return v.v;
    return std::make_shared<const Series>(bars_.size(), v.s);
}

SeriesPtr Evaluator::builtin_series(const std::string& name) {
    const Bars& b = bars_;
    const std::size_t n = b.size();
    // Raw OHLCV columns are copied once and cached; derived prices too.
    Series s(n);
    if (name == "open") s = b.open;
    else if (name == "high") s = b.high;
    else if (name == "low") s = b.low;
    else if (name == "close") s = b.close;
    else if (name == "volume") s = b.volume;
    else if (name == "hl2") for (std::size_t i = 0; i < n; ++i) s[i] = (b.high[i] + b.low[i]) / 2;
    else if (name == "hlc3") for (std::size_t i = 0; i < n; ++i) s[i] = (b.high[i] + b.low[i] + b.close[i]) / 3;
    else if (name == "ohlc4") for (std::size_t i = 0; i < n; ++i) s[i] = (b.open[i] + b.high[i] + b.low[i] + b.close[i]) / 4;
    else if (name == "bar_index") for (std::size_t i = 0; i < n; ++i) s[i] = static_cast<double>(i);
    else return nullptr;
    return std::make_shared<const Series>(std::move(s));
}

Result<SeriesPtr> Evaluator::eval(const Node& n) {
    auto v = eval_value(n);
    if (!v) return v.error();
    return materialize(v.value());
}

Result<Evaluator::Value> Evaluator::eval_value(const Node& n) {
    // Constants never touch the cache.
    if (n.kind == NodeKind::Number) return Value{true, n.number, nullptr};
    if (n.kind == NodeKind::Ident) {
        auto it = params_.find(n.name);
        if (it != params_.end()) return Value{true, it->second, nullptr};
    }

    const std::string k = key(n);
    if (auto hit = cache_.get(k)) return Value{false, 0, hit};

    const std::size_t len = bars_.size();
    SeriesPtr result;

    switch (n.kind) {
        case NodeKind::Ident: {
            result = builtin_series(n.name);
            if (!result) return node_error(n, "Unknown name '" + n.name + "'");
            break;
        }
        case NodeKind::Unary: {
            auto a = eval_value(*n.kids[0]);
            if (!a) return a.error();
            if (a.value().scalar) {
                double x = a.value().s;
                return Value{true, n.name == "-" ? -x : (truthy(x) ? 0.0 : 1.0), nullptr};
            }
            const Series& x = *a.value().v;
            Series out(len);
            if (n.name == "-") for (std::size_t i = 0; i < len; ++i) out[i] = -x[i];
            else for (std::size_t i = 0; i < len; ++i) out[i] = std::isnan(x[i]) ? kNaN : (x[i] != 0 ? 0.0 : 1.0);
            result = std::make_shared<const Series>(std::move(out));
            break;
        }
        case NodeKind::Binary: {
            auto ra = eval_value(*n.kids[0]);
            if (!ra) return ra.error();
            auto rb = eval_value(*n.kids[1]);
            if (!rb) return rb.error();
            const Value& a = ra.value();
            const Value& b = rb.value();
            const std::string& op = n.name;

            auto apply = [&](double x, double y) -> double {
                if (op == "and") return (truthy(x) && truthy(y)) ? 1.0 : 0.0;
                if (op == "or") return (truthy(x) || truthy(y)) ? 1.0 : 0.0;
                if (std::isnan(x) || std::isnan(y)) return kNaN;
                if (op == "+") return x + y;
                if (op == "-") return x - y;
                if (op == "*") return x * y;
                if (op == "/") return y == 0 ? kNaN : x / y;
                if (op == "<") return x < y ? 1.0 : 0.0;
                if (op == "<=") return x <= y ? 1.0 : 0.0;
                if (op == ">") return x > y ? 1.0 : 0.0;
                if (op == ">=") return x >= y ? 1.0 : 0.0;
                if (op == "==") return x == y ? 1.0 : 0.0;
                if (op == "!=") return x != y ? 1.0 : 0.0;
                return kNaN;
            };
            if (a.scalar && b.scalar) return Value{true, apply(a.s, b.s), nullptr};
            Series out(len);
            // Resolve the operator once, then run a branch-free inner loop per case
            // (the hot path in large parameter sweeps).
            const double* xa = a.scalar ? nullptr : a.v->data();
            const double* xb = b.scalar ? nullptr : b.v->data();
            auto at = [&](const double* p, double s, std::size_t i) { return p ? p[i] : s; };
#define TB_LOOP(EXPR)                                                               \
    for (std::size_t i = 0; i < len; ++i) {                                         \
        const double x = at(xa, a.s, i), y = at(xb, b.s, i);                        \
        out[i] = (EXPR);                                                            \
    }
            if (op == "+") TB_LOOP(x + y)
            else if (op == "-") TB_LOOP(x - y)
            else if (op == "*") TB_LOOP(x * y)
            else if (op == "/") TB_LOOP(y == 0 ? kNaN : x / y)
            else if (op == ">") TB_LOOP((std::isnan(x) || std::isnan(y)) ? kNaN : (x > y ? 1.0 : 0.0))
            else if (op == "<") TB_LOOP((std::isnan(x) || std::isnan(y)) ? kNaN : (x < y ? 1.0 : 0.0))
            else TB_LOOP(apply(x, y))
#undef TB_LOOP
            result = std::make_shared<const Series>(std::move(out));
            break;
        }
        case NodeKind::Index: {
            auto base = eval_value(*n.kids[0]);
            if (!base) return base.error();
            auto k_bars = eval_const(*n.kids[1]);
            if (!k_bars) return k_bars.error();
            double kb = k_bars.value();
            if (kb < 0 || kb != static_cast<double>(static_cast<long long>(kb)))
                return node_error(*n.kids[1], "History index must be a whole number >= 0 (negative would look into the future)");
            if (base.value().scalar) return base.value();
            result = std::make_shared<const Series>(ind::shift(*base.value().v, static_cast<int>(kb)));
            break;
        }
        case NodeKind::Call: {
            const FnSpec* spec = find_fn(n.name);
            if (!spec) return node_error(n, "Unknown function '" + n.name + "'");
            const int argc = static_cast<int>(n.kids.size());
            if (argc < spec->min_args || argc > spec->max_args)
                return node_error(n, std::string("Wrong number of arguments — usage: ") + spec->signature);
            const std::string& f = n.name;

            auto series_arg = [&](int i) -> Result<SeriesPtr> { return eval(*n.kids[static_cast<std::size_t>(i)]); };
            auto window_arg = [&](int i, int dflt) -> Result<int> {
                if (i >= argc) return dflt;
                return eval_window(*n.kids[static_cast<std::size_t>(i)], spec->name);
            };
            auto const_arg = [&](int i, double dflt) -> Result<double> {
                if (i >= argc) return dflt;
                return eval_const(*n.kids[static_cast<std::size_t>(i)]);
            };
#define TB_TRY(var, expr) \
    auto var##_r = (expr); \
    if (!var##_r) return var##_r.error(); \
    auto var = var##_r.value();

            Series out;
            if (f == "sma" || f == "ema" || f == "wma" || f == "rma" || f == "sum" || f == "stdev" || f == "highest" ||
                f == "lowest" || f == "roc" || f == "zscore") {
                TB_TRY(x, series_arg(0));
                TB_TRY(w, window_arg(1, 14));
                if (f == "sma") out = ind::sma(*x, w);
                else if (f == "ema") out = ind::ema(*x, w);
                else if (f == "wma") out = ind::wma(*x, w);
                else if (f == "rma") out = ind::rma(*x, w);
                else if (f == "sum") out = ind::sum(*x, w);
                else if (f == "stdev") out = ind::stdev(*x, w);
                else if (f == "highest") out = ind::highest(*x, w);
                else if (f == "lowest") out = ind::lowest(*x, w);
                else if (f == "roc") out = ind::roc(*x, w);
                else out = ind::zscore(*x, w);
            } else if (f == "vwma") {
                TB_TRY(x, series_arg(0));
                TB_TRY(w, window_arg(1, 20));
                out = ind::vwma(*x, bars_.volume, w);
            } else if (f == "rsi") {
                TB_TRY(x, series_arg(0));
                TB_TRY(w, window_arg(1, 14));
                out = ind::rsi(*x, w);
            } else if (f == "change" || f == "prev") {
                TB_TRY(x, series_arg(0));
                TB_TRY(w, window_arg(1, 1));
                out = f == "change" ? ind::change(*x, w) : ind::shift(*x, w);
            } else if (f == "atr" || f == "stoch" || f == "adx" || f == "plus_di" || f == "minus_di") {
                TB_TRY(w, window_arg(0, 14));
                if (f == "atr") out = ind::atr(bars_, w);
                else if (f == "stoch") out = ind::stoch_k(bars_, w);
                else if (f == "adx") out = ind::adx(bars_, w);
                else if (f == "plus_di") out = ind::plus_di(bars_, w);
                else out = ind::minus_di(bars_, w);
            } else if (f == "tr") {
                out = ind::true_range(bars_);
            } else if (f == "obv") {
                out = ind::obv(bars_);
            } else if (f == "macd" || f == "macd_signal" || f == "macd_hist") {
                TB_TRY(x, series_arg(0));
                TB_TRY(fast, window_arg(1, 12));
                TB_TRY(slow, window_arg(2, 26));
                TB_TRY(sig, window_arg(3, 9));
                Series ef = ind::ema(*x, fast), es = ind::ema(*x, slow), line(len);
                for (std::size_t i = 0; i < len; ++i) line[i] = ef[i] - es[i];
                if (f == "macd") out = std::move(line);
                else {
                    Series s = ind::ema(line, sig);
                    if (f == "macd_signal") out = std::move(s);
                    else {
                        out.resize(len);
                        for (std::size_t i = 0; i < len; ++i) out[i] = line[i] - s[i];
                    }
                }
            } else if (f == "bb_upper" || f == "bb_lower" || f == "bb_mid") {
                TB_TRY(x, series_arg(0));
                TB_TRY(w, window_arg(1, 20));
                TB_TRY(mult, const_arg(2, 2.0));
                Series m = ind::sma(*x, w);
                if (f == "bb_mid") out = std::move(m);
                else {
                    Series sd = ind::stdev(*x, w);
                    out.resize(len);
                    double sgn = f == "bb_upper" ? 1.0 : -1.0;
                    for (std::size_t i = 0; i < len; ++i) out[i] = m[i] + sgn * mult * sd[i];
                }
            } else if (f == "crossover" || f == "crossunder" || f == "cross") {
                TB_TRY(a, series_arg(0));
                TB_TRY(b, series_arg(1));
                if (f == "crossover") out = ind::crossover(*a, *b);
                else if (f == "crossunder") out = ind::crossunder(*a, *b);
                else {
                    Series up = ind::crossover(*a, *b), dn = ind::crossunder(*a, *b);
                    out.resize(len);
                    for (std::size_t i = 0; i < len; ++i) out[i] = (up[i] != 0 || dn[i] != 0) ? 1.0 : 0.0;
                }
            } else if (f == "rising" || f == "falling") {
                TB_TRY(x, series_arg(0));
                TB_TRY(w, window_arg(1, 1));
                out = f == "rising" ? ind::rising(*x, w) : ind::falling(*x, w);
            } else if (f == "bars_since") {
                TB_TRY(c, series_arg(0));
                out = ind::bars_since(*c);
            } else if (f == "abs" || f == "log" || f == "sqrt" || f == "sign") {
                TB_TRY(x, series_arg(0));
                out.resize(len);
                for (std::size_t i = 0; i < len; ++i) {
                    double v = (*x)[i];
                    if (f == "abs") out[i] = std::abs(v);
                    else if (f == "log") out[i] = v > 0 ? std::log(v) : kNaN;
                    else if (f == "sqrt") out[i] = v >= 0 ? std::sqrt(v) : kNaN;
                    else out[i] = std::isnan(v) ? kNaN : (v > 0 ? 1.0 : (v < 0 ? -1.0 : 0.0));
                }
            } else if (f == "min" || f == "max") {
                TB_TRY(a, series_arg(0));
                TB_TRY(b, series_arg(1));
                out.resize(len);
                for (std::size_t i = 0; i < len; ++i) {
                    double x = (*a)[i], y = (*b)[i];
                    out[i] = (std::isnan(x) || std::isnan(y)) ? kNaN : (f == "min" ? std::min(x, y) : std::max(x, y));
                }
            } else if (f == "nz") {
                TB_TRY(x, series_arg(0));
                TB_TRY(r, const_arg(1, 0.0));
                out = *x;
                for (auto& v : out) if (std::isnan(v)) v = r;
            } else if (f == "iff") {
                TB_TRY(c, series_arg(0));
                TB_TRY(a, series_arg(1));
                TB_TRY(b, series_arg(2));
                out.resize(len);
                for (std::size_t i = 0; i < len; ++i) out[i] = std::isnan((*c)[i]) ? kNaN : (truthy((*c)[i]) ? (*a)[i] : (*b)[i]);
            } else {
                return node_error(n, "Function '" + f + "' is not implemented");
            }
#undef TB_TRY
            result = std::make_shared<const Series>(std::move(out));
            break;
        }
        case NodeKind::Number: break;  // handled above
    }

    cache_.put(k, result);
    return Value{false, 0, result};
}

}  // namespace tb
