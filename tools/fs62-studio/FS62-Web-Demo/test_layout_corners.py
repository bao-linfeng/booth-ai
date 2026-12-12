"""Regression fixtures transcribed from the four assemblies in the product-rule SKP."""

import json
import struct
import subprocess
import tempfile
import unittest
from collections import Counter
from pathlib import Path

from layout_model import artwork_surfaces, basis, check_wall_stock, thick_wall_posts, validate_layout, wall_end_sections, wall_plan_length
from layout_simulation import build_edifier
from server import ROOT, SCENE, find_blender


def wall(index,x,y,angle,length=496,height=496,**extra):
    return dict(id=f'w{index}',x=x,y=y,angle=angle,length=length,height=height,
                thickness=62,finish='bare',**extra)


def source(case):
    main=wall(1,0,0,0)
    examples={
        'A':[main,wall(2,496,62,90)],
        'B':[main,wall(2,434,62,90)],
        'C':[main,wall(2,496,0,0),wall(3,434,63,90)],
        'D':[wall(1,0,0,0,992,1984),wall(2,558,62,90,baseZ=620)],
    }
    return dict(width=3000,depth=3000,height=2495,walls=examples[case])


class CornerRules(unittest.TestCase):
    def test_thick_wall_end_artwork_uses_the_real_fabric_edges(self):
        draft=source('A')
        draft['walls']=[dict(draft['walls'][0],thickness=434,length=992,finish='white')]
        physical=validate_layout(draft)
        faces={face['key']:face for face in artwork_surfaces(physical,physical)}
        self.assertEqual({key:face['w'] for key,face in faces.items()},
                         {'w1-front':992,'w1-back':992,'w1-start':310,'w1-end':310})
        self.assertEqual(faces['w1-start']['columnCoverage'],0)

        draft['walls'][0]['cornerMode']='posts'
        draft['surfaceOptions']={'w1-start':{'coverColumn':False},'w1-end':{'deleted':True}}
        physical=validate_layout(draft)
        self.assertEqual(physical,validate_layout(physical))
        self.assertEqual(wall_plan_length(physical['walls'][0]),1116)
        self.assertCountEqual([(post['x'],post['y']) for post in thick_wall_posts(physical['walls'][0],2495)],
                              [(0,0),(0,372),(1054,0),(1054,372)])
        faces={face['key']:face for face in artwork_surfaces(physical,physical,include_deleted=True)}
        self.assertEqual({key:face['w'] for key,face in faces.items()},
                         {'w1-front':1108,'w1-back':1108,'w1-start':310,'w1-end':426})
        self.assertEqual(faces['w1-start']['columnCoverage'],116)
        self.assertTrue(faces['w1-end']['deleted'])
        self.assertEqual({face['code'] for face in faces.values()},{'MCZ-02'})
        draft['walls'].append(wall(2,992,0,0))
        with self.assertRaisesRegex(ValueError,'重叠'):
            validate_layout(draft)

    @unittest.skipUnless(find_blender() and SCENE.is_file(),'Blender and the demo source scene are required')
    def test_thick_wall_column_mode_replaces_the_internal_corner_parts(self):
        draft=source('A')
        draft['walls']=[dict(wall(1,900,100,90,992,2480),thickness=434,cornerMode='posts',finish='white')]
        with tempfile.TemporaryDirectory() as temp:
            folder=Path(temp)
            config={'layout':validate_layout(draft),'structure':True}
            (folder/'config.json').write_text(json.dumps(config),encoding='utf-8')
            call=subprocess.run([find_blender(),'-b',str(SCENE),'--disable-autoexec','--python-exit-code','1',
                                 '--python',str(ROOT/'render_layout.py'),'--',str(folder)],
                                capture_output=True,timeout=65)
            self.assertEqual(call.returncode,0,call.stdout.decode('utf-8','replace'))
            bom=json.loads((folder/'bom.json').read_text(encoding='utf-8'))
            glb=(folder/'structure.glb').read_bytes()
            size=struct.unpack_from('<I',glb,12)[0]
            nodes=json.loads(glb[20:20+size])['nodes']
        counts=Counter(node['extras']['料号'] for node in nodes if '料号' in node.get('extras',{}))
        self.assertEqual(counts,{'W3094':4,'FS62-AC0031':8,'FS62-AC0027':24,
                                 'FS62-992x2480':2,'FS62-310x2480':2})
        self.assertEqual(counts,{row['code']:row['qty'] for row in bom['rows']
                                 if row['code'] and row['group']!='画面排版'})
        column=next(row for row in bom['rows'] if row['code']=='W3094')
        self.assertIn('2460 mm',column['spec'])

    def test_thick_wall_uses_real_end_widths_and_heights(self):
        self.assertEqual(wall_end_sections(434,2480),[('FS62-310x2480',2480,False)])
        self.assertEqual(wall_end_sections(620,992),[('FS62-496x992',992,False)])
        self.assertEqual(wall_end_sections(434,3472),[('FS62-310x2976',2976,False),('FS62-310x496',496,False)])
        self.assertEqual(wall_end_sections(1116,496),[('FS62-496x992',496,True)])
        for depth in (124,248,496):
            draft=source('A')
            draft['walls']=[dict(draft['walls'][0],thickness=depth)]
            with self.subTest(depth=depth),self.assertRaisesRegex(ValueError,'实体端框'):
                check_wall_stock(validate_layout(draft))

    @unittest.skipUnless(find_blender() and SCENE.is_file(),'Blender and the demo source scene are required')
    def test_thick_wall_closed_ends_and_installed_hardware(self):
        draft=source('A')
        draft['walls']=[
            dict(wall(1,0,0,0,992,2480),thickness=434),
            dict(wall(2,1500,600,90,992,496),thickness=1116),
        ]
        with tempfile.TemporaryDirectory() as temp:
            folder=Path(temp)
            config={'layout':validate_layout(draft),'structure':True}
            (folder/'config.json').write_text(json.dumps(config),encoding='utf-8')
            call=subprocess.run([find_blender(),'-b',str(SCENE),'--disable-autoexec','--python-exit-code','1',
                                 '--python',str(ROOT/'render_layout.py'),'--',str(folder)],
                                capture_output=True,timeout=65)
            self.assertEqual(call.returncode,0,call.stdout.decode('utf-8','replace'))
            bom=json.loads((folder/'bom.json').read_text(encoding='utf-8'))
            glb=(folder/'structure.glb').read_bytes()
            size=struct.unpack_from('<I',glb,12)[0]
            nodes=json.loads(glb[20:20+size])['nodes']
        counts=Counter(node['extras']['料号'] for node in nodes if '料号' in node.get('extras',{}))
        self.assertEqual(counts,{'FS62-310x2480':2,'FS62-992x2480':2,'FS62-496x992':4,
                                 'FS62-AC0015':20,'FS62-AC0002':40})
        self.assertEqual(counts,{r['code']:r['qty'] for r in bom['rows'] if r['code']})
        ends=[node for node in nodes if '端框' in node.get('name','')]
        self.assertEqual(len(ends),4)
        positions=[tuple(round(v*1000) for v in node['translation']) for node in ends
                   if node['extras']['料号']=='FS62-310x2480']
        self.assertCountEqual(positions,[(62,15,-2628),(992,15,-2628)])

    def test_su_topologies_and_old_manual_choices(self):
        for case,part in zip('ABCD',range(14,18)):
            for reverse in (False,True):
                with self.subTest(case=case,reverse=reverse):
                    draft=source(case)
                    draft['cornerParts']={'w1:w2':'FS62-AC0017'}
                    if reverse:
                        draft['walls'].reverse()
                    layout=validate_layout(draft)
                    corners=[j for j in layout['connections'] if j['angle']==90]
                    self.assertEqual([j['part'] for j in corners],[f'FS62-AC00{part}'])
                    if case=='D':
                        self.assertEqual(corners[0]['seats'],[992])

    def test_the_two_edifier_turns(self):
        layout=build_edifier({})['layout']
        sides={frozenset((j['a'],j['b'])):j['part'] for j in layout['connections'] if j['angle']==90}
        self.assertEqual(sides[frozenset(('w1','w2'))],'FS62-AC0014')
        self.assertEqual(sides[frozenset(('w2','w3'))],'FS62-AC0015')

    def test_rotated_examples_and_internal_vertical_seam(self):
        for case,part in zip('ABCD',range(14,18)):
            draft=source(case)
            for item in draft['walls']:
                depth=item['length'] if item['angle']==90 else item['thickness']
                item['x'],item['y']=draft['depth']-item['y']-depth,item['x']
                item['angle']=0 if item['angle']==90 else 90
            corners=[j['part'] for j in validate_layout(draft)['connections'] if j['angle']==90]
            self.assertEqual(corners,[f'FS62-AC00{part}'])
            diagonal=source(case)
            c,s=basis(-45)
            for item in diagonal['walls']:
                x,y=item['x'],item['y']
                width,depth=((item['thickness'],item['length']) if item['angle']==90 else (item['length'],item['thickness']))
                projected=[(700+u*c-v*s,1800+u*s+v*c) for u in (x,x+width) for v in (y,y+depth)]
                item['x']=min(p[0] for p in projected)
                item['y']=min(p[1] for p in projected)
                item['angle']-=45
            corners=[j['part'] for j in validate_layout(diagonal)['connections'] if j['angle']==90]
            self.assertEqual(corners,[f'FS62-AC00{part}'])
        draft=source('C')
        draft['walls']=[wall(1,0,0,0,1984),wall(2,930,63,90)]
        corner,=validate_layout(draft)['connections']
        self.assertEqual(corner['part'],'FS62-AC0016')

    def test_misaligned_elevated_frame_is_not_counted(self):
        draft=source('D')
        draft['walls'][1]['baseZ']=619
        corner,=validate_layout(draft)['connections']
        self.assertIsNone(corner['part'])

    @unittest.skipUnless(find_blender() and SCENE.is_file(),'Blender and the demo source scene are required')
    def test_exported_axes_and_shared_bolt_counts(self):
        expected={
            'A':(14,2,4,0,[(453,31,155),(527,-43,155),(453,31,341),(527,-43,341)]),
            'B':(15,2,4,0,[(453,31,155),(465,-43,155),(453,31,341),(465,-43,341)]),
            'C':(16,2,2,2,[(465,-44,155),(465,-44,341)]),
            'D':(17,1,2,3,[(589,-42.5,961),(589,31,1034.5)]),
        }
        for case,(part,pieces,screws,bolts,axes) in expected.items():
            with self.subTest(case=case),tempfile.TemporaryDirectory() as temp:
                folder=Path(temp)
                config={'layout':validate_layout(source(case)),'structure':True}
                (folder/'config.json').write_text(json.dumps(config),encoding='utf-8')
                call=subprocess.run([find_blender(),'-b',str(SCENE),'--disable-autoexec','--python-exit-code','1',
                                     '--python',str(ROOT/'render_layout.py'),'--',str(folder)],
                                    capture_output=True,timeout=65)
                self.assertEqual(call.returncode,0,call.stdout.decode('utf-8','replace'))
                row=json.loads((folder/'bom.json').read_text(encoding='utf-8'))
                counts=Counter({r['code']:r['qty'] for r in row['rows'] if r['code']})
                self.assertEqual(counts[f'FS62-AC00{part}'],pieces)
                self.assertEqual(counts['FS62-AC0002'],screws)
                self.assertEqual(counts['FS62-AC0001'],bolts)
                glb=(folder/'structure.glb').read_bytes()
                size=struct.unpack_from('<I',glb,12)[0]
                nodes=json.loads(glb[20:20+size])['nodes']
                fasteners=[]
                for node in nodes:
                    if node.get('extras',{}).get('料号')=='FS62-AC0002':
                        x,z,ny=node['translation']
                        spot=tuple(round(v*1000,2) for v in (x,-ny-2.938,z-.015))
                        fasteners.append(spot)
                        qx,qy,qz,qw=node.get('rotation',(0,0,0,1))
                        axis=(1-2*(qy*qy+qz*qz),2*(qx*qy+qw*qz),2*(qx*qz-qw*qy))
                        target=0 if spot[0]==453 else 1 if case=='D' and spot[2]>992 else 2
                        self.assertAlmostEqual(abs(axis[target]),1,places=4)
                self.assertCountEqual(fasteners,axes)


if __name__=='__main__':
    unittest.main()
