import { app } from 'electron';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { buildMediaUrl, getEmbedRoots, getProjectConfigView, listCustomResources, mediaKindFromName } from './assets.cjs';
import { embedTags } from './embed.cjs';
import { backupBeforeWrite, pushTrashEntry, removeTrashEntry, type TrashEntry } from './safety.cjs';

/**
 * 共享工作集的主进程数据层。
 * 1) 当前选中态：只保存在内存里，由渲染层同步过来，不落盘。
 * 2) 命名收藏集：持久化到 <userData>/collections.json，供界面跨会话复用。
 * 这里只导出数据函数，不注册 IPC。
 */

export interface WorkspaceSelectionSnapshot {
  projectId: string;
  paths: string[];
  updatedAt: string | null;
}

export interface CollectionItemRecord {
  projectId: string;
  relPath: string;
  name: string;
}

export interface CollectionRecord {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  kind: 'static' | 'rule';
  rule?: CollectionRule;
  items: CollectionItemRecord[];
}

export interface CollectionSummary {
  id: string;
  name: string;
  count: number;
  createdAt: string;
  updatedAt: string;
  kind: 'static' | 'rule';
  rule?: CollectionRule;
  paths: string[];
}

/** 智能收藏集规则：按项目范围、关键词、标签、类型、修改时间实时求值。 */
export interface CollectionRule {
  /** 空字符串 = 所有未隐藏项目 */
  projectId: string;
  /** 空格分隔多个关键词，全部命中（匹配相对路径与标签） */
  keywords: string;
  /** 标签名（不带 #），全部或任一命中 */
  tags: string[];
  tagMatch: 'all' | 'any';
  /** 空字符串 = 不限类型 */
  kind: string;
  /** 0 = 不限时间；否则为最近 N*24 小时 */
  sinceDays: number;
}

export interface RuleMatchItem {
  projectId: string;
  projectName: string;
  name: string;
  relativePath: string;
  path: string;
  fileUrl: string;
  url: string;
  kind: string;
  size: number;
  mtime: string;
  tags: string[];
}

export interface RuleEvaluationResult {
  ok: boolean;
  message?: string;
  items: RuleMatchItem[];
  scanned: number;
  truncated: boolean;
  missingProjects: string[];
}

interface CollectionsStore {
  version: number;
  collections: CollectionRecord[];
}

const STORE_VERSION = 1;
const MAX_SELECTION_PATHS = 500;
const MAX_NAME_LENGTH = 40;
const EPOCH_ISO = new Date(0).toISOString();
const RULE_KINDS = ['', 'image', 'video', 'audio', 'design', 'model', 'file', 'other'];
const RULE_DAYS = [0, 1, 3, 7, 30];
const MAX_RULE_SCAN_FILES = 50000;

/** 选中态仅存内存，初始为“无项目、无选中” */
let selectionState: WorkspaceSelectionSnapshot = {
  projectId: '',
  paths: [],
  updatedAt: null,
};

/** 判断是否普通对象（排除 null、数组） */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 把未知错误转成可读文本，供中文失败提示拼接 */
function errorText(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  return String(err);
}

/** 空白压缩：去首尾空白，连续空白压成一个半角空格 */
function collapseSpaces(text: string): string {
  return text.trim().replace(/\s+/g, ' ');
}

/** 按字符（码点）计算名称长度，保证代理对（如 emoji）只算一个字符 */
function nameLength(name: string): number {
  return Array.from(name).length;
}

/**
 * 同步当前选中态（仅内存）。
 * 校验失败不覆盖旧快照；成功时 paths 保留传入的非空原始字符串（去空串、去重，不做 resolve）。
 */
