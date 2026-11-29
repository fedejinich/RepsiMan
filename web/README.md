# Pepsiman WebAssembly build

This target runs the recompiled PS1 runtime in a browser worker, presents the
software-rendered framebuffer through an HTML canvas, and sends queued SPU audio
through Web Audio. It is the primary Pepsiman Recompiled v1 release target. The
normal build contains the redistributable PCSX-Redux OpenBIOS replacement, but
does not contain the game disc.

Built with [PSXRecomp](https://github.com/mstan/psxrecomp).

## Build

Install/activate Emscripten, then configure a release build without the native
launcher:

```sh
source "$HOME/.local/share/emsdk/emsdk_env.sh"
emcmake cmake -S . -B build-web -G Ninja \
  -DCMAKE_BUILD_TYPE=Release \
  -DPSX_LAUNCHER=OFF \
  -DPSX_DEBUG_TOOLS=OFF
cmake --build build-web -j4
```

Serve it with the included local server:

```sh
python3 web/serve.py
```

Open <http://127.0.0.1:8080/Pepsiman_Recompiled.html>. Choose the CUE and every
BIN track together, then press **Start game**. No proprietary PS1 BIOS is needed.
Chromium-based browsers remember permission-backed file handles in IndexedDB;
later visits restore them automatically or show **Reconnect saved files** if
permission needs to be renewed. Other browsers retain the normal per-session
file picker fallback.
The **Controls** panel supports persistent Player 1 keyboard remapping before
or during play and reports any browser-visible controller. Standard gamepads
use the normal south/east/west/north PlayStation face-button layout.

The **Saves** panel automatically persists both raw PlayStation memory cards in
IndexedDB. It can import a 128 KiB `.mcd`/`.mcr` card before launch and export
either slot at any time. Export important progress before clearing site data or
moving to a different browser profile.

The packaged browser build is also an installable offline PWA. Its service
worker caches the public HTML, JavaScript, WebAssembly, OpenBIOS, manifest, and
icon files. Game-disc files are never cached; installed sessions continue to
use the user's local files or remembered file handles.

The **Settings** panel stores optional QoL choices in the browser. **Enhanced**
is the fresh-install default and enables fast boot, conservative 2x CD loading,
low-latency input, 60 FPS smoothing, focus pause, and widescreen. **Original**
restores the standard boot, loading, and 4:3 presentation behavior; changing an
individual switch selects **Custom**. Separate switches control
memory-card autosave and remembered game-file handles. Options
labelled **Next launch** are written into the generated runtime configuration
when the game starts. The
toolbar **Pause** button (or Start during a level) opens an enhanced menu and
freezes the guest at a frame boundary without advancing it in the background.
The menu supports Resume, Restart Level, Level Select, and Return to Title with
keyboard, mouse, or a standard gamepad. Restart and Level Select use Pepsiman's
native Free Play scene loader. Level Select begins with Stage 1 Scene 1 and
unlocks each following scene as it is completed; those unlocks persist in this
browser separately from the original memory card. Finishing a replay returns
to the enhanced picker with the newly reached scene available. Normal campaign
scene transitions also unlock exactly the next scene.

The live **60 FPS smoothing** option detects Pepsiman's original repeated
30 FPS gameplay images and uses the spare vblank to show a temporal midpoint.
It does not alter the guest simulation, physics, timers, or audio. FMVs and
already-60 Hz content stay on their original presentation path. Smoothing adds
one display frame of visual latency.

The **Widescreen** switch selects the framework's experimental 16:9 world-view
path while keeping OpenBIOS screens and FMVs at their original 4:3 aspect. It is
part of the Enhanced preset; Original switches presentation back to faithful
4:3.

The optional **Geometry correction** switch renders GTE-matched 3D polygons
with retained subpixel projection precision in a 2x internal surface. It is a
visual-only, next-launch option: native PS1 coordinates, collision, game logic,
HUD, and sprites remain unchanged. It is off by default while each scene is
validated for mismatched or missing polygons.

The independent **Texture correction** switch records projection depth when an
SXY register is stored into the exact GPU packet address with `SWC2`, then
recovers it from that same address during DMA submission. This preserves depth
through ordering-table reordering and avoids coordinate-based cross-object
matches. CPU-built screen-space UI and sprites continue through the original
affine path.

The custom server is required: browser pthreads need the COOP/COEP headers it
adds. Opening the HTML file directly with `file://` will not work.

## Private automated test build

For local development only, the linker can preload the `PEPSIMAN/` directory
from the project root:

```sh
emcmake cmake -S . -B build-web -G Ninja \
  -DCMAKE_BUILD_TYPE=Release \
  -DPSX_LAUNCHER=OFF \
  -DPSX_DEBUG_TOOLS=OFF \
  -DPEPSIMAN_WEB_PRELOAD_TEST_ASSETS=ON
cmake --build build-web -j4
```

This private test build uses `?preloaded-test-assets` and a roughly 207 MiB
`.data` file containing copyrighted game assets. The friends server does not
serve `.data` files. Use the local file picker with `web/serve.py` and turn
preloading off before making a package.

Append `&mute-test-audio` to a private test URL to force SDL's dummy audio
driver. Use this for automated capture and regression work that must remain
silent; it is not exposed in the public settings UI.

Private test pages also expose held Start and Japanese Confirm/Circle inputs.
Unlike synthetic browser taps, these hooks remain active across Pepsiman's 30 Hz
controller sampling window and are suitable for deterministic menu automation.
**Test Stage 1** exercises the same native Free Play transition used by Restart
and Level Select and waits for the runtime's explicit level-action completion
signal.

## Time trial development

The scene timer counts emulated PlayStation VBLANKs, so host slowdown does not
change a result. Stage 1-1 has no delivery receipt, personal best, or ranking:
the pinned runtime can signal a clear after the last life is lost. Its older
Stage 1-1 times stay on disk but are not displayed or submitted for recovery.
Other scenes store eligible personal bests in the browser's local storage. Players can optionally load community rankings and submit
eligible clears. The production package routes only `/api/*` through a Pages
Function backed by D1; HTML, WebAssembly, JavaScript, images, and other game
assets remain static Pages requests.

### Share a local friends board

Friends who open the same `web/serve.py` instance share one SQLite leaderboard.
Each scene, route, and ruleset has its own top ten. The server starts with no
scores. A player must submit an eligible result with a single-use ticket from
that run. A slower time does not replace the player's best. Ticks come from
the browser, not from an independent replay verifier. Use the board with
people you trust.

Scene 1-1 is read-only on the local server and on Pages. Previous scores keep
their ranks. Unused tickets for that scene cannot submit a score. Pages also
rejects a recovery batch containing 1-1 without importing any of its entries.

By default the server stores `kusneman/leaderboard.sqlite3` under
`$XDG_STATE_HOME`, or under `~/.local/state` if unset. Keep that file across
rebuilds and restarts. Use `--leaderboard-db /private/path/ranking.sqlite3`
to choose a different file outside `--dir`. Behind an HTTPS reverse proxy,
set `--public-origin https://your-games-host.example` to the exact origin
players open, without a path or trailing slash. Without a proxy the server
checks the browser's origin against the request host and its own scheme.

To test without submitting to your real board, run the following command
with the [browser verification environment](local-disc-build.md#verify-the-first-scene).
It starts local servers with temporary databases and two separate Chrome profiles.

```sh
private/verify-venv/bin/python scripts/test-friends-board.py -v
```

## Test from another device on the LAN

Choose the disc files on each device. The server does not serve a disc,
a private preload bundle, or a directory listing. Old commands that pass
`--assets-dir` or `--token` still start the server but no longer share files.
Browser threads require HTTPS. Install a trusted certificate on the device.

```sh
python3 web/serve.py --host 0.0.0.0 --port 8443 \
  --dir dist-web --cert web/certs/server.crt --key web/certs/server.key
```

Open `https://<mac-ip>:8443/` on the phone. Keep the server on a trusted
private network and stop it after testing.

## Current MVP limitations

- Tested in a Chromium-based browser on macOS. Compatible Chromium-based Android
  browsers are the mobile route; there is no separately maintained Android APK.
  Safari, Firefox, and other desktop browsers still need validation.
- The complete disc is retained in browser-managed memory for each session.
  Range-backed/streaming disc access is the next major web optimization; disc
  tracks no longer consume the WASM gameplay heap.
- Memory cards persist per browser origin. Cross-browser or cross-device
  transfer currently requires manual export/import.
- Level-select unlocks are device-local browser data and currently have no
  import/export format.
- Enhanced defaults to the experimental 16:9 software path and texture
  correction; Original restores faithful 4:3 and affine texture mapping.
  Geometry correction remains optional; WebGL, more internal scale choices,
  and game-wide visual validation remain later work.
- Keyboard remapping and SDL's browser gamepad path are available. Individual
  controller models still need hands-on mapping tests.

Native builds remain available to framework developers as a debugging/reference
path. They are not maintained as v1 end-user targets across desktop platforms.
