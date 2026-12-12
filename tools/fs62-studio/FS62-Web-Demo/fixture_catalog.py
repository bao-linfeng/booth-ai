"""Read the shared catalogue of dimensioned Blender fixture assets."""

import json
import re
from pathlib import Path

LIBRARY = Path(__file__).resolve().parent.parent / '03_Blender产品库'
ASSET_COLLECTION = 'FS62 Fixture'
KINDS = ('counter', 'display', 'meeting', 'other')
PUBLIC_FIELDS = ('id', 'kind', 'name', 'width', 'depth', 'height', 'group', 'publisher', 'license', 'sku')


def load_fixture_models():
    models = {}
    for folder in ('通用展具', '公司展具'):
        root = LIBRARY / folder
        catalog = root / '展具目录.json'
        if not catalog.is_file():
            continue
        for item in json.loads(catalog.read_text(encoding='utf-8-sig')):
            asset_id = item['id']
            filename = item['file']
            if (not re.fullmatch('[a-z][a-z0-9-]{0,63}', asset_id) or asset_id in models or
                    Path(filename).name != filename or Path(filename).suffix.lower() != '.blend' or
                    item['kind'] not in KINDS or not isinstance(item['name'], str) or
                    any(type(item[key]) is not int or item[key] <= 0 for key in ('width', 'depth', 'height'))):
                raise ValueError(f'展具目录中的型号或尺寸无效：{asset_id}')
            models[asset_id] = {**item, 'group': folder, 'path': root / filename}
    return models


def public_fixture_models():
    result = []
    for item in load_fixture_models().values():
        if not item['path'].is_file():
            continue
        entry = {key: item[key] for key in PUBLIC_FIELDS if key in item}
        if fixture_thumbnail(item).is_file():
            entry['thumbnail'] = f"/api/fixture-models/{item['id']}/thumbnail.webp"
        result.append(entry)
    return result


def fixture_thumbnail(item):
    return item['path'].parent / '缩略图' / (item['id'] + '.webp')
