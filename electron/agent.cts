import { app } from 'electron';
import { createServer, IncomingMessage, Server, ServerResponse } from 'http';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { getProjectConfigView, listCustomResources, mediaKindFromName } from './assets.cjs';
import { probeProject, supervisorAction } from './supervisor.cjs';

/* ============================================================
 * Agent 接入：本地 MCP / CLI 的工具桥与配置
 * 配置只落 userData；桥仅监听回环地址，使用每次启动随机 token。
 * ============================================================ */

export interface AgentConfig {
  version: 1;
  name: string;
  mcpEnabled: boolean;
  cliEnabled: boolean;
  tagSearchEnabled: boolean;
}

export interface AgentProject {
  id: string;
  name: string;
  builtin: boolean;
  hidden: boolean;
  source: 'builtin' | 'custom' | 'custom-resource';
  launchPath: string;
  script: string;
  resourceDir: string;
}

interface TagCacheEntry {
  mtimeMs: number;
  data: NormalizedTagIndex | null;
}

interface NormalizedTagIndex {
  byPath: Record<string, string[]>;
  tagCounts: Record<string, number>;
  labels: string[];
  updatedAt: number;
  totalResources: number;
}

interface BridgeInfo {
  version: number;
  port: number;
  token: string;
  pid: number;
  startedAt: string;
  userData: string;
}

class AgentRequestError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

let activeBridge: Server | null = null;
let activeBridgeInfo: BridgeInfo | null = null;
const tagIndexCache = new Map<string, TagCacheEntry>();

function agentConfigFile(): string {
  return path.join(app.getPath('userData'), 'agent-config.json');
}

function bridgeInfoFile(): string {
  return path.join(app.getPath('userData'), 'agent-bridge.json');
}

function writeJsonAtomic(file: string, value: unknown, mode?: number): void {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), {
    encoding: 'utf8',
    ...(mode === undefined ? {} : { mode }),
  });
  try {
    fs.renameSync(tmp, file);
  } catch {
    try { fs.copyFileSync(tmp, file); } finally {
      try { fs.unlinkSync(tmp); } catch { /* ignore */ }
    }
  }
}

function cleanAgentName(raw: unknown): string {
  const text = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
  return Array.from(text).slice(0, 10).join('');
}

function defaultAgentConfig(): AgentConfig {
  return {
    version: 1,
    name: 'Agent',
    mcpEnabled: true,
    cliEnabled: true,
    tagSearchEnabled: true,
  };
}

export function readAgentConfig(): AgentConfig {
  const base = defaultAgentConfig();
  try {
    const parsed = JSON.parse(fs.readFileSync(agentConfigFile(), 'utf8')) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return base;
    return {
      version: 1,
      name: cleanAgentName(parsed.name) || base.name,
      mcpEnabled: typeof parsed.mcpEnabled === 'boolean' ? parsed.mcpEnabled : true,
      cliEnabled: typeof parsed.cliEnabled === 'boolean' ? parsed.cliEnabled : true,
      tagSearchEnabled: typeof parsed.tagSearchEnabled === 'boolean' ? parsed.tagSearchEnabled : true,
    };
  } catch {
    return base;
  }
}

export function saveAgentConfigPatch(patch: unknown): { ok: boolean; message?: string; config?: unknown } {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    return { ok: false, message: 'Agent 配置格式无效' };
  }
  const p = patch as Record<string, unknown>;
  const next = readAgentConfig();
  if (Object.prototype.hasOwnProperty.call(p, 'name')) {
    const name = cleanAgentName(p.name);
    if (!name) return { ok: false, message: 'Agent 名称不能为空' };
    next.name = name;
  }
  for (const key of ['mcpEnabled', 'cliEnabled', 'tagSearchEnabled'] as const) {
    if (Object.prototype.hasOwnProperty.call(p, key)) {
      if (typeof p[key] !== 'boolean') return { ok: false, message: `${key} 必须为布尔值` };
      next[key] = p[key] as boolean;
    }
  }
  try {
    writeJsonAtomic(agentConfigFile(), next, 0o600);
  } catch (err) {
    return { ok: false, message: `保存 Agent 配置失败：${String(err).slice(0, 160)}` };
  }
  return { ok: true, message: '已保存 Agent 配置', config: buildAgentConfigView() };
}

/* ============================================================
 * 项目目录与运行状态
 * ============================================================ */

