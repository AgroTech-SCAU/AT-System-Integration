import base64
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import TestCase

from agro_runtime.configuration import WorkspaceStore
from agro_runtime.errors import ContractValidationError
from agro_runtime.flow_artifacts import flow_artifacts
from agro_runtime.ros_operations import RosOperations
from agro_runtime.session_records import SessionRecords
from agro_runtime.state_machines import runtime_view
from agro_runtime.task_records import TaskStore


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
        self.operations.append({'result': {'extensions': {'response': {'run_id': 'run_other'}}}})
        with self.assertRaises(ContractValidationError):
            self.read()
        self.operations.pop()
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

    def test_live_and_frozen_sessions_include_only_their_own_tree_operations(self):
        store = WorkspaceStore(self.root)
        self.addCleanup(store.db.close)
        tasks = TaskStore(self.root / 'tasks.db')
        self.addCleanup(tasks.close)
        ros = SimpleNamespace(environments=SimpleNamespace(session_id='local'))
        operations = RosOperations(None, store, SimpleNamespace(store=tasks), ros)
        sessions = SessionRecords(store)
        # A failed tree never exports its blackboard. The retained behavior log
        # can also be shorter than the set of executed tasks.
        self.session.update(status='FAILED', variables={}, behaviors=[{'task_run_id': 'task_finish'}])
        sessions.save(self.session)
        for identity, owner in (('task_a', 'session_one'), ('task_other', 'session_two'),
                                ('task_finish', 'session_one'), ('task_solo', None)):
            tasks.reserve(identity, identity, 'fp', {}, {'state': 'FAILED', 'control_group': owner})

        def save(identity, owner, response, state):
            store.put('ros_operation', identity, {
                'id': identity, 'request_id': identity, 'executor_session': 'local',
                'task_run_id': owner, 'node_id': identity, 'ros_task_id': 'capture', 'input': {},
                'snapshot': {'state': state, 'operation_id': identity, 'stop_state': 'CONFIRMED',
                             'result': {'output': {}, 'extensions': {'response': response}}}})

        save('rosop_prepare', 'session_one', {'run_id': 'run_1'}, 'SUCCEEDED')
        save('rosop_a', 'task_a', {'run_id': 'run_1'}, 'SUCCEEDED')
        save('rosop_other', 'task_other', {'run_id': 'run_other'}, 'FAILED')
        save('rosop_solo', 'task_solo', {'run_id': 'run_other'}, 'SUCCEEDED')
        save('rosop_finished', 'task_finish', self.response, 'FAILED')

        current = json.loads(sessions.json(self.session, operations.operations_json))
        history = sessions.get(self.session['id'])
        saved = operations.operations(history['id'])
        self.assertEqual(current['operations'], saved)
        self.assertEqual([item['task_run_id'] for item in saved], ['session_one', 'task_a', 'task_finish'])
        self.assertEqual(operations.operations('task_a'), [saved[1]])
        self.assertEqual(saved[-1]['result']['output'], {})
        image, missing = flow_artifacts(self.root, history, saved)['groups'][0]['items']
        self.assertTrue(image['available'])
        self.assertFalse(missing['available'])
        save('rosop_finished', 'task_finish', self.response, 'CANCELED')
        self.assertEqual(flow_artifacts(self.root, history, operations.operations(history['id'])), self.read())