export function setWorkspaceSelection(payload: unknown): { ok: boolean; count?: number; message?: string } {
  if (!isRecord(payload)) {
    return { ok: false, message: '选中状态格式无效' };
  }
  if (typeof payload.projectId !== 'string') {
    return { ok: false, message: '项目标识必须为字符串' };
  }
  if (!Array.isArray(payload.paths)) {
    return { ok: false, message: '资源路径列表必须为字符串数组' };
  }

  const cleaned: string[] = [];
  const seen = new Set<string>();
  for (const raw of payload.paths) {
    if (typeof raw !== 'string') {
      return { ok: false, message: '资源路径列表必须为字符串数组' };
    }
    // 只把空串/纯空白视作“空”，其余路径原样保留（不要求此刻存在）
    if (!raw.trim()) continue;
    if (seen.has(raw)) continue;
    seen.add(raw);
    cleaned.push(raw);
  }
  if (cleaned.length > MAX_SELECTION_PATHS) {
    return { ok: false, message: `选中资源数量不能超过 ${MAX_SELECTION_PATHS} 条` };
  }

  selectionState = {
    projectId: payload.projectId.trim(),
    paths: cleaned,
    updatedAt: new Date().toISOString(),
  };
  return { ok: true, count: cleaned.length };
}

/** 读取最近一次选中快照的副本，调用方修改返回对象不会影响内部状态 */
export function getWorkspaceSelection(): WorkspaceSelectionSnapshot {
  return {
    projectId: selectionState.projectId,
    paths: [...selectionState.paths],
    updatedAt: selectionState.updatedAt,
  };
}

/** 收藏集持久化文件路径 */
export function collectionsFilePath(): string {
  return path.join(app.getPath('userData'), 'collections.json');
}

/** 时间戳归一：可解析的字符串转成 ISO，否则返回 null 交给兜底 */
function normalizeIsoTimestamp(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (!text) return null;
  const ms = Date.parse(text);
  if (!Number.isFinite(ms)) return null;
  try {
    return new Date(ms).toISOString();
  } catch {
    return null;
  }
}

/**
 * 校验相对路径是否安全：
 * 非空、不是绝对路径（同时识别 Windows 与 POSIX 写法）、不以 .. 开头且不含 .. 路径段。
 */
function isSafeRelativePath(relPath: string): boolean {
  // 安全判定用去首尾空白后的视图；实际保存/解析仍用原字符串，避免误伤合法的前导空格文件名
  const candidate = relPath.trim();
  if (!candidate) return false;
  if (relPath.includes('\0')) return false;
  if (candidate.startsWith('..')) return false;
  if (path.isAbsolute(candidate) || path.win32.isAbsolute(candidate) || path.posix.isAbsolute(candidate)) return false;
  const segments = candidate.split(/[\\/]+/);
  if (segments.includes('..')) return false;
  if (segments.every((seg) => seg === '' || seg === '.')) return false;
  return true;
}

/** 清洗单个收藏条目；缺字段、类型不对或相对路径不安全的返回 null */
function sanitizeItem(raw: unknown): CollectionItemRecord | null {
  if (!isRecord(raw)) return null;
  const rawProjectId = raw.projectId;
  const rawRelPath = raw.relPath;
  const rawName = raw.name;
  if (typeof rawProjectId !== 'string' || typeof rawRelPath !== 'string' || typeof rawName !== 'string') {
    return null;
  }
  const projectId = rawProjectId.trim();
  // relPath 与 name 保留原字符串：Windows 允许文件名带前导空格，裁剪会把它指向另一个文件
  const relPath = rawRelPath;
  const name = rawName;
  if (!projectId || !relPath.trim() || !name.trim()) return null;
  if (!isSafeRelativePath(relPath)) return null;
  return { projectId, relPath, name };
}

