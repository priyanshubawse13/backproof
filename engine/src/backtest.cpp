#include "backproof/backtest.hpp"

#include <algorithm>
#include <numeric>

#include "backproof/csv.hpp"

namespace tb {

const char* to_string(ExitReason r) {
    switch (r) {
        case ExitReason::Signal: return "signal";
        case ExitReason::StopLoss: return "stop_loss";
        case ExitReason::TakeProfit: return "take_profit";
        case ExitReason::TrailingStop: return "trailing_stop";
        case ExitReason::MaxBars: return "max_bars";
        case ExitReason::Reverse: return "reverse";
        case ExitReason::EndOfData: return "end_of_data";
    }
    return "unknown";
}

ParamValues default_params(const Program& prog) {
    ParamValues pv;
    for (const auto& p : prog.params) pv[p.name] = p.value;
    return pv;
}

Result<Signals> compute_signals(const Program& prog, const Bars& bars, const ParamValues& params, SeriesCache& cache) {
    Evaluator ev(bars, params, cache);
    Signals s;
    auto one = [&](const NodePtr& n, SeriesPtr& out) -> std::optional<Error> {
        if (!n) return std::nullopt;
        if (auto e = Evaluator::check(*n, prog)) return e;
        auto r = ev.eval(*n);
        if (!r) return r.error();
        out = r.value();
        return std::nullopt;
    };
    if (auto e = one(prog.entry_long, s.entry_long)) return *e;
    if (auto e = one(prog.exit_long, s.exit_long)) return *e;
    if (auto e = one(prog.entry_short, s.entry_short)) return *e;
    if (auto e = one(prog.exit_short, s.exit_short)) return *e;
    return s;
}

double infer_bars_per_year(const Bars& bars, std::size_t start, std::size_t end) {
    if (end <= start + 1) return 252.0;
    const double years = static_cast<double>(bars.ts[end - 1] - bars.ts[start]) / (365.25 * 86400.0);
    if (years <= 0) return 252.0;
    return static_cast<double>(end - start - 1) / years;
}

namespace {

enum class Pending { None, OpenLong, OpenShort, Close, MaxBarsClose, ReverseToLong, ReverseToShort };

inline bool sig_at(const SeriesPtr& s, std::size_t i) { return s && truthy((*s)[i]); }

}  // namespace

Metrics compute_metrics(const std::vector<double>& equity, const std::vector<Trade>& trades, const Bars& bars,
                        std::size_t start, double initial_capital) {
    Metrics m;
    const std::size_t n = equity.size();
    if (n == 0) return m;
    const std::size_t end = start + n;
    m.final_equity = equity.back();
    m.total_return = equity.back() / initial_capital - 1.0;
    m.bars_per_year = infer_bars_per_year(bars, start, end);
    m.years = n > 1 ? static_cast<double>(bars.ts[end - 1] - bars.ts[start]) / (365.25 * 86400.0) : 0.0;
    if (m.years > 0 && equity.back() > 0)
        m.cagr = std::pow(equity.back() / initial_capital, 1.0 / m.years) - 1.0;
    else if (equity.back() <= 0)
        m.cagr = -1.0;

    // Per-bar returns (first bar measured against initial capital).
    double mean = 0, m2 = 0, down2 = 0;
    std::size_t count = 0;
    double prev = initial_capital;
    for (double e : equity) {
        double r = prev > 0 ? e / prev - 1.0 : 0.0;
        prev = e;
        ++count;
        double d = r - mean;  // Welford's online variance
        mean += d / static_cast<double>(count);
        m2 += d * (r - mean);
        if (r < 0) down2 += r * r;
    }
    const double var = count > 1 ? m2 / static_cast<double>(count - 1) : 0.0;
    const double sd = std::sqrt(var);
    const double dd = std::sqrt(down2 / static_cast<double>(count));
    const double ann = std::sqrt(m.bars_per_year);
    m.volatility = sd * ann;
    m.sharpe = sd > 1e-12 ? mean / sd * ann : 0.0;
    m.sortino = dd > 1e-12 ? mean / dd * ann : 0.0;

    // Drawdown depth and longest underwater stretch.
    double peak = initial_capital;
    std::size_t peak_i = 0, longest = 0;
    bool underwater = false;
    for (std::size_t i = 0; i < n; ++i) {
        if (equity[i] >= peak) {
            peak = equity[i];
            peak_i = i;
            underwater = false;
        } else {
            underwater = true;
            m.max_drawdown = std::min(m.max_drawdown, equity[i] / peak - 1.0);
            longest = std::max(longest, i - peak_i);
        }
    }
    (void)underwater;
    m.max_dd_duration_bars = longest;
    m.calmar = m.max_drawdown < -1e-12 ? m.cagr / -m.max_drawdown : 0.0;

    // Trade statistics.
    m.num_trades = trades.size();
    double gross_win = 0, gross_loss = 0, held = 0, wins = 0, losses = 0;
    std::size_t nw = 0, nl = 0;
    std::size_t in_market = 0;
    m.best_trade = trades.empty() ? 0 : -1e300;
    m.worst_trade = trades.empty() ? 0 : 1e300;
    for (const auto& t : trades) {
        if (t.pnl > 0) { gross_win += t.pnl; wins += t.ret; ++nw; }
        else { gross_loss += -t.pnl; losses += t.ret; ++nl; }
        held += static_cast<double>(t.exit_bar - t.entry_bar + 1);
        in_market += t.exit_bar - t.entry_bar + 1;
        m.best_trade = std::max(m.best_trade, t.ret);
        m.worst_trade = std::min(m.worst_trade, t.ret);
        m.total_fees += t.fees;
    }
    if (!trades.empty()) {
        const double nt = static_cast<double>(trades.size());
        m.win_rate = static_cast<double>(nw) / nt;
        m.avg_win = nw ? wins / static_cast<double>(nw) : 0.0;
        m.avg_loss = nl ? losses / static_cast<double>(nl) : 0.0;
        m.profit_factor = gross_loss > 0 ? gross_win / gross_loss : (gross_win > 0 ? INFINITY : 0.0);
        m.expectancy = std::accumulate(trades.begin(), trades.end(), 0.0, [](double a, const Trade& t) { return a + t.ret; }) / nt;
        m.avg_bars_held = held / nt;
        m.exposure = std::min(1.0, static_cast<double>(in_market) / static_cast<double>(n));
    }
    return m;
}

BacktestResult simulate(const Program& prog, const Bars& bars, const Signals& sig, const BacktestConfig& cfg,
                        bool want_curve) {
    BacktestResult res;
    const std::size_t start = std::min(cfg.start, bars.size());
    const std::size_t end = std::min(cfg.end, bars.size());
    res.start = start;
    res.end = end;
    if (end <= start) {
        res.warnings.emplace_back("Empty simulation window");
        return res;
    }

    const double fee = cfg.fee_bps / 1e4;
    const double slip = cfg.slippage_bps / 1e4;
    const double size = prog.size.value_or(1.0);
    const bool shorts = prog.entry_short != nullptr;

    double cash = cfg.initial_capital;
    int side = 0;          // +1 long, -1 short, 0 flat
    double qty = 0;        // absolute units held
    Trade cur;
    double extreme = 0;    // highest high (long) / lowest low (short) since entry, for trailing stops
    Pending pending = Pending::None;
    bool blown = false;

    res.equity.reserve(end - start);
    auto equity_at = [&](double px) { return cash + side * qty * px; };

    auto open_position = [&](int s, std::size_t i, double ref_price) {
        double eq = cash;  // flat when opening
        if (eq <= 0) { blown = true; return; }
        double fill = ref_price * (1.0 + s * slip);
        double notional = eq * size / (1.0 + fee);
        qty = notional / fill;
        double f = notional * fee;
        if (s > 0) cash -= notional + f;
        else cash += notional - f;
        side = s;
        cur = Trade{};
        cur.side = s;
        cur.entry_bar = i;
        cur.entry_price = fill;
        cur.qty = qty;
        cur.fees = f;
        extreme = s > 0 ? fill : fill;
    };

    auto close_position = [&](std::size_t i, double ref_price, ExitReason why, bool apply_slip = true) {
        double fill = apply_slip ? ref_price * (1.0 - side * slip) : ref_price;
        double notional = qty * fill;
        double f = notional * fee;
        if (side > 0) cash += notional - f;
        else cash -= notional + f;
        cur.exit_bar = i;
        cur.exit_price = fill;
        cur.fees += f;
        cur.pnl = side * qty * (fill - cur.entry_price) - cur.fees;
        cur.ret = cur.pnl / (qty * cur.entry_price);
        cur.reason = why;
        res.trades.push_back(cur);
        side = 0;
        qty = 0;
    };

    for (std::size_t i = start; i < end; ++i) {
        // 1) Execute orders decided at the previous close, at this bar's open.
        if (pending != Pending::None && !blown) {
            const double o = bars.open[i];
            switch (pending) {
                case Pending::OpenLong: open_position(+1, i, o); break;
                case Pending::OpenShort: open_position(-1, i, o); break;
                case Pending::Close: close_position(i, o, ExitReason::Signal); break;
                case Pending::MaxBarsClose: close_position(i, o, ExitReason::MaxBars); break;
                case Pending::ReverseToLong: close_position(i, o, ExitReason::Reverse); open_position(+1, i, o); break;
                case Pending::ReverseToShort: close_position(i, o, ExitReason::Reverse); open_position(-1, i, o); break;
                case Pending::None: break;
            }
            pending = Pending::None;
        }

        // 2) Protective exits, checked intrabar.
        if (side != 0) {
            const double o = bars.open[i], h = bars.high[i], l = bars.low[i];
            const double ep = cur.entry_price;
            double stop = side > 0 ? -INFINITY : INFINITY;
            ExitReason stop_kind = ExitReason::StopLoss;
            if (prog.stop_loss) stop = ep * (1.0 - side * *prog.stop_loss);
            if (prog.trailing_stop) {
                double trail = extreme * (1.0 - side * *prog.trailing_stop);
                if ((side > 0 && trail > stop) || (side < 0 && trail < stop)) {
                    stop = trail;
                    stop_kind = ExitReason::TrailingStop;
                }
            }
            const double target = prog.take_profit ? ep * (1.0 + side * *prog.take_profit) : (side > 0 ? INFINITY : -INFINITY);

            bool done = false;
            if (side > 0) {
                if (o <= stop) { close_position(i, o, stop_kind); done = true; }
                else if (l <= stop) { close_position(i, stop, stop_kind); done = true; }
                else if (o >= target) { close_position(i, o, ExitReason::TakeProfit); done = true; }
                else if (h >= target) { close_position(i, target, ExitReason::TakeProfit); done = true; }
            } else {
                if (o >= stop) { close_position(i, o, stop_kind); done = true; }
                else if (h >= stop) { close_position(i, stop, stop_kind); done = true; }
                else if (o <= target) { close_position(i, o, ExitReason::TakeProfit); done = true; }
                else if (l <= target) { close_position(i, target, ExitReason::TakeProfit); done = true; }
            }
            if (!done) extreme = side > 0 ? std::max(extreme, h) : std::min(extreme, l);
        }

        // 3) Mark to market at the close.
        const double eq = equity_at(bars.close[i]);
        res.equity.push_back(eq);
        if (eq <= 0 && !blown) {
            blown = true;
            res.warnings.emplace_back("Account equity reached zero, so the strategy was liquidated");
            if (side != 0) close_position(i, bars.close[i], ExitReason::StopLoss, false);
        }

        // 4) Decide orders for the next bar's open.
        if (i + 1 >= end || blown) continue;
        const bool el = sig_at(sig.entry_long, i), es = shorts && sig_at(sig.entry_short, i);
        if (side > 0) {
            if (es) pending = Pending::ReverseToShort;
            else if (sig_at(sig.exit_long, i)) pending = Pending::Close;
            else if (prog.max_bars && i + 1 - cur.entry_bar >= static_cast<std::size_t>(*prog.max_bars)) pending = Pending::MaxBarsClose;
        } else if (side < 0) {
            if (el) pending = Pending::ReverseToLong;
            else if (sig_at(sig.exit_short, i)) pending = Pending::Close;
            else if (prog.max_bars && i + 1 - cur.entry_bar >= static_cast<std::size_t>(*prog.max_bars)) pending = Pending::MaxBarsClose;
        } else {
            if (el) pending = Pending::OpenLong;
            else if (es) pending = Pending::OpenShort;
        }
    }

    // Mark any open position at the final close (no exit costs) so it shows in the trade list.
    if (side != 0) {
        Trade t = cur;
        const double px = bars.close[end - 1];
        t.exit_bar = end - 1;
        t.exit_price = px;
        t.pnl = side * qty * (px - t.entry_price) - t.fees;
        t.ret = t.pnl / (qty * t.entry_price);
        t.reason = ExitReason::EndOfData;
        t.open = true;
        res.trades.push_back(t);
    }

    res.metrics = compute_metrics(res.equity, res.trades, bars, start, cfg.initial_capital);

    if (want_curve) {
        std::vector<double> bh(end - start);
        const double c0 = bars.close[start];
        for (std::size_t i = start; i < end; ++i) bh[i - start] = cfg.initial_capital * bars.close[i] / c0;
        res.benchmark = compute_metrics(bh, {}, bars, start, cfg.initial_capital);

        // Calendar-month returns from the equity curve.
        double month_open = cfg.initial_capital;
        int64_t py = 0; unsigned pm = 0;
        for (std::size_t i = start; i < end; ++i) {
            int64_t y; unsigned mo, d;
            civil_from_days(bars.ts[i] >= 0 ? bars.ts[i] / 86400 : (bars.ts[i] - 86399) / 86400, y, mo, d);
            if (i == start) { py = y; pm = mo; }
            if (y != py || mo != pm) {
                double close_prev = res.equity[i - 1 - start];
                res.monthly.push_back({static_cast<int>(py), static_cast<int>(pm), close_prev / month_open - 1.0});
                month_open = close_prev;
                py = y; pm = mo;
            }
        }
        res.monthly.push_back({static_cast<int>(py), static_cast<int>(pm), res.equity.back() / month_open - 1.0});

        const std::size_t nt = res.trades.size();
        if (nt == 0) res.warnings.emplace_back("No trades were taken because the entry rule was never true in this data");
        else if (nt < 20) res.warnings.emplace_back("Only " + std::to_string(nt) + " trades. That is too few to trust: aim for at least 30");
        if (end - start < 100) res.warnings.emplace_back("Fewer than 100 bars of data, so the metrics will be noisy");
    }
    return res;
}

}  // namespace tb
