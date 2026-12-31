/* Agent CLI / MCP 真实端到端校验：
 * 用隔离 userData 启动构建后的 Electron 后台服务，真实执行启停、标签检索、开关拒绝与自动拉起。
 * 用法：node scripts/verify-agent-e2e.cjs（先 npm run build）
 */
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const ELECTRON = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const AGENT = path.join(ROOT, 'agent', 'lrc-agent.mjs');
const PROJECT_ID = 'proj-lrc-agent-e2e';
const TEMP = path.join(os.tmpdir(), `lrc-agent-e2e-${process.pid}-${Date.now()}`);
const USER_DATA = path.join(TEMP, 'userData');
const RESOURCES = path.join(TEMP, 'resources');
const checks = [];
const cleanupPids = new Set();
const originalPath = process.env.PATH;

function record(name, ok, detail) {
  checks.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} :: ${JSON.stringify(detail)}`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(fn, timeoutMs = 30000, intervalMs = 200) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (err) { lastError = err; }
    await sleep(intervalMs);
  }
  throw new Error(`waitFor timeout${lastError ? `: ${lastError.message}` : ''}`);
}

function killTree(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return;
  try { spawnSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 8000 }); } catch { /* ignore */ }
}

function isAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (err) { return err?.code === 'EPERM'; }
}

function cleanEnv(extra = {}) {
  // 通用端到端测试使用空的本地模块目录，不依赖（也不会读取）当前仓库可能存在的本机私有模块。
  const env = { ...process.env, LRC_LOCAL_PROJECTS_DIR: path.join(TEMP, 'no-local-projects'), LRC_PANEL_DATA_DIR: path.join(TEMP, 'installData'), ...extra };
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

function runCli(args, extraEnv = {}, timeoutMs = 40000) {
  return new Promise((resolve) => {
    const env = cleanEnv({ LRC_USER_DATA: USER_DATA, LRC_NO_AUTOSTART: '1', ...extraEnv });
    if (extraEnv.LRC_NO_AUTOSTART === undefined && extraEnv.LRC_APP_EXE) delete env.LRC_NO_AUTOSTART;
    const child = spawn(process.execPath, [AGENT, ...args], { cwd: ROOT, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; killTree(child.pid); }, timeoutMs);
    child.stdout.setEncoding('utf8'); child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.setEncoding('utf8'); child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (err) => { stderr += String(err); });
    child.on('close', (code) => {
      clearTimeout(timer);
      let json = null;
      try { json = JSON.parse(stdout); } catch { /* text output */ }
      resolve({ code, stdout, stderr, json, timedOut });
    });
  });
}

class McpClient {
  constructor() {
    this.nextId = 1;
    this.pending = new Map();
    this.buffer = '';
    this.stderr = '';
    this.child = spawn(process.execPath, [AGENT, 'mcp'], {
      cwd: ROOT,
      env: cleanEnv({ LRC_USER_DATA: USER_DATA, LRC_NO_AUTOSTART: '1' }),
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.child.stdout.setEncoding('utf8');
    this.child.stderr.setEncoding('utf8');
    this.child.stderr.on('data', (d) => { this.stderr += d; });
    this.child.stdout.on('data', (d) => {
      this.buffer += d;
      while (this.buffer.includes('\n')) {
        const idx = this.buffer.indexOf('\n');
        const line = this.buffer.slice(0, idx).trim();
        this.buffer = this.buffer.slice(idx + 1);
        if (!line) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg.id !== undefined && this.pending.has(msg.id)) {
          const { resolve, reject, timer } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          clearTimeout(timer);
          if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
          else resolve(msg.result);
        }
      }
    });
  }

  request(method, params, timeoutMs = 40000) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`MCP timeout: ${method}`)); }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) })}\n`);
    });
  }

  notify(method, params) {
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, ...(params === undefined ? {} : { params }) })}\n`);
  }

  async callTool(name, args) {
    const result = await this.request('tools/call', { name, arguments: args });
    let payload = null;
    try { payload = JSON.parse(result.content[0].text); } catch { payload = result.content[0].text; }
    return { isError: !!result.isError, payload, raw: result };
  }

  close() {
    try { this.child.stdin.end(); } catch { /* ignore */ }
    killTree(this.child.pid);
  }
}

function prepareFixtures() {
  fs.mkdirSync(USER_DATA, { recursive: true });
  fs.mkdirSync(path.join(RESOURCES, 'sub'), { recursive: true });
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  fs.writeFileSync(path.join(RESOURCES, '风景.png'), png);
  fs.writeFileSync(path.join(RESOURCES, '人物.png'), png);
  fs.writeFileSync(path.join(RESOURCES, 'sub', '国风建筑.png'), png);
  fs.writeFileSync(path.join(RESOURCES, '片段.wav'), 'RIFF-mock-audio');
  const now = new Date();
  [['风景.png', 3], ['人物.png', 2], ['sub/国风建筑.png', 1], ['片段.wav', 4]].forEach(([rel, sec]) => {
    const t = new Date(now.getTime() - sec * 1000);
    try { fs.utimesSync(path.join(RESOURCES, rel.replace(/\//g, path.sep)), t, t); } catch { /* ignore */ }
  });
  fs.writeFileSync(path.join(TEMP, 'keepalive.cmd'), '@echo off\r\ntitle lrc-agent-e2e-service\r\nping -n 180 127.0.0.1 >nul\r\n');
  fs.writeFileSync(path.join(USER_DATA, 'project-config.json'), JSON.stringify({
    version: 2,
    custom: [{
      id: PROJECT_ID,
      shortName: 'Agent 测试项目',
      name: 'E2E 脚本',
      script: path.join(TEMP, 'keepalive.cmd'),
      launchPath: RESOURCES,
      resourceDir: RESOURCES,
      hidden: false,
    }],
  }, null, 2));
  fs.writeFileSync(path.join(USER_DATA, 'agent-config.json'), JSON.stringify({
    version: 1, name: '测试助手', mcpEnabled: true, cliEnabled: true, tagSearchEnabled: true,
  }, null, 2));
  const indexDir = path.join(USER_DATA, 'embed', 'index', PROJECT_ID);
  fs.mkdirSync(indexDir, { recursive: true });
  fs.writeFileSync(path.join(indexDir, 'tags.json'), JSON.stringify({
    byPath: {
      '风景.png': ['#风景', '#自然'],
      '人物.png': ['#人物', '#自然'],
      'sub/国风建筑.png': ['#风景', '#国风', '#建筑'],
      'sub/不存在.png': ['#风景'],
      '片段.wav': ['#音效', '#风景'],
    },
    counts: { '#风景': 4, '#自然': 2, '#人物': 1, '#国风': 1, '#建筑': 1, '#音效': 1 },
    updatedAt: Date.now(),
    root: RESOURCES,
  }, null, 2));
  // embedTags 用 meta.json 的 root 把 tags.json 的相对路径解析成绝对路径（智能收藏集按标签筛选时使用）。
  fs.writeFileSync(path.join(indexDir, 'meta.json'), JSON.stringify({ root: RESOURCES, files: {} }, null, 2));
}

async function bridgeHealth(userData = USER_DATA) {
  try {
    const info = JSON.parse(fs.readFileSync(path.join(userData, 'agent-bridge.json'), 'utf8'));
    const res = await fetch(`http://127.0.0.1:${info.port}/health`, { signal: AbortSignal.timeout(1200) });
    const data = await res.json();
    if (data?.ok && data.service === 'local-resource-console-agent' && Number(data.pid) === Number(info.pid)) return info;
  } catch { /* not ready */ }
  return null;
}

