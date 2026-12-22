# Agent 接入：MCP / CLI 与标签资源检索

本机资源管理器内置一个只监听回环地址的本地工具桥，并提供零第三方依赖的 `agent/lrc-agent.mjs`，既可作为 MCP stdio server，也可作为命令行客户端。外部 Agent 或终端由此可以：

- 列出用户配置的项目、资源根与运行状态；
- 查看或启停应用里已经配置的项目；
- 搜索用户生成的媒体标签索引；
- 按标签与文件名定位仍然存在的资源文件，拿到可读取的本机路径。
- 用自然语言语义搜索已有向量索引的媒体资源；
- 读取界面中当前多选的文件（共享工作集）与命名收藏集里的资源。

## 启用与配置

点击应用最左栏底部的齿轮，在第二栏顶部切换到 **MCP-CLI** 标签。面板提供：

- **MCP 工具**开关；
- **CLI 命令**开关；
- **资源检索与工作集**开关（配置字段仍为 `tagSearchEnabled`，界面文案已扩展到语义检索、当前选中与收藏集）；
- **复制 MCP 配置**与**复制 CLI 命令**按钮：按当前安装位置生成本机可用的调用片段，不包含桥令牌。

开关状态写入 `<userData>/agent-config.json`。使用 `LRC_USER_DATA` 时，应用与 CLI/MCP 客户端必须看到同一个目录，否则 `lrc-agent.mjs` 找不到桥信息。开发模式下应用默认使用单独的 `本机资源管理器Dev` 数据目录，而 `lrc-agent.mjs` 默认查找 `本机资源管理器`，因此从源码联调时建议显式设置同一个 `LRC_USER_DATA`。

> 共享工作集的状态：界面多选文件后由渲染层通过 IPC 把 `{projectId, paths}` 同步给主进程（仅内存，应用退出即清空）；命名收藏集由界面「存为收藏集」写入 `<userData>/collections.json`。接力工具在项目设置里配置，写入 `<userData>/relay-tools.json`，只由界面 IPC 调用，不暴露给 MCP/CLI。

## MCP 接入

`agent/lrc-agent.mjs` 从标准输入读取 JSON-RPC，在标准输出返回 MCP 响应。源码仓库中对应的 stdio 命令是：

```powershell
node agent/lrc-agent.mjs mcp
```

不同 MCP 客户端的配置格式不同。下面是用命令与参数表达的通用示例；`<仓库目录>` 需替换为你的实际路径：

```json
{
  "mcpServers": {
    "lrc": {
      "command": "node",
      "args": ["<仓库目录>/agent/lrc-agent.mjs", "mcp"]
    }
  }
}
```

安装版中脚本随应用资源分发（位于安装目录的 `resources\agent\lrc-agent.mjs`）。可以在面板点击「复制 MCP 配置」获取当前安装对应的命令与脚本路径，再按所用客户端的配置格式并入或注册；请确认传给脚本的参数中包含 `mcp`（如上面的示例）。复制到剪贴板本身不会安装配置，需在客户端中保存并重新加载后才能看到工具。

### 工具

| 工具 | 作用 | 主要参数 |
| --- | --- | --- |
| `list_projects` | 列出项目 id、简称（`name`）、项目名（`projectName`）、来源（`source`）、隐藏状态、运行状态、启动脚本/路径与资源根目录；包含用户添加的项目与本地可插拔模块加载的内嵌项目 | `include_hidden?`（默认 `true`） |
| `project_control` | 只探测状态，或启动/停止项目 | 仅 `project`（id、简称或项目名）、`action: "status" \| "start" \| "stop"` |
| `search_tags` | 搜索标签，返回标签名、计数与项目分布 | `query?`、`project?`、`limit?` |
| `find_resources` | 按标签和/或文件名关键词查找真实资源 | `project?`、`tags?`、`query?`、`match?`、`kind?`、`limit?`、`offset?` |
| `search_semantic` | 自然语言语义搜索（EmbeddingGemma 2 查询向量 × 媒体向量余弦相似度） | `query`、`project?`、`kind?`、`limit?`、`offset?` |
| `get_selection` | 读取用户在界面中当前选中的文件（只读） | 无参数 |
| `get_view` | 读取用户界面此刻的视图上下文（只读、仅内存）：项目/文件夹、搜索词与模式、时间/标签筛选、排序、激活收藏集或规则、可见项数量与前 40 条路径 | 无参数 |
| `list_collections` | 列出命名收藏集（id、名称、`kind`、数量、时间）；`static` 带保存条目数，`rule` 带规则且 `count` 为 `null`（实时求值需调用 `get_collection`） | 无参数 |
| `get_collection` | 读取收藏集的真实资源：静态快照逐条校验仍存在且在资源根内；智能收藏集按规则实时扫描求值 | `collection`（id 或名称） |

