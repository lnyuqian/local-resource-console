import * as fs from 'fs';
import * as path from 'path';
import { Readable } from 'stream';
import { app, nativeImage, shell } from 'electron';
import {
  BUILTIN_PROJECT_IDS,
  addCustomProject,
  deleteCustomProject,
  findCustomProject,
  getBuiltinMetas,
  listCustomProjects,
  updateBuiltinMeta,
  updateCustomProject,
} from './project-config.cjs';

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

export interface CustomResource {
  id: string;
  name: string;
  path: string;
}

let customResourcesCache: CustomResource[] | null = null;
let pathOverridesCache: Record<string, string> | null = null;

function customResourcesFile(): string {
  return path.join(app.getPath('userData'), 'custom-resources.json');
}

function pathOverridesFile(): string {
  return path.join(app.getPath('userData'), 'project-path-overrides.json');
}

function readPathOverrides(): Record<string, string> {
  if (pathOverridesCache) return pathOverridesCache;
  const out: Record<string, string> = {};
  try {
    const raw = fs.readFileSync(pathOverridesFile(), 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof k === 'string' && k && typeof v === 'string' && v.trim()) out[k] = v.trim();
      }
    }
  } catch {
    /* 文件不存在或损坏：无覆盖 */
  }
  pathOverridesCache = out;
  return out;
}

function persistPathOverrides(map: Record<string, string>): void {
  pathOverridesCache = map;
  try {
    const file = pathOverridesFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(map, null, 2), 'utf8');
  } catch {
    /* 持久化失败不阻塞当前会话 */
  }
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
  const customProject = findCustomProject(pid);
  if (customProject) return customProject.resourceDir;
  const overrides = readPathOverrides();
  if (Object.prototype.hasOwnProperty.call(overrides, pid)) return overrides[pid];
  if (Object.prototype.hasOwnProperty.call(OUTPUT_ROOTS, pid)) return OUTPUT_ROOTS[pid] || '';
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
      const res = updateCustomProject(pid, { resourceDir: clean });
      if (!res.ok) return { ok: false, message: res.message };
    }
    return { ok: true, projectId: pid, path: clean };
  }
  if (!Object.prototype.hasOwnProperty.call(OUTPUT_ROOTS, pid)) {
    return { ok: false, message: '未知项目' };
  }
  const overrides = { ...readPathOverrides() };
  const defPath = normalizeCustomPath(OUTPUT_ROOTS[pid]);
  if (defPath && defPath.toLowerCase() === clean.toLowerCase()) delete overrides[pid];
  else overrides[pid] = clean;
  persistPathOverrides(overrides);
  return { ok: true, projectId: pid, path: clean };
}

