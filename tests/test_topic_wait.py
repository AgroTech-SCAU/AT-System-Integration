"""Drive the ROS subscription loop in memory, without DDS, sleeps or wall time."""
import json
import sys
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from agro_runtime import ros_transport


class TopicWaitTest(unittest.TestCase):
    def run_wait(self, messages, *, condition=None, cancel=False):
        pending = iter(messages)
        stop = threading.Event()
        now = 0
        node = SimpleNamespace()

        def subscribe(cls, topic, callback, qos):
            node.callback = callback
            return callback

        def spin_once(timeout_sec):
            nonlocal now
            if not timeout_sec:
                return
            if cancel:
                stop.set()
            now += timeout_sec
            if (msg := next(pending, None)) is not None:
                node.callback(msg)

        node.create_subscription = subscribe
        node.destroy_subscription = lambda sub: delattr(node, 'callback')
        session = SimpleNamespace(node=node, executor=SimpleNamespace(spin_once=spin_once))
        modules = {
            'rclpy.executors': SimpleNamespace(SingleThreadedExecutor=None),
            'rclpy.action': SimpleNamespace(ActionClient=None),
            'rclpy.qos': SimpleNamespace(QoSProfile=dict, ReliabilityPolicy=SimpleNamespace(BEST_EFFORT=0)),
        }
        data = dict(kind='subscribe_wait', interface='/odom', ros_type='nav_msgs/msg/Odometry',
                    timeout_s=0.25, condition=condition or dict(field='header.frame_id', operator='equals', value='odom'))
        with patch.dict(sys.modules, modules), \
                patch.object(ros_transport, '_ros_modules', return_value=(None, (str, None, None), None, None)), \
                patch.object(ros_transport, '_message_as_dict', lambda msg: msg), \
                patch.object(ros_transport, 'time', SimpleNamespace(monotonic=lambda: now)):
            result = ros_transport._run_task(data, stop, session=session)
        self.assertFalse(hasattr(node, 'callback'))
        return result

    def test_no_messages(self):
        result = self.run_wait([])
        self.assertEqual(result['state'], 'FAILED')
        self.assertEqual(result['error']['code'], 'topic_timeout')
        self.assertEqual(result['error']['extensions']['sample_count'], 0)
        self.assertIn('/odom', result['error']['reason'])

    def test_condition_unmet_keeps_diagnostics_separate_from_response(self):
        result = self.run_wait([{'header': {'frame_id': key}} for key in ('camera', 'map')])
        self.assertEqual(result['state'], 'FAILED')
        self.assertEqual(result['response'], {})
        self.assertEqual(result['error']['code'], 'topic_condition_timeout')
        self.assertEqual(result['error']['extensions'], {
            'interface': '/odom', 'timeout_s': 0.25, 'sample_count': 2,
            'field': 'header.frame_id', 'operator': 'equals', 'expected': 'odom', 'actual': 'map',
        })
        self.assertIn('map', result['error']['reason'])

    def test_missing_array_value_and_nonfinite_data_are_safe_for_the_ledger(self):
        condition = dict(field='ranges.0', operator='less', value=1.0)
        for value in ([], [float('inf')], ['a' * 65536], [[0] * 65536]):
            with self.subTest(kind=type(value[0]) if value else None):
                result = self.run_wait([{'ranges': value}], condition=condition)
                self.assertEqual(result['error']['code'], 'topic_condition_timeout')
                self.assertLess(len(json.dumps(result, allow_nan=False)), 1500)

    def test_later_match_and_cancellation_do_not_report_timeout(self):
        expected = {'header': {'frame_id': 'odom'}}
        result = self.run_wait([{'header': {'frame_id': 'map'}}, expected])
        self.assertEqual(result, {'state': 'SUCCEEDED', 'response': expected})
        canceled = self.run_wait([], cancel=True)
        self.assertEqual(canceled['state'], 'CANCELED')
        self.assertNotIn('error', canceled)


if __name__ == '__main__':
    unittest.main()
