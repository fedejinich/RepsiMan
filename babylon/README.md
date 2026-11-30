# Kusneman: first delivery

This standalone Babylon.js game opens on a 4:3 title screen and ends after the first oncoming cyan sedan. Run down the center, jump it, and land. A sideways dodge avoids a crash but does not complete the aerial delivery. The parked brown car and the crossing van are not the target. There is no second obstacle or full-level simulation.

## Play locally

Use Node 22.18 or later. From `babylon/`:

```sh
npm ci
npm run build
npm run preview
```

Open the printed loopback address. Tap the opening screen or press Enter to play the film with sound. Use **Sonido** to mute it, or **Saltar intro** (Escape) to skip to the title. **Pulsá Start** opens the main menu. Choose **Nueva partida**, then **Nivel 1 · El barrio**. Enter or Space confirms the focused option; **Volver** or Escape goes back one screen. **Repetir intro** plays the film again from the title.

Hold Left/Right or A/D to steer. Press Space, Up, or W to jump. Hold the jump for more airtime. Touch devices have separate steer and jump buttons that support simultaneous touches. Select **Reintentar** to restart the run.

The default edition has a disc-free opening film and score, an animated courier on a dark road, the project's title logo, an authored street, and synthesized gameplay cues. The build bundles Babylon and its loaders locally. It neither reads a disc nor contacts a CDN. It does not change the canonical game or its deployment.

## Play with local disc assets

This option is for a local operator with the supported source files. Do not publish, commit, or copy the generated pack into `dist/`, `public/`, or any worktree.

1. Set a private output directory outside Git:

   ```sh
   export KUSNEMAN_PACK="$HOME/Library/Application Support/Kusneman/babylon-private"
   mkdir -p -m 700 "$KUSNEMAN_PACK"
   ```

2. From the repository root, extract the courier and generate its captured motion using the [courier tools](tools/courier/import_courier.py):

   ```sh
   uv run --with Pillow==13.0.0 python babylon/tools/courier/import_courier.py --output "$KUSNEMAN_PACK"
   ```

3. Follow the [stage extraction guide](tools/stage/README.md). Copy the output `stage-original.glb` into `$KUSNEMAN_PACK` alongside `courier.json`. The stage requires the capture-derived `OpeningTraffic` animation group.
4. For the optional patched title theme, run `python3 babylon/tools/title/import_title.py "/path/to/patched Track 7.bin"`. The extractor verifies the track and writes `title.wav` into the default private directory above.
5. To use the private opening, follow the [opening media guide](tools/title/README.md). Its short film combines an excerpt of the live-action opening with the actual modded courier approach. Keep `intro.mp4` outside the checkout. An optional transparent `kusne-head.webp` in the same private pack replaces the rotating cap in the menus. Without it the cap stands alone; the public game never requests a portrait.
6. From `babylon/`, run `npm run build` and `npm run private`. Open `http://127.0.0.1:4175/?art=original`. The film continues into the local title cue and stops when the race begins. Missing optional media falls back to the authored opening or score. Gameplay effects remain synthesized in both editions.

The private server binds to loopback and exposes only `courier.json`, `stage-original.glb`, `title.wav`, `intro.mp4`, and `kusne-head.webp` through named same-origin routes. It does not serve a disc, a general-purpose file listing, or other files in the pack. The private selection fails visibly if required models are missing. Omitting `?art=original` selects authored art even on this server.

## What comes from the original

The private edition renders the modded player's TMD and TIM, sampled run/jump/hit joints, opening street geometry and textures, and three vehicles with their captured opening motion. It is a new game loop, not an emulator. The sky, UI, cues, and contact shadow are authored. It does not reproduce pedestrians, pickups, the full stage, or PSX lighting, rasterization, and blend modes.

The [replay fixtures and measurements](reference/README.md) distinguish RAM events from later visible reactions. The fixed 60 Hz simulation starts at native frame 1819. HUD time starts four ticks later. It uses measured forward and lateral speeds, the sampled short and held jump heights, and a fitted grounded camera. The private traffic renderer seeks the original 30 Hz transforms. Intermediate jump durations, collision volumes, lateral limits, camera response in the air, portrait framing, and retry timing are approximations. Success means crossing above the car and then returning to the ground, not reaching a timer.

## Verify

```sh
npm test
npm run build
npx playwright install chromium
npm run e2e
```

With a system Chrome installation, set `CHROME_CHANNEL=chrome` instead of installing Chromium. Set `KUSNEMAN_PACK` to exercise private playback, frame captures, impact, and a successful jump. Without it, the tests verify that private mode cannot start. Set `KUSNEMAN_EVIDENCE` to a fresh external directory for browser screenshots, or use the generated directory under the system temp folder.