function readBridge(userData = USER_DATA) {
  return JSON.parse(fs.readFileSync(path.join(userData, 'agent-bridge.json'), 'utf8'));
}

function writeAgentConfig(patch) {
  const current = JSON.parse(fs.readFileSync(path.join(USER_DATA, 'agent-config.json'), 'utf8'));
  fs.writeFileSync(path.join(USER_DATA, 'agent-config.json'), JSON.stringify({ ...current, ...patch }, null, 2));
}

async function rawRequest(route, options = {}) {
  const info = readBridge();
  return fetch(`http://127.0.0.1:${info.port}${route}`, {
    ...options,
    headers: { ...(options.headers || {}), ...(options.withAuth === false ? {} : { Authorization: `Bearer ${info.token}`, 'X-LRC-Client': 'cli' }) },
  });
}

async function main() {
  if (!fs.existsSync(ELECTRON)) throw new Error(`Electron 构建缺失：${ELECTRON}`);
  if (!fs.existsSync(path.join(ROOT, 'dist-electron', 'main.cjs'))) throw new Error('请先 npm run build');
  prepareFixtures();

  let manual = null;
  let manualLogs = '';
  let mcp = null;
  try {
    manual = spawn(ELECTRON, [ROOT, '--agent-service'], {
      cwd: ROOT,
      env: cleanEnv({ LRC_USER_DATA: USER_DATA }),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    cleanupPids.add(manual.pid);
    manual.stdout.setEncoding('utf8'); manual.stdout.on('data', (d) => { manualLogs += d; });
    manual.stderr.setEncoding('utf8'); manual.stderr.on('data', (d) => { manualLogs += d; });
    const info = await waitFor(() => bridgeHealth(), 30000);
    const health = await (await fetch(`http://127.0.0.1:${info.port}/health`)).json();
    record('隔离后台服务启动并写出受令牌保护的本地桥', health.ok === true && health.pid === info.pid && info.token.length >= 32 && manual.exitCode === null, { pid: info.pid, port: info.port, service: health.service });

    const unauth = await fetch(`http://127.0.0.1:${info.port}/v1/projects`);
    const unauthBody = await unauth.json();
    record('缺少令牌的本地桥调用被 401 拒绝', unauth.status === 401 && unauthBody.error === 'UNAUTHORIZED', { status: unauth.status, error: unauthBody.error });

    const projects = await runCli(['projects', '--visible', '--json']);
    record('CLI projects 返回隔离测试项目及资源根', projects.code === 0 && projects.json?.projects?.length === 1 && projects.json.projects[0].id === PROJECT_ID && projects.json.projects[0].resourceDir === RESOURCES && projects.json.projects[0].running === false, { code: projects.code, json: projects.json, stderr: projects.stderr });
    record('CLI projects 同时返回简称 name 与项目名 projectName', projects.json?.projects?.[0]?.name === 'Agent 测试项目' && projects.json?.projects?.[0]?.projectName === 'E2E 脚本', { name: projects.json?.projects?.[0]?.name, projectName: projects.json?.projects?.[0]?.projectName });
    const byProjectName = await runCli(['status', 'E2E 脚本', '--json']);
    record('CLI 可按项目名（下方小字）解析项目', byProjectName.code === 0 && byProjectName.json?.projectId === PROJECT_ID, { code: byProjectName.code, result: byProjectName.json });
    const legacyCli = await runCli(['start', PROJECT_ID, '--script', 'legacy.cmd', '--port', '9999', '--model', 'legacy-model', '--json']);
    const afterLegacyCli = await runCli(['status', PROJECT_ID, '--json']);
    record('CLI 拒绝旧版 --script / --port / --model 覆盖参数且项目未被启动', legacyCli.code !== 0 && /未知选项 --script/.test(legacyCli.stderr) && afterLegacyCli.json?.running === false, { code: legacyCli.code, stderr: legacyCli.stderr, running: afterLegacyCli.json?.running });

    const started = await runCli(['start', PROJECT_ID, '--json']);
    record('CLI start 真实启动测试项目并探测到运行中', started.code === 0 && started.json?.ok === true && started.json?.running === true, { code: started.code, result: started.json, stderr: started.stderr });
    const stateFile = path.join(USER_DATA, 'supervisor-state.json');
    let recordedPid = 0;
    try { recordedPid = JSON.parse(fs.readFileSync(stateFile, 'utf8'))[PROJECT_ID]?.pid || 0; } catch { /* ignore */ }
    const statusRunning = await runCli(['status', PROJECT_ID, '--json']);
    record('CLI status 读到运行中', statusRunning.code === 0 && statusRunning.json?.running === true, { code: statusRunning.code, result: statusRunning.json });
    const stopped = await runCli(['stop', PROJECT_ID, '--json']);
    record('CLI stop 停止测试项目并清理其 PID', stopped.code === 0 && stopped.json?.ok === true && stopped.json?.running === false && recordedPid > 0, { code: stopped.code, result: stopped.json, recordedPid });
    await sleep(500);
    const statusStopped = await runCli(['status', PROJECT_ID, '--json']);
    record('停止后 status=false 且原进程已退出', statusStopped.json?.running === false && !isAlive(recordedPid), { status: statusStopped.json, recordedPidAlive: isAlive(recordedPid) });

    const tags = await runCli(['tags', '风景', '--json']);
    record('CLI tags 聚合标签与资源数', tags.code === 0 && tags.json?.totalTags === 6 && tags.json?.totalResources === 5 && tags.json?.tags?.[0]?.label === '#风景' && tags.json?.tags?.[0]?.count === 4, { code: tags.code, result: tags.json, stderr: tags.stderr });
    const search = await runCli(['search', '--tag', '风景', '--project', 'Agent 测试项目', '--limit', '2', '--json']);
    record('CLI search 按标签分页并只返回真实存在的文件', search.code === 0 && search.json?.total === 3 && search.json?.returned === 2 && search.json?.hasMore === true && search.json.results.every((r) => fs.existsSync(r.path) && r.projectId === PROJECT_ID && r.tags.includes('#风景') && !r.name.includes('不存在')), { code: search.code, total: search.json?.total, returned: search.json?.returned, names: search.json?.results?.map((r) => r.name), stderr: search.stderr });
    const searchAll = await runCli(['search', '--tag', '风景', '--tag', '国风', '--kind', 'image', '--json']);
    record('CLI search 支持多标签 AND 与类型筛选', searchAll.code === 0 && searchAll.json?.total === 1 && searchAll.json?.results?.[0]?.name === '国风建筑.png', { code: searchAll.code, total: searchAll.json?.total, names: searchAll.json?.results?.map((r) => r.name) });

    mcp = new McpClient();
    const init = await mcp.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'lrc-e2e', version: '1' } });
    mcp.notify('notifications/initialized', {});
    const listed = await mcp.request('tools/list', {});
    record('MCP initialize + tools/list 声明 12 个工具', init?.protocolVersion === '2025-06-18' && init?.serverInfo?.name === 'local-resource-console' && listed?.tools?.map((t) => t.name).join(',') === 'list_projects,project_control,search_tags,find_resources,search_semantic,get_selection,get_view,list_collections,get_collection,project_manage,get_project_panels,manage_project_panels', { server: init?.serverInfo, tools: listed?.tools?.map((t) => t.name) });
    const controlSchema = listed?.tools?.find((t) => t.name === 'project_control')?.inputSchema;
    record('MCP project_control 是通用 schema：只有 project + action，无 script/port/model', !!controlSchema && controlSchema.additionalProperties === false && Object.keys(controlSchema.properties || {}).join(',') === 'project,action', controlSchema);
    const legacyMcp = await mcp.callTool('project_control', { project: PROJECT_ID, action: 'status', script: 'legacy.cmd', port: '9999', model: 'legacy-model' });
    record('MCP project_control 拒绝旧版 script/port/model 参数', legacyMcp.isError === true && /不接受参数：script、port、model/.test(String(legacyMcp.payload)), { isError: legacyMcp.isError, payload: legacyMcp.payload });
    const rawLegacy = await rawRequest('/v1/project-control', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ projectId: PROJECT_ID, action: 'status', script: 'legacy.cmd', port: '9999', model: 'legacy-model' }) });
    const rawLegacyBody = await rawLegacy.json();
    record('本地桥 project-control 拒绝旧项目专用字段', rawLegacy.status === 400 && rawLegacyBody.error === 'UNSUPPORTED_FIELDS', { status: rawLegacy.status, body: rawLegacyBody });
    const mcpProjects = await mcp.callTool('list_projects', { include_hidden: false });
    record('MCP list_projects 返回测试项目', !mcpProjects.isError && mcpProjects.payload?.projects?.length === 1 && mcpProjects.payload.projects[0].id === PROJECT_ID, { isError: mcpProjects.isError, payload: mcpProjects.payload });
    const addCli = await runCli(['project-add', '--short-name', 'CLI管理', '--name', 'CLI-Project', '--launch-path', TEMP, '--script', path.join(TEMP, 'keepalive.cmd'), '--resource-dir', RESOURCES, '--json']);
    const cliNewId = addCli.json?.project?.id || '';
    const updCli = await runCli(['project-update', cliNewId, '--short-name', 'CLI改名', '--name', 'CLI-Renamed', '--launch-path', path.join(TEMP, 'newpath'), '--json']);
    const hideCli = await runCli(['project-hide', cliNewId, '--json']);
    const visibleCli = await runCli(['projects', '--visible', '--json']);
    const showCli = await runCli(['project-show', cliNewId, '--json']);
    const delCli = await runCli(['project-delete', cliNewId, '--json']);
    const afterCli = await runCli(['projects', '--visible', '--json']);
    record('CLI 项目管理：新增/修改/隐藏/显示/删除', addCli.code === 0 && !!cliNewId && updCli.code === 0 && updCli.json?.name === 'CLI改名' && updCli.json?.project?.projectName === 'CLI-Renamed' && updCli.json?.project?.launchPath === path.join(TEMP, 'newpath') && hideCli.code === 0 && visibleCli.json?.projects?.every((p) => p.id !== cliNewId) && visibleCli.json?.projects?.length === 1 && showCli.code === 0 && delCli.code === 0 && afterCli.json?.projects?.length === 1 && !afterCli.json.projects.some((p) => p.id === cliNewId), { addCode: addCli.code, newId: cliNewId, upd: updCli.json, hide: hideCli.json, visible: visibleCli.json?.projects?.map((p) => p.id), del: delCli.json, after: afterCli.json?.projects?.map((p) => p.id) });
    const addMcp = await mcp.callTool('project_manage', { action: 'add', shortName: 'MCP管理', name: 'MCP-Project', launchPath: TEMP, script: path.join(TEMP, 'keepalive.cmd'), resourceDir: RESOURCES });
    const mcpNewId = addMcp.payload?.project?.id || '';
    const updMcp = await mcp.callTool('project_manage', { action: 'update', project: mcpNewId, name: 'MCP-Renamed', launchPath: path.join(TEMP, 'mcpnew') });
    const hideMcp = await mcp.callTool('project_manage', { action: 'hide', project: mcpNewId });
    const visibleMcp = await mcp.callTool('list_projects', { include_hidden: false });
    const showMcp = await mcp.callTool('project_manage', { action: 'show', project: mcpNewId });
    const delMcp = await mcp.callTool('project_manage', { action: 'delete', project: mcpNewId });
    const afterMcp = await mcp.callTool('list_projects', { include_hidden: true });
    record('MCP project_manage：新增/修改/隐藏/显示/删除', !addMcp.isError && !!mcpNewId && !updMcp.isError && updMcp.payload?.project?.projectName === 'MCP-Renamed' && updMcp.payload?.project?.launchPath === path.join(TEMP, 'mcpnew') && !hideMcp.isError && Array.isArray(visibleMcp.payload?.projects) && visibleMcp.payload.projects.every((p) => p.id !== mcpNewId) && visibleMcp.payload.projects.length === 1 && !showMcp.isError && !delMcp.isError && afterMcp.payload?.projects?.length === 1 && afterMcp.payload.projects.every((p) => p.id !== mcpNewId), { add: addMcp.payload, update: updMcp.payload, hide: hideMcp.payload, visible: visibleMcp.payload?.projects?.map((p) => p.id), del: delMcp.payload, after: afterMcp.payload?.projects?.map((p) => p.id) });
    const panelAddPrompt = await mcp.callTool('manage_project_panels', { project: PROJECT_ID, action: 'add_tab', kind: 'prompt' });
    const panelAddLora = await mcp.callTool('manage_project_panels', { project: PROJECT_ID, action: 'add_tab', kind: 'lora' });
    const panelSave = await mcp.callTool('manage_project_panels', {
      project: PROJECT_ID, action: 'save',
      prompts: [{ id: 'prompt-e2e-1', title: '标题一', content: '内容一\n第二行', previewEnabled: true, previewSource: path.join(RESOURCES, '风景.png') }],
      loras: [{ id: 'lora-e2e-1', name: '人物细节', triggerWord: '人物细节', hidden: true, previewSource: path.join(RESOURCES, '人物.png') }],
    });
    const panelsRead = await mcp.callTool('get_project_panels', { project: PROJECT_ID });
    const promptPreviewPath = panelsRead.payload?.panels?.prompts?.[0]?.previewPath || '';
    const loraPreviewPath = panelsRead.payload?.panels?.loras?.[0]?.previewPath || '';
    record('MCP 提示词/LoRA 面板：添加页签、保存多行内容/触发词/隐藏状态并导入预览图', !panelAddPrompt.isError && !panelAddLora.isError && !panelSave.isError && !panelsRead.isError && panelsRead.payload?.panels?.tabs?.join(',') === 'prompt,lora' && panelsRead.payload?.panels?.prompts?.[0]?.title === '标题一' && panelsRead.payload.panels.prompts[0].content === '内容一\n第二行' && panelsRead.payload.panels.prompts[0].previewEnabled === true && panelsRead.payload?.panels?.loras?.[0]?.name === '人物细节' && panelsRead.payload?.panels?.loras?.[0]?.triggerWord === '人物细节' && panelsRead.payload?.panels?.loras?.[0]?.hidden === true && fs.existsSync(promptPreviewPath) && promptPreviewPath.startsWith(path.join(TEMP, 'installData')) && fs.existsSync(loraPreviewPath), { save: panelSave.payload, read: panelsRead.payload });
    const setPreview = await mcp.callTool('manage_project_panels', { project: PROJECT_ID, action: 'set_preview', itemType: 'prompt', itemId: 'prompt-e2e-1', sourcePath: path.join(RESOURCES, '人物.png'), previewEnabled: false });
    const replacedPreviewPath = setPreview.payload?.panels?.prompts?.[0]?.previewPath || '';
    record('MCP 面板 set_preview 更换预览图并控制 previewEnabled', !setPreview.isError && setPreview.payload?.panels?.prompts?.[0]?.previewEnabled === false && replacedPreviewPath !== promptPreviewPath && fs.existsSync(replacedPreviewPath), setPreview.payload);
    const cliPanels = await runCli(['panels', PROJECT_ID, '--json']);
    const cliPanelSave = await runCli(['panel-save', PROJECT_ID, '--prompts', JSON.stringify([{ id: 'prompt-e2e-1', title: '标题二', content: 'CLI 更新内容', previewEnabled: true, previewPath: replacedPreviewPath }]), '--json']);
    const cliPanelPreview = await runCli(['panel-preview', PROJECT_ID, 'lora', 'lora-e2e-1', '--source', path.join(RESOURCES, '风景.png'), '--json']);
    const cliPanelsFinal = await runCli(['panels', PROJECT_ID, '--json']);
    record('CLI 面板：读取、保存替换、导入预览图并保留触发词与隐藏状态，与 MCP 共用安装目录存储', cliPanels.code === 0 && cliPanels.json?.panels?.prompts?.[0]?.title === '标题一' && cliPanels.json?.panels?.prompts?.[0]?.previewEnabled === false && cliPanelSave.code === 0 && cliPanelPreview.code === 0 && cliPanelsFinal.code === 0 && cliPanelsFinal.json?.panels?.prompts?.[0]?.title === '标题二' && cliPanelsFinal.json.panels.prompts[0].content === 'CLI 更新内容' && cliPanelsFinal.json.panels.prompts[0].previewEnabled === true && cliPanelsFinal.json?.panels?.loras?.[0]?.triggerWord === '人物细节' && cliPanelsFinal.json?.panels?.loras?.[0]?.hidden === true && cliPanelsFinal.json?.panels?.loras?.[0]?.previewPath !== loraPreviewPath && fs.existsSync(cliPanelsFinal.json.panels.loras[0].previewPath) && fs.existsSync(path.join(TEMP, 'installData', 'project-prompts.json')) && !fs.existsSync(path.join(USER_DATA, 'project-prompts.json')), { cliPanels: cliPanels.json, save: cliPanelSave.json, preview: cliPanelPreview.json, final: cliPanelsFinal.json });
    const mcpTags = await mcp.callTool('search_tags', { query: '风景', limit: 5 });
    record('MCP search_tags 可按关键词搜标签', !mcpTags.isError && mcpTags.payload?.tags?.some((t) => t.label === '#风景' && t.count === 4), { isError: mcpTags.isError, tags: mcpTags.payload?.tags });
    const mcpFind = await mcp.callTool('find_resources', { project: PROJECT_ID, tags: ['风景'], kind: 'image', limit: 10 });
    record('MCP find_resources 返回带标签与绝对路径的资源', !mcpFind.isError && mcpFind.payload?.total === 2 && mcpFind.payload.results.every((r) => r.kind === 'image' && r.tags.includes('#风景') && fs.existsSync(r.path) && String(r.fileUrl).startsWith('file://')), { isError: mcpFind.isError, total: mcpFind.payload?.total, results: mcpFind.payload?.results });
    const mcpSelection = await mcp.callTool('get_selection', {});
    record('MCP get_selection 无界面选中时返回空集合', !mcpSelection.isError && mcpSelection.payload?.ok === true && mcpSelection.payload?.count === 0 && Array.isArray(mcpSelection.payload?.items), { isError: mcpSelection.isError, payload: mcpSelection.payload });
    const mcpView = await mcp.callTool('get_view', {});
    record('MCP get_view 在无界面后台服务下返回 available=false 空视图', !mcpView.isError && mcpView.payload?.ok === true && mcpView.payload?.available === false && mcpView.payload?.visibleCount === 0 && Array.isArray(mcpView.payload?.items) && /没有可用的界面视图/.test(String(mcpView.payload?.note)), { isError: mcpView.isError, payload: mcpView.payload });
    const mcpCollections = await mcp.callTool('list_collections', {});
    record('MCP list_collections 无收藏集时返回空列表', !mcpCollections.isError && mcpCollections.payload?.ok === true && mcpCollections.payload?.total === 0 && Array.isArray(mcpCollections.payload?.collections), { isError: mcpCollections.isError, payload: mcpCollections.payload });
    const mcpCollectionMissing = await mcp.callTool('get_collection', { collection: '不存在的收藏集' });
    record('MCP get_collection 找不到时返回明确错误', mcpCollectionMissing.isError === true && /找不到收藏集/.test(String(mcpCollectionMissing.payload)), { isError: mcpCollectionMissing.isError, payload: mcpCollectionMissing.payload });

    /* ---- 智能收藏集（P1）：静态快照仍可用；规则收藏集按项目/标签/关键词/类型/时间实时求值 ---- */
    const stamp = new Date().toISOString();
    fs.writeFileSync(path.join(USER_DATA, 'collections.json'), JSON.stringify({
      version: 1,
      collections: [
        {
          id: 'col-static-e2e', name: '静态测试集', createdAt: stamp, updatedAt: stamp, kind: 'static',
          items: [{ projectId: PROJECT_ID, relPath: 'sub/国风建筑.png', name: '国风建筑.png' }],
        },
        {
          id: 'rule-scenery-e2e', name: '本周风景图', createdAt: stamp, updatedAt: stamp, kind: 'rule',
          rule: { projectId: PROJECT_ID, keywords: '', tags: ['风景'], tagMatch: 'all', kind: 'image', sinceDays: 7 },
        },
        {
          id: 'rule-person-e2e', name: '自然人物', createdAt: stamp, updatedAt: stamp, kind: 'rule',
          rule: { projectId: '', keywords: '人物', tags: ['#自然'], tagMatch: 'all', kind: '', sinceDays: 30 },
        },
        {
          id: 'rule-all-images-e2e', name: '最新图片', createdAt: stamp, updatedAt: stamp, kind: 'rule',
          rule: { projectId: PROJECT_ID, keywords: '', tags: [], tagMatch: 'all', kind: 'image', sinceDays: 0 },
        },
      ],
    }, null, 2));
    const listWithRules = await mcp.callTool('list_collections', {});
    const ruleSummary = listWithRules.payload?.collections?.find((c) => c.id === 'rule-scenery-e2e');
    record('MCP list_collections 区分静态与规则收藏集', !listWithRules.isError && listWithRules.payload?.total === 4 && ruleSummary?.kind === 'rule' && ruleSummary?.count === null && ruleSummary?.rule?.kind === 'image', { isError: listWithRules.isError, collections: listWithRules.payload?.collections });

    const staticRead = await mcp.callTool('get_collection', { collection: '静态测试集' });
    record('静态收藏集仍按快照解析且 kind=static', !staticRead.isError && staticRead.payload?.collection?.kind === 'static' && staticRead.payload?.count === 1 && staticRead.payload?.items?.[0]?.name === '国风建筑.png', { isError: staticRead.isError, payload: staticRead.payload });

    const ruleScenery1 = await mcp.callTool('get_collection', { collection: '本周风景图' });
    const sceneryNames = (ruleScenery1.payload?.items || []).map((r) => r.name).sort();
    record('规则收藏集按项目+标签+类型实时命中（跨子目录、排除音频）', !ruleScenery1.isError && ruleScenery1.payload?.collection?.kind === 'rule' && ruleScenery1.payload?.count === 2 && sceneryNames.join(',') === ['国风建筑.png', '风景.png'].sort().join(',') && ruleScenery1.payload.items.every((r) => r.kind === 'image' && r.tags.includes('#风景') && fs.existsSync(r.path)), { isError: ruleScenery1.isError, names: sceneryNames, payload: ruleScenery1.payload });

    const rulePerson = await mcp.callTool('get_collection', { collection: '自然人物' });
    record('规则收藏集关键词+标签（去 #）全部命中', !rulePerson.isError && rulePerson.payload?.count === 1 && rulePerson.payload?.items?.[0]?.name === '人物.png', { isError: rulePerson.isError, payload: rulePerson.payload });

    const ruleAll1 = await mcp.callTool('get_collection', { collection: '最新图片' });
    fs.writeFileSync(path.join(RESOURCES, 'sub', '新风景.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));
    const ruleAll2 = await mcp.callTool('get_collection', { collection: '最新图片' });
    fs.unlinkSync(path.join(RESOURCES, 'sub', '新风景.png'));
    const ruleAll3 = await mcp.callTool('get_collection', { collection: '最新图片' });
    const cliRule = await runCli(['collection', '最新图片', '--json']);
    record('规则收藏集每次调用实时求值：新增出现、删除消失，CLI 与 MCP 同源', !ruleAll1.isError && ruleAll1.payload?.count === 3 && ruleAll2.payload?.count === 4 && ruleAll2.payload?.items?.some((r) => r.name === '新风景.png') && ruleAll3.payload?.count === 3 && !ruleAll3.payload?.items?.some((r) => r.name === '新风景.png') && cliRule.code === 0 && cliRule.json?.count === 3, { before: ruleAll1.payload?.count, added: ruleAll2.payload?.count, afterDelete: ruleAll3.payload?.count, cliCount: cliRule.json?.count, stderr: cliRule.stderr });

    const mcpSemanticNoIndex = await mcp.callTool('search_semantic', { query: '暗色夜景' });
    record('MCP search_semantic 无向量索引时给出明确错误', mcpSemanticNoIndex.isError === true && /尚无向量索引/.test(String(mcpSemanticNoIndex.payload)), { isError: mcpSemanticNoIndex.isError, payload: mcpSemanticNoIndex.payload });
    const mcpStart = await mcp.callTool('project_control', { project: 'Agent 测试项目', action: 'start' });
    const mcpStatus = await mcp.callTool('project_control', { project: PROJECT_ID, action: 'status' });
    const mcpStop = await mcp.callTool('project_control', { project: PROJECT_ID, action: 'stop' });
    record('MCP project_control 可启动/查看/停止项目', !mcpStart.isError && mcpStart.payload?.ok === true && mcpStart.payload?.running === true && mcpStatus.payload?.running === true && mcpStop.payload?.ok === true && mcpStop.payload?.running === false, { start: mcpStart.payload, status: mcpStatus.payload, stop: mcpStop.payload });

    writeAgentConfig({ mcpEnabled: false });
    const mcpBlocked = await mcp.callTool('list_projects', { include_hidden: false });
    const cliStillOn = await runCli(['projects', '--visible', '--json']);
    record('关闭 MCP 开关只拒绝 MCP，CLI 仍可用', mcpBlocked.isError && /MCP 接入已在应用中关闭|MCP 接入.*关闭/.test(String(mcpBlocked.payload)) && cliStillOn.code === 0, { mcp: mcpBlocked.payload, cliCode: cliStillOn.code });
    writeAgentConfig({ mcpEnabled: true, cliEnabled: false });
    const cliBlocked = await runCli(['projects', '--visible', '--json']);
    const mcpStillOn = await mcp.callTool('search_tags', { query: '国风', limit: 3 });
    record('关闭 CLI 开关只拒绝 CLI，MCP 仍可用', cliBlocked.code !== 0 && /CLI 接入已在应用中关闭/.test(cliBlocked.stderr) && !mcpStillOn.isError, { cliCode: cliBlocked.code, cliErr: cliBlocked.stderr, mcpError: mcpStillOn.isError });
    writeAgentConfig({ cliEnabled: true, tagSearchEnabled: false });
    const cliSearchBlocked = await runCli(['search', '--tag', '风景', '--json']);
    const mcpSearchBlocked = await mcp.callTool('find_resources', { tags: ['风景'], limit: 3 });
    const cliProjectsOk = await runCli(['projects', '--visible', '--json']);
    record('关闭标签检索后 search_tags/find_resources 拒绝，项目工具不受影响', cliSearchBlocked.code !== 0 && /标签资源搜索已在应用中关闭/.test(cliSearchBlocked.stderr) && mcpSearchBlocked.isError && /标签资源搜索已在应用中关闭/.test(String(mcpSearchBlocked.payload)) && cliProjectsOk.code === 0, { cliCode: cliSearchBlocked.code, cliErr: cliSearchBlocked.stderr, mcp: mcpSearchBlocked.payload, projectCode: cliProjectsOk.code });
    const mcpSelectionBlocked = await mcp.callTool('get_selection', {});
    const mcpSemanticBlocked = await mcp.callTool('search_semantic', { query: '暗色夜景' });
    const mcpViewBlocked = await mcp.callTool('get_view', {});
    const cliViewBlocked = await runCli(['view', '--json']);
    record('关闭检索与工作集后 get_selection/search_semantic/get_view 同样被拒绝', mcpSelectionBlocked.isError === true && mcpSemanticBlocked.isError === true && mcpViewBlocked.isError === true && /资源检索与工作集已在应用中关闭/.test(String(mcpSelectionBlocked.payload)) && /资源检索与工作集已在应用中关闭/.test(String(mcpSemanticBlocked.payload)) && /资源检索与工作集已在应用中关闭/.test(String(mcpViewBlocked.payload)) && cliViewBlocked.code !== 0 && /资源检索与工作集已在应用中关闭/.test(cliViewBlocked.stderr), { selection: mcpSelectionBlocked.payload, semantic: mcpSemanticBlocked.payload, view: mcpViewBlocked.payload, cliView: cliViewBlocked.stderr });
    writeAgentConfig({ mcpEnabled: true, cliEnabled: true, tagSearchEnabled: true, name: '恢复名称' });
    mcp.close(); mcp = null;

    killTree(manual.pid);
    cleanupPids.delete(manual.pid);
    await sleep(600);
    const deadHealth = await bridgeHealth();
    record('手动结束后应用旧桥不可再访问', deadHealth === null, { deadHealth });

    // 真正走“未启动 → CLI 自动拉起后台服务”的路径。
    const autoStart = await runCli(['projects', '--visible', '--json'], {
      LRC_APP_EXE: ELECTRON,
      LRC_APP_ARGS: JSON.stringify([ROOT]),
      LRC_APP_CWD: ROOT,
      LRC_NO_AUTOSTART: undefined,
    }, 50000);
    const autoInfo = await bridgeHealth();
    if (autoInfo) cleanupPids.add(autoInfo.pid);
    record('应用未启动时 CLI 自动拉起 --agent-service 后完成调用', autoStart.code === 0 && autoStart.json?.projects?.length === 1 && autoStart.json?.projects?.[0]?.id === PROJECT_ID && !!autoInfo, { code: autoStart.code, stderr: autoStart.stderr, stdout: autoStart.stdout.slice(0, 600), autoInfo });

    const failed = checks.filter((c) => !c.ok);
    console.log(JSON.stringify({ ok: failed.length === 0, total: checks.length, failed: failed.map((c) => c.name) }, null, 2));
    if (failed.length > 0) process.exitCode = 1;
  } catch (err) {
    console.error('VERIFY_AGENT_CRASH', err?.stack || err);
    if (manualLogs) console.error('ELECTRON_LOGS_TAIL', manualLogs.slice(-3000));
    if (mcp?.stderr) console.error('MCP_STDERR', mcp.stderr.slice(-2000));
    process.exitCode = 1;
  } finally {
    try { mcp?.close(); } catch { /* ignore */ }
    for (const pid of cleanupPids) killTree(pid);
    // 清理本轮启动的测试后台服务（如果自动拉起后拿到 bridge 文件）。
    try {
      const info = JSON.parse(fs.readFileSync(path.join(USER_DATA, 'agent-bridge.json'), 'utf8'));
      if (isAlive(info.pid)) killTree(info.pid);
    } catch { /* ignore */ }
    await sleep(250);
    try { fs.rmSync(TEMP, { recursive: true, force: true }); } catch { /* ignore */ }
    process.env.PATH = originalPath;
  }
}

main();