/** 清洗一条智能收藏集规则；非对象返回 null，其余字段按白名单收敛。 */
export function sanitizeCollectionRule(raw: unknown): CollectionRule | null {
  if (!isRecord(raw)) return null;
  const projectId = typeof raw.projectId === 'string' ? raw.projectId.trim().slice(0, 120) : '';
  const keywords = typeof raw.keywords === 'string' ? collapseSpaces(raw.keywords).slice(0, 300) : '';
  const rawTags: unknown[] = Array.isArray(raw.tags)
    ? raw.tags
    : typeof raw.tags === 'string'
      ? raw.tags.split(/[,，]/)
      : [];
  const tags: string[] = [];
  const seenTags = new Set<string>();
  for (const t of rawTags) {
    if (typeof t !== 'string') continue;
    const clean = collapseSpaces(t).replace(/^#+/, '').slice(0, 40);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seenTags.has(key)) continue;
    seenTags.add(key);
    tags.push(clean);
    if (tags.length >= 30) break;
  }
  const tagMatch: 'all' | 'any' = raw.tagMatch === 'any' ? 'any' : 'all';
  const kind = typeof raw.kind === 'string' && RULE_KINDS.includes(raw.kind.trim().toLowerCase())
    ? raw.kind.trim().toLowerCase()
    : '';
  const daysNum = Number(raw.sinceDays);
  const sinceDays = RULE_DAYS.includes(daysNum) ? daysNum : 0;
  return { projectId, keywords, tags, tagMatch, kind, sinceDays };
}

function sanitizeCollectionRecord(rawCol: unknown, usedIds: Set<string>): CollectionRecord | null {
  if (!isRecord(rawCol)) return null;
  const rawId = rawCol.id;
  const id = typeof rawId === 'string' ? rawId.trim() : '';
  if (!id) return null;
  const idKey = id.toLowerCase();
  if (usedIds.has(idKey)) return null;
  const rawName = rawCol.name;
  if (typeof rawName !== 'string') return null;
  const name = collapseSpaces(rawName);
  const len = nameLength(name);
  if (len < 1 || len > MAX_NAME_LENGTH) return null;
  const created = normalizeIsoTimestamp(rawCol.createdAt);
  const updated = normalizeIsoTimestamp(rawCol.updatedAt);
  const createdAt = created ?? updated ?? EPOCH_ISO;
  const updatedAt = updated ?? created ?? EPOCH_ISO;

  let kind: 'static' | 'rule' = 'static';
  let rule: CollectionRule | undefined;
  if (rawCol.kind === 'rule') {
    const cleaned = sanitizeCollectionRule(rawCol.rule);
    if (!cleaned) return null;
    kind = 'rule';
    rule = cleaned;
  }
  const items: CollectionItemRecord[] = [];
  if (kind === 'static' && Array.isArray(rawCol.items)) {
    const seenRelPaths = new Set<string>();
    for (const rawItem of rawCol.items) {
      const item = sanitizeItem(rawItem);
      if (!item) continue;
      // relPath 去重按小写比较，保留首次出现的原始大小写
      const relKey = item.relPath.toLowerCase();
      if (seenRelPaths.has(relKey)) continue;
      seenRelPaths.add(relKey);
      items.push(item);
    }
  }
  usedIds.add(idKey);
  return kind === 'rule'
    ? { id, name, createdAt, updatedAt, kind, rule, items: [] }
    : { id, name, createdAt, updatedAt, kind, items };
}

/**
 * 从磁盘读取并清洗收藏集。任何情况下都不抛异常：
 * 文件缺失、坏 JSON、字段不合法 → 安全空集合。
 * 每次调用都返回全新对象/数组，不与内部状态共享引用。
 */
export function readCollectionsFile(): { version: number; collections: CollectionRecord[] } {
  try {
    const raw = fs.readFileSync(collectionsFilePath(), 'utf8').replace(/^\uFEFF/, '');
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || !Array.isArray(parsed.collections)) {
      return { version: STORE_VERSION, collections: [] };
    }
    const collections: CollectionRecord[] = [];
    const usedIds = new Set<string>();
    for (const rawCol of parsed.collections) {
      const record = sanitizeCollectionRecord(rawCol, usedIds);
      if (record) collections.push(record);
    }
    return { version: STORE_VERSION, collections };
  } catch {
    return { version: STORE_VERSION, collections: [] };
  }
}

/**
 * 原子写盘：同目录临时文件 → rename；rename 失败时回退为 copy 覆盖，并清理临时文件。
 * 目录不存在会自动创建。写失败会抛出，由调用方转成中文失败结果。
 */
