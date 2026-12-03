#include "backproof/csv.hpp"

#include <algorithm>
#include <array>
#include <cctype>
#include <charconv>
#include <cstdlib>
#include <numeric>
#include <string>

namespace tb {

int64_t days_from_civil(int64_t y, unsigned m, unsigned d) noexcept {
    y -= m <= 2;
    const int64_t era = (y >= 0 ? y : y - 399) / 400;
    const unsigned yoe = static_cast<unsigned>(y - era * 400);
    const unsigned doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1;
    const unsigned doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    return era * 146097 + static_cast<int64_t>(doe) - 719468;
}

void civil_from_days(int64_t z, int64_t& y, unsigned& m, unsigned& d) noexcept {
    z += 719468;
    const int64_t era = (z >= 0 ? z : z - 146096) / 146097;
    const unsigned doe = static_cast<unsigned>(z - era * 146097);
    const unsigned yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    y = static_cast<int64_t>(yoe) + era * 400;
    const unsigned doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    const unsigned mp = (5 * doy + 2) / 153;
    d = doy - (153 * mp + 2) / 5 + 1;
    m = mp < 10 ? mp + 3 : mp - 9;
    y += (m <= 2);
}

namespace {

std::string_view trim(std::string_view s) {
    while (!s.empty() && (std::isspace(static_cast<unsigned char>(s.front())) || s.front() == '"' || s.front() == '\''))
        s.remove_prefix(1);
    while (!s.empty() && (std::isspace(static_cast<unsigned char>(s.back())) || s.back() == '"' || s.back() == '\''))
        s.remove_suffix(1);
    return s;
}

std::string lower(std::string_view s) {
    std::string out(s);
    for (auto& c : out) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    return out;
}

bool parse_uint(std::string_view s, unsigned& out) {
    if (s.empty()) return false;
    auto [p, ec] = std::from_chars(s.data(), s.data() + s.size(), out);
    return ec == std::errc() && p == s.data() + s.size();
}

// strtod-based parsing (from_chars for double is missing from some libc++ builds).
// Accepts thousands separators like "1,234.5" only when the column delimiter is not ','.
bool parse_double(std::string_view s, double& out) {
    s = trim(s);
    if (s.empty()) return false;
    char buf[64];
    std::size_t n = 0;
    for (char c : s) {
        if (c == '_' || c == ' ') continue;
        if (c == ',') continue;  // thousands separator inside a quoted / non-comma field
        if (n + 1 >= sizeof buf) return false;
        buf[n++] = c;
    }
    buf[n] = '\0';
    char* end = nullptr;
    out = std::strtod(buf, &end);
    return end == buf + n && n > 0 && std::isfinite(out);
}

int month_from_name(std::string_view s) {
    static constexpr std::array<const char*, 12> names = {"jan", "feb", "mar", "apr", "may", "jun",
                                                          "jul", "aug", "sep", "oct", "nov", "dec"};
    if (s.size() < 3) return 0;
    std::string l = lower(s.substr(0, 3));
    for (int i = 0; i < 12; ++i)
        if (l == names[static_cast<std::size_t>(i)]) return i + 1;
    return 0;
}

bool parse_time_of_day(std::string_view s, int64_t& secs) {
    // HH:MM[:SS[.fff]][Z|+hh:mm]  (timezone offsets are applied)
    secs = 0;
    if (s.empty()) return true;
    int64_t sign = 0, off = 0;
    for (std::size_t i = 0; i < s.size(); ++i) {
        char c = s[i];
        if (c == 'Z' || c == 'z') { s = s.substr(0, i); break; }
        if ((c == '+' || c == '-') && i >= 5) {
            std::string_view tz = s.substr(i + 1);
            unsigned th = 0, tm = 0;
            if (tz.size() >= 2 && parse_uint(tz.substr(0, 2), th)) {
                auto rest = tz.substr(2);
                if (!rest.empty() && rest.front() == ':') rest.remove_prefix(1);
                if (!rest.empty()) parse_uint(rest.substr(0, 2), tm);
                sign = (c == '+') ? 1 : -1;
                off = th * 3600 + tm * 60;
            }
            s = s.substr(0, i);
            break;
        }
    }
    unsigned parts[3] = {0, 0, 0};
    int idx = 0;
    std::size_t start = 0;
    for (std::size_t i = 0; i <= s.size() && idx < 3; ++i) {
        if (i == s.size() || s[i] == ':' || s[i] == '.') {
            if (!parse_uint(s.substr(start, i - start), parts[idx])) return false;
            ++idx;
            if (i < s.size() && s[i] == '.') break;  // drop fractional seconds
            start = i + 1;
        }
    }
    if (idx < 2 || parts[0] > 23 || parts[1] > 59 || parts[2] > 60) return false;
    secs = parts[0] * 3600 + parts[1] * 60 + parts[2] - sign * off;
    return true;
}

}  // namespace

bool parse_timestamp(std::string_view raw, int64_t& out) {
    std::string_view s = trim(raw);
    if (s.empty()) return false;

    // Pure number → epoch seconds or milliseconds (or microseconds).
    if (std::all_of(s.begin(), s.end(), [](char c) { return std::isdigit(static_cast<unsigned char>(c)) || c == '.'; })) {
        double v = 0;
        if (!parse_double(s, v)) return false;
        if (s.size() == 8 && s.find('.') == std::string_view::npos) {  // YYYYMMDD
            unsigned y = 0, m = 0, d = 0;
            if (parse_uint(s.substr(0, 4), y) && parse_uint(s.substr(4, 2), m) && parse_uint(s.substr(6, 2), d) &&
                m >= 1 && m <= 12 && d >= 1 && d <= 31 && y > 1800) {
                out = days_from_civil(y, m, d) * 86400;
                return true;
            }
        }
        if (v > 1e14) v /= 1e6;        // microseconds
        else if (v > 1e11) v /= 1e3;   // milliseconds
        out = static_cast<int64_t>(v);
        return true;
    }

    // Split date and time on 'T' or whitespace.
    std::size_t split = s.find_first_of("T ");
    std::string_view date = s.substr(0, split);
    std::string_view time = split == std::string_view::npos ? std::string_view{} : trim(s.substr(split + 1));

    // Tokenise date on - / . separators.
    std::string_view tok[3];
    int n = 0;
    std::size_t start = 0;
    for (std::size_t i = 0; i <= date.size(); ++i) {
        if (i == date.size() || date[i] == '-' || date[i] == '/' || date[i] == '.') {
            if (n == 3) return false;
            tok[n++] = date.substr(start, i - start);
            start = i + 1;
        }
    }
    if (n != 3) return false;

    unsigned y = 0, m = 0, d = 0;
    unsigned a = 0, b = 0, c = 0;
    if (tok[0].size() == 4 && parse_uint(tok[0], a)) {                 // YYYY-MM-DD
        y = a;
        if (!parse_uint(tok[1], m) && !(m = static_cast<unsigned>(month_from_name(tok[1])))) return false;
        if (!parse_uint(tok[2], d)) return false;
    } else if (tok[2].size() == 4 && parse_uint(tok[2], c)) {          // ??-??-YYYY
        y = c;
        if (int mn = month_from_name(tok[1]); mn > 0) {                // DD-Mon-YYYY (NSE)
            m = static_cast<unsigned>(mn);
            if (!parse_uint(tok[0], d)) return false;
        } else if (int mn0 = month_from_name(tok[0]); mn0 > 0) {        // Mon-DD-YYYY
            m = static_cast<unsigned>(mn0);
            if (!parse_uint(tok[1], d)) return false;
        } else {
            if (!parse_uint(tok[0], a) || !parse_uint(tok[1], b)) return false;
            // '/' is conventionally US (MM/DD/YYYY); '-' and '.' are DD-MM-YYYY.
            // If one side is > 12 the order is unambiguous.
            bool us = date.find('/') != std::string_view::npos;
            if (a > 12) us = false;
            if (b > 12) us = true;
            m = us ? a : b;
            d = us ? b : a;
        }
    } else {
        return false;
    }
    if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1800 || y > 2400) return false;

