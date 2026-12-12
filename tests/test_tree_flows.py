import asyncio
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import IsolatedAsyncioTestCase, TestCase
from unittest.mock import AsyncMock, Mock, patch

from agro_runtime.configuration import WorkspaceStore
from agro_runtime.deployment import Deployment
from agro_runtime.errors import ContractValidationError
from agro_runtime.state_machines import StateMachines
from agro_runtime.task_documents import TaskDocuments
from agro_runtime.tasks import TaskManager


class TreePlanningTest(TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        store = WorkspaceStore(tmp.name)
        self.addCleanup(store.db.close)
        robots = SimpleNamespace(selected_id=lambda: 'robot')
        self.task = dict(id='collect', name='采集', robot_system_id='robot', kind='action',
                         module_ids=['camera'], timeout_s=250)
        ros = SimpleNamespace(robots=robots, _robot=robots.selected_id, list=lambda: [self.task],
                              get=lambda key: self.task, freeze=lambda key: self.task,
                              validate_task_workspaces=Mock())
        context = SimpleNamespace(snapshot_id='offline')
        docs = self.docs = TaskDocuments(context, store, robots)
        docs.ros_tasks = ros
        # Simulate only the C++ node catalog and static checker, never dispatch tasks.
        nodes = docs._ros_models({
            'Sequence': dict(editable=True, minimum_children=1, maximum_children=-1, ports={}),
            'SubTree': dict(editable=True, minimum_children=0, maximum_children=0, ports={})})
        docs.describe_nodes = lambda: {'nodes': nodes, 'digest': 'models'}
        docs.engine = Mock(return_value={'nodes': []})
        store.put('subsystem_module', 'camera', dict(id='camera', robot_system_id='robot'))
        hsm = SimpleNamespace(get=lambda key: {'document': {'states': [{'id': 'running', 'do': 'draft_visit'}]}})
        self.deploy = Deployment(store, robots, ros, docs, hsm)

    def prepare(self, stations):
        calls = '<SubTree ID="Visit"/>' * stations
        doc = self.docs.parse_xml(f'''
            <root BTCPP_format="4" main_tree_to_execute="Main">
                <BehaviorTree ID="Main"><Sequence>{calls}</Sequence></BehaviorTree>
                <BehaviorTree ID="Visit"><RosTask_collect/></BehaviorTree>
            </root>''')
        self.assertFalse(self.docs.requires_system(doc))
        self.docs.store.put('tree_draft', 'draft_visit', {
            'id': 'draft_visit', 'robot_system_id': 'robot', 'revision': 1, 'name': '采集流程',
            'document': doc, 'layout': {}, 'policy': 'general', 'parameters': {}})
        self.assertEqual(self.deploy.preflight('flow', 'flow', flow_check={'valid': True}), {'draft_visit'})
        plan = self.deploy.plan('flow', 'flow')
        self.assertTrue(plan['ready'])
        self.assertEqual([item['id'] for item in plan['tasks']], ['collect'])
        self.assertEqual([item['id'] for item in plan['modules']], ['camera'])
        return self.docs.publish('draft_visit', 1, 'offline')

    def test_each_subtree_call_has_a_budget_but_modules_are_loaded_once(self):
        for stations, timeout in [(1, 280000), (2, 530000), (15, 3660000)]:
            with self.subTest(stations=stations):
                frozen = self.prepare(stations)
                self.assertEqual(frozen['manifest']['timeout_ms'], timeout)
                self.assertEqual(frozen['ros_tasks'], [self.task])
                self.assertEqual(self.deploy.tasks_for('tree', frozen['id']), [self.task])


class TreeBehaviorTest(IsolatedAsyncioTestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        store = WorkspaceStore(tmp.name)
        self.addCleanup(store.db.close)
        runtime = SimpleNamespace(state_directory=Path(tmp.name), state='STOPPED', transition=asyncio.Lock())
        self.tasks = TaskManager(runtime)
        self.addCleanup(self.tasks.store.close)
        self.tasks.start_task = AsyncMock(return_value={'task_run_id': 'task_visit'})
        self.tasks.store.reserve('request', 'task_visit', 'fp', {}, {
            'state': 'RUNNING', 'task_run_id': 'task_visit', 'control_group': 'session_one'})
        self.tasks._operations = Mock(return_value=[{'state': 'RUNNING', 'feedback': {'data': {'view': 'front'}}}])
        docs = SimpleNamespace(definition_request=AsyncMock(return_value='request'))
        self.hsm = StateMachines(runtime, store, SimpleNamespace(selected_id=lambda: 'robot'), docs, self.tasks)
        self.hsm._acquire_control = Mock(return_value='token')
        self.hsm._release_control = Mock()
        self.hsm._spec = {'states': [{'id': 'running', 'do': 'draft_visit'}],
                          'variable_contracts': {'run_id': {'type': 'string'}}}
        self.hsm._dependencies = {'draft_visit': {'id': 'definition_frozen', 'document': {
            'main_tree_id': 'Main', 'trees': {'Main': {'ports': {'run_id': {'direction': 'OUTPUT'}}}}}}}
        self.hsm._session = {'id': 'session_one', 'robot_system_id': 'robot', 'execution_mode': 'ROS_ONLY',
                             'variables': {'run_id': None}, 'behaviors': []}

    def finish(self, state, confirmed=True):
        self.tasks.store.save('task_visit', dict(state=state, output={'run_id': 'run_1'},
                                                 stop_confirmed=confirmed, task_run_id='task_visit'))
        self.tasks._operations.return_value = [{'state': state, 'feedback': {'data': {'view': 'side'}}}]

    async def test_live_feedback_then_successful_root_output(self):
        worker = asyncio.create_task(self.hsm._tree('draft_visit', 'do', 'running'))
        await asyncio.sleep(0)
        behavior, = self.hsm.status()['behaviors']
        self.assertEqual(behavior['task_run_id'], 'task_visit')
        self.assertEqual(behavior['feedback'], {'data': {'view': 'front'}})
        self.assertIsNone(self.hsm.status()['variables']['run_id'])
        self.finish('SUCCEEDED')
        self.assertEqual(await worker, 'SUCCEEDED')
        self.assertEqual(self.hsm.status()['variables']['run_id'], 'run_1')
        self.assertEqual(self.hsm.status()['behaviors'][0]['feedback'], {'data': {'view': 'side'}})
        self.tasks.start_task.assert_awaited_once_with('request', 'session_one', standalone=True, control_token='token')

    async def test_failed_or_cancelled_tree_does_not_export_partial_outputs(self):
        for state in ['FAILED', 'CANCELED']:
            self.finish(state)
            self.assertEqual(await self.hsm._tree('draft_visit', 'do', 'running'), state)
            self.assertIsNone(self.hsm.status()['variables']['run_id'])

    async def test_unconfirmed_stop_remains_unknown(self):
        self.finish('CANCELED', confirmed=False)
        with self.assertRaises(ContractValidationError):
            await self.hsm._tree('draft_visit', 'do', 'running')
        self.assertEqual(self.hsm.status()['behaviors'][0]['status'], 'UNKNOWN')
        self.assertIsNone(self.hsm.status()['variables']['run_id'])

    async def test_background_stop_records_failure_and_direct_stop_still_raises(self):
        self.hsm._session['status'] = 'RUNNING'
        self.hsm._cancel_tree = AsyncMock(side_effect=RuntimeError('stop unconfirmed'))
        scheduled = []
        with patch('agro_runtime.state_machines.asyncio.create_task', side_effect=scheduled.append):
            self.assertTrue(self.hsm.request_stop()['accepted'])
        background, = scheduled
        await background
        self.assertEqual(self.hsm.status()['status'], 'UNKNOWN')
        self.assertEqual(self.hsm.status()['error'], 'stop unconfirmed')
        self.hsm._session['status'] = 'RUNNING'
        with self.assertRaisesRegex(RuntimeError, 'stop unconfirmed'):
            await self.hsm.stop()


class TreeCancelTest(IsolatedAsyncioTestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.tasks = TaskManager(SimpleNamespace(state_directory=Path(tmp.name)))
        self.addCleanup(self.tasks.store.close)
        self.tasks.processes['task_visit'] = SimpleNamespace(returncode=1, wait=AsyncMock())
        self.tasks.store.reserve('request', 'task_visit', 'fp', {'shared_control': True}, {
            'state': 'CANCELING', 'task_run_id': 'task_visit', 'cancel_requested': True,
            'stop_confirmed': False, 'error': {'code': 'hsm_stop'}})
        self.report = dict(task_run_id='task_visit', dispatch_stopped=True, max_tick_ms=5,
                           tree_state='IDLE', stop_confirmed=False, operations=[{
                               'operation_id': 'rosop_a', 'node_id': 'visit', 'cancel_requested': True,
                               'snapshot': {'operation_id': 'rosop_a', 'state': 'UNKNOWN',
                                            'stop_state': 'UNCONFIRMED', 'error': {'code': 'cancel_stop_unconfirmed'}}}])
        self.operation = dict(task_run_id='task_visit', operation_id='rosop_a', node_id='visit',
                              previous_session=False, feedback={}, cancel_requested=True, cancel_accepted=True,
                              state='CANCELED', terminal_received=True, stop_state='CONFIRMED', error=None)
        self.operations = [self.operation]
        self.tasks._operations = Mock(side_effect=lambda _: self.operations)
        self.folder = self.tasks.directory / 'task_visit'
        self.folder.mkdir()

    async def watch(self):
        current = self.tasks.store.status('task_visit')
        self.tasks.store.save('task_visit', {**current, 'state': 'CANCELING', 'stop_confirmed': False})
        (self.folder / 'state.json').write_text(json.dumps(self.report))
        await self.tasks._watch('task_visit', 1)
        status = self.tasks.store.status('task_visit')
        self.assertNotEqual((status['error'] or {}).get('code'), 'task_monitor_failed')
        return status['state'], status['stop_confirmed']

    async def test_late_matching_terminal_only_settles_as_canceled(self):
        self.operations = [dict(self.operation, state='CANCELING', terminal_received=False, stop_state='UNCONFIRMED')]
        worker = asyncio.create_task(self.watch())
        await asyncio.sleep(0)
        self.assertFalse(worker.done())
        self.assertEqual(self.tasks.store.status('task_visit')['state'], 'CANCELING')
        self.operations = [self.operation]
        self.assertEqual(await worker, ('CANCELED', True))
        self.assertEqual(self.tasks.store.events('task_visit')[-2]['operations'][0]['state'], 'CANCELED')

    async def test_wrong_or_missing_evidence_cannot_confirm_stop(self):
        for mismatch in [dict(operation_id='rosop_other'), dict(task_run_id='task_other'),
                         dict(node_id='other'), dict(terminal_received=False), dict(previous_session=True),
                         dict(stop_state='UNCONFIRMED'), dict(cancel_accepted=False), dict(state='SUCCEEDED'),
                         dict(error={'code': 'service_disconnected'}),
                         dict(state='UNKNOWN', error={'code': 'service_disconnected'})]:
            with self.subTest(mismatch=mismatch):
                self.operations = [dict(self.operation, **mismatch)]
                self.assertEqual(await self.watch(), ('UNKNOWN', False))
        self.operations = []
        self.assertEqual(await self.watch(), ('UNKNOWN', False))

    async def test_executor_mismatch_or_connection_loss_is_not_a_cancel_deadline(self):
        self.report['task_run_id'] = 'task_other'
        self.assertEqual(await self.watch(), ('UNKNOWN', False))
        self.report['task_run_id'] = 'task_visit'
        self.report['operations'][0]['snapshot']['error']['code'] = 'service_disconnected'
        self.assertEqual(await self.watch(), ('UNKNOWN', False))

    async def test_one_confirmed_operation_cannot_settle_another(self):
        self.operations.append(dict(self.operation, operation_id='rosop_b', state='UNKNOWN',
                                    stop_state='UNCONFIRMED', terminal_received=False))
        self.assertEqual(await self.watch(), ('UNKNOWN', False))

    async def test_wait_is_bounded_without_server_confirmation(self):
        self.operation.update(state='CANCELING', terminal_received=False, stop_state='UNCONFIRMED')
        with patch('agro_runtime.tasks.ROS_CANCEL_GRACE_S', 0):
            self.assertEqual(await self.watch(), ('UNKNOWN', False))
