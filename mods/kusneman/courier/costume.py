"""Dress the 17-part, animated player TMD and its 4-bit TIM atlas in place."""

import math
import struct
from pathlib import Path

from PIL import Image, ImageDraw

# Panel, jacket, swatches, front/back of head, lid, side pocket.
PALETTE = ('000000', '171a25', '303340', '494d58', '922918', 'cb3821',
           'fb512d', 'ff804e', '945c43', 'c0825d', 'e2aa7e', '533532',
           '27354c', '394a63', 'aebbc0', 'fff4de')
ORIGINS = [(164, 48), (140, 176), (208, 104), (0, 0), (48, 0), (112, 104), (160, 104)]


def textures(archive):
    colors = [bytes.fromhex(color) for color in PALETTE]
    palette = Image.new('P', (1, 1))
    palette.putpalette(b''.join(colors))
    panel = Image.open(Path(__file__).with_name('pack-panel.png')).quantize(
        palette=palette, dither=Image.Dither.NONE)
    # In TIM, index 0 is transparent. Use charcoal for the zip instead.
    panel = panel.point([max(i, 1) for i in range(256)])
    jacket = Image.new('P', (64, 64), 6)
    d = ImageDraw.Draw(jacket)
    for x in (12, 45):
        d.polygon([(x-4, 0), (x+4, 0), (x+4, 36), (x+1, 49), (x-3, 48)], fill=2)
        d.rectangle((x-3, 20, x+3, 22), fill=14)
    d.rectangle((30, 1, 32, 63), fill=4)
    d.rectangle((0, 56, 63, 63), fill=2)
    d.rectangle((0, 51, 63, 52), fill=14)
    swatches = Image.new('P', (48, 32), 1)
    d = ImageDraw.Draw(swatches)
    for i in range(16):
        x, y = i % 8 * 6, i // 8 * 16
        d.rectangle((x, y, x+5, y+15), fill=i)
    heads = []
    for front in (True, False):
        head = Image.new('P', (48, 48), 10 if front else 11)
        d = ImageDraw.Draw(head)
        d.rectangle((0, 0, 47, 14), fill=5)
        d.rectangle((0, 15, 47, 17), fill=2)
        if front:
            for x in (11, 30):
                d.rectangle((x, 20, x+7, 21), fill=11)
                d.rectangle((x+3, 23, x+5, 25), fill=2)
            d.line((23, 26, 21, 31, 25, 32), fill=9)
            d.line((18, 37, 29, 37), fill=8)
        else:
            d.rectangle((18, 11, 29, 14), fill=2)
            d.polygon([(0, 33), (13, 40), (34, 40), (47, 33), (47, 47), (0, 47)], fill=9)
        heads.append(head)
    lid = Image.new('P', (48, 36), 5)
    d = ImageDraw.Draw(lid)
    d.rectangle((1, 1, 46, 34), outline=2, width=3)
    d.rectangle((17, 12, 30, 17), outline=2, width=2)
    side = Image.new('P', (48, 36), 5)
    d = ImageDraw.Draw(side)
    d.rectangle((1, 1, 46, 34), outline=2, width=2)
    d.rectangle((3, 7, 44, 8), fill=4)
    d.rectangle((5, 27, 42, 29), fill=14)
    words = [sum((v >> 3) << (5*j) for j, v in enumerate(color)) for color in colors]
    for i in range(18):
        offset, = struct.unpack_from('<I', archive, i*16)
        struct.pack_into('<16H', archive, offset+20, *words)
    for i, image in enumerate([panel, jacket, swatches, *heads, lid, side]):
        offset, = struct.unpack_from('<I', archive, i*16)
        x, y, w, h = struct.unpack_from('<4H', archive, offset+56)
        if ORIGINS[i] != ((x-960)*4, y-256) or image.size != (w*4, h):
            raise ValueError(f'Unexpected player TIM layout at slot {i}')
        pixels = image.tobytes()
        archive[offset+64:offset+64+len(pixels)//2] = bytes(
            a | b << 4 for a, b in zip(pixels[::2], pixels[1::2]))


def uv(tile, x, y):
    u, v = ORIGINS[tile]
    return round(u+x), round(v+y)


