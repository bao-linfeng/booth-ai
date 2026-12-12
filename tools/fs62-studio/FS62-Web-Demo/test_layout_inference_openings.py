import unittest

from layout_chatgpt import infer


class InferredEntrances(unittest.TestCase):
    def test_openings_remove_ground_filler_and_keep_raised_headers(self):
        def face(name, axis, x, y, width, depth):
            return dict(name=name, axis=axis, x=x, y=y, width=width, depth=depth, finish='brown')

        front = face('正面', 'x', 0, 908, 992, 10)
        side = face('侧面', 'y', 981, 0, 10, 909)
        openings = [face('正门洞', 'x', 165, 908, 661, 10), face('侧门洞', 'y', 981, 165, 10, 579)]
        for opening in openings:
            opening.update(shape='rounded', clear_height_mm=3472, header_height_mm=496)
        proposal = {'walls': [dict(front, kind='wall'), dict(side, kind='wall')], 'openings': openings}
        result = infer(['sample'], {'width': 6000, 'depth': 6000, 'height': 4479}, 'test',
                       requester=lambda *args: (proposal, 'test-model'))

        walls = result['layout']['walls']
        headers = [wall for wall in walls if wall.get('baseZ')]
        self.assertEqual({header['axis'] for header in headers}, {'x', 'y'})
        self.assertEqual(len(headers), 2)
        for header in headers:
            self.assertEqual((header['baseZ'], header['height']), (3472, 496))
            axis = header['axis']
            for wall in walls:
                if wall.get('baseZ') or wall['axis'] != axis:
                    continue
                overlap = min(header[axis]+header['length'], wall[axis]+wall['length'])-max(header[axis], wall[axis])
                self.assertLessEqual(overlap, 0)
        self.assertTrue(any('直门楣占位' in item for item in result['checks']))
