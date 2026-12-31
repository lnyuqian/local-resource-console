import { app } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import { deleteEmbeddedProject, listEmbeddedProjects, seedEmbeddedOverridesFromLegacy, updateEmbeddedProject, type EmbeddedProjectPatch } from './local-projects.cjs';
import { backupBeforeWrite, pushTrashEntry, removeTrashEntry, type TrashEntry } from './safety.cjs';

/**
 * 项目由两部分组成：
 * - embedded：从本地可插拔模块（local-projects/）动态加载的内嵌项目，可由用户在 userData 中覆盖编辑/隐藏；
 * - custom：用户在「项目设置 → ＋」中添加的自定义项目，保存在 userData/project-config.json。
 *
 * 两个显示名称：
 * - shortName：简称，显示在左栏条目上方（大字），如「音效」
 * - name：项目名，显示在左栏条目下方（小字），如「SFX」
 */
export type ProjectSource = 'custom' | 'embedded';

export interface CustomProjectDef {
  id: string;
  shortName: string;
  name: string;
  script: string;
  launchPath: string;
  resourceDir: string;
  hidden: boolean;
  source: ProjectSource;
  moduleId?: string;
  moduleName?: string;
}

/** project-config.json 中实际落盘的字段（source 由加载来源决定，不写进文件） */
interface StoredCustomProjectDef {
  id: string;
  shortName: string;
  name: string;
  script: string;
  launchPath: string;
  resourceDir: string;
  hidden: boolean;
}

interface ProjectConfigStore {
  version: number;
  custom: StoredCustomProjectDef[];
}

const STORE_VERSION = 2;
const LEGACY_CUSTOM_NAME = '自定义';

let storeCache: ProjectConfigStore | null = null;

function configFile(): string {
  return path.join(app.getPath('userData'), 'project-config.json');
}

/** 供数据安全面板做备份回滚：目标文件路径与内存缓存失效。 */
export function projectConfigFilePath(): string {
  return configFile();
}

export function invalidateProjectConfigCache(): void {
  storeCache = null;
}

function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function cleanText(raw: unknown, max = 500): string {
  return typeof raw === 'string' ? raw.trim().slice(0, max) : '';
}

function cleanPath(raw: unknown): string {
  const text = cleanText(raw, 1000).replace(/^["']+|["']+$/g, '').trim();
  if (!text) return '';
  try {
    return path.resolve(text);
  } catch {
    return text;
  }
}

function defaultStore(): ProjectConfigStore {
  return { version: STORE_VERSION, custom: [] };
}

interface NormalizeResult {
  store: ProjectConfigStore;
  /** 旧版结构（含 builtins 字段或旧版项目缺少 shortName）：读入后需要写回新结构 */
  migrated: boolean;
}

function normalizeStore(raw: unknown): NormalizeResult {
  const base = defaultStore();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { store: base, migrated: false };
  const obj = raw as Record<string, unknown>;
  const legacy = obj.version !== STORE_VERSION || hasOwn(obj, 'builtins');
  const usedShort = new Set<string>();
  const usedId = new Set<string>();

  const uniqueShort = (desired: string): string => {
    let candidate = desired;
    let n = 2;
    while (usedShort.has(candidate.toLowerCase())) {
      candidate = `${desired} (${n})`;
      n += 1;
    }
    usedShort.add(candidate.toLowerCase());
    return candidate;
  };

  // 旧版内置项目本身由 local-projects/ 本地模块恢复；这里的旧 builtins 保存过的用户改名、路径与隐藏状态
  // 会在 readStore() 里转入 embedded-projects-overrides.json。自定义项目仍按旧版结构迁移，不丢数据。
  if (Array.isArray(obj.custom)) {
    for (const item of obj.custom) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const o = item as Record<string, unknown>;
      const id = cleanText(o.id, 80);
      if (!id || usedId.has(id)) continue;
      let shortName: string;
      let name: string;
      if (typeof o.shortName === 'string') {
        shortName = cleanText(o.shortName, 60);
        name = cleanText(o.name, 60);
        if (!shortName || !name) {
          const old = shortName || name;
          if (!old) continue;
          shortName = old;
          name = LEGACY_CUSTOM_NAME;
        }
      } else {
        const old = cleanText(o.name, 60);
        if (!old) continue;
        shortName = old;
        name = LEGACY_CUSTOM_NAME;
      }
      usedId.add(id);
      base.custom.push({
        id,
        shortName: uniqueShort(shortName),
        name,
        script: cleanPath(o.script),
        launchPath: cleanPath(o.launchPath),
        resourceDir: cleanPath(o.resourceDir),
        hidden: o.hidden === true,
      });
    }
  }
  return { store: base, migrated: legacy };
}

function readStore(): ProjectConfigStore {
  if (storeCache) return storeCache;
  const file = configFile();
  let raw: unknown = null;
  let existed = false;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    existed = true;
  } catch {
    raw = null;
  }
  const { store, migrated } = normalizeStore(raw);
  storeCache = store;
  if (existed && migrated) {
    // 迁移前先备份旧配置，便于回滚；已有备份不覆盖。
    try {
      const backup = path.join(app.getPath('userData'), 'project-config.v1.bak.json');
      if (!fs.existsSync(backup)) fs.copyFileSync(file, backup);
    } catch {
      /* 备份失败不阻塞迁移 */
    }
    // 旧版内置项目在 project-config.json 中的用户修改先落入本地覆盖层，再由本地模块恢复全部内嵌项目。
    try {
      seedEmbeddedOverridesFromLegacy((raw as Record<string, unknown> | null)?.builtins);
    } catch {
      /* ignore */
    }
    persistStore(store);
  }
  return storeCache;
}

