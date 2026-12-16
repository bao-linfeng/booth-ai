"""Runtime catalogue of dimensioned Blender fixture assets."""

from pathlib import Path

ASSET_COLLECTION = 'FS62 Fixture'
KINDS = ('counter', 'display', 'meeting', 'other')
_models = {}


def configure_fixture_models(models):
    global _models
    _models = {
        asset_id: ({**item, 'path': Path(item['path'])} if 'path' in item else dict(item))
        for asset_id, item in models.items()
    }


def load_fixture_models():
    return dict(_models)
