# 本机资源管理器（Local Resource Console）

本机资源管理器是一个面向 Windows 10/11 的 Electron 桌面应用，用于把分散在本机的项目、资源目录和媒体素材收拢到一个可配置的界面中浏览与检索。应用可选地提供仅回环的 MCP / CLI 工具桥，让外部 Agent 或终端查询项目状态、启停项目，并按标签查找资源。

渲染层使用原生 TypeScript 与 CSS，不依赖前端框架。仓库只包含应用源码与通用分类词表，不包含任何个人本机路径、真实素材、模型权重或凭据。

## 特性

- **四栏桌面界面**：项目列表、项目信息与设置、搜索筛选、资源瀑布流分区展示。
- **完全自定义的项目**：仓库不内置任何项目，干净克隆首次打开时左栏为空。点左下角齿轮进入「项目设置」，再点右上角「＋」添加项目：填写**简称**（左栏条目上方的大字，如「音效」）、**项目名**（左栏条目下方的小字，如「SFX」）、启动路径、启动脚本与资源目录。用户添加的项目可修改、隐藏或删除，删除后对应资源显示一并消失。
- **本地可插拔项目模块**：可在本机放置被 `.gitignore` 排除的 `local-projects/<module>/module.json`，由后端动态加载为内嵌项目并合并到统一项目列表；`local-projects/README.md` 给出通用格式。内嵌项目在设置里可修改/隐藏但不能直接删除，修改和隐藏状态只写 `<userData>/embedded-projects-overrides.json`，不回写模块定义。该目录在打包时由 `extraResources` 带入。
- **显示/隐藏拨动开关**：设置栏每张项目卡片第一行都有 `role="switch"` 拨动开关，内嵌项目和用户添加的项目都适用；关闭后只从侧栏、顶部项目栏与资源选择中隐藏，设置卡片仍在，随时可重新显示，不删除数据。
- **通用脚本启动**：项目槽位可绑定 `.bat`、`.cmd`、`.ps1`、`.py`、`.exe` 启动脚本，不依赖任何特定私有运行时。`.py` 使用 `LRC_PYTHON`，默认回退到 PATH 中的 `python`。
- **资源扫描与浏览**：按项目配置的资源目录扫描真实文件，资源目录为空时显示空状态；支持分页、懒加载、放大预览和按标签筛选等交互。选项栏的时间筛选收在一个下拉图标里（今天 / 3天内 / 1周内 / 1月内 / 不限时间，另有收藏快捷 chip）；排序菜单支持最新优先、最旧优先、按名称、按大小、按扩展名、按标签名（同标签相邻），语义搜索模式下另有相关度优先。搜索框（内含「关键词 / 语义」模式小开关）整体位于日期筛选旁，原来的「手动校准标签」占位按钮已移除。
- **本地索引、标签与语义搜索**：可选用 Python 嵌入 worker 为图片、视频、音频生成多维媒体标签与向量索引；搜索栏切到「语义」后可用自然语言跨项目子目录按向量相似度检索已索引媒体（首次查询会加载本地文本模型；分数只作排序参考）。
- **增量索引监测与空闲自动更新**：应用运行期间监测已配置的资源目录，在 Embedding 卡片显示待更新数量与新增/修改/删除明细；点「立即更新」调用同一个增量 worker，也可开启「空闲自动更新」，在文件停止变化并等待空闲后自动发起增量索引（默认关闭，设置保存在 `<userData>/embed-settings.json` 的 `autoIndexEnabled`）。文件监听不可用或漏事件时有 60 秒兜底扫描。
- **首次使用向导 · 环境体检**：在「项目设置 → 嵌入模型」点击体检按钮，一次检查模型目录、Python 解释器、运行依赖（真实 import numpy / torch / sentence_transformers 等）、标签词表、项目资源目录、索引状态，并给出逐项修复提示；无 GPU 时仅提示 CPU 可用，不阻挡使用。
- **共享工作集**：界面中多选的文件会同步给本地桥的 `get_selection`；可把选中资源保存为静态命名收藏集（`<userData>/collections.json`），在第三栏点击筛选，也通过 MCP/CLI 读取。收藏集与当前选中通过「资源检索与工作集」开关统一开放。
- **智能收藏集（规则视图）**：第三栏「＋ 新建规则」可按 项目范围（当前项目/所有可见项目）、关键词、标签（全部/任一命中）、资源类型、修改时间 定义规则并命名保存；不保存固定文件清单，每次打开或通过 MCP/CLI 读取时实时扫描资源根求值（可跨子目录，自动反映新增/删除；扫描上限 50000 个媒体文件并在结果中标记 `truncated`）。收藏集列表以「规则」徽标区分静态与智能收藏集。
- **回收站 + 撤销 + 滚动备份**：删除自定义项目、收藏集（含规则收藏集）、接力工具、标签定义时先把快照写入 `<userData>/trash/trash.json` 并在右下角 toast 提供「撤销」（8 秒内一键恢复，保留原 id/内容）；项目配置、收藏集、接力工具、标签定义写盘前把旧版本备份到 `<userData>/backups/<类型>/`，每类保留最近 20 份（内容相同不重复备份）。
- **模型内存调度**：语义查询文本模型与嵌入索引/重新打标 worker 互斥加载 —— 索引存活（运行或暂停）期间请求语义查询会收到明确提示而不启动模型；启动索引/重新打标前先停止并释放语义模型。语义模型空闲后自动卸载（默认 120 秒，`LRC_SEMANTIC_IDLE_MS` 可调，`0` 关闭）；Embedding 卡片底部显示「语义模型未加载/加载中/已加载 · 空闲卸载倒计时 · 索引状态 · 系统可用内存」。
- **数据安全面板**：项目设置页签扩展为「项目设置 / MCP-CLI / 数据安全」。数据安全页签列出回收站条目（类型、名称、删除时间），可逐条「恢复」「永久删除」或「清空回收站」；列出全部关键配置备份（项目配置 / 收藏集 / 接力工具 / 标签定义），可一键「回滚到此版本」——回滚前校验备份结构并自动把当前状态先备份一份，因此刚回滚错版本也能再滚回去。每类备份默认保留最近 20 份，环境变量 `LRC_BACKUP_KEEP_PER_KIND` 可调（1–200）。
- **索引可信度仪表 + 语义过期提示**：项目设置 → 嵌入模型旁的「索引可信度仪表」弹窗逐个项目显示：索引模式（全模态 / 文本降级 / 未建索引）、最后更新时间、有效/过期/缺失向量数、无效向量行、磁盘媒体文件总数、标签覆盖率与向量覆盖率（口径与语义搜索一致：size 相等且 mtime 差 ≤2 秒才算有效，只读不写回）。语义结果顶部出现黄色提示条列出本次查询跳过的过期/缺失条目数，并提供「立即更新索引」按钮；语义 API 结果附带 `skipped` 计数、按媒体类型的 `scoreByKind` 分布与每条结果的 `scorePercentile`（同类型内升序百分位 0–100，仅作类型内相对比较，不是置信度；跨模态绝对余弦阈值仍未校准）。
- **接力动作**：资源卡右键或选项栏「接力」可复制绝对/相对路径、AI 清单（Markdown）、JSON 清单，用系统默认应用打开或在资源管理器中显示；「项目设置」可配置外部 `.exe/.com` 工具（`<userData>/relay-tools.json`）直接打开选中文件/`.blend`/`.psd` 等。
- **MCP / CLI 接入**：应用内提供仅监听 `127.0.0.1` 的本地工具桥，每次启动生成随机令牌；`agent/lrc-agent.mjs` 是零第三方依赖的 MCP stdio server 与 CLI，含项目、标签、语义、选中与收藏集工具。
- **开机启动**：顶部菜单「编辑 → 开机启动」提供复选开关，勾选状态从系统登录启动项实时读回，切换后立即写入或移除当前用户的 Windows 登录启动项（`HKCU\...\Run`，不需要管理员权限）；关闭再打开应用、重启后勾选状态保持。安装版登记安装后的程序 exe，开发版单独使用「本机资源管理器Dev」名称与项目目录参数，两者互不覆盖。
- **PSD / AI / EPS 缩略图始终显示 + 悬停放大开关（默认关闭）**：PSD/PSB/AI/EPS 始终生成真实缩略图并按原宽高比排版，不依赖开关；SVG、普通图片/视频仍由浏览器原生显示。在「项目设置」页签右侧的「放大」开关（原有 MCP-CLI、数据安全及收起箭头整体右移，不溢出 275px 栏宽）默认关闭并持久化在 `localStorage['lrc.artworkZoomEnabled']`：关闭时缩略图照常显示但以上设计稿不悬停放大；开启后悬停 `.ai/.psd/.psb/.eps` 缩略图弹出全窗高静音放大预览（移出/Esc 收起），悬停 `.mp4/.mkv` 则在全窗静音循环播放放大预览（移出/Esc/点击/空闲收起并释放视频解码器），点播放按钮仍打开原带控件、可出声的播放器。`.ai` 已含在 AI 格式内。
- **放大文件大小上限与空闲清缓存**：项目设置顶部「悬停放大 · 文件上限」可设 1–4096 MB 的整数并保存（`localStorage['lrc.artworkZoomMaxMb']`）；**本机 12 GB 内存 / i5-10400 6 核 12 线程 / GT 710 2 GB，默认建议并设 64 MB**。大于上限的文件仍正常显示缩略图（包括超过上限的 PSD 也照常生成），但悬停不放大；手动打开、双击/播放按钮播放不受限制。无操作超过 5 分钟（默认 `300000 ms`，鼠标/键盘/滚轮/触摸/输入会重置计时）自动收起放大层、释放图片与视频 src/解码器，并清空渲染端缩略图 LRU 与比例内存缓存；可见缩略图保留在 DOM，磁盘预览缓存保留供下次渲染复用。PSD/PSB 先由 `LRC_PYTHON` 环境中的 Pillow 读取合并图，必要时回退 ImageMagick；AI（PDF 兼容）/EPS 用随项目附带的 Ghostscript 运行库 `tools/ghostscript/win32-x64` 离线栅格化；生成结果按源文件路径/大小/mtime 缓存到 `<userData>/cache/artwork-preview/`。
- **本机数据边界**：运行期配置、状态、日志、标签索引和桥信息写入 Electron `userData`（可用 `LRC_USER_DATA` 隔离）；仓库中不包含真实资源或用户数据。

