import { app } from 'electron';
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { getEmbedRoots } from './assets.cjs';
import { backupBeforeWrite, pushTrashEntry, removeTrashEntry, type TrashEntry } from './safety.cjs';

export type EmbedState = 'idle' | 'running' | 'paused' | 'done' | 'error';

export interface EmbedStatusResult {
  state: EmbedState;
  indexed: number;
  total: number;
  message?: string;
  updatedAt?: string;
}

export interface EmbedResult {
  ok: boolean;
  message?: string;
}

export interface EmbedTagCount {
  label: string;
  count: number;
}

export interface EmbedTagsResult {
  indexed: number;
  tags: EmbedTagCount[];
  byPath: Record<string, string[]>;
}

/** 应用设置里的嵌入模型配置（写在 userData/embed-settings.json，不入库） */
export interface EmbedSettings {
  modelPath: string;
  autoIndexEnabled: boolean;
}

export function embedSettingsFile(): string {
  return path.join(app.getPath('userData'), 'embed-settings.json');
}

/** 打包预置：安装包 resources/embed-settings.json（不含模型本身，仅首次运行的初始设置）。 */
export function bundledEmbedSettingsFile(): string {
  return path.join(process.resourcesPath ?? '', 'embed-settings.json');
}

function parseEmbedSettingsFile(file: string): EmbedSettings | null {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      return {
        modelPath: typeof raw.modelPath === 'string' ? raw.modelPath.trim() : '',
        autoIndexEnabled: raw.autoIndexEnabled === true,
      };
    }
  } catch {
    /* 文件不存在或损坏：未配置 */
  }
  return null;
}

export function readEmbedSettings(): EmbedSettings {
  // 用户已保存的设置永远优先（包括用户主动清空模型路径）；仅用户设置缺失时读取打包预置。
  const user = parseEmbedSettingsFile(embedSettingsFile());
  if (user) return user;
  if (app.isPackaged && process.resourcesPath && !process.argv.includes('--smoke')) {
    const preset = parseEmbedSettingsFile(bundledEmbedSettingsFile());
    if (preset) return preset;
  }
  return { modelPath: '', autoIndexEnabled: false };
}

export function getEmbedSettings(): { ok: boolean; settings: EmbedSettings } {
  return { ok: true, settings: readEmbedSettings() };
}

