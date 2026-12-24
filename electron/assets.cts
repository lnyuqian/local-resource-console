import * as fs from 'fs';
import * as path from 'path';
import { Readable } from 'stream';
import { app, nativeImage, shell } from 'electron';
import {
  addCustomProject,
  deleteCustomProject,
  findProject,
  listAllProjects,
  updateProjectRecord,
} from './project-config.cjs';
import { getArtworkPreview, isArtworkPreviewExt } from './artwork-preview.cjs';

export type MediaKind = 'image' | 'video' | 'audio' | 'design' | 'model' | 'file' | 'other';

export interface AssetFolder {
  name: string;
  path: string;
  mtime: string;
}

export interface MediaFile {
  name: string;
  path: string;
  url: string;
  kind: MediaKind;
  size: number;
  mtime: string;
}

export interface ProjectAssets {
  projectId: string;
  root: string;
  exists: boolean;
  folders: AssetFolder[];
  files: MediaFile[];
  message?: string;
}

export interface FolderContents {
  folders: AssetFolder[];
  files: MediaFile[];
}

export interface CustomResource {
  id: string;
  name: string;
  path: string;
}

let customResourcesCache: CustomResource[] | null = null;

function customResourcesFile(): string {
  return path.join(app.getPath('userData'), 'custom-resources.json');
}

function readCustomResources(): CustomResource[] {
  if (customResourcesCache) return customResourcesCache;
  const out: CustomResource[] = [];
  try {
    const raw = fs.readFileSync(customResourcesFile(), 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (!item || typeof item !== 'object') continue;
        const r = item as Record<string, unknown>;
        const id = typeof r.id === 'string' ? r.id.trim() : '';
        const name = typeof r.name === 'string' ? r.name.trim() : '';
        const p = typeof r.path === 'string' ? r.path.trim() : '';
        if (id && name) out.push({ id, name, path: p });
      }
    }
  } catch {
    /* 文件不存在或损坏：当作空列表 */
  }
  customResourcesCache = out;
  return out;
}

function persistCustomResources(list: CustomResource[]): void {
  customResourcesCache = list;
  try {
    const file = customResourcesFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(list, null, 2), 'utf8');
  } catch {
    /* 持久化失败不阻塞当前会话 */
  }
}

