#!/usr/bin/env node
/**
 * 本机资源管理器 · Agent CLI / MCP (stdio)
 * 仅依赖 Node.js 内置模块。MCP 与 CLI 共用同一套工具桥（127.0.0.1 随机端口 + 启动令牌）。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_INFO = { name: 'local-resource-console', version: '0.1.0' };
const TOOL_NAMES = ['list_projects', 'project_control', 'search_tags', 'find_resources', 'search_semantic', 'get_selection', 'get_view', 'list_collections', 'get_collection', 'project_manage', 'get_project_panels', 'manage_project_panels'];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function userDataDir() {
  if (process.env.LRC_USER_DATA) return path.resolve(process.env.LRC_USER_DATA);
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, '本机资源管理器');
  }
  return path.join(os.homedir(), '.config', '本机资源管理器');
}

function bridgeFile() {
  return path.join(userDataDir(), 'agent-bridge.json');
}

function readBridgeInfo() {
  try {
    const raw = JSON.parse(fs.readFileSync(bridgeFile(), 'utf8'));
    if (!raw || typeof raw !== 'object') return null;
    if (!Number.isInteger(raw.port) || raw.port <= 0 || raw.port > 65535) return null;
    if (typeof raw.token !== 'string' || !raw.token) return null;
    return raw;
  } catch {
    return null;
  }
}

async function healthOk(info) {
  if (!info) return false;
  try {
    const res = await fetch(`http://127.0.0.1:${info.port}/health`, {
      method: 'GET',
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) return false;
    const data = await res.json();
    return data?.ok === true && data?.service === 'local-resource-console-agent' && Number(data?.pid) === Number(info.pid);
  } catch {
    return false;
  }
}

function appLaunch() {
  const extraRaw = process.env.LRC_APP_ARGS;
  let extraArgs = [];
  if (extraRaw) {
    try {
      const parsed = JSON.parse(extraRaw);
      if (Array.isArray(parsed) && parsed.every((v) => typeof v === 'string')) extraArgs = parsed;
    } catch { /* ignore invalid override */ }
  }
  const envExe = process.env.LRC_APP_EXE;
  if (envExe) {
    const resolved = path.resolve(envExe);
    return { command: resolved, args: extraArgs, cwd: process.env.LRC_APP_CWD || path.dirname(resolved) };
  }
  const candidates = [
    // packaged: <install>/resources/agent/lrc-agent.mjs -> <install>/本机资源管理器.exe
    path.resolve(__dirname, '..', '..', '本机资源管理器.exe'),
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Programs', 'local-resource-console', '本机资源管理器.exe') : '',
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      if (fs.statSync(candidate).isFile()) return { command: candidate, args: extraArgs, cwd: path.dirname(candidate) };
    } catch { /* next */ }
  }
  return null;
}

let startingBridge = null;

async function ensureBridge() {
  const existing = readBridgeInfo();
  if (existing && await healthOk(existing)) return existing;
  if (startingBridge) return startingBridge;
  startingBridge = (async () => {
    if (process.env.LRC_NO_AUTOSTART === '1') {
      throw new Error(`未连接到本机资源管理器（缺少 ${bridgeFile()}）。请先启动应用，并确认 Agent 面板中的接入开关已打开。`);
    }
    const launch = appLaunch();
    if (!launch) {
      throw new Error('找不到本机资源管理器可执行文件。请先启动应用，或设置环境变量 LRC_APP_EXE 为应用 exe 的绝对路径。');
    }
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    try {
      const child = spawn(launch.command, [...launch.args, '--agent-service'], {
        cwd: launch.cwd,
        env,
        detached: true,
        stdio: 'ignore',
        // 不能给 GUI 子进程设 windowsHide=true：Windows 会把该进程之后创建的窗口也保持在隐藏状态，
        // 导致用户随后双击应用时，后台实例虽然收到 second-instance 却唤不出主窗口。
        windowsHide: false,
      });
      child.on('error', () => { /* 由下面的健康检查统一报错 */ });
      child.unref();
    } catch (err) {
      throw new Error(`无法启动本机资源管理器后台服务：${err?.message || err}`);
    }
    const deadline = Date.now() + 25000;
    while (Date.now() < deadline) {
      await sleep(250);
      const info = readBridgeInfo();
      if (info && await healthOk(info)) return info;
    }
    throw new Error('启动本机资源管理器后台服务超时。请手动启动应用后重试；若应用正在运行旧版本，请先更新并重启。');
  })();
  try {
    return await startingBridge;
  } finally {
    startingBridge = null;
  }
}

