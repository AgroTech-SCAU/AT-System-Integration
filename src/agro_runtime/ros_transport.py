"""Dependency-light ROS transport for isolated workspace processes."""
import json
import math
import threading
import time
from uuid import uuid4


def fail(path, code, reason):
    raise RuntimeError(reason)


def _ros_modules():
    try:
        import rclpy
        from rosidl_runtime_py.utilities import get_message, get_service, get_action
        from rosidl_runtime_py.set_message import set_message_fields
        return rclpy, (get_message, get_service, get_action), set_message_fields, None
    except ImportError:
        fail('$.ros', 'ros_not_installed', '当前环境未找到 ROS 2 Python 环境，请先 source ROS 2 与机器人工作空间')


def _message_as_dict(msg):
    from rosidl_runtime_py.convert import message_to_ordereddict
    return message_to_ordereddict(msg)


def _matches(msg, cond):
    return _matches_value(_message_as_dict(msg),cond)


_MISSING = object()


def _condition_value(value, path):
    if path == '$':
        return value
    for segment in path.split('.'):
        if isinstance(value, dict) and segment in value:
            value = value[segment]
        elif isinstance(value, list) and segment.isdigit() and int(segment) < len(value):
            value = value[int(segment)]
        else:
            return _MISSING
    return value


def _matches_value(value, cond):
    op = cond.get('operator', 'any')
    if op == 'any':
        return True
    value = _condition_value(value, cond.get('field', ''))
    if value is _MISSING:
        return False
    right = cond.get('value')
    if op == 'equals': return value == right
    if op == 'not_equals': return value != right
    if type(value) not in (int, float) or type(right) not in (int, float): return False
    return value > right if op == 'greater' else value < right


def _brief_value(value):
    """Keep diagnostics bounded even for an image, point cloud or non-finite range."""
    if value is _MISSING:
        return '字段缺失'
    if isinstance(value, (dict, list)):
        return f'对象（{len(value)} 个字段）' if isinstance(value, dict) else f'数组（{len(value)} 项）'
    if isinstance(value, float) and not math.isfinite(value):
        return str(value)
    if isinstance(value, str) and len(value) > 128:
        return value[:128] + '…'
    return value


def _subscription_timeout(data, count, last):
    interface, timeout = data['interface'], data.get('timeout_s', 15)
    details = {'interface': interface, 'timeout_s': timeout, 'sample_count': count}
    if count:
        condition = data['condition']
        field, operator = condition['field'], condition['operator']
        expected = _brief_value(condition.get('value'))
        actual = _brief_value(_condition_value(last, field))
        details.update(field=field, operator=operator, expected=expected, actual=actual)
        label = {'equals': '等于', 'not_equals': '不等于', 'greater': '大于', 'less': '小于'}[operator]
        code = 'topic_condition_timeout'
        reason = (f'{interface} 在 {timeout:g} 秒内收到 {count} 条消息，均不满足 '
                  f'{field} {label} {json.dumps(expected, ensure_ascii=False)}，'
                  f'最后读数为 {json.dumps(actual, ensure_ascii=False)}')
    else:
        code = 'topic_timeout'
        reason = f'{interface} 在 {timeout:g} 秒内未收到消息，请核对发布端、ROS 域和 QoS'
    return {'state': 'FAILED', 'response': {}, 'stop_confirmed': True,
            'error': {'code': code, 'reason': reason, 'retryable': False, 'extensions': details}}


class RosSession:
    """One workspace worker owns a ROS participant and its reusable endpoints."""
    def __init__(self, domain_id, use_sim_time=False):
        rclpy, _, _, _ = _ros_modules()
        from rclpy.executors import SingleThreadedExecutor
        from rclpy.parameter import Parameter
        self.context=rclpy.context.Context()
        rclpy.init(context=self.context, **({'domain_id':domain_id} if domain_id is not None else {}))
        self.node=rclpy.create_node('atil_workspace_'+uuid4().hex[:8],context=self.context,
                                   parameter_overrides=[Parameter('use_sim_time',value=use_sim_time)])
        self.executor=SingleThreadedExecutor(context=self.context);self.executor.add_node(self.node)
        self.entities={}

    def entity(self, kind, key, create):
        identity=(kind,*key)
        if identity not in self.entities:self.entities[identity]=create()
        return self.entities[identity]

    def close(self):
        import rclpy
        for identity,entity in self.entities.items():
            if identity[0]=='action':entity.destroy()
        self.executor.shutdown();self.node.destroy_node();rclpy.shutdown(context=self.context)


