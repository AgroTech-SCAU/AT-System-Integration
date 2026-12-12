"""Read a flow's image evidence from its own profile, without accepting file paths from the UI."""
import base64
from contextlib import ExitStack, contextmanager
import hashlib
import math
import os
from pathlib import Path
import re
import stat

import yaml

from .errors import ContractValidationError, fail

_FIELD = re.compile(r'[A-Za-z_][A-Za-z_0-9]{0,63}')
_FIELDS = {'groups', 'items', 'image'}
_MAX_IMAGE = 8 * 1024 * 1024
_FORMATS = {b'\x89PNG\r\n\x1a\n': 'png', b'\xff\xd8\xff': 'jpeg'}


def validate_artifacts(spec):
    def mapping(key, paths=False):
        entries = spec.get(key, {})
        return isinstance(entries, dict) and len(entries) <= 64 and all(
            isinstance(k, str) and 0 < len(k) <= 80 and isinstance(v, str) and 0 < len(v) <= 128
            and (not paths or all(_FIELD.fullmatch(part) for part in v.split('.')))
            for k, v in entries.items())

    if (not isinstance(spec, dict) or set(spec) - _FIELDS - {'labels', 'summary', 'metadata'}
            or any(not isinstance(spec.get(k), str) or not _FIELD.fullmatch(spec[k]) for k in _FIELDS)
            or not mapping('labels') or not mapping('summary', True) or not mapping('metadata', True)):
        fail('$.layout.runtime_view.artifacts', 'invalid_artifacts', '请检查附件分组、文件字段和展示映射')


class _ManifestLoader(yaml.SafeLoader):
    def compose_node(self, parent, index):
        if self.check_event(yaml.AliasEvent):
            raise ValueError('aliases')
        return super().compose_node(parent, index)


@contextmanager
def _open(root, relative, limit):
    # Resolve every component against a directory descriptor, never follow links
    path = Path(relative)
    if path.is_absolute() or not path.parts or '..' in path.parts or len(path.parts) > 12:
        raise ValueError('invalid path')
    with ExitStack() as stack:
        fd = os.open(root, os.O_DIRECTORY | os.O_NOFOLLOW)
        stack.callback(os.close, fd)
        for part in path.parts[:-1]:
            fd = os.open(part, os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd)
            stack.callback(os.close, fd)
        child = os.open(path.name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd)
        stack.callback(os.close, child)
        info = os.fstat(child)
        if not stat.S_ISREG(info.st_mode) or info.st_size > limit:
            raise ValueError('size or type')
        with os.fdopen(child, 'rb', closefd=False) as stream:
            yield stream


def _values(record, mapping):
    def valid(value):
        return (type(value) in (int, bool) or isinstance(value, float) and math.isfinite(value)
                or isinstance(value, str) and len(value) <= 512)

    result = {}
    for label, path in mapping.items():
        value = record
        for key in path.split('.'):
            value = value.get(key) if isinstance(value, dict) else None
        if valid(value) or isinstance(value, list) and len(value) <= 32 and all(map(valid, value)):
            result[label] = value
    return result


def _reference(operations):
    # Failed commands retain their response even when their ordinary outputs are empty
    run_ids = set()
    manifest_run = None
    for operation in operations:
        response = (operation.get('result') or {}).get('extensions', {}).get('response') or {}
        if not isinstance(response, dict) or not response.get('run_id'):
            continue
        run_id = response['run_id']
        run_ids.add(run_id if isinstance(run_id, str) else None)
        if response.get('manifest'):
            if (not isinstance(run_id, str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,128}', run_id)
                    or not isinstance(response['manifest'], str)
                    or Path(response['manifest']).parts[-2:] != (run_id, 'manifest.yaml')):
                raise ValueError('run mismatch')
            manifest_run = run_id
    if manifest_run and len(run_ids) != 1:
        raise ValueError('run mismatch')
    return manifest_run


def _rows(obj, key, limit):
    rows = obj.get(key)
    if not isinstance(rows, list) or len(rows) > limit or not all(isinstance(v, dict) for v in rows):
        raise ValueError('invalid rows')
    return rows


def _image(root, folder, name, read):
    if not isinstance(name, str) or not name or Path(name).is_absolute():
        return None
    try:
        with _open(root, folder / name, _MAX_IMAGE) as stream:
            header = stream.read(8)
            kind = next((fmt for magic, fmt in _FORMATS.items() if header.startswith(magic)), None)
            if not kind or not read:
                return kind
            data = header + stream.read(_MAX_IMAGE)
            if len(data) <= _MAX_IMAGE:
                return 'data:image/' + kind + ';base64,' + base64.b64encode(data).decode()
    except (ValueError, OSError):
        return None


def flow_artifacts(root, session, operations, item_id=None):
    spec = session['definition'].get('layout', {}).get('runtime_view', {}).get('artifacts')
    empty = {'groups': [], 'summary': {}}
    if not root or spec is None:
        if item_id is None:
            return empty
        fail('$.artifact', 'unknown_artifact', '当前工程没有可用附件')
    validate_artifacts(spec)
    try:
        run_id = _reference(operations)
        if run_id is None:
            if item_id is None:
                return empty
            raise ValueError('no manifest')
        folder = Path('records') / run_id
        with _open(root, folder / 'manifest.yaml', 512 * 1024) as stream:
            raw = stream.read(512 * 1024 + 1)
        if len(raw) > 512 * 1024:
            raise ValueError('size')
        doc = yaml.load(raw, Loader=_ManifestLoader)
        if not isinstance(doc, dict) or doc.get('run_id') != run_id:
            raise ValueError('manifest identity')
        labels = spec.get('labels', {})
        digest = hashlib.sha256(session['id'].encode() + raw).hexdigest()[:24]

        def label(row, key):
            value = str(row.get(key, ''))[:256]
            return labels.get(value, value)

        groups = []
        total = 0
        for i, group in enumerate(_rows(doc, spec['groups'], 64)):
            items = []
            for j, item in enumerate(_rows(group, spec['items'], 64)):
                total += 1
                if total > 512:
                    raise ValueError('too many files')
                identity = f'{digest}-{i}-{j}'
                if item_id and item_id != identity:
                    continue
                image = _image(root, folder, item.get(spec['image']), item_id is not None)
                if item_id is not None:
                    if not image:
                        fail('$.artifact', 'missing_artifact', '图片缺失、格式无效或超过 8 MiB')
                    return {'image': image}
                items.append({'id': identity, 'label': label(item, 'name'), 'status': label(item, 'status'),
                              'available': bool(image), 'image_declared': bool(item.get(spec['image'])),
                              'metadata': _values(item, spec.get('metadata', {}))})
            groups.append({'label': label(group, 'name'), 'status': label(group, 'status'),
                           'message': str(group.get('message', ''))[:512], 'items': items})
        if item_id is None:
            return {'groups': groups, 'summary': _values(doc, spec.get('summary', {}))}
    except ContractValidationError:
        raise
    except (OSError, ValueError, RecursionError, OverflowError, yaml.YAMLError):
        fail('$.artifacts', 'invalid_manifest', '无法核对本轮附件清单，请检查工程记录目录与轮次')
    fail('$.artifact', 'unknown_artifact', '附件不存在或清单已更新，请刷新本轮记录')
