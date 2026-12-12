import unittest
from unittest.mock import patch

import server


class CompanyModelChoices(unittest.TestCase):
    def test_refresh_retained_keys_and_switch_model_without_reentering_them(self):
        layout=('layout-test-key',('gpt-6.1-sol',),'gpt-6.1-sol')
        image=('image-test-key',('old-image',),'old-image')
        options={
            'layout-test-key':('gpt-6.1-sol','gpt-6.2-astra'),
            'image-test-key':('old-image','new-image'),
        }
        with patch('server.gateway_model_ids',side_effect=options.__getitem__):
            catalogs=server.read_company_catalogs({},(layout,image))
            preview=server.company_status(layout,image,catalogs=catalogs)
            self.assertEqual(preview['model'],'gpt-6.1-sol')
            self.assertIn('gpt-6.2-astra',preview['layoutModels'])
            self.assertIn('new-image',preview['imageModels'])
            changed=server.configure_company({'layoutModel':'gpt-6.2-astra','imageModel':'new-image'},layout,image)
        self.assertEqual(changed[0],(layout[0],options[layout[0]],'gpt-6.2-astra'))
        self.assertEqual(changed[1],(image[0],options[image[0]],'new-image'))
        self.assertNotIn(layout[0],str(preview))
        self.assertNotIn(image[0],str(preview))

    def test_selected_model_must_be_available_to_that_role(self):
        layout=('layout-test-key',('model-one',),'model-one')
        image=('',(), '')
        with patch('server.gateway_model_ids',return_value=('model-one',)):
            with self.assertRaises(server.InferenceError):
                server.configure_company({'layoutModel':'model-two'},layout,image)
            new_layout,new_image=server.configure_company({'layoutModel':'model-one'},layout,image)
        self.assertEqual(new_layout,layout)
        self.assertEqual(new_image,image)