export function listAgentProjects(includeHidden = true): AgentProject[] {
  const view = getProjectConfigView();
  const out: AgentProject[] = [];
  const seen = new Set<string>();
  for (const entry of [...view.builtins, ...view.custom]) {
    if (!includeHidden && entry.hidden) continue;
    seen.add(entry.id);
    out.push({
      id: entry.id,
      name: entry.name,
      builtin: entry.builtin,
      hidden: entry.hidden,
      source: entry.builtin ? 'builtin' : 'custom',
      launchPath: entry.launchPath,
      script: entry.script,
      resourceDir: entry.resourceDir,
    });
  }
  // 顶部「＋」创建的旧自定义资源不在 project-config.custom 中，同样纳入工具。
  for (const resource of listCustomResources()) {
    if (seen.has(resource.id)) continue;
    seen.add(resource.id);
    out.push({
      id: resource.id,
      name: resource.name,
      builtin: false,
      hidden: false,
      source: 'custom-resource',
      launchPath: '',
      script: '',
      resourceDir: resource.path,
    });
  }
  return out;
}

function resolveAgentProject(ref: unknown): AgentProject {
  const raw = typeof ref === 'string' ? ref.trim() : '';
  if (!raw) throw new AgentRequestError(400, 'PROJECT_REQUIRED', '请提供项目 id 或名称');
  const projects = listAgentProjects(true);
  const found = projects.find((p) => p.id === raw)
    ?? projects.find((p) => p.name.toLocaleLowerCase() === raw.toLocaleLowerCase());
  if (!found) {
    const ids = projects.map((p) => `${p.id}(${p.name})`).join('、');
    throw new AgentRequestError(404, 'PROJECT_NOT_FOUND', `找不到项目「${raw}」；可用项目：${ids}`);
  }
  return found;
}

export async function agentListProjects(options?: { includeHidden?: boolean; probe?: boolean }): Promise<Record<string, unknown>> {
  const includeHidden = options?.includeHidden !== false;
  const shouldProbe = options?.probe !== false;
  const projects = listAgentProjects(includeHidden);
  const enriched = await Promise.all(projects.map(async (p) => {
    let running = false;
    let detail: string | undefined;
    if (shouldProbe) {
      const state = await probeProject(p.id);
      running = state.running;
      detail = state.detail;
    }
    let resourceRootExists = false;
    if (p.resourceDir) {
      try { resourceRootExists = fs.statSync(p.resourceDir).isDirectory(); } catch { resourceRootExists = false; }
    }
    return {
      id: p.id,
      name: p.name,
      builtin: p.builtin,
      hidden: p.hidden,
      source: p.source,
      launchPath: p.launchPath,
      script: p.script,
      resourceDir: p.resourceDir,
      resourceRootExists,
      running,
      ...(detail ? { detail } : {}),
    };
  }));
  return {
    ok: true,
    projects: enriched,
    runningCount: enriched.filter((p) => p.running).length,
    generatedAt: new Date().toISOString(),
  };
}

export async function agentProjectControl(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const projectRef = body.projectId ?? body.project ?? body.name;
  const project = resolveAgentProject(projectRef);
  const action = typeof body.action === 'string' ? body.action.toLowerCase() : '';
  if (!['status', 'start', 'stop'].includes(action)) {
    throw new AgentRequestError(400, 'INVALID_ACTION', 'action 只支持 status / start / stop');
  }
  if (action === 'status') {
    const state = await probeProject(project.id);
    return {
      ok: true,
      projectId: project.id,
      name: project.name,
      action,
      running: state.running,
      ...(state.detail ? { detail: state.detail } : {}),
    };
  }
  let payload: { script?: string; port?: string; model?: string } | undefined;
  const rawPayload = body.payload && typeof body.payload === 'object' && !Array.isArray(body.payload)
    ? body.payload as Record<string, unknown>
    : body;
  if (rawPayload && ['script', 'port', 'model'].some((key) => typeof rawPayload[key] === 'string' && rawPayload[key] !== '')) {
    payload = {};
    for (const key of ['script', 'port', 'model'] as const) {
      if (typeof rawPayload[key] === 'string') payload[key] = rawPayload[key] as string;
    }
  }
  const result = await supervisorAction(project.id, action, payload);
  const state = await probeProject(project.id);
  return {
    ok: result.ok,
    projectId: project.id,
    name: project.name,
    action,
    message: result.message,
    running: state.running,
    ...(state.detail ? { detail: state.detail } : {}),
  };
}

