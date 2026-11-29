#!/usr/bin/env python3
import runpy
import tempfile
import unittest
from pathlib import Path


disc_files = runpy.run_path(str(Path(__file__).with_name('verify-local-boot.py')))['disc_files']


class DiscSelectionTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.disc = Path(tmp.name)
        self.cue = self.disc / 'Game.cue'
        self.tracks = [self.disc / f'Track {i}.bin' for i in range(1, 9)]
        records = []
        for i, track in enumerate(self.tracks, start=1):
            track.write_bytes(bytes(2352))
            records += [f'FILE "{track.name}" BINARY',
                        f'  TRACK {i:02} {"MODE2/2352" if i == 1 else "AUDIO"}']
        self.cue.write_text('\n'.join(records))

    def test_only_manifest_files_reach_the_picker(self):
        for f in [self.cue, *self.tracks]:
            (self.disc / ('._' + f.name)).write_bytes(bytes(4096))
        (self.disc / 'old.bin').touch()
        self.assertEqual(disc_files(self.disc), [self.cue, *self.tracks])

    def test_rejects_missing_referenced_track(self):
        self.tracks[-1].unlink()
        with self.assertRaisesRegex(ValueError, 'track 8'):
            disc_files(self.disc)

    def test_rejects_ambiguous_cue(self):
        (self.disc / 'Another.cue').touch()
        with self.assertRaisesRegex(ValueError, 'one visible CUE'):
            disc_files(self.disc)


if __name__ == '__main__':
    unittest.main()