/** 保存嵌入设置；只更新 patch 中出现的字段，避免旧前端清掉新字段或新前端清掉模型路径 */
export function saveEmbedSettings(patch: { modelPath?: unknown; autoIndexEnabled?: unknown }): { ok: boolean; message?: string; settings?: EmbedSettings } {
  const current = readEmbedSettings();
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    return { ok: false, message: '设置格式无效', settings: current };
  }
  const hasOwn = (key: string): boolean => Object.prototype.hasOwnProperty.call(patch, key);
  const hasModel = hasOwn('modelPath');
  const hasAuto = hasOwn('autoIndexEnabled');
  if (!hasModel && !hasAuto) {
    return { ok: true, message: '嵌入设置未变更', settings: current };
  }
  const next: EmbedSettings = { ...current };
  if (hasAuto) {
    if (typeof patch.autoIndexEnabled !== 'boolean') {
      return { ok: false, message: 'autoIndexEnabled 必须是布尔值', settings: current };
    }
    next.autoIndexEnabled = patch.autoIndexEnabled;
  }
  if (hasModel) {
    if (typeof patch.modelPath !== 'string') {
      return { ok: false, message: '模型路径必须是字符串', settings: current };
    }
    const raw = patch.modelPath.trim().replace(/^["']+|["']+$/g, '').trim();
    let modelPath = '';
    if (raw) {
      try {
        modelPath = path.resolve(raw);
      } catch {
        modelPath = raw;
      }
      let isDir = false;
      try {
        isDir = fs.statSync(modelPath).isDirectory();
      } catch {
        isDir = false;
      }
      if (!isDir) return { ok: false, message: `模型目录不存在或不是文件夹：${raw}`, settings: current };
    }
    next.modelPath = modelPath;
  }
  try {
    fs.mkdirSync(path.dirname(embedSettingsFile()), { recursive: true });
    fs.writeFileSync(embedSettingsFile(), JSON.stringify(next, null, 2), 'utf8');
  } catch (err) {
    return { ok: false, message: `保存嵌入设置失败：${String(err).slice(0, 160)}`, settings: current };
  }
  let message = '';
  if (hasModel && hasAuto) {
    message = next.modelPath ? '已保存嵌入模型路径和自动更新设置' : '已清除嵌入模型路径并保存自动更新设置';
  } else if (hasModel) {
    message = next.modelPath ? '已保存嵌入模型路径' : '已清除嵌入模型路径';
  } else {
    message = next.autoIndexEnabled ? '已开启空闲自动更新' : '已关闭空闲自动更新';
  }
  return { ok: true, message, settings: next };
}

/** 索引 worker 使用的 Python：优先环境变量 LRC_PYTHON，否则 PATH 中的 python */
export function getConfiguredPython(): string {
  return (process.env.LRC_PYTHON || '').trim() || 'python';
}

/** 本地 Embedding 模型目录：优先用「设置」里保存的路径，未保存时回退环境变量 LRC_EMBED_MODEL */
export function getResolvedModelDir(): string {
  return readEmbedSettings().modelPath || (process.env.LRC_EMBED_MODEL || '').trim();
}

/** 嵌入索引根目录：<userData>/embed/index（只计算路径，不创建目录） */
export function resolveEmbedIndexDir(): string {
  return path.resolve(app.getPath('userData'), 'embed', 'index');
}

/** 由当前已配置的根目录动态构造 worker 的 --roots 参数（id=path;...） */
function buildRootsArg(): string {
  const roots = getEmbedRoots();
  return Object.keys(roots).map((id) => `${id}=${roots[id]}`).join(';');
}

function resolveConfiguredModel(): { ok: boolean; dir: string; message?: string } {
  const dir = getResolvedModelDir();
  if (!dir) {
    return { ok: false, dir: '', message: '未配置嵌入模型目录，请在「项目设置 → 嵌入模型」中填写模型文件夹路径后重试' };
  }
  if (path.isAbsolute(dir)) {
    try {
      if (!fs.statSync(dir).isDirectory()) {
        return { ok: false, dir, message: `嵌入模型路径不是目录：${dir}（请检查「项目设置 → 嵌入模型」）` };
      }
    } catch {
      return { ok: false, dir, message: `嵌入模型目录不存在：${dir}（请检查「项目设置 → 嵌入模型」）` };
    }
  }
  return { ok: true, dir };
}

function embedDir(): string {
  const dir = path.join(app.getPath('userData'), 'embed');
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {
    /* ignore */
  }
  return dir;
}

function pauseFile(): string {
  return path.join(embedDir(), 'pause');
}

function progressFile(): string {
  return path.join(embedDir(), 'progress.json');
}

function stateFile(): string {
  return path.join(embedDir(), 'state.json');
}

function indexDir(): string {
  return resolveEmbedIndexDir();
}

function workerLog(): string {
  return path.join(embedDir(), 'worker.log');
}

function workerPidFile(): string {
  return path.join(embedDir(), 'worker.pid');
}

export function resolveEmbedWorkerScript(): string | null {
  const candidates: string[] = [];
  try {
    candidates.push(path.join(app.getAppPath(), 'tools', 'embed_index.py'));
  } catch {
    /* ignore */
  }
  if (process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, 'tools', 'embed_index.py'));
    candidates.push(path.join(process.resourcesPath, 'app.asar.unpacked', 'tools', 'embed_index.py'));
  }
  candidates.push(path.join(path.dirname(process.execPath), 'tools', 'embed_index.py'));
  candidates.push(path.resolve(path.dirname(process.execPath), '..', '..', 'tools', 'embed_index.py'));
  for (const c of candidates) {
    try {
      if (fs.existsSync(c)) return c;
    } catch {
      /* ignore */
    }
  }
  return null;
}

function readPidFile(): number | null {
  try {
    const raw = fs.readFileSync(workerPidFile(), 'utf8').trim();
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
  } catch {
    return null;
  }
}

