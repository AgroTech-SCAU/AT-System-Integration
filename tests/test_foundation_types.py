"""Offline task selection and freezing without an installed ROS distribution."""
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest

from agro_runtime.configuration import WorkspaceStore
from agro_runtime.interface_sources import InterfaceWorkspaces
from agro_runtime.ros_tasks import RosTasks


NAVIGATE = 'nav2_msgs/action/NavigateToPose'
POSE = 'geometry_msgs/msg/PoseStamped'
LOCAL = 'local_msgs/srv/Read'


class FoundationTypesTest(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.store = WorkspaceStore(tmp.name)
        self.addCleanup(self.store.db.close)
        self.store.put('interface_foundation', 'test', {
            'id': 'test', 'path': '', 'definitions': {
                NAVIGATE: 'geometry_msgs/PoseStamped pose\n---\nbool success\n---\nfloat32 distance',
                POSE: 'string frame',
                LOCAL: '---\nint32 different',
            },
        })
        self.workspaces = InterfaceWorkspaces(self.store, 'test')
        record = self.workspaces.save({
            'name': 'sensor', 'mode': 'files', 'package': 'local_msgs',
            'files': [{'name': 'Read.srv', 'content': '---\nstring value'}],
        })
        self.ids = [record['id']]

    def test_list_candidates_without_claiming_providers(self):
        result = self.workspaces.resolve(self.ids)
        self.assertEqual([item['ros_type'] for item in result['types']], [LOCAL])
        self.assertEqual(set(result['foundation_types']), {NAVIGATE, POSE})
        self.assertEqual(self.workspaces.resolve([], foundation_types=[NAVIGATE])['types'], [])
        self.assertEqual({row['ros_type'] for row in self.store.list('ros_schema')}, {LOCAL})

    def test_resolve_only_requested_types_and_their_dependencies(self):
        result = self.workspaces.resolve(
            self.ids, foundation_types=[NAVIGATE, LOCAL, 'other_msgs/msg/Missing'])
        types = {row['ros_type']: row for row in result['types']}
        self.assertEqual(set(types), {LOCAL, NAVIGATE})
        self.assertTrue(types[NAVIGATE]['foundation'])
        self.assertEqual(types[NAVIGATE]['workspace_ids'], [])
        self.assertEqual(result['communications'], [])
        local = self.store.get('ros_schema', types[LOCAL]['schema_id'])
        self.assertEqual(local['schema']['output_fields'], {'value': ''})
        action = self.store.get('ros_schema', types[NAVIGATE]['schema_id'])
        self.assertEqual(set(action['definitions']), {NAVIGATE, POSE})

    def test_save_and_freeze_with_and_without_preselected_schema(self):
        tasks = RosTasks(self.store, SimpleNamespace(selected_id=lambda: 'test'))
        self.addCleanup(tasks.close)
        task = dict(name='navigate', kind='action', workspace_ids=self.ids,
                    ros_type=NAVIGATE, interface='/navigate_to_pose', payload={'pose': {'frame': 'map'}})
        saved = tasks.save(task)
        frozen = tasks.freeze(saved['id'])
        self.assertEqual(frozen['interface_schema']['fields'], {'pose': {'frame': ''}})
        other = tasks.save({**task, 'schema_id': frozen['schema_id']})
        self.assertEqual(tasks.freeze(other['id'])['schema_id'], frozen['schema_id'])
        self.assertEqual(self.workspaces.catalog()['workspaces'][0]['interface_count'], 1)


if __name__ == '__main__':
    unittest.main()
