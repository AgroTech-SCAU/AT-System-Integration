"""Small source and install trees exercising the offline scanners, no ROS needed."""
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from agro_runtime.module_catalog import scan_modules
from agro_runtime.offline_communications import scan_communications


PACKAGE = '<package><name>demo</name></package>'
SCRIPT = """from nav_msgs.msg import Odometry
from demo.srv import Read
from rclpy.action import ActionClient
from nav2_msgs.action import NavigateToPose
raise RuntimeError("must never be executed")
node.create_publisher(Odometry, '/odom', 10)
node.create_service(Read, '/read', handler)
ActionClient(node, NavigateToPose, '/navigate')
"""


class OfflineDiscoveryTest(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def write(self, name, text='', executable=False):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
        if executable:
            path.chmod(0o755)
        return path

    def test_extensionless_python_sources_are_never_executed(self):
        self.write('src/demo/package.xml', PACKAGE)
        # install(PROGRAMS) also accepts a source file that is not executable.
        self.write('src/demo/scripts/read', '#!/usr/bin/env python3\n' + SCRIPT)
        self.write('src/demo/scripts/shell', '#!/bin/sh\n' + SCRIPT)
        self.write('src/demo/scripts/notes', SCRIPT)
        self.write('src/demo/scripts/binary').write_bytes(b'\x7fELF\xff')
        self.write('third_party/COLCON_IGNORE')
        self.write('third_party/scripts/other', '#!/usr/bin/python3\n' + SCRIPT)
        result = scan_communications(self.root)
        self.assertFalse(result['notices'])
        endpoints = result['endpoints']
        self.assertEqual({(e['name'], e['role'], e['ros_type']) for e in endpoints}, {
            ('/odom', 'publisher', 'nav_msgs/msg/Odometry'),
            ('/read', 'server', 'demo/srv/Read'),
            ('/navigate', 'client', 'nav2_msgs/action/NavigateToPose'),
        })
        self.assertEqual({e['source'] for e in endpoints}, {'src/demo/scripts/read'})
        self.assertTrue(all(e['package'] == 'demo' and e['status'] == 'resolved' for e in endpoints))

    def test_explicit_installed_prefix_preserves_package_and_executable(self):
        self.write('install/COLCON_IGNORE')
        self.write('install/local_setup.bash')
        self.write('install/demo/share/demo/package.xml', PACKAGE)
        self.write('install/demo/lib/demo/read', '#!/usr/bin/env -S python3 -u\n' + SCRIPT, True)
        installed = self.root / 'install'
        module, = scan_modules(installed)['modules']
        self.assertEqual(module['executable'], 'read')
        result = scan_communications(installed, 'installed', module={**module, 'name': 'read'})
        self.assertFalse(result['notices'])
        self.assertEqual(len(result['endpoints']), 3)
        self.assertTrue(all(e['package'] == 'demo' and e['status'] == 'resolved'
                            for e in result['endpoints']))

    def test_module_catalog_skips_ignored_packages_and_linked_helpers(self):
        self.write('src/demo/package.xml', PACKAGE)
        self.write('src/demo/CMakeLists.txt',
                   'install(PROGRAMS scripts/start.py DESTINATION lib/${PROJECT_NAME})')
        self.write('src/demo/launch/start.launch.py')
        self.write('third_party/COLCON_IGNORE')
        self.write('third_party/demo/package.xml', '<package><name>foreign</name></package>')
        self.write('third_party/demo/other.launch.py')
        self.write('install/COLCON_IGNORE')
        self.write('install/lib/demo/libdriver.so.1', executable=True)
        self.write('install/lib/demo/libdriver.so', executable=True)
        helper = self.write('src/demo/scripts/helper.py', '#!/usr/bin/python3\ndef util(): pass', True)
        (self.root / 'install/lib/demo/helper.py').symlink_to(helper)
        self.write('install/lib/demo/start.py', '#!/usr/bin/python3\nfrom x import *', True)
        self.write('install/lib/demo/new_node.py', '#!/usr/bin/python3\nif __name__ == "__main__": run()', True)
        result = scan_modules(self.root)
        self.assertFalse(result['warnings'])
        entries = {item['executable']: item for item in result['modules']}
        self.assertEqual(set(entries), {'new_node.py', 'start.py', 'start.launch.py'})
        self.assertTrue(entries['start.py']['installed'])


if __name__ == '__main__':
    unittest.main()