function isWorkerAlive(): boolean {
  const pid = readPidFile();
  if (pid === null) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** 索引/重新打标 worker 是否仍持有模型内存（供语义查询侧做互斥判断）。 */
export function isEmbedWorkerActive(): boolean {
  return isWorkerAlive();
}

/**
 * 索引 worker 启动前释放语义模型：两者同时加载约 1.7GB + 3.5GB，本机内存紧张。
 * 用运行期 require 避免 embed ↔ semantic 的顶层循环依赖；失败不影响索引启动。
 */
function releaseSemanticModelForIndex(): boolean {
  try {
    const sem = require('./semantic.cjs') as {
      semanticWorkerStatus: () => { ready: boolean; loading: boolean };
      stopSemanticWorker: (reason?: string) => void;
    };
    const st = sem.semanticWorkerStatus();
    if (st.ready || st.loading) {
      sem.stopSemanticWorker('index');
      return true;
    }
  } catch {
    /* 语义模块不可用时忽略 */
  }
  return false;
}

interface ParsedProgress {
  exists: boolean;
  state: EmbedState;
  indexed: number;
  total: number;
  message?: string;
  updatedAt?: string;
  corrupt?: boolean;
}

const VALID_STATES: EmbedState[] = ['idle', 'running', 'paused', 'done', 'error'];

function readProgress(): ParsedProgress {
  let raw = '';
  try {
    raw = fs.readFileSync(progressFile(), 'utf8');
  } catch {
    return { exists: false, state: 'idle', indexed: 0, total: 0 };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return { exists: true, state: 'error', indexed: 0, total: 0, message: '进度文件格式无效', corrupt: true };
    }
    const obj = parsed as Record<string, unknown>;
    const state = typeof obj.state === 'string' && (VALID_STATES as string[]).includes(obj.state)
      ? (obj.state as EmbedState)
      : 'error';
    const indexed = typeof obj.indexed === 'number' && Number.isFinite(obj.indexed) ? obj.indexed : 0;
    const total = typeof obj.total === 'number' && Number.isFinite(obj.total) ? obj.total : 0;
    const out: ParsedProgress = {
      exists: true,
      state,
      indexed,
      total,
    };
    if (typeof obj.message === 'string') out.message = obj.message;
    if (typeof obj.updatedAt === 'string') out.updatedAt = obj.updatedAt;
    return out;
  } catch {
    return { exists: true, state: 'error', indexed: 0, total: 0, message: '进度文件无法解析', corrupt: true };
  }
}

/** 启动 / 恢复 Embedding 索引 worker（detached，应用关闭后继续跑） */
export function embedStart(): EmbedResult {
  try {
    const dir = embedDir();
    if (isWorkerAlive()) {
      if (fs.existsSync(pauseFile())) {
        try {
          fs.unlinkSync(pauseFile());
        } catch (err) {
          return { ok: false, message: `恢复失败：${String(err)}` };
        }
        return { ok: true, message: '已恢复索引任务' };
      }
      return { ok: true, message: '索引已在运行' };
    }

    const releasedSemantic = releaseSemanticModelForIndex();
    const model = resolveConfiguredModel();
    if (!model.ok) return { ok: false, message: model.message };

    const workerScript = resolveEmbedWorkerScript();
    if (!workerScript) {
      return { ok: false, message: '找不到 tools/embed_index.py（打包时需把该文件一并包含）' };
    }
    const python = getConfiguredPython();
    if (path.isAbsolute(python) && !fs.existsSync(python)) {
      return { ok: false, message: `Python 不存在：${python}` };
    }

    // 清理上次残留的暂停标记 / pid
    try {
      if (fs.existsSync(pauseFile())) fs.unlinkSync(pauseFile());
    } catch {
      /* ignore */
    }
    try {
      fs.mkdirSync(indexDir(), { recursive: true });
    } catch {
      /* ignore */
    }

    ensureTagDefs();
    // 先写入 running 初始进度：旧版只有 worker 首次落盘后界面才看到运行中，
    // 这里能让自适应轮询立即进入“运行中”，并覆盖上一次残留的 done/error 状态。
    try {
      fs.writeFileSync(progressFile(), JSON.stringify({
        state: 'running', indexed: 0, total: 0, message: '正在启动索引…', updatedAt: new Date().toISOString(),
      }, null, 2), 'utf8');
    } catch {
      /* best effort */
    }
    const rootsArg = buildRootsArg();
    const args = [
      workerScript,
      '--pause-file', pauseFile(),
      '--progress-file', progressFile(),
      '--state-file', stateFile(),
      '--index-dir', indexDir(),
      '--roots', rootsArg,
      '--model', model.dir,
      '--tags-config', tagDefsFile(),
    ];

    let logFd: number | null = null;
    let stdio: Array<'ignore' | number> = ['ignore', 'ignore', 'ignore'];
    try {
      logFd = fs.openSync(workerLog(), 'a');
      stdio = ['ignore', logFd, logFd];
    } catch {
      stdio = ['ignore', 'ignore', 'ignore'];
    }

    const cwd = path.resolve(path.dirname(workerScript), '..');
    const child = spawn(python, args, {
      cwd,
      detached: true,
      stdio,
      windowsHide: true,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
    });
    const pid = child.pid;
    if (logFd !== null) {
      try {
        fs.closeSync(logFd);
      } catch {
        /* ignore */
      }
      logFd = null;
    }
    try {
      child.unref();
    } catch {
      /* ignore */
    }
    if (typeof pid !== 'number' || !Number.isFinite(pid)) {
      return { ok: false, message: '索引进程未能创建（无 PID）' };
    }
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(workerPidFile(), String(pid), 'utf8');
    } catch {
      /* ignore */
    }
    return { ok: true, message: `已启动索引任务（PID ${pid}）${releasedSemantic ? '（已释放语义模型内存）' : ''}` };
  } catch (err) {
    return { ok: false, message: `启动索引失败：${String(err)}` };
  }
}

