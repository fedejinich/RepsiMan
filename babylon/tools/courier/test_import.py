import base64
import io
import struct
import unittest
from pathlib import Path

from PIL import Image
from import_courier import PARENTS, build, read_clips, tim_atlas, tmd_mesh


def quad():
    tmd = bytearray(180)
    struct.pack_into('<4I', tmd, 0, 4, 65, 0, 1)
    struct.pack_into('<7I', tmd, 16, 28, 4, 60, 4, 92, 1, 0)
    for i, (x, z) in enumerate([(0,0), (0,1), (1,0), (1,1)]):
        struct.pack_into('<3h', tmd, 44+8*i, x, 0, z)
        struct.pack_into('<3h', tmd, 76+8*i, 0, -4096, 0)
    struct.pack_into('<4B', tmd, 108, 12, 8, 0, 0x3c)
    for i, page in enumerate([0x7810, 31, 0, 0]):
        struct.pack_into('<BBH', tmd, 112+4*i, i, 17, page)
        struct.pack_into('<HH', tmd, 128+4*i, i, i)
    return tmd


class CourierImportTest(unittest.TestCase):
    def test_quad_strip_preserves_uv_seams_winding_and_joint(self):
        mesh = tmd_mesh(quad(), 1)
        self.assertEqual(mesh['indices'], [0,1,2,2,1,3])
        self.assertEqual(mesh['vertices'][27:], [1,0,1,0,-4096,0,3,17,0])
        broken = quad()
        struct.pack_into('<H', broken, 130, 4)
        with self.assertRaisesRegex(ValueError, 'outside'):
            tmd_mesh(broken, 1)

    def test_tim_clut_nibbles_and_vram_placement(self):
        tim = bytearray(82)
        struct.pack_into('<I', tim, 0, 16)
        struct.pack_into('<3I', tim, 16, 16, 8, 44)
        struct.pack_into('<3H', tim, 36, 0, 31, 31 << 10)
        struct.pack_into('<4H', tim, 72, 962, 260, 1, 1)
        tim[80:] = bytes([0x21, 0])
        url = tim_atlas(tim, 1)
        png = Image.open(io.BytesIO(base64.b64decode(url.split(',', 1)[1])))
        self.assertEqual([png.getpixel((i,4)) for i in range(7,11)],
                         [(0,0,0,0), (255,0,0,255), (0,0,255,255), (0,0,0,0)])

    def test_clip_boundaries_and_root_lift(self):
        samples = io.BytesIO()
        for tick in range(66):
            samples.write(struct.pack('<i', -9140))
            for parent in PARENTS:
                samples.write(struct.pack('<9h3iI', 4096,0,0,0,4096,0,0,0,4096,
                                          tick,-100,5,0x800d8730+80*parent))
        samples.seek(0)
        clips = read_clips(samples)
        self.assertEqual(clips['run'][0][9:12], [0,-100,5])
        self.assertEqual(clips['jump'][0][9:12], [14,-100,5])
        self.assertEqual(clips['hit'][0][9:12], [26,-160,5])

    def test_repository_output_is_refused_before_reading_disc(self):
        with self.assertRaisesRegex(ValueError, 'outside every checkout'):
            build(Path('missing'), Path('missing'), Path(__file__).parent/'assets')


if __name__ == '__main__':
    unittest.main()
