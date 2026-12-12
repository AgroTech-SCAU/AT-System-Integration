"""收集发行包实际使用的依赖许可，Electron 和 Chromium 许可随运行时保留"""

import json
import shutil
from pathlib import Path


def _copy(source: Path, target: Path) -> None:
    if source.is_symlink() or not source.is_file() or not source.read_bytes().strip():
        raise ValueError(f"许可文件缺失或无效，无法打包 {source}")
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, target)


def _licenses(package: Path, target: Path) -> None:
    files = [file for file in package.iterdir() if file.is_file()
             and file.name.lower().startswith(("license", "notice", "copyright", "copying"))]
    # 新版 wheel 将许可文件放在 .dist-info/licenses 下，可包含子目录
    files.extend(file for file in (package / "licenses").rglob("*") if file.is_file())
    if not files:
        raise ValueError(f"未找到依赖许可 {package.name}")
    for file in files:
        _copy(file, target / file.relative_to(package))


def collect(destination: Path, site_packages: Path, bt_source: Path, gui: Path) -> None:
    """使用本次构建的 Python 依赖目录、行为树源码和 GUI 目录，不扫描宿主环境"""
    local = Path(__file__).with_name("licenses")
    _copy(gui / "THIRD_PARTY_NOTICES.md", destination / "THIRD_PARTY_NOTICES.md")
    _copy(gui / "public/fonts/OFL.txt", destination / "fonts/OFL.txt")
    _copy(local / "lucide.txt", destination / "lucide.txt")

    lock = json.loads((gui / "package-lock.json").read_text(encoding="utf-8"))
    for path, info in lock["packages"].items():
        if path and not info.get("dev"):
            module = Path(path).relative_to("node_modules")
            if ".." in module.parts:
                raise ValueError(f"依赖目录无效 {path}")
            _licenses(gui / path, destination / "npm" / module)

    excluded = {"agro_runtime", "pip", "setuptools", "wheel"}
    metadata = [p for p in site_packages.glob("*.dist-info")
                if p.name.split("-", 1)[0].lower() not in excluded]
    if not metadata:
        raise ValueError("缺少 Python 运行依赖的许可元数据")
    for info in metadata:
        _licenses(info, destination / "python" / info.stem)

    # task_engine 禁用了 Groot、SQLite 日志，仅附带已编入的第三方组件
    engine = destination / "BehaviorTree.CPP"
    for path in ("LICENSE", "3rdparty/lexy/LICENSE", "3rdparty/minicoro/LICENSE",
                 "3rdparty/minitrace/LICENSE", "3rdparty/tinyxml2/LICENSE.txt",
                 "3rdparty/wildcards/LICENSE_1_0.txt"):
        _copy(bt_source / path, engine / path)
    _copy(local / "behaviortree-contrib.txt", engine / "behaviortree-contrib.txt")
    _copy(Path("/usr/share/common-licenses/Apache-2.0"), engine / "Apache-2.0")
