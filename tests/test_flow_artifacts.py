import base64
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

from agro_runtime.errors import ContractValidationError
from agro_runtime.flow_artifacts import flow_artifacts
from agro_runtime.state_machines import runtime_view


class FlowArtifactsTest(TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.folder = self.root / 'records' / 'run_1'
        self.folder.mkdir(parents=True)
        self.spec = {'groups': 'stations', 'items': 'views', 'image': 'image',
                     'metadata': {'坐标系': 'camera.frame_id'}, 'labels': {'missing': '缺拍'}}
        self.session = {'id': 'session_one', 'definition': {'layout': {'runtime_view': {'artifacts': self.spec}}}}
        self.response = {'run_id': 'run_1', 'manifest': '/old/project/records/run_1/manifest.yaml'}
        self.operations = [{'state': 'FAILED', 'result': {'output': {}, 'extensions': {'response': self.response}}}]
        self.photo = self.folder / 'image.png'
        self.photo.write_bytes(base64.b64decode(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='))
        self.manifest = self.folder / 'manifest.yaml'
        self.write_manifest('image.png')

    def write_manifest(self, path):
        item = {'name': 'front', 'status': 'captured', 'image': path, 'camera': {'frame_id': 'world'}}
        self.manifest.write_text(json.dumps({'run_id': 'run_1', 'stations': [
            {'name': 'A', 'views': [item, {'name': 'side', 'status': 'missing'}]}]}))

    def read(self, item=None):
        return flow_artifacts(self.root, self.session, self.operations, item)

    def test_failed_run_keeps_images_and_missing_slots(self):
        image, missing = self.read()['groups'][0]['items']
        self.assertEqual(image['metadata'], {'坐标系': 'world'})
        self.assertEqual(missing['status'], '缺拍')
        self.assertFalse(missing['available'])
        data = self.read(image['id'])['image']
        self.assertEqual(base64.b64decode(data.split(',')[1]), self.photo.read_bytes())
        with self.assertRaises(ContractValidationError):
            self.read(missing['id'])
        self.session['id'] = 'session_other'
        with self.assertRaises(ContractValidationError):
            self.read(image['id'])

    def test_only_recorded_images_under_the_run_directory(self):
        other = self.root / 'outside.png'
        other.write_bytes(self.photo.read_bytes())
        (self.folder / 'link').symlink_to(self.root)
        for path in ['../../outside.png', str(other), 'link/outside.png']:
            self.write_manifest(path)
            self.assertFalse(self.read()['groups'][0]['items'][0]['available'])
        self.manifest.unlink()
        self.manifest.symlink_to(other)
        with self.assertRaises(ContractValidationError):
            self.read()

    def test_invalid_or_mixed_manifest(self):
        self.operations.insert(0, {'result': {'extensions': {'response': {'run_id': 'run_other'}}}})
        with self.assertRaises(ContractValidationError):
            self.read()
        self.operations.pop(0)
        self.manifest.write_text('run_id: run_other\nstations: []')
        with self.assertRaises(ContractValidationError):
            self.read()
        self.manifest.write_text('run_id: run_1\nstations: &data [*data]')
        with self.assertRaises(ContractValidationError):
            self.read()

    def test_requires_opt_in_and_terminal_reference(self):
        self.assertEqual(flow_artifacts(self.root, self.session, [])['groups'], [])
        self.session['definition']['layout'].clear()
        self.assertEqual(self.read()['groups'], [])
        with self.assertRaises(ContractValidationError):
            runtime_view({'artifacts': {**self.spec, 'groups': '../bad'}}, set())
