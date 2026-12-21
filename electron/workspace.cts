import { app } from 'electron';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { getEmbedRoots } from './assets.cjs';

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
  items: CollectionItemRecord[];
}

export interface CollectionSummary {
  id: string;
  name: string;
  count: number;
  createdAt: string;
  updatedAt: string;
  paths: string[];
}

interface CollectionsStore {
  version: number;
  collections: CollectionRecord[];
}

const STORE_VERSION = 1;
const MAX_SELECTION_PATHS = 500;
const MAX_NAME_LENGTH = 40;
const EPOCH_ISO = new Date(0).toISOString();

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
      if (!isRecord(rawCol)) continue;

      const rawId = rawCol.id;
      const id = typeof rawId === 'string' ? rawId.trim() : '';
      if (!id) continue;
      // 重复 id（大小写不敏感）只保留先出现的一条
      const idKey = id.toLowerCase();
      if (usedIds.has(idKey)) continue;

      const rawName = rawCol.name;
      if (typeof rawName !== 'string') continue;
      const name = collapseSpaces(rawName);
      const len = nameLength(name);
      if (len < 1 || len > MAX_NAME_LENGTH) continue;

      // 时间戳容错：可解析则归一成 ISO，否则互相兜底，最后退到纪元时间
      const created = normalizeIsoTimestamp(rawCol.createdAt);
      const updated = normalizeIsoTimestamp(rawCol.updatedAt);
      const createdAt = created ?? updated ?? EPOCH_ISO;
      const updatedAt = updated ?? created ?? EPOCH_ISO;

      const items: CollectionItemRecord[] = [];
      const seenRelPaths = new Set<string>();
      if (Array.isArray(rawCol.items)) {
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
      collections.push({ id, name, createdAt, updatedAt, items });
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
  const record: CollectionRecord = { id, name, createdAt: now, updatedAt: now, items };
  try {
    writeCollectionsStore({ version: STORE_VERSION, collections: [...store.collections, record] });
  } catch (err) {
    return { ok: false, message: `保存收藏集失败：${errorText(err)}` };
  }
  return { ok: true, collection: summarizeCollection(record, roots) };
}

/** 删除收藏集：ref 可为 id 或名称（trim 后精确匹配；先按 id 再按名称） */
export function deleteCollection(ref: unknown): { ok: boolean; message?: string } {
  if (typeof ref !== 'string') return { ok: false, message: '找不到收藏集' };
  const key = ref.trim();
  if (!key) return { ok: false, message: '找不到收藏集' };

  const store = readCollectionsFile();
  let index = store.collections.findIndex((c) => c.id === key);
  if (index < 0) index = store.collections.findIndex((c) => c.name === key);
  if (index < 0) return { ok: false, message: '找不到收藏集' };

  const remaining = [...store.collections.slice(0, index), ...store.collections.slice(index + 1)];
  try {
    writeCollectionsStore({ version: STORE_VERSION, collections: remaining });
  } catch (err) {
    return { ok: false, message: `保存收藏集失败：${errorText(err)}` };
  }
  return { ok: true };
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