async function bridgeRequest(method, route, body, client, timeoutMs = 30000) {
  let info = readBridgeInfo();
  if (!info || !(await healthOk(info))) info = await ensureBridge();
  let response;
  try {
    response = await fetch(`http://127.0.0.1:${info.port}${route}`, {
      method,
      headers: {
        Authorization: `Bearer ${info.token}`,
        'X-LRC-Client': client,
        ...(body !== undefined ? { 'Content-Type': 'application/json; charset=utf-8' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    // 应用可能刚重启，重新读桥信息再给一次机会（不会重复启动运行类操作以外的请求）。
    await sleep(200);
    const retryInfo = readBridgeInfo();
    if (!retryInfo || !(await healthOk(retryInfo))) await ensureBridge();
    const live = readBridgeInfo();
    if (!live || live.port === info.port) {
      throw new Error(`连接本机资源管理器失败：${err?.name === 'TimeoutError' ? '请求超时' : String(err?.message || err)}`);
    }
    response = await fetch(`http://127.0.0.1:${live.port}${route}`, {
      method,
      headers: {
        Authorization: `Bearer ${live.token}`,
        'X-LRC-Client': client,
        ...(body !== undefined ? { 'Content-Type': 'application/json; charset=utf-8' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
  }
  let data = null;
  try { data = await response.json(); } catch { /* non-json */ }
  if (!response.ok || data?.ok === false) {
    throw new Error(data?.message || `本机资源管理器返回 HTTP ${response.status}`);
  }
  return data;
}

/* ============================================================
 * MCP tools
 * ============================================================ */

const TOOLS = [
  {
    name: 'list_projects',
    description: '列出本机资源管理器中的项目（含项目 id、简称 name、项目名 projectName、启动脚本/路径、资源根目录、是否运行中）。只返回用户在应用里添加的项目；先调用它拿到可用 project 值。',
    inputSchema: {
      type: 'object',
      properties: {
        include_hidden: { type: 'boolean', description: '是否列出在应用里设为隐藏的项目，默认 true' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'project_control',
    description: '查看或运行用户添加的任意项目：status 只探测状态；start 按「项目设置」里配置的启动脚本/路径启动；stop 停止本应用启动的进程。project 可传项目 id、简称或项目名。不接受命令行覆盖脚本/端口/模型。',
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'string', description: '项目 id、简称或项目名（均为用户在项目设置里填写的内容）' },
        action: { type: 'string', enum: ['status', 'start', 'stop'], description: '要执行的动作' },
      },
      required: ['project', 'action'],
      additionalProperties: false,
    },
  },
  {
    name: 'search_tags',
    description: '搜索 EmbeddingGemma 2 的媒体标签，返回标签、资源数量以及各项目分布。可先搜标签，再用 find_resources 取实际资源路径。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '标签关键词，可省 #；省略则返回高频标签' },
        project: { type: 'string', description: '可选：只在该项目内汇总，可传 id 或名称' },
        limit: { type: 'number', description: '最多返回多少标签，1–100，默认 30' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'find_resources',
    description: '按媒体标签和/或文件名关键词查找真实资源，返回可读取的绝对路径、file URL、所属项目、标签与大小/时间。标签默认全部命中，可设 match=any。',
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'string', description: '可选：项目 id 或名称；省略则搜索全部未隐藏项目' },
        tags: { type: 'array', items: { type: 'string' }, description: '标签数组，例如 ["风景","国风"]；可省 #' },
        query: { type: 'string', description: '可选：文件名/相对路径/标签中的文本词，多个词按 AND 匹配' },
        match: { type: 'string', enum: ['all', 'any'], description: '多个标签之间全部命中(all，默认)或任一命中(any)' },
        kind: { type: 'string', enum: ['image', 'video', 'audio', 'design', 'model', 'file'], description: '可选：资源类型' },
        limit: { type: 'number', description: '每页条数，1–100，默认 20' },
        offset: { type: 'number', description: '分页偏移，默认 0' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'search_semantic',
    description: '语义搜索：用自然语言描述（如「暗色暖光的海边人像」「机械键盘敲击声」）按向量相似度查找媒体资源，返回按 score 降序的真实文件路径、标签与媒体元数据。需要项目已生成 EmbeddingGemma 2 向量索引；首次查询可能需等本地模型加载数秒。score 是相对排序参考（跨模态阈值未校准），可用 kind 限定类型。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '自然语言描述，最长 2000 字符' },
        project: { type: 'string', description: '可选：项目 id、简称或项目名；省略则搜索所有未隐藏项目' },
        kind: { type: 'string', enum: ['image', 'video', 'audio', 'design', 'model', 'file', 'other'], description: '可选：资源类型' },
        limit: { type: 'number', description: '每页条数 1–100，默认 20' },
        offset: { type: 'number', description: '分页偏移，默认 0' },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_selection',
    description: '读取用户在应用资源区里当前选中的文件（共享工作集，只读）：返回当前项目、选中文件绝对路径/相对路径/类型/大小/标签等。用户界面多选后直接调用即可知道「他说的是哪几张图」。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'get_view',
    description: '读取用户界面此刻的视图上下文（只读、仅内存）：当前项目/文件夹、关键词或语义搜索词、时间/标签筛选、排序、激活的收藏集或规则、筛选后可见项数量与前 N 条资源路径。用于理解「用户现在在看什么范围」。界面未打开时 available=false。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'list_collections',
    description: '列出命名收藏集（id、名称、kind、数量、时间）。kind=static 为固定快照；kind=rule 为智能收藏集（按规则实时求值，count 为 null，规则在 rule 字段）。用 get_collection 取其中资源。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'get_collection',
    description: '按收藏集 id 或名称读取真实资源：静态收藏集逐条校验仍存在且在项目资源根内；智能收藏集（kind=rule）按 项目范围/关键词/标签/类型/时间 规则实时扫描求值。返回路径、相对路径、类型、大小、标签等。',
    inputSchema: {
      type: 'object',
      properties: {
        collection: { type: 'string', description: '收藏集 id 或名称（来自 list_collections）' },
      },
      required: ['collection'],
      additionalProperties: false,
    },
  },
  {
    name: 'project_manage',
    description: '管理项目（对应项目概览）：action=add 新增项目（shortName 简称、name 项目名必填，可带 launchPath/script/resourceDir）；update 修改已填写的字段（project + 任意字段）；hide/show 隐藏或显示项目；delete 直接删除项目（内嵌项目会从本地模块移除，不弹确认）。project 可传 id、简称或项目名。',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['add', 'update', 'hide', 'show', 'delete'], description: '要执行的动作' },
        project: { type: 'string', description: '已有项目 id、简称或项目名；add 不需要' },
        shortName: { type: 'string', description: '简称（左栏上方大字）' },
        name: { type: 'string', description: '项目名（左栏下方小字）' },
        launchPath: { type: 'string', description: '启动路径' },
        script: { type: 'string', description: '启动脚本路径' },
        resourceDir: { type: 'string', description: '资源目录' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_project_panels',
    description: '读取项目的提示词面板与 LoRA 面板内容：返回 tabs（已添加页签）、prompts（id/title/content/previewEnabled/previewPath）与 loras（id/name/previewPath），以及保存所在的安装目录位置。',
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'string', description: '项目 id、简称或项目名' },
      },
      required: ['project'],
      additionalProperties: false,
    },
  },
  {
    name: 'manage_project_panels',
    description: '操作提示词 / LoRA 面板：action=add_tab 添加页签（project + kind=prompt|lora）；save 保存面板（project，可传 tabs、prompts、loras，未传的数组保持原值；传入的数组会整体替换；条目可带 previewSource=本地图片路径 自动复制到安装目录；LoRA 条目可带 triggerWord=触发词、hidden=true 表示在面板中隐藏）；set_preview 设置/更换/清除某个条目的预览图（project, itemType=prompt|lora, itemId, sourcePath；sourcePath 为空字符串表示清除；prompt 可用 previewEnabled 控制启用/隐藏）。返回最新面板内容。',
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'string', description: '项目 id、简称或项目名' },
        action: { type: 'string', enum: ['add_tab', 'save', 'set_preview'] },
        kind: { type: 'string', enum: ['prompt', 'lora'], description: 'add_tab 时必填' },
        tabs: { type: 'array', items: { type: 'string', enum: ['prompt', 'lora'] } },
        prompts: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' }, title: { type: 'string' }, content: { type: 'string' },
              previewEnabled: { type: 'boolean' }, previewPath: { type: 'string' }, previewSource: { type: 'string' },
            },
          },
        },
        loras: {
          type: 'array',
          items: {
            type: 'object',
            properties: { id: { type: 'string' }, name: { type: 'string' }, triggerWord: { type: 'string' }, hidden: { type: 'boolean' }, previewPath: { type: 'string' }, previewSource: { type: 'string' } },
          },
        },
        itemType: { type: 'string', enum: ['prompt', 'lora'] },
        itemId: { type: 'string' },
        sourcePath: { type: 'string' },
        previewEnabled: { type: 'boolean' },
      },
      required: ['project', 'action'],
      additionalProperties: false,
    },
  },
];

async function callMcpTool(name, args = {}) {
  if (name === 'list_projects') {
    const include = args.include_hidden === false ? '0' : '1';
    return bridgeRequest('GET', `/v1/projects?includeHidden=${include}`, undefined, 'mcp', 60000);
  }
  if (name === 'project_control') {
    const unexpected = Object.keys(args).filter((key) => key !== 'project' && key !== 'action');
    if (unexpected.length) throw new Error(`project_control 不接受参数：${unexpected.join('、')}；启停入口只取「项目设置」里保存的启动脚本与路径`);
    if (!args.project) throw new Error('缺少 project 参数');
    if (!['status', 'start', 'stop'].includes(args.action)) throw new Error('action 只支持 status / start / stop');
    return bridgeRequest('POST', '/v1/project-control', {
      projectId: String(args.project),
      action: args.action,
    }, 'mcp', 180000);
  }
  if (name === 'search_tags') {
    return bridgeRequest('POST', '/v1/tags/search', {
      ...(typeof args.query === 'string' ? { query: args.query } : {}),
      ...(typeof args.project === 'string' ? { projectId: args.project } : {}),
      ...(Number.isFinite(Number(args.limit)) ? { limit: Number(args.limit) } : {}),
    }, 'mcp');
  }
  if (name === 'find_resources') {
    return bridgeRequest('POST', '/v1/resources/search', {
      ...(typeof args.project === 'string' && args.project ? { projectId: args.project } : {}),
      ...(Array.isArray(args.tags) ? { tags: args.tags.map((v) => String(v)) } : {}),
      ...(typeof args.query === 'string' ? { query: args.query } : {}),
      ...(typeof args.match === 'string' ? { match: args.match } : {}),
      ...(typeof args.kind === 'string' && args.kind ? { kind: args.kind } : {}),
      ...(Number.isFinite(Number(args.limit)) ? { limit: Number(args.limit) } : {}),
      ...(Number.isFinite(Number(args.offset)) ? { offset: Number(args.offset) } : {}),
    }, 'mcp');
  }
  if (name === 'search_semantic') {
    if (typeof args.query !== 'string' || !args.query.trim()) throw new Error('缺少 query（自然语言描述）');
    return bridgeRequest('POST', '/v1/semantic/search', {
      query: args.query,
      ...(typeof args.project === 'string' && args.project ? { projectId: args.project } : {}),
      ...(typeof args.kind === 'string' && args.kind ? { kind: args.kind } : {}),
      ...(Number.isFinite(Number(args.limit)) ? { limit: Number(args.limit) } : {}),
      ...(Number.isFinite(Number(args.offset)) ? { offset: Number(args.offset) } : {}),
    }, 'mcp', 180000);
  }
  if (name === 'get_selection') {
    return bridgeRequest('GET', '/v1/selection', undefined, 'mcp', 30000);
  }
  if (name === 'get_view') {
    return bridgeRequest('GET', '/v1/view', undefined, 'mcp', 30000);
  }
  if (name === 'list_collections') {
    return bridgeRequest('GET', '/v1/collections', undefined, 'mcp', 30000);
  }
  if (name === 'get_collection') {
    if (typeof args.collection !== 'string' || !args.collection.trim()) throw new Error('缺少 collection（收藏集 id 或名称）');
    return bridgeRequest('POST', '/v1/collections/items', { collection: args.collection }, 'mcp', 30000);
  }
  if (name === 'project_manage') {
    const payload = { action: args.action };
    if (args.project !== undefined) payload.project = args.project;
    for (const key of ['shortName', 'name', 'launchPath', 'script', 'resourceDir']) {
      if (args[key] !== undefined) payload[key] = args[key];
    }
    return bridgeRequest('POST', '/v1/projects/manage', payload, 'mcp', 60000);
  }
  if (name === 'get_project_panels') {
    if (typeof args.project !== 'string' || !args.project.trim()) throw new Error('缺少 project（项目 id、简称或项目名）');
    return bridgeRequest('POST', '/v1/project-panels/get', { project: args.project }, 'mcp', 30000);
  }
  if (name === 'manage_project_panels') {
    if (typeof args.project !== 'string' || !args.project.trim()) throw new Error('缺少 project（项目 id、简称或项目名）');
    return bridgeRequest('POST', '/v1/project-panels/manage', { ...args }, 'mcp', 30000);
  }
  throw new Error(`未知工具「${name}」；可用：${TOOL_NAMES.join(', ')}`);
}

function sendMcp(message) {
  process.stdout.write(JSON.stringify(message) + '\n');
}

async function handleMcpRequest(msg) {
  const { id, method, params } = msg;
  if (method === 'initialize') {
    const ver = params?.protocolVersion || '2025-06-18';
    return {
      jsonrpc: '2.0', id,
      result: {
        protocolVersion: ver,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: '本机资源管理器：先 list_projects 获取项目 id/名称；用 project_control 的 status/start/stop 查看或运行项目；用 project_manage 新增/修改/隐藏/删除项目；用 get_project_panels 读取提示词与 LoRA 面板，用 manage_project_panels 添加页签、保存提示词/LoRA、导入或清除预览图；用 search_tags 搜索媒体标签，再用 find_resources 取真实绝对路径；用 search_semantic 按自然语言语义找资源；用 get_selection 读取用户在界面当前选中的文件，用 get_view 读取用户此刻的视图上下文（项目/文件夹/搜索/筛选/收藏集/可见项前 N 条），用 list_collections / get_collection 读取智能或静态收藏集。当本机资源管理器未启动时，首次调用会自动启动后台服务。',
      },
    };
  }
  if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
  if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
  if (method === 'tools/call') {
    const name = params?.name;
    const args = params?.arguments || {};
    try {
      const payload = await callMcpTool(name, args);
      return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(payload) }], isError: false } };
    } catch (err) {
      return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: `错误：${err?.message || err}` }], isError: true } };
    }
  }
  return { jsonrpc: '2.0', id: id ?? null, error: { code: -32601, message: `Method not found: ${method}` } };
}

