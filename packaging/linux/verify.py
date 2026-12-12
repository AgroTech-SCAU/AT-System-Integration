"""在临时用户目录验证自构建的两个包，不接触宿主安装、机器人和运行记录"""

import hashlib
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.error import URLError
from urllib.request import ProxyHandler, Request, build_opener

NAME = "atil-robot-studio"


def require(condition, reason):
    if not condition:
        raise RuntimeError(reason)


def manifest(usr):
    result = {}
    for path in sorted(usr.rglob("*")):
        relative = path.relative_to(usr)
        require(not {".install", ".git", "__pycache__", "node_modules", "session.token",
                     ".env", "state", "direct_url.json"}.intersection(relative.parts)
                and path.suffix not in (".db", ".pyc", ".log"), f"发现非发行文件 {relative}")
        if path.is_symlink():
            require(path.resolve(strict=True).is_relative_to(usr), f"链接越界 {relative}")
            result[relative] = path.readlink()
        elif path.is_file():
            digest = hashlib.sha256()
            with path.open("rb") as stream:
                for block in iter(lambda: stream.read(1024 * 1024), b""):
                    digest.update(block)
            result[relative] = (path.stat().st_mode & 0o7777, digest.digest())
    return result


def exercise(command, home, create):
    with socket.socket() as temporary:
        temporary.bind(("127.0.0.1", 0))
        endpoint = f"http://127.0.0.1:{temporary.getsockname()[1]}"
    state = home / "state" / NAME
    project = home / "测试 工程"
    token = state / "session.token"
    client = build_opener(ProxyHandler({}))
    env = dict(HOME=str(home), XDG_STATE_HOME=str(state.parent), PATH="/usr/bin:/bin",
               LANG="C.UTF-8", PYTHONHOME="/missing", PYTHONPATH="/missing")

    def request(route, body=None):
        headers = {"Content-Type": "application/json", "Authorization": "Bearer " + token.read_text().strip()}
        data = None if body is None else json.dumps(body).encode()
        with client.open(Request(endpoint + route, data=data, headers=headers), timeout=6) as response:
            return json.load(response)

    with subprocess.Popen([command, "--no-window", "--endpoint", endpoint], cwd=home, env=env) as process:
        try:
            deadline = time.monotonic() + 25
            while process.poll() is None and time.monotonic() < deadline:
                try:
                    if token.is_file() and request("/agent/identity")["state_directory"] == str(state):
                        break
                except URLError:
                    pass
                time.sleep(0.1)
            else:
                raise RuntimeError(f"{command} 启动失败")
            require(token.stat().st_mode & 0o077 == 0, "会话权限错误")
            with client.open(endpoint + "/ui/", timeout=5) as response:
                require(b"ATIL Robot Studio" in response.read(), "工作台首页不可用")
            nodes = request("/trees/models")
            require(not nodes.get("offline_only") and "Sequence" in nodes["nodes"], "行为树引擎不可用")
            if create:
                require(not request("/robot-systems")["systems"], "安装包意外包含机器人工程")
                request("/robot-systems", {"name": "巡检测试", "storage_path": str(project)})
            robots = request("/robot-systems")["systems"]
            require(len(robots) == 1 and robots[0]["storage_path"] == str(project)
                    and (project / "robot.json").is_file(), "用户工程未保留")
        finally:
            if process.poll() is None:
                process.terminate()
            require(process.wait(timeout=30) == 0, f"{command} 未正常退出")


def verify(deb, image, tmp):
    def field(key):
        return subprocess.check_output(["dpkg-deb", "-f", deb, key], text=True).strip()

    require(field("Package") == NAME and field("Architecture") == "amd64", "deb 包名或架构错误")
    subprocess.run(["dpkg-deb", "-x", deb, tmp / "deb"], check=True)
    offset = subprocess.check_output([image, "--appimage-offset"], text=True).strip()
    subprocess.run(["unsquashfs", "-quiet", "-no-progress", "-processors", "2",
                    "-o", offset, "-d", tmp / "image", image], check=True)
    usr = tmp / "deb/usr"
    files = manifest(usr)
    require(files == manifest(tmp / "image/usr"), "两个包的文件或权限不一致")
    app = usr / "lib" / NAME
    for path in ("LICENSE", "licenses/THIRD_PARTY_NOTICES.md", "licenses/BehaviorTree.CPP/LICENSE",
                 "desktop/runtime/LICENSE", "desktop/runtime/LICENSES.chromium.html",
                 "desktop/main.cjs", "desktop/preload.cjs", "gui/fonts/OFL.txt",
                 "gui/fonts/maple-mono-cn-italic.woff2", "gui/index.html"):
        require((app / path).stat().st_size, f"发行资源为空 {path}")
    electron = app / "desktop/runtime/electron"
    require(os.access(electron, os.X_OK), "Electron 缺失")
    for binary in (electron, app / "agro-bt"):
        libs = subprocess.check_output(["ldd", binary], env={"PATH": "/usr/bin:/bin", "LC_ALL": "C"}, text=True)
        require("not found" not in libs, f"缺少动态库 {binary.name}")
    for path in (".DirIcon", f"{NAME}.desktop", "AppRun"):
        require((tmp / "image" / path).resolve(strict=True).is_relative_to(tmp / "image"), "AppDir 链接越界")
    for command in ([usr / "bin" / NAME], [image, "--appimage-extract-and-run"]):
        version = subprocess.check_output([*command, "--version"], text=True, timeout=45,
                                          env=dict(os.environ, TMPDIR=str(tmp))).strip()
        require(version == "ATIL Robot Studio " + field("Version"), "软件版本不一致")
    home = tmp / "隔离 用户"
    home.mkdir()
    exercise(usr / "bin" / NAME, home, True)
    exercise(tmp / "image/AppRun", home, False)
    require(files == manifest(usr) == manifest(tmp / "image/usr"), "运行时写入了程序目录")
    print("已验证双包内容、启动入口、Agent、行为树节点和跨包工程保留")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="atil-verify-") as directory:
        verify(Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve(), Path(directory))