function normalizeCustomPath(raw: unknown): string {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return '';
  const unquoted = text.replace(/^["']+|["']+$/g, '').trim();
  if (!unquoted) return '';
  try {
    return path.resolve(unquoted);
  } catch {
    return unquoted;
  }
}

export function listCustomResources(): CustomResource[] {
  return readCustomResources().map((r) => ({ ...r }));
}

export function addCustomResource(name: unknown, rawPath?: unknown): { ok: boolean; message?: string; resource?: CustomResource } {
  const cleanName = typeof name === 'string' ? name.trim() : '';
  if (!cleanName) return { ok: false, message: '请填写资源名称' };
  const list = readCustomResources();
  if (list.some((r) => r.name.toLowerCase() === cleanName.toLowerCase())) {
    return { ok: false, message: `资源名称已存在：${cleanName}` };
  }
  const id = `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const resource: CustomResource = { id, name: cleanName.slice(0, 40), path: normalizeCustomPath(rawPath) };
  persistCustomResources([...list, resource]);
  return { ok: true, resource: { ...resource } };
}

export function updateCustomResource(
  id: unknown,
  patch: { name?: unknown; path?: unknown },
): { ok: boolean; message?: string; resource?: CustomResource } {
  const rid = typeof id === 'string' ? id : '';
  const list = readCustomResources();
  const idx = list.findIndex((r) => r.id === rid);
  if (idx < 0) return { ok: false, message: '找不到该自定义资源' };
  const prev = list[idx];
  let name = prev.name;
  if (patch && typeof patch.name === 'string') {
    const cleanName = patch.name.trim();
    if (!cleanName) return { ok: false, message: '请填写资源名称' };
    if (list.some((r, i) => i !== idx && r.name.toLowerCase() === cleanName.toLowerCase())) {
      return { ok: false, message: `资源名称已存在：${cleanName}` };
    }
    name = cleanName.slice(0, 40);
  }
  const nextPath = patch && Object.prototype.hasOwnProperty.call(patch, 'path') ? normalizeCustomPath(patch.path) : prev.path;
  const updated: CustomResource = { ...prev, name, path: nextPath };
  const next = list.slice();
  next[idx] = updated;
  persistCustomResources(next);
  return { ok: true, resource: { ...updated } };
}

function rootForProject(pid: string): string {
  if (!pid) return '';
  const custom = readCustomResources().find((r) => r.id === pid);
  if (custom) return custom.path;
  const project = findProject(pid);
  if (project) return project.resourceDir;
  return '';
}

export function setProjectPath(
  projectId: unknown,
  rawPath: unknown,
): { ok: boolean; message?: string; projectId?: string; path?: string } {
  const pid = typeof projectId === 'string' ? projectId : '';
  if (!pid) return { ok: false, message: '未知项目' };
  const clean = normalizeCustomPath(rawPath);
  if (!clean) return { ok: false, message: '请输入本机路径' };
  if (isCustomProject(pid)) {
    if (readCustomResources().some((r) => r.id === pid)) {
      const res = updateCustomResource(pid, { path: clean });
      if (!res.ok) return { ok: false, message: res.message };
    } else {
      const res = updateProjectRecord(pid, { resourceDir: clean });
      if (!res.ok) return { ok: false, message: res.message };
    }
    return { ok: true, projectId: pid, path: clean };
  }
  return { ok: false, message: '未知项目' };
}

function isCustomProject(pid: string): boolean {
  return readCustomResources().some((r) => r.id === pid) || !!findProject(pid);
}

const KIND_BY_EXT: Record<string, MediaKind> = {
  // 图片（浏览器可直接预览；SVG 作为矢量图直接渲染）
  '.png': 'image', '.jpg': 'image', '.jpeg': 'image', '.jfif': 'image', '.webp': 'image', '.gif': 'image', '.bmp': 'image',
  '.svg': 'image', '.avif': 'image', '.ico': 'image',
  // 视频
  '.mp4': 'video', '.m4v': 'video', '.mov': 'video', '.webm': 'video', '.mkv': 'video', '.avi': 'video', '.flv': 'video',
  // 音频
  '.wav': 'audio', '.mp3': 'audio', '.flac': 'audio', '.ogg': 'audio', '.m4a': 'audio', '.aac': 'audio', '.opus': 'audio',
  // 设计 / 矢量 / 绘画源文件（通用卡片，可尝试系统缩略图 + 双击默认应用打开）
  '.psd': 'design', '.psb': 'design', '.ai': 'design', '.eps': 'design', '.pdf': 'design',
  '.cdr': 'design', '.sketch': 'design', '.fig': 'design', '.xd': 'design', '.indd': 'design', '.idml': 'design',
  '.afdesign': 'design', '.afphoto': 'design', '.kra': 'design', '.xcf': 'design', '.pdn': 'design',
  '.clip': 'design', '.aseprite': 'design', '.ase': 'design', '.procreate': 'design', '.ora': 'design',
  // 3D / Blender / CAD 模型
  '.blend': 'model', '.fbx': 'model', '.obj': 'model', '.gltf': 'model', '.glb': 'model', '.stl': 'model',
  '.3ds': 'model', '.dae': 'model', '.usd': 'model', '.usdz': 'model', '.abc': 'model', '.ply': 'model',
  '.dxf': 'model', '.dwg': 'model', '.lwo': 'model', '.c4d': 'model', '.max': 'model', '.ma': 'model',
  '.mb': 'model', '.skp': 'model', '.step': 'model', '.stp': 'model',
  // 其他常见素材 / 文档 / 压缩包（通用卡片，可尝试系统缩略图 + 外部打开）
  '.tif': 'file', '.tiff': 'file', '.heic': 'file', '.heif': 'file', '.exr': 'file', '.hdr': 'file',
  '.tga': 'file', '.dds': 'file', '.raw': 'file', '.dng': 'file', '.cr2': 'file', '.nef': 'file', '.arw': 'file',
  '.txt': 'file', '.md': 'file', '.json': 'file', '.csv': 'file', '.xml': 'file', '.yaml': 'file', '.yml': 'file',
  '.zip': 'file', '.rar': 'file', '.7z': 'file', '.tar': 'file', '.gz': 'file',
  '.doc': 'file', '.docx': 'file', '.xls': 'file', '.xlsx': 'file', '.ppt': 'file', '.pptx': 'file',
};

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.jfif': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml', '.avif': 'image/avif', '.ico': 'image/x-icon',
  '.mp4': 'video/mp4', '.m4v': 'video/x-m4v', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.avi': 'video/x-msvideo', '.flv': 'video/x-flv',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.flac': 'audio/flac', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.opus': 'audio/ogg',
  '.psd': 'image/vnd.adobe.photoshop', '.psb': 'image/vnd.adobe.photoshop',
  '.ai': 'application/postscript', '.eps': 'application/postscript', '.pdf': 'application/pdf',
  '.cdr': 'application/coreldraw', '.sketch': 'application/zip', '.fig': 'application/octet-stream',
  '.xd': 'application/octet-stream', '.indd': 'application/x-indesign', '.idml': 'application/zip',
  '.afdesign': 'application/octet-stream', '.afphoto': 'application/octet-stream', '.kra': 'application/zip',
  '.xcf': 'image/x-xcf', '.pdn': 'application/octet-stream', '.clip': 'application/octet-stream',
  '.aseprite': 'application/octet-stream', '.ase': 'application/octet-stream', '.procreate': 'application/zip', '.ora': 'image/openraster',
  '.blend': 'application/x-blender', '.fbx': 'application/octet-stream', '.obj': 'model/obj', '.gltf': 'model/gltf+json',
  '.glb': 'model/gltf-binary', '.stl': 'model/stl', '.3ds': 'application/x-3ds', '.dae': 'model/vnd.collada+xml',
  '.usd': 'model/vnd.usd', '.usdz': 'model/vnd.usdz+zip', '.abc': 'application/octet-stream', '.ply': 'application/octet-stream',
  '.dxf': 'image/vnd.dxf', '.dwg': 'image/vnd.dwg', '.lwo': 'application/octet-stream', '.c4d': 'application/octet-stream',
  '.max': 'application/octet-stream', '.ma': 'application/octet-stream', '.mb': 'application/octet-stream',
  '.skp': 'application/octet-stream', '.step': 'model/step', '.stp': 'model/step',
  '.tif': 'image/tiff', '.tiff': 'image/tiff', '.heic': 'image/heic', '.heif': 'image/heif', '.exr': 'image/x-exr',
  '.hdr': 'image/vnd.radiance', '.tga': 'image/x-tga', '.dds': 'image/vnd-ms.dds', '.raw': 'application/octet-stream',
  '.dng': 'image/x-adobe-dng', '.cr2': 'image/x-canon-cr2', '.nef': 'image/x-nikon-nef', '.arw': 'image/x-sony-arw',
  '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8', '.xml': 'application/xml', '.yaml': 'text/yaml; charset=utf-8', '.yml': 'text/yaml; charset=utf-8',
  '.zip': 'application/zip', '.rar': 'application/vnd.rar', '.7z': 'application/x-7z-compressed', '.tar': 'application/x-tar', '.gz': 'application/gzip',
  '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

/**
 * 返回当前所有已配置且非空的资源根目录（id → 绝对路径）。
 * 只包含用户自己添加的项目的 resourceDir 与自定义资源的 path；
 * 未配置的项目不会出现在结果中。供嵌入索引等模块按需取用。
 */
export function getEmbedRoots(): Record<string, string> {
  const roots: Record<string, string> = {};
  for (const r of readCustomResources()) {
    if (r.path) roots[r.id] = r.path;
  }
  for (const c of listAllProjects()) {
    if (c.resourceDir) roots[c.id] = c.resourceDir;
  }
  return roots;
}

export function getConfiguredRoots(): string[] {
  const roots = new Set<string>();
  for (const r of Object.values(getEmbedRoots())) {
    if (r) roots.add(r);
  }
  return Array.from(roots);
}

function formatMtime(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function isIgnoredName(name: string): boolean {
  const lower = name.toLowerCase();
  if (!name) return true;
  if (name.startsWith('.')) return true;
  if (name.startsWith('$') || name.startsWith('~$')) return true;
  return lower === 'desktop.ini' || lower === 'thumbs.db';
}

/**
 * .lnk 快捷方式目标缓存：Billfish 资源库里的素材入口是快捷方式，
 * 按快捷方式自身 mtime 失效。只解析出目标路径，不改变卡片身份（path 仍是 .lnk）。
 */
const shortcutTargetCache = new Map<string, { mtimeMs: number; target: string }>();

function resolveShortcutTarget(linkPath: string): string | null {
  if (path.extname(linkPath).toLowerCase() !== '.lnk') return linkPath;
  let st: fs.Stats;
  try {
    st = fs.statSync(linkPath);
  } catch {
    return null;
  }
  const cacheKey = process.platform === 'win32' ? linkPath.toLowerCase() : linkPath;
  const cached = shortcutTargetCache.get(cacheKey);
  if (cached && cached.mtimeMs === st.mtimeMs) return cached.target;
  try {
    const details = shell.readShortcutLink(linkPath);
    const rawTarget = typeof details.target === 'string' ? details.target.trim() : '';
    if (!rawTarget) return null;
    const target = path.resolve(rawTarget.replace(/^["']+|["']+$/g, '').trim());
    shortcutTargetCache.set(cacheKey, { mtimeMs: st.mtimeMs, target });
    return target;
  } catch {
    return null;
  }
}

/** 把 .lnk 解析为它指向的真实文件；普通路径原样返回。用于协议/缩略图/打开/拖拽/接力。 */
export function resolveLocalFileTarget(filePath: string): string {
  if (path.extname(filePath).toLowerCase() !== '.lnk') return filePath;
  return resolveShortcutTarget(filePath) ?? filePath;
}

export function mediaKindFromName(name: string): MediaKind {
  return KIND_BY_EXT[path.extname(name).toLowerCase()] ?? 'other';
}

export function mimeFromName(name: string): string {
  return MIME_BY_EXT[path.extname(name).toLowerCase()] ?? 'application/octet-stream';
}

export function buildMediaUrl(absPath: string): string {
  return `lrc-media://local/?p=${encodeURIComponent(absPath)}`;
}

/**
 * 轻量异步并发池：目录扫描改用 fs.promises，避免大目录的同步 stat 阻塞 Electron 主进程
 * （窗口交互、本地桥、自定义协议等共用主线程事件循环）。
 */
async function mapLimit<T>(items: T[], limit: number, worker: (item: T) => Promise<void>): Promise<void> {
  if (items.length === 0) return;
  let next = 0;
  const run = async (): Promise<void> => {
    while (next < items.length) {
      const index = next;
      next += 1;
      await worker(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => run()));
}

const SCAN_CONCURRENCY = 24;

async function listDirectFolders(root: string): Promise<AssetFolder[]> {
  const out: Array<AssetFolder & { _ms: number }> = [];
  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(root, { withFileTypes: true });
  } catch {
    return [];
  }
  // 目录项仍需 stat 取修改时间；只对目录/符号链接发起 stat，跳过普通文件。
  const candidates = entries.filter((de) => !isIgnoredName(de.name) && (de.isDirectory() || de.isSymbolicLink()));
  await mapLimit(candidates, SCAN_CONCURRENCY, async (de) => {
    const full = path.join(root, de.name);
    try {
      const st = await fs.promises.stat(full);
      if (!st.isDirectory()) return;
      out.push({ name: de.name, path: full, mtime: formatMtime(st.mtimeMs), _ms: st.mtimeMs });
    } catch {
      /* skip unreadable entry */
    }
  });
  out.sort((a, b) => b._ms - a._ms || a.name.localeCompare(b.name, 'zh-Hans-CN'));
  return out.map(({ name, path: p, mtime }) => ({ name, path: p, mtime }));
}

async function listDirectMediaFiles(dir: string): Promise<MediaFile[]> {
  const out: Array<MediaFile & { _ms: number }> = [];
  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  // 先用 dirent 类型与扩展名过滤，避免对目录、无关文件做无用的 stat。
  const candidates: Array<{ de: fs.Dirent; kind: MediaKind; viaShortcut: boolean }> = [];
  for (const de of entries) {
    if (isIgnoredName(de.name)) continue;
    if (!de.isFile() && !de.isSymbolicLink()) continue;
    const full = path.join(dir, de.name);
    const isShortcut = de.isFile() && path.extname(de.name).toLowerCase() === '.lnk';
    if (isShortcut) {
      const target = resolveShortcutTarget(full);
      if (!target) continue;
      const shortcutKind = mediaKindFromName(target);
      if (shortcutKind === 'other') continue;
      candidates.push({ de, kind: shortcutKind, viaShortcut: true });
      continue;
    }
    const kind = mediaKindFromName(de.name);
    if (kind === 'other') continue;
    candidates.push({ de, kind, viaShortcut: false });
  }
  await mapLimit(candidates, SCAN_CONCURRENCY, async ({ de, kind, viaShortcut }) => {
    const full = path.join(dir, de.name);
    try {
      const target = viaShortcut ? resolveShortcutTarget(full) : null;
      if (viaShortcut && !target) return;
      const mediaPath = target ?? full;
      const st = await fs.promises.stat(mediaPath);
      if (!st.isFile()) return;
      out.push({
        // 快捷方式卡片显示目标素材名；path 仍是库内 .lnk，收藏/选中/校验身份保持稳定。
        name: viaShortcut && target ? path.basename(target) : de.name,
        path: full,
        url: buildMediaUrl(full),
        kind,
        size: st.size,
        mtime: formatMtime(st.mtimeMs),
        _ms: st.mtimeMs,
      });
    } catch {
      /* skip unreadable entry */
    }
  });
  out.sort((a, b) => b._ms - a._ms || a.name.localeCompare(b.name, 'zh-Hans-CN'));
  return out.map(({ name, path: p, url, kind, size, mtime }) => ({ name, path: p, url, kind, size, mtime }));
}

export async function listProjectAssets(projectId: string): Promise<ProjectAssets> {
  const pid = String(projectId ?? '');
  const custom = isCustomProject(pid);
  if (!custom) {
    return { projectId: pid, root: '', exists: false, folders: [], files: [], message: '未知项目' };
  }
  const root = rootForProject(pid);
  if (!root) {
    return { projectId: pid, root: '', exists: false, folders: [], files: [], message: '请输入本机路径以映射文件夹与资源' };
  }
  try {
    const stat = await fs.promises.stat(root);
    if (!stat.isDirectory()) {
      return { projectId: pid, root, exists: false, folders: [], files: [], message: `路径不存在或无法访问：${root}` };
    }
  } catch {
    return { projectId: pid, root, exists: false, folders: [], files: [], message: `路径不存在或无法访问：${root}` };
  }
  try {
    // 文件夹列表与根目录媒体并行扫描；单次扫描内部由 mapLimit 限制并发。
    const [folders, files] = await Promise.all([listDirectFolders(root), listDirectMediaFiles(root)]);
    return {
      projectId: pid,
      root,
      exists: true,
      folders,
      files,
    };
  } catch (err) {
    return {
      projectId: pid,
      root,
      exists: false,
      folders: [],
      files: [],
      message: `读取输出目录失败：${String(err)}`,
    };
  }
}

function isPathInside(child: string, root: string): boolean {
  const rel = path.relative(path.resolve(root), path.resolve(child));
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * 列出任意已授权子文件夹的直属子文件夹与直属媒体文件（含 .lnk 解析）。
 * 不存在、越界、不是目录时返回空集合，不抛异常。
 */
export async function listFolderContents(projectId: string, folderPath: string): Promise<FolderContents> {
  const empty: FolderContents = { folders: [], files: [] };
  const pid = String(projectId ?? '');
  const root = rootForProject(pid);
  if (!root || typeof folderPath !== 'string' || !folderPath) return empty;
  try {
    const absRoot = path.resolve(root);
    const abs = path.resolve(folderPath);
    if (!isPathInside(abs, absRoot)) return empty;
    const st = await fs.promises.stat(abs);
    if (!st.isDirectory()) return empty;
    const [folders, files] = await Promise.all([listDirectFolders(abs), listDirectMediaFiles(abs)]);
    return { folders, files };
  } catch {
    return empty;
  }
}

export async function listFolderAssets(projectId: string, folderPath: string): Promise<MediaFile[]> {
  return (await listFolderContents(projectId, folderPath)).files;
}

/* ============================================================
 * lrc-media:// 本地媒体协议（支持 Range / 206，供 <video>/<audio> 播放拖动）
 * URL 形式：lrc-media://local/?p=<encodeURIComponent(absPath)>
 * ============================================================ */

function extractRequestedPath(rawUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'lrc-media:') return null;
  const qp = url.searchParams.get('p');
  if (qp) return qp;
  let p = '';
  try {
    p = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  p = p.replace(/^\/+/, '');
  return /^[A-Za-z]:/.test(p) ? p : null;
}

type RangeResult = { start: number; end: number } | null | 'invalid';

function parseRangeHeader(header: string | null, size: number): RangeResult {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!m) return null; // 多段/不支持的格式：退回整文件 200
  const s = m[1];
  const e = m[2];
  if (s === '' && e === '') return 'invalid';
  let start: number;
  let end: number;
  if (s === '') {
    const suffix = Number(e);
    if (!Number.isFinite(suffix) || suffix <= 0) return 'invalid';
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(s);
    end = e === '' ? size - 1 : Math.min(Number(e), size - 1);
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= size) return 'invalid';
  return { start, end };
}

function fileResponseHeaders(mime: string, size: number): Record<string, string> {
  return {
    'Content-Type': mime,
    'Content-Length': String(size),
    'Accept-Ranges': 'bytes',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-cache',
  };
}

function streamBody(file: string, start: number, end: number): unknown {
  const nodeStream = fs.createReadStream(file, { start, end });
  return Readable.toWeb(nodeStream as unknown as Readable) as unknown;
}

export async function handleMediaRequest(request: Request, allowedRoots: string[]): Promise<Response> {
  try {
    const method = (request.method || 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      return new Response('Method Not Allowed', { status: 405, headers: { 'Access-Control-Allow-Origin': '*' } });
    }
    const requested = extractRequestedPath(request.url);
    if (!requested || requested.includes('\0') || !path.isAbsolute(requested)) {
      return new Response('Not Found', { status: 404 });
    }
    const abs = path.resolve(requested);
    const allowed = allowedRoots.some((root) => root && isPathInside(abs, root));
    if (!allowed) return new Response('Not Found', { status: 404 });

    // 允许库内 .lnk 指向的真实素材（仍要求快捷方式本身位于已授权根目录内）。
    const mediaAbs = path.resolve(resolveLocalFileTarget(abs));

    let stat: fs.Stats;
    try {
      stat = fs.statSync(mediaAbs);
    } catch {
      return new Response('Not Found', { status: 404 });
    }
    if (!stat.isFile()) return new Response('Not Found', { status: 404 });

    const size = stat.size;
    const mime = mimeFromName(mediaAbs);
    const headers = fileResponseHeaders(mime, size);
    const rangeHeader = request.headers.get('range');
    const range = parseRangeHeader(rangeHeader, size);

    if (range === 'invalid') {
      return new Response(null, {
        status: 416,
        headers: { 'Content-Range': `bytes */${size}`, 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*' },
      });
    }

    if (range === null) {
      if (size === 0) return new Response(null, { status: 200, headers });
      if (method === 'HEAD') return new Response(null, { status: 200, headers });
      return new Response(streamBody(mediaAbs, 0, size - 1) as ConstructorParameters<typeof Response>[0], { status: 200, headers });
    }

    const chunkLen = range.end - range.start + 1;
    const partialHeaders: Record<string, string> = {
      ...headers,
      'Content-Length': String(chunkLen),
      'Content-Range': `bytes ${range.start}-${range.end}/${size}`,
    };
    if (method === 'HEAD') return new Response(null, { status: 206, headers: partialHeaders });
    return new Response(streamBody(mediaAbs, range.start, range.end) as ConstructorParameters<typeof Response>[0], { status: 206, headers: partialHeaders });
  } catch (err) {
    return new Response(`Internal Error: ${String(err)}`, { status: 500 });
  }
}

/* ============================================================
 * 可插拔左栏项目设置（所有项目都由用户自行添加，无内置项目）
 * ============================================================ */

export interface ProjectConfigViewEntry {
  id: string;
  /** 简称：左栏条目的上方大字 */
  shortName: string;
  /** 项目名：左栏条目的下方小字 */
  name: string;
  launchPath: string;
  script: string;
  resourceDir: string;
  hidden: boolean;
  /** custom = 用户自己添加；embedded = 来自 local-projects/ 本地可插拔模块 */
  source: 'custom' | 'embedded';
  moduleId?: string;
  moduleName?: string;
}

export interface ProjectConfigView {
  custom: ProjectConfigViewEntry[];
}

export function getProjectConfigView(): ProjectConfigView {
  const custom: ProjectConfigViewEntry[] = listAllProjects().map((c) => ({
    id: c.id,
    shortName: c.shortName,
    name: c.name,
    launchPath: c.launchPath,
    script: c.script,
    resourceDir: c.resourceDir,
    hidden: c.hidden,
    source: c.source,
    ...(c.moduleId ? { moduleId: c.moduleId } : {}),
    ...(c.moduleName ? { moduleName: c.moduleName } : {}),
  }));
  return { custom };
}

export function addProjectSettings(payload: {
  shortName?: unknown;
  name?: unknown;
  script?: unknown;
  launchPath?: unknown;
  resourceDir?: unknown;
  hidden?: unknown;
}): { ok: boolean; message?: string; project?: unknown; config?: ProjectConfigView } {
  const res = addCustomProject(payload);
  if (!res.ok) return { ok: false, message: res.message };
  return { ok: true, message: '已添加项目', project: res.project, config: getProjectConfigView() };
}

export function updateProjectSettings(
  id: unknown,
  patch: { shortName?: unknown; name?: unknown; script?: unknown; launchPath?: unknown; resourceDir?: unknown; hidden?: unknown },
): { ok: boolean; message?: string; project?: unknown; config?: ProjectConfigView } {
  const res = updateProjectRecord(id, patch);
  if (!res.ok) return { ok: false, message: res.message };
  return { ok: true, message: '已更新项目', project: res.project, config: getProjectConfigView() };
}

export function deleteProjectSettings(id: unknown): { ok: boolean; message?: string; config?: ProjectConfigView; trashId?: string } {
  const res = deleteCustomProject(id);
  if (!res.ok) return { ok: false, message: res.message };
  return { ok: true, message: '已删除项目', config: getProjectConfigView(), ...(res.trashId ? { trashId: res.trashId } : {}) };
}

/* ============================================================
 * 设计 / 3D / 通用素材：系统缩略图 + 外部默认应用打开
 * ============================================================ */

function resolveAllowedAssetPath(rawPath: unknown): string | null {
  const abs = path.resolve(String(rawPath ?? ''));
  if (!abs) return null;
  const allowed = getConfiguredRoots().some((root) => root && isPathInside(abs, root));
  if (!allowed) return null;
  try {
    if (!fs.statSync(abs).isFile()) return null;
  } catch {
    return null;
  }
  return abs;
}

export interface FileThumbnailResult {
  ok: boolean;
  dataUrl?: string;
  width?: number;
  height?: number;
  source?: string;
  message?: string;
}

async function getShellThumbnail(abs: string): Promise<FileThumbnailResult> {
  try {
    const img = await nativeImage.createThumbnailFromPath(abs, { width: 512, height: 512 });
    if (!img || img.isEmpty()) return { ok: false, message: '系统未返回缩略图' };
    const dataUrl = img.toDataURL();
    if (!dataUrl || dataUrl.length < 32) return { ok: false, message: '系统未返回缩略图' };
    const size = img.getSize();
    return { ok: true, dataUrl, width: size.width, height: size.height, source: 'shell' };
  } catch (err) {
    return { ok: false, message: `读取缩略图失败：${String(err).slice(0, 160)}` };
  }
}

/**
 * 资源缩略图入口。
 * - 默认/options.artworkPreview !== true：保持原来的 Windows Shell 缩略图路径；
 * - options.artworkPreview === true 且为 PSD/PSB/AI/EPS：由 tools/artwork_preview.py 本地生成真实预览，
 *   失败再退回系统缩略图。返回的 width/height 是预览图比例（按原比例，不拉伸）。
 */
export async function getFileThumbnail(
  rawPath: unknown,
  options?: { artworkPreview?: unknown },
): Promise<FileThumbnailResult> {
  const abs = resolveAllowedAssetPath(rawPath);
  if (!abs) return { ok: false, message: '文件不在资源目录内或不存在' };
  const mediaAbs = path.resolve(resolveLocalFileTarget(abs));
  try {
    if (!fs.statSync(mediaAbs).isFile()) return { ok: false, message: '素材文件或快捷方式目标不存在' };
  } catch {
    return { ok: false, message: '素材文件或快捷方式目标不存在' };
  }
  const wantsArtwork = !!options && typeof options === 'object' && options.artworkPreview === true && isArtworkPreviewExt(mediaAbs);
  if (wantsArtwork) {
    const artwork = await getArtworkPreview(mediaAbs);
    if (artwork.ok && artwork.dataUrl) {
      return { ok: true, dataUrl: artwork.dataUrl, width: artwork.width, height: artwork.height, source: artwork.source };
    }
    const fallback = await getShellThumbnail(mediaAbs);
    if (fallback.ok) return { ...fallback, message: artwork.message };
    return { ok: false, message: artwork.message || fallback.message };
  }
  return getShellThumbnail(mediaAbs);
}

export async function openAssetPath(rawPath: unknown): Promise<{ ok: boolean; message?: string }> {
  const abs = resolveAllowedAssetPath(rawPath);
  if (!abs) return { ok: false, message: '文件不在资源目录内或不存在' };
  const mediaAbs = path.resolve(resolveLocalFileTarget(abs));
  try {
    if (!fs.statSync(mediaAbs).isFile()) return { ok: false, message: '快捷方式目标不存在或不是文件' };
    const err = await shell.openPath(mediaAbs);
    if (err) return { ok: false, message: err };
    return { ok: true };
  } catch (err) {
    return { ok: false, message: `打开文件失败：${String(err).slice(0, 160)}` };
  }
}

/* ============================================================
 * 文本素材（.txt / .md）：在左侧「筛选」右边的页签内读取、复制、编辑并原子保存
 * ============================================================ */

export type TextFileEncoding = 'utf-8' | 'utf-8-bom' | 'utf-16le' | 'utf-16be' | 'gb18030';

export interface TextFileResult {
  ok: boolean;
  /** 资源卡上的路径（快捷方式场景仍是 .lnk，回传保存时用来定位同一张卡） */
  path?: string;
  /** 实际目标文件名 */
  name?: string;
  content?: string;
  encoding?: TextFileEncoding;
  size?: number;
  mtimeMs?: number;
  message?: string;
}

export interface TextFileSaveResult {
  ok: boolean;
  encoding?: TextFileEncoding;
  convertedFrom?: TextFileEncoding;
  size?: number;
  mtimeMs?: number;
  message?: string;
}

/** 与自动预览上限区分：页签编辑器只接受普通文本，避免一次 IPC 把超大文件塞进 textarea。 */
const TEXT_FILE_MAX_BYTES = 8 * 1024 * 1024;

export function isEditableTextPath(filePath: string): boolean {
  const ext = path.extname(filePath).toLowerCase();
  return ext === '.txt' || ext === '.md';
}

function resolveAllowedTextPath(
  rawPath: unknown,
): { ok: true; cardPath: string; targetPath: string } | { ok: false; message: string } {
  const abs = resolveAllowedAssetPath(rawPath);
  if (!abs) return { ok: false, message: '文件不在资源目录内或不存在' };
  // 资源卡可能是库内 .lnk（快捷方式指向真实 .txt/.md）；读写都落在真实目标文件上。
  const target = path.resolve(resolveLocalFileTarget(abs));
  if (!isEditableTextPath(target)) return { ok: false, message: '仅支持在页签内打开 .txt / .md 文档' };
  try {
    const st = fs.statSync(target);
    if (!st.isFile()) return { ok: false, message: '目标不是文件' };
  } catch {
    return { ok: false, message: '文件不存在或无法访问' };
  }
  return { ok: true, cardPath: abs, targetPath: target };
}

function decodeTextBuffer(buf: Buffer): { content: string; encoding: TextFileEncoding } {
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return { content: buf.subarray(3).toString('utf8'), encoding: 'utf-8-bom' };
  }
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return { content: buf.subarray(2).toString('utf16le'), encoding: 'utf-16le' };
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const body = Buffer.from(buf.subarray(2));
    for (let i = 0; i + 1 < body.length; i += 2) {
      const t = body[i];
      body[i] = body[i + 1];
      body[i + 1] = t;
    }
    return { content: body.toString('utf16le'), encoding: 'utf-16be' };
  }
  try {
    return { content: new TextDecoder('utf-8', { fatal: true }).decode(buf), encoding: 'utf-8' };
  } catch {
    try {
      // 旧版 Windows 记事本常见的 ANSI / GBK 中文文本，读取时按 GB18030 解码。
      return { content: new TextDecoder('gb18030').decode(buf), encoding: 'gb18030' };
    } catch {
      return { content: buf.toString('utf8'), encoding: 'utf-8' };
    }
  }
}

function encodeTextBuffer(content: string, encoding: TextFileEncoding): Buffer {
  switch (encoding) {
    case 'utf-8-bom':
      return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(content, 'utf8')]);
    case 'utf-16le':
      return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(content, 'utf16le')]);
    case 'utf-16be': {
      const body = Buffer.from(content, 'utf16le');
      for (let i = 0; i + 1 < body.length; i += 2) {
        const t = body[i];
        body[i] = body[i + 1];
        body[i + 1] = t;
      }
      return Buffer.concat([Buffer.from([0xfe, 0xff]), body]);
    }
    default:
      // Node 无内置 GB18030 编码器：GB18030 仅用于读取，保存时统一写回 UTF-8 并在回执中说明。
      return Buffer.from(content, 'utf8');
  }
}