function runMcp() {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', (line) => {
    const text = line.trim();
    if (!text) return;
    let msg;
    try { msg = JSON.parse(text); } catch {
      sendMcp({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      return;
    }
    if (msg.id === undefined || msg.id === null) {
      // notifications/initialized、notifications/cancelled 等 JSON-RPC 通知不回复
      return;
    }
    void handleMcpRequest(msg)
      .then((reply) => sendMcp(reply))
      .catch((err) => sendMcp({ jsonrpc: '2.0', id: msg.id ?? null, error: { code: -32603, message: String(err?.message || err) } }));
  });
  rl.on('close', () => process.exit(0));
  process.on('uncaughtException', (err) => {
    process.stderr.write(`[lrc-agent] uncaught: ${err?.stack || err}\n`);
  });
  return new Promise(() => { /* keep process alive until stdin closes */ });
}

/* ============================================================
 * CLI
 * ============================================================ */

const BOOLEAN_FLAGS = new Set(['json', 'any', 'visible', 'help']);
const MULTI_FLAGS = new Set(['tag']);
const VALUE_FLAGS = new Set(['project', 'limit', 'offset', 'query', 'kind', 'short_name', 'name', 'launch_path', 'script', 'resource_dir', 'tabs', 'prompts', 'loras', 'item_type', 'item_id', 'source']);