    int64_t tod = 0;
    if (!parse_time_of_day(time, tod)) return false;
    out = days_from_civil(y, m, d) * 86400 + tod;
    return true;
}

namespace {

std::vector<std::string_view> split_line(std::string_view line, char delim) {
    std::vector<std::string_view> out;
    std::size_t start = 0;
    bool quoted = false;
    for (std::size_t i = 0; i <= line.size(); ++i) {
        if (i < line.size() && line[i] == '"') quoted = !quoted;
        if (i == line.size() || (line[i] == delim && !quoted)) {
            out.push_back(line.substr(start, i - start));
            start = i + 1;
        }
    }
    return out;
}

char detect_delimiter(std::string_view header) {
    const char candidates[] = {',', ';', '\t', '|'};
    char best = ',';
    std::size_t best_count = 0;
    for (char c : candidates) {
        auto cnt = static_cast<std::size_t>(std::count(header.begin(), header.end(), c));
        if (cnt > best_count) { best = c; best_count = cnt; }
    }
    return best;
}

struct Columns {
    int time = -1, open = -1, high = -1, low = -1, close = -1, adj_close = -1, volume = -1;
};

Columns map_columns(const std::vector<std::string_view>& header) {
    Columns c;
    for (int i = 0; i < static_cast<int>(header.size()); ++i) {
        std::string h = lower(trim(header[static_cast<std::size_t>(i)]));
        // Strip common decorations: "open price", "close*", "<open>".
        h.erase(std::remove_if(h.begin(), h.end(), [](char ch) { return ch == '*' || ch == '<' || ch == '>'; }), h.end());
        auto is = [&](std::initializer_list<const char*> names) {
            return std::any_of(names.begin(), names.end(), [&](const char* n) { return h == n; });
        };
        if (c.time < 0 && is({"date", "time", "timestamp", "datetime", "open time", "open_time", "opentime", "date/time",
                             "trade date", "trading date", "ch_timestamp", "day", "dt", "unix"}))
            c.time = i;
        else if (c.open < 0 && is({"open", "open price", "o", "ch_opening_price", "opening price"})) c.open = i;
        else if (c.high < 0 && is({"high", "high price", "h", "ch_trade_high_price", "high_price"})) c.high = i;
        else if (c.low < 0 && is({"low", "low price", "l", "ch_trade_low_price", "low_price"})) c.low = i;
        else if (c.close < 0 && is({"close", "close price", "c", "ch_closing_price", "closing price", "last", "price", "ltp"}))
            c.close = i;
        else if (c.adj_close < 0 && is({"adj close", "adj_close", "adjclose", "adjusted close"})) c.adj_close = i;
        else if (c.volume < 0 && is({"volume", "vol", "v", "total traded quantity", "tottrdqty", "ch_tot_traded_qty",
                                     "volume btc", "volume usdt", "shares traded", "qty"}))
            c.volume = i;
    }
    return c;
}

}  // namespace

