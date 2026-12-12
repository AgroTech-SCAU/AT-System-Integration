"""Offline module inventory without importing or executing workspace Python."""
import ast
import configparser
import os
import re
from pathlib import Path
from xml.etree import ElementTree as ET


def _installed_entry(path, declared):
    if not path.is_file() or not os.access(path, os.X_OK):
        return False
    if re.search(r'\.(?:so(?:\.\d+)*|dylib|dll|pyc|pyo)$', path.name):
        return False
    if declared or path.suffix != '.py':
        return True
    # With --symlink-install an executable source helper can also appear
    # under lib/<package>. Ignore import-only Python modules.
    try:
        if path.stat().st_size > 1048576:
            return False
        tree = ast.parse(path.read_bytes())
    except (OSError, SyntaxError, ValueError, RecursionError):
        return False
    return any(isinstance(node, (ast.If, ast.For, ast.While, ast.With, ast.Try, ast.Raise))
               or isinstance(node, ast.Expr) and isinstance(node.value, ast.Call)
               for node in tree.body)


def scan_modules(directory):
    root = Path(directory)
    found, warnings = {}, []
    if not root.is_dir():
        return {'modules': [], 'warnings': ['工作区目录不可用']}
    paths = []
    installed = (root / 'local_setup.bash').is_file() or (root / 'share/ament_index').is_dir()
    for base, dirs, files in os.walk(root):
        if 'COLCON_IGNORE' in files and not (installed and Path(base) == root):
            dirs.clear()
            continue
        dirs[:] = sorted(v for v in dirs if not v.startswith('.') and
                         v not in {'build', 'log', 'venv', 'node_modules', '__pycache__', 'test', 'tests'})
        if len(paths) > 30000:
            warnings.append('目录过大，请缩小扫描范围'); break
        paths.extend(Path(base) / v for v in files if v in ('package.xml','CMakeLists.txt','setup.py','setup.cfg') or v.endswith(('.launch.py','.launch.xml','.launch.yaml')))
    packages = {}
    for path in paths:
        if path.name == 'package.xml':
            try:
                name = ET.parse(path).getroot().findtext('name')
                if name and re.fullmatch(r'[a-z][a-z0-9_]*', name): packages[path.parent] = name
            except (ET.ParseError, OSError): warnings.append('无法读取 ' + str(path))
    def add(package, executable, kind, path, **extras):
        if not re.fullmatch(r'[\w.\-/]+', executable): return
        found[(package, executable, kind)] = {'package': package, 'executable': executable, 'kind': kind, 'source': str(path), **extras}
    for path in paths:
        package_root = next((p for p in sorted(packages, key=lambda p:len(p.parts), reverse=True) if path.is_relative_to(p)), None)
        if package_root is None: continue
        package = packages[package_root]
        try:
            content = path.read_text()
            if path.name.endswith(('.launch.py','.launch.xml','.launch.yaml')):
                add(package, path.name, 'launch', path)
            elif path.name == 'setup.py':
                for node in ast.walk(ast.parse(content)):
                    if isinstance(node, ast.Constant) and isinstance(node.value, str):
                        match = re.fullmatch(r'\s*([\w.-]+)\s*=\s*([\w.]+):([\w.]+)\s*', node.value)
                        if match: add(package, match[1], 'node', path)
            elif path.name == 'setup.cfg':
                config = configparser.ConfigParser(); config.read_string(content)
                for line in config.get('options.entry_points', 'console_scripts', fallback='').splitlines():
                    if '=' in line: add(package, line.split('=',1)[0].strip(), 'node', path)
            elif path.name == 'CMakeLists.txt':
                for executable in re.findall(r'add_executable\s*\(\s*([\w.-]+)', content):
                    add(package, executable, 'node', path)
                for body in re.findall(r'install\s*\(\s*PROGRAMS\s+(.+?)\s+DESTINATION', content, re.S):
                    for name in body.split():
                        if '$' not in name: add(package, Path(name).name, 'node', path)
                for plugin in re.findall(r'rclcpp_components_register_nodes\s*\([^\)]*?"([\w:]+)"', content, re.S):
                    found[(package,plugin,'component')]={'package':package,'executable':'','kind':'component','plugin':plugin,'source':str(path)}
        except (OSError, ValueError, SyntaxError, configparser.Error):
            warnings.append('无法静态识别 ' + str(path))
    # Installed executables are authoritative when available
    for directory in [root/'install', root]:
        for package in set(packages.values()):
            for lib in (directory/'lib'/package, directory/package/'lib'/package):
                if lib.is_dir():
                    for path in lib.iterdir():
                        if _installed_entry(path, (package, path.name, 'node') in found):
                            add(package, path.name, 'node', path, installed=True)
    return {'modules': sorted(found.values(), key=lambda v:(v['package'],v['kind'],v['executable'])), 'warnings': warnings}
