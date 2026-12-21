# 本地可插拔项目模块

此目录用于放置**仅本机使用、不入库**的项目模块。仓库只跟踪本说明文件；模块内容默认被 `.gitignore` 排除。

## 目录结构

```text
local-projects/
  <module-id>/
    module.json
```

`module.json` 示例（字段均为通用字段，不含任何真实路径）：

```json
{
  "id": "my-project-group",
  "name": "My local projects",
  "enabled": true,
  "projects": [
    {
      "id": "my-project",
      "shortName": "示例",
      "name": "Demo",
      "launchPath": "D:/Apps/Demo",
      "script": "D:/Apps/Demo/start.cmd",
      "resourceDir": "D:/Apps/Demo/output",
      "hidden": false
    }
  ]
}
```

- `id`：字母数字开头，可含 `._-`；用于设置、MCP/CLI 与索引目录，不能与其他项目重复。
- `shortName`：简称（左栏上方大字）；`name`：项目名（左栏下方小字）。两者均必填。
- `launchPath`、`script`、`resourceDir` 可省略；相对路径以 `module.json` 所在目录为基准。
- `enabled: false` 可停用整个模块或单个项目。隐藏/显示开关是**显示状态**，不会卸载模块。
- 删除整个模块目录或 `module.json` 即可卸载；删除单个项目条目即可逐项卸载。运行时在下次读取项目列表时生效（重新打开设置面板/重启应用最稳妥）。

## 本地覆盖层

在应用「项目设置」里修改内嵌项目的名称、路径、脚本、资源目录或隐藏开关时，修改写入 `<userData>/embedded-projects-overrides.json`，**不回写**本目录的 `module.json`。覆盖层与模块定义分离，便于随时升级/替换模块。

## 加载顺序

1. 环境变量 `LRC_LOCAL_PROJECTS_DIR`（显式覆盖，便于测试/便携部署）。
2. 打包后：`<resources>/local-projects/`（由 electron-builder `extraResources` 带入）。
3. 开发模式：仓库根目录 `local-projects/`。

## 仓库与打包边界

- **提交/推送仓库**：不得提交本目录下任何实际 `module.json`、用户覆盖层或模型路径设置。`.gitignore` 已排除这些内容；提交前仍请以 `git status` / `git ls-files` 复核。
- **打包 exe**：`package.json` 的 `extraResources` 会带入 `local-projects/` 目录。若包含内嵌项目，请同时按打包约定在发布配置中填写嵌入打标签模型路径。