Result<Bars> parse_csv(std::string_view text, CsvInfo* info_out) {
    CsvInfo info;
    // Strip UTF-8 BOM.
    if (text.size() >= 3 && static_cast<unsigned char>(text[0]) == 0xEF && static_cast<unsigned char>(text[1]) == 0xBB &&
        static_cast<unsigned char>(text[2]) == 0xBF)
        text.remove_prefix(3);

    std::vector<std::string_view> lines;
    {
        std::size_t start = 0;
        for (std::size_t i = 0; i <= text.size(); ++i) {
            if (i == text.size() || text[i] == '\n') {
                std::string_view l = text.substr(start, i - start);
                if (!l.empty() && l.back() == '\r') l.remove_suffix(1);
                if (!trim(l).empty()) lines.push_back(l);
                start = i + 1;
            }
        }
    }
    if (lines.size() < 2) return make_error("CSV needs a header row and at least one data row");

    info.delimiter = detect_delimiter(lines[0]);
    auto header = split_line(lines[0], info.delimiter);
    Columns col = map_columns(header);

    // Headerless Binance kline export: open_time,open,high,low,close,volume,...
    bool headerless = false;
    if (col.close < 0) {
        int64_t probe = 0;
        if (header.size() >= 6 && parse_timestamp(header[0], probe)) {
            headerless = true;
            col = Columns{0, 1, 2, 3, 4, -1, 5};
        }
    }
    if (col.time < 0) return make_error("Could not find a date/time column (expected a header like 'date' or 'timestamp')");
    if (col.close < 0 && col.adj_close >= 0) col.close = col.adj_close;
    if (col.close < 0) return make_error("Could not find a 'close' column");
    info.had_volume = col.volume >= 0;

    Bars bars;
    bars.reserve(lines.size());
    const int max_col = std::max({col.time, col.open, col.high, col.low, col.close, col.volume});

    for (std::size_t li = headerless ? 0 : 1; li < lines.size(); ++li) {
        auto f = split_line(lines[li], info.delimiter);
        ++info.rows_read;
        if (static_cast<int>(f.size()) <= max_col) { ++info.rows_dropped; continue; }
        auto field = [&](int idx) { return f[static_cast<std::size_t>(idx)]; };

        int64_t t = 0;
        double c = 0;
        if (!parse_timestamp(field(col.time), t) || !parse_double(field(col.close), c) || c <= 0) {
            ++info.rows_dropped;
            continue;
        }
        double o = c, h = c, l = c, v = 0;
        if (col.open >= 0 && (!parse_double(field(col.open), o) || o <= 0)) o = c;
        if (col.high >= 0 && (!parse_double(field(col.high), h) || h <= 0)) h = std::max(o, c);
        if (col.low >= 0 && (!parse_double(field(col.low), l) || l <= 0)) l = std::min(o, c);
        if (col.volume >= 0 && !parse_double(field(col.volume), v)) v = 0;
        // Repair inconsistent rows rather than dropping them.
        h = std::max({h, o, c});
        l = std::min({l, o, c});
        bars.push(t, o, h, l, c, v);
    }
    if (bars.empty()) return make_error("No valid rows found. Check that prices are numbers and dates are in a standard format");

    // Sort by time (many exports, e.g. NSE, are newest-first) and drop duplicate timestamps.
    std::vector<std::size_t> idx(bars.size());
    std::iota(idx.begin(), idx.end(), 0);
    std::stable_sort(idx.begin(), idx.end(), [&](std::size_t a, std::size_t b) { return bars.ts[a] < bars.ts[b]; });
    Bars sorted;
    sorted.reserve(bars.size());
    for (std::size_t k = 0; k < idx.size(); ++k) {
        std::size_t i = idx[k];
        if (!sorted.empty() && sorted.ts.back() == bars.ts[i]) {
            ++info.duplicates;  // keep the later row
            sorted.ts.pop_back(); sorted.open.pop_back(); sorted.high.pop_back();
            sorted.low.pop_back(); sorted.close.pop_back(); sorted.volume.pop_back();
        }
        sorted.push(bars.ts[i], bars.open[i], bars.high[i], bars.low[i], bars.close[i], bars.volume[i]);
    }
    if (info_out) *info_out = info;
    return sorted;
}

}  // namespace tb
