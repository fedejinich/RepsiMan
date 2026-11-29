"""Create a separate, locally playable disc set without changing its source."""

import argparse
import hashlib
import shutil
import struct
import tempfile
from pathlib import Path

from costume import costume

NAME = 'Pepsiman (Japan)'
# ISO9660 extents: common model (0000), common TIMs (0001), selectable skins (1002).
ASSETS = [(294, 25900, '364c7336fd9e51545efdbc6192bc0e9dd4ca1b2a848693fb497a7ee28b114779'),
          (307, 33332, 'e000e1e650fb57abdd99a53c9cbf616a96be51da3e6c06bab27a898961fc1924'),
          (1052, 355492, 'cbc99688754c53b49f95d1718505475ffc9d7a4d7ba5c0cca4db3d5f7ac7ae22')]


def tables():
    crc, forward, inverse = [], [], [0]*256
    for i in range(256):
        x = i
        for _ in range(8):
            x = (x >> 1) ^ (0xd8018001 if x & 1 else 0)
        crc.append(x)
        x = (i << 1) ^ (0x11d if i & 128 else 0)
        forward.append(x)
        inverse[x ^ i] = i
    return crc, forward, inverse


CRC, FORWARD, INVERSE = tables()


def parity(data, major, minor, stride, step):
    out = bytearray(2*major)
    for row in range(major):
        index = (row >> 1)*stride + (row & 1)
        a = b = 0
        for _ in range(minor):
            x = data[index]
            index = (index + step) % (major*minor)
            a, b = FORWARD[a ^ x], b ^ x
        a = INVERSE[FORWARD[a] ^ b]
        out[row], out[row+major] = a, a ^ b
    return out


def seal(sector):
    if sector[15] != 2 or sector[18] & 0x20 or sector[16:20] != sector[20:24]:
        raise ValueError('Expected a Mode 2 Form 1 sector')
    edc = 0
    for x in sector[16:2072]:
        edc = (edc >> 8) ^ CRC[(edc ^ x) & 255]
    struct.pack_into('<I', sector, 2072, edc)
    src = bytes(4) + sector[16:2076]
    sector[2076:2248] = parity(src, 86, 24, 2, 86)
    sector[2248:] = parity(src+sector[2076:2248], 52, 43, 86, 88)


def read_asset(track, lba, size, digest):
    asset = bytearray()
    for i in range((size+2047)//2048):
        track.seek((lba+i)*2352+24)
        asset.extend(track.read(2048))
    del asset[size:]
    if hashlib.sha256(asset).hexdigest() != digest:
        raise ValueError(f'Unexpected player asset at sector {lba}. No output written.')
    return asset


def write_asset(track, lba, data):
    for offset in range(0, len(data), 2048):
        pos = (lba+offset//2048)*2352
        track.seek(pos)
        sector = bytearray(track.read(2352))
        block = data[offset:offset+2048]
        if sector[24:24+len(block)] == block:
            continue
        sector[24:24+len(block)] = block
        seal(sector)
        track.seek(pos)
        track.write(sector)


def build(source, output):
    parents = output.resolve().parents
    if source.resolve() in parents or any((p/'.git').exists() for p in parents):
        raise ValueError('Put the private disc outside the source and outside Git worktrees')
    if output.exists() or output.is_symlink():
        raise FileExistsError(f'Choose a new output directory: {output}')
    first = f'{NAME} (Track 1).bin'
    with (source/first).open('rb') as track:
        assets = [read_asset(track, *spec) for spec in ASSETS]
    costume(*assets)
    with tempfile.TemporaryDirectory(dir=output.parent) as stage:
        disc = Path(stage)/'disc'
        disc.mkdir(mode=0o700)
        shutil.copyfile(source/first, disc/first)
        with (disc/first).open('r+b') as track:
            for (lba, _, _), data in zip(ASSETS, assets):
                write_asset(track, lba, data)
        for filename in [f'{NAME}.cue', *(f'{NAME} (Track {n}).bin' for n in range(2, 9))]:
            shutil.copyfile(source/filename, disc/filename)
        disc.rename(output)
    print(output/first)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path, help='directory containing the Spanish-patched CUE/BIN set')
    parser.add_argument('output', type=Path, help='new private directory outside the repository')
    args = parser.parse_args()
    build(args.source, args.output)
