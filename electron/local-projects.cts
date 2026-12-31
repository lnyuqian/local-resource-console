import { app } from 'electron';
import * as fs from 'fs';
import * as path from 'path';

/**
 * 本地可插拔项目模块。
 *
 * 模块目录默认位于仓库/打包资源下的 local-projects/，每个子目录放一个 module.json。
 * 这些模块是本机私有配置：不提交、不推送；打包时由 electron-builder 带入 extraResources。
 * 用户在界面中的修改（含隐藏开关）写入 userData/embedded-projects-overrides.json，
 * 不回写模块定义文件，因此模块可独立升级/替换。
 */

export type EmbeddedProjectSource = 'embedded';

export interface EmbeddedProjectRecord {
  id: string;
  shortName: string;
  name: string;
  script: string;
  launchPath: string;
  resourceDir: string;
  hidden: boolean;
  source: EmbeddedProjectSource;
  moduleId: string;
  moduleName: string;
}

export interface EmbeddedProjectPatch {
  shortName?: unknown;
  name?: unknown;
  script?: unknown;
  launchPath?: unknown;
  resourceDir?: unknown;
  hidden?: unknown;
}

interface EmbeddedOverride {
  shortName?: string;
  name?: string;
  script?: string;
  launchPath?: string;
  resourceDir?: string;
  hidden?: boolean;
  /** 用户在界面中删除该内嵌项目后的墓碑：即使升级时模块文件被覆盖，也不会再出现。 */
  deleted?: boolean;
}

interface EmbeddedOverrideStore {
  version: 1;
  overrides: Record<string, EmbeddedOverride>;
}

function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function cleanText(raw: unknown, max = 500): string {
  return typeof raw === 'string' ? raw.trim().slice(0, max) : '';
}

function cleanPath(raw: unknown, baseDir?: string): string {
  const text = cleanText(raw, 1000).replace(/^["']+|["']+$/g, '').trim();
  if (!text) return '';
  try {
    return baseDir && !path.isAbsolute(text) ? path.resolve(baseDir, text) : path.resolve(text);
  } catch {
    return text;
  }
}

function validId(raw: unknown): string {
  const id = cleanText(raw, 80);
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(id) ? id : '';
}

export function embeddedOverridesFile(): string {
  return path.join(app.getPath('userData'), 'embedded-projects-overrides.json');
}

function normalizeOverride(raw: unknown): EmbeddedOverride {
  const out: EmbeddedOverride = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const obj = raw as Record<string, unknown>;
  for (const key of ['shortName', 'name'] as const) {
    if (hasOwn(obj, key) && typeof obj[key] === 'string' && obj[key].trim()) {
      out[key] = cleanText(obj[key], 60);
    }
  }
  for (const key of ['script', 'launchPath', 'resourceDir'] as const) {
    if (hasOwn(obj, key) && typeof obj[key] === 'string') out[key] = cleanPath(obj[key]);
  }
  if (hasOwn(obj, 'hidden') && typeof obj.hidden === 'boolean') out.hidden = obj.hidden;
  if (hasOwn(obj, 'deleted') && obj.deleted === true) out.deleted = true;
  return out;
}

function readOverrideStore(): EmbeddedOverrideStore {
  try {
    const raw: unknown = JSON.parse(fs.readFileSync(embeddedOverridesFile(), 'utf8'));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { version: 1, overrides: {} };
    const parsed = raw as Record<string, unknown>;
    const overrides: Record<string, EmbeddedOverride> = {};
    if (parsed.overrides && typeof parsed.overrides === 'object' && !Array.isArray(parsed.overrides)) {
      for (const [id, value] of Object.entries(parsed.overrides as Record<string, unknown>)) {
        const clean = normalizeOverride(value);
        if (Object.keys(clean).length > 0) overrides[id] = clean;
      }
    }
    return { version: 1, overrides };
  } catch {
    return { version: 1, overrides: {} };
  }
}

function writeOverrideStore(store: EmbeddedOverrideStore): void {
  const file = embeddedOverridesFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
  try {
    fs.renameSync(tmp, file);
  } catch {
    fs.copyFileSync(tmp, file);
    try { fs.unlinkSync(tmp); } catch { /* ignore */ }
  }
}

/**
 * 本地项目模块目录：
 * - LRC_LOCAL_PROJECTS_DIR 可显式指定（测试/便携场景）；
 * - 打包后优先读 resources/local-projects（electron-builder extraResources 带入）；
 * - 开发模式读仓库根目录 local-projects/。
 */
export function localProjectsDir(): string {
  const explicit = (process.env.LRC_LOCAL_PROJECTS_DIR || '').trim();
  if (explicit) return path.resolve(explicit);
  const candidates: string[] = [];
  if (app.isPackaged && process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, 'local-projects'));
  }
  try {
    candidates.push(path.join(app.getAppPath(), 'local-projects'));
  } catch {
    /* ignore */
  }
  try {
    candidates.push(path.resolve(__dirname, '..', 'local-projects'));
  } catch {
    /* ignore */
  }
  for (const candidate of candidates) {
    try {
      if (fs.statSync(candidate).isDirectory()) return candidate;
    } catch {
      /* try next */
    }
  }
  return candidates[0] || path.resolve(__dirname, '..', 'local-projects');
}

