import base64
import io
import json
import unittest
from unittest.mock import patch

from PIL import Image

from layout_chatgpt import gateway_layout, gateway_review, infer
from layout_inferred import bounds, collision_notes, fit_supports


class InferredGeometry(unittest.TestCase):
    def test_perspective_width_does_not_make_a_double_wall(self):
        wall = dict(name='背墙',axis='x',x=0,y=0,width=900,depth=75,kind='wall',finish='white')
        room = dict(name='左后储藏间',x=125,y=100,width=275,depth=270,door_side='front',finish='teal')
        proposal = {'walls':[wall],'storage_rooms':[room]}
        result = infer(['sample'],{'width':6000,'depth':6000,'height':4500},'test',
                       requester=lambda *args: (proposal,'test-model'))
        walls = result['layout']['walls']
        self.assertEqual(walls[0]['thickness'],62)
        self.assertTrue(any('储藏间' in w['name'] for w in walls))
        self.assertTrue(any('通行口' in note for note in result['checks']))
        self.assertFalse(collision_notes(walls,4500))

    def test_approximate_wall_is_fitted_to_both_box_faces(self):
        left = dict(name='左端转角墩',axis='x',x=0,y=1000,length=992,thickness=620)
        right = dict(name='右端转角墩',axis='x',x=4890,y=1000,length=992,thickness=620)
        wall = dict(name='背墙',axis='x',x=900,y=1200,length=4464,thickness=62)
        self.assertTrue(collision_notes([left,right,wall],4500))
        notes=fit_supports([left,right,wall],6000,6000,4500)
        self.assertTrue(any('4464 调整为 3968' in note for note in notes))
        self.assertEqual(bounds(wall,'x'),(bounds(left,'x')[1],right['x']))
        self.assertFalse(collision_notes([left,right,wall],4500))

    def test_confirmed_corner_inserts_door_even_when_model_omits_storage(self):
        from layout_bom import estimate
        back = dict(name='背墙',axis='x',x=10,y=0,width=827,depth=10,kind='wall',finish='white')
        side = dict(name='左墙',axis='y',x=0,y=0,width=10,depth=827,kind='wall',finish='white')
        proposal = {'walls':[back,side],'storage_rooms':[]}
        received = {}

        def requester(images,known,*args):
            received.update(known)
            return proposal,'test-model'

        result = infer(['sample'],{'width':6200,'depth':6000,'height':4500,'storageCorner':'rear-left'},'test',
                       requester=requester)
        walls = result['layout']['walls']
        self.assertEqual(received['storageCorner'],'rear-left')
        door, = (wall for wall in walls if wall.get('doorSku'))
        self.assertEqual(door['doorSku'],'FS62-992x2480M')
        self.assertEqual(door['length'],992)
        self.assertTrue(any('按用户填写的左后方' in note for note in result['checks']))
        self.assertFalse(collision_notes(walls,4500))
        links = [joint for joint in result['layout']['connections'] if door['id'] in (joint['a'],joint['b'])]
        self.assertTrue(any(joint.get('doorConnector')=='FS62-AC0030' for joint in links))
        self.assertTrue(all(joint['part'] is None for joint in links))
        bom = estimate(result['layout'],{door['doorSku']:1})
        self.assertTrue(any(row['group']=='门模块' and row['unit']=='樘' for row in bom['rows']))

    def test_explicit_wall_marking_preserves_length_during_fit(self):
        left = dict(name='左端转角墩',axis='x',x=0,y=1000,length=992,thickness=620)
        right = dict(name='右端转角墩',axis='x',x=4890,y=1000,length=992,thickness=620)
        wall = dict(name='标注背墙',axis='x',x=900,y=1200,length=4464,thickness=62,marked_length=True)
        notes = fit_supports([left,right,wall],6000,6000,4500)
        self.assertEqual(wall['length'],4464)
        self.assertTrue(any('无法按 496 mm 模数' in note for note in notes))

    def test_gateway_reviews_photos_before_fitting_fs62(self):
        jpg=io.BytesIO()
        Image.new('RGB',(16,16),'white').save(jpg,'JPEG')
        images=[base64.b64encode(jpg.getvalue()).decode()]
        review={
            'views':[dict(image=1,view='左前',visible_detail='可见地台两边及背墙')],
            'observations':[dict(name='储藏间',kind='storage',visibility='unclear',images=[1,9],evidence='内角被展具遮挡')],
            'checks':['核对后台是否为储藏间。'],
        }
        proposal={
            'floor_ratio_milli':1000,
            'walls':[dict(name='背墙',axis='x',x=100,y=0,width=800,depth=75,kind='wall',
                          finish='white',construction='double',construction_evidence='unconfirmed')],
            'storage_rooms':[dict(name='疑似储藏间',evidence_state='unclear')],
        }
        def message(data):
            return dict(model='test-model',choices=[dict(message=dict(content=json.dumps(data,ensure_ascii=False)))])
        with patch('layout_chatgpt.gateway_json',side_effect=[message(review),message(proposal)]) as call:
            result=infer(images,{},'test',requester=gateway_layout,reviewer=gateway_review)
        self.assertEqual(call.call_count,2)
        messages=[request.args[2]['messages'] for request in call.call_args_list]
        for stage in messages:
            self.assertEqual(stage[1]['content'][2]['image_url']['detail'],'high')
        self.assertIn('内角被展具遮挡',messages[1][1]['content'][0]['text'])
        self.assertEqual(result['photoReview']['observations'][0]['images'],[1])
        layout=result['layout']
        self.assertEqual((layout['width'],layout['depth']),(6000,6000))
        self.assertIn('实际尺寸待确认',result['scale'])
        self.assertEqual(len(layout['walls']),1)
        self.assertEqual(layout['walls'][0]['thickness'],62)
        self.assertEqual(result['wallSpans'][0],dict(name='背墙',estimated=4800,built=4960,source='效果图比例估算'))
        self.assertTrue(any('位置待确认' in note for note in result['checks']))

    def test_top_arch_replaces_duplicate_leg_and_preserves_unresolved_top_sign(self):
        def wall(name,x,y,width,depth):
            return dict(name=name,axis='y',x=x,y=y,width=width,depth=depth,kind='wall',
                        finish='green',construction='single')
        host=wall('右侧画面墙',990,0,10,992)
        leg=wall('拱带落地板',411,661,10,331)
        arch=dict(name='单条顶部拱带',kind='wall_arch',x=411,y=661,width=579,depth=331,
                  direction='left',visibility='visible',host_wall=1,leg_wall=2)
        sign=dict(name='独立吊牌',kind='hanging_sign',x=480,y=840,width=410,depth=45)
        result=infer(['sample'],{'width':6000,'depth':3000,'height':4500},'test',
                     requester=lambda *args:({'walls':[host,leg],'top_structures':[arch,sign]},'stub'))
        walls=result['layout']['walls']
        self.assertEqual(len(walls),1)
        self.assertEqual(walls[0]['arches'],[dict(side=1,span=992,reach=3472,offset=1984)])
        self.assertEqual(result['topStructures'][0]['name'],'独立吊牌')
        self.assertIn('固定方式待核对',result['topStructures'][0]['reason'])
        self.assertTrue(any('992 mm' in note and '3472 mm' in note for note in result['checks']))

    def test_arch_exceeding_stock_reach_stays_a_reference_outline(self):
        host=dict(name='右墙',axis='y',x=990,y=0,width=10,depth=992,kind='wall',finish='green')
        shape=dict(name='超长拱带',kind='wall_arch',x=150,y=661,width=840,depth=331,
                   direction='left',visibility='visible',host_wall=1,leg_wall=None)
        result=infer(['sample'],{'width':6000,'depth':3000,'height':4500},'test',
                     requester=lambda *args:({'walls':[host],'top_structures':[shape]},'stub'))
        self.assertEqual(result['layout']['walls'][0]['arches'],[])
        self.assertEqual(result['topStructures'][0]['name'],'超长拱带')

    def test_reviewed_037_preserves_handedness_and_fits_thick_back_wall(self):
        from layout_cetaphil_037 import build_cetaphil_037
        from layout_simulation import reviewed_upload

        with patch('layout_simulation.match_reference',return_value='cetaphil-037'):
            case=reviewed_upload(['view1','view2','view3'],{'width':6000,'depth':3000,'height':4500})
            self.assertIsNone(reviewed_upload(['view1'],{'width':6500,'depth':3000}))
        self.assertEqual(case['reference'],build_cetaphil_037()['reference'])
        review={'views':[{'image':1,'view':'正面','visible_detail':'后墙与右侧拱带'}],'observations':[]}
        proposal={'walls':[dict(name='左右颠倒的初稿',kind='wall',axis='y',x=0,y=0,width=10,depth=900,finish='white')]}
        with patch('layout_chatgpt.gateway_json',side_effect=[
                {'model':'test','choices':[{'message':{'content':json.dumps(value)}}]} for value in (review,proposal)]) as gateway:
            markup=io.BytesIO()
            Image.new('RGB',(12,8),'green').save(markup,'JPEG')
            payload=[base64.b64encode(markup.getvalue()).decode()]
            result=infer(payload,{},'test',requester=gateway_layout,reviewer=gateway_review,reviewed=case)
        self.assertEqual(gateway.call_count,2)
        self.assertEqual(result['mode'],'live-reviewed')
        self.assertEqual(result['entrySide'],'bottom')
        thick,back,right=result['layout']['walls']
        self.assertEqual(thick['thickness'],434)
        self.assertEqual(thick['x']+thick['length'],back['x'])
        self.assertEqual(thick['y']+thick['thickness'],back['y']+back['thickness'])
        self.assertEqual(right['arches'],[dict(side=1,span=992,reach=3472,offset=1488)])
        splice=next(part for part in result['layout']['connections'] if part['angle']==0)
        self.assertEqual(splice['part'],'FS62-AC0001')
        self.assertEqual(splice['point'],(1984,403))
