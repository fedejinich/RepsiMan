# First-level courier

The runner wears a coral delivery jacket, cap and navy trousers. A rigid insulated pack with a white Rappi moustache is part of the torso mesh, so it moves with the original run, slide, jump and crash animations. This is a generic courier face, not a verified Kusne likeness. No reference photographs were used.

## Build a private disc set

Use Python 3.11 or later and Pillow 13. The following commands use `uv` and run from the repository root:

```sh
source_disc="$HOME/Downloads/Pepsiman (Spanish Patched)"
output_disc="$HOME/Downloads/Kusneman-Courier/playable"
mkdir -p "$(dirname "$output_disc")"
uv run --with Pillow==13.0.0 python mods/kusneman/courier/build.py "$source_disc" "$output_disc"
uv run --with Pillow==13.0.0 python mods/kusneman/courier/verify.py "$source_disc" "$output_disc"
```

Choose a **new** output directory outside any worktree. The builder reads the original and writes a separate nine-file disc set. It refuses an existing output or unfamiliar player archives. Open the new CUE in a PlayStation emulator, or select the CUE and all eight BINs from the new directory in RepsiMan. If RepsiMan remembers the old disc, replace the remembered selection.

The builder edits `CDDATA/0/0000` (player TMD), `CDDATA/0/0001` (common player textures) and the two costume atlases inside `CDDATA/1/1002`. The costume selector reloads these atlases over the common textures. Level geometry, joint hierarchy, animation streams, audio, HUD and movies remain unchanged. The player resources are shared, not gated to scene one. The title model also wears the costume; the HUD life icon and movie actors do not.

`pack-panel.png` is original, text-only Higgsfield GPT Image 2.5 artwork, reduced to the native 56x56 texture slot. The prompt requested an edge-to-edge orthographic coral insulated panel, dark zipper, large white handlebar moustache and reflective stripe in a 1999 PlayStation style. No disc image or private photo went to Higgsfield. The local build uses the committed panel and does not call a service.

## Replay the visual check

`replay.c` boots the CUE with PCSX-ReARMed's HLE BIOS, presses Start and Circle, and captures three first-level frames from the emulator. On macOS arm64, put `pcsx_rearmed_libretro.dylib` from [Libretro's buildbot](https://buildbot.libretro.com/nightly/apple/osx/arm64/latest/) and [`libretro.h`](https://github.com/libretro/libretro-common/blob/master/include/libretro.h) in a private `tools` directory. The tested core's SHA-256 is `5a3698c044acc1d39236dddf172330d37420cdf9d871c8f8eff9d98a079c012b`. A different core revision can change input or capture timing.

```sh
tools="$HOME/Downloads/Kusneman-Courier"
cc -std=c11 -I"$tools" mods/kusneman/courier/replay.c \
  "$tools/pcsx_rearmed_libretro.dylib" -o "$tools/replay"
for name in original courier; do
  disc="$source_disc"
  [ "$name" != courier ] || disc="$output_disc"
  mkdir "$tools/capture-$name" || exit 1
  (cd "$tools/capture-$name" && DYLD_LIBRARY_PATH="$tools" "$tools/replay" "$disc/Pepsiman (Japan).cue") || exit 1
done
```

Compare the PPM files at the same frame: the runner starts on the same street, jumps the same car and reaches the same bend. The pack lid and side become visible during the jump. Keep captures, private discs and any future likeness references outside Git.
