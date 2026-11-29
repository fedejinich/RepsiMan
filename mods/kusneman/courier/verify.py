"""Check an independently built private disc against the known Spanish input."""

import argparse
import hashlib
from pathlib import Path

from build import NAME, seal

ORIGINAL = 'c94aea886570f1a300bc7c490690882c9f69aaf628e45ef086fb23eb3040e991'
COURIER = '79495878044a62696a45db3b6d1af04705371a612a05a724f0522585403db93a'


def digest(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def verify(source, output):
    first = f'{NAME} (Track 1).bin'
    if digest(source/first) != ORIGINAL or digest(output/first) != COURIER:
        raise ValueError('Track 1 differs from the verified original/courier pair')
    changed = 0
    with (source/first).open('rb') as original, (output/first).open('rb') as patched:
        while before := original.read(2352):
            after = patched.read(2352)
            if before != after:
                changed += 1
                for sector in (before, after):
                    check = bytearray(sector)
                    seal(check)
                    if check != sector:
                        raise ValueError(f'Invalid check bytes at sector {original.tell()//2352-1}')
    for name in [f'{NAME}.cue', *(f'{NAME} (Track {n}).bin' for n in range(2, 9))]:
        if digest(source/name) != digest(output/name):
            raise ValueError(f'{name} changed')
    print(f'{changed} valid modified sectors. CUE and all seven audio tracks are identical.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    verify(args.source, args.output)
