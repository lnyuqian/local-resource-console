import { app, BrowserWindow } from 'electron';
import { createServer, IncomingMessage, Server, ServerResponse } from 'http';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { addProjectSettings, buildMediaUrl, deleteProjectSettings, getProjectConfigView, listCustomResources, mediaKindFromName, updateProjectSettings } from './assets.cjs';
import { probeProject, supervisorAction } from './supervisor.cjs';
import { evaluateRuleCollection, getWorkspaceSelection, listCollectionSummaries, readCollectionsFile } from './workspace.cjs';
import { semanticEncodeQuery } from './semantic.cjs';
import { getViewState } from './view-state.cjs';
import { getProjectPanels, importPreviewFromPath, panelPreviewsRoot, projectPromptsFile, saveProjectPanels } from './project-prompts.cjs';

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
  /** 简称（主显示名，左栏上方大字） */
  name: string;
  /** 项目名（左栏下方小字） */
  projectName: string;
  hidden: boolean;
  source: 'custom' | 'embedded' | 'custom-resource';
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
  for (const entry of view.custom) {
    if (!includeHidden && entry.hidden) continue;
    seen.add(entry.id);
    out.push({
      id: entry.id,
      name: entry.shortName,
      projectName: entry.name,
      hidden: entry.hidden,
      source: entry.source,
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
      projectName: '',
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
    ?? projects.find((p) => p.name.toLocaleLowerCase() === raw.toLocaleLowerCase())
    ?? projects.find((p) => !!p.projectName && p.projectName.toLocaleLowerCase() === raw.toLocaleLowerCase());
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
      projectName: p.projectName,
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
  // 通用入口：只认项目标识与动作。旧版按项目类型传 script/port/model/payload 的调用方式已移除，
  // 启停参数一律取「项目设置」里保存的启动脚本与启动路径。
  const allowed = new Set(['projectId', 'project', 'name', 'action']);
  const unsupported = Object.keys(body).filter((key) => !allowed.has(key));
  if (unsupported.length) {
    throw new AgentRequestError(400, 'UNSUPPORTED_FIELDS', `project_control 不接受字段：${unsupported.join('、')}；启停入口只取项目设置中保存的启动脚本与路径`);
  }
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
  const result = await supervisorAction(project.id, action);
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

function notifyRendererDataChanged(): void {
  for (const win of BrowserWindow.getAllWindows()) {
    try { win.webContents.send('lrc:data-changed'); } catch { /* 后台服务没有窗口时忽略 */ }
  }
}

function agentProjectSummary(pid: string): Record<string, unknown> | undefined {
  const p = listAgentProjects(true).find((x) => x.id === pid);
  return p ? { ...p } : undefined;
}

/** 项目管理（对应项目概览的确认 / 隐藏 / 删除）：新增、修改、隐藏、显示、删除。 */
export function agentProjectManage(body: Record<string, unknown>): Record<string, unknown> {
  const action = typeof body.action === 'string' ? body.action.toLowerCase() : '';
  if (!['add', 'update', 'hide', 'show', 'delete'].includes(action)) {
    throw new AgentRequestError(400, 'INVALID_ACTION', 'action 只支持 add / update / hide / show / delete');
  }
  const allowed = new Set(['action', 'project', 'projectId', 'shortName', 'name', 'launchPath', 'script', 'resourceDir']);
  const unsupported = Object.keys(body).filter((key) => !allowed.has(key));
  if (unsupported.length) throw new AgentRequestError(400, 'UNSUPPORTED_FIELDS', `project_manage 不接受字段：${unsupported.join('、')}`);
  if (action === 'add') {
    const res = addProjectSettings({
      shortName: body.shortName,
      name: body.name,
      launchPath: body.launchPath,
      script: body.script,
      resourceDir: body.resourceDir,
    });
    if (!res.ok) throw new AgentRequestError(400, 'PROJECT_ADD_FAILED', res.message || '添加项目失败');
    const newId = typeof (res.project as { id?: unknown } | undefined)?.id === 'string' ? String((res.project as { id: string }).id) : '';
    notifyRendererDataChanged();
    return { ok: true, action, project: newId ? agentProjectSummary(newId) : undefined };
  }
  const project = resolveAgentProject(body.project ?? body.projectId);
  if (project.source === 'custom-resource') {
    throw new AgentRequestError(400, 'NOT_A_PROJECT', '自定义资源不支持 project_manage；仅支持项目（custom / embedded）');
  }
  if (action === 'delete') {
    const res = deleteProjectSettings(project.id);
    if (!res.ok) throw new AgentRequestError(400, 'PROJECT_DELETE_FAILED', res.message || '删除项目失败');
    notifyRendererDataChanged();
    return { ok: true, action, projectId: project.id, name: project.name, ...(res.trashId ? { trashId: res.trashId } : {}) };
  }
  const patch: Record<string, unknown> = {};
  if (action === 'hide') patch.hidden = true;
  else if (action === 'show') patch.hidden = false;
  else {
    for (const key of ['shortName', 'name', 'launchPath', 'script', 'resourceDir'] as const) {
      if (Object.prototype.hasOwnProperty.call(body, key)) patch[key] = body[key];
    }
    if (Object.keys(patch).length === 0) {
      throw new AgentRequestError(400, 'NO_FIELDS', 'action=update 至少提供 shortName / name / launchPath / script / resourceDir 之一');
    }
  }
  const res = updateProjectSettings(project.id, patch);
  if (!res.ok) throw new AgentRequestError(400, 'PROJECT_UPDATE_FAILED', res.message || '保存项目失败');
  notifyRendererDataChanged();
  const updatedName = typeof (res.project as { shortName?: unknown } | undefined)?.shortName === 'string'
    ? String((res.project as { shortName: string }).shortName)
    : project.name;
  return { ok: true, action, projectId: project.id, name: updatedName, project: agentProjectSummary(project.id) };
}

function panelProjectSummary(project: AgentProject): Record<string, string> {
  return { id: project.id, name: project.name, projectName: project.projectName };
}

/** 读取项目的提示词 / LoRA 面板（保存在软件安装目录内）。 */
export function agentGetProjectPanels(body: Record<string, unknown>): Record<string, unknown> {
  const project = resolveAgentProject(body.project ?? body.projectId);
  const res = getProjectPanels(project.id);
  if (!res.ok) throw new AgentRequestError(400, 'PANELS_READ_FAILED', res.message || '读取面板失败');
  return {
    ok: true,
    project: panelProjectSummary(project),
    panels: res.panels,
    storage: { file: projectPromptsFile(), previewsDir: panelPreviewsRoot() },
  };
}

function makePanelItemId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

/** 操作提示词 / LoRA 面板：add_tab 添加页签、save 整体保存、set_preview 导入/清除预览图。 */
export function agentManageProjectPanels(body: Record<string, unknown>): Record<string, unknown> {
  const allowed = new Set(['project', 'projectId', 'action', 'kind', 'tabs', 'prompts', 'loras', 'itemType', 'itemId', 'sourcePath', 'previewEnabled']);
  const unsupported = Object.keys(body).filter((key) => !allowed.has(key));
  if (unsupported.length) throw new AgentRequestError(400, 'UNSUPPORTED_FIELDS', `manage_project_panels 不接受字段：${unsupported.join('、')}`);
  const action = typeof body.action === 'string' ? body.action.toLowerCase() : '';
  if (!['add_tab', 'save', 'set_preview'].includes(action)) {
    throw new AgentRequestError(400, 'INVALID_ACTION', 'action 只支持 add_tab / save / set_preview');
  }
  const project = resolveAgentProject(body.project ?? body.projectId);
  const currentRes = getProjectPanels(project.id);
  if (!currentRes.ok || !currentRes.panels) throw new AgentRequestError(400, 'PANELS_READ_FAILED', currentRes.message || '读取面板失败');
  const current = currentRes.panels;
  let panels: Record<string, unknown>;
  if (action === 'add_tab') {
    const kind = body.kind === 'prompt' || body.kind === 'lora' ? body.kind : '';
    if (!kind) throw new AgentRequestError(400, 'INVALID_KIND', 'add_tab 需要 kind=prompt 或 lora');
    const tabs = current.tabs.includes(kind) ? current.tabs : [...current.tabs, kind];
    panels = { tabs, prompts: current.prompts, loras: current.loras };
  } else if (action === 'save') {
    const tabs = Array.isArray(body.tabs)
      ? body.tabs.filter((k): k is 'prompt' | 'lora' => k === 'prompt' || k === 'lora')
      : current.tabs;
    const rawPrompts = Array.isArray(body.prompts) ? body.prompts : current.prompts;
    const prompts = rawPrompts.map((raw, idx) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new AgentRequestError(400, 'INVALID_PROMPT', `prompts[${idx}] 必须是对象`);
      const p = raw as Record<string, unknown>;
      const id = typeof p.id === 'string' && p.id.trim() ? p.id.trim().slice(0, 80) : makePanelItemId('prompt');
      let previewPath = typeof p.previewPath === 'string' ? p.previewPath.trim() : '';
      if (Object.prototype.hasOwnProperty.call(p, 'previewSource')) {
        if (typeof p.previewSource === 'string' && p.previewSource.trim()) {
          const imp = importPreviewFromPath(project.id, id, p.previewSource);
          if (!imp.ok) throw new AgentRequestError(400, 'PREVIEW_IMPORT_FAILED', imp.message || '导入预览图失败');
          previewPath = imp.previewPath || '';
        } else {
          previewPath = '';
        }
      }
      return {
        id,
        title: typeof p.title === 'string' ? p.title : '',
        content: typeof p.content === 'string' ? p.content : '',
        previewEnabled: p.previewEnabled !== false,
        previewPath,
      };
    });
    const rawLoras = Array.isArray(body.loras) ? body.loras : current.loras;
    const loras = rawLoras.map((raw, idx) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new AgentRequestError(400, 'INVALID_LORA', `loras[${idx}] 必须是对象`);
      const l = raw as Record<string, unknown>;
      const id = typeof l.id === 'string' && l.id.trim() ? l.id.trim().slice(0, 80) : makePanelItemId('lora');
      let previewPath = typeof l.previewPath === 'string' ? l.previewPath.trim() : '';
      if (Object.prototype.hasOwnProperty.call(l, 'previewSource')) {
        if (typeof l.previewSource === 'string' && l.previewSource.trim()) {
          const imp = importPreviewFromPath(project.id, id, l.previewSource);
          if (!imp.ok) throw new AgentRequestError(400, 'PREVIEW_IMPORT_FAILED', imp.message || '导入预览图失败');
          previewPath = imp.previewPath || '';
        } else {
          previewPath = '';
        }
      }
      return {
        id,
        name: typeof l.name === 'string' ? l.name : '',
        triggerWord: typeof l.triggerWord === 'string' ? l.triggerWord : '',
        hidden: l.hidden === true,
        previewPath,
      };
    });
    panels = { tabs, prompts, loras };
  } else {
    const itemType = body.itemType === 'prompt' || body.itemType === 'lora' ? body.itemType : '';
    if (!itemType) throw new AgentRequestError(400, 'INVALID_ITEM_TYPE', 'set_preview 需要 itemType=prompt 或 lora');
    const itemId = typeof body.itemId === 'string' ? body.itemId.trim() : '';
    if (!itemId) throw new AgentRequestError(400, 'ITEM_ID_REQUIRED', 'set_preview 需要 itemId');
    const sourcePath = typeof body.sourcePath === 'string' ? body.sourcePath.trim() : '';
    let newPreviewPath = '';
    if (sourcePath) {
      const imp = importPreviewFromPath(project.id, itemId, sourcePath);
      if (!imp.ok) throw new AgentRequestError(400, 'PREVIEW_IMPORT_FAILED', imp.message || '导入预览图失败');
      newPreviewPath = imp.previewPath || '';
    }
    if (itemType === 'prompt') {
      if (!current.prompts.some((p) => p.id === itemId)) throw new AgentRequestError(404, 'ITEM_NOT_FOUND', `找不到提示词「${itemId}」`);
      panels = {
        tabs: current.tabs,
        prompts: current.prompts.map((p) => (p.id === itemId ? {
          ...p,
          previewPath: sourcePath ? newPreviewPath : '',
          ...(typeof body.previewEnabled === 'boolean' ? { previewEnabled: body.previewEnabled } : {}),
        } : p)),
        loras: current.loras,
      };
    } else {
      if (!current.loras.some((l) => l.id === itemId)) throw new AgentRequestError(404, 'ITEM_NOT_FOUND', `找不到 LoRA「${itemId}」`);
      panels = {
        tabs: current.tabs,
        prompts: current.prompts,
        loras: current.loras.map((l) => (l.id === itemId ? { ...l, previewPath: sourcePath ? newPreviewPath : '' } : l)),
      };
    }
  }
  const saved = saveProjectPanels(project.id, panels);
  if (!saved.ok) throw new AgentRequestError(400, 'PANELS_SAVE_FAILED', saved.message || '保存面板失败');
  notifyRendererDataChanged();
  return { ok: true, action, project: panelProjectSummary(project), panels: saved.panels };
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
 * 当前界面视图上下文（get_view）：只读，内存快照由渲染层推送
 * ============================================================ */

export function agentGetView(): Record<string, unknown> {
  const snap = getViewState();
  if (!snap) {
    return {
      ok: true,
      available: false,
      projectId: null,
      project: null,
      folder: '',
      search: '',
      searchMode: 'keyword',
      timeFilter: null,
      tagFilter: null,
      sortMode: '',
      activeCollection: null,
      visibleCount: 0,
      items: [],
      semantic: null,
      note: '当前没有可用的界面视图快照：应用可能以 --agent-service 后台启动、界面尚未加载，或尚未打开任何项目。',
    };
  }
  const project = listAgentProjects(true).find((p) => p.id === snap.projectId);
  return {
    ok: true,
    available: true,
    ...snap,
    project: project
      ? { id: project.id, name: project.name, projectName: project.projectName, resourceDir: project.resourceDir, hidden: project.hidden }
      : null,
    note: '当前界面视图快照（只读、仅内存；界面变化后约 150ms 更新）。items 只列当前筛选结果的前 N 条，完整资源请用 get_selection / find_resources / get_collection。语义模式的 skipped 表示本次查询跳过的过期/缺失向量数。',
  };
}

/* ============================================================
 * 语义搜索 / 共享工作集（当前选中 + 命名收藏集）
 * ============================================================ */

/** 把文件绝对路径解析为「仍存在且在项目资源根内」的通用资源对象；tags 索引按需传入。 */
function resourceItemForProject(
  project: AgentProject,
  absPath: string,
  tagIndex?: NormalizedTagIndex | null,
): Record<string, unknown> | null {
  if (!project.resourceDir) return null;
  const root = path.resolve(project.resourceDir);
  const abs = path.resolve(absPath);
  const relNative = path.relative(root, abs);
  if (!relNative || relNative === '..' || relNative.startsWith(`..${path.sep}`) || path.isAbsolute(relNative)) return null;
  let st: fs.Stats;
  try { st = fs.statSync(abs); } catch { return null; }
  if (!st.isFile()) return null;
  const rel = relNative.replace(/\\/g, '/');
  const name = path.basename(abs);
  const tags = tagIndex ? (tagIndex.byPath[rel.replace(/\//g, '\\')] ?? tagIndex.byPath[rel] ?? []) : [];
  return {
    projectId: project.id,
    projectName: project.name,
    name,
    relativePath: rel,
    path: abs,
    fileUrl: pathToFileURL(abs).href,
    url: buildMediaUrl(abs),
    kind: mediaKindFromName(name),
    size: st.size,
    mtime: st.mtime.toISOString(),
    tags,
  };
}

/** 当前界面里用户选中的资源（只读）；供 Agent 直接拿「用户指的是这些文件」。 */
export function agentGetSelection(): Record<string, unknown> {
  const snap = getWorkspaceSelection();
  if (!snap.projectId) {
    return {
      ok: true, projectId: null, project: null, selectedCount: snap.paths.length,
      count: 0, missing: 0, updatedAt: snap.updatedAt, items: [],
      note: '当前没有选中的资源：请在应用资源区勾选文件后重试',
    };
  }
  const project = listAgentProjects(true).find((p) => p.id === snap.projectId);
  if (!project) {
    return {
      ok: true, projectId: snap.projectId, project: null, selectedCount: snap.paths.length,
      count: 0, missing: snap.paths.length, updatedAt: snap.updatedAt, items: [],
      note: '当前选中的项目已不存在或已被删除',
    };
  }
  const tagIndex = readTagIndex(project);
  const items: Array<Record<string, unknown>> = [];
  for (const abs of snap.paths) {
    const item = resourceItemForProject(project, abs, tagIndex);
    if (item) items.push(item);
  }
  return {
    ok: true,
    projectId: project.id,
    project: { id: project.id, name: project.name, projectName: project.projectName, resourceDir: project.resourceDir },
    selectedCount: snap.paths.length,
    count: items.length,
    missing: snap.paths.length - items.length,
    updatedAt: snap.updatedAt,
    items,
    note: snap.paths.length === 0
      ? '当前没有选中的资源：请在应用资源区勾选文件后重试'
      : '用户在应用界面中当前选中的资源（只读）；返回的文件均已确认存在且在项目资源根内。',
  };
}

/** 列出命名收藏集（只含元数据与数量，不含路径）。 */
export function agentListCollections(): Record<string, unknown> {
  const summaries = listCollectionSummaries();
  return {
    ok: true,
    total: summaries.length,
    collections: summaries.map((c) => (c.kind === 'rule'
      ? { id: c.id, name: c.name, kind: 'rule', count: null, rule: c.rule, createdAt: c.createdAt, updatedAt: c.updatedAt }
      : { id: c.id, name: c.name, kind: 'static', count: c.count, createdAt: c.createdAt, updatedAt: c.updatedAt })),
    note: 'kind=static 为固定快照（count 为保存条目数）；kind=rule 为智能收藏集（count 为 null，需用 get_collection 实时求值）。用 get_collection 传 collection（id 或名称）获取真实资源路径。',
  };
}

/** 取某个命名收藏集的真实资源：静态快照逐条校验，智能规则实时扫描求值。 */
export async function agentGetCollection(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const rawRef = body.collection ?? body.name ?? body.id;
  const ref = typeof rawRef === 'string' ? rawRef.trim() : '';
  if (!ref) throw new AgentRequestError(400, 'COLLECTION_REQUIRED', '请提供 collection（收藏集 id 或名称）');
  const file = readCollectionsFile();
  const found = file.collections.find((c) => c.id === ref)
    ?? file.collections.find((c) => c.name.toLowerCase() === ref.toLowerCase());
  if (!found) {
    throw new AgentRequestError(404, 'COLLECTION_NOT_FOUND', `找不到收藏集「${ref}」；先用 list_collections 查看可用的收藏集`);
  }
  if (found.kind === 'rule') {
    const evaluated = await evaluateRuleCollection(found.rule ?? {});
    if (!evaluated.ok) throw new AgentRequestError(500, 'RULE_EVAL_FAILED', evaluated.message || '智能收藏集求值失败');
    const nowIso = new Date().toISOString();
    return {
      ok: true,
      collection: {
        id: found.id, name: found.name, kind: 'rule', createdAt: found.createdAt, updatedAt: found.updatedAt,
        rule: found.rule, evaluatedAt: nowIso,
      },
      count: evaluated.items.length,
      missing: 0,
      missingProjects: evaluated.missingProjects,
      scanned: evaluated.scanned,
      truncated: evaluated.truncated,
      items: evaluated.items,
      note: evaluated.truncated
        ? `规则收藏集实时求值；扫描达到 ${evaluated.scanned} 个媒体文件上限，结果可能不完整。`
        : '规则收藏集按当前文件实时求值（最新在前）；标签来自已有嵌入索引，未索引文件只按路径匹配关键词。',
    };
  }
  const projects = new Map(listAgentProjects(true).map((p) => [p.id, p]));
  const tagCache = new Map<string, NormalizedTagIndex | null>();
  const items: Array<Record<string, unknown>> = [];
  for (const entry of found.items) {
    const project = projects.get(entry.projectId);
    if (!project || !project.resourceDir) continue;
    if (!tagCache.has(project.id)) tagCache.set(project.id, readTagIndex(project));
    const abs = path.resolve(path.resolve(project.resourceDir), entry.relPath);
    const item = resourceItemForProject(project, abs, tagCache.get(project.id) ?? null);
    if (item) items.push(item);
  }
  return {
    ok: true,
    collection: {
      id: found.id, name: found.name, kind: 'static', createdAt: found.createdAt, updatedAt: found.updatedAt,
      storedCount: found.items.length,
    },
    count: items.length,
    missing: found.items.length - items.length,
    items,
    note: '收藏集条目按所属项目资源根解析；已删除或移走的条目会被跳过（missing 为跳过数量）。',
  };
}

interface SemanticVectorRecord {
  relPath: string;
  kind: string;
  size: number;
  mtime: number;
  vector: number[];
}

interface SemanticVectorCacheEntry {
  mtimeMs: number;
  fileSize: number;
  vectors: SemanticVectorRecord[];
}

const SEMANTIC_DIM = 768;
const SEMANTIC_KINDS = new Set(['image', 'video', 'audio', 'design', 'model', 'file', 'other']);
const semanticVectorCache = new Map<string, SemanticVectorCacheEntry>();

/** 读取并缓存项目索引向量（vectors.jsonl 中同一 relPath 后写覆盖前写，与 worker 语义一致）。 */
function readSemanticVectors(project: AgentProject): SemanticVectorCacheEntry {
  const file = path.join(app.getPath('userData'), 'embed', 'index', project.id, 'vectors.jsonl');
  let stat: fs.Stats;
  try { stat = fs.statSync(file); } catch { return { mtimeMs: 0, fileSize: 0, vectors: [] }; }
  const cached = semanticVectorCache.get(project.id);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.fileSize === stat.size) return cached;
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { return { mtimeMs: 0, fileSize: 0, vectors: [] }; }
  const dedup = new Map<string, SemanticVectorRecord>();
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const rec = JSON.parse(line) as Record<string, unknown>;
      const relPath = typeof rec.relPath === 'string' ? rec.relPath.replace(/\\/g, '/').replace(/^\/+/, '') : '';
      const vec = rec.vector;
      if (!relPath || !Array.isArray(vec) || vec.length !== SEMANTIC_DIM) continue;
      let ok = true;
      const vector: number[] = new Array(SEMANTIC_DIM);
      for (let i = 0; i < SEMANTIC_DIM; i += 1) {
        const n = Number(vec[i]);
        if (!Number.isFinite(n)) { ok = false; break; }
        vector[i] = n;
      }
      if (!ok) continue;
      dedup.set(relPath.toLowerCase(), {
        relPath,
        kind: typeof rec.kind === 'string' ? rec.kind : mediaKindFromName(relPath),
        size: Number(rec.size),
        mtime: Number(rec.mtime),
        vector,
      });
    } catch { /* 跳过坏行，不影响其余向量 */ }
  }
  const entry: SemanticVectorCacheEntry = { mtimeMs: stat.mtimeMs, fileSize: stat.size, vectors: Array.from(dedup.values()) };
  semanticVectorCache.set(project.id, entry);
  return entry;
}

/**
 * 语义搜索：把自然语言查询编码为 768 维向量（检索前缀由 semantic_query.py 统一加），
 * 与各项目 vectors.jsonl 中仍存在且签名一致的媒体向量做余弦相似度排序。
 */
export async function agentSearchSemantic(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const query = typeof body.query === 'string' ? body.query.trim() : '';
  if (!query) throw new AgentRequestError(400, 'QUERY_REQUIRED', '请提供 query（自然语言描述）');
  if (query.length > 2000) throw new AgentRequestError(400, 'QUERY_TOO_LONG', 'query 最长 2000 个字符');
  const kindFilter = typeof body.kind === 'string' ? body.kind.trim().toLowerCase() : '';
  if (kindFilter && !SEMANTIC_KINDS.has(kindFilter)) {
    throw new AgentRequestError(400, 'INVALID_KIND', 'kind 只支持 image/video/audio/design/model/file/other');
  }
  const limit = clampInt(body.limit, 20, 1, 100);
  const offset = clampInt(body.offset, 0, 0, 1000000);
  const projects = searchableProjects(body.projectId ?? body.project);
  if (!projects.length) {
    throw new AgentRequestError(404, 'NO_PROJECTS', '没有可检索的项目：请先在应用里配置项目资源目录');
  }

  interface SemanticCandidate { item: Record<string, unknown>; vector: number[]; }
  const candidates: SemanticCandidate[] = [];
  const searched: Array<Record<string, unknown>> = [];
  let totalVectors = 0;
  const skipped = { stale: 0, missing: 0, kindFiltered: 0 };
  for (const p of projects) {
    if (!p.resourceDir) continue;
    const entry = readSemanticVectors(p);
    const tagIndex = readTagIndex(p);
    let valid = 0;
    let projectStale = 0;
    let projectMissing = 0;
    const root = path.resolve(p.resourceDir);
    for (const rec of entry.vectors) {
      totalVectors += 1;
      if (kindFilter && rec.kind.toLowerCase() !== kindFilter) { skipped.kindFiltered += 1; continue; }
      const abs = path.resolve(root, rec.relPath);
      const item = resourceItemForProject(p, abs, tagIndex);
      if (!item) { projectMissing += 1; continue; }
      // 文件被改过/替换：索引向量已过期，不作为语义结果返回（重新索引后恢复）。
      if (Number.isFinite(rec.size) && rec.size >= 0 && Number(item.size) !== rec.size) { projectStale += 1; continue; }
      if (Number.isFinite(rec.mtime) && rec.mtime > 0) {
        try {
          const actualSec = fs.statSync(abs).mtimeMs / 1000;
          if (Math.abs(actualSec - rec.mtime) > 2) { projectStale += 1; continue; }
        } catch { projectMissing += 1; continue; }
      }
      valid += 1;
      candidates.push({ item, vector: rec.vector });
    }
    skipped.stale += projectStale;
    skipped.missing += projectMissing;
    searched.push({ id: p.id, name: p.name, vectors: entry.vectors.length, valid, stale: projectStale, missing: projectMissing, hasIndex: entry.vectors.length > 0 });
  }
  if (totalVectors === 0) {
    throw new AgentRequestError(409, 'NO_VECTOR_INDEX', '尚无向量索引：请先在应用中对项目启动嵌入索引（EmbeddingGemma 2）后再做语义搜索');
  }
  const note = 'score 为查询向量与媒体索引向量的余弦相似度（查询使用检索前缀 task: search result | query:），跨模态绝对阈值未校准；scorePercentile 为同一媒体类型内、按本次候选集升序排名的百分位（0–100，仅作类型内相对比较，不是置信度）；仅返回仍存在、位于资源根内且与索引签名一致的资源。';
  if (candidates.length === 0) {
    return {
      ok: true, query, results: [], total: 0, returned: 0, offset, hasMore: false,
      indexed: totalVectors, skipped, scoreByKind: {}, searchedProjects: searched, note,
    };
  }
  let queryVec: number[];
  try {
    queryVec = await semanticEncodeQuery(query);
  } catch (err) {
    throw new AgentRequestError(503, 'SEMANTIC_UNAVAILABLE', `语义查询不可用：${err instanceof Error ? err.message : String(err)}`);
  }
  const scored: Array<Record<string, unknown>> = candidates.map((c) => {
    let dot = 0;
    for (let i = 0; i < SEMANTIC_DIM; i += 1) dot += queryVec[i] * c.vector[i];
    return { ...c.item, score: Math.round(dot * 10000) / 10000 };
  });
  scored.sort((a, b) => (Number(b.score) - Number(a.score)) || String(a.name).localeCompare(String(b.name), 'zh-Hans-CN'));
  const scoresByKind = new Map<string, number[]>();
  for (const entry of scored) {
    const kind = String(entry.kind || 'other');
    const list = scoresByKind.get(kind) ?? [];
    list.push(Number(entry.score) || 0);
    scoresByKind.set(kind, list);
  }
  for (const list of scoresByKind.values()) list.sort((a, b) => a - b);
  for (const entry of scored) {
    const kind = String(entry.kind || 'other');
    const list = scoresByKind.get(kind) ?? [];
    const score = Number(entry.score) || 0;
    let le = 0;
    while (le < list.length && list[le] <= score) le += 1;
    entry.scorePercentile = list.length > 1 ? Math.round(((le - 1) / (list.length - 1)) * 100) : 100;
    entry.scoreKindCount = list.length;
  }
  const scoreByKind: Record<string, { count: number; min: number; median: number; max: number }> = {};
  for (const [kind, list] of scoresByKind) {
    if (list.length === 0) continue;
    const mid = Math.floor(list.length / 2);
    const median = list.length % 2 === 1 ? list[mid] : (list[mid - 1] + list[mid]) / 2;
    scoreByKind[kind] = {
      count: list.length,
      min: Math.round(list[0] * 10000) / 10000,
      median: Math.round(median * 10000) / 10000,
      max: Math.round(list[list.length - 1] * 10000) / 10000,
    };
  }
  const results = scored.slice(offset, offset + limit);
  return {
    ok: true, query, results, total: scored.length,
    returned: results.length, offset,
    hasMore: offset + results.length < scored.length,
    indexed: totalVectors,
    skipped,
    scoreByKind,
    searchedProjects: searched,
    note,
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
  if (url.pathname === '/v1/projects/manage' && req.method === 'POST') {
    const body = await readJsonBody(req);
    sendJson(res, 200, agentProjectManage(body));
    return;
  }
  if (url.pathname === '/v1/project-panels/get' && req.method === 'POST') {
    const body = await readJsonBody(req);
    sendJson(res, 200, agentGetProjectPanels(body));
    return;
  }
  if (url.pathname === '/v1/project-panels/manage' && req.method === 'POST') {
    const body = await readJsonBody(req);
    sendJson(res, 200, agentManageProjectPanels(body));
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
  if (url.pathname === '/v1/semantic/search' && req.method === 'POST') {
    if (!config.tagSearchEnabled) throw new AgentRequestError(403, 'TAG_SEARCH_DISABLED', '资源检索与工作集已在应用中关闭');
    const body = await readJsonBody(req);
    sendJson(res, 200, await agentSearchSemantic(body));
    return;
  }
  if (url.pathname === '/v1/selection' && req.method === 'GET') {
    if (!config.tagSearchEnabled) throw new AgentRequestError(403, 'TAG_SEARCH_DISABLED', '资源检索与工作集已在应用中关闭');
    sendJson(res, 200, agentGetSelection());
    return;
  }
  if (url.pathname === '/v1/collections' && req.method === 'GET') {
    if (!config.tagSearchEnabled) throw new AgentRequestError(403, 'TAG_SEARCH_DISABLED', '资源检索与工作集已在应用中关闭');
    sendJson(res, 200, agentListCollections());
    return;
  }
  if (url.pathname === '/v1/collections/items' && req.method === 'POST') {
    if (!config.tagSearchEnabled) throw new AgentRequestError(403, 'TAG_SEARCH_DISABLED', '资源检索与工作集已在应用中关闭');
    const body = await readJsonBody(req);
    sendJson(res, 200, await agentGetCollection(body));
    return;
  }
  if (url.pathname === '/v1/view' && req.method === 'GET') {
    if (!config.tagSearchEnabled) throw new AgentRequestError(403, 'TAG_SEARCH_DISABLED', '资源检索与工作集已在应用中关闭');
    sendJson(res, 200, agentGetView());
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
    tools: ['list_projects', 'project_control', 'search_tags', 'find_resources', 'search_semantic', 'get_selection', 'get_view', 'list_collections', 'get_collection', 'project_manage', 'get_project_panels', 'manage_project_panels'],
    generatedAt: new Date().toISOString(),
  };
}