/** 请求暂停：写入 pause 文件，worker 下一轮检查时暂停 */
export function embedPause(): EmbedResult {
  try {
    embedDir();
    fs.writeFileSync(pauseFile(), new Date().toISOString(), 'utf8');
    return { ok: true, message: '已请求暂停索引' };
  } catch (err) {
    return { ok: false, message: `写入暂停标记失败：${String(err)}` };
  }
}

/** 读取进度；若 worker 已退出但进度仍停在 running/paused，按契约修正为 done 或 error */
export function embedStatus(): EmbedStatusResult {
  try {
    const prog = readProgress();
    if (!prog.exists) return { state: 'idle', indexed: 0, total: 0 };
    let state: EmbedState = prog.state;
    let message = prog.message;
    if (!isWorkerAlive() && (state === 'running' || state === 'paused')) {
      if (prog.total > 0 && prog.indexed >= prog.total) {
        state = 'done';
      } else {
        state = 'error';
        if (!message) message = '索引进程已退出';
      }
      try {
        const updated = {
          state,
          indexed: prog.indexed,
          total: prog.total,
          message: message ?? '',
          updatedAt: new Date().toISOString(),
        };
        fs.writeFileSync(progressFile(), JSON.stringify(updated, null, 2), 'utf8');
      } catch {
        /* best effort */
      }
    }
    const out: EmbedStatusResult = { state, indexed: prog.indexed, total: prog.total };
    if (message) out.message = message;
    if (prog.updatedAt) out.updatedAt = prog.updatedAt;
    return out;
  } catch (err) {
    return { state: 'error', indexed: 0, total: 0, message: String(err) };
  }
}

/**
 * 读取 embed 索引目录里某项目的语义标签：
 *   <userData>/embed/index/<project>/tags.json  { byPath, counts }
 * 若 byPath 的 key 是相对路径，则结合同目录 meta.json 的 root 转成绝对路径。
 * 文件不存在 / 解析失败 / 项目名非法时返回空结果，不抛异常。
 */
export function embedTags(projectId: unknown): EmbedTagsResult {
  const empty: EmbedTagsResult = { indexed: 0, tags: [], byPath: {} };
  try {
    const pid = String(projectId ?? '');
    if (!pid || pid.includes('..') || !/^[A-Za-z0-9._-]+$/.test(pid)) return empty;
    const pdir = path.join(indexDir(), pid);
    const tagsPath = path.join(pdir, 'tags.json');

    let raw = '';
    try {
      raw = fs.readFileSync(tagsPath, 'utf8');
    } catch {
      return empty;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return empty;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return empty;
    const obj = parsed as Record<string, unknown>;

    let metaRoot = '';
    try {
      const meta: unknown = JSON.parse(fs.readFileSync(path.join(pdir, 'meta.json'), 'utf8'));
      if (meta && typeof meta === 'object' && !Array.isArray(meta)) {
        const rootVal = (meta as Record<string, unknown>).root;
        if (typeof rootVal === 'string' && rootVal) metaRoot = rootVal;
      }
    } catch {
      /* meta.json 缺失/非法：相对路径保持原样 */
    }

    const byPath: Record<string, string[]> = {};
    const byPathRaw = obj.byPath;
    if (byPathRaw && typeof byPathRaw === 'object' && !Array.isArray(byPathRaw)) {
      for (const [k, v] of Object.entries(byPathRaw as Record<string, unknown>)) {
        if (!k) continue;
        let key = k;
        try {
          if (path.isAbsolute(key)) key = path.resolve(key);
          else if (metaRoot) key = path.resolve(metaRoot, key);
        } catch {
          /* 保留原始 key */
        }
        const arr: string[] = Array.isArray(v)
          ? v.filter((x): x is string => typeof x === 'string' && x.length > 0)
          : typeof v === 'string' && v.length > 0 ? [v] : [];
        const merged = byPath[key] ? [...byPath[key]] : [];
        for (const t of arr) {
          if (!merged.includes(t)) merged.push(t);
        }
        byPath[key] = merged;
      }
    }

    let tags: EmbedTagCount[] = [];
    const countsRaw = obj.counts;
    if (countsRaw && typeof countsRaw === 'object' && !Array.isArray(countsRaw)) {
      for (const [label, cnt] of Object.entries(countsRaw as Record<string, unknown>)) {
        if (!label) continue;
        const n = typeof cnt === 'number' ? cnt : Number(cnt);
        if (Number.isFinite(n)) tags.push({ label, count: n });
      }
    }
    if (tags.length === 0) {
      const counter = new Map<string, number>();
      for (const arr of Object.values(byPath)) {
        for (const label of arr) counter.set(label, (counter.get(label) ?? 0) + 1);
      }
      tags = Array.from(counter.entries()).map(([label, count]) => ({ label, count }));
    }
    tags.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'zh-Hans-CN'));

    const indexedRaw = obj.indexed;
    const indexed = typeof indexedRaw === 'number' && Number.isFinite(indexedRaw)
      ? indexedRaw
      : Object.keys(byPath).length;
    return { indexed, tags, byPath };
  } catch {
    return empty;
  }
}


