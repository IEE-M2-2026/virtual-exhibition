#!/usr/bin/env python3
"""Prepare ambientCG PaintedMetal006 maps for the runtime entrance block."""
import hashlib
import json
import os
from pathlib import Path
import tempfile
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'res/materials/painted-metal006'
OUTPUT = ROOT / 'docs/models/entrance'


def prepare(source=SOURCE, output=OUTPUT):
    maps = {}
    for key in ['Color', 'NormalGL', 'AmbientOcclusion', 'Roughness', 'Metalness']:
        with Image.open(source / f'PaintedMetal006_1K-JPG_{key}.jpg') as image:
            maps[key] = image.convert('RGB')
    # Preserve the data maps without a colour-space transform.
    maps['NormalGL'].thumbnail((512, 512), Image.Resampling.LANCZOS)
    for key in ['AmbientOcclusion', 'Roughness', 'Metalness']:
        maps[key].thumbnail((512, 512), Image.Resampling.LANCZOS)
    ao, roughness, metalness = [maps[key].getchannel('R') for key in ['AmbientOcclusion', 'Roughness', 'Metalness']]
    surface = Image.merge('RGB', (ao, roughness, metalness))
    output.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.entrance-', dir=output) as temporary:
        stage = Path(temporary)
        maps['Color'].save(stage / 'albedo.webp', quality=90, method=6)
        maps['NormalGL'].save(stage / 'normal.webp', lossless=True, method=6)
        surface.save(stage / 'surface.webp', lossless=True, method=6)
        textures = {}
        for name in ['albedo', 'normal', 'surface']:
            payload = (stage / f'{name}.webp').read_bytes()
            textures[name] = {'src': f'./models/entrance/{name}.webp', 'sha256': hashlib.sha256(payload).hexdigest(), 'bytes': len(payload)}
        data = {'schema_version': 1, 'source': 'https://ambientcg.com/view?id=PaintedMetal006', 'license': 'CC0-1.0',
                'position': [-20.1, 2.3, 0], 'size': [.4, 4.2, 5.7], 'tile_metres': 2, 'textures': textures}
        (stage / 'manifest.json').write_text(json.dumps(data, indent=2) + '\n')
        for name in ['albedo.webp', 'normal.webp', 'surface.webp', 'manifest.json']:
            os.replace(stage / name, output / name)
    for image in maps.values(): image.close()
    surface.close()
    print('Entrance maps:', sum(item['bytes'] for item in textures.values()), 'bytes')


if __name__ == '__main__':
    prepare()