/**
 * 动态读取本地模块。没有目录/没有模块时返回空数组；不把定义写进核心源码或仓库。
 * 每个模块目录结构：<root>/<module-dir>/module.json
 * module.json: { id?, name?, enabled?, projects: [{ id, shortName, name, script?, launchPath?, resourceDir?, hidden? }] }
 */
export function listEmbeddedProjects(): EmbeddedProjectRecord[] {
  const root = localProjectsDir();
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const overrides = readOverrideStore().overrides;
  const out: EmbeddedProjectRecord[] = [];
  const seen = new Set<string>();
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const moduleFile = path.join(root, entry.name, 'module.json');
    let manifest: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(moduleFile, 'utf8').replace(/^\uFEFF/, ''));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      manifest = parsed as Record<string, unknown>;
    } catch {
      continue;
    }
    if (manifest.enabled === false) continue;
    const moduleId = validId(manifest.id) || validId(entry.name);
    if (!moduleId) continue;
    const moduleName = cleanText(manifest.name, 80) || moduleId;
    const projectsRaw = manifest.projects;
    if (!Array.isArray(projectsRaw)) continue;
    const baseDir = path.dirname(moduleFile);
    for (const item of projectsRaw) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const p = item as Record<string, unknown>;
      if (p.enabled === false) continue;
      const id = validId(p.id);
      if (!id || seen.has(id)) continue;
      const shortName = cleanText(p.shortName, 60);
      const name = cleanText(p.name, 60);
      if (!shortName || !name) continue;
      const project: EmbeddedProjectRecord = {
        id,
        shortName,
        name,
        script: cleanPath(p.script, baseDir),
        launchPath: cleanPath(p.launchPath, baseDir),
        resourceDir: cleanPath(p.resourceDir, baseDir),
        hidden: p.hidden === true,
        source: 'embedded',
        moduleId,
        moduleName,
      };
      const ov = overrides[id];
      if (ov) {
        if (ov.deleted === true) continue;
        if (ov.shortName) project.shortName = ov.shortName;
        if (ov.name) project.name = ov.name;
        if (typeof ov.script === 'string') project.script = ov.script;
        if (typeof ov.launchPath === 'string') project.launchPath = ov.launchPath;
        if (typeof ov.resourceDir === 'string') project.resourceDir = ov.resourceDir;
        if (typeof ov.hidden === 'boolean') project.hidden = ov.hidden;
      }
      seen.add(id);
      out.push(project);
    }
  }
  return out;
}

export function updateEmbeddedProject(
  id: string,
  patch: EmbeddedProjectPatch,
): { ok: boolean; message?: string; project?: EmbeddedProjectRecord } {
  const prev = listEmbeddedProjects().find((p) => p.id === id);
  if (!prev) return { ok: false, message: '找不到该内嵌项目' };
  const store = readOverrideStore();
  const next: EmbeddedOverride = { ...(store.overrides[id] || {}) };
  if (patch && hasOwn(patch, 'shortName')) {
    const shortName = cleanText(patch.shortName, 60);
    if (!shortName) return { ok: false, message: '请填写简称' };
    next.shortName = shortName;
  }
  if (patch && hasOwn(patch, 'name')) {
    const name = cleanText(patch.name, 60);
    if (!name) return { ok: false, message: '请填写项目名' };
    next.name = name;
  }
  for (const key of ['script', 'launchPath', 'resourceDir'] as const) {
    if (patch && hasOwn(patch, key)) {
      if (typeof patch[key] !== 'string') return { ok: false, message: `${key} 必须为字符串` };
      next[key] = cleanPath(patch[key]);
    }
  }
  if (patch && hasOwn(patch, 'hidden')) {
    if (typeof patch.hidden !== 'boolean') return { ok: false, message: 'hidden 必须为布尔值' };
    next.hidden = patch.hidden;
  }
  try {
    store.overrides[id] = next;
    writeOverrideStore(store);
  } catch (err) {
    return { ok: false, message: `保存内嵌项目设置失败：${String(err).slice(0, 160)}` };
  }
  return { ok: true, project: listEmbeddedProjects().find((p) => p.id === id) };
}

