"""Rebuild 4-bit texture reads at PSX VRAM addresses and pack only referenced UVs."""

import struct
from PIL import Image


class Vram:
    def __init__(self):
        self.words = [None] * (1024 * 512)

    def upload(self, data, start):
        p = start
        while p + 8 <= len(data):
            if struct.unpack_from('<II', data, p) != (16, 8):
                raise ValueError('Expected a 4-bit TIM with a palette')
            p += 8
            for _ in range(2):
                length, x, y, w, h = struct.unpack_from('<I4H', data, p)
                if length != 12 + 2*w*h or x+w > 1024 or y+h > 512:
                    raise ValueError('Invalid TIM VRAM rectangle')
                for i in range(h):
                    dst = (y+i)*1024 + x
                    self.words[dst:dst+w] = struct.unpack_from(f'<{w}H', data, p+12+2*i*w)
                p += length
        if any(data[p:]):
            raise ValueError('Trailing TIM data')

    def patch(self, material, bounds, semi):
        page, clut = material
        if page & 0x180:
            raise ValueError('Expected a 4-bit texture page')
        left, top, right, bottom = bounds
        base = (page & 15)*64 + (page >> 4 & 1)*256*1024
        pal = (clut & 63)*16 + (clut >> 6)*1024
        pixels = bytearray()
        for v in range(top, bottom+1):
            for u in range(left, right+1):
                word = self.words[base + v*1024 + u//4]
                if word is None:
                    raise ValueError(f'Unloaded texel on page {page:#x} at {u},{v}')
                color = self.words[pal + (word >> (4*(u%4)) & 15)]
                if color is None:
                    raise ValueError(f'Unloaded CLUT {clut:#x}')
                rgb = tuple(((color >> s & 31)*255 + 15)//31 for s in (0, 5, 10))
                alpha = 255 if color else 0
                if semi and color & 0x8000:
                    blend = page >> 5 & 3
                    if blend == 0:
                        alpha = 128
                    elif blend == 2 and rgb[0] == rgb[1] == rgb[2]:
                        # glTF has no subtractive blend. Use a black shadow of equal strength on mid-gray.
                        alpha = min(255, 2*rgb[0])
                        rgb = (0, 0, 0)
                    else:
                        raise ValueError('Unsupported PSX semi-transparent blend')
                pixels.extend((*rgb, alpha))
        return Image.frombytes('RGBA', (right-left+1, bottom-top+1), bytes(pixels))


class Atlas:
    def __init__(self, vram):
        self.vram = vram
        self.tiles = {}
        self.width = 1024
        self.x = self.y = self.row = 0

    def map(self, material, uv, semi):
        if material is None:
            bounds = (0, 0, 0, 0)
        else:
            us, vs = zip(*uv)
            bounds = (min(us), min(vs), max(us), max(vs))
        key = (material, bounds, semi)
        if key not in self.tiles:
            tile = self.vram.patch(material, bounds, semi) if material else Image.new('RGBA', (1, 1), 'white')
            if self.x + tile.width > self.width:
                self.x, self.y, self.row = 0, self.y+self.row, 0
            self.tiles[key] = (self.x, self.y, tile)
            self.row = max(self.row, tile.height)
            self.x += tile.width
        x, y, _ = self.tiles[key]
        return [(x+u-bounds[0]+0.5, y+v-bounds[1]+0.5) for u, v in uv]

    def image(self):
        image = Image.new('RGBA', (self.width, self.y+self.row))
        for x, y, tile in self.tiles.values():
            image.paste(tile, (x, y))
        return image
