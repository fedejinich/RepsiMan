#!/bin/sh
# Build for personal use. The resulting WASM contains recompiled game logic.
set -eu

if [ "$#" -ne 1 ]; then
    echo "usage: $0 '/path/to/Pepsiman (Japan) (Track 1).bin'" >&2
    exit 2
fi
track=$(realpath "$1")
cd "$(dirname "$0")/.."
command -v emcmake >/dev/null || { echo 'Activate Emscripten 4.0.23 first.' >&2; exit 1; }
git submodule update --init psxrecomp
python3 scripts/extract-boot-exe.py "$track"
cmake -S psxrecomp/recompiler -B private/recompiler -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build private/recompiler --target psxrecomp-game -j4
private/recompiler/psxrecomp-game --config game.toml
emcmake cmake -S . -B build-web -G Ninja -DCMAKE_BUILD_TYPE=Release \
    -DPSX_LAUNCHER=OFF -DPSX_DEBUG_TOOLS=OFF -DPEPSIMAN_WEB_PRELOAD_TEST_ASSETS=OFF
cmake --build build-web -j4
scripts/package-web.sh
printf '%s\n' 'Local runtime: python3 web/serve.py --host 127.0.0.1 --dir dist-web' \
    'Open http://127.0.0.1:8080/ and select the CUE and all BINs. Do not distribute dist-web.'
