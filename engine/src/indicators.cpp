#include "tapebench/indicators.hpp"

#include <algorithm>
#include <deque>

namespace tb::ind {

namespace {
inline bool fin(double v) { return std::isfinite(v); }
}  // namespace

Series shift(const Series& x, int k) {
    const std::size_t n = x.size();
    Series out(n, kNaN);
    if (k >= 0) {
        for (std::size_t i = static_cast<std::size_t>(k); i < n; ++i) out[i] = x[i - static_cast<std::size_t>(k)];
    } else {
        // Negative shifts would peek into the future; the evaluator rejects them,
        // but keep the function total for safety.
        return out;
    }
    return out;
}

// Rolling-window helpers maintain a running count of non-finite values so a
// NaN anywhere in the window yields NaN instead of a silently biased value.
Series sum(const Series& x, int n) {
    const std::size_t len = x.size();
    Series out(len, kNaN);
    if (n <= 0) return out;
    const auto w = static_cast<std::size_t>(n);
    double s = 0;
    std::size_t bad = 0;
    for (std::size_t i = 0; i < len; ++i) {
        if (fin(x[i])) s += x[i]; else ++bad;
        if (i >= w) {
            if (fin(x[i - w])) s -= x[i - w]; else --bad;
        }
        // Re-sum periodically to stop floating-point drift on very long series.
        if ((i & 4095) == 4095 && i + 1 >= w) {
            s = 0;
            for (std::size_t j = i + 1 - w; j <= i; ++j) if (fin(x[j])) s += x[j];
        }
        if (i + 1 >= w && bad == 0) out[i] = s;
    }
    return out;
}

Series sma(const Series& x, int n) {
    Series s = sum(x, n);
    for (auto& v : s) v /= n;
    return s;
}

namespace {
// Exponential smoothing seeded with the SMA of the first n finite values.
Series exp_smooth(const Series& x, int n, double alpha) {
    const std::size_t len = x.size();
    Series out(len, kNaN);
    if (n <= 0) return out;
    double state = 0, seed = 0;
    int seen = 0;
    bool seeded = false;
    for (std::size_t i = 0; i < len; ++i) {
        if (!fin(x[i])) {
            if (!seeded) { seen = 0; seed = 0; }
            continue;  // hold state across isolated gaps
        }
        if (!seeded) {
            seed += x[i];
            if (++seen == n) { state = seed / n; seeded = true; out[i] = state; }
            continue;
        }
        state = alpha * x[i] + (1 - alpha) * state;
        out[i] = state;
    }
    return out;
}
}  // namespace

Series ema(const Series& x, int n) { return exp_smooth(x, n, 2.0 / (n + 1.0)); }
Series rma(const Series& x, int n) { return exp_smooth(x, n, 1.0 / n); }

Series wma(const Series& x, int n) {
    const std::size_t len = x.size();
    Series out(len, kNaN);
    if (n <= 0) return out;
    const auto w = static_cast<std::size_t>(n);
    const double denom = n * (n + 1) / 2.0;
    // O(n) incremental form: W_i = W_{i-1} + n*x_i - S_{i-1}, with S the plain window sum.
    double weighted = 0, plain = 0;
    std::size_t valid_run = 0;
    for (std::size_t i = 0; i < len; ++i) {
        if (!fin(x[i])) { valid_run = 0; weighted = plain = 0; continue; }
        ++valid_run;
        if (valid_run <= w) {
            weighted += static_cast<double>(valid_run) * x[i];
            plain += x[i];
            if (valid_run == w) out[i] = weighted / denom;
            continue;
        }
        weighted = weighted + n * x[i] - plain;
        plain = plain + x[i] - x[i - w];
        out[i] = weighted / denom;
    }
    return out;
}

Series stdev(const Series& x, int n) {
    const std::size_t len = x.size();
    Series out(len, kNaN);
    if (n <= 0) return out;
    Series m = sma(x, n);
    Series sq(len);
    for (std::size_t i = 0; i < len; ++i) sq[i] = x[i] * x[i];
    Series m2 = sma(sq, n);
    for (std::size_t i = 0; i < len; ++i) {
        if (!fin(m[i]) || !fin(m2[i])) continue;
        double var = m2[i] - m[i] * m[i];
        // Guard against catastrophic cancellation for near-constant series.
        if (var < 1e-12 * std::max(1.0, m[i] * m[i])) {
            // Fall back to an exact two-pass computation for this window.
            double s = 0;
            for (std::size_t j = i + 1 - static_cast<std::size_t>(n); j <= i; ++j) s += (x[j] - m[i]) * (x[j] - m[i]);
            var = s / n;
        }
        out[i] = std::sqrt(std::max(0.0, var));
    }
    return out;
}

namespace {
template <typename Better>
Series rolling_extreme(const Series& x, int n, Better better) {
    const std::size_t len = x.size();
    Series out(len, kNaN);
    if (n <= 0) return out;
    const auto w = static_cast<std::size_t>(n);
    std::deque<std::size_t> dq;  // indices, values monotonic from front
    std::size_t last_bad = static_cast<std::size_t>(-1);
    for (std::size_t i = 0; i < len; ++i) {
        if (!fin(x[i])) { last_bad = i; dq.clear(); continue; }
        while (!dq.empty() && !better(x[dq.back()], x[i])) dq.pop_back();
        dq.push_back(i);
        while (dq.front() + w <= i) dq.pop_front();
        bool window_clean = (last_bad == static_cast<std::size_t>(-1)) || (i >= last_bad + w);
        if (i + 1 >= w && window_clean) out[i] = x[dq.front()];
    }
    return out;
}
}  // namespace

Series highest(const Series& x, int n) {
    return rolling_extreme(x, n, [](double a, double b) { return a > b; });
}
Series lowest(const Series& x, int n) {
    return rolling_extreme(x, n, [](double a, double b) { return a < b; });
}

Series rsi(const Series& x, int n) {
    const std::size_t len = x.size();
    Series gain(len, kNaN), loss(len, kNaN);
    for (std::size_t i = 1; i < len; ++i) {
        double d = x[i] - x[i - 1];
        if (!fin(d)) continue;
        gain[i] = d > 0 ? d : 0;
        loss[i] = d < 0 ? -d : 0;
    }
    Series ag = rma(gain, n), al = rma(loss, n);
    Series out(len, kNaN);
    for (std::size_t i = 0; i < len; ++i) {
        if (!fin(ag[i]) || !fin(al[i])) continue;
        if (al[i] == 0) out[i] = ag[i] == 0 ? 50.0 : 100.0;
        else out[i] = 100.0 - 100.0 / (1.0 + ag[i] / al[i]);
    }
    return out;
}

Series roc(const Series& x, int n) {
    Series p = shift(x, n), out(x.size(), kNaN);
    for (std::size_t i = 0; i < x.size(); ++i)
        if (fin(p[i]) && p[i] != 0) out[i] = (x[i] / p[i] - 1.0) * 100.0;
    return out;
}

Series change(const Series& x, int n) {
    Series p = shift(x, n), out(x.size(), kNaN);
    for (std::size_t i = 0; i < x.size(); ++i) out[i] = x[i] - p[i];
    return out;
}

Series zscore(const Series& x, int n) {
    Series m = sma(x, n), s = stdev(x, n), out(x.size(), kNaN);
    for (std::size_t i = 0; i < x.size(); ++i)
        if (fin(m[i]) && fin(s[i]) && s[i] > 0) out[i] = (x[i] - m[i]) / s[i];
    return out;
}

Series vwma(const Series& x, const Series& vol, int n) {
    Series xv(x.size());
    for (std::size_t i = 0; i < x.size(); ++i) xv[i] = x[i] * vol[i];
    Series num = sum(xv, n), den = sum(vol, n), out(x.size(), kNaN);
    for (std::size_t i = 0; i < x.size(); ++i)
        if (fin(num[i]) && fin(den[i]) && den[i] > 0) out[i] = num[i] / den[i];
    return out;
}

Series true_range(const Bars& b) {
    const std::size_t n = b.size();
    Series tr(n, kNaN);
    for (std::size_t i = 0; i < n; ++i) {
        double hl = b.high[i] - b.low[i];
        if (i == 0) { tr[i] = hl; continue; }
        tr[i] = std::max({hl, std::abs(b.high[i] - b.close[i - 1]), std::abs(b.low[i] - b.close[i - 1])});
    }
    return tr;
}

Series atr(const Bars& b, int n) { return rma(true_range(b), n); }

Series stoch_k(const Bars& b, int n) {
    Series hh = highest(b.high, n), ll = lowest(b.low, n), out(b.size(), kNaN);
    for (std::size_t i = 0; i < b.size(); ++i) {
        if (!fin(hh[i]) || !fin(ll[i])) continue;
        double range = hh[i] - ll[i];
        out[i] = range > 0 ? 100.0 * (b.close[i] - ll[i]) / range : 50.0;
    }
    return out;
}

namespace {
struct DirMove { Series plus, minus; };
DirMove directional(const Bars& b, int n) {
    const std::size_t len = b.size();
    Series pdm(len, kNaN), mdm(len, kNaN);
    for (std::size_t i = 1; i < len; ++i) {
        double up = b.high[i] - b.high[i - 1];
        double dn = b.low[i - 1] - b.low[i];
        pdm[i] = (up > dn && up > 0) ? up : 0;
        mdm[i] = (dn > up && dn > 0) ? dn : 0;
    }
    Series tr = true_range(b);
    tr[0] = kNaN;  // align warm-up with the DM series
    Series str = rma(tr, n), sp = rma(pdm, n), sm = rma(mdm, n);
    DirMove out{Series(len, kNaN), Series(len, kNaN)};
    for (std::size_t i = 0; i < len; ++i) {
        if (!fin(str[i]) || str[i] <= 0 || !fin(sp[i]) || !fin(sm[i])) continue;
        out.plus[i] = 100.0 * sp[i] / str[i];
        out.minus[i] = 100.0 * sm[i] / str[i];
    }
    return out;
}
}  // namespace

Series plus_di(const Bars& b, int n) { return directional(b, n).plus; }
Series minus_di(const Bars& b, int n) { return directional(b, n).minus; }

Series adx(const Bars& b, int n) {
    DirMove dm = directional(b, n);
    Series dx(b.size(), kNaN);
    for (std::size_t i = 0; i < b.size(); ++i) {
        double s = dm.plus[i] + dm.minus[i];
        if (fin(s) && s > 0) dx[i] = 100.0 * std::abs(dm.plus[i] - dm.minus[i]) / s;
        else if (fin(s)) dx[i] = 0;
    }
    return rma(dx, n);
}

Series obv(const Bars& b) {
    Series out(b.size(), kNaN);
    if (b.empty()) return out;
    double acc = 0;
    out[0] = 0;
    for (std::size_t i = 1; i < b.size(); ++i) {
        if (b.close[i] > b.close[i - 1]) acc += b.volume[i];
        else if (b.close[i] < b.close[i - 1]) acc -= b.volume[i];
        out[i] = acc;
    }
    return out;
}

Series crossover(const Series& a, const Series& b) {
    Series out(a.size(), 0.0);
    for (std::size_t i = 1; i < a.size(); ++i) {
        if (!fin(a[i]) || !fin(b[i]) || !fin(a[i - 1]) || !fin(b[i - 1])) continue;
        out[i] = (a[i] > b[i] && a[i - 1] <= b[i - 1]) ? 1.0 : 0.0;
    }
    return out;
}

Series crossunder(const Series& a, const Series& b) {
    Series out(a.size(), 0.0);
    for (std::size_t i = 1; i < a.size(); ++i) {
        if (!fin(a[i]) || !fin(b[i]) || !fin(a[i - 1]) || !fin(b[i - 1])) continue;
        out[i] = (a[i] < b[i] && a[i - 1] >= b[i - 1]) ? 1.0 : 0.0;
    }
    return out;
}

Series rising(const Series& x, int n) {
    Series out(x.size(), 0.0);
    int run = 0;
    for (std::size_t i = 1; i < x.size(); ++i) {
        run = (fin(x[i]) && fin(x[i - 1]) && x[i] > x[i - 1]) ? run + 1 : 0;
        out[i] = run >= n ? 1.0 : 0.0;
    }
    return out;
}

Series falling(const Series& x, int n) {
    Series out(x.size(), 0.0);
    int run = 0;
    for (std::size_t i = 1; i < x.size(); ++i) {
        run = (fin(x[i]) && fin(x[i - 1]) && x[i] < x[i - 1]) ? run + 1 : 0;
        out[i] = run >= n ? 1.0 : 0.0;
    }
    return out;
}

Series bars_since(const Series& cond) {
    Series out(cond.size(), kNaN);
    double count = kNaN;
    for (std::size_t i = 0; i < cond.size(); ++i) {
        if (truthy(cond[i])) count = 0;
        else if (fin(count)) count += 1;
        out[i] = count;
    }
    return out;
}

}  // namespace tb::ind
