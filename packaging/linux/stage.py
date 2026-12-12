"""从干净源码构建一次，生成两个格式共用的只读程序目录"""

import json
import os
import re
import shlex
import shutil
import subprocess
import sys
from importlib.metadata import distributions
from xml.etree import ElementTree
from pathlib import Path

from notices import collect

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
NAME = "atil-robot-studio"


def snapshot(source):
    # 不带入 .env、用户状态、已有 node_modules、venv 和上次 Vite 输出
    inputs = [
        "install.sh", "scripts/local-paths.sh", "LICENSE", "pyproject.toml",
        "src/agro_runtime/*.py", "config/system.yaml",
        "gui/package.json", "gui/package-lock.json", "gui/tsconfig.json", "gui/index.html", "gui/vite.config.ts",
        "gui/THIRD_PARTY_NOTICES.md", "gui/desktop/*.cjs", "gui/src/**/*.ts", "gui/src/**/*.tsx",
        "gui/src/**/*.css", "gui/public/brand/*.png", "gui/public/fonts/*.woff2", "gui/public/fonts/OFL.txt",
        "task_engine/CMakeLists.txt", "task_engine/include/**/*.hpp", "task_engine/src/*.cpp",
    ]
    for pattern in inputs:
        for path in ROOT.glob(pattern):
            if path.is_symlink():
                raise ValueError(f"发行源文件不能为符号链接 {path}")
            if path.is_file():
                target = source / path.relative_to(ROOT)
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(path, target)


def build(source, bt):
    env = os.environ.copy()
    for key in ("PYTHONHOME", "PYTHONPATH", "AGRO_INSTALL_DIR", "AGRO_GUI_DIST", "AGRO_PYTHON",
                "VIRTUAL_ENV", "NODE_OPTIONS", "ELECTRON_RUN_AS_NODE"):
        env.pop(key, None)
    maps = [f"-ffile-prefix-map={source.parent}=."]
    if bt:
        maps.append(f"-ffile-prefix-map={bt}=BehaviorTree.CPP")
    flags = shlex.join(maps)
    env.update(PIP_CONSTRAINT=str(HERE / "constraints.txt"), CMAKE_BUILD_TYPE="Release",
               CXXFLAGS=flags, CFLAGS=flags, PYTHONNOUSERSITE="1")
    command = ["./install.sh"]
    if bt:
        command.extend(["--bt-source", bt])
    subprocess.run(command, cwd=source, env=env, check=True)
    subprocess.run([".install/venv/bin/python", "-m", "pip", "check"], cwd=source, env=env, check=True)


def copy_dependencies(site, vendor):
    # 仅按本次安装的 wheel 清单收集，排除 editable 安装信息、脚本和构建工具
    for dist in distributions(path=[str(site)]):
        if dist.name.lower() in {"agro-runtime", "setuptools", "pip", "wheel"}:
            continue
        for item in dist.files:
            if item.is_absolute() or ".." in item.parts or "__pycache__" in item.parts:
                continue
            path = site / item
            if path.is_symlink() or not path.resolve().is_relative_to(site) or path.suffix == ".pth":
                raise ValueError(f"无效的依赖文件 {item}")
            (vendor / item).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(path, vendor / item)


def stage(work, bt):
    if bt and ElementTree.parse(Path(bt) / "package.xml").findtext("version") != "4.7.0":
        raise ValueError("需要 BehaviorTree.CPP 4.7.0")
    source = work / "source"
    snapshot(source)
    gui = source / "gui"
    version = json.loads((gui / "package.json").read_text())["version"]
    lock = json.loads((gui / "package-lock.json").read_text())
    if not re.fullmatch(r"\d+\.\d+\.\d+", version) or lock["version"] != version or lock["packages"][""]["version"] != version:
        raise ValueError("GUI 版本号不一致")
    build(source, bt)
    install = source / ".install"
    site = install / "venv/lib/python3.10/site-packages"
    if not (site / f"agro_runtime-{version}.dist-info").is_dir():
        raise ValueError("Agent 与 GUI 版本号不一致")

    appdir = work / "AppDir"
    usr = appdir / "usr"
    app = usr / "lib" / NAME
    app.mkdir(parents=True)
    (app / "VERSION").write_text(version + "\n")
    shutil.copy2(HERE / "launch.py", app)
    shutil.copy2(source / "LICENSE", app)
    shutil.copytree(source / "config", app / "config")
    shutil.copytree(source / "src/agro_runtime", app / "src/agro_runtime", ignore=shutil.ignore_patterns("__pycache__"))
    for component in ("desktop", "gui"):
        shutil.copytree(install / component, app / component)
    shutil.copy2(install / "task-engine/agro-bt", app)
    subprocess.run(["strip", "--strip-unneeded", app / "agro-bt"], check=True)
    copy_dependencies(site, app / "vendor")
    bt_source = Path(bt) if bt else install / "task-engine/_deps/behaviortree_cpp-src"
    collect(app / "licenses", app / "vendor", bt_source, gui)

    (usr / "bin").mkdir()
    (usr / "bin" / NAME).symlink_to(f"../lib/{NAME}/launch.py")
    desktop = usr / f"share/applications/{NAME}.desktop"
    desktop.parent.mkdir(parents=True)
    shutil.copy2(HERE / desktop.name, desktop)
    subprocess.run(["desktop-file-validate", desktop], check=True)
    icon = usr / f"share/icons/hicolor/512x512/apps/{NAME}.png"
    icon.parent.mkdir(parents=True)
    subprocess.run(["convert", app / "desktop/brand/association.png", "-resize", "512x512", icon], check=True)
    for name, target in [("AppRun", usr / "bin" / NAME), (desktop.name, desktop),
                         (icon.name, icon), (".DirIcon", icon)]:
        (appdir / name).symlink_to(target.relative_to(appdir))

    # 临时构建目录可能在私有 umask 下生成，安装后所有普通用户都需可读
    appdir.chmod(0o755)
    for path in appdir.rglob("*"):
        if not path.is_symlink():
            path.chmod(0o755 if path.is_dir() or path.stat().st_mode & 0o100 else 0o644)
    control = work / "deb/DEBIAN/control"
    control.parent.mkdir(parents=True)
    control.parent.chmod(0o755)
    size = int(subprocess.check_output(["du", "-sk", usr]).split()[0])
    control.write_text(f"""Package: {NAME}
Version: {version}
Section: science
Priority: optional
Architecture: amd64
Maintainer: AgroTech Innovation Lab <kaerei86@gmail.com>
Homepage: https://github.com/AgroTech-SCAU/AT-System-Integration
Installed-Size: {size}
Depends: python3.10, libcurl4, libstdc++6, libgtk-3-0, libnss3, libgbm1, libasound2, libxss1, libxtst6, libdrm2, libxkbcommon0, libxshmfence1, libatspi2.0-0, libcups2, ca-certificates
Recommends: zenity
Description: ATIL Robot Studio
 Desktop workbench for ROS 2 subsystem integration, task configuration,
 behavior trees and robot workflow execution.
""")


if __name__ == "__main__":
    stage(Path(sys.argv[1]), sys.argv[2])
