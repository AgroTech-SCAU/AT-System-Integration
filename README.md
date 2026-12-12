# AT-System-Integration

独立的 ROS 2 系统集成软件，用于接入子系统、创建可复用任务，再用层级状态机和行为树组织工作流，适合熟悉 ROS 2 的机器人开发者

机器人名称、接口、启动配置、计算扩展与业务流程由外部机器人工程提供；本软件不内置具体机器人或作业策略

你可以离线读取接口、填写任务参数和编排流程；运行时由工作台准备所需环境、启动模块并执行工作流，重试、并行和多步骤子流程可用行为树组合

## 版本与授权

当前版本为 `v0.2.0`，项目采用 [GNU General Public License Version 3](LICENSE)，原文日期为 29 June 2007；GUI 引用来源与第三方授权保留在 [THIRD_PARTY_NOTICES.md](gui/THIRD_PARTY_NOTICES.md)

## 安装与启动

Ubuntu 22.04 x86_64 桌面用户可从 [Releases](https://github.com/AgroTech-SCAU/AT-System-Integration/releases) 选择带安装包的版本，日常使用推荐 deb，临时试用可直接运行 AppImage，两种方式均无需安装 Node.js 或编译行为树引擎

安装 deb 后从应用菜单打开 **ATIL Robot Studio**，也可在终端启动

```bash
sudo apt install ./atil-robot-studio_0.2.0_amd64.deb
atil-robot-studio
```

使用 AppImage 时执行

```bash
chmod +x ATIL-Robot-Studio-0.2.0-x86_64.AppImage
./ATIL-Robot-Studio-0.2.0-x86_64.AppImage
```

两个包共用用户数据，机器人项目所需的 ROS 2 环境由对应工作区提供，详见 [Linux 发行版安装、升级与构建](docs/linux-release.md)

### 从源码安装

当前验证环境为 Ubuntu 22.04 图形桌面；安装需要 Python 3.10 或以上、Node.js 22.x（至少 22.12）或 24 及以上版本、npm、CMake 3.16.3 或以上和 C++17 编译环境

先安装 Ubuntu 22.04 的系统依赖

```bash
sudo apt update
sudo apt install python3 python3-venv build-essential cmake pkg-config \
  libcurl4-openssl-dev ca-certificates \
  libgtk-3-0 libnss3 libgbm1 libasound2 libxss1 libxtst6
```

Node.js 与 npm 按 [Node.js 官方下载页](https://nodejs.org/en/download) 的 Linux 安装步骤准备，可选择 22.x（至少 22.12）或 24.x；Ubuntu 22.04 默认软件源中的 Node.js 版本不满足本项目要求，安装后在新终端核对版本

```bash
python3 --version
node --version
npm --version
cmake --version
```

桌面窗口需要可用的图形会话；在其他 Ubuntu 版本上准备依赖时，使用该版本对应的包名，例如 Ubuntu 24.04 的 GTK 与音频库为 `libgtk-3-0t64`、`libasound2t64`

进入本仓库目录，依次执行

```bash
./install.sh
./launch.sh
```

已有机器人工程时，可以直接打开它的目录

```bash
./launch.sh --profile /absolute/path/to/robot-profile
```

打开工程用于恢复已保存的配置；准备好配置后，在运行台确认设备环境并开始运行，工作台才会准备子系统和工作流

若移动了软件仓库，启动时提示安装目录不匹配，在新位置重新执行 `./install.sh`

安装脚本会重新创建路径不匹配的 task-engine 构建目录；安装目录下保存运行记录与配置的 `state/` 保留，机器人工程仍保存在原工程目录

默认安装位置为仓库内 `.install/`；需要自定义位置时，安装、启动和以后重装均传入相同的 `AGRO_INSTALL_DIR`，该变量不会自动保存，也不会迁移已有运行记录或配置

```bash
AGRO_INSTALL_DIR=/absolute/path/to/atil-install ./install.sh
AGRO_INSTALL_DIR=/absolute/path/to/atil-install ./launch.sh
```

首次安装需要下载 Python 与 npm 依赖、Electron 运行时和 BehaviorTree.CPP 源码；已准备 BehaviorTree.CPP 4.7.0 源码时，可通过 `./install.sh --bt-source /absolute/path/to/BehaviorTree.CPP` 使用本地源码，其余依赖仍需可访问的下载源或缓存

## 先认识四个对象

| 对象 | 你在这里保存什么 |
| --- | --- |
| 机器人工程 | 机器人的子系统配置、任务、状态机、行为树和工程资源 |
| 子系统 ROS2 工作区 | 机械臂、视觉等子系统的接口定义，以及运行环境和启动来源 |
| 任务 | 一次业务调用的参数、输入输出、完成条件和停止方式 |
| 工作流 | 任务的执行顺序、状态转换和数据传递，主流程使用层级状态机，组合行为可使用行为树 |

机器人工程与软件仓库分开存储，工程目录包含 `robot.json` 和 `assets/`；子系统源码保留在各自工作区中

## 完成第一次集成

1. **创建或打开工程** — 点击顶部机器人选择器，新建机器人并选一个空目录；已有工程选择包含 `robot.json` 的目录
2. **接入子系统** — 在「机器人接入 → 子系统 ROS2 工作区」添加源码工作区、安装目录或接口文件，查看接口定义、运行环境和启动来源摘要，再展开需要补充的配置
3. **创建任务并编排** — 从已解析的通信接口创建任务，或在任务库手动新建；填写参数与输入输出，保存后在状态编排中设置初始状态、绑定行为并连接转换
4. **检查并运行** — 保存流程并点击「校验」，在诊断区域处理问题；进入运行台选择工作流，按运行准备中的缺项完成配置，再确认设备环境并开始运行

运行台会按需检查并加载子系统环境，再按依赖启动所需模块；各子系统使用独立进程中的环境，需要指定 setup 或 Python 时在对应工作区配置

启动来源支持节点、组件、普通程序和已有 launch，也可为任务选择使用外部已启动接口；详细步骤见 [工作台使用指南](docs/interactive-guide.md)

## 配置时最常用的几个概念

**接口类型与通信名称** 分别决定消息结构和调用位置，例如 `robot_interfaces/action/MoveArm` 描述参数与结果，`/arm/move` 是实际 Action 名称；名称可从源码与启动配置离线扫描，动态名称需补充配置，在线接口查看用于核对实际运行情况

**消息字段与业务含义** 根据接口定义生成参数表单，字段注释、常量和补充元数据帮助解释含义；`command_type` 等自定义字段的取值按子系统作者的定义填写

**任务输入输出与流程变量** 用于连接上下游任务，映射时核对类型、单位、坐标系和时间信息；数据路径说明可查看字段与变量的对应关系，行为树需声明根树输出端口并映射到黑板，成功后导出给外部流程

**初始子状态** 决定进入父状态后先执行哪个子状态，每个父状态独立指定；同级列表排序用于展示，初始选择保留原设置

状态的「进入时」「状态期间」「离开时」可以分别绑定任务或行为树，持续行为结束后产生成功或失败事件；普通状态可等待事件，结束整个流程时使用成功终态或失败终态

## 完成与停止

| 任务方式 | 什么时候完成，如何停止 |
| --- | --- |
| 发布一次话题消息 | 发送后完成，设备动作的完成情况需另有反馈确认 |
| 持续发布话题消息 | 持续运行，退出状态或取消时停止发布，并按配置发送停止消息 |
| 等待话题消息 | 收到满足条件的消息后完成，超过等待时限则超时 |
| Service | 收到响应并检查业务条件；声明为只读的服务可取消本地等待，设备操作需要配置停止核对 |
| Action | 等待最终结果并检查业务条件，取消时核对终态和配置的停止反馈 |

Service 与 Action 的停止核对服务应在确认设备或业务操作结束后返回成功；工作台据此确认停止并释放对应资源

遇到结果未知或停止待确认，在运行台核对设备状态；跨会话恢复还需核对旧执行进程，完成确认后再继续操作

设备和控制器负责急停、通信失联保护及实时控制，工作台负责模块、任务、数据与流程的组织和运行观察

## 保存与迁移

移动机器人工程时保留整个目录，在目标位置重新打开；通过机器人管理中的「工程依赖与资源」修正外部路径，并准备目标主机上的子系统依赖

`.agrobot.json` 用于旧工程导入和配置交换，入口位于「导入旧工程文件」；导入后核对行为树引用，日常使用直接打开工程目录

## 按需要继续阅读

| 你要做什么 | 文档 |
| --- | --- |
| 按页面接入、编排和运行机器人 | [工作台使用指南](docs/interactive-guide.md) |
| 了解桌面界面与开发入口 | [GUI 说明](gui/README.md) |
| 了解软件各层与子系统的关系 | [系统架构](docs/architecture.md) |
| 理解状态生命周期和任务间数据连接 | [任务与数据](docs/task-architecture.md) |
| 扩展或直接使用行为树执行器 | [行为树执行器](task_engine/README.md) |
| 接入能力适配器或使用管理接口 | [接口契约](contracts/README.md) |

## 工程目录

| 路径 | 内容 |
| --- | --- |
| gui/ | 桌面界面 |
| src/agro_runtime/ | 工程管理、流程编排、通信与运行服务 |
| adapters/ | 通用执行适配器 |
| task_engine/ | 行为树执行引擎 |
| docs/ | 使用与设计资料 |
