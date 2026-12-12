"""Exercise task validation, result policy, SQLite records and resource release."""
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import Mock
from uuid import uuid4

from agro_runtime.configuration import WorkspaceStore
from agro_runtime.control import ResourcePool
from agro_runtime.ros_interfaces import InterfaceLibrary
from agro_runtime.ros_operations import RosOperations
from agro_runtime.ros_tasks import RosTasks


RESULT_FIELDS = 'bool success\nbool stopped\nstring message\nstring manifest\n'
TYPES = {'service': 'demo/srv/Read', 'action': 'demo/action/Run'}
SCHEMAS = InterfaceLibrary(None, 'test').compile({
    TYPES['service']: '---\n' + RESULT_FIELDS,
    TYPES['action']: '---\n' + RESULT_FIELDS + '---\nstring stage',
}, saved_definitions=False)


class RosOutcomesTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        store = WorkspaceStore(tmp.name)
        self.addCleanup(store.db.close)
        self.tasks = RosTasks(store, SimpleNamespace(selected_id=lambda: 'test'))
        self.addCleanup(self.tasks.close)
        self.env = self.tasks.environments
        self.env.snapshot = Mock(return_value={})
        self.tasks._execute = Mock()
        clock = SimpleNamespace(now=lambda: 0.0, clock_domain='test')
        self.resources = ResourcePool(clock)
        control = SimpleNamespace(resources=self.resources, clock=clock, validate_control=Mock())
        context = SimpleNamespace(engine=SimpleNamespace(control=control))
        self.operations = RosOperations(context, store, None, self.tasks)
        self.addAsyncCleanup(self.operations.close)

    async def execute(self, kind, wire_result, **fields):
        ros_type = TYPES[kind]
        definition = dict(id='task', robot_system_id='test', name='inspect', kind=kind,
                          interface='/inspect', ros_type=ros_type, interface_schema=SCHEMAS[ros_type],
                          resources=[{'name': 'arm', 'access': 'exclusive'}],
                          outputs={'manifest': {'type': 'string'}}, output_bindings={'manifest': 'manifest'},
                          **fields)
        self.tasks._execute.return_value = wire_result
        accepted = await self.operations.start(definition, {}, {}, task_id='session_test',
                                               node_id='read', request_id=uuid4().hex)
        identity = accepted['operation_id']
        await self.operations.workers[identity]
        return self.operations.snapshot(identity)

    async def test_service_business_failure_retains_evidence_without_exporting_outputs(self):
        response = dict(success=False, stopped=False, message='仅完成两项', manifest='partial.yaml')
        result = await self.execute('service', dict(state='SUCCEEDED', response=response))
        self.assertEqual(result['state'], 'FAILED')
        self.assertEqual(result['stop_state'], 'NOT_APPLICABLE')
        self.assertEqual(result['error']['code'], 'business_failed')
        self.assertIn(response['message'], result['error']['reason'])
        saved, = self.operations.operations('session_test')
        self.assertEqual(saved['result'], {'output': {}, 'extensions': {'response': response}})

    async def test_action_business_failure_is_distinct_from_stop(self):
        response = dict(success=False, stopped=True, message='目标未到达', manifest='partial.yaml')
        result = await self.execute('action', dict(state='SUCCEEDED', terminal_received=True,
                                                   stop_confirmed=True, response=response),
                                    success_condition={}, stop_confirmation_field='stopped')
        self.assertEqual(result['state'], 'FAILED')
        self.assertEqual(result['stop_state'], 'CONFIRMED')
        self.assertEqual(result['error']['code'], 'business_failed')
        self.assertEqual(result['result']['extensions']['response'], response)
        self.assertFalse(self.resources.unavailable)

    async def test_explicit_conditions_take_precedence(self):
        response = dict(success=False, stopped=True, message='无数据', manifest='empty.yaml')
        for condition in (dict(operator='any'), dict(field='success', operator='equals', value=False)):
            result = await self.execute('service', dict(state='SUCCEEDED', response=response),
                                        success_condition=condition)
            self.assertEqual(result['state'], 'SUCCEEDED')
            self.assertEqual(result['result']['output'], {'manifest': 'empty.yaml'})
        result = await self.execute('service', dict(state='SUCCEEDED', response=response),
                                    success_condition=dict(field='success', operator='equals', value=True))
        self.assertEqual(result['state'], 'FAILED')
        self.assertEqual(result['error']['code'], 'completion_condition_failed')
        self.assertIn('无数据', result['error']['reason'])


if __name__ == '__main__':
    unittest.main()
