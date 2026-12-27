"""FS62 supplementary PNGs from the visible object index pass (Blender 5)."""
import hashlib
import json

import blf
import bpy
import imbuf
import numpy as np
from mathutils import Vector


def write_png(path, pixels):
    height, width, _ = pixels.shape
    image = bpy.data.images.new('FS62 output', width, height, alpha=True)
    try:
        image.pixels.foreach_set(pixels.ravel())
        image.file_format = 'PNG'
        image.filepath_raw = str(path)
        image.save()
    finally:
        bpy.data.images.remove(image)


def dimension_lines(canvas, horizontal, vertical, pixels_per_meter, path, title):
    height, width, _ = canvas.shape
    x = round((width - horizontal * pixels_per_meter) / 2)
    y = round((height - vertical * pixels_per_meter) / 2)
    right, top = width - x, height - y
    ink = (0.13, 0.23, 0.35, 1)
    for edge in (x, right):
        canvas[y-55:y-5, edge:edge+2] = ink
    canvas[y-40:y-38, x:right] = ink
    for edge in (y, top):
        canvas[edge:edge+2, right+5:right+55] = ink
    canvas[y:top, right+38:right+40] = ink
    for dx in range(-6, 7):
        for a, b in ((x, y-40), (right, y-40), (right+38, y), (right+38, top)):
            canvas[b+dx:b+dx+3, a+dx] = ink
    write_png(path, canvas)
    buffer = imbuf.load(str(path))
    with blf.bind_imbuf(0, buffer):
        def label(text, pos_x, pos_y, size, centered=False):
            blf.size(0, size)
            blf.color(0, *ink)
            blf.position(0, pos_x - (blf.dimensions(0, text)[0]/2 if centered else 0), pos_y, 0)
            blf.draw_buffer(0, text)
        label('FS62   /   ' + title + '   /   DRAFT', 40, height-63, 35)
        label('DIMENSIONS IN mm', width-300, height-60, 24)
        label(str(round(horizontal * 1000)), width/2, y-83, 32, True)
        label(str(round(vertical * 1000)), right+56, height/2-11, 32)
    imbuf.write(buffer, filepath=str(path))


class Supplements:
    def __init__(self, scene, job, execution_id, editable):
        self.scene = scene
        self.job = job
        self.manifest = dict(version=1, blender=bpy.app.version_string, executionId=execution_id, files={})
        # Never infer editability from an imported material, mesh name or pass ID.
        # Only the independently modelled display surface can opt in.
        for obj in scene.objects:
            fixture_face = obj.get('fs62_fixture_model') and obj.get('fs62_face') == 'fixture:front'
            obj.pass_index = 1 if obj in editable or fixture_face else 0
        layer = bpy.context.view_layer
        layer.use_pass_object_index = True
        tree = bpy.data.node_groups.new('FS62 object pass', 'CompositorNodeTree')
        scene.compositing_node_group = tree
        tree.interface.new_socket(name='Image', in_out='OUTPUT', socket_type='NodeSocketColor')
        source = tree.nodes.new('CompositorNodeRLayers')
        source.layer = layer.name
        tree.links.new(source.outputs['Image'], tree.nodes.new('NodeGroupOutput').inputs[0])
        # Lossless, scene-linear, no display curves on the numeric index.
        output = tree.nodes.new('CompositorNodeOutputFile')
        output.format.media_type = 'IMAGE'
        output.format.file_format = 'OPEN_EXR'
        output.format.color_depth = '32'
        output.directory = str(job)
        output.file_name = 'visible'
        output.file_output_items.clear()
        output.file_output_items.new('RGBA', '')
        index = source.outputs.get('Object Index') or source.outputs['IndexOB']
        tree.links.new(index, output.inputs[0])
        scene.render.use_compositing = True

    def read_pass(self):
        path = self.job / 'visible.exr'
        image = bpy.data.images.load(str(path), check_existing=False)
        try:
            width, height = image.size
            if (width, height) != (self.scene.render.resolution_x, self.scene.render.resolution_y):
                raise ValueError('FS62 object pass has wrong dimensions')
            pixels = np.empty(width * height * 4, dtype=np.float32)
            image.pixels.foreach_get(pixels)
            return np.rint(pixels.reshape(height, width, 4)[:, :, 0]).astype(np.int32)
        finally:
            bpy.data.images.remove(image)
            path.unlink()

    def record(self, name, **extra):
        cam = self.scene.camera
        lens = cam.data
        self.manifest['files'][name] = dict(
            width=self.scene.render.resolution_x, height=self.scene.render.resolution_y,
            sha256=hashlib.sha256((self.job / name).read_bytes()).hexdigest(),
            camera=dict(type=lens.type, matrix=[v for row in cam.matrix_world for v in row],
                        lens=lens.lens, scale=lens.ortho_scale, shiftX=lens.shift_x, shiftY=lens.shift_y),
            **extra)

    def mask(self, view):
        self.record(view + '.png')
        selected = self.read_pass() == 1
        pixels = np.zeros((*selected.shape, 4), dtype=np.float32)
        pixels[selected] = (1, 0, 1, 1)
        name = view + '-mask.png'
        write_png(self.job / name, pixels)
        self.record(name, coverage=float(selected.mean()))

    def drawings(self, width, depth, height, studio):
        scene = self.scene
        scene.cycles.samples = 1
        scene.cycles.use_denoising = False
        scene.cycles.max_bounces = 0
        for obj in studio.objects:
            if obj.type != 'CAMERA':
                obj.hide_render = True
        # Each visible object gets a separate ID, retaining seams and occlusions
        # without drawing hidden wireframe edges or baked textures.
        meshes = (obj for obj in scene.objects if obj.type == 'MESH')
        for i, obj in enumerate(meshes, 1):
            obj.pass_index = i
        cam = scene.camera
        cam.data.type = 'ORTHO'
        cam.data.shift_x = cam.data.shift_y = 0
        w, h = 1800, 1400
        scene.render.resolution_x, scene.render.resolution_y = w, h
        center = Vector((width/2, depth/2, height/2))
        for name, title, direction, horizontal, vertical in (
            ('drawing-top.png', 'PLAN', (0, 0, 1), width, depth),
            ('drawing-front.png', 'FRONT', (0, -1, 0), width, height),
            ('drawing-side.png', 'LEFT', (-1, 0, 0), depth, height),
        ):
            cam.location = center + Vector(direction) * max(width, depth, height) * 2
            cam.rotation_euler = (0, 0, 0) if direction[2] else (-Vector(direction)).to_track_quat('-Z', 'Y').to_euler()
            pixels_per_meter = min((w-360)/horizontal, (h-300)/vertical)
            cam.data.ortho_scale = w/pixels_per_meter
            bpy.context.view_layer.update()
            bpy.ops.render.render()
            ids = self.read_pass()
            edges = (ids != np.roll(ids, 1, axis=0)) | (ids != np.roll(ids, 1, axis=1))
            canvas = np.ones((h, w, 4), dtype=np.float32)
            canvas[ids > 0] = (0.94, 0.96, 0.98, 1)
            canvas[edges | np.roll(edges, 1, axis=0) | np.roll(edges, 1, axis=1)] = (0.1, 0.16, 0.24, 1)
            dimension_lines(canvas, horizontal, vertical, pixels_per_meter, self.job / name, title)
            self.record(name)
        (self.job / 'manifest.json').write_text(json.dumps(self.manifest), encoding='utf-8')