## 界面概览

![本机资源管理器界面预览](docs/screenshot.png)

| 区域 | 主要内容 |
| --- | --- |
| 最左栏 | 用户添加的项目列表与底部齿轮。初始为空，只显示齿轮。每个条目上方大字是简称，下方小字是项目名。 |
| 第二栏 | 展示当前项目的简称、项目名、启动脚本、启动路径与资源目录。点击齿轮后，顶部出现「项目设置 / MCP-CLI」标签：前者用于添加、编辑项目和配置嵌入模型路径；每张项目卡片第一行有显示/隐藏拨动开关，内嵌项目带「内嵌」标记且不提供删除按钮；后者管理 MCP、CLI、标签检索开关并复制配置。 |
| 第三栏 | 搜索、文件夹、时间、标签等筛选入口，以及由索引生成的标签区。标签区只展示当前项目实际生成的结果。 |
| 第四栏 | 只展示用户配置的资源目录里真实扫描到的文件，支持分页与按需加载预览；没有项目、资源目录未配置或为空时显示空状态，不展示任何内置示例。 |

## 环境要求

- Windows 10/11（x64）
- Node.js 20+ 与 npm（开发、构建及 CLI/MCP 均需要）
- Python 3（可选，用于生成嵌入索引；如果项目的启动脚本是 `.py` 也需要）
- 本地嵌入模型目录（可选，在「项目设置 → 嵌入模型」中填写；未填写时回退环境变量 `LRC_EMBED_MODEL`。仓库不附带模型）

