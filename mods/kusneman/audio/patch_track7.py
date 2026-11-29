# /// script
# requires-python = ">=3.12,<3.13"
# dependencies = ["demucs-mlx==1.6.1", "mlx==0.32.5", "mlx-audio-io==1.3.24", "mlx-spectro==0.9.10", "numpy==2.5.5"]
# ///
"""Patch the three name calls in a new Spanish Patched track 7 BIN."""

import argparse
import wave
from hashlib import sha256
from pathlib import Path

import numpy as np
from demucs_mlx import Separator

TRACK_SHA256 = "fcc2bbb43914bac5b3dfa79e92baa0a94d21fc57a5d7c4b5b144643cd5a75c4d"
RATE = 44100
# Stereo PCM frame offsets from the start of the BIN, including INDEX 00.
ONSETS = (287708, 688385, 1021884)


def patch(track):
    pcm = np.frombuffer(track, dtype="<i2").reshape(-1, 2)
    mix = pcm.astype(np.float32) / 32768
    with wave.open(str(Path(__file__).with_name("kusne-chorus.wav"))) as src:
        if (src.getnchannels(), src.getsampwidth(), src.getframerate(), src.getnframes()) != (2, 2, RATE, 26460):
            raise ValueError("Expected a 600 ms stereo CD-rate chorus")
        chorus = np.frombuffer(src.readframes(src.getnframes()), "<i2").reshape(-1, 2) / 32768
    with Separator(model="htdemucs_ft", stem="vocals", shifts=2, seed=7, batch_size=1) as separator:
        _, stems = separator.separate_tensor(np.ascontiguousarray(mix.T))
    vocals = stems["vocals"].T
    t = np.arange(len(chorus)) / RATE
    fade = np.interp(t, [0, .018, .538, .6], [0, 1, 1, 0])[:, None]
    result = pcm.copy()
    for start in ONSETS:
        span = slice(start, start + len(chorus))
        bed = mix[span] - vocals[span] * fade
        added = chorus * fade
        # Keep the backing at unity. Limit only the new singers, as a group.
        active = added != 0
        headroom = (np.sign(added[active]) * .999 - bed[active]) / added[active]
        gain = min(1, headroom.min())
        result[span] = np.rint((bed + added * gain) * 32768).clip(-32768, 32767).astype("<i2")
    return result.tobytes()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path, help="new BIN path; never overwrites an existing file")
    args = parser.parse_args()
    track = args.source.read_bytes()
    if sha256(track).hexdigest() != TRACK_SHA256:
        parser.error("Unknown source digest. Expected the unmodified Spanish Patched track 7.")
    if args.output.exists():
        parser.error("Output exists. Pick a new path; no file was changed.")
    output = patch(track)
    with args.output.open("xb") as dest:
        dest.write(output)
    print(f"{sha256(output).hexdigest()}  {args.output}")


if __name__ == "__main__":
    main()