function writeCollectionsStore(store: CollectionsStore): void {
  const file = collectionsFilePath();
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const payload: CollectionsStore = { version: STORE_VERSION, collections: store.collections };
  const text = `${JSON.stringify(payload, null, 2)}\n`;
  backupBeforeWrite(file, 'collections');
  const tmp = path.join(
    dir,
    `.${path.basename(file)}.${process.pid}.${Date.now()}.${crypto.randomBytes(6).toString('hex')}.tmp`,
  );

  let needCleanup = true;
  try {
    fs.writeFileSync(tmp, text, 'utf8');
    try {
      // 同目录 rename：目标已存在时也能整体替换
      fs.renameSync(tmp, file);
      needCleanup = false;
    } catch {
      // 某些环境 rename 覆盖可能失败，回退为整份 copy（copyFileSync 默认覆盖目标）
      fs.copyFileSync(tmp, file);
    }
  } finally {
    if (needCleanup) {
      try {
        fs.unlinkSync(tmp);
      } catch {
        /* 临时文件可能尚未创建或已消失，清理失败不影响主流程 */
      }
    }
  }
}

/**
 * 在给定资源根下解析一个收藏条目。
 * 根不存在、条目不在根内或文件已不是普通文件时返回 null。
 */
function resolveExistingItem(item: CollectionItemRecord, roots: Record<string, string>): string | null {
  if (!Object.prototype.hasOwnProperty.call(roots, item.projectId)) return null;
  const rawRoot = roots[item.projectId];
  if (typeof rawRoot !== 'string' || !rawRoot.trim()) return null;
  if (!isSafeRelativePath(item.relPath)) return null;
  try {
    const root = path.resolve(rawRoot);
    const abs = path.resolve(root, item.relPath);
    // 再次确认解析后的目标仍在根内，防止异常路径或符号链接式拼接越界
    const back = path.relative(root, abs);
    if (!back || back.startsWith('..') || path.isAbsolute(back)) return null;
    const stat = fs.statSync(abs);
    if (!stat.isFile()) return null;
    return abs;
  } catch {
    return null;
  }
}

/** 把内部记录转成给界面的摘要；count 用原始条目数，paths 只保留当前仍有效的绝对路径 */
function summarizeCollection(record: CollectionRecord, roots: Record<string, string>): CollectionSummary {
  if (record.kind === 'rule') {
    return {
      id: record.id,
      name: record.name,
      count: 0,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      kind: 'rule',
      rule: record.rule,
      paths: [],
    };
  }
  const paths: string[] = [];
  for (const item of record.items) {
    const abs = resolveExistingItem(item, roots);
    if (abs !== null) paths.push(abs);
  }
  return {
    id: record.id,
    name: record.name,
    count: record.items.length,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    kind: 'static',
    paths,
  };
}

/** 从当前选中态创建命名收藏集 */
export function createCollectionFromSelection(rawName: unknown): { ok: boolean; message?: string; collection?: CollectionSummary } {
  // 先校验名称：非字符串、空名、超长都按同一提示返回
  const name = typeof rawName === 'string' ? collapseSpaces(rawName) : '';
  const len = nameLength(name);
  if (len < 1 || len > MAX_NAME_LENGTH) {
    return { ok: false, message: `收藏集名称需为 1–${MAX_NAME_LENGTH} 个字符` };
  }

  const store = readCollectionsFile();
  const nameKey = name.toLowerCase();
  if (store.collections.some((c) => c.name.toLowerCase() === nameKey)) {
    return { ok: false, message: '同名收藏集已存在' };
  }

  const noSelection = { ok: false, message: '当前没有可保存的选中资源，请先在资源区勾选' };
  const snapshot = selectionState;
  if (!snapshot.projectId || snapshot.paths.length === 0) return noSelection;

  let roots: Record<string, string>;
  try {
    roots = getEmbedRoots();
  } catch {
    return noSelection;
  }
  if (!Object.prototype.hasOwnProperty.call(roots, snapshot.projectId)) return noSelection;
  const rawRoot = roots[snapshot.projectId];
  if (typeof rawRoot !== 'string' || !rawRoot.trim()) return noSelection;
  const root = path.resolve(rawRoot);

  const items: CollectionItemRecord[] = [];
  const seenRelPaths = new Set<string>();
  for (const rawPath of snapshot.paths) {
    if (typeof rawPath !== 'string' || !rawPath || !path.isAbsolute(rawPath)) continue;
    let abs: string;
    let relPath: string;
    try {
      abs = path.resolve(rawPath);
      relPath = path.relative(root, abs);
    } catch {
      continue;
    }
    // 必须非空、非绝对路径、不以 .. 开头（即确实位于资源根内部）
    if (!relPath || relPath === '.' || relPath.startsWith('..') || path.isAbsolute(relPath)) continue;
    if (!isSafeRelativePath(relPath)) continue;
    const relKey = relPath.toLowerCase();
    if (seenRelPaths.has(relKey)) continue;
    let isRegularFile = false;
    try {
      isRegularFile = fs.statSync(abs).isFile();
    } catch {
      isRegularFile = false;
    }
    if (!isRegularFile) continue;
    seenRelPaths.add(relKey);
    items.push({ projectId: snapshot.projectId, relPath, name: path.basename(relPath) });
  }
  if (items.length === 0) return noSelection;

  // 生成唯一 id：col- + UUID 前 8 位；与已有 id 冲突（大小写不敏感）时重抽
  let id = '';
  do {
    id = `col-${crypto.randomUUID().slice(0, 8)}`;
  } while (store.collections.some((c) => c.id.toLowerCase() === id.toLowerCase()));

  const now = new Date().toISOString();
  const record: CollectionRecord = { id, name, createdAt: now, updatedAt: now, kind: 'static', items };
  try {
    writeCollectionsStore({ version: STORE_VERSION, collections: [...store.collections, record] });
  } catch (err) {
    return { ok: false, message: `保存收藏集失败：${errorText(err)}` };
  }
  return { ok: true, collection: summarizeCollection(record, roots) };
}

