"""Install a clean opening film from private native capture frames and patched Track 7."""

import argparse
import subprocess
import wave
from bisect import bisect_right
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory

from import_title import PRIVATE_PACK, title_wav

FPS = 30
RATE = 44100


def frames(source, start, length):
    entries = sorted((float(f.name.split('-')[0]), f) for f in (source / 'frames').glob('*.png'))
    times = [stamp for stamp, _ in entries]
    if not times or start < times[0] or start + length > times[-1]:
        raise ValueError(f'Segment lies outside the capture: {source}')
    return [entries[bisect_right(times, start + index / FPS) - 1][1] for index in range(round(length * FPS))]


def samples(source, start, length):
    offset = round(start * RATE)
    count = round(length * RATE)
    with wave.open(source, 'rb') as stream:
        if (stream.getframerate(), stream.getnchannels(), stream.getsampwidth()) != (RATE, 2, 2):
            raise ValueError('Expected a 44.1 kHz stereo PCM capture.')
        if offset < 0 or offset + count > stream.getnframes():
            raise ValueError('Audio segment lies outside the capture.')
        stream.setpos(offset)
        return stream.readframes(count)


def install(alley, alley_start, alley_length, road, road_start, road_length, track, track_start):
    if any(length <= 0 or abs(length * FPS - round(length * FPS)) > 1e-6
           for length in (alley_length, road_length)):
        raise ValueError('Use positive durations aligned to 30 fps.')
    image_paths = frames(alley, alley_start, alley_length) + frames(road, road_start, road_length)
    track_offset = road_start - track_start
    alley_sound = samples(str(alley / 'runtime.wav'), alley_start, alley_length)
    track_sound = samples(BytesIO(title_wav(track.read_bytes())), track_offset, road_length)
    PRIVATE_PACK.mkdir(mode=0o700, parents=True, exist_ok=True)
    target = PRIVATE_PACK / 'intro.mp4'
    with TemporaryDirectory(dir=PRIVATE_PACK) as scratch:
        work = Path(scratch)
        for index, path in enumerate(image_paths):
            (work / f'{index:04}.png').symlink_to(path.resolve())
        audio = work / 'sync.wav'
        with wave.open(str(audio), 'wb') as stream:
            stream.setparams((2, 2, RATE, 0, 'NONE', 'not compressed'))
            stream.writeframes(alley_sound + track_sound)
        output = work / 'intro.mp4'
        subprocess.run([
            'ffmpeg', '-hide_banner', '-loglevel', 'error', '-framerate', str(FPS),
            '-i', str(work / '%04d.png'), '-i', str(audio), '-c:v', 'libx264', '-preset', 'slow',
            '-crf', '17', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k',
            '-movflags', '+faststart', str(output),
        ], check=True)
        output.chmod(0o600)
        try:
            target.hardlink_to(output)
        except FileExistsError:
            if target.is_symlink() or target.read_bytes() != output.read_bytes():
                raise ValueError(f'Refusing to replace a different existing file: {target}') from None
    return target, track_offset + road_length


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('alley', type=Path, help='Capture directory for the unbranded movie opening')
    parser.add_argument('road', type=Path, help='Capture directory for the native title approach')
    parser.add_argument('track', type=Path, help='Patched Track 7 BIN (read only)')
    parser.add_argument('--alley', dest='alley_cut', type=float, nargs=2, metavar=('START', 'DURATION'), required=True)
    parser.add_argument('--road', dest='road_cut', type=float, nargs=2, metavar=('START', 'DURATION'), required=True)
    parser.add_argument('--track-start', type=float, help='Track 7 zero on the road capture clock', required=True)
    args = parser.parse_args()
    try:
        target, resume = install(args.alley, *args.alley_cut, args.road, *args.road_cut, args.track, args.track_start)
    except ValueError as error:
        parser.error(str(error))
    print(f'{target}\nResume title.wav at {resume:.3f} seconds.')


if __name__ == '__main__':
    main()