/* ============================================================
 * 标签索引与资源检索
 * ============================================================ */

function normTag(raw: unknown): string {
  let text = String(raw ?? '').trim();
  text = text.replace(/^#+/, '').trim();
  return text ? `#${text}` : '';
}

function tagKey(raw: unknown): string {
  return normTag(raw).toLowerCase();
}

function readTagIndex(project: AgentProject): NormalizedTagIndex | null {
  if (!project.resourceDir) return null;
  const file = path.join(app.getPath('userData'), 'embed', 'index', project.id, 'tags.json');
  let stat: fs.Stats;
  try { stat = fs.statSync(file); } catch { return null; }
  const cached = tagIndexCache.get(project.id);
  if (cached && cached.mtimeMs === stat.mtimeMs) return cached.data;
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
    const src = raw.byPath && typeof raw.byPath === 'object' && !Array.isArray(raw.byPath)
      ? raw.byPath as Record<string, unknown>
      : {};
    const byPath: Record<string, string[]> = {};
    const counts: Record<string, number> = {};
    for (const [rel, value] of Object.entries(src)) {
      const arr = Array.isArray(value) ? value.map(normTag).filter(Boolean) : [];
      byPath[rel.replace(/\//g, '\\')] = arr;
      for (const label of arr) counts[label] = (counts[label] ?? 0) + 1;
    }
    const data: NormalizedTagIndex = {
      byPath,
      tagCounts: counts,
      labels: Object.keys(counts).sort((a, b) => counts[b] - counts[a] || a.localeCompare(b, 'zh-Hans-CN')),
      updatedAt: Number(raw.updatedAt) || 0,
      totalResources: Object.keys(byPath).length,
    };
    tagIndexCache.set(project.id, { mtimeMs: stat.mtimeMs, data });
    return data;
  } catch {
    return null;
  }
}

function searchableProjects(projectRef?: unknown): AgentProject[] {
  if (typeof projectRef === 'string' && projectRef.trim()) {
    return [resolveAgentProject(projectRef)];
  }
  return listAgentProjects(false).filter((p) => !!p.resourceDir);
}

function clampInt(raw: unknown, fallback: number, min: number, max: number): number {
  const n = Math.floor(Number(raw));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

export function getAgentStats(): { projects: number; tags: number; resources: number } {
  const projects = listAgentProjects(false);
  const tags = new Set<string>();
  let resources = 0;
  for (const p of projects) {
    const index = readTagIndex(p);
    if (!index) continue;
    resources += index.totalResources;
    for (const label of index.labels) tags.add(label.toLowerCase());
  }
  return { projects: projects.length, tags: tags.size, resources };
}

export function agentSearchTags(body?: Record<string, unknown>): Record<string, unknown> {
  const b = body ?? {};
  const query = typeof b.query === 'string' ? b.query.trim() : '';
  const limit = clampInt(b.limit, 30, 1, 100);
  const projects = searchableProjects(b.projectId ?? b.project);
  const qKey = tagKey(query);
  const merged = new Map<string, { label: string; count: number; projects: Map<string, { id: string; name: string; count: number }> }>();
  let totalResources = 0;
  const summaries: Array<Record<string, unknown>> = [];
  for (const p of projects) {
    const index = readTagIndex(p);
    if (!index) {
      summaries.push({ id: p.id, name: p.name, indexedResources: 0, hasIndex: false });
      continue;
    }
    totalResources += index.totalResources;
    summaries.push({ id: p.id, name: p.name, indexedResources: index.totalResources, hasIndex: true, updatedAt: index.updatedAt || undefined });
    for (const [label, count] of Object.entries(index.tagCounts)) {
      const key = label.toLowerCase();
      let item = merged.get(key);
      if (!item) {
        item = { label, count: 0, projects: new Map() };
        merged.set(key, item);
      }
      item.count += count;
      item.projects.set(p.id, { id: p.id, name: p.name, count });
    }
  }
  const all = Array.from(merged.values())
    .filter((item) => !qKey || item.label.toLowerCase().includes(qKey.replace(/^#/, '')) || qKey === '#' || item.label.toLowerCase().includes(qKey))
    .sort((a, b2) => b2.count - a.count || a.label.localeCompare(b2.label, 'zh-Hans-CN'));
  return {
    ok: true,
    query,
    totalTags: merged.size,
    totalResources,
    matchedTags: all.length,
    tags: all.slice(0, limit).map((item) => ({
      label: item.label,
      count: item.count,
      projects: Array.from(item.projects.values()).sort((a, b2) => b2.count - a.count),
    })),
    projects: summaries,
    generatedAt: new Date().toISOString(),
  };
}

export function agentFindResources(body: Record<string, unknown>): Record<string, unknown> {
  const projectRef = body.projectId ?? body.project;
  const projects = searchableProjects(projectRef);
  const rawTags: string[] = Array.isArray(body.tags)
    ? body.tags.flatMap((v) => String(v ?? '').split(/[,，]/)).map((v) => v.trim()).filter(Boolean)
    : typeof body.tags === 'string'
      ? body.tags.split(/[,，]/).map((v) => v.trim()).filter(Boolean)
      : [];
  const requestedKeys = Array.from(new Set(rawTags.map(tagKey).filter((v) => v && v !== '#')));
  const matchMode = body.match === 'any' ? 'any' : 'all';
  const rawQuery = typeof body.query === 'string' ? body.query.trim().toLowerCase() : '';
  const queryTerms = rawQuery.split(/\s+/).filter(Boolean);
  const kindFilter = typeof body.kind === 'string' ? body.kind.trim().toLowerCase() : '';
  const limit = clampInt(body.limit, 20, 1, 100);
  const offset = clampInt(body.offset, 0, 0, 1000000);
  const hits: Array<Record<string, unknown> & { _mtime: number }> = [];
  const searched: Array<Record<string, unknown>> = [];

  for (const p of projects) {
    const index = readTagIndex(p);
    if (!index) {
      searched.push({ id: p.id, name: p.name, scanned: 0, hasIndex: false });
      continue;
    }
    const root = path.resolve(p.resourceDir);
    let scanned = 0;
    for (const [rel, labels] of Object.entries(index.byPath)) {
      scanned += 1;
      const labelKeys = labels.map((l) => l.toLowerCase());
      if (requestedKeys.length > 0) {
        const tagHit = matchMode === 'any'
          ? requestedKeys.some((t) => labelKeys.includes(t))
          : requestedKeys.every((t) => labelKeys.includes(t));
        if (!tagHit) continue;
      }
      if (queryTerms.length > 0) {
        const hay = `${rel} ${labels.join(' ')}`.toLowerCase();
        if (!queryTerms.every((term) => hay.includes(term))) continue;
      }
      const name = path.basename(rel);
      const kind = mediaKindFromName(name);
      if (kindFilter && kind.toLowerCase() !== kindFilter) continue;
      const abs = path.resolve(root, rel);
      const relative = path.relative(root, abs);
      if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) continue;
      let st: fs.Stats;
      try { st = fs.statSync(abs); } catch { continue; }
      if (!st.isFile()) continue;
      hits.push({
        projectId: p.id,
        projectName: p.name,
        name,
        relativePath: rel,
        path: abs,
        fileUrl: pathToFileURL(abs).href,
        kind,
        size: st.size,
        mtime: st.mtime.toISOString(),
        tags: labels,
        _mtime: st.mtimeMs,
      });
    }
    searched.push({
      id: p.id,
      name: p.name,
      scanned,
      hasIndex: true,
      updatedAt: index.updatedAt || undefined,
      indexRoot: root,
    });
  }
  hits.sort((a, b) => b._mtime - a._mtime || String(a.name).localeCompare(String(b.name), 'zh-Hans-CN'));
  const results = hits.slice(offset, offset + limit).map(({ _mtime, ...item }) => item);
  return {
    ok: true,
    query: {
      project: typeof projectRef === 'string' && projectRef ? projectRef : null,
      tags: rawTags,
      text: rawQuery,
      match: matchMode,
      kind: kindFilter || null,
      limit,
      offset,
    },
    total: hits.length,
    returned: results.length,
    offset,
    hasMore: offset + results.length < hits.length,
    results,
    searchedProjects: searched,
    note: 'path 为当前标签索引中仍存在于本机资源根内的资源；tag 搜索基于 EmbeddingGemma 2 索引。',
  };
}

/* ============================================================
 * 本地桥：stdio 的 MCP/CLI 进程只通过此桥调用宿主逻辑
 * ============================================================ */

function bridgeTokenMatches(header: string | string[] | undefined, token: string): boolean {
  const raw = Array.isArray(header) ? header[0] : header;
  if (!raw || !raw.startsWith('Bearer ')) return false;
  const given = Buffer.from(raw.slice(7), 'utf8');
  const want = Buffer.from(token, 'utf8');
  return given.length === want.length && crypto.timingSafeEqual(given, want);
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  if (res.headersSent) return;
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > 1024 * 1024) {
        reject(new AgentRequestError(413, 'BODY_TOO_LARGE', '请求体超过 1 MB'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) { resolve({}); return; }
      try {
        const parsed: unknown = JSON.parse(text);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(new AgentRequestError(400, 'INVALID_BODY', '请求体必须是 JSON 对象'));
          return;
        }
        resolve(parsed as Record<string, unknown>);
      } catch {
        reject(new AgentRequestError(400, 'INVALID_JSON', '请求体不是合法 JSON'));
      }
    });
    req.on('error', (err) => reject(err));
  });
}

async function handleBridgeRequest(req: IncomingMessage, res: ServerResponse, info: BridgeInfo): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  if (url.pathname === '/health' && req.method === 'GET') {
    sendJson(res, 200, {
      ok: true,
      service: 'local-resource-console-agent',
      version: app.getVersion(),
      pid: process.pid,
      startedAt: info.startedAt,
    });
    return;
  }
  if (!url.pathname.startsWith('/v1/')) {
    sendJson(res, 404, { ok: false, error: 'NOT_FOUND', message: '未知接口' });
    return;
  }
  if (!bridgeTokenMatches(req.headers.authorization, info.token)) {
    sendJson(res, 401, { ok: false, error: 'UNAUTHORIZED', message: '缺少或无效的本地桥令牌' });
    return;
  }
  const rawClient = req.headers['x-lrc-client'];
  const client = (Array.isArray(rawClient) ? rawClient[0] : rawClient) === 'mcp'
    ? 'mcp'
    : (Array.isArray(rawClient) ? rawClient[0] : rawClient) === 'cli' ? 'cli' : '';
  if (!client) {
    sendJson(res, 400, { ok: false, error: 'CLIENT_REQUIRED', message: '请求缺少 X-LRC-Client: mcp|cli' });
    return;
  }
  const config = readAgentConfig();
  if (client === 'mcp' && !config.mcpEnabled) {
    throw new AgentRequestError(403, 'MCP_DISABLED', `${config.name} 的 MCP 接入已在应用中关闭`);
  }
  if (client === 'cli' && !config.cliEnabled) {
    throw new AgentRequestError(403, 'CLI_DISABLED', `${config.name} 的 CLI 接入已在应用中关闭`);
  }
  if (url.pathname === '/v1/projects' && req.method === 'GET') {
    const result = await agentListProjects({
      includeHidden: url.searchParams.get('includeHidden') !== '0',
      probe: url.searchParams.get('probe') !== '0',
    });
    sendJson(res, 200, result);
    return;
  }
  if (url.pathname === '/v1/project-control' && req.method === 'POST') {
    const body = await readJsonBody(req);
    sendJson(res, 200, await agentProjectControl(body));
    return;
  }
  if (url.pathname === '/v1/tags/search' && req.method === 'POST') {
    if (!config.tagSearchEnabled) throw new AgentRequestError(403, 'TAG_SEARCH_DISABLED', '标签资源搜索已在应用中关闭');
    const body = await readJsonBody(req);
    sendJson(res, 200, agentSearchTags(body));
    return;
  }
  if (url.pathname === '/v1/resources/search' && req.method === 'POST') {
    if (!config.tagSearchEnabled) throw new AgentRequestError(403, 'TAG_SEARCH_DISABLED', '标签资源搜索已在应用中关闭');
    const body = await readJsonBody(req);
    sendJson(res, 200, agentFindResources(body));
    return;
  }
  sendJson(res, 404, { ok: false, error: 'NOT_FOUND', message: '未知接口或方法不正确' });
}

