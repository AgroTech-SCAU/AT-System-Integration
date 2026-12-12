# ATIL Robot Studio Linux 发行版

目标平台为 Ubuntu 22.04 x86_64 图形桌面，两个包均包含 Electron、工作台、Agent 的 Python 依赖和已编译的行为树引擎，使用系统的 `/usr/bin/python3.10` 和桌面动态库

## 选择安装方式

在下载目录执行 `sha256sum -c SHA256SUMS --ignore-missing`，确认下载的包显示 `OK`，再按 [安装与启动](../README.md#安装与启动) 选择一种方式

- deb 由 apt 管理系统依赖，安装后在应用菜单搜索 ATIL Robot Studio，终端命令为 `atil-robot-studio`
- AppImage 适合临时使用，若系统限制 FUSE 挂载，执行 `./ATIL-Robot-Studio-0.2.0-x86_64.AppImage --appimage-extract-and-run`
- 两种方式都支持 `--version`、`--help`、`--profile PATH`、`--endpoint URL`、`--state-dir PATH` 和 `--no-window`

默认地址为 `http://127.0.0.1:8765`，切换版本前先关闭工作台并确认 Agent 已退出，同一状态目录同时只运行一个实例

## 打开巡检案例

在 [Inspection-Robot](https://github.com/Kaede-Rei/Inspection-Robot) 仓库根目录执行以下命令，已有本地工程时保留原有修改，新建副本与模板处于同级目录以保留相对路径

```bash
test -e integration/at/local || cp -a integration/at/robot-profile integration/at/local
atil-robot-studio --profile "$PWD/integration/at/local"
```

使用 AppImage 时将第二行的命令名替换为 AppImage 的实际路径，也可在工作台中打开包含 `robot.json` 的工程目录

打开后可检查单站和双站巡检行为树，执行巡检仿真前还需按案例说明准备 ROS 2、MuJoCo 和机器人工作区

## 升级与卸载

两个包共用 `${XDG_STATE_HOME:-$HOME/.local/state}/atil-robot-studio` 中的最近工程、运行记录与窗口状态，机器人工程仍保存在用户选择的目录，源码版的 `.install/state` 单独存放，切换到发行版时重新打开原工程目录即可

升级前备份工程与状态目录，deb 用 `sudo apt install ./新版本文件名.deb` 升级，AppImage 直接替换文件，卸载时执行 `sudo apt remove atil-robot-studio` 或删除 AppImage，用户数据保留

从 v0.1.0 升级时检查已有任务的[成功条件与停止确认](interactive-guide.md#区分完成条件与停止确认)，Service 和 Action 默认检查顶层布尔字段 `success`，返回 `false` 会记录业务失败，停止请求被受理后仍需核对执行结果

## 从源码生成两个包

在 Ubuntu 22.04 x86_64 上准备 [源码安装依赖](../README.md#从源码安装)，再执行

```bash
sudo apt install curl squashfs-tools desktop-file-utils imagemagick dpkg binutils util-linux
./build_linux.sh
cd dist
sha256sum -c SHA256SUMS
```

可选 `./build_linux.sh --bt-source /path/to/BehaviorTree.CPP` 使用本地 4.7.0 源码，默认优先核对并复用已有的源码归档，否则由 CMake 下载，首次构建还需下载 Python、npm、Electron 及 AppImage 运行时

构建会在临时目录重新安装源码，按清单收集依赖和授权文件，两个包使用相同的程序目录，验证时分别解包比对文件与权限，在临时用户目录启动 Agent、检查工作台首页和行为树节点、跨包重新读取测试工程，全部通过后才更新 `dist/` 下的两个包和 `SHA256SUMS`

发行前在目标桌面验证安装、菜单启动、工程读写、关闭窗口和卸载，发布时将两个包与校验文件一起附到对应版本的 Release，保留对应源码，勿上传开发机的 `.install/` 或整个 `dist/` 缓存
