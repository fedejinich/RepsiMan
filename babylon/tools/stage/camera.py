"""Fit the original camera to a private Stage 1 RAM snapshot, using matching drawn quads."""

import argparse
import struct
from collections import defaultdict
from pathlib import Path

import numpy as np
from scipy.optimize import least_squares

from disc import geometry, read_archives


def drawn_quads(course, ram):
    faces = defaultdict(list)
    for model in struct.unpack_from('<II', course):
        for obj in range(3):
            for xyz, uv, _, mat, _ in geometry(course, model, obj):
                if len(uv) == 4 and mat:
                    faces[(mat, tuple(uv))].append(xyz)
    for p in range(0, len(ram)-52, 4):
        mode = ram[p+7] & 0xfc
        if (mode, ram[p+3]) not in ((0x2c, 9), (0x3c, 12)):
            continue
        stride = 12 if mode == 0x3c else 8
        xy = [struct.unpack_from('<hh', ram, p+8+j*stride) for j in range(4)]
        if not any(abs(x) < 160 and abs(y) < 120 for x, y in xy) or max(abs(c) for q in xy for c in q) > 550:
            continue
        uv = [struct.unpack_from('<BBH', ram, p+12+j*stride) for j in range(4)]
        key = ((uv[1][2], uv[0][2]), tuple(q[:2] for q in uv))
        for xyz in faces.get(key, ()):
            yield xyz, xy, p


def fit(matches, runner):
    if not matches:
        raise ValueError('No matching Stage 1 quads')
    world, screen = map(np.array, zip(*matches))
    world = world - runner

    def project(points, pose):
        x, y, z = np.moveaxis(points-pose[:3], -1, 0)
        angle = np.deg2rad(pose[3])
        c, s = np.cos(angle), np.sin(angle)
        depth = s*y + c*z
        return np.stack((x, c*y-s*z), -1) * pose[4]/np.maximum(depth, 1)[..., None]

    pose = np.array([0., -250., -400., 14., 250.])
    for cutoff in (28, 14, 7, 4, 2, 1.5):
        error = np.max(np.abs(project(world, pose)-screen), axis=(1, 2))
        keep = error < cutoff
        if keep.sum() < 8:
            raise ValueError(f'Insufficient camera correspondences at {cutoff} px')
        pose = least_squares(lambda p: (project(world[keep], p)-screen[keep]).ravel(), pose,
                             loss='soft_l1').x
    error = np.max(np.abs(project(world, pose)-screen), axis=(1, 2))
    return pose, int((error < 2).sum())


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('track', type=Path)
    cli.add_argument('ram', type=Path)
    args = cli.parse_args()
    ram = args.ram.read_bytes()
    with args.track.open('rb') as file:
        matches = list(drawn_quads(read_archives(file)['2003'], ram))
    runner = np.array(struct.unpack_from('<iii', ram, 0x9eec0))
    print('Runner XYZ:', runner)
    for base, end in ((0xae000, 0xb8000), (0xc0000, 0xd0000)):
        pose, count = fit([(xyz, xy) for xyz, xy, p in matches if base <= p < end], runner)
        print(f'{base:#x}: camera XYZ offset, pitch down (degrees), focal (320x240 px): {pose}.')
        print(f'{count} candidate matches put all four corners within 2 px on each axis.')