export async function readTextFile(rawPath: unknown): Promise<TextFileResult> {
  const res = resolveAllowedTextPath(rawPath);
  if (!res.ok) return { ok: false, message: res.message };
  try {
    const st = await fs.promises.stat(res.targetPath);
    if (!st.isFile()) return { ok: false, message: '目标不是文件' };
    if (st.size > TEXT_FILE_MAX_BYTES) {
      return { ok: false, message: `文件过大（${(st.size / 1024 / 1024).toFixed(1)} MB），仅支持在页签内打开 8 MB 以内的 .txt / .md` };
    }
    const buf = await fs.promises.readFile(res.targetPath);
    const decoded = decodeTextBuffer(buf);
    return {
      ok: true,
      path: res.cardPath,
      name: path.basename(res.targetPath),
      content: decoded.content,
      encoding: decoded.encoding,
      size: buf.length,
      mtimeMs: st.mtimeMs,
    };
  } catch (err) {
    return { ok: false, message: `读取文档失败：${String(err).slice(0, 160)}` };
  }
}

export async function saveTextFile(rawPath: unknown, content: unknown): Promise<TextFileSaveResult> {
  if (typeof content !== 'string') return { ok: false, message: '文档内容无效' };
  const res = resolveAllowedTextPath(rawPath);
  if (!res.ok) return { ok: false, message: res.message };
  const target = res.targetPath;
  let originalEncoding: TextFileEncoding = 'utf-8';
  try {
    const st = await fs.promises.stat(target);
    if (st.size > TEXT_FILE_MAX_BYTES * 4) return { ok: false, message: '原文件过大，无法在页签内保存' };
    originalEncoding = decodeTextBuffer(await fs.promises.readFile(target)).encoding;
  } catch (err) {
    return { ok: false, message: `无法读取原文件：${String(err).slice(0, 160)}` };
  }
  const encoding: TextFileEncoding = originalEncoding === 'gb18030' ? 'utf-8' : originalEncoding;
  const data = encodeTextBuffer(content, encoding);
  if (data.length > TEXT_FILE_MAX_BYTES * 2) return { ok: false, message: '保存内容过大（上限 16 MB）' };
  // 先写同目录临时文件再原子替换：写失败不会截断原文档。
  const tmp = `${target}.lrc-save-${process.pid}-${Date.now()}.tmp`;
  try {
    const fd = fs.openSync(tmp, 'wx');
    try {
      fs.writeFileSync(fd, data);
      try { fs.fsyncSync(fd); } catch { /* 某些文件系统不支持 fsync */ }
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, target);
    const st = fs.statSync(target);
    return {
      ok: true,
      encoding,
      ...(originalEncoding === 'gb18030' ? { convertedFrom: originalEncoding } : {}),
      size: data.length,
      mtimeMs: st.mtimeMs,
      ...(originalEncoding === 'gb18030' ? { message: '原文件为 GB18030 编码，已按 UTF-8 保存' } : {}),
    };
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch { /* ignore */ }
    return { ok: false, message: `保存失败：${String(err).slice(0, 160)}` };
  }
}
