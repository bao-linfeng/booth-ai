"""Run with blender -b --factory-startup --python-exit-code 1 --python tests/check_visible_mask.py."""
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

import bpy
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from render_supplements import Supplements


scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = 1
scene.cycles.use_denoising = False
scene.render.resolution_x = scene.render.resolution_y = 180
scene.render.resolution_percentage = 100
scene.camera.location = (0, 0, 6)
scene.camera.rotation_euler = (0, 0, 0)
scene.camera.data.lens = 50
scene.render.image_settings.file_format = 'PNG'
wall = bpy.data.objects['Cube']
bpy.ops.mesh.primitive_cube_add(size=0.45, location=(0, 0, 2))
fixture = bpy.context.object
fixture.pass_index = 1  # Simulate a custom index imported from the fixture library.
fixture['fs62_fixture_model'] = 'fixture-test'

with TemporaryDirectory() as tmp:
    job = Path(tmp)
    supplements = Supplements(scene, job, 'check', {wall})
    for name, hidden in [('visible', False), ('empty', True)]:
        wall.hide_render = hidden
        scene.render.filepath = str(job / (name + '.png'))
        bpy.ops.render.render(write_still=True)
        supplements.mask(name)
        image = bpy.data.images.load(str(job / (name + '-mask.png')))
        pixels = np.array(image.pixels).reshape(180, 180, 4)
        bpy.data.images.remove(image)
        assert pixels[90, 90, 3] == 0, 'Foreground fixture must occlude the artwork'
        assert pixels[90, 10, 3] == 0, 'Background must be transparent'
        assert hidden or tuple(pixels[90, 125]) == (1, 0, 1, 1), 'Visible artwork must be magenta'
        coverage = supplements.manifest['files'][name + '-mask.png']['coverage']
        assert coverage == pixels[:, :, 3].mean()
        assert not hidden or coverage == 0, 'Invisible artwork must produce an empty mask'
    fixture['fs62_face'] = 'fixture:front'
    supplements = Supplements(scene, job, 'fixture-check', set())
    scene.render.filepath = str(job / 'fixture.png')
    bpy.ops.render.render(write_still=True)
    supplements.mask('fixture')
    image = bpy.data.images.load(str(job / 'fixture-mask.png'))
    pixels = np.array(image.pixels).reshape(180, 180, 4)
    bpy.data.images.remove(image)
    assert tuple(pixels[90, 90]) == (1, 0, 1, 1), 'An explicitly marked fixture graphic must be editable'
