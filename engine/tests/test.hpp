// A tiny self-contained test harness (no third-party dependencies, so the
// suite builds anywhere the engine builds — including offline CI caches).
#pragma once

#include <cmath>
#include <cstdio>
#include <functional>
#include <string>
#include <vector>

namespace tbt {

struct Case {
    const char* name;
    std::function<void()> fn;
};

inline std::vector<Case>& registry() {
    static std::vector<Case> r;
    return r;
}
inline int& failures() {
    static int f = 0;
    return f;
}
inline const char*& current() {
    static const char* c = "";
    return c;
}

struct Registrar {
    Registrar(const char* name, std::function<void()> fn) { registry().push_back({name, std::move(fn)}); }
};

inline void fail(const char* file, int line, const std::string& msg) {
    ++failures();
    std::fprintf(stderr, "  FAIL [%s] %s:%d: %s\n", current(), file, line, msg.c_str());
}

}  // namespace tbt

#define TB_CAT2(a, b) a##b
#define TB_CAT(a, b) TB_CAT2(a, b)
#define TEST(name)                                                                \
    static void TB_CAT(test_fn_, __LINE__)();                                     \
    static ::tbt::Registrar TB_CAT(test_reg_, __LINE__)(name, TB_CAT(test_fn_, __LINE__)); \
    static void TB_CAT(test_fn_, __LINE__)()

#define CHECK(cond)                                                               \
    do {                                                                          \
        if (!(cond)) ::tbt::fail(__FILE__, __LINE__, "CHECK(" #cond ")");         \
    } while (0)

#define CHECK_NEAR(a, b, eps)                                                     \
    do {                                                                          \
        double _a = (a), _b = (b);                                                \
        if (!(std::abs(_a - _b) <= (eps)) && !(std::isnan(_a) && std::isnan(_b))) { \
            char _buf[256];                                                       \
            std::snprintf(_buf, sizeof _buf, "%s = %.10g, expected %s = %.10g", #a, _a, #b, _b); \
            ::tbt::fail(__FILE__, __LINE__, _buf);                                \
        }                                                                         \
    } while (0)

#define REQUIRE(cond)                                                             \
    do {                                                                          \
        if (!(cond)) { ::tbt::fail(__FILE__, __LINE__, "REQUIRE(" #cond ")"); return; } \
    } while (0)