export async function startAgentBridge(): Promise<void> {
  if (activeBridge) return;
  const token = crypto.randomBytes(32).toString('hex');
  const startedAt = new Date().toISOString();
  const server = createServer((req, res) => {
    const info = activeBridgeInfo;
    if (!info) {
      sendJson(res, 503, { ok: false, error: 'STARTING', message: '本地桥正在启动' });
      return;
    }
    void handleBridgeRequest(req, res, info).catch((err: unknown) => {
      if (err instanceof AgentRequestError) {
        sendJson(res, err.status, { ok: false, error: err.code, message: err.message });
      } else {
        sendJson(res, 500, { ok: false, error: 'INTERNAL_ERROR', message: `本地桥内部错误：${String(err).slice(0, 200)}` });
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    server.close();
    throw new Error('无法取得本地桥监听端口');
  }
  const info: BridgeInfo = {
    version: 1,
    port: addr.port,
    token,
    pid: process.pid,
    startedAt,
    userData: app.getPath('userData'),
  };
  activeBridge = server;
  activeBridgeInfo = info;
  writeJsonAtomic(bridgeInfoFile(), info, 0o600);
  server.on('close', () => {
    if (activeBridge === server) {
      activeBridge = null;
      activeBridgeInfo = null;
    }
  });
}

export function stopAgentBridge(): void {
  const info = activeBridgeInfo;
  if (activeBridge) {
    try { activeBridge.close(); } catch { /* ignore */ }
  }
  activeBridge = null;
  activeBridgeInfo = null;
  if (!info) return;
  try {
    const file = bridgeInfoFile();
    const current = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<BridgeInfo>;
    if (current.pid === info.pid && current.token === info.token) fs.unlinkSync(file);
  } catch { /* ignore */ }
}

/* ============================================================
 * 面板展示配置：MCP 片段 / CLI 示例
 * ============================================================ */

function agentScriptPath(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'agent', 'lrc-agent.mjs')
    : path.join(app.getAppPath(), 'agent', 'lrc-agent.mjs');
}

function findNodeCommand(): { command: string; electronAsNode: boolean } {
  const configured = (process.env.LRC_NODE_EXECUTABLE || '').trim();
  if (configured) {
    // PATH 中的裸命令（如 node）直接交给 MCP 客户端解析；带目录的路径要求真实存在
    if (!path.isAbsolute(configured) && !configured.includes('/') && !configured.includes('\\')) {
      return { command: configured, electronAsNode: false };
    }
    try {
      if (fs.statSync(configured).isFile()) return { command: configured, electronAsNode: false };
    } catch {
      /* 配置的 Node 不存在：退回 Electron 内置 Node */
    }
  }
  return { command: process.execPath, electronAsNode: true };
}

function yamlQuote(value: string): string {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function buildMcpConfigText(): string {
  const script = agentScriptPath();
  const node = findNodeCommand();
  const envLines = [
    ...(node.electronAsNode ? ['          ELECTRON_RUN_AS_NODE: \'1\''] : []),
  ];
  return [
    '# 本机资源管理器 · DSH MCP 接入（stdio，仅回环本地桥）',
    '# 将下面整段并入 DSH 的 cordis 补丁配置（profiles/<profile>/cordis.patch.yml）末尾，重启 DSH 后工具名为 mcp__lrc__*',
    '- insert:',
    '    - id: mcp-local-resource-console',
    "      name: '@deepseek-ai/dsh-mcp-client'",
    '      config:',
    '        serverName: lrc',
    '        transport: stdio',
    `        command: ${yamlQuote(node.command)}`,
    '        args:',
    `          - ${yamlQuote(script)}`,
    `          - ${yamlQuote('mcp')}`,
    `        cwd: ${yamlQuote(path.dirname(script))}`,
    ...(envLines.length ? ['        env:', ...envLines] : []),
    '        failOnStartupError: false',
    '        toolCallTimeoutMs: 180000',
  ].join('\n');
}

function buildCliCommand(): string {
  const script = agentScriptPath();
  const node = findNodeCommand();
  return `& '${node.command.replace(/'/g, "''")}' '${script.replace(/'/g, "''")}' projects`;
}

export function buildAgentConfigView(): Record<string, unknown> {
  const config = readAgentConfig();
  return {
    ok: true,
    config,
    bridgeReady: !!activeBridge,
    bridgePort: activeBridgeInfo?.port ?? 0,
    bridgePid: activeBridge ? process.pid : 0,
    stats: getAgentStats(),
    mcpConfig: buildMcpConfigText(),
    cliCommand: buildCliCommand(),
    scriptPath: agentScriptPath(),
    tools: ['list_projects', 'project_control', 'search_tags', 'find_resources'],
    generatedAt: new Date().toISOString(),
  };
}
