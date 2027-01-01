"""Run with Python 3.12+ on Linux. No SSH or production access."""
import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest
from contextlib import ExitStack
from unittest.mock import patch

import deploy
import gateway

V = '20270101133510697-70b7a190'


class DeploymentTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.d = Path(temp.name) / V
        self.d.mkdir()

    def test_dispatch(self):
        self.assertEqual(gateway.parse('status'), ('status', None, []))
        self.assertEqual(gateway.parse('check ' + V), ('check', V, []))
        for cmd in ['id', 'apply ' + V + ';id', 'rollback ../current', 'status\n', 'put ' + V + ' ../../x 1 ' + '0'*64,
                    'put ' + V + ' admin.tar.gz 999999999 ' + '0'*64, 'check ' + V + ' more']:
            with self.assertRaises(ValueError):
                gateway.parse(cmd)

    def test_transfer(self):
        with patch('sys.stdin', buffer=io.BytesIO(b'bad')):
            with self.assertRaises(ValueError):
                gateway.receive(self.d, 'release.json', 3, '0'*64)
        self.assertFalse((self.d / 'release.json').exists())
        (self.d / 'report.json').touch()
        with self.assertRaises(ValueError):
            gateway.receive(self.d, 'release.json', 3, '0'*64)

    def test_storage_wait(self):
        reset = deploy.subprocess.CalledProcessError(56, 'curl')
        with patch.object(deploy, 'run', side_effect=[reset, '503', '200']), patch.object(deploy.time, 'sleep') as sleep:
            deploy.wait_storage()
            self.assertEqual(sleep.call_count, 2)

    def test_extract(self):
        for n, path in enumerate(['../index.html', '/index.html', 'x.php', 'symlink', 'index.html']):
            with tarfile.open(self.d / 'a.tar.gz', 'w:gz') as tar:
                item = tarfile.TarInfo(path)
                if path == 'symlink':
                    item.type = tarfile.SYMTYPE
                    item.linkname = '/etc'
                tar.addfile(item)
            target = self.d / str(n)
            if path == 'index.html':
                deploy.extract(self.d / 'a.tar.gz', target)
                self.assertTrue((target / path).is_file())
            else:
                with self.assertRaises(ValueError):
                    deploy.extract(self.d / 'a.tar.gz', target)

    def test_manifest(self):
        (self.d / 'client.tar.gz').write_bytes(b'example')
        m = dict(version=V, target='aliyun', dirty=False, commit='70b7a190'+'a'*32,
                 components=['client'], client=dict(api='', designQuoteEnabled=False))
        for key, value in [('dirty', True), ('target', 'lingtong-test'), ('version', 'other'), ('client', {'api':'bad'}), ('valid', True)]:
            (self.d / 'release.json').write_text(json.dumps({**m, key: value}))
            (self.d / 'SHA256SUMS').write_text(''.join(deploy.checksum(self.d / name)+'  '+name+'\n'
                                                       for name in ('client.tar.gz', 'release.json')))
            if key == 'valid':
                self.assertTrue(deploy.validate(self.d)['valid'])
            else:
                with self.assertRaises(ValueError):
                    deploy.validate(self.d)
        (self.d / 'client.tar.gz').write_bytes(b'tampered')
        with self.assertRaises(ValueError):
            deploy.validate(self.d)

    def test_switch_and_reverse(self):
        next_dir, current, prev = [self.d / n for n in ('next', 'index', 'prev')]
        for folder in [next_dir, current]:
            folder.mkdir()
            (folder / 'index.html').write_text(folder.name)
        deploy.switch(next_dir, current, prev)
        self.assertEqual((current / 'index.html').read_text(), 'next')
        deploy.switch(prev, current, next_dir)
        self.assertEqual((current / 'index.html').read_text(), 'index')

    def test_reject_schema_rollback(self):
        deploy.save(self.d / 'plan.json', {'entries': {}, 'migrations': ['186.sql']})
        deploy.save(self.d / 'report.json', {'action': 'apply', 'result': 'success'})
        with patch.object(deploy, 'state', return_value={'latest': V}):
            with self.assertRaisesRegex(ValueError, 'rollback not safe'):
                deploy.change(self.d, {'components': ['server']}, True)

    def test_static_release_and_recovery(self):
        live = self.d.parent / 'website'
        for folder, content in [(live / 'index', 'old'), (self.d / 'client', 'new')]:
            folder.mkdir(parents=True)
            (folder / 'index.html').write_text(content)
        config = self.d.parent / 'compose'
        config.write_text('unchanged')
        manifest = {'components': ['client']}
        (self.d / 'SHA256SUMS').touch()
        deploy.save(self.d / 'plan.json', dict(before={}, time=deploy.time.time(), migrations=[],
                    entries={'client': deploy.checksum(live / 'index/index.html')},
                    compose=deploy.checksum(config), manifest=deploy.checksum(self.d / 'SHA256SUMS')))
        with ExitStack() as stack:
            for name, value in [('ROOT', self.d.parent), ('YML', config)]:
                stack.enter_context(patch.object(deploy, name, value))
            stack.enter_context(patch.object(deploy, 'site', return_value=live))
            stack.enter_context(patch.object(deploy, 'resources', return_value={'overloaded': False}))
            for name in ('proxy_check', 'archive', 'verify_backup', 'ready', 'inspect'):
                stack.enter_context(patch.object(deploy, name, return_value={}))
            verify = stack.enter_context(patch.object(deploy, 'verify_sites'))
            compose = stack.enter_context(patch.object(deploy, 'compose'))
            deploy.change(self.d, manifest, False)
            self.assertEqual((live / 'index/index.html').read_text(), 'new')
            deploy.change(self.d, manifest, True)
            self.assertEqual((live / 'index/index.html').read_text(), 'old')
            self.assertEqual(deploy.state(), {})
            (self.d / 'report.json').unlink()
            verify.side_effect = ValueError('invalid public response')
            with self.assertRaisesRegex(ValueError, 'invalid public response'):
                deploy.change(self.d, manifest, False)
            self.assertEqual((live / 'index/index.html').read_text(), 'old')
            self.assertEqual(deploy.read(self.d / 'report.json')['phase'], 'previous-version-restored')
            compose.assert_not_called()


if __name__ == '__main__':
    unittest.main()
