#!/usr/bin/env python3
"""Extract this game's executable from a MODE2/2352 data track, read-only."""

import argparse
from pathlib import Path


def extract(track):
    def blocks(start, size):
        data = bytearray()
        for lba in range(start, start + (size + 2047) // 2048):
            track.seek(lba * 2352)
            sector = track.read(2352)
            if len(sector) != 2352 or sector[15] != 2 or sector[18] & 0x20:
                raise ValueError(f"expected a Mode 2 Form 1 sector at LBA {lba}")
            data.extend(sector[24:2072])
        return data[:size]

    def extent(record):
        return blocks(int.from_bytes(record[2:6], 'little'),
                      int.from_bytes(record[10:14], 'little'))

    pvd = blocks(16, 2048)
    if pvd[:7] != b'\x01CD001\x01':
        raise ValueError('missing ISO 9660 primary volume descriptor')
    root = extent(pvd[156:190])
    pos = 0
    while pos < len(root):
        length = root[pos]
        if not length:
            pos = (pos // 2048 + 1) * 2048
            continue
        record = root[pos:pos + length]
        if record[33:33 + record[32]] == b'SLPS_017.62;1':
            exe = extent(record)
            if exe[:8] != b'PS-X EXE':
                raise ValueError('invalid PlayStation executable header')
            return exe
        pos += length
    raise ValueError('SLPS_017.62;1 not found in disc root')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('track', type=Path)
    args = parser.parse_args()
    output = Path(__file__).resolve().parents[1] / 'game/SLPS_017.62'
    with args.track.open('rb') as source:
        exe = extract(source)
    output.parent.mkdir(exist_ok=True)
    output.write_bytes(exe)
    print(f'{output}: {len(exe)} bytes')
