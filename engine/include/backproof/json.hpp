// Minimal, allocation-friendly JSON writer (no external dependencies).
#pragma once

#include <cmath>
#include <cstdio>
#include <string>
#include <string_view>

namespace tb {

class JsonWriter {
public:
    JsonWriter() { out_.reserve(4096); }

    JsonWriter& begin_object() { sep(); out_ += '{'; first_ = true; return *this; }
    JsonWriter& end_object() { out_ += '}'; first_ = false; return *this; }
    JsonWriter& begin_array() { sep(); out_ += '['; first_ = true; return *this; }
    JsonWriter& end_array() { out_ += ']'; first_ = false; return *this; }

    JsonWriter& key(std::string_view k) {
        sep();
        str_raw(k);
        out_ += ':';
        first_ = true;  // suppress the comma before the value
        return *this;
    }

    JsonWriter& value(double v, int precision = 10) {
        sep();
        if (!std::isfinite(v)) { out_ += "null"; return *this; }
        char buf[40];
        int n = std::snprintf(buf, sizeof buf, "%.*g", precision, v);
        out_.append(buf, static_cast<std::size_t>(n));
        return *this;
    }
    JsonWriter& value(long long v) { sep(); out_ += std::to_string(v); return *this; }
    JsonWriter& value(int v) { return value(static_cast<long long>(v)); }
    JsonWriter& value(std::size_t v) { return value(static_cast<long long>(v)); }
    JsonWriter& value(bool v) { sep(); out_ += v ? "true" : "false"; return *this; }
    JsonWriter& value(std::string_view s) { sep(); str_raw(s); return *this; }
    JsonWriter& value(const char* s) { return value(std::string_view(s)); }
    JsonWriter& null() { sep(); out_ += "null"; return *this; }

    template <typename T>
    JsonWriter& kv(std::string_view k, T v) { key(k); return value(v); }

    [[nodiscard]] const std::string& str() const { return out_; }
    std::string take() { return std::move(out_); }

private:
    void sep() {
        if (!first_) out_ += ',';
        first_ = false;
    }
    void str_raw(std::string_view s) {
        out_ += '"';
        for (char c : s) {
            switch (c) {
                case '"': out_ += "\\\""; break;
                case '\\': out_ += "\\\\"; break;
                case '\n': out_ += "\\n"; break;
                case '\r': out_ += "\\r"; break;
                case '\t': out_ += "\\t"; break;
                default:
                    if (static_cast<unsigned char>(c) < 0x20) {
                        char buf[8];
                        std::snprintf(buf, sizeof buf, "\\u%04x", c);
                        out_ += buf;
                    } else {
                        out_ += c;
                    }
            }
        }
        out_ += '"';
    }

    std::string out_;
    bool first_ = true;
};

}  // namespace tb
