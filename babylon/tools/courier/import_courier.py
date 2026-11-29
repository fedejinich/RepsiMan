"""Build a private Babylon courier from the verified local mod and a native replay."""
import argparse
import base64
import hashlib
import io
import json
import os
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[2] / 'mods/kusneman/courier'))
from build import NAME, read_asset

TMD = (294, 25900, '34e2b10efc35b4e5171984e136639d762ee31b17e71295e9e0e373f8189e25d0')
TIM = (307, 33332, 'e6685a10f06a6915b72e9d87addfe19b86e1a763496ce4b190bba8c492efc283')
CORE = '5a3698c044acc1d39236dddf172330d37420cdf9d871c8f8eff9d98a079c012b'
PARENTS = [-1, 0, 1, 2, 3, 1, 5, 6, 1, 8, 0, 10, 11, 0, 13, 14]


def tmd_mesh(file, joint_count):
    start, = struct.unpack_from('<I', file)
    magic, flags, count = struct.unpack_from('<3I', file, start)
    if (magic, flags) != (65, 0) or count < joint_count:
        raise ValueError('Expected a relative-offset TMD with all active player parts')
    base = start + 12
    verts, triangles, lookup = [], [], {}
    for bone in range(joint_count):
        xyz, nv, normals, nn, cursor, polys, _ = struct.unpack_from('<7I', file, base + 28*bone)
        cursor += base
        for _ in range(polys):
            _, words, _, mode = struct.unpack_from('<4B', file, cursor)
            if (mode, words) not in ((0x34, 6), (0x3c, 8)):
                raise ValueError('Expected GT3 or GT4 primitive')
            corners = words // 2
            face = []
            for j in range(corners):
                u, v, page = struct.unpack_from('<BBH', file, cursor + 4 + 4*j)
                if (j == 0 and page != 0x7810) or (j == 1 and page != 0x1f):
                    raise ValueError('Unknown texture page or CLUT')
                ni, vi = struct.unpack_from('<2H', file, cursor + 4 + 4*(corners+j))
                if vi >= nv or ni >= nn:
                    raise ValueError('Primitive vertex/normal outside the TMD')
                key = bone, vi, ni, u, v
                if key not in lookup:
                    lookup[key] = len(verts) // 9
                    verts.extend((*struct.unpack_from('<3h', file, base+xyz+8*vi),
                                  *struct.unpack_from('<3h', file, base+normals+8*ni), u, v, bone))
                face.append(lookup[key])
            triangles.extend(face[:3])
            if corners == 4:
                triangles.extend((face[2], face[1], face[3]))
            cursor += 4 + 4*words
    return {'vertices': verts, 'indices': triangles}


def tim_atlas(file, tile_count):
    image = Image.new('RGBA', (256, 256))
    for tile in range(tile_count):
        pos, = struct.unpack_from('<I', file, 16*tile)
        if struct.unpack_from('<3I', file, pos) != (16, 8, 44):
            raise ValueError('Expected indexed 4-bit TIM with one CLUT')
        palette = []
        for word in struct.unpack_from('<16H', file, pos+20):
            palette.append(tuple(((word >> k) & 31)*255//31 for k in (0, 5, 10)) + (255 if word else 0,))
        x, y, w, h = struct.unpack_from('<4H', file, pos+56)
        x, y = (x-960)*4, y-256
        if x < 0 or y < 0 or x + 4*w > 256 or y+h > 256:
            raise ValueError('TIM tile outside expected player page')
        pixels = file[pos+64:pos+64+2*w*h]
        patch = Image.new('RGBA', (4*w, h))
        patch.putdata([palette[index] for b in pixels for index in (b & 15, b >> 4)])
        image.paste(patch, (x, y))
    buf = io.BytesIO()
    image.save(buf, 'PNG')
    return 'data:image/png;base64,' + base64.b64encode(buf.getvalue()).decode('ascii')


def read_clips(stream):
    clips = {}
    for name, frames in [('run', 14), ('jump', 12), ('hit', 40)]:
        poses = []
        for _ in range(frames):
            lift, = struct.unpack('<i', stream.read(4))
            pose = []
            for joint, expected in enumerate(PARENTS):
                *basis, x, y, z, ptr = struct.unpack('<9h3iI', stream.read(34))
                if ptr != 0x800d8730 + expected*80 or any(abs(sum(a*a for a in basis[i:i+3]) - 4096**2) > 250000 for i in (0, 3, 6)):
                    raise ValueError('Replay did not reach the verified player skeleton')
                if joint == 0 and name == 'hit':
                    y += lift + 9080
                pose.extend((*basis, x, y, z))
            poses.append(pose)
        clips[name] = poses
    if stream.read(1) or clips['run'][0] == clips['run'][7] or clips['jump'][0] == clips['jump'][6]:
        raise ValueError('Missing or unexpected pose data')
    return clips


def build(disc, tools, output):
    output = output.expanduser().resolve()
    if any((p/'.git').exists() for p in (output, *output.parents)):
        raise ValueError('Use a private output directory outside every checkout')
    core = tools/'pcsx_rearmed_libretro.dylib'
    if hashlib.sha256(core.read_bytes()).hexdigest() != CORE:
        raise ValueError('A different libretro core cannot reproduce the reference timing')
    with (disc/f'{NAME} (Track 1).bin').open('rb') as track:
        mesh = tmd_mesh(read_asset(track, *TMD), len(PARENTS))
        atlas = tim_atlas(read_asset(track, *TIM), 18)
    with tempfile.TemporaryDirectory(prefix='kusneman-motion-') as tmp:
        exe = Path(tmp)/'sample'
        subprocess.run(['cc', '-std=c11', '-O2', '-I', tools, HERE/'sample.c', core, '-o', exe], check=True)
        subprocess.run([exe, (disc/f'{NAME}.cue').resolve(), 'poses.bin'], cwd=tmp, check=True,
                       env={**os.environ, 'DYLD_LIBRARY_PATH': str(tools)})
        with (Path(tmp)/'poses.bin').open('rb') as f:
            clips = read_clips(f)
    output.mkdir(parents=True, exist_ok=True, mode=0o700)
    asset = {'format': 'courier-tmd-v1', **mesh, 'parents': PARENTS, 'atlas': atlas, 'clips': clips}
    with tempfile.NamedTemporaryFile('w', dir=output, delete=False) as temp:
        json.dump(asset, temp, separators=(',', ':'))
    target = output/'courier.json'
    os.replace(temp.name, target)
    print(f'{target}: {len(mesh["indices"])//3} triangles, {len(PARENTS)} joints, {len(clips["run"])} run / {len(clips["jump"])} jump / {len(clips["hit"])} hit frames')


if __name__ == '__main__':
    local = Path.home()/'Library/Application Support/Kusneman'
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--disc', type=Path, default=local/'picker', help='verified modded local CUE/BIN directory')
    ap.add_argument('--tools', type=Path, default=Path.home()/'Downloads/Kusneman-Courier', help='pinned PCSX-ReARMed libretro core and libretro.h')
    ap.add_argument('--output', type=Path, default=local/'babylon-private', help='external KUSNEMAN_PACK directory')
    args = ap.parse_args()
    build(args.disc.resolve(), args.tools.resolve(), args.output)