/* ============================================================
 * 用户自定义媒体标签定义（tag-defs.json）+ 重新打标
 * ============================================================ */

export type TagGroup = 'visual' | 'audio';

export interface TaxonomyDimension {
  name: string;
  group: TagGroup;
  description?: string;
  order?: number;
}

export interface TagDef {
  label: string;
  prototype: string;
  group: TagGroup;
  dimension?: string;
}

export interface TagDefs {
  threshold: number;
  taxonomyVersion?: number;
  dimensions?: TaxonomyDimension[];
  tags: TagDef[];
}

export interface TagDefResult {
  ok: boolean;
  message?: string;
  defs?: TagDefs;
  trashId?: string;
}

export function tagDefsFile(): string {
  return path.join(app.getPath('userData'), 'embed', 'tag-defs.json');
}

const TAXONOMY_VERSION = 2;

function taxonomyCandidates(): string[] {
  const out: string[] = [];
  try {
    out.push(path.join(__dirname, '..', 'data', 'media-taxonomy.json'));
  } catch {
    /* ignore */
  }
  try {
    out.push(path.join(app.getAppPath(), 'data', 'media-taxonomy.json'));
  } catch {
    /* ignore */
  }
  if (process.resourcesPath) out.push(path.join(process.resourcesPath, 'data', 'media-taxonomy.json'));
  return out;
}

export function defaultTagDefs(): TagDefs {
  for (const candidate of taxonomyCandidates()) {
    try {
      if (!fs.existsSync(candidate)) continue;
      const parsed = normalizeTagDefs(JSON.parse(fs.readFileSync(candidate, 'utf8')));
      if (parsed && parsed.tags.length > 0) {
        return {
          threshold: parsed.threshold,
          taxonomyVersion: TAXONOMY_VERSION,
          dimensions: parsed.dimensions ?? [],
          tags: parsed.tags,
        };
      }
    } catch {
      /* try next candidate */
    }
  }
  return {
    threshold: 0.28,
    taxonomyVersion: TAXONOMY_VERSION,
    dimensions: [
      { name: '主体', group: 'visual', order: 1, description: '画面主体内容' },
      { name: '音频类别', group: 'audio', order: 1, description: '声音主要类型' },
    ],
    tags: [
      { label: '#人物', prototype: '画面主体人物、人像、肖像、角色', group: 'visual', dimension: '主体' },
      { label: '#物品', prototype: '物品、产品、家具、工具、器物特写', group: 'visual', dimension: '主体' },
      { label: '#动物', prototype: '动物、宠物、卡通动物角色', group: 'visual', dimension: '主体' },
      { label: '#风景', prototype: '自然风景、山水、天空、户外景色', group: 'visual', dimension: '主体' },
      { label: '#音乐', prototype: '音乐、旋律、配乐、背景音乐、演奏', group: 'audio', dimension: '音频类别' },
      { label: '#音效', prototype: '短促音效、点击、提示音、环境声、转场声', group: 'audio', dimension: '音频类别' },
    ],
  };
}

function normTagLabel(label: string): string {
  const t = label.trim();
  return t.startsWith('#') ? t : `#${t}`;
}

