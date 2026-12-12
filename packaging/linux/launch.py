#!/usr/bin/python3.10 -ISB
"""安装版与 AppImage 共用入口，程序目录可只读，项目路径相对调用者解析"""

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
NAME = "ATIL Robot Studio"


def state_directory():
    home = Path(os.environ.get("XDG_STATE_HOME", ""))
    if not home.is_absolute():
        home = Path.home() / ".local/state"
    return home / "atil-robot-studio"


def main():
    os.umask(0o077)
    sys.path[:0] = [str(ROOT / "src"), str(ROOT / "vendor")]
    # Agent 由前台管理器重新启动，沿用 -I -S -B，ROS 工作进程仍使用工程环境
    if sys.argv[1:3] == ["agent", "serve"]:
        from agro_runtime.cli import main as cli
        return cli()

    parser = argparse.ArgumentParser(prog="atil-robot-studio", description=NAME)
    parser.add_argument("--version", action="version", version=f"{NAME} {(ROOT / 'VERSION').read_text().strip()}")
    parser.add_argument("--endpoint", default="http://127.0.0.1:8765", help="本机 Agent 地址")
    parser.add_argument("--state-dir", type=Path, default=state_directory(), help="用户状态目录")
    parser.add_argument("--profile", type=Path, help="打开已有机器人工程目录")
    parser.add_argument("--no-window", action="store_true", help="仅运行前台 Agent")
    parser.set_defaults(config=ROOT / "config/system.yaml", task_engine=ROOT / "agro-bt",
                        ui_dir=ROOT / "gui", desktop_dir=ROOT / "desktop", session_file=None)
    args = parser.parse_args()

    from agro_runtime.errors import ContractValidationError
    from agro_runtime.gui import open_gui
    try:
        result = open_gui(args, agent_command=[sys.executable, "-ISB", str(ROOT / "launch.py")])
        print(json.dumps(result))
        if result["valid"]:
            return 0
        message = "桌面启动失败，请在终端启动工作台查看日志"
    except ContractValidationError as error:
        message = "\n".join(issue.reason for issue in error.issues)
    except OSError as error:
        message = str(error)
    print(message, file=sys.stderr)
    if not args.no_window and not sys.stderr.isatty() and Path("/usr/bin/zenity").is_file():
        subprocess.run(["/usr/bin/zenity", "--error", "--no-markup", "--title", NAME, "--text", message])
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