补充说明：

- `search_tags` 与 `find_resources` 的 `project` 均可传项目 id 或显示名；省略时覆盖所有未隐藏项目。
- `list_projects` 的 `source` 为 `custom`（用户添加）、`embedded`（本地 `local-projects/` 模块）或 `custom-resource`（顶部＋添加的独立资源）；`include_hidden: false` 会过滤掉隐藏项目。
- `project_control` 是通用入口，不区分项目类型；没有旧版内置项目的专用调用方式，也不接受 `script`、`port`、`model`、`payload` 等覆盖参数（MCP 工具返回 `isError`，本地桥返回 `400 UNSUPPORTED_FIELDS`）。启动入口与工作目录只取「项目设置」里保存的启动脚本与启动路径。
- `find_resources` 的 `tags` 是字符串数组，可省略 `#`；`match` 为 `all`（默认，全部命中）或 `any`；`query` 匹配文件名/相对路径/标签中的文本词。
- `find_resources` 的 `kind` 可取 `image`、`video`、`audio`、`design`、`model`、`file`；`limit` 为每页条数（1–100，默认 20），`offset` 为分页偏移。
- 资源结果包含 `projectId`、`projectName`、`name`、`relativePath`、`path`、`fileUrl`、`kind`、`size`、`mtime`、`tags` 等字段。`path` 指向已确认存在且位于项目资源根内的文件，可直接交给文件读取工具。
- 标签查询匹配的是标签名与文件名/相对路径，不会重新运行嵌入模型，也不是自然语言向量检索。
- `search_semantic` 才做真正的向量检索：用常驻的 Python 语义查询服务（`tools/semantic_query.py`）把 `query` 编码为 768 维向量（检索前缀 `task: search result | query: `），再与各项目 `embed/index/<项目id>/vectors.jsonl` 中的媒体向量做余弦相似度。**需要项目已生成向量索引**（先在应用里启动嵌入索引/重新索引）；没有索引时返回明确错误。首次查询会加载本地文本模型（本机约 25–45 秒，取决于资源占用），之后单次约 0.1–1 秒；应用退出会回收该子进程。
- `search_semantic` 的结果 `score` 是相对排序参考（跨模态绝对分数未校准）；可用 `kind` 限定类型；返回 `name / relativePath / path / fileUrl / url / kind / size / mtime / tags / score / scorePercentile / scoreKindCount`，只包含文件仍存在、位于资源根内且大小/mtime 与索引签名一致的条目（过期条目会被跳过，重新索引后恢复）。结果可跨项目子目录。响应新增：`skipped: {stale, missing, kindFiltered}`（本次候选扫描中因过期/缺失/类型过滤而跳过的向量数）、`scoreByKind`（各媒体类型候选的 `{count,min,median,max}` 余弦分布）、`scorePercentile`（同类型内按本次候选集升序排名的百分位 0–100，仅作类型内相对比较，不是置信度）、`scoreKindCount`；`searchedProjects[]` 也带每项目 `stale/missing` 计数。
- `get_view` 返回渲染层约 150ms 防抖推送的界面快照（仅主进程内存，应用重启或未打开界面清空）：`{ok, available, projectId, projectName, folder, search, searchMode, timeFilter, tagFilter, sortMode, activeCollection, visibleCount, items[], semantic, updatedAt, project}`。`folder` 为项目内相对文件夹路径（空串=根目录）；`activeCollection` 为 `{id,name,kind,rule?}` 或 `null`；`items` 只列当前筛选/搜索结果的前 40 条 `{name,path,kind}`；`semantic` 在语义模式含 `{status,query,skipped?}`。后台 `--agent-service` 或界面尚未同步时返回 `available:false`、空数组与说明 `note`，不报错。
- `get_selection` 返回 `{projectId, project, selectedCount, count, missing, updatedAt, items[]}`；`items` 与 `find_resources` 的资源对象一致。`get_collection` 对静态收藏集返回 `{collection: {..., kind: "static", storedCount}, count, missing, items[]}`（`count` 为仍可用的条目数，`missing` 为已删除/移走的数量）。
- **智能收藏集**（界面第三栏「＋ 新建规则」创建）：规则结构 `{projectId, keywords, tags[], tagMatch: "all"|"any", kind, sinceDays}`。`projectId` 为空表示所有未隐藏项目；`keywords` 为空格分隔的多个词（全部命中，匹配相对路径与标签文本）；`tags` 可省略 `#`；`kind` 为 `image/video/audio/design/model/file/other` 或空；`sinceDays` 为 `0`（不限）或 `1/3/7/30`（最近 N×24 小时）。条件之间为 AND。`get_collection` 每次调用都实时扫描文件系统求值（不保存文件清单），返回 `{collection: {..., kind: "rule", rule, evaluatedAt}, count, missingProjects, scanned, truncated, items[]}`；`items` 为最新在前，包含 `projectId/projectName/name/relativePath/path/fileUrl/url/kind/size/mtime/tags`。标签来自已有嵌入索引（`tags.json`）；未索引文件只按路径关键词/类型/时间匹配。扫描上限 50000 个媒体文件，达到上限时 `truncated: true`。
- 以上工具与 `search_tags`、`find_resources` 一样受「资源检索与工作集」开关（`tagSearchEnabled`）控制；被 `get_selection`/`get_view`/`list_collections`/`get_collection` 暴露的绝对路径同样属于本机路径，仅向可信客户端开放。语义查询文本模型与索引 worker 互斥加载：索引运行/暂停期间调用 `search_semantic` 会返回「索引任务正在运行，为避免内存不足已暂缓语义查询…」；启动索引前会停止语义模型；语义模型空闲超时（默认 120 秒，`LRC_SEMANTIC_IDLE_MS`）会自动卸载，下次查询重新加载。