export function normalizeTagDefs(raw: unknown): TagDefs | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.tags)) return null;
  const dimensions: TaxonomyDimension[] = [];
  if (Array.isArray(obj.dimensions)) {
    for (const item of obj.dimensions) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const d = item as Record<string, unknown>;
      const name = typeof d.name === 'string' ? d.name.trim() : '';
      if (!name) continue;
      if (d.group !== 'visual' && d.group !== 'audio') continue;
      if (dimensions.some((x) => x.group === d.group && x.name === name)) continue;
      dimensions.push({
        name,
        group: d.group,
        description: typeof d.description === 'string' ? d.description.trim() : undefined,
        order: typeof d.order === 'number' && Number.isFinite(d.order) ? d.order : dimensions.length + 1,
      });
    }
  }
  const tags: TagDef[] = [];
  for (const item of obj.tags) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const o = item as Record<string, unknown>;
    if (typeof o.label !== 'string' || !o.label.trim()) continue;
    if (typeof o.prototype !== 'string' || !o.prototype.trim()) continue;
    if (o.group !== 'visual' && o.group !== 'audio') continue;
    const group: TagGroup = o.group;
    const dimension = typeof o.dimension === 'string' && o.dimension.trim()
      ? o.dimension.trim()
      : (group === 'audio' ? '音频类别' : '主体');
    if (!dimensions.some((x) => x.group === group && x.name === dimension)) {
      dimensions.push({ name: dimension, group, order: 99, description: '其他/自定义维度' });
    }
    tags.push({ label: normTagLabel(o.label), prototype: o.prototype.trim(), group, dimension });
  }
  const threshold = typeof obj.threshold === 'number' && Number.isFinite(obj.threshold)
    && obj.threshold >= 0 && obj.threshold <= 1 ? obj.threshold : 0.28;
  const rawVersion = typeof obj.taxonomyVersion === 'number' ? obj.taxonomyVersion : (typeof obj.version === 'number' ? obj.version : 0);
  return { threshold, taxonomyVersion: Number.isFinite(rawVersion) ? rawVersion : 0, dimensions, tags };
}

function writeTagDefs(defs: TagDefs): void {
  embedDir();
  const f = tagDefsFile();
  const tmp = `${f}.tmp`;
  const text = JSON.stringify(defs, null, 2);
  try {
    backupBeforeWrite(f, 'tag-defs');
    fs.writeFileSync(tmp, text, 'utf8');
    try {
      fs.renameSync(tmp, f);
    } catch {
      fs.writeFileSync(f, text, 'utf8');
      try { fs.unlinkSync(tmp); } catch { /* ignore */ }
    }
  } catch {
    fs.writeFileSync(f, text, 'utf8');
  }
}

/** 确保用户标签定义文件存在；缺失/坏 JSON 写入新分类体系，旧版默认标签自动迁移并保留自定义标签 */
export function ensureTagDefs(): TagDefs {
  let raw: string | null = null;
  try {
    raw = fs.readFileSync(tagDefsFile(), 'utf8');
  } catch {
    raw = null;
  }
  let parsed: TagDefs | null = null;
  if (raw !== null) {
    try {
      parsed = normalizeTagDefs(JSON.parse(raw));
    } catch {
      parsed = null;
    }
  }
  const defs = defaultTagDefs();
  if (parsed && (parsed.taxonomyVersion ?? 0) >= TAXONOMY_VERSION && parsed.tags.length > 0) {
    return parsed;
  }
  if (parsed && parsed.tags.length > 0) {
    const defaultLabels = new Set(defs.tags.map((t) => t.label));
    const legacyDefaults = new Set(['#人物', '#物品', '#动物', '#风景', '#场景', '#音乐', '#音效']);
    const extras = parsed.tags.filter((t) => !defaultLabels.has(t.label) && !legacyDefaults.has(t.label));
    const dimensions = (defs.dimensions ?? []).slice();
    const extraTags = extras.map((t) => {
      const dim = t.dimension && !((t.group === 'audio' && t.dimension === '音频类别') || (t.group === 'visual' && t.dimension === '主体'))
        ? t.dimension
        : (t.group === 'audio' ? '自定义（音频）' : '自定义（图片/视频）');
      if (!dimensions.some((d) => d.group === t.group && d.name === dim)) {
        dimensions.push({ name: dim, group: t.group, order: 99, description: '用户自定义标签维度' });
      }
      return { ...t, dimension: dim };
    });
    const next: TagDefs = {
      threshold: parsed.threshold || defs.threshold,
      taxonomyVersion: TAXONOMY_VERSION,
      dimensions,
      tags: [...defs.tags, ...extraTags],
    };
    try { writeTagDefs(next); } catch { /* best effort */ }
    return next;
  }
  try { writeTagDefs(defs); } catch { /* best effort */ }
  return defs;
}

