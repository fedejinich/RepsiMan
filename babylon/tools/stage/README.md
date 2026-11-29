# Extract the private Stage 1 opening

Use the owner's local SLPS-01762 Track 1 BIN. The tested Spanish-patched disc and courier picker have identical Stage 1 archives. The extractor reads the track without modifying it and checks each archive's SHA-256 before writing anything. It never needs audio tracks, a network connection, or a web server.

## Build the pack

1. Generate `neutral.csv` in a private directory with the [native replay instructions](../../reference/README.md#reproduce-the-native-measurements). The optional traffic animation uses actual car poses, not a fitted driving path.
2. Install Pillow in a local Python 3 environment. From the repository root, run:

   ```sh
   python3 -B babylon/tools/stage/test_stage.py
   python3 -B babylon/tools/stage/extract.py "$TRACK1" --poses "$out/neutral.csv"
   ```

3. Use the printed `stage-original.glb` path. Each invocation creates a fresh owner-only directory under `~/Library/Application Support/Kusneman/stage-packs/`. Leave the GLB there. Do not copy it, the CSV, screenshots, or the track into a repository, `public/`, or a deployment. Without `--poses`, the GLB contains the placed meshes but no animation.

## Check the render against the original

Use the same core, disc, and replay build that generated `neutral.csv`. Set `PACK` to the GLB path. `out` must be outside every repository. Save just three native frames:

```sh
(
    cd "$out" || exit
    export DYLD_LIBRARY_PATH="$TOOLS"
    for frame in 1861 2061 2149; do
        ./replay "$DISC" 1805 "$frame" "$frame" || exit
    done
)
node babylon/tools/stage/render.mjs "$PACK" "$out/neutral.csv" "$out"
```

The script needs the Babylon prototype's npm dependencies and a local Chrome installation. If those dependencies are in another worktree, set `BABYLON_ROOT` to its `babylon` directory. The script opens a blank browser page, blocks HTTP requests, imports the GLB from memory, and writes a private comparison image beside the pack. Left is the original video; right is the independently rendered 3D scene. It compares the opening, the parked brown car, and the oncoming cyan car. For these frames, video matches the simulation pose four native ticks earlier. That offset is for the visual comparison, not for timing gameplay.

To check the camera fit independently, run `python3 -B babylon/tools/stage/camera.py "$TRACK1" "$RAM"` with NumPy, SciPy, and a private 2 MiB system-RAM snapshot taken after `retro_run` during the neutral approach. It matches original TMD UVs and palette IDs to resident GPU packets, then fits the projected corners separately for the two draw buffers. The results are camera estimates, not extracted camera registers.

## Loader and coordinate contract

- `Street` contains the first three spatial groups from each of the road and scenery TMDs in `2003`. Their vertices already use world coordinates. There are no hand-placed houses or painted road backgrounds.
- `ParkedCar`, `CrossingVan`, and `FirstCar` come from placement slots 0, 1, and 2 of `2006` and objects 42, 51, and 43 of `2004`. Slot 2 is the cyan sedan, not the first vehicle visible on screen. IDs were checked against the active object records during the original approach.
- Under Babylon's default left-handed glTF loader, +X is right, +Y is up, and +Z is forward. `(0,0,0)` is the starting runner's X/Z on the road plane. One Babylon unit represents 100 source units by choice, not a physical measurement. Rotation includes the half-turn from the original model axis to its movement heading.
- Look up named nodes, not only meshes. The loader can create child meshes for transparent primitives. `OpeningTraffic` animates the van and cyan sedan. Time zero is replay frame 1819. Seconds are `(frame - 1819) / 60`. Sample the group at that time using its channel frame rate. Collision heights are gameplay data, not render-mesh bounds.
- `2001`, `2002`, and `2005` supply TIMs loaded into VRAM. Only the page/palette/UV rectangles referenced by the exported polygons enter the embedded atlas. The material uses vertex colors, nearest sampling, and the texture's transparency bit. glTF has no PSX subtractive blend, so tree shadows use a black alpha overlay. Perspective-correct UVs and the depth buffer also differ from the original rasterizer.
- The pack omits the runner, HUD, cans, moving pedestrians, sky, and everything after the opening stretch. The comparison's flat sky color is a backdrop, not a recovered asset.
