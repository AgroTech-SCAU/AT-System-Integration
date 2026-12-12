import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from agro_runtime.configuration import WorkspaceStore
from agro_runtime.errors import ContractValidationError
from agro_runtime.robot_profiles import RobotProfiles


class ReopenPublishedPlan(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        store = WorkspaceStore(self.root)
        self.addCleanup(store.db.close)
        self.profiles = RobotProfiles(store)
        xml = '<root BTCPP_format="4"/>'
        definition = {
            'id': 'definition_one', 'robot_system_id': 'demo', 'xml': xml,
            'xml_sha256': hashlib.sha256(xml.encode()).hexdigest(),
            'manifest': {'kind': 'general', 'assets': {}, 'parameters': {}},
        }
        self.profile = {
            'format': 'atil.robot-profile', 'robot_id': 'demo',
            'documents': {'robot_system': [{'id': 'demo'}], 'tree_definition': [definition]},
        }
        self.path = self.root / 'robot.json'
        self.path.write_text(json.dumps(self.profile))
        self.profiles.open(self.root)
        self.plan = store.root / 'plans' / 'definition_one' / 'task.xml'
        self.manifest = self.plan.with_suffix('.task.json')

    def test_reopen_reuses_readonly_plan_and_manifest(self):
        files = [self.plan, self.manifest]
        def fingerprint():
            return [(f.stat().st_ino, f.stat().st_mtime_ns, f.read_bytes()) for f in files]

        original = fingerprint()
        self.assertEqual(self.profiles.restore(), [])
        self.assertEqual(self.profiles.open(self.root)['id'], 'demo')
        self.assertEqual(original, fingerprint())
        self.assertTrue(all(f.stat().st_mode & 0o222 == 0 for f in files))

    def test_existing_id_does_not_replace_frozen_execution_files(self):
        original = self.plan.read_bytes(), self.manifest.read_bytes()
        definition = self.profile['documents']['tree_definition'][0]
        definition['manifest']['timeout_ms'] = 500
        self.path.write_text(json.dumps(self.profile))
        with self.assertRaisesRegex(ContractValidationError, 'definition_checksum_mismatch'):
            self.profiles.open(self.root)
        definition['xml'] = '<root/>'
        definition['xml_sha256'] = hashlib.sha256(definition['xml'].encode()).hexdigest()
        self.path.write_text(json.dumps(self.profile))
        with self.assertRaisesRegex(ContractValidationError, 'definition_checksum_mismatch'):
            self.profiles.open(self.root)
        self.assertEqual(original, (self.plan.read_bytes(), self.manifest.read_bytes()))