/** 新建/更新一个标签定义（同名 label 为更新），可选同时更新阈值 */
export function tagSaveDef(tag: unknown, threshold?: unknown): TagDefResult {
  try {
    if (!tag || typeof tag !== 'object' || Array.isArray(tag)) return { ok: false, message: '标签格式无效' };
    const o = tag as Record<string, unknown>;
    const labelRaw = typeof o.label === 'string' ? o.label.trim() : '';
    if (!labelRaw) return { ok: false, message: '标签名不能为空' };
    const label = normTagLabel(labelRaw);
    if (label.length > 40) return { ok: false, message: '标签名不能超过 40 个字符' };
    const prototype = typeof o.prototype === 'string' ? o.prototype.trim() : '';
    if (!prototype) return { ok: false, message: '原型描述不能为空' };
    if (prototype.length > 500) return { ok: false, message: '原型描述不能超过 500 个字符' };
    if (o.group !== 'visual' && o.group !== 'audio') return { ok: false, message: 'group 必须为 visual 或 audio' };
    const group: TagGroup = o.group;
    const dimensionRaw = typeof o.dimension === 'string' ? o.dimension.trim() : '';
    if (dimensionRaw.length > 40) return { ok: false, message: '分类维度不能超过 40 个字符' };
    const dimension = dimensionRaw || (group === 'audio' ? '音频类别' : '主体');
    const defs = ensureTagDefs();
    const nextTags = defs.tags.slice();
    const idx = nextTags.findIndex((t) => t.label === label);
    const entry: TagDef = { label, prototype, group, dimension };
    if (idx >= 0) nextTags[idx] = entry;
    else nextTags.push(entry);
    const dimensions = (defs.dimensions ?? []).slice();
    if (!dimensions.some((d) => d.group === group && d.name === dimension)) {
      dimensions.push({ name: dimension, group, order: 99, description: '自定义维度' });
    }
    let th = defs.threshold;
    if (typeof threshold === 'number' && Number.isFinite(threshold) && threshold >= 0 && threshold <= 1) th = threshold;
    const nextDefs: TagDefs = {
      threshold: th,
      taxonomyVersion: defs.taxonomyVersion ?? TAXONOMY_VERSION,
      dimensions,
      tags: nextTags,
    };
    writeTagDefs(nextDefs);
    return { ok: true, message: idx >= 0 ? '已更新标签' : '已添加标签', defs: nextDefs };
  } catch (err) {
    return { ok: false, message: `保存标签失败：${String(err)}` };
  }
}

/** 删除标签定义；不存在也返回 ok:true（message 说明） */
export function tagDeleteDef(label: unknown): TagDefResult {
  try {
    const raw = typeof label === 'string' ? label.trim() : '';
    if (!raw) return { ok: false, message: '标签名不能为空' };
    const defs = ensureTagDefs();
    const candidates = new Set<string>([raw, normTagLabel(raw)]);
    const nextTags = defs.tags.filter((t) => !candidates.has(t.label));
    if (nextTags.length === defs.tags.length) {
      return { ok: true, message: '标签不存在，无需删除', defs };
    }
    const removed = defs.tags.filter((t) => candidates.has(t.label));
    let trashId = '';
    try {
      trashId = pushTrashEntry('tag-def', raw, removed);
    } catch (err) {
      return { ok: false, message: `回收站写入失败，已取消删除：${String(err)}` };
    }
    const nextDefs: TagDefs = {
      threshold: defs.threshold,
      taxonomyVersion: defs.taxonomyVersion ?? TAXONOMY_VERSION,
      dimensions: defs.dimensions,
      tags: nextTags,
    };
    try {
      writeTagDefs(nextDefs);
    } catch (err) {
      removeTrashEntry(trashId);
      return { ok: false, message: `删除标签失败：${String(err)}` };
    }
    return { ok: true, message: '已删除标签（可撤销）', defs: nextDefs, trashId };
  } catch (err) {
    return { ok: false, message: `删除标签失败：${String(err)}` };
  }
}

