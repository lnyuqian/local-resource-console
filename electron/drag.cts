import { app, nativeImage } from 'electron';
import type { NativeImage, WebContents } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import { getConfiguredRoots, resolveLocalFileTarget } from './assets.cjs';

export interface DragStartResult {
  ok: boolean;
  message?: string;
}

export interface DragValidationResult {
  valid: string[];
  rejected: string[];
  truncated: boolean;
}

const MAX_DRAG_FILES = 50;

/** 回退用的极小 PNG（16x16 蓝色方块），确保 icon 不为空时仍可拖拽 */
const FALLBACK_ICON_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAFElEQVR42mNkYPhfz0AFwDgkcQAAQwQDAZL9l5sAAAAASUVORK5CYII=';

function normalizeInput(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : [];
  const out: string[] = [];
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    out.push(trimmed);
  }
  return out;
}

/** 已是真实存在的普通文件则返回 realpath，否则 null（不抛异常） */
function realFileOrNull(input: string): string | null {
  try {
    const real = fs.realpathSync.native(path.resolve(input));
    const st = fs.statSync(real);
    if (!st.isFile()) return null;
    return real;
  } catch {
    return null;
  }
}

/** 尽量把根目录规范为 realpath；根目录不存在也保留 resolve 结果（不抛异常） */
function normalizeRoot(root: string): string | null {
  const trimmed = (root ?? '').trim();
  if (!trimmed) return null;
  try {
    return fs.realpathSync.native(path.resolve(trimmed));
  } catch {
    return path.resolve(trimmed);
  }
}

/** Windows 路径大小写不敏感，统一小写比较 */
function comparablePath(p: string): string {
  return process.platform === 'win32' ? p.toLowerCase() : p;
}

function isPathInsideRoot(filePath: string, rootPath: string): boolean {
  try {
    const rel = path.relative(comparablePath(rootPath), comparablePath(filePath));
    return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
  } catch {
    return false;
  }
}

/**
 * 校验并规范化待拖拽文件：
 * - 仅允许配置的项目输出根目录内的真实文件（用 realpath 防越界/符号链接）；
 * - 去重、最多 MAX_DRAG_FILES 个；不存在/越界/非文件全部过滤；
 * - 任何异常都不向外抛。
 */
export function validateDragPaths(rawInput: unknown, roots: string[] = getConfiguredRoots()): DragValidationResult {
  const inputs = normalizeInput(rawInput);
  const truncated = inputs.length > MAX_DRAG_FILES;
  const limited = inputs.slice(0, MAX_DRAG_FILES);
  const realRoots: string[] = [];
  for (const r of roots) {
    const nr = normalizeRoot(r);
    if (nr) realRoots.push(nr);
  }
  const seen = new Set<string>();
  const valid: string[] = [];
  const rejected: string[] = [];
  for (const p of limited) {
    const real = realFileOrNull(p);
    if (!real) {
      rejected.push(p);
      continue;
    }
    if (!realRoots.some((root) => isPathInsideRoot(real, root))) {
      rejected.push(p);
      continue;
    }
    const key = comparablePath(real);
    if (seen.has(key)) continue; // 重复路径静默去重
    seen.add(key);
    valid.push(real);
  }
  return { valid, rejected, truncated };
}

function resolveDragIcon(): NativeImage | string {
  const candidates: string[] = [];
  try {
    candidates.push(path.join(app.getAppPath(), 'build', 'icon.png'));
  } catch {
    /* ignore */
  }
  candidates.push(path.join(__dirname, '..', 'build', 'icon.png'));
  if (process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, 'build', 'icon.png'));
    candidates.push(path.join(process.resourcesPath, 'app.asar', 'build', 'icon.png'));
  }
  candidates.push(path.join(path.dirname(process.execPath), 'resources', 'app.asar', 'build', 'icon.png'));
  for (const c of candidates) {
    try {
      if (fs.existsSync(c)) return c; // Electron startDrag 的 icon 支持 NativeImage | string 路径
    } catch {
      /* try next */
    }
  }
  try {
    if (nativeImage) {
      const fallback = nativeImage.createFromDataURL(FALLBACK_ICON_DATA_URL);
      if (!fallback.isEmpty()) return fallback;
    }
  } catch {
    /* ignore */
  }
  return FALLBACK_ICON_DATA_URL;
}

/**
 * 发起原生文件拖拽。
 * Electron 40 的 `webContents.startDrag(item)` 的 Item 已支持 `files?: string[]`
 * （`files` 覆盖 `file`），Windows 端由 Chromium/Electron 走 OLE CF_HDROP，可一次拖出多个文件。
 */
export function startFileDrag(sender: WebContents | null | undefined, rawInput: unknown): DragStartResult {
  try {
    if (!sender || sender.isDestroyed()) {
      return { ok: false, message: '窗口不可用，无法发起拖拽' };
    }
    const { valid: validated, rejected, truncated } = validateDragPaths(rawInput);
    // 库内 .lnk 拖到外部应用时拖真实素材文件，而不是快捷方式本身。
    const valid = validated.map((filePath) => {
      try {
        const target = path.resolve(resolveLocalFileTarget(filePath));
        return fs.statSync(target).isFile() ? target : filePath;
      } catch {
        return filePath;
      }
    });
    if (valid.length === 0) {
      return {
        ok: false,
        message: '没有可拖拽的有效文件（仅允许项目输出目录内真实存在的文件）',
      };
    }
    const icon = resolveDragIcon();
    const item = valid.length === 1
      ? { file: valid[0], icon }
      : { file: valid[0], files: valid, icon };
    sender.startDrag(item);
    const notes: string[] = [`拖动 ${valid.length} 个文件`];
    if (rejected.length > 0) notes.push(`已忽略 ${rejected.length} 个无效路径`);
    if (truncated) notes.push(`最多 ${MAX_DRAG_FILES} 个`);
    return { ok: true, message: notes.join('，') };
  } catch (err) {
    return {
      ok: false,
      message: `发起拖拽失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
