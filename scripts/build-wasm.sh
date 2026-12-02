#!/usr/bin/env bash
# Builds engine/ to WebAssembly (wasm32-wasi reactor) using Zig's bundled clang + libc++.
# Requires: pip install ziglang   (no Emscripten needed)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${1:-$ROOT/web/public/tapebench.wasm}"
ZIG="${ZIG:-python3 -m ziglang}"
mkdir -p "$(dirname "$OUT")"
$ZIG c++ -target wasm32-wasi -std=c++20 -O3 -flto -fno-exceptions -fno-rtti -DNDEBUG \
  -mexec-model=reactor -mbulk-memory -mnontrapping-fptoint -msign-ext \
  -I "$ROOT/engine/include" \
  "$ROOT"/engine/src/*.cpp "$ROOT/engine/wasm/bindings.cpp" \
  -Wl,--strip-all -Wl,--gc-sections -Wl,-z,stack-size=1048576 \
  -o "$OUT"
echo "built $OUT ($(du -h "$OUT" | cut -f1))"
