import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
job = Path(sys.argv[-1])
config_path = job / 'config.json'
config = json.loads(config_path.read_text(encoding='utf-8'))
from fixture_catalog import configure_fixture_models
fixture_models = config.get('fixture_models', {})
blend_assets = config.get('blend_assets', {})
if isinstance(fixture_models, list):
    fixture_models = {
        item['modelId']: {
            'id': item['modelId'], 'kind': item.get('kind', 'other'), 'name': item.get('name', item['modelId']),
            'width': item['width'], 'depth': item['depth'], 'height': item.get('height', 1000),
            'path': blend_assets[item['modelId']]['path'],
        }
        for item in fixture_models if item.get('modelId') in blend_assets
    }
elif isinstance(fixture_models, dict):
    fixture_models = {
        mid: {**item, 'height': item.get('height', blend_assets.get(mid, {}).get('height', 1000))}
        for mid, item in fixture_models.items()
    }
configure_fixture_models(fixture_models)
from layout_model import configure_calculation, validate_layout

layout = config['layout']
configure_calculation(layout.pop('calculation'))
for index, door in enumerate(layout.pop('doors', []), 1):
    layout['walls'].append({
        'id': f'door-{index}', 'name': door['name'], 'x': door['x'], 'y': door['y'],
        'length': 992, 'thickness': 62, 'angle': door.get('angle', 0), 'finish': 'bare',
        'doorSku': f"FS62-992x{door['height']}M", 'height': door['height'],
    })
for wall in layout['walls']:
    wall.setdefault('finish', 'bare' if wall.get('bare') else 'purple')
config['layout'] = validate_layout(config['layout'])
config_path.write_text(json.dumps(config, ensure_ascii=False), encoding='utf-8')
sys.argv[-1] = str(job)
import render_layout