/**
 * 删除本地模块中的内嵌项目：从 module.json 的 projects 中移除该项目，并在覆盖层记 deleted 墓碑。
 * 不写回收站、不提供二次确认；删除后该项目不再出现在项目列表。
 */
export function deleteEmbeddedProject(id: string): { ok: boolean; message?: string } {
  const pid = validId(id);
  if (!pid) return { ok: false, message: '找不到该内嵌项目' };
  const root = localProjectsDir();
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return { ok: false, message: '找不到本地项目模块目录' };
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const moduleFile = path.join(root, entry.name, 'module.json');
    let manifest: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(moduleFile, 'utf8').replace(/^\uFEFF/, ''));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      manifest = parsed as Record<string, unknown>;
    } catch {
      continue;
    }
    if (manifest.enabled === false) continue;
    const projectsRaw = manifest.projects;
    if (!Array.isArray(projectsRaw)) continue;
    const idx = projectsRaw.findIndex((item) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
      return validId((item as Record<string, unknown>).id) === pid;
    });
    if (idx < 0) continue;
    const nextManifest = { ...manifest, projects: projectsRaw.filter((_, i) => i !== idx) };
    try {
      fs.mkdirSync(path.dirname(moduleFile), { recursive: true });
      const tmp = `${moduleFile}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmp, `${JSON.stringify(nextManifest, null, 2)}\n`, 'utf8');
      try {
        fs.renameSync(tmp, moduleFile);
      } catch {
        fs.copyFileSync(tmp, moduleFile);
        try { fs.unlinkSync(tmp); } catch { /* ignore */ }
      }
    } catch (err) {
      return { ok: false, message: `删除内嵌项目失败：${String(err).slice(0, 160)}` };
    }
    try {
      const store = readOverrideStore();
      const prev = store.overrides[pid] || {};
      store.overrides[pid] = { ...prev, deleted: true };
      writeOverrideStore(store);
    } catch (err) {
      return { ok: false, message: `删除内嵌项目失败：${String(err).slice(0, 160)}` };
    }
    if (listEmbeddedProjects().some((p) => p.id === pid)) {
      return { ok: false, message: '删除内嵌项目失败：写入未生效' };
    }
    return { ok: true };
  }
  return { ok: false, message: '找不到该内嵌项目' };
}

/**
 * 从旧版 project-config.json 的 builtins 读取用户曾经保存的名称、路径与隐藏状态，
 * 首次迁移时写入本地覆盖层，避免旧版内嵌项目设置在新版中丢失。
 * 只在覆盖层文件尚不存在时执行，绝不覆盖用户之后的新修改。
 */
export function seedEmbeddedOverridesFromLegacy(rawBuiltins: unknown): void {
  try {
    if (fs.existsSync(embeddedOverridesFile())) return;
    if (!rawBuiltins || typeof rawBuiltins !== 'object' || Array.isArray(rawBuiltins)) return;
    const builtins = rawBuiltins as Record<string, unknown>;
    const modules = listEmbeddedProjects();
    if (modules.length === 0) return;
    const overrides: Record<string, EmbeddedOverride> = {};
    for (const project of modules) {
      const item = builtins[project.id];
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const raw = item as Record<string, unknown>;
      const ov: EmbeddedOverride = {};
      if (typeof raw.name === 'string' && raw.name.trim()) ov.shortName = cleanText(raw.name, 60);
      if (hasOwn(raw, 'launchPath') && typeof raw.launchPath === 'string') ov.launchPath = cleanPath(raw.launchPath);
      if (hasOwn(raw, 'script') && typeof raw.script === 'string') ov.script = cleanPath(raw.script);
      if (hasOwn(raw, 'hidden') && typeof raw.hidden === 'boolean') ov.hidden = raw.hidden;
      if (Object.keys(ov).length > 0) overrides[project.id] = ov;
    }
    if (Object.keys(overrides).length > 0) writeOverrideStore({ version: 1, overrides });
  } catch {
    /* 迁移读取旧配置失败不应阻塞应用启动 */
  }
}
