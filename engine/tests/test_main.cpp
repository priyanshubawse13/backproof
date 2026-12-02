#include <cstring>

#include "test.hpp"

int main(int argc, char** argv) {
    const char* filter = argc > 1 ? argv[1] : nullptr;
    int run = 0;
    for (const auto& c : tbt::registry()) {
        if (filter && !std::strstr(c.name, filter)) continue;
        tbt::current() = c.name;
        int before = tbt::failures();
        c.fn();
        ++run;
        std::printf("%s %s\n", tbt::failures() == before ? "  ok  " : "  FAIL", c.name);
    }
    std::printf("\n%d tests, %d failed checks\n", run, tbt::failures());
    return tbt::failures() == 0 ? 0 : 1;
}