## CLI 使用

`agent/lrc-agent.mjs` 只依赖 Node.js 内置模块（需要 Node.js 20+）。在仓库根目录可直接运行；命令中的 `<项目>`、`<关键词>`、`<标签>` 是占位符，需替换为 `projects` 返回的实际值。

```powershell
node agent/lrc-agent.mjs help
node agent/lrc-agent.mjs projects --visible
node agent/lrc-agent.mjs status "<项目>"
node agent/lrc-agent.mjs start "<项目>"
node agent/lrc-agent.mjs stop "<项目>"
node agent/lrc-agent.mjs tags "<关键词>" --project "<项目>" --limit 10
node agent/lrc-agent.mjs search --tag "<标签A>" --tag "<标签B>" --project "<项目>" --kind image --limit 12
node agent/lrc-agent.mjs search --tag "<标签>" --project "<项目>" --any --json
node agent/lrc-agent.mjs semantic "暗色暖光的海边人像" --project "<项目>" --kind image --json
node agent/lrc-agent.mjs semantic "像机械键盘敲击的短音效" --project "<项目>" --limit 10
node agent/lrc-agent.mjs selection --json
node agent/lrc-agent.mjs collections --json
node agent/lrc-agent.mjs collection "夜景备选" --json
node agent/lrc-agent.mjs view --json
node agent/lrc-agent.mjs health --json
```

- `projects` 默认列出隐藏项目并标记；`--visible` 只列未隐藏项目。
- `status`、`start`、`stop` 的项目参数支持 id、简称或项目名；只使用应用里已保存的启动脚本/路径，不接受 `--script`、`--port`、`--model` 等命令行覆盖参数（未知选项会报错退出且不会启动项目）。
- `tags` 支持位置参数关键词，或 `--project`、`--limit`、`--json`。
- `search` 支持重复 `--tag`、`--project`、`--query` 或位置参数文本、`--any`、`--kind`、`--limit`、`--offset`、`--json`。
- `semantic <自然语言描述>` 支持 `--project`、`--kind`、`--limit`、`--offset`、`--json`；首次调用可能等语义模型加载。
- `selection` 读取界面当前选中；`view` 读取当前界面视图上下文（与 MCP `get_view` 同源）；`collections` 列出收藏集；`collection <id或名称>` 读取收藏集里的资源。均支持 `--json`。
- 各数据命令加 `--json` 可输出机器可读结果。MCP 与 CLI 共用同一个本地桥，不各写一套启停或检索逻辑。

在安装版中，面板的「复制 CLI 命令」会给出当前实际可用的 Node 与脚本路径。如果脚本不在仓库目录，请把上面示例中的 `agent/lrc-agent.mjs` 换成该脚本的实际路径。

## 本地桥、自动拉起与安全边界

### 本地桥

- Electron 主进程启动时仅在 `127.0.0.1` 上监听一个系统分配的随机空闲端口，不监听外部网卡。
- 每次启动生成 256-bit 随机令牌，与端口、PID 一起写入 `<userData>\agent-bridge.json`。令牌只用于本机请求鉴权，不写入界面复制的 MCP/CLI 片段。
- 本地桥在应用退出时停止。`agent-bridge.json` 属于本机运行期数据，不应提交或分享。
- `agent/lrc-agent.mjs` 是薄客户端：读取桥信息，携带 `Authorization: Bearer <token>` 与客户端标记访问回环接口；应用重启后若端口变化，它会重新读取桥信息并重试。

### 应用未运行时的自动拉起

CLI 或 MCP 客户端首次调用时，若本地桥不存在或健康检查失败，`lrc-agent.mjs` 会尝试启动已安装应用的隐藏后台实例（参数 `--agent-service`），等待健康检查通过后继续原请求；之后打开应用时会复用该实例显示主窗口。应用退出后桥也随之停止。

