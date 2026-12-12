"""Checks for the two W3094 assemblies and the regular wall-hole layout."""

import unittest

from layout_model import artwork_surfaces, basis, column_artwork_extensions, validate_layout


def wall(x, y, angle=0, *, thickness=62, length=496, height=496, baseZ=0):
    return dict(x=x,y=y,length=length,thickness=thickness,height=height,
                angle=angle,finish='bare',baseZ=baseZ)


def post(x, y, *, angle=0, height=None):
    return dict(x=x,y=y,angle=angle,height=height)


def layout(walls, columns):
    return validate_layout(dict(width=4000,depth=3500,height=3000,walls=walls,columns=columns))


class ColumnRules(unittest.TestCase):
    def test_perpendicular_original_assembly(self):
        draft=layout([wall(500,500),wall(996,562,90)],[post(996,500)])
        self.assertEqual(draft['columns'][0]['height'],496)
        self.assertEqual([(joint['a'],joint['b'],joint['part'],joint['point'],joint['directions'],joint['seats'])
                          for joint in draft['connections']],
                         [('w1','p1','FS62-AC0027',(996,531),((-1,0),),[155,341]),
                          ('w2','p1','FS62-AC0027',(1027,562),((0,1),),[155,341])])
        self.assertEqual(draft,validate_layout(draft))

    def test_opposite_faces_and_tallest_connected_wall(self):
        draft=layout([wall(500,500,length=992,height=2480),wall(1554,500)],[post(1492,500)])
        self.assertEqual(draft['columns'][0]['height'],2480)
        self.assertEqual([joint['seats'] for joint in draft['connections']],[[155,1271,2325],[155,341]])
        self.assertEqual([joint['directions'] for joint in draft['connections']],[((-1,0),),((1,0),)])

    def test_raised_frame_keeps_its_hole_phase(self):
        draft=layout([wall(500,500,baseZ=620)],[post(996,500)])
        self.assertEqual(draft['columns'][0]['height'],1116)
        self.assertEqual(draft['connections'][0]['seats'],[775,961])

    def test_side_partial_and_empty_lane_contacts_do_not_mount(self):
        for walls,column in [
                ([wall(500,500)],post(562,562)),
                ([wall(500,500)],post(996,501)),
                ([wall(500,500)],post(996,562)),
                ([wall(500,500,thickness=248)],post(996,560))]:
            with self.subTest(wall=walls,column=column):
                self.assertEqual(layout(walls,[column])['connections'],[])
        self.assertEqual(len(layout([wall(500,500,thickness=248)],[post(996,686)])['connections']),1)

    def test_rotated_frame_aligns_with_matching_post_axes(self):
        c,s=basis(-45)
        def transform(box,length,thickness):
            x,y=box['x'],box['y']
            corners=[(1800+x1*c-y1*s,1800+x1*s+y1*c)
                     for x1 in (x,x+length) for y1 in (y,y+thickness)]
            return dict(box,x=min(p[0] for p in corners),y=min(p[1] for p in corners),angle=box['angle']-45)
        walls=[transform(wall(500,500),496,62),transform(wall(996,562,90),62,496)]
        column=transform(post(996,500),62,62)
        self.assertEqual([j['part'] for j in layout(walls,[column])['connections']],['FS62-AC0027']*2)
        draft=layout([dict(item,finish='white') for item in walls],[column])
        self.assertEqual(column_artwork_extensions(draft),{('w1','back'):[0,58],('w2','back'):[58,0]})

    def test_artwork_extends_at_each_exterior_post(self):
        walls=[wall(562,500,length=992),wall(1554,562,90),wall(500,562,90)]
        draft=layout([dict(item,finish='white') for item in walls],[post(500,500),post(1554,500)])
        self.assertEqual(column_artwork_extensions(draft),{('w1','back'):[58,58],
                                                           ('w2','back'):[58,0],('w3','front'):[58,0]})
        surfaces={face['key']:face for face in artwork_surfaces(draft,draft)}
        self.assertEqual([surfaces[f'w1-{key}']['w'] for key in ('front','back')],[992,1108])
        self.assertEqual(surfaces['w2-back']['w'],554)
        self.assertEqual(surfaces['w3-front']['w'],554)

    def test_artwork_requires_a_flush_right_angle_post(self):
        def extensions(walls,columns):
            return column_artwork_extensions(layout([dict(item,finish='white') for item in walls],columns))
        self.assertEqual(extensions([wall(500,500),wall(1058,500)],[post(996,500)]),{})
        self.assertEqual(extensions([wall(500,500)],[post(996,500)]),{})
        self.assertEqual(extensions([wall(500,500),wall(996,562,90)],[]),{})
        self.assertEqual(extensions([wall(500,500,height=992),wall(996,562,90)],[post(996,500,height=496)]),
                         {('w2','back'):[58,0]})
        self.assertEqual(extensions([wall(500,500,thickness=124),wall(996,624,90)],[post(996,562)]),
                         {('w2','back'):[58,0]})

    def test_artwork_options_follow_the_edited_face(self):
        source=dict(width=4000,depth=3500,height=3000,
                    walls=[dict(wall(500,500),id='w12',finish='white'),
                           dict(wall(996,562,90),id='w8',finish='white')],
                    columns=[post(996,500)],
                    surfaceOptions={'w12-back':{'coverColumn':False},'w12-front':{'deleted':True}})
        draft=validate_layout(source)
        self.assertEqual(draft['surfaceOptions'],{'w1-back':{'coverColumn':False},'w1-front':{'deleted':True}})
        self.assertEqual(validate_layout(draft),draft)
        catalog={face['edit']:face for face in artwork_surfaces(draft,source,include_deleted=True)}
        self.assertTrue(catalog['w12-front']['deleted'])
        self.assertEqual((catalog['w12-back']['w'],catalog['w12-back']['columnCoverage'],
                          catalog['w12-back']['columnExtension']),(496,58,0))
        self.assertEqual((catalog['w8-back']['w'],catalog['w8-back']['columnExtension']),(554,58))
        self.assertEqual({face['edit'] for face in artwork_surfaces(draft,source)},
                         {'w12-back','w8-front','w8-back'})

    def test_overlap_rejected_and_missing_column_list_compatible(self):
        with self.assertRaisesRegex(ValueError,'重叠'):
            layout([wall(500,500)],[post(990,500)])
        with self.assertRaisesRegex(ValueError,'重叠'):
            layout([],[post(100,100),post(120,120)])
        old=validate_layout(dict(width=4000,depth=3500,height=2495))
        self.assertEqual(old['columns'],[])
        self.assertEqual(old['connections'],[])


if __name__=='__main__':
    unittest.main()
