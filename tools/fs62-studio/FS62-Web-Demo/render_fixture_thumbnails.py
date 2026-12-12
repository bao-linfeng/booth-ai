"""Render catalogue thumbnails with Blender in background mode.

blender -b --factory-startup --disable-autoexec --python render_fixture_thumbnails.py
Pass catalogue IDs after -- to render only those fixtures.
"""

import sys
from pathlib import Path

import bpy
from mathutils import Vector

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from fixture_catalog import ASSET_COLLECTION, fixture_thumbnail, load_fixture_models


def studio():
    scene = bpy.context.scene
    for obj in list(scene.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = 20
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 440
    scene.render.resolution_y = 352
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'WEBP'
    scene.render.image_settings.quality = 89
    scene.world = bpy.data.worlds.new('Thumbnail ambient')
    scene.world.use_nodes = True
    scene.world.node_tree.nodes['Background'].inputs['Strength'].default_value = .38

    camera = bpy.data.objects.new('Thumbnail camera', bpy.data.cameras.new('Thumbnail camera'))
    camera.data.type = 'ORTHO'
    scene.collection.objects.link(camera)
    scene.camera = camera

    bpy.ops.mesh.primitive_plane_add(size=200, location=(0, 0, -.003))
    backdrop = bpy.data.materials.new('Thumbnail backdrop')
    backdrop.use_nodes = True
    shader = backdrop.node_tree.nodes.get('Principled BSDF')
    shader.inputs['Base Color'].default_value = (.34, .39, .42, 1)
    shader.inputs['Roughness'].default_value = .85
    bpy.context.object.data.materials.append(backdrop)

    lights = []
    for name in ('Key', 'Fill', 'Rim'):
        light = bpy.data.objects.new(name, bpy.data.lights.new(name, 'AREA'))
        scene.collection.objects.link(light)
        lights.append(light)
    return scene, camera, lights


def render_fixture(scene, camera, lights, model):
    with bpy.data.libraries.load(str(model['path'])) as (source, imported):
        if ASSET_COLLECTION not in source.collections:
            raise ValueError(f"Missing fixture collection in {model['id']}")
        imported.collections = [ASSET_COLLECTION]
    collection = imported.collections[0]
    scene.collection.children.link(collection)
    bpy.context.view_layer.update()
    meshes = [obj for obj in collection.all_objects if obj.type == 'MESH']
    points = [obj.matrix_world @ Vector(corner) for obj in meshes for corner in obj.bound_box]
    if not points:
        raise ValueError(f"No mesh geometry in {model['id']}")

    height = model['height'] / 1000
    scale = max(model[field] for field in ('width', 'depth', 'height')) / 1000
    direction = Vector((.53, -1, .49))
    if model['depth'] > model['width'] * 1.35:
        direction = Vector((1, -.57, .48))
    if model.get('thumbnailReverse'):
        direction.x, direction.y = -direction.x, -direction.y
    rotation = (-direction).to_track_quat('-Z', 'Y')
    right = rotation @ Vector((1, 0, 0))
    up = rotation @ Vector((0, 1, 0))
    horizontal = [point.dot(right) for point in points]
    vertical = [point.dot(up) for point in points]
    center = Vector((0, 0, height / 2))
    center += right * ((min(horizontal) + max(horizontal)) / 2 - center.dot(right))
    center += up * ((min(vertical) + max(vertical)) / 2 - center.dot(up))
    camera.location = center + direction.normalized() * (scale * 4)
    camera.rotation_euler = rotation.to_euler()
    aspect = scene.render.resolution_x / scene.render.resolution_y
    camera.data.ortho_scale = 1.20 * max(max(horizontal) - min(horizontal),
                                        aspect * (max(vertical) - min(vertical)))
    for light, offset, power, size in zip(lights,
            ((-1.6, -2.1, 2.8), (2.2, -.8, 1.9), (.2, 1.5, 2.6)),
            (520, 220, 390), (2.0, 1.8, 1.5)):
        light.location = Vector(offset) * scale
        light.rotation_euler = (Vector((0, 0, height / 2)) - light.location).to_track_quat('-Z', 'Y').to_euler()
        light.data.energy = power * scale ** 2
        light.data.size = size * scale

    target = fixture_thumbnail(model)
    target.parent.mkdir(parents=True, exist_ok=True)
    staging = target.with_suffix('.pending.webp')
    scene.render.filepath = str(staging)
    bpy.ops.render.render(write_still=True)
    staging.replace(target)
    print(f"Thumbnail saved: {model['id']}", flush=True)
    for obj in list(collection.all_objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.collections.remove(collection)


if __name__ == '__main__':
    catalogue = load_fixture_models()
    ids = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else catalogue
    scene, camera, lights = studio()
    for asset_id in ids:
        render_fixture(scene, camera, lights, catalogue[asset_id])