/** 从回收站快照恢复被删除的标签定义（按标签名去重；同名标签已存在则跳过）。 */
export function restoreTagDefFromTrash(entry: TrashEntry): TagDefResult {
  if (entry.kind !== 'tag-def') return { ok: false, message: '不是标签定义回收记录' };
  if (!Array.isArray(entry.payload)) return { ok: false, message: '标签回收记录已损坏，无法恢复' };
  const removed: TagDef[] = [];
  for (const item of entry.payload) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const o = item as Record<string, unknown>;
    if (typeof o.label !== 'string' || !o.label.trim() || typeof o.prototype !== 'string' || !o.prototype.trim()) continue;
    const group = o.group === 'audio' ? 'audio' : 'visual';
    const def: TagDef = { label: o.label, prototype: o.prototype, group };
    if (typeof o.dimension === 'string' && o.dimension.trim()) def.dimension = o.dimension;
    removed.push(def);
  }
  if (removed.length === 0) return { ok: false, message: '标签回收记录已损坏，无法恢复' };
  try {
    const defs = ensureTagDefs();
    const existing = new Set(defs.tags.map((t) => t.label));
    const toAdd = removed.filter((t) => !existing.has(t.label));
    if (toAdd.length === 0) return { ok: true, message: '标签已存在，无需恢复', defs };
    const nextDefs: TagDefs = {
      threshold: defs.threshold,
      taxonomyVersion: defs.taxonomyVersion ?? TAXONOMY_VERSION,
      dimensions: defs.dimensions,
      tags: [...defs.tags, ...toAdd],
    };
    writeTagDefs(nextDefs);
    return { ok: true, message: `已恢复标签「${toAdd.map((t) => t.label).join('、')}」`, defs: nextDefs };
  } catch (err) {
    return { ok: false, message: `恢复标签失败：${String(err)}` };
  }
}

/** 重新打标：不重新编码媒体，只按最新 tag-defs 重算标签并写 tags.json */
export function embedRetag(projectId: unknown): EmbedResult {
  try {
    const pid = String(projectId ?? '');
    if (!pid || pid.includes('..') || !/^[A-Za-z0-9._-]+$/.test(pid)) {
      return { ok: false, message: '项目 ID 无效' };
    }
    const st = embedStatus();
    if (st.state === 'running' || st.state === 'paused' || isWorkerAlive()) {
      return { ok: false, message: '索引进行中，无法重新打标' };
    }
    const releasedSemantic = releaseSemanticModelForIndex();
    const model = resolveConfiguredModel();
    if (!model.ok) return { ok: false, message: model.message };
    ensureTagDefs();
    const workerScript = resolveEmbedWorkerScript();
    if (!workerScript) {
      return { ok: false, message: '找不到 tools/embed_index.py（打包时需把该文件一并包含）' };
    }
    const python = getConfiguredPython();
    if (path.isAbsolute(python) && !fs.existsSync(python)) {
      return { ok: false, message: `Python 不存在：${python}` };
    }
    try {
      if (fs.existsSync(pauseFile())) fs.unlinkSync(pauseFile());
    } catch { /* ignore */ }
    try { fs.mkdirSync(indexDir(), { recursive: true }); } catch { /* ignore */ }
    try {
      fs.writeFileSync(progressFile(), JSON.stringify({
        state: 'running', indexed: 0, total: 0, message: '已开始重新打标…', updatedAt: new Date().toISOString(),
      }, null, 2), 'utf8');
    } catch { /* ignore */ }
    const rootsArg = buildRootsArg();
    const args = [
      workerScript,
      '--pause-file', pauseFile(),
      '--progress-file', progressFile(),
      '--state-file', stateFile(),
      '--index-dir', indexDir(),
      '--roots', rootsArg,
      '--model', model.dir,
      '--tags-config', tagDefsFile(),
      '--retag-only',
    ];
    let logFd: number | null = null;
    let stdio: Array<'ignore' | number> = ['ignore', 'ignore', 'ignore'];
    try {
      logFd = fs.openSync(workerLog(), 'a');
      stdio = ['ignore', logFd, logFd];
    } catch {
      stdio = ['ignore', 'ignore', 'ignore'];
    }
    const cwd = path.resolve(path.dirname(workerScript), '..');
    const child = spawn(python, args, {
      cwd,
      detached: true,
      stdio,
      windowsHide: true,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
    });
    const pidNum = child.pid;
    if (logFd !== null) {
      try { fs.closeSync(logFd); } catch { /* ignore */ }
      logFd = null;
    }
    try { child.unref(); } catch { /* ignore */ }
    if (typeof pidNum !== 'number' || !Number.isFinite(pidNum)) {
      return { ok: false, message: '重新打标进程未能创建（无 PID）' };
    }
    try { fs.writeFileSync(workerPidFile(), String(pidNum), 'utf8'); } catch { /* ignore */ }
    return { ok: true, message: `已开始重新打标${releasedSemantic ? '（已释放语义模型内存）' : ''}` };
  } catch (err) {
    return { ok: false, message: `重新打标失败：${String(err)}` };
  }
}
