"""Extract the patched title cue for the optional local Babylon preview (macOS)."""
import argparse
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from tempfile import NamedTemporaryFile
import wave

TITLE_BIN_SHA256 = '7a2dc4fca7103835cdd9833b5dc8352d0858daab06a3cfec3d9a63432e07f52d'
PRIVATE_PACK = Path.home() / 'Library/Application Support/Kusneman/babylon-private'


def title_wav(track):
    if sha256(track).hexdigest() != TITLE_BIN_SHA256:
        raise ValueError('Expected the verified Kusneman Track 7, not the stock disc.')
    buffer = BytesIO()
    with wave.open(buffer, 'wb') as out:
        out.setparams((2, 2, 44100, 0, 'NONE', 'not compressed'))
        # This pressing starts INDEX 01 after 150 sectors of INDEX 00 pregap.
        out.writeframes(track[150 * 2352:])
    return buffer.getvalue()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('track', type=Path, help='Patched Track 7 BIN (read only)')
    args = parser.parse_args()
    data = title_wav(args.track.read_bytes())
    PRIVATE_PACK.mkdir(mode=0o700, parents=True, exist_ok=True)
    target = PRIVATE_PACK / 'title.wav'
    with NamedTemporaryFile(dir=PRIVATE_PACK) as temp:
        temp.write(data)
        temp.flush()
        try:
            target.hardlink_to(temp.name)
        except FileExistsError:
            if target.is_symlink() or target.read_bytes() != data:
                parser.error(f'Refusing to replace a different existing file: {target}')
    print(target)


if __name__ == '__main__':
    main()
