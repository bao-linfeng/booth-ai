import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
job = Path(sys.argv[-1])
config_path = job / 'config.json'
config = json.loads(config_path.read_text(encoding='utf-8'))
from layout_model import validate_layout

layout = config['layout']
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
