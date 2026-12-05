"""Validate the local painted-metal material and its packed data channels."""
import hashlib
import json
from pathlib import Path
import unittest
from PIL import Image, ImageChops

ROOT = Path(__file__).resolve().parents[1]


class EntranceAssetTests(unittest.TestCase):
    def test_local_files_and_hashes(self):
        data = json.loads((ROOT / 'docs/models/entrance/manifest.json').read_text())
        self.assertEqual(data['license'], 'CC0-1.0')
        self.assertEqual(data['source'], 'https://ambientcg.com/view?id=PaintedMetal006')
        for asset in data['textures'].values():
            self.assertTrue(asset['src'].startswith('./models/entrance/'))
            payload = (ROOT / 'docs' / asset['src'][2:]).read_bytes()
            self.assertEqual(len(payload), asset['bytes'])
            self.assertEqual(hashlib.sha256(payload).hexdigest(), asset['sha256'])
        self.assertAlmostEqual(data['position'][1] - data['size'][1] / 2, .2)
        self.assertGreaterEqual(data['size'][2], 5.6)

    def test_packed_channels_are_data_not_colour_corrected(self):
        with Image.open(ROOT / 'docs/models/entrance/surface.webp') as packed:
            self.assertEqual(packed.size, (512, 512))
            for channel, name in enumerate(['AmbientOcclusion', 'Roughness', 'Metalness']):
                with Image.open(ROOT / f'res/materials/painted-metal006/PaintedMetal006_1K-JPG_{name}.jpg') as source:
                    expected = source.convert('RGB')
                    expected.thumbnail((512, 512), Image.Resampling.LANCZOS)
                    self.assertIsNone(ImageChops.difference(packed.getchannel(channel), expected.getchannel('R')).getbbox())

    def test_normal_map_preserves_opengl_convention(self):
        with Image.open(ROOT / 'res/materials/painted-metal006/PaintedMetal006_1K-JPG_NormalGL.jpg') as source:
            expected = source.convert('RGB')
            expected.thumbnail((512, 512), Image.Resampling.LANCZOS)
            with Image.open(ROOT / 'docs/models/entrance/normal.webp') as actual:
                self.assertIsNone(ImageChops.difference(expected, actual.convert('RGB')).getbbox())


if __name__ == '__main__':
    unittest.main()