function persistStore(store: ProjectConfigStore): void {
  storeCache = store;
  try {
    const file = configFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    backupBeforeWrite(file, 'project-config');
    fs.writeFileSync(file, JSON.stringify(store, null, 2), 'utf8');
  } catch {
    /* 持久化失败不阻塞当前会话 */
  }
}

function toCustomProject(c: StoredCustomProjectDef): CustomProjectDef {
  return { ...c, source: 'custom' };
}

/** 仅返回用户自定义项目（不包含本地模块加载的内嵌项目）。 */
export function listCustomProjects(): CustomProjectDef[] {
  return readStore().custom.map(toCustomProject);
}

/** 返回全部项目：内嵌项目在前（保持模块中顺序），用户自定义项目在后。 */
export function listAllProjects(): CustomProjectDef[] {
  // 先读自定义项目以触发旧版迁移/内置覆盖层写入，再读内嵌模块，保证首次列表就应用旧版隐藏与改名。
  const custom = listCustomProjects();
  const embedded: CustomProjectDef[] = listEmbeddedProjects().map((p) => ({ ...p }));
  const customIds = new Set(custom.map((c) => c.id));
  return [...embedded.filter((p) => !customIds.has(p.id)), ...custom];
}

/** 仅查找用户自定义项目。 */
export function findCustomProject(id: string): CustomProjectDef | null {
  if (!id) return null;
  const found = readStore().custom.find((c) => c.id === id);
  return found ? toCustomProject(found) : null;
}

/** 查找任意项目（内嵌或自定义）。 */
export function findProject(id: string): CustomProjectDef | null {
  if (!id) return null;
  return listAllProjects().find((p) => p.id === id) ?? null;
}

function shortNameTaken(shortName: string, exceptId = ''): boolean {
  const key = shortName.toLowerCase();
  return listAllProjects().some((p) => p.id !== exceptId && p.shortName.toLowerCase() === key);
}

