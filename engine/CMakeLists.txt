cmake_minimum_required(VERSION 3.20)
project(tapebench LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)

if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()

option(TB_SANITIZE "Build with AddressSanitizer + UndefinedBehaviorSanitizer" OFF)

add_library(tapebench_core
  src/csv.cpp
  src/lang.cpp
  src/indicators.cpp
  src/evaluator.cpp
  src/backtest.cpp
  src/optimizer.cpp
  src/api.cpp)
target_include_directories(tapebench_core PUBLIC include)
# The engine never throws: it targets WebAssembly without an exception runtime.
target_compile_options(tapebench_core PRIVATE -Wall -Wextra -Wpedantic -Wshadow -Wconversion -Wno-sign-conversion -fno-exceptions)

find_package(Threads REQUIRED)
target_link_libraries(tapebench_core PUBLIC Threads::Threads)

if(TB_SANITIZE)
  add_compile_options(-fsanitize=address,undefined -fno-omit-frame-pointer)
  add_link_options(-fsanitize=address,undefined)
  target_compile_options(tapebench_core PRIVATE -fsanitize=address,undefined -fno-omit-frame-pointer)
  target_link_options(tapebench_core PUBLIC -fsanitize=address,undefined)
endif()

add_executable(tapebench cli/main.cpp)
target_link_libraries(tapebench PRIVATE tapebench_core)

add_executable(tapebench_tests tests/test_main.cpp tests/test_csv.cpp tests/test_lang.cpp
               tests/test_indicators.cpp tests/test_backtest.cpp)
target_link_libraries(tapebench_tests PRIVATE tapebench_core)

add_executable(tapebench_bench bench/bench.cpp)
target_link_libraries(tapebench_bench PRIVATE tapebench_core)

enable_testing()
add_test(NAME unit COMMAND tapebench_tests)
