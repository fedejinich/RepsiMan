"""Import the complete original opening from a local raw Track 1 into the private pack."""
import argparse
from decimal import Decimal
from hashlib import sha256
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

from import_title import PRIVATE_PACK

# MOVIE0.STR;1 in this pressing's ISO 9660 root. The file size is in 2048-byte
# logical blocks; the XA audio and STR headers require all 2352 physical bytes.
LBA = 15857
SECTORS = 8016
RAW_SECTOR = 2352
MOVIE_SHA256 = '8d172a00513e206422e48e23be5be34d4293244ba8bbf7c4c08aa9fcecd643fa'
FRAMES = 801
XA_BLOCKS = 501


def verify(path):
    probe = subprocess.check_output([
        'ffprobe', '-v', 'error', '-count_frames', '-show_streams', '-of', 'json', path,
    ])
    video, audio = json.loads(probe)['streams']
    if not (video['codec_name'] == 'h264' and video['pix_fmt'] == 'yuv420p'
            and int(video['nb_read_frames']) == FRAMES and video['avg_frame_rate'] == '15/1'
            and Decimal(video['duration']) == Decimal(FRAMES) / 15
            and audio['codec_name'] == 'aac' and audio['channels'] == 2
            and video['start_pts'] == audio['start_pts'] == 0
            and abs(Decimal(audio['duration']) - Decimal(XA_BLOCKS * 2016) / 18900) <= Decimal('0.001')):
        raise ValueError(f'Unexpected output streams: {probe.decode()}')


def import_movie(track):
    with track.open('rb') as source:
        source.seek(LBA * RAW_SECTOR)
        sectors = source.read(SECTORS * RAW_SECTOR)
    if sha256(sectors).hexdigest() != MOVIE_SHA256:
        raise ValueError('Track does not contain the verified complete MOVIE0.STR at the expected extent')
    if PRIVATE_PACK.resolve() != PRIVATE_PACK or any((p / '.git').exists() for p in (PRIVATE_PACK, *PRIVATE_PACK.parents)):
        raise ValueError('Private media must remain outside Git and symlinked directories')
    PRIVATE_PACK.mkdir(mode=0o700, parents=True, exist_ok=True)
    target = PRIVATE_PACK / 'opening-full.mp4'
    with TemporaryDirectory(dir=PRIVATE_PACK) as tmp:
        movie = Path(tmp) / 'movie.str'
        movie.write_bytes(sectors)
        output = Path(tmp) / target.name
        subprocess.run([
            'ffmpeg', '-nostdin', '-v', 'error', '-f', 'psxstr', '-i', movie,
            '-map', '0:v:0', '-map', '0:a:0', '-fps_mode', 'passthrough',
            '-vf', 'scale=in_range=full:out_range=limited,format=yuv420p,setsar=1',
            '-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-color_range', 'tv',
            '-c:a', 'aac', '-ar', '48000', '-b:a', '128k', '-movflags', '+faststart', output,
        ], check=True)
        verify(output)
        os.chmod(output, 0o600)
        try:
            target.hardlink_to(output)
        except FileExistsError:
            if target.is_symlink() or not target.is_file() or target.read_bytes() != output.read_bytes():
                raise ValueError(f'Refusing to overwrite {target}') from None
    return target


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('track', type=Path, help='local Pepsiman (Japan) Track 1 MODE2/2352 BIN (read only)')
    print(import_movie(parser.parse_args().track))