function parseCli(tokens) {
  const opts = { _: [] };
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token === '-h') { opts.help = true; continue; }
    if (!token.startsWith('--')) { opts._.push(token); continue; }
    const eq = token.indexOf('=');
    const key = (eq >= 0 ? token.slice(2, eq) : token.slice(2)).replace(/-/g, '_');
    if (BOOLEAN_FLAGS.has(key)) { opts[key] = true; continue; }
    if (!MULTI_FLAGS.has(key) && !VALUE_FLAGS.has(key)) throw new Error(`未知选项 --${key}。运行 node lrc-agent.mjs help 查看用法。`);
    let value;
    if (eq >= 0) value = token.slice(eq + 1);
    else {
      if (i + 1 >= tokens.length) throw new Error(`参数 --${key} 缺少值`);
      value = tokens[++i];
    }
    if (MULTI_FLAGS.has(key)) (opts[key] ||= []).push(value);
    else opts[key] = value;
  }
  return opts;
}

function numberOpt(value) {
  if (value === undefined || value === null || value === '') return undefined;
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error(`需要数字，收到 ${value}`);
  return n;
}

function readJsonArg(value, label) {
  let text = String(value ?? '').trim();
  if (!text) throw new Error(`缺少 ${label}`);
  if (text.startsWith('@')) text = fs.readFileSync(text.slice(1), 'utf8');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${label} 不是合法 JSON（可传 JSON 字符串，或以 @文件路径 读取文件）`);
  }
}

function printHumanPanels(result) {
  const p = result.project || {};
  console.log(`项目：${p.name || p.id}${p.projectName ? ` · ${p.projectName}` : ''}  [${p.id}]`);
  console.log(`页签：${(result.panels?.tabs || []).join(', ') || '（无）'} · 提示词 ${result.panels?.prompts?.length || 0} 条 · LoRA ${result.panels?.loras?.length || 0} 个`);
  (result.panels?.prompts || []).forEach((item, i) => {
    console.log(`提示词 ${i + 1}. ${item.title || '（无标题）'}  [${item.id}]  预览${item.previewEnabled ? '启用' : '隐藏'}`);
    if (item.content) console.log(`   ${item.content}`);
    if (item.previewPath) console.log(`   预览图：${item.previewPath}`);
  });
  (result.panels?.loras || []).forEach((item, i) => {
    console.log(`LoRA ${i + 1}. ${item.name || '（未命名）'}  [${item.id}]${item.hidden ? '  [已隐藏]' : ''}`);
    if (item.triggerWord) console.log(`   触发词：${item.triggerWord}`);
    if (item.previewPath) console.log(`   预览图：${item.previewPath}`);
  });
  if (result.storage?.file) console.log(`存储：${result.storage.file}`);
}

function printHumanProjects(result) {
  console.log(`项目 ${result.projects.length} 个 · 运行中 ${result.runningCount} 个`);
  for (const p of result.projects) {
    const flags = [p.running ? '运行中' : '未运行'];
    if (p.hidden) flags.push('已隐藏');
    if (p.source === 'custom-resource') flags.push('自定义资源');
    const title = p.projectName && p.projectName !== p.name ? `${p.name} · ${p.projectName}` : p.name;
    console.log(`${p.running ? '●' : '○'} ${title}  [${p.id}]  ${flags.join(' · ')}`);
    if (p.resourceDir) console.log(`    资源：${p.resourceDir}${p.resourceRootExists ? '' : '  (未找到)'}`);
    if (p.script) console.log(`    脚本：${p.script}`);
    else if (p.launchPath) console.log(`    启动：${p.launchPath}`);
    if (p.detail) console.log(`    详情：${p.detail}`);
  }
}

function printHumanTags(result) {
  console.log(`标签 ${result.totalTags} 个 · 已索引资源 ${result.totalResources} 个路径${result.query ? ` · 匹配当前搜索 ${result.matchedTags} 个` : ''}`);
  for (const tag of result.tags) {
    const where = tag.projects.map((p) => `${p.name} ${p.count}`).join('、');
    console.log(`${tag.label}  ${tag.count} 次${where ? `  (${where})` : ''}`);
  }
}

function printHumanResources(result) {
  console.log(`找到 ${result.total} 个资源${result.total ? ` · 本页 ${result.returned} 个（offset ${result.offset}${result.hasMore ? '，还有更多' : ''}）` : ''}`);
  result.results.forEach((item, index) => {
    console.log(`${result.offset + index + 1}. [${item.projectName}] ${item.relativePath}  (${item.kind}, ${item.size} B)`);
    console.log(`   标签：${item.tags.join(' ') || '（无）'}`);
    console.log(`   路径：${item.path}`);
  });
}

function printHumanSemantic(result) {
  console.log(`语义搜索「${result.query}」命中 ${result.total} 个资源${result.total ? ` · 本页 ${result.returned} 个` : ''}`);
  result.results.forEach((item, index) => {
    console.log(`${result.offset + index + 1}. [${Number(item.score).toFixed(3)}] [${item.projectName}] ${item.relativePath} (${item.kind}, ${item.size} B)`);
    console.log(`   标签：${item.tags.join(' ') || '（无）'}`);
    console.log(`   路径：${item.path}`);
  });
}

function printHumanResourceItems(result, heading) {
  console.log(heading);
  result.items.forEach((item, index) => {
    console.log(`${index + 1}. [${item.projectName}] ${item.relativePath} (${item.kind}, ${item.size} B)`);
    console.log(`   标签：${item.tags.join(' ') || '（无）'}`);
    console.log(`   路径：${item.path}`);
  });
  if (!result.count) console.log('（没有可用项）');
}

function printHumanCollections(result) {
  console.log(`收藏集 ${result.total} 个`);
  result.collections.forEach((c) => console.log(c.kind === 'rule'
    ? `- ${c.name}  [${c.id}]  [规则] 实时求值 · 更新于 ${c.updatedAt}`
    : `- ${c.name}  [${c.id}]  ${c.count} 项 · 更新于 ${c.updatedAt}`));
  if (!result.total) console.log('（还没有收藏集：在应用里勾选资源后点「存为收藏集」）');
}

function printHumanView(v) {
  if (!v || !v.available) {
    console.log(v?.note || '当前没有可用的界面视图（应用界面未打开或尚未同步）');
    return;
  }
  const col = v.activeCollection ? ` · 收藏集「${v.activeCollection.name}」${v.activeCollection.kind === 'rule' ? '（规则）' : ''}` : '';
  console.log(`当前视图 · 项目 ${v.projectName || v.projectId}${v.folder ? ' / ' + v.folder : ' / 根目录'}${col}`);
  console.log(`搜索：${v.search ? `[${v.searchMode === 'semantic' ? '语义' : '关键词'}] ${v.search}` : '（无）'} · 时间筛选：${v.timeFilter || '不限'} · 标签筛选：${v.tagFilter || '无'} · 排序：${v.sortMode}`);
  console.log(`可见项 ${v.visibleCount} 条${v.items?.length ? ` · 下列前 ${v.items.length} 条` : ''}`);
  (v.items || []).forEach((it, i) => console.log(`${i + 1}. ${it.name}${it.kind ? ` (${it.kind})` : ''} · ${it.path}`));
  if (v.semantic && v.semantic.skipped) console.log(`语义查询跳过：过期 ${v.semantic.skipped.stale} · 缺失 ${v.semantic.skipped.missing}`);
}

const HELP = `本机资源管理器 · Agent CLI（与 MCP 共用同一工具桥）

用法：
  node lrc-agent.mjs <命令> [选项]

命令：
  projects [--visible] [--json]                 列出项目、资源根和运行状态
  status <项目> [--json]                        只探测运行状态
  start <项目> [--json]                       按「项目设置」中配置的启动脚本启动
  stop <项目> [--json]
  tags [关键词] [--project <项目>] [--limit N] [--json]
                                                搜索 EmbeddingGemma 2 媒体标签
  search [--tag <标签>]... [--project <项目>] [--query <文本>] [--any]
         [--kind image|video|audio|design|model|file] [--limit N] [--offset N] [--json]
                                                按标签/文件名查真实资源路径
  semantic <自然语言描述> [--project <项目>] [--kind image|video|audio|design|model|file|other]
           [--limit N] [--offset N] [--json]
                                                 语义搜索（按向量相似度排序；需已生成索引）
  selection [--json]                            查看当前界面选中的资源（共享工作集）
  view [--json]                                 查看当前界面视图上下文（项目/文件夹/搜索/筛选/收藏集/可见项前 N 条）
  collections [--json]                          列出收藏集（静态快照 + 规则收藏集）
  collection <收藏集id或名称> [--json]          取收藏集里的资源（规则收藏集实时求值）
  project-add --short-name <简称> --name <项目名> [--launch-path <路径>] [--script <脚本>] [--resource-dir <目录>] [--json]
                                                新增项目（简称与项目名必填）
  project-update <项目> [--short-name <简称>] [--name <项目名>] [--launch-path <路径>] [--script <脚本>] [--resource-dir <目录>] [--json]
                                                修改已有项目（内嵌项目也可改）
  project-hide <项目> [--json]                  隐藏项目（不删除）
  project-show <项目> [--json]                  显示已隐藏项目
  project-delete <项目> [--json]                直接删除项目（内嵌项目从本地模块移除）
  panels <项目> [--json]                        读取提示词 / LoRA 面板
  panel-add <项目> <prompt|lora> [--json]       添加提示词 / LoRA 页签
  panel-save <项目> [--tabs prompt,lora] [--prompts <JSON|@文件>] [--loras <JSON|@文件>] [--json]
                                                保存提示词 / LoRA 面板（未传的数组保持原值）
  panel-preview <项目> <prompt|lora> <条目id> [--source <图片路径>] [--json]
                                                导入/更换预览图；--source 为空表示清除
  mcp                                           以 stdio JSON-RPC 提供 MCP 工具（给 DSH 连接）
  health [--json]                               查看本地桥是否在线
  help                                          显示本帮助

项目可传 id、简称或项目名。省略 --project 的标签搜索覆盖所有未隐藏项目。
项目列表只含用户在应用「项目设置」里添加的项目；启停只使用已保存的启动脚本与路径，
不接受从命令行或 MCP 临时指定脚本、端口或模型。
MCP 工具：list_projects · project_control · search_tags · find_resources · search_semantic · get_selection · get_view · list_collections · get_collection · project_manage · get_project_panels · manage_project_panels。
若应用未启动，首次调用会尝试自动启动其后台服务（--agent-service）。
`;

async function runCli(argv) {
  const [command = 'help', ...rest] = argv;
  if (command === 'help' || command === '--help' || command === '-h') { console.log(HELP); return; }
  if (command === 'mcp') { await runMcp(); return; }
  if (command === 'status' || command === 'start' || command === 'stop') {
    for (const arg of rest) {
      const flag = arg.split('=')[0];
      if (flag === '--script' || flag === '--port' || flag === '--model') {
        throw new Error(`未知选项 ${flag}。运行 node lrc-agent.mjs help 查看用法。`);
      }
    }
  }
  const opts = parseCli(rest);
  if (command === 'projects') {
    const include = opts.visible ? '0' : '1';
    const result = await bridgeRequest('GET', `/v1/projects?includeHidden=${include}`, undefined, 'cli', 90000);
    if (opts.json) console.log(JSON.stringify(result, null, 2));
    else printHumanProjects(result);
    return;
  }
  if (command === 'health') {
    const info = readBridgeInfo();
    if (!info || !(await healthOk(info))) {
      console.error('本地桥未连接：请先启动本机资源管理器。');
      process.exitCode = 1;
      return;
    }
    const result = { ok: true, port: info.port, pid: info.pid, startedAt: info.startedAt, userData: userDataDir() };
    if (opts.json) console.log(JSON.stringify(result, null, 2));
    else console.log(`本地桥在线 · 127.0.0.1:${info.port} · PID ${info.pid} · 数据 ${userDataDir()}`);
    return;
  }
  if (command === 'status' || command === 'start' || command === 'stop') {
    const project = opts._[0];
    if (!project) throw new Error(`用法：${command} <项目 id 或名称>`);
    const body = {
      projectId: project,
      action: command === 'status' ? 'status' : command,
    };
    const result = await bridgeRequest('POST', '/v1/project-control', body, 'cli', 180000);
    if (opts.json) console.log(JSON.stringify(result, null, 2));
    else console.log(`${result.name}  [${result.projectId}]  ${result.running ? '运行中' : '未运行'}${result.message ? ` · ${result.message}` : ''}${result.detail ? ` · ${result.detail}` : ''}`);
    return;
  }
  if (command === 'tags') {
    const result = await bridgeRequest('POST', '/v1/tags/search', {
      ...(opts._[0] ? { query: opts._[0] } : {}),
      ...(opts.project ? { projectId: opts.project } : {}),
      ...(numberOpt(opts.limit) !== undefined ? { limit: numberOpt(opts.limit) } : {}),
    }, 'cli');
    if (opts.json) console.log(JSON.stringify(result, null, 2));
    else printHumanTags(result);
    return;
  }
  if (command === 'search' || command === 'find') {
    const result = await bridgeRequest('POST', '/v1/resources/search', {
      ...(opts.project ? { projectId: opts.project } : {}),
      ...(opts.tag && opts.tag.length ? { tags: opts.tag } : {}),
      ...(opts.query || opts._[0] ? { query: String(opts.query || opts._[0]) } : {}),
      ...(opts.any ? { match: 'any' } : {}),
      ...(opts.kind ? { kind: opts.kind } : {}),
      ...(numberOpt(opts.limit) !== undefined ? { limit: numberOpt(opts.limit) } : {}),
      ...(numberOpt(opts.offset) !== undefined ? { offset: numberOpt(opts.offset) } : {}),
    }, 'cli', 90000);
    if (opts.json) console.log(JSON.stringify(result, null, 2));
    else printHumanResources(result);
    return;
  }
  if (command === 'semantic') {
    const query = opts.query || opts._[0];
    if (!query) throw new Error('用法：semantic <自然语言描述> [--project <项目>] [--kind <类型>] [--limit N]');
    const result = await bridgeRequest('POST', '/v1/semantic/search', {
      query: String(query),
      ...(opts.project ? { projectId: opts.project } : {}),
      ...(opts.kind ? { kind: opts.kind } : {}),
      ...(numberOpt(opts.limit) !== undefined ? { limit: numberOpt(opts.limit) } : {}),
      ...(numberOpt(opts.offset) !== undefined ? { offset: numberOpt(opts.offset) } : {}),
    }, 'cli', 180000);
    if (opts.json) console.log(JSON.stringify(result, null, 2));
    else printHumanSemantic(result);
    return;
  }
  if (command === 'selection' || command === 'selected') {
    const result = await bridgeRequest('GET', '/v1/selection', undefined, 'cli', 30000);
    if (opts.json) console.log(JSON.stringify(result, null, 2));
    else {
      const where = result.project ? `${result.project.name}${result.project.projectName ? ` · ${result.project.projectName}` : ''}` : '（无项目）';
      printHumanResourceItems(result, `当前选中（共享工作集）· 项目 ${where} · ${result.count}/${result.selectedCount} 个可用${result.missing ? ` · ${result.missing} 个已失效` : ''}${result.note ? ` · ${result.note}` : ''}`);
    }
    return;
  }
  if (command === 'view') {
    const result = await bridgeRequest('GET', '/v1/view', undefined, 'cli', 30000);
    if (opts.json) console.log(JSON.stringify(result, null, 2));
    else printHumanView(result);
    return;
  }
  if (command === 'collections') {
    const result = await bridgeRequest('GET', '/v1/collections', undefined, 'cli', 30000);
    if (opts.json) console.log(JSON.stringify(result, null, 2));
    else printHumanCollections(result);
    return;
  }
  if (command === 'collection') {
    const ref = opts._[0];
    if (!ref) throw new Error('用法：collection <收藏集id或名称> [--json]');
    const result = await bridgeRequest('POST', '/v1/collections/items', { collection: ref }, 'cli', 30000);
    if (opts.json) console.log(JSON.stringify(result, null, 2));
    else if (result.collection.kind === 'rule') {
      printHumanResourceItems(result, `规则收藏集「${result.collection.name}」[${result.collection.id}] · 实时命中 ${result.count} 个${result.truncated ? ' · 已达扫描上限' : ''}`);
    } else {
      printHumanResourceItems(result, `收藏集「${result.collection.name}」[${result.collection.id}] · ${result.count}/${result.collection.storedCount} 个可用${result.missing ? ` · ${result.missing} 个已失效` : ''}`);
    }
    return;
  }
  if (command === 'project-add') {
    const result = await bridgeRequest('POST', '/v1/projects/manage', {
      action: 'add',
      ...(opts.short_name !== undefined ? { shortName: opts.short_name } : {}),
      ...(opts.name !== undefined ? { name: opts.name } : {}),
      ...(opts.launch_path !== undefined ? { launchPath: opts.launch_path } : {}),
      ...(opts.script !== undefined ? { script: opts.script } : {}),
      ...(opts.resource_dir !== undefined ? { resourceDir: opts.resource_dir } : {}),
    }, 'cli', 60000);
    if (opts.json) console.log(JSON.stringify(result, null, 2));
    else console.log(`已添加项目：${result.project?.name || ''}${result.project?.projectName ? ` · ${result.project.projectName}` : ''}  [${result.project?.id || ''}]`);
    return;
  }
  if (command === 'project-update') {
    const project = opts._[0] ?? opts.project;
    if (!project) throw new Error('用法：project-update <项目> [--short-name <简称>] [--name <项目名>] [--launch-path <路径>] [--script <脚本>] [--resource-dir <目录>] [--json]');
    const body = { action: 'update', project };
    const mapping = { short_name: 'shortName', name: 'name', launch_path: 'launchPath', script: 'script', resource_dir: 'resourceDir' };
    for (const [flag, key] of Object.entries(mapping)) {
      if (opts[flag] !== undefined) body[key] = opts[flag];
    }
    if (Object.keys(body).length === 2) throw new Error('project-update 至少提供 --short-name / --name / --launch-path / --script / --resource-dir 之一');
    const result = await bridgeRequest('POST', '/v1/projects/manage', body, 'cli', 60000);
    if (opts.json) console.log(JSON.stringify(result, null, 2));
    else console.log(`已保存项目：${result.name}  [${result.projectId}]`);
    return;
  }
  if (command === 'project-hide' || command === 'project-show' || command === 'project-delete') {
    const project = opts._[0] ?? opts.project;
    if (!project) throw new Error(`用法：${command} <项目> [--json]`);
    const action = command === 'project-hide' ? 'hide' : command === 'project-show' ? 'show' : 'delete';
    const result = await bridgeRequest('POST', '/v1/projects/manage', { action, project }, 'cli', 60000);
    if (opts.json) console.log(JSON.stringify(result, null, 2));
    else if (action === 'delete') console.log(`已删除项目：${result.name}  [${result.projectId}]`);
    else console.log(`${action === 'hide' ? '已隐藏' : '已显示'}：${result.name}  [${result.projectId}]`);
    return;
  }
  if (command === 'panels') {
    const project = opts._[0] ?? opts.project;
    if (!project) throw new Error('用法：panels <项目> [--json]');
    const result = await bridgeRequest('POST', '/v1/project-panels/get', { project }, 'cli', 30000);
    if (opts.json) console.log(JSON.stringify(result, null, 2));
    else printHumanPanels(result);
    return;
  }
  if (command === 'panel-add') {
    const project = opts._[0] ?? opts.project;
    const kind = opts._[1] ?? opts.kind;
    if (!project || (kind !== 'prompt' && kind !== 'lora')) throw new Error('用法：panel-add <项目> <prompt|lora> [--json]');
    const result = await bridgeRequest('POST', '/v1/project-panels/manage', { project, action: 'add_tab', kind }, 'cli', 30000);
    if (opts.json) console.log(JSON.stringify(result, null, 2));
    else console.log(`已添加${kind === 'prompt' ? '提示词' : 'LoRA'}面板：${result.project?.name || project}`);
    return;
  }
  if (command === 'panel-save') {
    const project = opts._[0] ?? opts.project;
    if (!project) throw new Error('用法：panel-save <项目> [--tabs prompt,lora] [--prompts <JSON|@文件>] [--loras <JSON|@文件>] [--json]');
    const body = { project, action: 'save' };
    if (opts.tabs !== undefined) body.tabs = String(opts.tabs).split(',').map((s) => s.trim()).filter(Boolean);
    if (opts.prompts !== undefined) body.prompts = readJsonArg(opts.prompts, '--prompts');
    if (opts.loras !== undefined) body.loras = readJsonArg(opts.loras, '--loras');
    if (body.tabs === undefined && body.prompts === undefined && body.loras === undefined) {
      throw new Error('panel-save 至少提供 --tabs / --prompts / --loras 之一');
    }
    const result = await bridgeRequest('POST', '/v1/project-panels/manage', body, 'cli', 60000);
    if (opts.json) console.log(JSON.stringify(result, null, 2));
    else console.log(`已保存面板：${result.project?.name || project} · 提示词 ${result.panels?.prompts?.length || 0} 条 · LoRA ${result.panels?.loras?.length || 0} 个`);
    return;
  }
  if (command === 'panel-preview') {
    const project = opts._[0] ?? opts.project;
    const itemType = opts._[1] ?? opts.item_type;
    const itemId = opts._[2] ?? opts.item_id;
    if (!project || (itemType !== 'prompt' && itemType !== 'lora') || !itemId) {
      throw new Error('用法：panel-preview <项目> <prompt|lora> <条目id> [--source <图片路径>] [--json]');
    }
    const result = await bridgeRequest('POST', '/v1/project-panels/manage', {
      project, action: 'set_preview', itemType, itemId, sourcePath: opts.source ?? '',
    }, 'cli', 60000);
    if (opts.json) console.log(JSON.stringify(result, null, 2));
    else console.log(`${opts.source ? '已设置预览图' : '已清除预览图'}：${itemId}`);
    return;
  }
  throw new Error(`未知命令「${command}」。运行 node lrc-agent.mjs help 查看用法。`);
}

runCli(process.argv.slice(2)).catch((err) => {
  process.stderr.write(`[lrc-agent] ${err?.message || err}\n`);
  process.exitCode = 1;
});
