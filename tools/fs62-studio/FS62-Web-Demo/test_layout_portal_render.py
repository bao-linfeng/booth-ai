"""Verify native arch parts and installed connectors in the exported FS62 frame."""

import json
import base64
import io
import struct
import subprocess
import tempfile
import unittest
from collections import Counter
from pathlib import Path
from unittest.mock import patch
from PIL import Image

from layout_art import artwork_directions, artwork_palette, create_background, custom_background, read_image
from layout_cetaphil import build_cetaphil
from layout_gpt_image import ARTWORK_SAMPLE_PROMPT, DEFAULT_IMAGE_MODEL, ArtworkSampleUnavailable, openai_image
from layout_model import artwork_surfaces, portal_mount_seats, portal_sections
from server import ROOT, SCENE, find_blender


class PortalStock(unittest.TestCase):
    def test_two_chatgpt_samples_supply_different_wall_graphics(self):
        layout=build_cetaphil({})['layout']
        surfaces=artwork_surfaces(layout,layout)
        directions=artwork_directions(layout,surfaces)
        prompt=ARTWORK_SAMPLE_PROMPT
        palette=artwork_palette(prompt)
        samples=[create_background(prompt,'',layout,layout,index) for index in (0,1)]
        self.assertTrue(all(data['mode']=='openai-sample' and data['sampleCount']==2 for data in samples))
        self.assertNotEqual(samples[0]['boards']['hero'],samples[0]['boards']['exterior'])
        for key in ('w1-front','w2-front','w1-a1-leg-outer'):
            face=next(item for item in surfaces if item['key']==key)
            rendered=[]
            for data in samples:
                boards={name:read_image(value).convert('RGB') for name,value in data['boards'].items()}
                image=custom_background(prompt,face,directions[key],palette,boards,data['round'],full_bleed=True)
                rendered.append(image.resize((48,48)).tobytes())
            self.assertNotEqual(*rendered,key)
        with self.assertRaises(ArtworkSampleUnavailable):
            create_background('绿色森林展','',layout,layout)

    def test_live_artwork_sends_role_briefs_and_shares_the_style_reference(self):
        layout=build_cetaphil({})['layout']
        with patch('layout_art.openai_image',side_effect=lambda *args:Image.new('RGB',(96,96),'navy')) as generate:
            result=create_background('新品展，极简留白','key-for-test',layout,layout,1)
        self.assertEqual(result['mode'],'openai')
        first,*other=[call.args for call in generate.call_args_list]
        self.assertIsNone(first[4])
        self.assertTrue(other)
        self.assertEqual(len({call[2] for call in [first,*other]}),generate.call_count)
        self.assertTrue(all('新品展，极简留白' in call[2] and 'diagonal' in call[2] for call in [first,*other]))
        self.assertTrue(all(call[4]==base64.b64decode(next(iter(result['boards'].values()))) for call in other))

    def test_openai_image_request_uses_image_api_and_multipart_reference(self):
        image=io.BytesIO()
        Image.new('RGB',(12,8),'blue').save(image,'WEBP')
        data=image.getvalue()
        response=json.dumps({'data':[{'b64_json':base64.b64encode(data).decode()}]}).encode()
        with patch('layout_gpt_image.urlopen',side_effect=lambda *a,**k:io.BytesIO(response)) as urlopen:
            self.assertEqual(openai_image('key-for-test',DEFAULT_IMAGE_MODEL,'蓝白色','1024x1024').size,(12,8))
            openai_image('key-for-test',DEFAULT_IMAGE_MODEL,'蓝白色','1536x1024',data)
        generate,edit=[call.args[0] for call in urlopen.call_args_list]
        self.assertTrue(generate.full_url.endswith('/images/generations'))
        self.assertIn('蓝白色',json.loads(generate.data)['prompt'])
        self.assertTrue(edit.full_url.endswith('/images/edits'))
        self.assertIn(b'name="image"; filename="identity.webp"',edit.data)
        self.assertIn(data,edit.data)

    def test_full_width_stock_and_mounting_phase(self):
        self.assertEqual(list(portal_sections(992,2976)),[('FS62-992x2976',2976,False)])
        self.assertEqual(list(portal_sections(992,3472)),[
            ('FS62-992x2976',2976,False),('FS62-496x992',496,True)])
        self.assertEqual(list(portal_sections(496,2480)),[('FS62-496x2480',2480,False)])
        arch={'offset':0,'span':992}
        self.assertEqual(portal_mount_seats({'length':992},arch),[155,837])
        self.assertEqual(portal_mount_seats({'length':1984},{**arch,'offset':496}),[651,837,1147,1333])
        self.assertEqual(portal_mount_seats({'length':1984},{**arch,'offset':1}),[])

    def test_artwork_splits_each_bend_and_both_faces(self):
        layout=build_cetaphil({})['layout']
        surfaces=artwork_surfaces(layout,layout)
        self.assertEqual(len(surfaces),33)
        self.assertEqual(len({row['key'] for row in surfaces}),33)
        self.assertEqual({row['code'] for row in surfaces},{'MCZ-02'})
        bends=[row for row in surfaces if row.get('section')=='bend']
        self.assertEqual(Counter((row['w'],round(row['h'],1)) for row in bends),{(992,807.3):4,(992,709.9):4})
        straight=[row for row in surfaces if row.get('section') in ('top','leg')]
        self.assertEqual(Counter(row['h'] for row in straight),{2480:8,2976:8})

    def test_custom_artwork_varies_on_equal_size_walls_and_arch_legs(self):
        layout=build_cetaphil({})['layout']
        surfaces=artwork_surfaces(layout,layout)
        directions=artwork_directions(layout,surfaces)
        by_id={face['key']:face for face in surfaces}
        prompt='清新蓝白，细胞显微纹理'
        palette=artwork_palette(prompt)

        def draw(face_id):
            return custom_background(prompt,by_id[face_id],directions[face_id],palette,{})

        for keys in (
            ('w1-front','w2-back','w4-front','w2-front','w3-front'),
            ('w1-a1-leg-outer','w2-a1-leg-outer','w4-a1-leg-inner'),
        ):
            images=[draw(key) for key in keys]
            self.assertEqual(len({img.size for img in images}),1)
            # Compare large visual areas as well as outlines and small marks.
            reduced=[img.resize((16,16)).tobytes() for img in images]
            for index,current in enumerate(reduced):
                for prior in reduced[:index]:
                    difference=sum(abs(a-b) for a,b in zip(current,prior))/len(current)
                    self.assertGreater(difference,3)

    @unittest.skipUnless(find_blender() and SCENE.is_file(),'Blender and the demo source scene are required')
    def test_cetaphil_structure_matches_bom(self):
        layout=build_cetaphil({})['layout']
        with tempfile.TemporaryDirectory() as address:
            job=Path(address)
            (job/'config.json').write_text(json.dumps({'layout':layout,'structure':True}),encoding='utf-8')
            # Blender localizes the names of newly created nodes in this configuration.
            chinese_nodes = ('import bpy; view = bpy.context.preferences.view; '
                             'view.language = "zh_HANS"; view.use_translate_new_dataname = True')
            result=subprocess.run([find_blender(),'-b',str(SCENE),'--disable-autoexec','--python-exit-code','1',
                                   '--python-expr',chinese_nodes,'--python',str(ROOT/'render_layout.py'),
                                   '--',str(job)],capture_output=True,timeout=65)
            self.assertEqual(result.returncode,0,(result.stdout+result.stderr).decode('utf-8','replace'))
            bom=json.loads((job/'bom.json').read_text(encoding='utf-8'))
            glb=(job/'structure.glb').read_bytes()
        end=20+struct.unpack_from('<I',glb,12)[0]
        model=json.loads(glb[20:end])
        nodes=[node for node in model['nodes'] if '料号' in node.get('extras',{})]
        counts=Counter(node['extras']['料号'] for node in nodes)
        self.assertEqual(counts,Counter({row['code']:row['qty'] for row in bom['rows']
                                         if row['code'] and row['group']!='画面排版'}))
        artwork=[row for row in bom['rows'] if row['group']=='画面排版']
        self.assertEqual(len(artwork),33)
        self.assertTrue(all(row['code']=='MCZ-02' and row['qty']==1 for row in artwork))
        self.assertEqual(Counter(row['spec'] for row in artwork if '弧形框' in row['name']),
                         {'992 × 807.3 mm':4,'992 × 709.9 mm':4})
        self.assertEqual(bom['frames'],20)
        self.assertEqual(counts,Counter({'FS62-992x992':4,'FS62-992x2480':8,'FS62-992x2976':4,'FS62-4Y992×992':4,
                                         'FS62-AC0001':24,'FS62-AC0015':28,'FS62-AC0002':56}))
        parts=[node for node in nodes if node['extras']['料号']=='FS62-4Y992×992']
        for part in parts:
            primitive=model['meshes'][part['mesh']]['primitives'][0]
            bounds=model['accessors'][primitive['attributes']['POSITION']]
            self.assertAlmostEqual(max(high-low for low,high in zip(bounds['min'],bounds['max'])),.992,places=5)
        bolts=[node for node in nodes if '门架 · ' in node['name'] and node['extras']['料号']=='FS62-AC0001']
        self.assertEqual(Counter(round(node['translation'][1]*1000) for node in bolts),{3456:8,2991:8})
        self.assertEqual(sum(node['extras']['料号']=='FS62-AC0015' and round(node['translation'][1]*1000)==3463
                             for node in nodes),8)


if __name__=='__main__':
    unittest.main()