export function addCustomProject(payload: {
  shortName?: unknown;
  name?: unknown;
  script?: unknown;
  launchPath?: unknown;
  resourceDir?: unknown;
  hidden?: unknown;
}): { ok: boolean; message?: string; project?: CustomProjectDef } {
  const shortName = cleanText(payload?.shortName, 60);
  const name = cleanText(payload?.name, 60);
  if (!shortName) return { ok: false, message: '请填写简称' };
  if (!name) return { ok: false, message: '请填写项目名' };
  const store = readStore();
  if (shortNameTaken(shortName)) {
    return { ok: false, message: `简称已存在：${shortName}` };
  }
  const id = `proj-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const project: StoredCustomProjectDef = {
    id,
    shortName,
    name,
    script: cleanPath(payload?.script),
    launchPath: cleanPath(payload?.launchPath),
    resourceDir: cleanPath(payload?.resourceDir),
    hidden: payload?.hidden === true,
  };
  persistStore({ ...store, custom: [...store.custom, project] });
  return { ok: true, project: toCustomProject(project) };
}

export function updateCustomProject(
  id: unknown,
  patch: { shortName?: unknown; name?: unknown; script?: unknown; launchPath?: unknown; resourceDir?: unknown; hidden?: unknown },
): { ok: boolean; message?: string; project?: CustomProjectDef } {
  const pid = typeof id === 'string' ? id : '';
  const store = readStore();
  const idx = store.custom.findIndex((c) => c.id === pid);
  if (idx < 0) return { ok: false, message: '找不到该项目' };
  const prev = store.custom[idx];
  let shortName = prev.shortName;
  let name = prev.name;
  if (patch && hasOwn(patch, 'shortName')) {
    const clean = cleanText(patch.shortName, 60);
    if (!clean) return { ok: false, message: '请填写简称' };
    if (shortNameTaken(clean, pid)) return { ok: false, message: `简称已存在：${clean}` };
    shortName = clean;
  }
  if (patch && hasOwn(patch, 'name')) {
    const clean = cleanText(patch.name, 60);
    if (!clean) return { ok: false, message: '请填写项目名' };
    name = clean;
  }
  const next: StoredCustomProjectDef = {
    ...prev,
    shortName,
    name,
    script: patch && hasOwn(patch, 'script') ? cleanPath(patch.script) : prev.script,
    launchPath: patch && hasOwn(patch, 'launchPath') ? cleanPath(patch.launchPath) : prev.launchPath,
    resourceDir: patch && hasOwn(patch, 'resourceDir') ? cleanPath(patch.resourceDir) : prev.resourceDir,
    hidden: patch && typeof patch.hidden === 'boolean' ? patch.hidden : prev.hidden,
  };
  const custom = store.custom.slice();
  custom[idx] = next;
  persistStore({ ...store, custom });
  return { ok: true, project: toCustomProject(next) };
}

/** 通用更新入口：内嵌项目写 userData 覆盖层，自定义项目写 project-config.json。 */
export function updateProjectRecord(
  id: unknown,
  patch: { shortName?: unknown; name?: unknown; script?: unknown; launchPath?: unknown; resourceDir?: unknown; hidden?: unknown },
): { ok: boolean; message?: string; project?: CustomProjectDef } {
  const pid = typeof id === 'string' ? id : '';
  if (listEmbeddedProjects().some((p) => p.id === pid)) {
    if (patch && hasOwn(patch, 'shortName')) {
      const clean = cleanText(patch.shortName, 60);
      if (!clean) return { ok: false, message: '请填写简称' };
      if (shortNameTaken(clean, pid)) return { ok: false, message: `简称已存在：${clean}` };
    }
    return updateEmbeddedProject(pid, patch as EmbeddedProjectPatch);
  }
  return updateCustomProject(pid, patch);
}

export function deleteCustomProject(id: unknown): { ok: boolean; message?: string; trashId?: string } {
  const pid = typeof id === 'string' ? id : '';
  if (listEmbeddedProjects().some((p) => p.id === pid)) {
    const res = deleteEmbeddedProject(pid);
    if (!res.ok) return { ok: false, message: res.message };
    return { ok: true };
  }
  const store = readStore();
  const target = store.custom.find((c) => c.id === pid);
  const next = store.custom.filter((c) => c.id !== pid);
  if (!target || next.length === store.custom.length) return { ok: false, message: '找不到该项目' };
  let trashId = '';
  try {
    trashId = pushTrashEntry('project', target.shortName || target.name, target);
  } catch (err) {
    return { ok: false, message: `回收站写入失败，已取消删除：${String(err)}` };
  }
  persistStore({ ...store, custom: next });
  try {
    const saved = JSON.parse(fs.readFileSync(configFile(), 'utf8')) as { custom?: unknown[] };
    if (!Array.isArray(saved.custom) || saved.custom.some((c) => (c as { id?: string })?.id === pid)) {
      removeTrashEntry(trashId);
      return { ok: false, message: '删除项目失败：配置写入未生效' };
    }
  } catch {
    removeTrashEntry(trashId);
    return { ok: false, message: '删除项目失败：配置写入未生效' };
  }
  return { ok: true, trashId };
}

/** 从回收站快照恢复自定义项目（保留原 id；简称被占用或 id 已存在时拒绝恢复并保留回收站条目）。 */
export function restoreProjectFromTrash(entry: TrashEntry): { ok: boolean; message?: string; project?: CustomProjectDef } {
  if (entry.kind !== 'project') return { ok: false, message: '不是项目回收记录' };
  const raw = entry.payload;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, message: '项目回收记录已损坏，无法恢复' };
  const o = raw as Record<string, unknown>;
  const id = cleanText(o.id, 80);
  const shortName = cleanText(o.shortName, 60);
  const name = cleanText(o.name, 60);
  if (!id || !shortName || !name) return { ok: false, message: '项目回收记录已损坏，无法恢复' };
  const store = readStore();
  if (store.custom.some((c) => c.id === id)) {
    return { ok: true, message: '项目已存在，无需恢复' };
  }
  if (shortNameTaken(shortName)) return { ok: false, message: `简称已被占用（${shortName}），无法恢复项目` };
  const project: StoredCustomProjectDef = {
    id,
    shortName,
    name,
    script: cleanPath(o.script),
    launchPath: cleanPath(o.launchPath),
    resourceDir: cleanPath(o.resourceDir),
    hidden: o.hidden === true,
  };
  persistStore({ ...store, custom: [...store.custom, project] });
  try {
    const saved = JSON.parse(fs.readFileSync(configFile(), 'utf8')) as { custom?: Array<{ id?: string }> };
    if (!Array.isArray(saved.custom) || !saved.custom.some((c) => c.id === id)) {
      return { ok: false, message: '恢复项目失败：配置写入未生效' };
    }
  } catch {
    return { ok: false, message: '恢复项目失败：配置写入未生效' };
  }
  return { ok: true, message: `已恢复项目「${shortName}」`, project: toCustomProject(project) };
}

/** 启动覆盖：内嵌项目与自定义项目都走通用启动器；返回 name 用简称做提示文案。 */
export function getLaunchOverride(projectId: string): { name: string; script: string; launchPath: string } | null {
  const project = findProject(typeof projectId === 'string' ? projectId : '');
  if (!project) return null;
  return { name: project.shortName || project.name, script: project.script, launchPath: project.launchPath };
}
