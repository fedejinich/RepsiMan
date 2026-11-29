# /// script
# requires-python = ">=3.12,<3.13"
# dependencies = ["numpy==2.5.5", "praat-parselmouth==0.4.7"]
# ///
"""Score the dry Kusneman voice for the two beats before the shared 'man'."""

import wave
from pathlib import Path

import numpy as np
import parselmouth as pm
from parselmouth.praat import call, run

HERE = Path(__file__).parent
RATE = 44100


def chorus():
    run("random_initializeWithSeedUnsafelyButPredictably (7)")
    take = pm.Sound(str(HERE / "kusneman-dry.wav"))
    # From the single k burst through u-s-n-e to the closure of m.
    source = np.array([.241, .250, .278, .342, .387, .421, .454, .513, .561])
    beats = np.array([0, .018, .045, .170, .280, .350, .405, .526, .600])
    prefix = take.extract_part(source[0], source[-1], preserve_times=False)
    source -= source[0]
    score = call(prefix, "To Manipulation", .005, 65, 450)
    duration = call(score, "Extract duration tier")
    for i, ratio in enumerate(np.diff(beats) / np.diff(source)):
        call(duration, "Add point", source[i] + .00005, ratio)
        call(duration, "Add point", source[i + 1] - .00005, ratio)
    call([duration, score], "Replace duration tier")

    t = np.arange(round(beats[-1] * RATE)) / RATE
    stereo = np.zeros((len(t), 2))
    for root, second, delay, left, right in (
        (220, 185, 0, 1, 1), (224, 139, .006, .20, .05), (330, 332, .011, .05, .20)
    ):
        pitch = call(score, "Extract pitch tier")
        call(pitch, "Remove points between", 0, prefix.duration)
        for pos, hz in ((0, root*.92), (.06, root), (.105, root*1.02), (.17, root*.98),
                        (.20, second*.98), (.215, second), (.29, second*1.01), (.32, second*.97)):
            call(pitch, "Add point", pos, hz)
        call([pitch, score], "Replace pitch tier")
        voice = call(score, "Get resynthesis (overlap-add)").values[0]
        start = round(delay * RATE)
        n = min(len(voice), len(t) - start)
        stereo[start:start+n] += voice[:n, None] * [left, right]
    stereo *= np.interp(t, [0, .01, .036, .17, .28, .39, .52, .6],
                        [1.7, 1.7, 1.2, 1.1, .87, 1, 1.05, 0])[:, None]
    return np.rint(stereo * (.90 * 32768 / np.max(np.abs(stereo)))).astype("<i2")


if __name__ == "__main__":
    with wave.open(str(HERE / "kusne-chorus.wav"), "wb") as out:
        out.setparams((2, 2, RATE, 0, "NONE", "not compressed"))
        out.writeframes(chorus().tobytes())
