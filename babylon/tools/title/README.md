# Opening media

The two editions use different films and soundtracks. The authored film is a 4:3 alley shot with an original synthesized score, heel/toe impacts, and one use of the repository's [disc-free voice take](../../../mods/kusneman/audio/README.md). Babylon renders the authored courier approach separately. The film ends at 5.200 seconds, where the 14-second authored cue can continue without replaying the call.

Regenerate the redistributable files from the repository root with FFmpeg and `uv`:

```sh
uv run --with numpy==2.4.4 --with pillow==13.0.0 \
  python babylon/tools/title/render_intro.py babylon/src/media
```

The optional private film joins the unbranded opening of the original live-action movie to the real-time PS1 title approach with the modded courier. The original live-action movie itself does not show that courier, and its later shots feature the original brand. The film cuts before the native title logo and menus. It already contains the courier approach and the patched title call; do not play a second approach or another voice over it.

Keep all disc captures and the packaged `intro.mp4` outside Git. The default local pack serves the film only at `/__private/intro.mp4`. The current 7.300-second cut resumes the verified `title.wav` from **6.490 seconds**. That offset is relative to the imported WAV without the disc pregap. It is not the full film duration because the opening movie has its own production audio.

`import_intro.py` takes two native capture directories. Each uses the audio-context clock for `frames/<seconds>-<index>.png` and stereo 44.1 kHz `runtime.wav` (with time zero preserved). Choose the visible boundaries from the frames and align the track start by comparing the captured audio to the verified `title.wav`; the runtime track flag is not an audio timestamp. Supply the patched Track 7 BIN and both cuts on the capture clocks:

```sh
python babylon/tools/title/import_intro.py ALLEY_CAPTURE ROAD_CAPTURE PATCHED_TRACK_7 \
  --alley ALLEY_START ALLEY_SECONDS --road ROAD_START ROAD_SECONDS \
  --track-start MEASURED_TRACK_ZERO
```

The tool refuses to replace different private media and prints the audio continuation time for the selected cut. For the verified take the respective values were `15.0 4.2`, `23.73 3.1`, and `20.3399`. Those capture-clock times must be remeasured for a new take.
