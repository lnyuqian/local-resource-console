# 本机资源管理器（Local Resource Console）

本机资源管理器是一个面向 Windows 10/11 的 Electron 桌面应用，用于把分散在本机的项目、资源目录和媒体素材收拢到一个可配置的界面中浏览与检索。应用可选地提供仅回环的 MCP / CLI 工具桥，让外部 Agent 或终端查询项目状态、启停项目，并按标签查找资源。

渲染层使用原生 TypeScript 与 CSS，不依赖前端框架。仓库只包含应用源码、通用分类词表与合成示例数据，不包含任何个人本机路径、真实素材、模型权重或凭据；界面中的示例工作流与占位图均为合成数据。

## 特性

- **四栏桌面界面**：项目列表、工作流/预设与设置、搜索筛选、资源瀑布流分区展示。
- **可配置的项目槽位**：9 个内置项目槽位只是可重命名、可隐藏的空槽位，不指向任何固定目录。通过「项目设置」填写启动路径、启动脚本、资源目录，或新增自定义项目与自定义资源。
- **通用脚本启动**：项目槽位可绑定 `.bat`、`.cmd`、`.ps1`、`.py`、`.exe` 启动脚本，不依赖任何特定私有运行时。`.py` 使用 `LRC_PYTHON`，默认回退到 PATH 中的 `python`。
- **资源扫描与浏览**：按项目配置的资源目录扫描真实文件，资源目录为空时显示空状态；支持分页、懒加载、放大预览和按标签筛选等交互。
- **本地索引与标签**：可选用 Python 嵌入 worker 为图片、视频、音频生成多维媒体标签；没有配置本地嵌入模型时，索引功能会明确提示未配置，不影响基础浏览。
- **MCP / CLI 接入**：应用内提供仅监听 `127.0.0.1` 的本地工具桥，每次启动生成随机令牌；`agent/lrc-agent.mjs` 是零第三方依赖的 MCP stdio server 与 CLI。
- **本机数据边界**：运行期配置、状态、日志、标签索引和桥信息写入 Electron `userData`（可用 `LRC_USER_DATA` 隔离）；仓库中不包含真实资源或用户数据。

## 界面概览

![本机资源管理器界面预览（合成示例数据）](docs/screenshot.png)

| 区域 | 主要内容 |
| --- | --- |
| 最左栏 | 项目列表与底部齿轮。内置槽位可重命名或隐藏，也可新增自定义项目和自定义资源。 |
| 第二栏 | 展示当前项目的工作流、提示词预设等视图。点击齿轮后，顶部出现「项目设置 / MCP-CLI」标签：前者用于编辑项目，后者管理 MCP、CLI、标签检索开关并复制配置。工作流目录的约定由用户设置的项目启动路径决定。 |
| 第三栏 | 搜索、文件夹、时间、标签等筛选入口，以及由索引生成的标签区。标签区只展示当前项目实际生成的结果。 |
| 第四栏 | 资源瀑布流/网格视图，支持分页与按需加载预览；无资源或资源目录未配置时显示空状态。 |

## 环境要求

- Windows 10/11（x64）
- Node.js 20+ 与 npm（开发、构建及 CLI/MCP 均需要）
- Python 3（可选，用于生成嵌入索引；如果项目的启动脚本是 `.py` 也需要）
- 本地嵌入模型目录（可选，通过 `LRC_EMBED_MODEL` 指定，仓库不附带模型）

不安装 Python、模型或任何特定本机运行时也可以启动应用并使用基础项目配置与资源浏览；只有使用嵌入索引或对应 `.py` 脚本时才需要准备相应环境。

## 安装与运行

```powershell
npm install
npm run dev
```