def _run_task(data, stop, feedback=None, *, context=None, unconfirmed=None, completed=None, session=None):
    rclpy, (get_message, get_service, get_action), fill, _ = _ros_modules()
    from rclpy.executors import SingleThreadedExecutor
    from rclpy.action import ActionClient
    owns_context=context is None and session is None
    if owns_context:
        context = rclpy.context.Context()
        rclpy.init(context=context)
    node = None
    executor = None
    subscription = None
    action_goal = None
    kind = data['kind']
    deadline = time.monotonic() + data.get('timeout_s', 15)
    def remaining():
        return max(0.0, deadline - time.monotonic())
    def spin_until(future):
        while not future.done():
            if stop.is_set() or remaining() <= 0:
                return False
            executor.spin_once(timeout_sec=min(.05, remaining()))
        return True
    def message(cls, payload):
        msg = cls()
        try:
            fill(msg, payload)
        except Exception as exc:
            fail('$.payload', 'invalid_fields', '消息字段与 ROS 2 接口定义不匹配: ' + str(exc))
        return msg
    try:
        if session:
            node,executor=session.node,session.executor
            executor.spin_once(timeout_sec=0)
        else:
            from rclpy.parameter import Parameter
            node = rclpy.create_node('atil_task_' + uuid4().hex[:8], context=context,
                                     parameter_overrides=[Parameter('use_sim_time', value=data.get('_use_sim_time',False))])
            executor = SingleThreadedExecutor(context=context)
            executor.add_node(node)
        try:
            from .data_contracts import field_at_path, semantic_reason
        except ImportError:
            from data_contracts import field_at_path, semantic_reason
        def check_semantics(direction, value):
            mapping = data.get('input_bindings' if direction == 'inputs' else 'output_bindings', {})
            for left, right in mapping.items():
                path, name = (left, right) if direction == 'inputs' else (right, left)
                contract = data.get(direction, {}).get(name, {})
                if not contract.get('stamp_path') and not contract.get('frame_path'): continue
                reason = semantic_reason(contract, field_at_path(value, path), {'ros':node.get_clock().now().nanoseconds})
                if reason: raise ValueError(name + ' · ' + reason)
        def outcome(result):
            if result.get('state') == 'SUCCEEDED':
                try: check_semantics('outputs', result.get('response', {}))
                except (ValueError, KeyError, TypeError, IndexError) as error:
                    result.update(state='FAILED', error={'code':'output_semantics','reason':str(error),'retryable':False})
            return result
        while data.get('_use_sim_time') and node.get_clock().now().nanoseconds == 0:
            if stop.is_set():
                return {'state':'CANCELED','response':{},'stop_confirmed':True}
            if remaining() <= 0:
                return {'state':'FAILED','response':{},'stop_confirmed':True,
                        'error':{'code':'clock_unavailable','reason':'尚未收到 ROS 仿真时钟 /clock','retryable':False}}
            executor.spin_once(timeout_sec=min(.05, remaining()))
        check_semantics('inputs', data.get('payload', {}))
        interface = data['interface']
        ros_type = data['ros_type']
        if kind in ('publish_once', 'publish_periodic'):
            cls = get_message(ros_type)
            from rclpy.qos import QoSProfile, ReliabilityPolicy
            qos = QoSProfile(depth=10, reliability=ReliabilityPolicy.BEST_EFFORT if data.get('qos_reliability') == 'best_effort' else ReliabilityPolicy.RELIABLE)
            pub = (session.entity('publisher',(ros_type,interface,data.get('qos_reliability')),
                                  lambda:node.create_publisher(cls,interface,qos)) if session else
                   node.create_publisher(cls, interface, qos))
            msg = message(cls, data.get('payload', {}))
            if kind == 'publish_once':
                if stop.is_set(): return 'CANCELED'
                pub.publish(msg)
                executor.spin_once(timeout_sec=.08)
                return 'SUCCEEDED'
            final = message(cls, data['stop_payload'])
            delay = 1.0 / data.get('rate_hz', 5)
            while not stop.is_set() and remaining() > 0:
                pub.publish(msg)
                executor.spin_once(timeout_sec=min(delay, .05))
                if delay > .05:
                    stop.wait(delay - .05)
            # 不论正常超时还是取消，退出持续发布前都发送安全停止消息
            for _ in range(3):
                pub.publish(final)
                executor.spin_once(timeout_sec=.035)
            return 'CANCELED' if stop.is_set() else 'FAILED'
        if kind == 'subscribe_wait':
            cls = get_message(ros_type)
            from rclpy.qos import QoSProfile, ReliabilityPolicy
            qos = QoSProfile(depth=10, reliability=ReliabilityPolicy.BEST_EFFORT if data.get('qos_reliability', 'best_effort') == 'best_effort' else ReliabilityPolicy.RELIABLE)
            matched = threading.Event()
            sample_count, last = 0, None
            def observe(msg):
                nonlocal sample_count, last
                sample_count += 1
                last = _message_as_dict(msg)
                if _matches_value(last, data.get('condition', {})):
                    matched.set()
            # A new reader cannot consume a previous task's queued volatile samples
            subscription=node.create_subscription(cls, interface, observe, qos)
            while not matched.is_set() and not stop.is_set() and remaining() > 0:
                executor.spin_once(timeout_sec=min(.05, remaining()))
            if stop.is_set():
                return {'state': 'CANCELED', 'response': {}, 'stop_confirmed': True}
            if not matched.is_set():
                return _subscription_timeout(data, sample_count, last)
            return outcome({'state': 'SUCCEEDED', 'response': last})
        if kind == 'service':
            cls = get_service(ros_type)
            client = (session.entity('service',(ros_type,interface),lambda:node.create_client(cls,interface))
                      if session else node.create_client(cls, interface))
            readonly = data.get('execution_policy', {}).get('readonly') is True

            def ended_wait():
                canceled = stop.is_set()
                result = {'state': 'CANCELED' if canceled else 'FAILED',
                          'response': {}, 'stop_confirmed': True}
                if not canceled:
                    result['error'] = {'code': 'task_timeout', 'reason': 'Service 等待响应超时',
                                       'retryable': False}
                return result

            while not client.wait_for_service(timeout_sec=.1):
                if stop.is_set() or remaining() <= 0:
                    return ended_wait()
            if stop.is_set() or remaining() <= 0:
                return ended_wait()
            future = client.call_async(message(cls.Request, data.get('payload', {})))
            finished = spin_until(future)
            if not finished or readonly and (stop.is_set() or remaining() <= 0):
                future.cancel()
                if readonly:
                    return ended_wait()
                # 服务请求可能已到达设备，取消本地等待并不等于服务端停止执行
                raise RuntimeError('Service 请求已发出但未收到响应，设备执行状态未知，请人工核对')
            result = future.result()
            if readonly and (stop.is_set() or remaining() <= 0):
                return ended_wait()
            if feedback:
                feedback(_message_as_dict(result))
            # 服务响应仅表示服务调用结束，并不证明实体动作已经完成
            value = outcome({'state': 'SUCCEEDED', 'response': _message_as_dict(result)})
            if readonly and value['state'] == 'SUCCEEDED':
                if stop.is_set() or remaining() <= 0:
                    return ended_wait()
                value['stop_confirmed'] = True
                if completed:
                    completed(value)
            return value
        if kind == 'action':
            cls = get_action(ros_type)
            client = (session.entity('action',(ros_type,interface),lambda:ActionClient(node,cls,interface))
                      if session else ActionClient(node, cls, interface))
            while not client.wait_for_server(timeout_sec=.1):
                if stop.is_set(): return 'CANCELED'
                if remaining() <= 0: return 'FAILED'
            def progress(event):
                if feedback:
                    feedback(_message_as_dict(event.feedback))
            future = client.send_goal_async(message(cls.Goal, data.get('payload', {})), feedback_callback=progress)
            cancel_reason = None
            if not spin_until(future):
                cancel_reason = 'canceled' if stop.is_set() else 'timeout'
                limit = time.monotonic() + 5
                while not future.done() and time.monotonic() < limit:
                    executor.spin_once(timeout_sec=.05)
                if not future.done():
                    if unconfirmed:
                        unconfirmed('Action 目标尚未确认接受，仍在等待并尝试取消')
                    else:
                        raise RuntimeError('Action 目标接受状态未知')
                    # This worker retains the pending goal even after reporting UNKNOWN
                    while not future.done():
                        executor.spin_once(timeout_sec=.1)
            action_goal = future.result()
            if not action_goal.accepted:
                return {'state': 'FAILED', 'response': {}, 'stop_confirmed': True,
                        'error': {'code': 'goal_rejected', 'reason': 'Action 目标被服务端拒绝', 'retryable': False}}
            result_future = action_goal.get_result_async()
            cancel_sent, notified = False, False
            cancel_deadline = None
            while not result_future.done():
                if cancel_reason or stop.is_set() or remaining() <= 0:
                    cancel_reason = cancel_reason or ('canceled' if stop.is_set() else 'timeout')
                    if not cancel_sent:
                        action_goal.cancel_goal_async()
                        cancel_sent = True
                        cancel_deadline = time.monotonic() + 10
                    if time.monotonic() >= cancel_deadline and not notified:
                        if unconfirmed:
                            unconfirmed('Action 停止未确认，继续等待服务端最终状态')
                        else:
                            raise RuntimeError('Action 停止未确认')
                        notified = True
                    executor.spin_once(timeout_sec=.05)
                else:
                    executor.spin_once(timeout_sec=min(.05, remaining()))
            result = result_future.result()
            from action_msgs.msg import GoalStatus
            response = _message_as_dict(result.result)
            if feedback:
                feedback(response)
            def value_at(path):
                value = response
                for part in path.split('.'):
                    value = value.get(part) if isinstance(value, dict) else None
                return value
            field = data.get('stop_confirmation_field', '')
            stopped = value_at(field) is True if field else result.status in (GoalStatus.STATUS_SUCCEEDED, GoalStatus.STATUS_CANCELED)
            state = ('SUCCEEDED' if result.status == GoalStatus.STATUS_SUCCEEDED else
                     'CANCELED' if result.status == GoalStatus.STATUS_CANCELED else 'FAILED')
            reason = value_at(data.get('error_message_field') or 'message') or 'Action 未成功完成'
            if not stopped:
                return {'state': 'UNKNOWN', 'terminal_received': True, 'terminal_state': state, 'response': response, 'stop_confirmed': False,
                        'error': {'code': 'stop_unconfirmed', 'reason': str(reason), 'retryable': False}}
            if cancel_reason == 'timeout':
                state, reason = 'FAILED', '任务整体超时，设备停止已确认'
            result_value = {'state': state, 'terminal_received': True, 'terminal_state': state, 'response': response, 'stop_confirmed': True}
            if state == 'FAILED':
                result_value['error'] = {'code': 'task_timeout' if cancel_reason == 'timeout' else 'action_failed',
                                    'reason': str(reason), 'retryable': False}
            return outcome(result_value)
        raise ValueError('unsupported ROS task')
    finally:
        if subscription is not None and session:
            node.destroy_subscription(subscription)
        if executor and not session:
            executor.shutdown()
        if node and not session:
            node.destroy_node()
        if owns_context:rclpy.shutdown(context=context)
