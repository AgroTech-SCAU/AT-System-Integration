"""Directory-backed robot projects; SQLite is a local editing/index cache."""
import copy
import fcntl
import hashlib
import json
import os
import re
from pathlib import Path
from uuid import uuid4

from .errors import ContractValidationError, fail


PROJECT_KINDS = {
    'robot_system', 'ros_connection', 'interface_workspace', 'interface_foundation',
    'interface_catalog', 'ros_schema', 'ros_task', 'ros_resource', 'ros_binding',
    'tree_draft', 'tree_definition', 'state_machine', 'asset',
    'execution_environment', 'subsystem_module', 'data_task',
}


def atomic_json(path, value):
    temporary = path.with_name('.' + path.name + '.' + uuid4().hex)
    try:
        with temporary.open('x', encoding='utf-8') as stream:
            json.dump(value, stream, ensure_ascii=False, indent=2, allow_nan=False)
            stream.write('\n'); stream.flush(); os.fsync(stream.fileno())
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


class RobotProfiles:
    def __init__(self, store):
        self.store = store

    def entries(self):
        return self.store.list('robot_profile')

    def path(self, robot):
        entry = next((v for v in self.entries() if v['id'] == robot), None)
        return Path(entry['path']) if entry else None

    def _owned(self, kind, value, robot):
        return (value.get('robot_system_id') == robot or value.get('project_id') == robot
                or kind in ('robot_system', 'ros_connection', 'interface_foundation', 'interface_catalog') and value.get('id') == robot)

    def records(self, robot):
        records = {}
        for kind in sorted(PROJECT_KINDS):
            rows = [v for v in self.store.list(kind) if self._owned(kind, v, robot)]
            if rows:
                records[kind] = rows
        # Catalog entries and referenced immutable assets travel with the project
        system = self.store.get('robot_system', robot)
        packages = {b['package_id'] for b in system['content'].get('backends', [])}
        records['package'] = [p for p in self.store.list('package') if p['id'] in packages]
        schema_ids={v.get('schema_id') for v in records.get('ros_task',[])}
        for definition in records.get('tree_definition',[]):
            schema_ids.update(v.get('schema_id') for v in definition.get('ros_tasks',[]))
        records['ros_schema']=[v for v in records.get('ros_schema',[]) if v['id'] in schema_ids]
        records.pop('interface_catalog',None)
        for definition in records.get('tree_definition', []):
            definition.pop('task_ref', None)
        return records

    @staticmethod
    def paths(value, root, writing):
        if writing:
            from .profile_references import encode_paths
            return encode_paths(value, root)
        if isinstance(value, dict):
            return {k: RobotProfiles.paths(v, root, writing) for k, v in value.items() if k != 'storage_path'}
        if isinstance(value, list):
            return [RobotProfiles.paths(v, root, writing) for v in value]
        if isinstance(value, str):
            if not writing and value.startswith('profile-path:'):
                return str((root / value[13:]).resolve())
        return value

    def attach(self, robot, directory):
        root = Path(str(directory)).expanduser()
        if not root.is_absolute():
            fail('$.storage_path', 'absolute_path_required', '请选择机器人工程的绝对存储路径')
        root = root.resolve()
        if root.exists() and (not root.is_dir() or any(root.iterdir())):
            fail('$.storage_path', 'directory_not_empty', '新建工程需要空目录，已有工程请使用打开')
        root.mkdir(parents=True, exist_ok=True)
        (root / 'assets').mkdir(exist_ok=True)
        # This is project configuration, not a colcon package
        (root / 'COLCON_IGNORE').touch()
        self.store.put('robot_profile', robot, {'id': robot, 'path': str(root)})
        self.flush(robot)
        return self.store.get('robot_system', robot)

    def flush(self, robot=None):
        for entry in self.entries():
            if robot and entry['id'] != robot:
                continue
            if not any(v['id'] == entry['id'] for v in self.store.list('robot_system')):
                continue
            root = Path(entry['path'])
            if entry.get('error'):
                fail('$.storage_path', 'profile_requires_reopen', '工程恢复失败，请修复后重新打开：' + entry['error'])
            if not root.is_dir():
                fail('$.storage_path', 'profile_unavailable', '机器人工程目录不可用，请恢复目录后保存')
            # Every cache opening this project must use the same filesystem lock
            with (root / '.robot.lock').open('a') as lock:
                fcntl.flock(lock, fcntl.LOCK_EX)
                entry=self.store.get('robot_profile',entry['id'])
                records = self.records(entry['id'])
                for record in records.get('asset', []):
                    source = self.store.root / 'assets' / (record['sha256'] + '.json')
                    target = root / 'assets' / source.name
                    if source.is_file() and not target.exists():
                        target.write_bytes(source.read_bytes())
                content = {'format': 'atil.robot-profile', 'robot_id': entry['id'],
                           'documents': self.paths(records, root, True)}
                target = root / 'robot.json'
                if target.is_file():
                    existing = target.read_bytes()
                    digest = hashlib.sha256(existing).hexdigest()
                    try:
                        existing_content = json.loads(existing)
                    except (ValueError, UnicodeError):
                        fail('$.storage_path', 'profile_changed', '工程文件无法读取，请修复后重新打开')
                    if existing_content == content:
                        self.store.put('robot_profile', entry['id'], {**entry, 'digest': digest})
                        continue
                    if entry.get('digest') and entry['digest'] != digest:
                        fail('$.storage_path', 'profile_changed', '工程文件已被外部修改，请重新打开后再编辑')
                atomic_json(target, content)
                value = {**entry, 'digest': hashlib.sha256(target.read_bytes()).hexdigest()}
                with self.store.db:
                    self.store.db.execute('INSERT OR REPLACE INTO documents VALUES (?,?,?)',
                                          ('robot_profile', entry['id'], json.dumps(value)))

    def open(self, directory):
        root = Path(str(directory)).expanduser().resolve()
        if root.name == 'robot.json':
            root = root.parent
        path = root / 'robot.json'
        try:
            if path.stat().st_size > 32 * 1024 * 1024:
                raise ValueError('too large')
            raw = path.read_bytes()
            profile = json.loads(raw)
            if not isinstance(profile, dict) or profile.get('format') != 'atil.robot-profile':
                raise ValueError('format')
            robot = profile['robot_id']
            from .configuration import identifier, encoded
            identifier(robot)
            records = self.paths(profile['documents'], root, False)
            if not isinstance(records, dict) or set(records) - (PROJECT_KINDS | {'package'}):
                raise ValueError('document kind')
            systems = records.get('robot_system', [])
            if len(systems) != 1 or systems[0]['id'] != robot:
                raise ValueError('robot')
            rows, seen = [], set()
            for kind, values in records.items():
                if not isinstance(values, list):
                    raise ValueError('document list')
                for value in values:
                    if not isinstance(value, dict):
                        raise ValueError('document')
                    identifier(value['id'])
                    identity = (kind, value['id'])
                    if identity in seen:
                        raise ValueError('duplicate document')
                    seen.add(identity)
                    if kind != 'package' and not self._owned(kind, value, robot):
                        raise ValueError('ownership')
                    rows.append((kind, value['id'], encoded(value)))
        except (OSError, ValueError, TypeError, KeyError) as error:
            fail('$.storage_path', 'invalid_profile', '无法读取完整的机器人工程，请选择包含 robot.json 的目录')
        old = self.path(robot)
        if old and old != root and (old / 'robot.json').exists():
            fail('$.storage_path', 'profile_already_open', '同一机器人已从其他目录打开，请先从最近工程移除原记录')
        # IDs are global in the local cache; importing must never replace another robot's records
        for kind, values in records.items():
            existing = {value['id']: value for value in self.store.list(kind)}
            for value in values:
                previous = existing.get(value['id'])
                if previous and (kind == 'package' and encoded(previous) != encoded(value)
                                 or kind != 'package' and not self._owned(kind, previous, robot)):
                    fail('$.storage_path', 'profile_id_conflict',
                         '工程标识与已打开工程冲突，请使用不同标识：' + kind + ' / ' + value['id'])
        for definition in records.get('tree_definition', []):
            xml=definition.get('xml')
            if not isinstance(xml, str) or not isinstance(definition.get('manifest'), dict):
                fail('$.profile', 'invalid_definition', '工程中的行为树定义不完整')
            if hashlib.sha256(xml.encode()).hexdigest()!=definition.get('xml_sha256'):
                fail('$.profile','definition_checksum_mismatch','工程中的行为树内容与摘要不一致')
        for asset in records.get('asset', []):
            digest = asset.get('sha256')
            if not isinstance(digest, str) or not re.fullmatch(r'[0-9a-f]{64}', digest):
                fail('$.profile', 'invalid_asset', '工程中的资产摘要缺失或无效')
        for definition in records.get('tree_definition', []):
            xml = definition['xml']
            directory=self.store.root/'plans'/definition['id'];directory.mkdir(parents=True,exist_ok=True)
            # Published plans are immutable and may still be referenced by a historical run
            plan = directory / 'task.xml'
            manifest = directory / 'task.task.json'
            if plan.exists() and plan.read_bytes() != xml.encode('utf-8'):
                fail('$.profile', 'definition_checksum_mismatch', '本机已有同一编号的不同版本行为树')
            if manifest.exists():
                try:
                    same = json.loads(manifest.read_bytes()) == definition['manifest']
                except ValueError:
                    same = False
                if not same:
                    fail('$.profile', 'definition_checksum_mismatch', '本机行为树任务清单与工程不一致')
            if not plan.exists():
                with plan.open('xb') as stream:
                    stream.write(xml.encode('utf-8'))
                plan.chmod(0o400)
            if not manifest.exists():
                atomic_json(manifest, definition['manifest'])
                manifest.chmod(0o400)
            definition['task_ref'] = str(plan)
            atomic_json(directory/'definition.json',definition)
        rows=[(kind,v['id'],encoded(v)) for kind,values in records.items() for v in values]
        with self.store.db:
            for kind in PROJECT_KINDS:
                for value in self.store.list(kind):
                    if self._owned(kind, value, robot):
                        self.store.db.execute('DELETE FROM documents WHERE kind=? AND id=?', (kind, value['id']))
            self.store.db.executemany('INSERT OR REPLACE INTO documents VALUES (?,?,?)', rows)
            self.store.db.execute('INSERT OR REPLACE INTO documents VALUES (?,?,?)', (
                'robot_profile', robot, json.dumps({'id': robot, 'path': str(root), 'digest': hashlib.sha256(raw).hexdigest()})))
        for asset in records.get('asset', []):
            source = root / 'assets' / (asset['sha256'] + '.json')
            if source.is_file() and hashlib.sha256(source.read_bytes()).hexdigest() == asset['sha256']:
                target = self.store.root / 'assets' / source.name
                target.parent.mkdir(exist_ok=True)
                target.write_bytes(source.read_bytes())
        return {**self.store.get('robot_system', robot), 'storage_path': str(root)}

    def dependencies(self, robot):
        from .profile_references import dependency_report
        return {'storage_path':str(self.path(robot) or ''), 'references':dependency_report(self.records(robot))}

    def update_references(self, robot, mapping=None, collect=None):
        from .profile_references import relocate, dependency_report
        from .configuration import encoded
        root=self.path(robot)
        if not root:fail('$.profile','profile_required','此机器人尚未关联工程目录')
        documents={kind:[copy.deepcopy(v) for v in self.store.list(kind) if self._owned(kind,v,robot)] for kind in PROJECT_KINDS}
        mapping=copy.deepcopy(mapping) if mapping is not None else {}
        if not isinstance(mapping,dict) or any(not isinstance(a,str) or not isinstance(b,str) or not Path(a).is_absolute() or not Path(b).is_absolute() for a,b in mapping.items()):
            fail('$.mapping','invalid_paths','重定位需要旧路径和新路径的绝对路径映射')
        if any(not Path(value).exists() for value in mapping.values()):fail('$.mapping','missing_path','重定位目标不存在')
        report={v['path']:v for v in dependency_report(documents)}
        if collect is not None and (not isinstance(collect,list) or len(collect)>128 or any(not isinstance(v,str) for v in collect)):
            fail('$.collect','invalid_files','请选择有效的工程资源文件列表')
        files=[]
        total=0
        for source in collect or []:
            item=report.get(source)
            if not item or not item['packable'] or not item['file']:fail('$.collect','not_packable','只能收集已声明的参数或数据文件')
            path=Path(source)
            if path.stat().st_size>16*1024*1024:fail('$.collect','resource_too_large','单个工程资源不能超过 16 MiB')
            content=path.read_bytes();destination=root/'assets'/'resources'/(hashlib.sha256(content).hexdigest()+path.suffix)
            total+=len(content)
            if total>64*1024*1024:fail('$.collect','resources_too_large','一次收集的工程资源不能超过 64 MiB')
            files.append((destination,content))
            mapping[source]=str(destination)
        for destination,content in files:
            destination.parent.mkdir(parents=True,exist_ok=True)
            if not destination.exists():destination.write_bytes(content)
        updated=relocate(documents,mapping)
        previous=[(kind,v['id'],encoded(v)) for kind,rows in documents.items() for v in rows]
        with self.store.db:
            self.store.db.executemany('INSERT OR REPLACE INTO documents VALUES (?,?,?)',[(kind,v['id'],encoded(v)) for kind,rows in updated.items() for v in rows])
        try:self.flush(robot)
        except BaseException:
            with self.store.db:self.store.db.executemany('INSERT OR REPLACE INTO documents VALUES (?,?,?)',previous)
            raise
        return self.dependencies(robot)

    def restore(self):
        errors = []
        for entry in self.entries():
            try:
                self.open(entry['path'])
            except (ContractValidationError, OSError) as error:
                reason = str(error)
                self.store.put('robot_profile', entry['id'], {**entry, 'error': reason})
                errors.append({'id': entry['id'], 'path': entry['path'], 'reason': reason})
        failed = {error['id'] for error in errors}
        for selection in self.store.list('robot_selection'):
            if selection.get('system_id') in failed:
                self.store.delete('robot_selection', selection['id'])
        return errors
