"""Exercise task validation, result policy, SQLite records and resource release."""
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import Mock
from uuid import uuid4

from agro_runtime.configuration import WorkspaceStore
from agro_runtime.control import ResourcePool
from agro_runtime.errors import ContractValidationError
from agro_runtime.ros_interfaces import InterfaceLibrary
from agro_runtime.ros_operations import RosOperations
from agro_runtime.ros_tasks import RosTasks


RESULT_FIELDS = 'bool success\nbool stopped\nstring message\nstring manifest\n'
TYPES = {'service': 'demo/srv/Read', 'action': 'demo/action/Run'}
SCHEMAS = InterfaceLibrary(None, 'test').compile({
    TYPES['service']: '---\n' + RESULT_FIELDS,
    TYPES['action']: '---\n' + RESULT_FIELDS + '---\nstring stage',
}, saved_definitions=False)
OBSERVATION = {'joint_names': ['joint_a']}
STATIONARY = {'state': 'SUCCEEDED', 'response': {'stationary': True, 'after_ns': 120}}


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
        self.env.compute = Mock(return_value=STATIONARY)
        self.env.call = Mock()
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

    def test_parallel_feedback_and_completion_keep_dispatch_order(self):
        for identity in ('rosop_z', 'rosop_a'):
            self.operations.store.put('ros_operation', identity, {
                'id': identity, 'task_run_id': 'task_parallel', 'node_id': identity,
                'executor_session': self.env.session_id, 'ros_task_id': 'inspect', 'input': {},
                'snapshot': {'operation_id': identity, 'state': 'RUNNING', 'stop_state': 'UNCONFIRMED'}})
        feedback = {'data': {'stage': 'capturing'}}
        self.operations._update('rosop_z', feedback=feedback)
        first, second = self.operations.operations('task_parallel')
        self.assertEqual((first['operation_id'], second['operation_id']), ('rosop_z', 'rosop_a'))
        self.assertEqual(first['feedback'], feedback)
        self.operations._update('rosop_a', state='SUCCEEDED', stop_state='CONFIRMED')
        self.operations._update('rosop_z', state='FAILED', stop_state='CONFIRMED')
        replay = self.operations.operations('task_parallel')
        self.assertEqual([(item['operation_id'], item['state']) for item in replay],
                         [('rosop_z', 'FAILED'), ('rosop_a', 'SUCCEEDED')])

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

    async def test_negative_stop_field_cannot_be_overridden_by_static_joints(self):
        response = dict(success=True, stopped=False, message='执行器仍在工作', manifest='partial.yaml')
        result = await self.execute('action', dict(state='UNKNOWN', terminal_received=True,
                                                   terminal_state='SUCCEEDED', stop_confirmed=False,
                                                   response=response, error={'code': 'stop_unconfirmed',
                                                                             'reason': response['message']}),
                                    stop_confirmation_field='stopped', stop_observation=OBSERVATION)
        identity = result['operation_id']
        self.assertEqual(result['state'], 'UNKNOWN')
        self.assertEqual(result['stop_state'], 'UNCONFIRMED')
        self.assertIn('stopped', result['error']['reason'])
        self.assertEqual(result['result']['extensions']['response'], response)
        self.assertEqual(result['result']['output'], {})
        self.assertTrue(self.resources.unavailable)
        with self.assertRaisesRegex(ContractValidationError, 'recovery_service_required'):
            await self.operations.confirm_stop(identity)
        self.env.compute.assert_not_called()
        evidence = {'service': '/check_stop'}
        self.env.call.return_value = {'state': 'SUCCEEDED', 'response': {'success': False}}
        with self.assertRaisesRegex(ContractValidationError, 'stop_unconfirmed'):
            await self.operations.confirm_stop(identity, evidence)
        self.assertTrue(self.resources.unavailable)
        self.env.call.return_value = {'state': 'SUCCEEDED', 'response': {'success': True}}
        self.env.compute.return_value = {'state': 'SUCCEEDED', 'response': {'stationary': False}}
        with self.assertRaisesRegex(ContractValidationError, 'stop_unconfirmed'):
            await self.operations.confirm_stop(identity, evidence)
        self.assertTrue(self.resources.unavailable)
        self.env.compute.return_value = STATIONARY
        recovered = await self.operations.confirm_stop(identity, evidence)
        self.assertEqual(recovered['state'], 'FAILED')
        self.assertEqual(recovered['stop_state'], 'CONFIRMED')
        self.assertEqual(recovered['result'], result['result'])
        self.assertTrue(recovered['recovery']['response']['success'])
        self.assertTrue(recovered['recovery']['observation']['stationary'])
        self.assertFalse(self.resources.unavailable)

    async def test_missing_explicit_evidence_holds_resources(self):
        result = await self.execute('action', dict(state='SUCCEEDED', terminal_received=True,
                                                   response={'success': True, 'manifest': 'run.yaml'}),
                                    stop_confirmation_field='stopped')
        self.assertEqual(result['state'], 'UNKNOWN')
        self.assertTrue(self.resources.unavailable)

    async def test_measurement_cannot_undo_an_output_contract_failure(self):
        result = await self.execute('action', dict(state='FAILED', terminal_received=True,
                                                   terminal_state='SUCCEEDED', stop_confirmed=True,
                                                   response=dict(success=True, stopped=True, manifest='run.yaml'),
                                                   error={'code': 'output_semantics', 'reason': '采样已过期'}),
                                    stop_confirmation_field='stopped', stop_observation=OBSERVATION)
        self.env.compute.assert_called_once()
        self.assertEqual(result['state'], 'FAILED')
        self.assertEqual(result['error']['code'], 'output_semantics')
        self.assertEqual(result['result']['output'], {})
        self.assertFalse(self.resources.unavailable)

    async def test_observation_without_explicit_field_can_settle_an_aborted_goal(self):
        result = await self.execute('action', dict(state='UNKNOWN', terminal_received=True,
                                                   terminal_state='FAILED', stop_confirmed=False,
                                                   response=dict(manifest='partial.yaml'),
                                                   error={'code': 'stop_unconfirmed', 'reason': '目标中止'}),
                                    stop_observation=OBSERVATION)
        self.assertEqual(result['state'], 'FAILED')
        self.assertEqual(result['error']['code'], 'action_failed')
        self.assertFalse(self.resources.unavailable)

    async def test_positive_field_still_requires_configured_observation(self):
        self.env.compute.return_value = {'state': 'FAILED', 'error': {'reason': '反馈过期'}}
        response = dict(success=True, stopped=True, manifest='run.yaml')
        result = await self.execute('action', dict(state='SUCCEEDED', terminal_received=True,
                                                   stop_confirmed=True, response=response),
                                    stop_confirmation_field='stopped', stop_observation=OBSERVATION)
        self.assertEqual(result['state'], 'UNKNOWN')
        self.assertIn('反馈过期', result['error']['reason'])
        self.assertTrue(self.resources.unavailable)
        self.env.compute.return_value = STATIONARY
        recovered = await self.operations.confirm_stop(result['operation_id'])
        self.env.call.assert_not_called()
        self.assertEqual(recovered['state'], 'FAILED')
        self.assertFalse(self.resources.unavailable)


if __name__ == '__main__':
    unittest.main()