可用以下变量控制这一行为：

| 变量 | 说明 |
| --- | --- |
| `LRC_USER_DATA` | 覆盖 userData 目录；应用与 `lrc-agent.mjs` 需保持一致。 |
| `LRC_APP_EXE` | 显式指定用于自动拉起的应用可执行文件；适合非默认安装位置或开发环境。 |
| `LRC_APP_ARGS` | 传给自动拉起应用的附加参数，JSON 字符串数组；不设置则不附加参数。 |
| `LRC_APP_CWD` | 自动拉起应用时的工作目录；默认使用可执行文件所在目录。 |
| `LRC_NO_AUTOSTART` | 设为 `1` 时禁用自动拉起，此时必须先手动启动应用。 |

如果从源码目录运行 CLI 而应用未启动，脚本可能找不到已安装的应用；可先启动开发模式，或用 `LRC_APP_EXE` 指定可执行文件。只想连接已手动启动的应用时，也可设置 `LRC_NO_AUTOSTART=1`。

### 开关与工具边界

- 三个开关都在本地桥的请求入口实时校验：关闭 MCP 不影响 CLI；关闭 CLI 不影响 MCP；关闭「资源检索与工作集」只拒绝 `search_tags`、`find_resources`、`search_semantic`、`get_selection`、`list_collections`、`get_collection`，项目工具仍可用（前提是对应客户端开关已打开）。
- 被关闭或鉴权失败时，CLI 输出错误并返回非零退出码；MCP 在工具结果中返回 `isError: true` 与原因。
- `project_control` 只接受已在应用中配置的项目和 `status`、`start`、`stop` 三种动作，请求体只允许项目标识与 `action` 字段，不接收任意 shell 命令、脚本覆盖、端口或模型参数；启动入口来自用户在项目设置中填写的启动脚本或启动路径。
- 标签检索只读取用户已经为项目生成的索引。没有模型、未生成索引或索引为空时，不会凭空返回资源。
- 语义检索同样只读取已有向量索引；模型路径未配置、Python 不可用或内存不足时会返回中文错误（如「未配置嵌入模型目录…」「尚无向量索引：请先…启动嵌入索引…」「语义查询不可用：语义查询服务加载失败：…」）。界面搜索框的「语义」模式与 MCP/CLI 共用同一语义工作进程与排序逻辑。
- `find_resources` 会解析索引中的相对路径，仅返回仍真实存在且位于配置资源根内的普通文件；指向已删除或移出根目录的过期条目会被跳过，因此索引条数可能多于可找到的资源数。
- 查询结果包含本机绝对路径，会提供给连接的 MCP 客户端或本机 CLI。请只启用可信接入，并在不需要时关闭开关。

## 故障排查

1. 先运行 `node agent/lrc-agent.mjs health --json`。若提示未连接：确认应用正在运行、没有在设置中关闭对应客户端开关；若使用 `LRC_USER_DATA`，确认两端一致。若已禁用自动拉起，请手动启动应用。
2. MCP 客户端没有出现工具：确认配置确实已写入并重新加载了客户端，而不是只复制了片段；确认 MCP 开关已开启。不同客户端可能给工具名加前缀，以客户端显示为准。
3. 报「MCP 接入已在应用中关闭」「CLI 接入已在应用中关闭」或「标签资源搜索已在应用中关闭」：在「齿轮 → MCP-CLI」打开对应开关。
4. `search_tags` 为空：确认该项目已配置资源目录并成功生成索引；可在面板的标签预览或应用内标签区确认是否存在标签。
5. `find_resources` 返回 0：先用 `search_tags` 确认实际标签与项目；检查 `tags` 是否因默认 `all` 过严，可改用 `match: "any"` 或 CLI 的 `--any`；确认文件仍在资源目录内。
6. 自动拉起失败：检查 `LRC_APP_EXE` 是否指向存在的可执行文件、必要时设置 `LRC_APP_ARGS` 与 `LRC_APP_CWD`；也可以设置 `LRC_NO_AUTOSTART=1` 后手动启动应用再重试。
7. `search_semantic` 报「尚无向量索引」：先在该项目里启动嵌入索引；报「未配置嵌入模型目录」：到「项目设置 → 嵌入模型」保存模型目录（或设置 `LRC_EMBED_MODEL`）；报加载失败/超时：检查 `LRC_PYTHON` 指向装有 torch/sentence-transformers 的环境与可用内存，首次加载文本模型需要数秒到数十秒。
8. `get_selection` 为空：确认已点选资源卡上的 ✓（或拖拽/快捷键选中）；切换项目或文件夹会清空当前选择。`get_collection` 找不到：先用 `list_collections` 查可用 id/名称；收藏集条目被删除/移走时会出现在 `missing` 计数中。
