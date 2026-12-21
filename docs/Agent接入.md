# Agent 接入：MCP / CLI 与标签资源检索

本机资源管理器内置一个只监听回环地址的本地工具桥，并提供零第三方依赖的 `agent/lrc-agent.mjs`，既可作为 MCP stdio server，也可作为命令行客户端。外部 Agent 或终端由此可以：

- 列出用户配置的项目、资源根与运行状态；
- 查看或启停应用里已经配置的项目；
- 搜索用户生成的媒体标签索引；
- 按标签与文件名定位仍然存在的资源文件，拿到可读取的本机路径。

## 启用与配置

点击应用最左栏底部的齿轮，在第二栏顶部切换到 **MCP-CLI** 标签。面板提供：

- **MCP 工具**开关；
- **CLI 命令**开关；
- **标签资源检索**开关；
- **复制 MCP 配置**与**复制 CLI 命令**按钮：按当前安装位置生成本机可用的调用片段，不包含桥令牌。

开关状态写入 `<userData>/agent-config.json`。使用 `LRC_USER_DATA` 时，应用与 CLI/MCP 客户端必须看到同一个目录，否则 `lrc-agent.mjs` 找不到桥信息。开发模式下应用默认使用单独的 `本机资源管理器Dev` 数据目录，而 `lrc-agent.mjs` 默认查找 `本机资源管理器`，因此从源码联调时建议显式设置同一个 `LRC_USER_DATA`。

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
| `list_projects` | 列出项目 id、简称（`name`）、项目名（`projectName`）、运行状态、启动脚本/路径与资源根目录；只包含用户在「项目设置」里添加的项目 | `include_hidden?`（默认 `true`） |
| `project_control` | 只探测状态，或启动/停止项目 | 仅 `project`（id、简称或项目名）、`action: "status" \| "start" \| "stop"` |
| `search_tags` | 搜索标签，返回标签名、计数与项目分布 | `query?`、`project?`、`limit?` |
| `find_resources` | 按标签和/或文件名关键词查找真实资源 | `project?`、`tags?`、`query?`、`match?`、`kind?`、`limit?`、`offset?` |

补充说明：

- `search_tags` 与 `find_resources` 的 `project` 均可传项目 id 或显示名；省略时覆盖所有未隐藏项目。
- `project_control` 是通用入口，不区分项目类型；没有旧版内置项目的专用调用方式，也不接受 `script`、`port`、`model`、`payload` 等覆盖参数（MCP 工具返回 `isError`，本地桥返回 `400 UNSUPPORTED_FIELDS`）。启动入口与工作目录只取「项目设置」里保存的启动脚本与启动路径。
- `find_resources` 的 `tags` 是字符串数组，可省略 `#`；`match` 为 `all`（默认，全部命中）或 `any`；`query` 匹配文件名/相对路径/标签中的文本词。
- `find_resources` 的 `kind` 可取 `image`、`video`、`audio`、`design`、`model`、`file`；`limit` 为每页条数（1–100，默认 20），`offset` 为分页偏移。
- 资源结果包含 `projectId`、`projectName`、`name`、`relativePath`、`path`、`fileUrl`、`kind`、`size`、`mtime`、`tags` 等字段。`path` 指向已确认存在且位于项目资源根内的文件，可直接交给文件读取工具。
- 标签查询匹配的是标签名与文件名/相对路径，不会重新运行嵌入模型，也不是自然语言向量检索。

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
node agent/lrc-agent.mjs health --json
```

- `projects` 默认列出隐藏项目并标记；`--visible` 只列未隐藏项目。
- `status`、`start`、`stop` 的项目参数支持 id、简称或项目名；只使用应用里已保存的启动脚本/路径，不接受 `--script`、`--port`、`--model` 等命令行覆盖参数（未知选项会报错退出且不会启动项目）。
- `tags` 支持位置参数关键词，或 `--project`、`--limit`、`--json`。
- `search` 支持重复 `--tag`、`--project`、`--query` 或位置参数文本、`--any`、`--kind`、`--limit`、`--offset`、`--json`。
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

- 三个开关都在本地桥的请求入口实时校验：关闭 MCP 不影响 CLI；关闭 CLI 不影响 MCP；关闭「标签资源检索」只拒绝 `search_tags` 与 `find_resources`，项目工具仍可用（前提是对应客户端开关已打开）。
- 被关闭或鉴权失败时，CLI 输出错误并返回非零退出码；MCP 在工具结果中返回 `isError: true` 与原因。
- `project_control` 只接受已在应用中配置的项目和 `status`、`start`、`stop` 三种动作，请求体只允许项目标识与 `action` 字段，不接收任意 shell 命令、脚本覆盖、端口或模型参数；启动入口来自用户在项目设置中填写的启动脚本或启动路径。
- 标签检索只读取用户已经为项目生成的索引。没有模型、未生成索引或索引为空时，不会凭空返回资源。
- `find_resources` 会解析索引中的相对路径，仅返回仍真实存在且位于配置资源根内的普通文件；指向已删除或移出根目录的过期条目会被跳过，因此索引条数可能多于可找到的资源数。
- 查询结果包含本机绝对路径，会提供给连接的 MCP 客户端或本机 CLI。请只启用可信接入，并在不需要时关闭开关。

## 故障排查

1. 先运行 `node agent/lrc-agent.mjs health --json`。若提示未连接：确认应用正在运行、没有在设置中关闭对应客户端开关；若使用 `LRC_USER_DATA`，确认两端一致。若已禁用自动拉起，请手动启动应用。
2. MCP 客户端没有出现工具：确认配置确实已写入并重新加载了客户端，而不是只复制了片段；确认 MCP 开关已开启。不同客户端可能给工具名加前缀，以客户端显示为准。
3. 报「MCP 接入已在应用中关闭」「CLI 接入已在应用中关闭」或「标签资源搜索已在应用中关闭」：在「齿轮 → MCP-CLI」打开对应开关。
4. `search_tags` 为空：确认该项目已配置资源目录并成功生成索引；可在面板的标签预览或应用内标签区确认是否存在标签。
5. `find_resources` 返回 0：先用 `search_tags` 确认实际标签与项目；检查 `tags` 是否因默认 `all` 过严，可改用 `match: "any"` 或 CLI 的 `--any`；确认文件仍在资源目录内。
6. 自动拉起失败：检查 `LRC_APP_EXE` 是否指向存在的可执行文件、必要时设置 `LRC_APP_ARGS` 与 `LRC_APP_CWD`；也可以设置 `LRC_NO_AUTOSTART=1` 后手动启动应用再重试。