`npm run dev` 会启动 Vite 开发服务器（`127.0.0.1:4180`）与 Electron。生产构建、冒烟测试与安装包命令见下方[可用脚本](#可用脚本)。

## 首次配置

1. 启动应用后点击最左栏底部齿轮，确认第二栏顶部处于「项目设置」。
2. 选择一个内置空槽位，填写名称、**启动路径**、**启动脚本**、**资源目录**，不需要的槽位可以隐藏；也可以新增自定义项目或自定义资源。
3. 启动脚本按需填写 `.bat`、`.cmd`、`.ps1`、`.py` 或 `.exe` 文件。`.py` 脚本若不在 PATH 的 `python` 下运行，请先设置 `LRC_PYTHON`。应用不会猜测或自动启用任何未配置的私有启动器。
4. 资源目录为空或未配置时，右侧资源区显示空状态；填入包含真实文件的目录后即可扫描和浏览。工作流与预设视图依赖项目启动路径下的目录约定，路径由你设置。
5. 如需标签索引：在启动应用前设置 `LRC_EMBED_MODEL` 为本地模型目录，必要时设置 `LRC_PYTHON` 以及 `EMBED_INDEX_DEVICE`、`EMBED_INDEX_TAG_THRESHOLD` 等 worker 变量；随后在界面中对项目启动索引。未设置模型时界面会提示未配置。
6. 如需 Agent 接入：在齿轮面板切换到「MCP-CLI」，打开所需开关，再复制 MCP 配置或 CLI 命令。详见 [Agent 接入](docs/Agent接入.md)。

> 示例说明：仓库内的示例工作流与占位图均为合成数据，仅用于展示界面；首次运行不会加载任何个人真实项目、真实素材或真实工作流统计。

## 隐私与数据边界

- **仓库内容**：只提交源码、通用词表和合成示例；不包含真实本机资源、开发者本机路径、模型、凭据、日志或已生成的索引。
- **运行期数据**：应用自身的配置、项目状态、日志、标签定义与索引写入 Electron `userData`。Windows 安装版默认目录为 `%APPDATA%\本机资源管理器`，`npm run dev` 开发模式为 `%APPDATA%\本机资源管理器Dev`；可用 `LRC_USER_DATA` 指向隔离目录，让应用与 CLI/MCP 共用。常见运行期文件包括 `project-config.json`、`custom-resources.json`、`project-path-overrides.json`、`agent-config.json`、`agent-bridge.json`、`supervisor-state.json`、`logs/` 与 `embed/`。
- **本地工具桥**：只监听回环地址 `127.0.0.1` 的随机端口，每次启动生成 256-bit 随机令牌并写入 `<userData>\agent-bridge.json`。令牌不会出现在界面复制的 MCP/CLI 片段中。
- **工具权限**：MCP、CLI 与标签检索开关在桥入口校验；关闭后对应请求会被拒绝。标签查询只读取用户生成的项目索引，`project_control` 只操作应用中已经配置的项目。
- **路径披露**：`find_resources` 会把已确认存在、位于配置资源根内的文件绝对路径返回给已连接的客户端。只应向可信的 MCP 客户端或本机 CLI 开启接入。
- **不要提交**：`embed/`、`agent-bridge.json`、项目配置、日志、真实素材或 `data/workflow-tags*.json` 等工具生成物。`.gitignore` 已覆盖这些常见路径。

## 环境变量

在启动应用或 `agent/lrc-agent.mjs` 前设置；修改后需重新启动对应进程。带 `EMBED_INDEX_*` 前缀的变量由嵌入 worker 读取，设置后同样需要重启应用或其 worker。

### 应用与 Agent 接入

| 变量 | 作用 | 说明 |
| --- | --- | --- |
| `LRC_USER_DATA` | 覆盖 Electron `userData` 目录 | 应用与 `lrc-agent.mjs` 都读取；用于隔离配置、日志、索引与桥信息。开发模式与 `lrc-agent.mjs` 的默认目录名不同，两端应显式使用同一值。 |
| `LRC_DEV_URL` | 开发模式下 Electron 加载的页面地址 | 默认 `http://127.0.0.1:4180`，与 Vite 开发服务器一致。 |
| `LRC_PYTHON` | 指定 Python 解释器路径 | `.py` 启动脚本与嵌入索引使用；未设置时使用 PATH 中的 `python`。 |
| `LRC_EMBED_MODEL` | 本地嵌入模型目录 | 未设置时嵌入索引功能提示未配置；仓库不附带模型。 |
| `LRC_NODE_EXECUTABLE` | 生成 MCP/CLI 片段时使用的 Node 可执行文件 | 未设置或路径无效时回退使用应用可执行文件的兼容调用；只影响面板复制的命令。 |
| `LRC_APP_EXE` | `lrc-agent.mjs` 自动拉起应用时使用的可执行文件路径 | 用于安装位置非默认或开发环境。 |
| `LRC_APP_ARGS` | 自动拉起应用时附加的参数 | JSON 字符串数组，元素为传给应用的参数字符串；不设置则无附加参数。 |
| `LRC_APP_CWD` | 自动拉起应用时的工作目录 | 未设置时使用应用可执行文件所在目录。 |
| `LRC_NO_AUTOSTART` | 设为 `1` 时禁止 `lrc-agent.mjs` 自动拉起应用 | 设置后需先手动启动应用，否则工具会提示未连接本地桥。 |

### 嵌入索引与工具脚本（可选）

| 变量 | 作用 | 说明 |
| --- | --- | --- |
| `EMBED_INDEX_DEVICE` | 嵌入 worker 的计算设备 | 由 `tools/embed_index.py` 读取：`auto`（默认）、`cuda` 或 `cpu`；不可用时回退 CPU。 |
| `EMBED_INDEX_TAG_THRESHOLD` | 标签相似度阈值（0–1） | 由 `tools/embed_index.py` 读取，优先级高于命令行 `--threshold` 与标签定义中的阈值；默认 `0.28`。 |
| `EMBED_INDEX_FORCE_TEXT` | 设为 `1` 强制仅用文本嵌入 | 适合没有多模态依赖或需要降级排障时使用。 |
| `EMBED_INDEX_MIN_GPU_MB` | `auto` 模式选择 GPU 的最低空闲显存（MB） | 默认 `2200`；低于该值时使用 CPU。 |
| `EMBED_INDEX_GPU_BATCH` | GPU 批大小 | 默认 `0` 表示按空闲显存自动选择；正整数为手动指定的批大小。 |
| `EMBED_INDEX_CPU_BATCH` | CPU 图片批大小 | 默认 `2`。 |
| `EMBED_INDEX_CPU_THREADS` | CPU 线程数 | 默认 `8`。 |
| `LRC_COMFY_URL` | 可选服务状态探测地址 | 仅在显式设置时，应用才会向该地址的 `system_stats` 做状态探测；该探测默认不访问任何本机端口。 |
| `LRC_WORKFLOW_SRC` | 工作流分类工具的默认源目录 | 仅由 `tools/classify_workflows.py` 读取；命令行 `--src` 优先。 |

## 可用脚本

| 命令 | 作用 |
| --- | --- |
| `npm install` | 安装开发与构建依赖。 |
| `npm run dev` | 并行启动 Vite（`127.0.0.1:4180`）、Electron 编译监听与 Electron 窗口。 |
| `npm run build` | TypeScript 类型检查、构建渲染进程到 `dist/`，并编译 Electron 主进程/preload 到 `dist-electron/`。 |
| `npm run smoke` | 对已有构建启动 Electron 冒烟测试并输出 PASS/FAIL；请先执行 `npm run build`。 |
| `npm run verify` | 依次执行 `npm run build`、`npm run smoke` 与 `node scripts/verify-agent-e2e.cjs`；仅在 Windows + Electron 环境使用。 |
| `node scripts/verify-agent-e2e.cjs` | 需先 `npm run build`；使用隔离的临时 `userData` 启动真实后台服务，校验项目启停、标签检索、开关拒绝策略、CLI/MCP 与自动拉起。 |
| `npm run dist` | 先构建，再用 electron-builder 生成 Windows x64 NSIS 安装包，输出到 `release/`。 |

## 目录结构

```text
agent/          lrc-agent.mjs：零第三方依赖的 MCP stdio server + CLI
build/          应用图标与打包资源
data/           通用媒体标签词表 media-taxonomy.json（workflow-tags*.json 为运行期生成物）
docs/           接入指南与标签分类系统说明
electron/       主进程、preload、项目配置、启停、资源扫描、索引管理与本地工具桥（.cts）
public/demo/    合成演示用占位图（不包含任何真实素材）
src/            原生 TypeScript + CSS 渲染进程；src/data/ 为合成示例工作流数据
scripts/        开发启动、冒烟测试与 Agent 端到端校验脚本
tools/          可选的 Python 工具，包括嵌入索引 worker
```

`node_modules/`、`dist/`、`dist-electron/`、`release/` 以及运行期数据均为生成物或本地状态，不应提交。

## MCP / CLI 简述

在「齿轮 → MCP-CLI」中查看当前安装路径对应的接入配置，或使用仓库内脚本：

```powershell
node agent/lrc-agent.mjs help
node agent/lrc-agent.mjs projects --visible
node agent/lrc-agent.mjs mcp   # 以 stdio 提供 MCP 服务
```

可用的 MCP 工具：

| 工具 | 用途 |
| --- | --- |
| `list_projects` | 列出已配置项目、资源根、启动脚本与运行状态。 |
| `project_control` | 查询状态，或启动/停止应用里已配置的项目。 |
| `search_tags` | 从用户生成的项目索引中搜索媒体标签及计数。 |
| `find_resources` | 按标签与文件名查询仍然存在的真实资源文件路径。 |

CLI 与 MCP 使用同一套本地桥能力。应用未运行时，脚本会尝试以隐藏后台实例拉起应用（`LRC_NO_AUTOSTART=1` 可关闭）；开关、自动拉起、路径约束和故障排查详见 [Agent 接入](docs/Agent接入.md)。标签索引的维度、数据流与使用方式见 [标签分类系统](docs/标签分类系统.md)。

## 贡献与许可

欢迎提交问题和改进，参与前请阅读 [CONTRIBUTING.md](CONTRIBUTING.md)。请保持示例与提交内容通用、脱敏，不附带任何本机资源、真实路径、凭据、模型或生成物。

本项目基于 [MIT License](LICENSE) 发布，版权人为 Local Resource Console contributors。
