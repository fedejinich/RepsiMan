#!/usr/bin/env python3
"""Build a private Stage 1 opening GLB. Input is a local track, never a URL."""

import argparse
import csv
import math
import os
import struct
import tempfile
from pathlib import Path

from disc import geometry, read_archives
from gltf import encode, srgb
from texture import Atlas, Vram


def position(xyz, origin):
    x, y, z = (p-o for p, o in zip(xyz, origin))
    return (-x/100, -y/100, z/100)


def rotation(yaw):
    half = -(yaw + 2048)*math.pi/4096
    return (0, math.sin(half), 0, math.cos(half))


def read_motion(file, origin):
    rows = list(csv.DictReader(file))
    frames = [int(row['frame']) for row in rows]
    if frames != list(range(1819, 2250, 2)):
        raise ValueError('Expected the original neutral replay frames 1819..2249 (every second frame)')
    tracks = []
    for node, prefix in ((2, 'van'), (3, 'cyan')):
        positions = [position([int(row[f'{prefix}_{axis}']) for axis in 'xyz'], origin) for row in rows]
        rotations = [rotation(int(row[f'{prefix}_yaw'])) for row in rows]
        tracks.append((node, 'translation', positions))
        tracks.append((node, 'rotation', rotations))
    return [(f-frames[0])/60 for f in frames], tracks


def build(archives, samples=None):
    course, props, placements = (archives[n] for n in ('2003', '2004', '2006'))
    road, houses = struct.unpack_from('<II', course)
    origin = struct.unpack_from('<3i', placements, 40968)
    vram = Vram()
    for name in ('2001', '2002', '2005'):
        data = archives[name]
        start = 0 if name == '2001' else struct.unpack_from('<I', data)[0]
        vram.upload(data, start)
    atlas = Atlas(vram)

    def faces(data, model, obj, offset):
        for xyz, uv, rgb, material, semi in geometry(data, model, obj):
            divisor = 128 if material is not None else 255
            colors = [tuple(srgb(min(1, c/divisor)) for c in corner) for corner in rgb]
            yield [position(p, offset) for p in xyz], atlas.map(material, uv, semi), colors, semi

    street = [face for section in range(3) for model in (road, houses)
              for face in faces(course, model, section, origin)]
    meshes = [('Street', street, {})]
    for slot, name in enumerate(('ParkedCar', 'CrossingVan', 'FirstCar')):
        record = 26488 + 72*slot
        pos = struct.unpack_from('<3i', placements, record)
        yaw = struct.unpack_from('<h', placements, record+26)[0]
        obj = struct.unpack_from('<i', placements, record+56)[0]
        transform = {'translation': position(pos, origin), 'rotation': rotation(yaw),
                     'extras': {'archive': '2004', 'object': obj, 'placementSlot': slot}}
        meshes.append((name, list(faces(props, 0, obj, (0, 0, 0))), transform))
    return encode(meshes, atlas, read_motion(samples, origin) if samples else None)


def private_output(track, samples=None):
    with track.open('rb') as source:
        glb = build(read_archives(source), samples)
    root = Path.home() / 'Library/Application Support/Kusneman/stage-packs'
    if root.resolve() != root or any((p/'.git').exists() for p in (root, *root.parents)):
        raise ValueError('The private pack root must be outside Git and not a symlink')
    root.mkdir(parents=True, exist_ok=True, mode=0o700)
    output = Path(tempfile.mkdtemp(prefix='opening-', dir=root)) / 'stage-original.glb'
    with os.fdopen(os.open(output, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), 'wb') as file:
        file.write(glb)
    return output


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('track', type=Path, help='original Track 1 BIN or compatible courier picker Track 1')
    cli.add_argument('--poses', type=argparse.FileType('r'), help='private neutral replay CSV for both moving vehicles')
    args = cli.parse_args()
    print(private_output(args.track, args.poses))
