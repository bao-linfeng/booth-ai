"""Check rendered W3094 assembly dimensions and hardware against the SU rules."""

import json
import struct
import subprocess
import tempfile
import unittest
from pathlib import Path

from layout_model import validate_layout
from server import ROOT, SCENE, find_blender


@unittest.skipUnless(find_blender() and SCENE.is_file(),'Blender and the demo source scene are required')
class ColumnRendering(unittest.TestCase):
    def test_corner_and_separate_cut_lengths(self):
        wall=dict(thickness=62,length=992,height=496,finish='white')
        draft=dict(width=4000,depth=3000,height=2495,fixtures=[],
                   walls=[{**wall,'id':'w1','x':600,'y':650,'angle':0},
                          {**wall,'id':'w2','x':1592,'y':712,'angle':90}],
                   columns=[dict(id='p1',x=1592,y=650,height=496),
                            dict(id='p2',x=2800,y=1200,height=992)])
        with tempfile.TemporaryDirectory() as address:
            job=Path(address)
            layout=validate_layout(draft)
            (job/'config.json').write_text(json.dumps({'layout':layout,'structure':True}),encoding='utf-8')
            call=subprocess.run([find_blender(),'-b',str(SCENE),'--disable-autoexec','--python-exit-code','1',
                                '--python',str(ROOT/'render_layout.py'),'--',str(job)],
                                capture_output=True,timeout=65)
            self.assertEqual(call.returncode,0,call.stdout.decode('utf-8','replace'))
            bom=json.loads((job/'bom.json').read_text(encoding='utf-8'))
            columns=[row for row in bom['rows'] if row['code']=='W3094']
            self.assertEqual([row['qty'] for row in columns],[1,1])
            self.assertIn('下料长 476 mm',columns[0]['spec'])
            self.assertIn('下料长 972 mm',columns[1]['spec'])
            self.assertTrue(any('58 mm' in note for note in bom['notes']))
            expected_counts={'W3094':2,'FS62-AC0027':4,'FS62-AC0031':4}
            for code,expected in expected_counts.items():
                self.assertEqual(sum(row['qty'] for row in bom['rows'] if row['code']==code),expected,code)

            glb=(job/'structure.glb').read_bytes()
            length=struct.unpack_from('<I',glb,12)[0]
            model=json.loads(glb[20:20+length])
            for code,expected in expected_counts.items():
                nodes=[node for node in model['nodes'] if node.get('extras',{}).get('料号')==code]
                self.assertEqual(len(nodes),expected,code)
                if code=='FS62-AC0027':
                    self.assertCountEqual([round(node['translation'][1]*1000) for node in nodes],[170,170,356,356])
            self.assertFalse(any(row['code'] in ('FS62-AC0001','FS62-AC0014','FS62-AC0015') for row in bom['rows']))


if __name__=='__main__':
    unittest.main()
