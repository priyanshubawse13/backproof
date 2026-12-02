// WebAssembly entry points (wasm32-wasi reactor). The JS side owns string
// buffers via tb_alloc/tb_free; results are returned as a pointer to a
// NUL-terminated UTF-8 JSON string that stays valid until the next call.
// OHLCV columns are exposed zero-copy: JS wraps them in Float64Arrays directly
// over linear memory instead of shipping them through JSON.
#include <cstdlib>
#include <cstring>
#include <string>
#include <string_view>

#include "tapebench/api.hpp"

#define TB_EXPORT(name) extern "C" __attribute__((export_name(#name), visibility("default")))

namespace {
tb::api::Session g_session;
std::string g_result;
std::vector<double> g_ts;  // timestamps as doubles for JS (exact up to 2^53)

const char* emit(std::string s) {
    g_result = std::move(s);
    return g_result.c_str();
}
}  // namespace

TB_EXPORT(tb_alloc) void* tb_alloc(std::size_t n) { return std::malloc(n == 0 ? 1 : n); }
TB_EXPORT(tb_free) void tb_free(void* p) { std::free(p); }

TB_EXPORT(tb_load) const char* tb_load(const char* csv, std::size_t len) {
    auto out = tb::api::load(g_session, std::string_view(csv, len));
    g_ts.assign(g_session.bars.ts.begin(), g_session.bars.ts.end());
    return emit(std::move(out));
}

TB_EXPORT(tb_check) const char* tb_check(const char* src, std::size_t len) {
    return emit(tb::api::check(std::string_view(src, len)));
}

TB_EXPORT(tb_run) const char* tb_run(const char* src, std::size_t len, const char* opt, std::size_t opt_len) {
    return emit(tb::api::run(g_session, std::string_view(src, len), std::string_view(opt, opt_len)));
}

TB_EXPORT(tb_sweep) const char* tb_sweep(const char* src, std::size_t len, const char* opt, std::size_t opt_len) {
    return emit(tb::api::sweep(g_session, std::string_view(src, len), std::string_view(opt, opt_len), 1));
}

TB_EXPORT(tb_bar_count) std::size_t tb_bar_count() { return g_session.bars.size(); }

// field: 0=time 1=open 2=high 3=low 4=close 5=volume
TB_EXPORT(tb_column) const double* tb_column(int field) {
    const auto& b = g_session.bars;
    switch (field) {
        case 0: return g_ts.data();
        case 1: return b.open.data();
        case 2: return b.high.data();
        case 3: return b.low.data();
        case 4: return b.close.data();
        case 5: return b.volume.data();
        default: return nullptr;
    }
}