/** 删除收藏集：ref 可为 id 或名称（trim 后精确匹配；先按 id 再按名称）。先写入回收站，可撤销。 */
export function deleteCollection(ref: unknown): { ok: boolean; message?: string; trashId?: string } {
  if (typeof ref !== 'string') return { ok: false, message: '找不到收藏集' };
  const key = ref.trim();
  if (!key) return { ok: false, message: '找不到收藏集' };

  const store = readCollectionsFile();
  let index = store.collections.findIndex((c) => c.id === key);
  if (index < 0) index = store.collections.findIndex((c) => c.name === key);
  if (index < 0) return { ok: false, message: '找不到收藏集' };

  const record = store.collections[index];
  let trashId = '';
  try {
    trashId = pushTrashEntry('collection', record.name, record);
  } catch (err) {
    return { ok: false, message: `回收站写入失败，已取消删除：${errorText(err)}` };
  }
  const remaining = [...store.collections.slice(0, index), ...store.collections.slice(index + 1)];
  try {
    writeCollectionsStore({ version: STORE_VERSION, collections: remaining });
  } catch (err) {
    removeTrashEntry(trashId);
    return { ok: false, message: `保存收藏集失败：${errorText(err)}` };
  }
  return { ok: true, trashId };
}

/**
 * 列出收藏集摘要（保持文件中的创建顺序）。
 * paths 实时校验：项目根仍在、文件仍在且为普通文件、路径仍在根内才输出。
 * count 始终是收藏里保存的原始条目数，不受资源当前是否可用影响。
 */
export function listCollectionSummaries(): CollectionSummary[] {
  const store = readCollectionsFile();
  let roots: Record<string, string> = {};
  try {
    roots = getEmbedRoots();
  } catch {
    roots = {};
  }
  return store.collections.map((record) => summarizeCollection(record, roots));
}

/* ============================================================
 * 智能收藏集（动态规则）与回收站恢复
 * ============================================================ */

