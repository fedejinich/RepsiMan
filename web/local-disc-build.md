# Build and run from a local disc

Run this from a dedicated checkout. The data track must be the raw MODE2/2352 track from a Pepsiman SLPS-01762 disc. Use the same disc for compilation and for play. The Spanish Patched disc uses Japanese filenames.

Install Python 3, Git, CMake, Ninja and a native C++ compiler. Activate Emscripten 4.0.23. For a checkout-local SDK on macOS:

```sh
mkdir -p private
git clone https://github.com/emscripten-core/emsdk.git private/emsdk
git -C private/emsdk checkout d3a67802e546498930eafea3ce81e95cfe68cc80
private/emsdk/emsdk install 4.0.23
private/emsdk/emsdk activate 4.0.23
source private/emsdk/emsdk_env.sh
```

Build and serve on loopback:

```sh
DISC="$HOME/Downloads/Pepsiman (Spanish Patched)"
scripts/build-local-disc.sh "$DISC/Pepsiman (Japan) (Track 1).bin"
python3 web/serve.py --host 127.0.0.1 --port 18762 --dir dist-web
```

Open <http://127.0.0.1:18762/> in Chrome. Select the CUE and all eight BIN files in one selection. Click **Start game**, then **Salir a repartir**. The latter dismisses the fork's prologue and starts the PS1 runtime. Use Enter for Start and S for Circle (Japanese confirm).

## Verify the first scene

With Chrome installed and the server running, use a second terminal in the checkout:

```sh
python3 -m venv private/verify-venv
private/verify-venv/bin/python -m pip install playwright==1.65.2
private/verify-venv/bin/python scripts/verify-local-boot.py "$HOME/Downloads/Pepsiman (Spanish Patched)"
```

For a trusted HTTPS instance, add `--url https://your-tailnet-host.example/path/`. Only run this against your own build: the page receives read access to the selected disc. The default remains `http://127.0.0.1:18762/`.

The check loads the visible CUE and the eight BIN files named in it. It ignores macOS `._` metadata. It records the browser's selection in `manifest.json`, dismisses the prologue, drives the game with keyboard input, and waits for the first scene's clock to advance. Screenshots and guest-state samples go to the printed `private/evidence/` subdirectory. Inspect the two level screenshots to confirm the runner and HUD are visible. The stage number alone is not proof: the runtime also reports 1-1 before play begins.

## Integrate a new build locally

- For disc changes, apply any separately supplied patch to a **private copy** of the disc, outside the served directory. Retain the filenames referenced by the CUE. Compile from that copy's Track 1 and choose that copy's CUE and eight tracks in the browser. Do not edit the original in Downloads.
- For runtime/framework changes, rebuild in the integrated checkout. Do not transplant a CMake build directory between worktrees. You can activate the same local SDK in both.
- For shell-only changes, with the same runtime ABI and same disc executable, run `scripts/package-web.sh /path/to/existing/build-web "$PWD/dist-web"` **from the integrated checkout**, then restart its loopback server. The package script reads the shell from its own checkout and replaces the named output directory. Extra shell assets must also be in its copy list.
- Use the package as a local runtime only. Do not commit or publish the disc, `game/`, `generated/`, `build-web/`, `dist-web/` (its WASM includes the recompiled game), browser saves, or screenshots. Never enable disc preloading for this procedure. The player supplies the files through the browser. Keep the [friends leaderboard database](README.md#share-a-local-friends-board) outside `dist-web/`.
