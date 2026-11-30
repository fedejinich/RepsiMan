# Import the private opening movie

Use your own Pepsiman (Japan) Track 1 in raw MODE2/2352 BIN format. Install Python 3 and an FFmpeg build with `psxstr`, `mdec`, `adpcm_xa`, `libx264`, and AAC. The importer also uses `ffprobe`.

```sh
python3 -B babylon/tools/title/import_intro.py '/path/to/Pepsiman (Japan) (Track 1).bin'
```

The importer writes `opening-full.mp4` under `~/Library/Application Support/Kusneman/babylon-private`. It verifies the movie extent before decoding and refuses to replace a different existing file. It does not modify the disc or the old `intro.mp4`. Keep the output, the disc, and any captures outside Git and public builds.

## What the private file contains

`MOVIE0.STR;1` occupies Track 1 sectors 15857 through 23872. The 8016 raw sectors have SHA-256 `8d172a00513e206422e48e23be5be34d4293244ba8bbf7c4c08aa9fcecd643fa`. The next directory entry, `MOVIE1.STR;1`, begins at sector 23873 and is not part of the opening.

The opening has 801 consecutive MDEC frames at 320 x 240 and 15 fps. Its 501 stereo XA blocks contain 1,010,016 samples per channel at 18,900 Hz. The last block carries the end-of-file flag. The H.264 picture runs for 53.400 seconds. The AAC track retains the original audio through 53.440 seconds. Both start at zero.

The film shows the original live-action actor, location, and branded can, not Kusne. It includes the original fade to black. The subsequent Kusne approach and title cue belong to Babylon, not this file.

## Regenerate the disc-free opening

The shared edition has its own authored alley vignette and score. Its [voice recording](../../../mods/kusneman/audio/README.md) does not use disc audio. To regenerate only the shared media, run:

```sh
uv run --with numpy==2.4.4 --with pillow==13.0.0 \
  python babylon/tools/title/render_intro.py babylon/src/media
```