function normalizeTagKey(label: string): string {
  return label.trim().replace(/^#+/, '').trim().toLowerCase();
}

/** 深度优先遍历资源根下的媒体文件（跳过隐藏项、符号链接与无关文件），返回 POSIX 风格相对路径。 */
export async function collectMediaRelPaths(root: string): Promise<{ files: string[]; truncated: boolean }> {
  const files: string[] = [];
  let truncated = false;
  const walk = async (dir: string, relBase: string): Promise<void> => {
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'));
    for (const entry of entries) {
      const name = entry.name;
      if (!name || name.startsWith('.') || name.startsWith('$')) continue;
      const lower = name.toLowerCase();
      if (lower === 'desktop.ini' || lower === 'thumbs.db') continue;
      if (entry.isSymbolicLink()) continue;
      const rel = relBase ? `${relBase}/${name}` : name;
      if (entry.isDirectory()) {
        await walk(path.join(dir, name), rel);
      } else if (entry.isFile()) {
        if (mediaKindFromName(name) === 'other') continue;
        if (files.length >= MAX_RULE_SCAN_FILES) {
          truncated = true;
          continue;
        }
        files.push(rel);
      }
    }
  };
  await walk(root, '');
  return { files, truncated };
}

/**
 * 按规则实时求值智能收藏集：
 * - projectId 为空表示所有未隐藏项目；否则只扫描指定项目（即使该项目被隐藏也按显式范围处理）；
 * - 标签、关键词、类型、时间之间是 AND；关键词之间全部命中；标签按 tagMatch 取 all/any；
 * - 返回的条目均已在资源根内再次 stat 确认为普通文件。
 */
export async function evaluateRuleCollection(rawRule: unknown): Promise<RuleEvaluationResult> {
  const rule = sanitizeCollectionRule(rawRule);
  const empty: RuleEvaluationResult = { ok: true, items: [], scanned: 0, truncated: false, missingProjects: [] };
  if (!rule) return { ...empty, ok: false, message: '收藏集规则格式无效' };

  let roots: Record<string, string> = {};
  try { roots = getEmbedRoots(); } catch { roots = {}; }
  const names = new Map<string, string>();
  const hidden = new Set<string>();
  try {
    for (const entry of getProjectConfigView().custom) {
      names.set(entry.id, entry.shortName || entry.name || entry.id);
      if (entry.hidden) hidden.add(entry.id);
    }
    for (const res of listCustomResources()) {
      if (!names.has(res.id)) names.set(res.id, res.name || res.id);
    }
  } catch { /* 读取项目视图失败时只用 id 兜底 */ }

  let projectIds: string[] = [];
  const missingProjects: string[] = [];
  if (rule.projectId) {
    if (Object.prototype.hasOwnProperty.call(roots, rule.projectId) && String(roots[rule.projectId] || '').trim()) {
      projectIds = [rule.projectId];
    } else {
      missingProjects.push(rule.projectId);
    }
  } else {
    projectIds = Object.keys(roots).filter((id) => String(roots[id] || '').trim() && !hidden.has(id));
  }

  const requestedTags = rule.tags.map(normalizeTagKey).filter(Boolean);
  const terms = rule.keywords.toLowerCase().split(/\s+/).filter(Boolean);
  const cutoff = rule.sinceDays > 0 ? Date.now() - rule.sinceDays * 24 * 60 * 60 * 1000 : 0;
  const items: RuleMatchItem[] = [];
  let scanned = 0;
  let truncated = false;

  for (const projectId of projectIds) {
    const root = path.resolve(String(roots[projectId] || ''));
    try {
      const st = fs.statSync(root);
      if (!st.isDirectory()) continue;
    } catch {
      continue;
    }
    const tagsByAbs = new Map<string, string[]>();
    try {
      for (const [abs, tags] of Object.entries(embedTags(projectId).byPath)) {
        tagsByAbs.set(path.resolve(abs).toLowerCase(), tags);
      }
    } catch { /* 标签索引缺失时按无标签处理 */ }
    const walked = await collectMediaRelPaths(root);
    if (walked.truncated) truncated = true;
    for (const rel of walked.files) {
      scanned += 1;
      const name = path.basename(rel);
      const kind = mediaKindFromName(name);
      if (rule.kind && kind !== rule.kind) continue;
      const abs = path.resolve(root, rel);
      let st: fs.Stats;
      try { st = await fs.promises.stat(abs); } catch { continue; }
      if (!st.isFile()) continue;
      if (cutoff > 0 && st.mtimeMs < cutoff) continue;
      const tags = tagsByAbs.get(abs.toLowerCase()) ?? [];
      if (requestedTags.length > 0) {
        const labelKeys = tags.map(normalizeTagKey);
        const tagHit = rule.tagMatch === 'any'
          ? requestedTags.some((t) => labelKeys.includes(t))
          : requestedTags.every((t) => labelKeys.includes(t));
        if (!tagHit) continue;
      }
      if (terms.length > 0) {
        const hay = `${rel} ${tags.join(' ')}`.toLowerCase();
        if (!terms.every((term) => hay.includes(term))) continue;
      }
      const projectName = names.get(projectId) ?? projectId;
      items.push({
        projectId,
        projectName,
        name,
        relativePath: rel,
        path: abs,
        fileUrl: pathToFileURL(abs).href,
        url: buildMediaUrl(abs),
        kind,
        size: st.size,
        mtime: st.mtime.toISOString(),
        tags,
      });
    }
  }
  items.sort((a, b) => Date.parse(b.mtime) - Date.parse(a.mtime)
    || a.relativePath.localeCompare(b.relativePath, 'zh-Hans-CN'));
  return { ok: true, items, scanned, truncated, missingProjects };
}

/** 新建智能收藏集（规则视图，不保存文件列表）。 */
export function createRuleCollection(
  rawName: unknown,
  rawRule: unknown,
): { ok: boolean; message?: string; collection?: CollectionSummary; collections?: CollectionSummary[] } {
  const name = typeof rawName === 'string' ? collapseSpaces(rawName) : '';
  const len = nameLength(name);
  if (len < 1 || len > MAX_NAME_LENGTH) {
    return { ok: false, message: `收藏集名称需为 1–${MAX_NAME_LENGTH} 个字符` };
  }
  const rule = sanitizeCollectionRule(rawRule);
  if (!rule) return { ok: false, message: '收藏集规则格式无效' };
  let roots: Record<string, string> = {};
  try { roots = getEmbedRoots(); } catch { roots = {}; }
  if (rule.projectId && (!Object.prototype.hasOwnProperty.call(roots, rule.projectId) || !String(roots[rule.projectId] || '').trim())) {
    return { ok: false, message: '规则指定的项目不存在或没有可用的资源目录' };
  }
  const store = readCollectionsFile();
  const nameKey = name.toLowerCase();
  if (store.collections.some((c) => c.name.toLowerCase() === nameKey)) {
    return { ok: false, message: '同名收藏集已存在' };
  }
  let id = '';
  do {
    id = `rule-${crypto.randomUUID().slice(0, 8)}`;
  } while (store.collections.some((c) => c.id.toLowerCase() === id.toLowerCase()));
  const now = new Date().toISOString();
  const record: CollectionRecord = { id, name, createdAt: now, updatedAt: now, kind: 'rule', rule, items: [] };
  try {
    writeCollectionsStore({ version: STORE_VERSION, collections: [...store.collections, record] });
  } catch (err) {
    return { ok: false, message: `保存收藏集失败：${errorText(err)}` };
  }
  return { ok: true, collection: summarizeCollection(record, roots), collections: listCollectionSummaries() };
}

/** 从回收站快照恢复静态或规则收藏集（保留原 id；重名/冲突时拒绝并保留回收站条目）。 */
export function restoreCollectionFromTrash(entry: TrashEntry): { ok: boolean; message?: string; collections?: CollectionSummary[] } {
  if (entry.kind !== 'collection') return { ok: false, message: '不是收藏集回收记录' };
  const record = sanitizeCollectionRecord(entry.payload, new Set<string>());
  if (!record) return { ok: false, message: '收藏集回收记录已损坏，无法恢复' };
  const store = readCollectionsFile();
  if (store.collections.some((c) => c.id.toLowerCase() === record.id.toLowerCase())) {
    return { ok: true, message: '收藏集已存在，无需恢复', collections: listCollectionSummaries() };
  }
  if (store.collections.some((c) => c.name.toLowerCase() === record.name.toLowerCase())) {
    return { ok: false, message: `已存在同名收藏集「${record.name}」，无法恢复` };
  }
  try {
    writeCollectionsStore({ version: STORE_VERSION, collections: [...store.collections, record] });
  } catch (err) {
    return { ok: false, message: `恢复收藏集失败：${errorText(err)}` };
  }
  return { ok: true, message: `已恢复收藏集「${record.name}」`, collections: listCollectionSummaries() };
}
