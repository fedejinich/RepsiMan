"""Render the disc-free Kusneman opening cue and short dispatch film."""

import argparse
import subprocess
import wave
from functools import partial
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from PIL import Image, ImageDraw

RATE = 32000
FPS = 30
FILM_SECONDS = 5.2
CUE_SECONDS = 14
VOICE_AT = 3.95
VOICE = Path(__file__).resolve().parents[3] / 'mods/kusneman/audio/kusneman-dry.wav'
SIZE = 512, 384


def cue(path):
    rng = np.random.default_rng(27)
    mix = np.zeros(round(RATE * CUE_SECONDS))
    beat = 60 / 126

    def play(at, length, tone):
        start = round(at * RATE)
        count = min(round(length * RATE), len(mix) - start)
        if count > 0:
            mix[start:start + count] += tone(np.arange(count) / RATE)

    def note(midi):
        return 440 * 2 ** ((midi - 69) / 12)

    def bass(t, midi):
        phase = 2 * np.pi * note(midi) * t
        envelope = np.minimum(1, t / .009) * np.exp(-7 * t)
        return .18 * envelope * (np.sin(phase) + .24 * np.sin(2 * phase) + .11 * np.sin(3 * phase))

    def bells(t, midi):
        phase = 2 * np.pi * note(midi) * t
        envelope = np.minimum(1, t / .007) * np.exp(-9 * t)
        return .09 * envelope * np.sin(phase + .4 * np.exp(-12 * t) * np.sin(2.01 * phase))

    def kick(t):
        phase = 2 * np.pi * (42 * t + 4.1 * (1 - np.exp(-22 * t)))
        return .22 * np.sin(phase) * np.exp(-19 * t) * np.minimum(1, t * 1300)

    def grit(t, decay):
        noise = rng.uniform(-1, 1, t.size + 1)
        return np.diff(noise) * np.minimum(1, t * 900) * np.exp(-decay * t)

    for bar, root in enumerate((37, 42, 33, 40, 37, 42, 33)):
        start = bar * 4 * beat
        for step, transpose in ((0, 0), (.75, 0), (1.5, 12), (2.5, 7), (3.25, 0)):
            play(start + step * beat, .42, partial(bass, midi=root + transpose))
        for step, transpose in ((.5, 19), (1.75, 24), (2.25, 22), (3.5, 15)):
            play(start + step * beat, .56, partial(bells, midi=root + transpose))
        for step in (0, 2.5, 3.25):
            play(start + step * beat, .30, kick)
        for step in (1, 3):
            play(start + step * beat, .16, lambda t: .09 * grit(t, 33))
        for step in (.5, 1.25, 1.5, 2.5, 3.5, 3.75):
            play(start + step * beat, .09, lambda t: .035 * grit(t, 65))

    # Individual heel/toe impacts, not part of the music bed.
    for index, start in enumerate((.84, 1.24, 1.62, 1.98, 2.32, 2.65, 2.96, 3.27, 3.57, 3.87)):
        weight = .06 + index * .004
        play(start, .15, lambda t, weight=weight: weight * (grit(t, 31) + .55 * np.sin(2 * np.pi * 72 * t) * np.exp(-27 * t)))
        play(start + .052, .09, lambda t: .026 * grit(t, 47))

    with wave.open(str(VOICE), 'rb') as source:
        samples = np.frombuffer(source.readframes(source.getnframes()), dtype='<i2') / 32768
        duration = len(samples) / source.getframerate()
        voice = np.interp(np.arange(round(RATE * duration)) / RATE,
                          np.arange(len(samples)) / source.getframerate(), samples)
    offset = round(VOICE_AT * RATE)
    extent = len(voice)
    emphasis = np.minimum(1, np.arange(extent) / (RATE * .08))
    mix[offset:offset + extent] *= 1 - .35 * emphasis
    mix[offset:offset + extent] += voice * .77

    fade = round(RATE * .60)
    mix[-fade:] *= np.linspace(1, 0, fade)
    with wave.open(str(path), 'wb') as out:
        out.setparams((1, 2, RATE, 0, 'NONE', 'not compressed'))
        out.writeframes((np.tanh(mix * 1.53) * 32767).astype('<i2').tobytes())


def polygon(draw, points, color):
    draw.polygon([(round(x), round(y)) for x, y in points], fill=color)