function isCustomProject(pid: string): boolean {
  return readCustomResources().some((r) => r.id === pid) || !!findCustomProject(pid);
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
 * 项目 → 默认输出根目录。
 * 通用发布版不内置任何机器相关路径：全部留空，由用户在「项目设置」中填写，
 * 实际取值统一走 rootForProject()（自定义资源 / 自定义项目 / 路径覆盖）。
 */
export const OUTPUT_ROOTS: Record<string, string> = {
  'comfy-img': '',
  'comfy-h3': '',
  sa3: '',
  ace: '',
  voxcpm: '',
  tango: '',
  llama: '',
  docker: '',
  n8n: '',
};

/**
 * 返回当前所有已配置且非空的资源根目录（id → 绝对路径）。
 * 覆盖内置项目的路径覆盖、自定义项目的 resourceDir、自定义资源的 path；
 * 未配置的项目不会出现在结果中。供嵌入索引等模块按需取用。
 */
export function getEmbedRoots(): Record<string, string> {
  const roots: Record<string, string> = {};
  for (const pid of Object.keys(OUTPUT_ROOTS)) {
    const r = rootForProject(pid);
    if (r) roots[pid] = r;
  }
  for (const r of readCustomResources()) {
    if (r.path) roots[r.id] = r.path;
  }
  for (const c of listCustomProjects()) {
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

export function mediaKindFromName(name: string): MediaKind {
  return KIND_BY_EXT[path.extname(name).toLowerCase()] ?? 'other';
}

export function mimeFromName(name: string): string {
  return MIME_BY_EXT[path.extname(name).toLowerCase()] ?? 'application/octet-stream';
}

export function buildMediaUrl(absPath: string): string {
  return `lrc-media://local/?p=${encodeURIComponent(absPath)}`;
}

function listDirectFolders(root: string): AssetFolder[] {
  const out: Array<AssetFolder & { _ms: number }> = [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const de of entries) {
    if (isIgnoredName(de.name)) continue;
    const full = path.join(root, de.name);
    try {
      const st = fs.statSync(full);
      if (!st.isDirectory()) continue;
      out.push({ name: de.name, path: full, mtime: formatMtime(st.mtimeMs), _ms: st.mtimeMs });
    } catch {
      /* skip unreadable entry */
    }
  }
  out.sort((a, b) => b._ms - a._ms);
  return out.map(({ name, path: p, mtime }) => ({ name, path: p, mtime }));
}

function listDirectMediaFiles(dir: string): MediaFile[] {
  const out: Array<MediaFile & { _ms: number }> = [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const de of entries) {
    if (isIgnoredName(de.name)) continue;
    const kind = mediaKindFromName(de.name);
    if (kind === 'other') continue;
    const full = path.join(dir, de.name);
    try {
      const st = fs.statSync(full);
      if (!st.isFile()) continue;
      out.push({
        name: de.name,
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
  }
  out.sort((a, b) => b._ms - a._ms);
  return out.map(({ name, path: p, url, kind, size, mtime }) => ({ name, path: p, url, kind, size, mtime }));
}

export function listProjectAssets(projectId: string): ProjectAssets {
  const pid = String(projectId ?? '');
  const custom = isCustomProject(pid);
  const root = rootForProject(pid);
  if (!root) {
    return { projectId: pid, root: '', exists: false, folders: [], files: [], message: custom ? '请输入本机路径以映射文件夹与资源' : '该项目暂无媒体输出目录' };
  }
  let isDir = false;
  try {
    isDir = fs.statSync(root).isDirectory();
  } catch {
    isDir = false;
  }
  if (!isDir) {
    const overridden = Object.prototype.hasOwnProperty.call(readPathOverrides(), pid);
    return { projectId: pid, root, exists: false, folders: [], files: [], message: custom || overridden ? `路径不存在或无法访问：${root}` : '输出目录不存在或无法访问' };
  }
  try {
    return {
      projectId: pid,
      root,
      exists: true,
      folders: listDirectFolders(root),
      files: listDirectMediaFiles(root),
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

export function listFolderAssets(projectId: string, folderPath: string): MediaFile[] {
  const pid = String(projectId ?? '');
  const root = rootForProject(pid);
  if (!root || typeof folderPath !== 'string' || !folderPath) return [];
  try {
    const absRoot = path.resolve(root);
    const abs = path.resolve(folderPath);
    if (!isPathInside(abs, absRoot)) return [];
    const st = fs.statSync(abs);
    if (!st.isDirectory()) return [];
    return listDirectMediaFiles(abs);
  } catch {
    return [];
  }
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

    let stat: fs.Stats;
    try {
      stat = fs.statSync(abs);
    } catch {
      return new Response('Not Found', { status: 404 });
    }
    if (!stat.isFile()) return new Response('Not Found', { status: 404 });

    const size = stat.size;
    const mime = mimeFromName(abs);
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
      return new Response(streamBody(abs, 0, size - 1) as ConstructorParameters<typeof Response>[0], { status: 200, headers });
    }

    const chunkLen = range.end - range.start + 1;
    const partialHeaders: Record<string, string> = {
      ...headers,
      'Content-Length': String(chunkLen),
      'Content-Range': `bytes ${range.start}-${range.end}/${size}`,
    };
    if (method === 'HEAD') return new Response(null, { status: 206, headers: partialHeaders });
    return new Response(streamBody(abs, range.start, range.end) as ConstructorParameters<typeof Response>[0], { status: 206, headers: partialHeaders });
  } catch (err) {
    return new Response(`Internal Error: ${String(err)}`, { status: 500 });
  }
}

/* ============================================================
 * 可插拔左栏项目设置（内置项目名称/启动路径/隐藏 + 自定义项目）
 * ============================================================ */

export interface ProjectConfigViewEntry {
  id: string;
  builtin: boolean;
  name: string;
  launchPath: string;
  script: string;
  resourceDir: string;
  hidden: boolean;
}

export interface ProjectConfigView {
  builtins: ProjectConfigViewEntry[];
  custom: ProjectConfigViewEntry[];
}

export function getProjectConfigView(): ProjectConfigView {
  const metas = getBuiltinMetas();
  const builtins: ProjectConfigViewEntry[] = BUILTIN_PROJECT_IDS.map((id) => {
    const m = metas[id];
    const root = rootForProject(id);
    return {
      id,
      builtin: true,
      name: m.name,
      launchPath: m.launchPath,
      script: m.script,
      resourceDir: root || OUTPUT_ROOTS[id] || '',
      hidden: m.hidden,
    };
  });
  const custom: ProjectConfigViewEntry[] = listCustomProjects().map((c) => ({
    id: c.id,
    builtin: false,
    name: c.name,
    launchPath: c.launchPath,
    script: c.script,
    resourceDir: c.resourceDir,
    hidden: c.hidden,
  }));
  return { builtins, custom };
}

export function saveBuiltinProjectSettings(
  id: unknown,
  patch: { name?: unknown; launchPath?: unknown; script?: unknown; resourceDir?: unknown; hidden?: unknown },
): { ok: boolean; message?: string; config?: ProjectConfigView } {
  const pid = typeof id === 'string' ? id : '';
  if (!BUILTIN_PROJECT_IDS.includes(pid)) return { ok: false, message: '未知内置项目' };
  const metaRes = updateBuiltinMeta(pid, patch);
  if (!metaRes.ok) return { ok: false, message: metaRes.message };
  if (patch && Object.prototype.hasOwnProperty.call(patch, 'resourceDir')) {
    const clean = normalizeCustomPath(patch.resourceDir);
    const overrides = { ...readPathOverrides() };
    const defPath = normalizeCustomPath(OUTPUT_ROOTS[pid]);
    if (!clean || (defPath && clean.toLowerCase() === defPath.toLowerCase())) delete overrides[pid];
    else overrides[pid] = clean;
    persistPathOverrides(overrides);
  }
  return { ok: true, message: '已保存项目设置', config: getProjectConfigView() };
}

export function addProjectSettings(payload: {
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
  patch: { name?: unknown; script?: unknown; launchPath?: unknown; resourceDir?: unknown; hidden?: unknown },
): { ok: boolean; message?: string; project?: unknown; config?: ProjectConfigView } {
  const res = updateCustomProject(id, patch);
  if (!res.ok) return { ok: false, message: res.message };
  return { ok: true, message: '已更新项目', project: res.project, config: getProjectConfigView() };
}

export function deleteProjectSettings(id: unknown): { ok: boolean; message?: string; config?: ProjectConfigView } {
  const res = deleteCustomProject(id);
  if (!res.ok) return { ok: false, message: res.message };
  return { ok: true, message: '已删除项目', config: getProjectConfigView() };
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

export async function getFileThumbnail(rawPath: unknown): Promise<{ ok: boolean; dataUrl?: string; message?: string }> {
  const abs = resolveAllowedAssetPath(rawPath);
  if (!abs) return { ok: false, message: '文件不在资源目录内或不存在' };
  try {
    const img = await nativeImage.createThumbnailFromPath(abs, { width: 512, height: 512 });
    if (!img || img.isEmpty()) return { ok: false, message: '系统未返回缩略图' };
    const dataUrl = img.toDataURL();
    if (!dataUrl || dataUrl.length < 32) return { ok: false, message: '系统未返回缩略图' };
    return { ok: true, dataUrl };
  } catch (err) {
    return { ok: false, message: `读取缩略图失败：${String(err).slice(0, 160)}` };
  }
}

export async function openAssetPath(rawPath: unknown): Promise<{ ok: boolean; message?: string }> {
  const abs = resolveAllowedAssetPath(rawPath);
  if (!abs) return { ok: false, message: '文件不在资源目录内或不存在' };
  try {
    const err = await shell.openPath(abs);
    if (err) return { ok: false, message: err };
    return { ok: true };
  } catch (err) {
    return { ok: false, message: `打开文件失败：${String(err).slice(0, 160)}` };
  }
}
