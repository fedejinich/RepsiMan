"""Synthetic TIM/TMD round-trip. No source, hashes, replay, or emulator required."""

import io
import json
import struct
import unittest

from PIL import Image

from disc import geometry, read_archives
from extract import position, rotation
from gltf import encode
from texture import Atlas, Vram


def rectangle(x, y, words):
    return struct.pack(f'<I4H{len(words)}H', 12 + len(words)*2, x, y, len(words), 1, *words)


class Stage(unittest.TestCase):
    def test_triangle_reads_vram_and_embeds_uvs(self):
        palette = [0, 0x001f, 0x03e0, 0x7c00] + [0]*12
        tim = struct.pack('<II', 16, 8) + rectangle(32, 310, palette) + rectangle(64, 0, [0x0321])
        vram = Vram()
        vram.upload(tim, 0)
        atlas = Atlas(vram)
        clut = 310*64 + 2
        vert = [(0, 0, 0), (150, 0, 0), (0, -75, 0)]
        packet = struct.pack('<4B', 7, 6, 1, 0x25)
        packet += struct.pack('<BBHBBHBBH', 0, 0, clut, 1, 0, 1, 2, 0, 0)
        packet += bytes([128, 128, 128, 0]) + struct.pack('<4H', 0, 1, 2, 0)
        model = struct.pack('<10I', 65, 0, 1, 28, 3, 0, 0, 52, 1, 0)
        model += b''.join(struct.pack('<hhhxx', *v) for v in vert) + packet
        ((points, uv, rgb, material, semi),) = geometry(model, 0, 0)
        self.assertEqual(points, vert)
        self.assertEqual(rgb, [(128, 128, 128)]*3)
        self.assertFalse(semi)
        faces = [([position(v, (0, 0, 0)) for v in points], atlas.map(material, uv, semi), [(1, 1, 1)]*3, semi)]
        glb = encode([('SyntheticTriangle', faces, {})], atlas)
        magic, version, size, length, kind = struct.unpack_from('<4s4I', glb)
        self.assertEqual((magic, version, size, kind), (b'glTF', 2, len(glb), 0x4e4f534a))
        doc = json.loads(glb[20:20+length])
        binary = glb[28+length:]
        def buffer(view):
            return binary[view['byteOffset']:view['byteOffset']+view['byteLength']]
        attrs = doc['meshes'][0]['primitives'][0]['attributes']
        pos = doc['accessors'][attrs['POSITION']]
        self.assertEqual(pos['min'], [-1.5, 0, 0])
        self.assertEqual(pos['max'], [0, .75, 0])
        tex = doc['accessors'][attrs['TEXCOORD_0']]
        uv = list(struct.iter_unpack('<ff', buffer(doc['bufferViews'][tex['bufferView']])))
        pixels = Image.open(io.BytesIO(buffer(doc['bufferViews'][doc['images'][0]['bufferView']])))
        self.assertEqual([pixels.getpixel((int(u*pixels.width), int(v*pixels.height))) for u, v in uv],
                         [(255, 0, 0, 255), (0, 255, 0, 255), (0, 0, 255, 255)])

    def test_unlit_masked_and_semitransparent_texels(self):
        vram = Vram()
        palette = [0, 0x8000, 0x8421, 31] + [0]*12
        vram.upload(struct.pack('<II', 16, 8) + rectangle(0, 1, palette) + rectangle(0, 0, [0x3210]), 0)
        def pixels(page, semi):
            image = vram.patch((page, 64), (0, 0, 3, 0), semi)
            return [image.getpixel((x, 0)) for x in range(4)]
        self.assertEqual([p[3] for p in pixels(0, False)], [0, 255, 255, 255])
        self.assertEqual([p[3] for p in pixels(0, True)], [0, 128, 128, 255])
        self.assertEqual(pixels(64, True)[2], (0, 0, 0, 16))

    def test_yaw_zero_reverses_the_vehicle_model_axis(self):
        _, y, _, w = rotation(0)
        self.assertAlmostEqual(abs(y), 1)
        self.assertAlmostEqual(w, 0)

    def test_rejects_unrecognized_disc(self):
        with self.assertRaisesRegex(ValueError, 'Invalid data sector'):
            read_archives(io.BytesIO(b''))


if __name__ == '__main__':
    unittest.main()