不安装 Python、模型或任何特定本机运行时也可以启动应用并使用基础项目配置与资源浏览；只有使用嵌入索引或对应 `.py` 脚本时才需要准备相应环境。

## 安装与运行

```powershell
npm install
npm run dev
```

`npm run dev` 会启动 Vite 开发服务器（`127.0.0.1:4180`）与 Electron。生产构建、冒烟测试与安装包命令见下方[可用脚本](#可用脚本)。

## 首次配置

1. 启动应用后点击最左栏底部齿轮，确认第二栏顶部处于「项目设置」；干净仓库初始没有项目，只有右上角的「＋」；若本机放置了 `local-projects/` 模块，则会显示模块带来的内嵌项目。
2. 点「＋」展开添加表单，填写**简称**（上方大字）、**项目名**（下方小字）、**启动路径**、**启动脚本**、**资源目录**，点「确定添加」。用户添加的项目可隐藏或删除；内嵌模块项目可在卡片第一行用拨动开关隐藏/显示，或修改后保存到本地覆盖层，不能在设置中直接删除；也可以在顶部项目栏点「＋」单独添加自定义资源。
3. 启动脚本按需填写 `.bat`、`.cmd`、`.ps1`、`.py` 或 `.exe` 文件。`.py` 脚本若不在 PATH 的 `python` 下运行，请先设置 `LRC_PYTHON`。应用不会猜测或自动启用任何未配置的私有启动器。
4. 资源目录为空或未配置时，右侧资源区显示空状态；填入包含真实文件的目录后即可扫描和浏览。
5. 如需标签索引：在「项目设置 → 嵌入模型」里填写本地模型文件夹路径并保存（例如 `C:\embeddinggemma-2\`）；路径保存在 `userData/embed-settings.json`，留空时回退环境变量 `LRC_EMBED_MODEL`。可先点「首次使用向导 · 环境体检」确认模型、Python、依赖与资源目录是否就绪；必要时设置 `LRC_PYTHON` 以及 `EMBED_INDEX_DEVICE`、`EMBED_INDEX_TAG_THRESHOLD` 等 worker 变量。随后在界面中对项目启动索引；需要自动维护时打开 Embedding 卡片中的「空闲自动更新」。
6. 如需 Agent 接入：在齿轮面板切换到「MCP-CLI」，打开所需开关，再复制 MCP 配置或 CLI 命令。详见 [Agent 接入](docs/Agent接入.md)。

> 干净克隆首次运行时没有任何项目，左栏为空；存在本地 `local-projects/` 模块时会额外显示这些内嵌项目。所有项目与资源显示都来自用户自己的配置。

## 打包与覆盖升级

```powershell
npm run dist    # 构建并输出 release\LocalResourceConsole-Setup-<version>.exe（NSIS，x64）
```

- **程序与数据分开存放**：安装目录只包含程序文件（`dist`、编译后的 `dist-electron` 与 `resources` 下的脚本）；手动添加的项目（`project-config.json`）、模型设置（`embed-settings.json`）、收藏集、回收站/备份与已生成的索引（`embed/index/<项目id>/`）都保存在 `%APPDATA%\本机资源管理器`。该目录不随版本号、安装目录或 exe 路径变化。开发模式另用 `%APPDATA%\本机资源管理器Dev`，默认不会与安装版混用。
- **再次打包覆盖安装**：保持 `package.json` 的 `appId`（`io.github.localresourceconsole.app`）、`productName`（本机资源管理器）与 `nsis.guid` 不随意更换；把新版安装包覆盖安装到原安装目录即可。electron-builder 的升级流程会用同一 GUID 找到旧版本并以 `--updated` 静默卸载旧程序，只替换安装目录内文件，不删除、不迁移也不重置 `userData`。`nsis.deleteAppDataOnUninstall` 显式保持 `false`，即卸载程序也不清理这些数据。
- **升级后继续使用**：项目 id 与资源目录在添加时一次性保存，索引按项目 id 存放并记录资源文件大小/修改时间；只要资源目录及其中的文件没有被移动，覆盖安装后的新版本继续识别已有项目，标签与向量索引保持有效，可直接查看、检索并继续增量更新。若移动了资源目录，需要在新版中重新指定并重建索引。安装包内置嵌入与语义查询脚本（`tools/embed_index.py`、`tools/semantic_query.py`）、美术缩略图脚本 `tools/artwork_preview.py` 与随项目复制的 Ghostscript 运行库（`tools/ghostscript/win32-x64`，约 35 MB，随 `extraResources` 带入）以及 Agent/CLI 脚本，但不附带 Python 运行时、Pillow 与嵌入模型本身；本机需继续可用相同的 `LRC_PYTHON`（含 Pillow）与模型目录设置（或重新在「项目设置 → 嵌入模型」中指定）。预览缓存同样位于 `userData/cache/artwork-preview`，不随安装目录覆盖。

## 隐私与数据边界

- **仓库内容**：只提交源码与通用词表；不包含真实本机资源、开发者本机路径、模型、凭据、日志或已生成的索引。
- **运行期数据**：应用自身的配置、项目状态、日志、标签定义、索引、收藏集与接力工具写入 Electron `userData`。Windows 安装版默认目录为 `%APPDATA%\本机资源管理器`，`npm run dev` 开发模式为 `%APPDATA%\本机资源管理器Dev`；可用 `LRC_USER_DATA` 指向隔离目录，让应用与 CLI/MCP 共用。常见运行期文件包括 `project-config.json`、`embedded-projects-overrides.json`、`custom-resources.json`、`project-path-overrides.json`、`embed-settings.json`、`agent-config.json`、`agent-bridge.json`、`collections.json`、`relay-tools.json`、`supervisor-state.json`、`logs/` 与 `embed/`。
- **本地工具桥**：只监听回环地址 `127.0.0.1` 的随机端口，每次启动生成 256-bit 随机令牌并写入 `<userData>\agent-bridge.json`。令牌不会出现在界面复制的 MCP/CLI 片段中。
- **工具权限**：MCP、CLI 与「资源检索与工作集」开关在桥入口校验；关闭对应开关后请求会被拒绝。标签/语义/选中/收藏集查询只读取用户生成的项目索引、界面当前选中与本机收藏集；`project_control` 只操作应用中已经配置的项目。接力工具由本机界面配置，`openPathsWithTool` 仅接受已配置工具与资源根内仍存在的文件。
- **路径披露**：`find_resources`、`search_semantic`、`get_selection`、`get_collection` 会把已确认存在、位于配置资源根内的文件绝对路径返回给已连接的客户端。只应向可信的 MCP 客户端或本机 CLI 开启接入。
- **不要提交**：`local-projects/` 下除 `README.md` 外的本地项目模块、`AGENTS.md`、`embed/`、`agent-bridge.json`、`collections.json`、`relay-tools.json`、`embed-settings.json`、`embedded-projects-overrides.json`、项目配置、日志、真实素材或 `data/workflow-tags*.json` 等工具生成物。`.gitignore` 已覆盖这些常见路径（运行期文件都在 `userData`，不在仓库）。

## 环境变量

在启动应用或 `agent/lrc-agent.mjs` 前设置；修改后需重新启动对应进程。带 `EMBED_INDEX_*` 前缀的变量由嵌入 worker 读取，设置后同样需要重启应用或其 worker。

### 应用与 Agent 接入

| 变量 | 作用 | 说明 |
| --- | --- | --- |
| `LRC_USER_DATA` | 覆盖 Electron `userData` 目录 | 应用与 `lrc-agent.mjs` 都读取；用于隔离配置、日志、索引与桥信息。开发模式与 `lrc-agent.mjs` 的默认目录名不同，两端应显式使用同一值。 |
| `LRC_DEV_URL` | 开发模式下 Electron 加载的页面地址 | 默认 `http://127.0.0.1:4180`，与 Vite 开发服务器一致。 |
| `LRC_AUTO_LAUNCH_NAME` | 仅开发态：覆盖「开机启动」写入的登录启动项名称 | 供自动化验收使用唯一名称避免触碰真实启动项；打包版忽略该变量，始终使用应用名。 |
| `LRC_PYTHON` | 指定 Python 解释器路径 | `.py` 启动脚本与嵌入索引使用；未设置时使用 PATH 中的 `python`。 |
| `LRC_EMBED_MODEL` | 本地嵌入模型目录（回退值） | 「项目设置 → 嵌入模型」里保存的模型目录优先；界面留空时才使用该环境变量。仓库不附带模型。 |
| `LRC_NODE_EXECUTABLE` | 生成 MCP/CLI 片段时使用的 Node 可执行文件 | 未设置或路径无效时回退使用应用可执行文件的兼容调用；只影响面板复制的命令。 |
| `LRC_LOCAL_PROJECTS_DIR` | 覆盖本地可插拔项目模块目录 | 未设置时开发模式读仓库根 `local-projects/`，打包后读 `<resources>/local-projects/`；显式设置后只读该目录。 |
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
| `LRC_AUTO_INDEX_IDLE_MS` | 空闲自动更新的等待时间（毫秒） | 默认 `15000`；待更新统计保持稳定达到该时间后才自动调用增量索引，可用正数覆盖。 |
| `LRC_AUTO_INDEX_RETRY_MS` | 自动更新失败后的重试冷却（毫秒） | 默认 `60000`；设置/模型路径或待更新签名变化时会重置冷却，可用正数覆盖。 |
| `LRC_SEMANTIC_IDLE_MS` | 语义查询文本模型空闲自动卸载时间（毫秒） | 默认 `120000`（120 秒）；设为 `0` 关闭自动卸载；卸载后下次查询会重新加载模型。 |
| `LRC_BACKUP_KEEP_PER_KIND` | 每类关键配置保留的备份份数 | 默认 `20`；可用 `1–200` 的整数覆盖，只影响之后写盘时的滚动清理。 |
| `LRC_ARTWORK_PREVIEW_MAX` | 设计稿缩略图最长边像素 | 默认 `768`；可用 `256–1536` 的整数覆盖，会影响新生成预览的缓存键。 |
| `LRC_ARTWORK_PREVIEW_TIMEOUT_MS` | 单个缩略图生成超时（毫秒） | 默认 `45000`；可用 `5000–120000` 的整数覆盖，超时只影响该文件并回退原有缩略图/占位。 |
| `LRC_ARTWORK_GS_DLL` | 可选：覆盖随包 `libgs-10.dll` 路径 | 仅排障/验收使用；默认只加载项目自带的 `tools/ghostscript/win32-x64/libgs-10.dll`，不引用 GIMP 安装目录或链接。 |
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
local-projects/ 本地可插拔项目的通用格式说明与加载约定（实际模块声明不入库）
src/            原生 TypeScript + CSS 渲染进程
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
| `list_projects` | 列出用户自行添加的项目：id、简称（`name`）、项目名（`projectName`）、资源根、启动脚本与运行状态。 |
| `project_control` | 通用项目控制：只传 `project`（id、简称或项目名）与 `action`（status/start/stop）；不接受旧版按项目类型传 script/port/model 的覆盖参数，启停入口只取项目设置里保存的启动脚本与路径。 |
| `search_tags` | 从用户生成的项目索引中搜索媒体标签及计数。 |
| `find_resources` | 按标签与文件名查询仍然存在的真实资源文件路径。 |
| `search_semantic` | 语义搜索：自然语言描述 → 查询向量与已索引媒体向量的余弦相似度排序；需项目已生成向量索引。 |
| `get_selection` | 读取用户在资源区当前多选的文件（项目、绝对/相对路径、类型、标签等，只读）。 |
| `get_view` | 读取用户界面此刻的视图上下文（只读、仅内存；约 150ms 防抖同步）：当前项目/文件夹、关键词或语义搜索词与模式、时间/标签筛选、排序、激活的收藏集或规则、筛选后可见项数量与前 40 条 `{name,path,kind}`；语义模式附带 `skipped` 计数。后台 `--agent-service` 或界面未打开时 `available:false`。受「资源检索与工作集」开关控制。 |
| `list_collections` | 列出命名收藏集（id、名称、`kind`、数量、时间）。`kind=static` 为固定快照；`kind=rule` 为智能收藏集（`count: null`，`rule` 字段为规则，需调用 `get_collection` 实时求值）。 |
| `get_collection` | 按收藏集 id 或名称读取真实资源：静态收藏集逐条校验仍存在且在资源根内；智能收藏集按 项目/关键词/标签/类型/时间 规则实时扫描求值（返回 `items`、`count`、`scanned`、`truncated`、`missingProjects`）。CLI `collection` 与 MCP 同源。 |

CLI 与 MCP 使用同一套本地桥能力，工具列表只来自用户在应用里添加的项目，不内置任何项目或专用启动方式。应用未运行时，脚本会尝试以隐藏后台实例拉起应用（`LRC_NO_AUTOSTART=1` 可关闭）；开关、自动拉起、路径约束和故障排查详见 [Agent 接入](docs/Agent接入.md)。标签索引与语义检索的数据流见 [标签分类系统](docs/标签分类系统.md)。

## 贡献与许可

欢迎提交问题和改进，参与前请阅读 [CONTRIBUTING.md](CONTRIBUTING.md)。请保持示例与提交内容通用、脱敏，不附带任何本机资源、真实路径、凭据、模型或生成物。

本项目基于 [MIT License](LICENSE) 发布，版权人为 Local Resource Console contributors。
