# Kusneman: first delivery

Run down the center of El barrio, jump the oncoming cyan sedan, and land. A sideways dodge avoids the crash but does not complete the delivery. The parked brown car and the crossing van are not the target. The run ends after this first encounter.

## Prepare the local assets

The game uses the modded PS1 courier, its TIM texture, the textured street, and the original vehicles. You need the supported disc and a private asset directory outside Git. Do not publish the pack or copy it into `dist/`, `public/`, or any worktree.

1. Set the output directory:

   ```sh
   export KUSNEMAN_PACK="$HOME/Library/Application Support/Kusneman/babylon-private"
   mkdir -p -m 700 "$KUSNEMAN_PACK"
   ```

2. From the repository root, extract the courier and its captured motion:

   ```sh
   uv run --with Pillow==13.0.0 python babylon/tools/courier/import_courier.py --output "$KUSNEMAN_PACK"
   ```

3. Follow the [stage extraction guide](tools/stage/README.md). Put `stage-original.glb` alongside `courier.json`. The stage needs the `OpeningTraffic` animation group.
4. Follow the [opening media guide](tools/title/README.md) to extract `opening-full.mp4`. The game uses the full live-action movie with its original audio, not the short title cut.
5. For menu music, run `python3 babylon/tools/title/import_title.py "/path/to/patched Track 7.bin"`. Keep `title.wav` in the pack. An optional transparent `kusne-head.webp` replaces the rotating menu cap.

## Play

Use Node 22.18 or later. From `babylon/`:

```sh
npm ci
npm run build
npm run preview
```

Open the printed loopback address. `/` and `/?art=original` open the same game. Missing models show a loading error. An unreadable movie shows a retry button instead of playing a substitute.

1. Tap **Iniciar juego** or press Enter on the crouched title screen. No movie or soundtrack starts before this action.
2. Watch the complete film. After the final frame, Kusne runs toward the camera. Listen for his approaching footsteps. **Saltar intro** or Escape skips the current segment. If you enable reduced motion, the film goes straight to the menu without the camera approach.
3. The main menu opens automatically. Choose **Nueva partida**, then **Nivel 1 · El barrio**. Enter or Space confirms. **Volver** or Escape goes back one screen.
4. Hold Left/Right or A/D to steer. Press Space, Up, or W to jump. Hold the jump for more airtime. Touch controls support steering and jumping at once. Choose **Reintentar** to restart the run.

The server binds to loopback. It serves only the five named pack files under `/__private/`. Do not forward this server to a network or Tailnet. The build includes neither disc assets nor a second playable art mode. To let a friend play without receiving the pack, [share the rendered tab over Tailscale](friends/README.md).

## Simulation

The [replay fixtures and measurements](reference/README.md) distinguish RAM events from later visible reactions. The 60 Hz simulation starts at native frame 1819. HUD time starts four ticks later. The game uses measured forward and lateral speeds, sampled short and held jump heights, and a fitted grounded camera. The traffic renderer seeks the original 30 Hz transforms. Intermediate jump durations, collision volumes, lateral limits, camera response in the air, portrait framing, and retry timing are approximations. The sky, UI, sound effects, and contact shadows are authored. The game does not reproduce pedestrians, pickups, or the full level.

## Verify

```sh
npm test
npm run build
npx playwright install chromium
npm run e2e
```

With system Chrome, set `CHROME_CHANNEL=chrome` instead of installing Chromium. With `KUSNEMAN_PACK` set, the browser tests watch the unskipped movie on keyboard and touch, enter the level, and check the first-car encounter. Without a pack they check the missing-asset screen. Set `KUSNEMAN_EVIDENCE` to a fresh directory outside the repository for screenshots and media evidence. By default the tests create a temporary directory.
