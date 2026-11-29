# Pepsiman Recompiled

Pepsiman Recompiled is a WebAssembly-first recompilation project for the
PlayStation game *Pepsiman*. Version 1.0 runs the original game logic directly
in a modern browser and adds an optional quality-of-life layer around it.

The browser/PWA build is the primary release platform. Native builds remain
useful for framework development and debugging, but they are not maintained as
v1 product targets across macOS, Windows, and Linux.

This repository includes the MIT-licensed PCSX-Redux OpenBIOS replacement. It
does **not** include the game disc, extracted game executable, generated game
code, memory cards, or save states. You must supply a legally obtained copy of
the Pepsiman disc yourself.

Built with [PSXRecomp](https://github.com/mstan/psxrecomp).

## Version 1.0

- WebAssembly browser build and installable offline PWA
- Persistent keyboard remapping, controller detection, and SDL gamepad support
- Automatic browser memory-card persistence with raw card import/export
- Persistent Original, Enhanced, and Custom QoL settings, including optional
  fast boot, 2x CD loading, low-latency input, 60 FPS smoothing, pause, and
  output filtering
- Enhanced in-level pause menu with Resume, Restart Level, Level Select, and
  Return to Title actions, plus persistent scene unlocks
- Experimental opt-in 16:9 presentation with 4:3 FMV pillarboxing
- Optional subpixel geometry correction to reduce PS1 vertex wobble and seams
- Perspective texture correction enabled by Enhanced to reduce affine warping and swimming
- Bundled open-source BIOS; bring only your own CUE/BIN disc files

The PWA can run in compatible Chromium-based browsers on desktop and Android.
There is no separate Android APK. Safari, Firefox, individual controller models,
fully validated widescreen gameplay, and a true higher-rate game-logic mode are
not v1 release targets.

## Source setup

Clone with submodules:

```sh
git clone --recurse-submodules https://github.com/kem0x/RepsiMan.git
cd RepsiMan
```

Place your own extracted game files where `game.toml` expects them, then
generate the ignored recompilation output:

```sh
cmake -S psxrecomp/recompiler -B psxrecomp/recompiler/build -G Ninja \
  -DCMAKE_BUILD_TYPE=Release
cmake --build psxrecomp/recompiler/build
psxrecomp/recompiler/build/psxrecomp-game --config game.toml
```

For a read-only extraction and a complete local browser build from a raw data
track, follow [Build and run from a local disc](web/local-disc-build.md).
The browser asks each player for their own disc files locally.

## Developer-only native reference build

This build is useful for runtime debugging. It is best-effort and is not one of
the maintained v1 distribution targets.

```sh
cmake -S . -B build -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build build
./build/Pepsiman_Recompiled
```

## Web build

Activate Emscripten and run:

```sh
emcmake cmake -S . -B build-web -G Ninja \
  -DCMAKE_BUILD_TYPE=Release \
  -DPSX_LAUNCHER=OFF \
  -DPSX_DEBUG_TOOLS=OFF
cmake --build build-web -j4
python3 web/serve.py
```

Open <http://127.0.0.1:8080/Pepsiman_Recompiled.html>. Do not open the HTML file
directly; the threaded build needs the headers supplied by `web/serve.py`.

The browser build includes controller support, remapping, local saves,
remembered files, per-scene personal bests, optional online rankings, widescreen,
60 FPS smoothing, and optional QoL settings. See
[web/README.md](web/README.md) for detailed browser and LAN testing notes.

## Deploy to Cloudflare Pages

After completing the web build, authenticate Wrangler and create a Pages
project. Choose your own project name; creation is only needed once:

```sh
export CF_PAGES_PROJECT="your-project-name"
npx wrangler login
npx wrangler pages project create "$CF_PAGES_PROJECT" --production-branch main
```

Package and deploy the public browser build:

```sh
scripts/package-web.sh
npx wrangler d1 migrations apply pepsiman-leaderboard --remote
npx wrangler pages deploy dist-web --project-name "$CF_PAGES_PROJECT" --branch main
```

The package script copies only the public shell, JavaScript runtime, WASM module,
redistributable OpenBIOS images, PWA metadata/icons, social card, and required
Pages routing and headers. Static assets remain on Cloudflare Pages and do not
invoke a Function. Only `/api/*` is routed to the leaderboard Function and D1
binding. The script rejects a missing build and never copies `.data`, proprietary
BIOS images, CUE, or game BIN files.

Add a custom domain from the Pages project's **Custom domains** settings in the
Cloudflare dashboard. Keep the generated `_headers` file: its COOP/COEP headers
are required by the threaded WebAssembly build.

## Licensing and game assets

The pinned PSXRecomp framework is licensed under the PolyForm Noncommercial
License 1.0.0. Because that license restricts commercial use, this project
should currently be described as **source-available for noncommercial use**, not
as OSI-approved open-source software. This repository's original files do not yet have
an explicit license; no license is granted merely by making the repository
public.

The bundled OpenBIOS binaries are built from the pinned PCSX-Redux source and
distributed under the MIT license; provenance and checksums are recorded in
[`third_party/openbios/README.md`](third_party/openbios/README.md).

*Pepsiman*, PlayStation, and related names and assets belong to their respective
owners. This is an unofficial preservation and engineering project and is not
affiliated with or endorsed by them.
