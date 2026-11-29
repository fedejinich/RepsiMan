# Patch the Kusneman title chant

Use your own Spanish Patched disc, an Apple Silicon Mac, and `uv`. Run from the repository root:

```sh
audio=mods/kusneman/audio
disc="$HOME/Downloads/Pepsiman (Spanish Patched)"
track='Pepsiman (Japan) (Track 7).bin'
out=private/title-audio
mkdir -p "$out"
uv run --script "$audio/patch_track7.py" "$disc/$track" "$out/$track"
python3 "$audio/check_track7.py" "$disc/$track" "$out/$track"
```

The patcher checks the source digest and refuses to overwrite a file. On the first run it downloads the HTDemucs fine-tuned model (641 MiB). Separation runs locally. The disc and audio never leave the machine.

Select the new BIN instead of the original track 7 when you select your disc files. Keep the CUE and all other tracks unchanged. To audition before booting, run:

```sh
ffplay -f s16le -sample_rate 44100 -ch_layout stereo "$out/$track"
```

## What changes

Track 7 contains three calls. The edits begin at 6.524, 15.610, and 23.172 seconds from the start of the BIN. Subtract the two-second CUE pregap for playback times. Each edit lasts 600 ms. The patcher subtracts the estimated vocal during “Pepsi” and mixes in one sung “Kus-ne”. It crossfades back during the **m** closure. The original sustained “man” completes the word.

The accompaniment inside those windows is a stem estimate, not a studio instrumental. Outside them the music, footsteps, held notes, and pregap are byte-identical. The full track remains 2,394 CD sectors.

## Rebuild the replacement voice

`kusneman-dry.wav` is a new, disc-free Piper take of “¡Cusnemán!” with the [Spanish davefx medium voice](https://huggingface.co/rhasspy/piper-voices/blob/7d1912925c997866f80a3948d2122926c87a6058/es/es_ES/davefx/medium/MODEL_CARD). Piper's phonemes are `k ˌ u s n e m ˈ a n`. The model card identifies its training dataset as CC0. `render_prefix.py` scores the first two syllables of that take for three voices on the title beats. It never reads game audio.

```sh
uv run --script mods/kusneman/audio/render_prefix.py
```

This rebuilds `kusne-chorus.wav`, the stereo voice-only cue used by the patcher. The existing `kusneman-intro.wav` is unchanged. Keep mixed tracks, stems, and audition WAVs out of Git.
