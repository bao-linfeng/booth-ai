import unittest

import layout_model as model


class PublishedCalculationTest(unittest.TestCase):
    def setUp(self):
        self.settings = dict(
            deckMm=21, topCaps=0, bottomCaps=1, columnCapExposureMm=12,
            cornerGraphicExtensionMm=55, archOutsideGraphicMm=810, archInsideGraphicMm=710,
            middleBolt=False, longEdgeThresholdMm=1200,
            splitting=dict(horizontal=[496], narrow=[496], wide=[2480, 496],
                           end=[992, 496], arch=[496]),
        )
        model.configure_calculation(self.settings)

    def test_published_dimensions_and_split_order(self):
        self.assertEqual(model.wall_body_height({}, 2500), 1984)
        self.assertEqual(model.panel_spans(1984), [1, 1, 1, 1])
        self.assertEqual(model.layer_sizes(1, 4), [1, 1, 1, 1])
        self.assertEqual(model.layer_sizes(2, 6), [5, 1])
        self.assertEqual([s[1] for s in model.wall_end_sections(620, 2480)], [992, 992, 496])
        self.assertEqual([s[1] for s in model.portal_sections(992, 1488)], [496] * 3)
        self.assertEqual((model.TOP_CAP, model.BOTTOM_CAP), (0, 12))
        self.assertEqual(model.COLUMN_PRINT_EXTENSION, 55)
        self.assertEqual(model.ARC_LENGTH, dict(outer=810, inner=710))

    def test_middle_bolt_switch_and_threshold(self):
        wall = dict(length=992)
        self.settings['splitting']['horizontal'] = [992, 496]
        for enabled, threshold, count in [(False, 1200, 2), (True, 2480, 2), (True, 2479, 3)]:
            model.configure_calculation(dict(self.settings, middleBolt=enabled, longEdgeThresholdMm=threshold))
            self.assertEqual(len(model.column_screw_seats(wall, False, 2480, 2600)), count)


if __name__ == '__main__':
    unittest.main()