def solid(material):
    return uv(2, material % 8 * 6 + 2, material // 8 * 16 + 6)


def torso(model, header, base):
    vertices, _, normals, _, packets, _, _ = struct.unpack_from('<7I', model, header)
    points, directions, faces = [], [], []
    for y, width, front, back in [(-44, 16, -6, 14), (-34, 26, -12, 21),
                                  (-7, 18, -12, 15), (6, 14, -9, 12)]:
        for x, z in [(-.65, -1), (.65, -1), (1, -.4), (1, .55),
                     (.65, 1), (-.65, 1), (-1, .55), (-1, -.4)]:
            points.append((round(width*x), y, round(z*(back if z>0 else -front))))
            directions.append((x, -.18 if y==-44 else .08, z))
    for row in range(3):
        for col in range(8):
            a, b = row*8+col, row*8+(col+1)%8
            ids = (a, b, a+8, b+8)
            tex = [uv(1, (points[j][0]+26)*63/52, (points[j][1]+44)*63/50) for j in ids]
            faces.append((ids, tex, ids))
    # PS1 strips wind clockwise viewed from outside. The pack follows the torso joint.
    for z in (11, 36):
        for y in (-34, 5):
            for x in (-20, 20):
                points.append((x, y, z))
    for corners, normal, tile in [((4, 6, 5, 7), (0, 0, 1), 0),
                                  ((0, 4, 1, 5), (0, -1, 0), 5),
                                  ((0, 2, 4, 6), (-1, 0, 0), 6),
                                  ((5, 7, 1, 3), (1, 0, 0), 6),
                                  ((2, 3, 6, 7), (0, 1, 0), None),
                                  ((0, 1, 2, 3), (0, 0, -1), None)]:
        ids = [32+i for i in corners]
        w, h = (55, 55) if tile == 0 else (47, 35)
        tex = ([uv(tile, x, y) for x, y in [(w, 0), (w, h), (0, 0), (0, h)]]
               if tile is not None else [solid(2)]*4)
        faces.append((ids, tex, [len(directions)]*4))
        directions.append(normal)
    for i, p in enumerate(points, 18):
        struct.pack_into('<3h', model, base+vertices+i*8, *p)
    for i, n in enumerate(directions, 18):
        struct.pack_into('<3h', model, base+normals+i*8, *(round(v*4096/math.hypot(*n)) for v in n))
    struct.pack_into('<I', model, header+20, len(faces))
    cursor = base+packets
    for ids, tex, ns in faces:
        model[cursor:cursor+4] = bytes((12, 8, 0, 0x3c))
        for j in range(4):
            struct.pack_into('<BBH', model, cursor+4+4*j, *tex[j], (0x7810, 0x1f, 0, 0)[j])
            struct.pack_into('<HH', model, cursor+20+4*j, 18+ns[j], 18+ids[j])
        cursor += 36
    assert cursor <= base+struct.unpack_from('<I', model, header+28+16)[0]


def costume(model, atlas, costumes):
    textures(atlas)
    # The costume selector uploads its own copies over the common player atlas.
    starts = struct.unpack_from('<3I', costumes, 4)
    tiles = {}
    for i in range(18):
        p, = struct.unpack_from('<I', atlas, 16*i)
        tiles[bytes(atlas[p+56:p+64])] = (p, i < len(ORIGINS))
    for start, stop in zip(starts, starts[1:]):
        copied = set()
        for p in range(start, stop-64, 4):
            if costumes[p:p+12] != bytes.fromhex('10000000080000002c000000'):
                continue
            rect = bytes(costumes[p+56:p+64])
            if rect in tiles:
                source, painted = tiles[rect]
                costumes[p+20:p+52] = atlas[source+20:source+52]
                if painted:
                    w, h = struct.unpack_from('<HH', rect, 4)
                    costumes[p+64:p+64+2*w*h] = atlas[source+64:source+64+2*w*h]
                copied.add(rect)
        if copied != tiles.keys():
            raise ValueError('Incomplete selectable player atlas')
    tmd, = struct.unpack_from('<I', model)
    base = tmd+12
    for part in range(17):
        header = base+28*part
        if part == 1:
            torso(model, header, base)
            continue
        vertices, _, _, _, packets, count, _ = struct.unpack_from('<7I', model, header)
        p = base+packets
        for _ in range(count):
            size, mode = model[p+1], model[p+3]
            if mode not in (0x34, 0x3c):
                raise ValueError(f'Unexpected player primitive {mode:#x}')
            n = 3+bool(mode & 8)
            ids = [struct.unpack_from('<H', model, p+6+4*(n+j))[0] for j in range(n)]
            xyz = [struct.unpack_from('<3h', model, base+vertices+8*i) for i in ids]
            y = sum(v[1] for v in xyz)/n
            if part in (9, 16):
                front = sum(v[2] for v in xyz)/n < -2
                tex = [uv(3 if front else 4, (9+x)*47/18, (14+vy)*47/26) for x, vy, z in xyz]
            else:
                if part in (2, 5): material = 6 if y < 19 else 2 if y < 24 else 9
                elif part in (3, 6, 8): material = 9
                elif part in (4, 7): material = 2
                elif part in (12, 15): material = 14 if y > 7 else 2
                elif part in (11, 14): material = 13 if y < 13 else 12
                else: material = 12
                tex = [solid(material)]*n
            for j, coords in enumerate(tex):
                struct.pack_into('<BB', model, p+4+4*j, *coords)
            p += 4+4*size