def illustration(time):
    width, height = SIZE
    shot = time >= 2.25
    phase = (time - 2.25) / 2.95 if shot else time / 2.25
    rng = np.random.default_rng(120)
    rows, columns = np.mgrid[:height, :width]
    horizon_x = 255 + (24 if shot else -110) * (1 - phase)
    horizon_y = 179 if shot else 208
    sunset = np.exp(-((columns - horizon_x) / 125)**2 - ((rows - horizon_y) / 82)**2)
    sky_base = np.stack((45 + 149 * sunset, 32 + 68 * sunset, 51 + 16 * sunset), axis=2)
    sky = np.clip(sky_base + rng.uniform(-1.8, 1.8, (height, width, 1)), 0, 255).astype(np.uint8)
    image = Image.fromarray(sky)
    d = ImageDraw.Draw(image)
    sun_x, sun_y = horizon_x + 26, horizon_y - 12
    d.ellipse((sun_x - 15, sun_y - 15, sun_x + 15, sun_y + 15), fill='#f5ac67')

    for x in range(70, width - 60, 11):
        top = horizon_y - rng.integers(9, 31)
        d.rectangle((x, top, x + rng.integers(8, 25), horizon_y + 8), fill='#4b343c')
    polygon(d, ((0, horizon_y + 10), (width, horizon_y + 10), (width, height), (0, height)), '#2c272f')
    polygon(d, ((horizon_x - 15, horizon_y + 4), (horizon_x + 16, horizon_y + 4),
                (width - 26, height), (25, height)), '#42363b')
    for lane in (-1, 1):
        polygon(d, ((horizon_x + lane * 14, horizon_y + 8), (horizon_x + lane * 17, horizon_y + 9),
                    (width / 2 + lane * 213, height), (width / 2 + lane * 204, height)), '#654947')
    for i in range(13):
        depth = (i / 13 + phase * .36) % 1
        y = horizon_y + 7 + depth**2 * (height - horizon_y)
        w = 7 + 130 * depth
        x = horizon_x + (width / 2 - horizon_x) * depth
        d.line((x - w, y, x + w, y), fill='#514044', width=1 + int(depth))
    for i in range(36):
        y = horizon_y + 14 + rng.random()**.68 * (height - horizon_y)
        x = rng.integers(12, width - 12)
        length = 2 + (y - horizon_y) * .13
        d.line((x, y, x + length, y), fill=('#30282e', '#bb7654', '#71504a')[i % 3])

    # Buildings reveal the late sun as the camera moves out of the near alley.
    for side in (-1, 1):
        for depth in (0.23, .40, .60, .83, 1.12):
            near = depth**1.55
            spread = (width * .5 + 48) * near
            spread *= .66 + .40 * phase if shot else .83 + .33 * phase
            x = horizon_x + side * (15 + spread)
            bottom = horizon_y + 6 + 160 * near
            roof = horizon_y - (20 + 158 * near)
            far = x - side * (11 + spread * .34)
            delta = 22 + 75 * near
            base = (43, 31, 42) if side == -1 else (69, 39, 45)
            color = tuple(max(0, c - round(23 * near)) for c in base)
            trim = (87, 51, 49) if side == -1 else (112, 64, 50)
            polygon(d, ((x, roof), (far, roof + delta * .62), (far, bottom - delta * .53), (x, bottom)), color)
            polygon(d, ((x, roof), (x + side * (27 + spread), roof + 11),
                        (x + side * (27 + spread), bottom + 21), (x, bottom)), trim)
            for j in range(1, 5):
                y = roof + (bottom - roof) * j / 5
                d.line((x, y, far, y + delta * (.62 - j * .23)), fill=trim, width=1)
            for j in range(2):
                x0 = x + side * (5 + j * (7 + spread * .16))
                h = 4 + near * 17
                y0 = roof + (bottom - roof) * (.42 if j == 0 else .63)
                dw = side * (3 + near * 12)
                polygon(d, ((x0, y0), (x0 + dw, y0 + 1), (x0 + dw, y0 + h + 1), (x0, y0 + h)), '#f2a361')

    poles = [(horizon_x + 29, horizon_y - 35), (horizon_x + 75 + 19 * phase, horizon_y - 58 - 16 * phase),
             (horizon_x + 149 + 43 * phase, horizon_y - 117 - 23 * phase)]
    for i, (x, top) in enumerate(poles):
        wire = 1 + i
        d.line((x, top, x, horizon_y + 17 + i * 33), fill='#261f29', width=wire + 1)
        d.line((x - wire * 4, top + 3, x + wire * 4, top + 3), fill='#261f29', width=wire)
    for i in range(len(poles) - 1):
        x0, y0 = poles[i]
        x1, y1 = poles[i + 1]
        for offset in (-3, 3):
            d.line([(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t + 40 * t * (1 - t) + offset)
                    for t in np.linspace(0, 1, 25)], fill='#2c222a')

    # Particles only in the illuminated strip so the background stays quiet.
    for _ in range(26):
        x = horizon_x + rng.uniform(-41, 51)
        y = horizon_y + (rng.uniform(-40, 72) + time * rng.uniform(.3, 4)) % 112 - 36
        d.point((round(x + np.sin(time * 3 + y) * 3), round(y)), fill='#a46d51')
    vignette = np.clip(1 - .22 * (((columns - width * .5) / (width * .5))**2 +
                               ((rows - height * .5) / (height * .5))**2), 0, 1)
    fade = min(1, time / .25, (FILM_SECONDS - time) / .35)
    return Image.fromarray((np.asarray(image) * (vignette * fade)[:, :, None]).astype(np.uint8))


def film(path, sound):
    with TemporaryDirectory() as scratch:
        frames = Path(scratch)
        for frame in range(round(FPS * FILM_SECONDS)):
            illustration(frame / FPS).save(frames / f'{frame:04}.png')
        subprocess.run([
            'ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', '-framerate', str(FPS),
            '-i', str(frames / '%04d.png'), '-i', str(sound), '-t', str(FILM_SECONDS),
            '-vf', 'scale=1024:768:flags=neighbor', '-c:v', 'libx264', '-preset', 'slow',
            '-crf', '19', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k',
            '-movflags', '+faststart', str(path),
        ], check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    sound = args.output / 'intro-theme.wav'
    cue(sound)
    film(args.output / 'intro.mp4', sound)


if __name__ == '__main__':
    main()
