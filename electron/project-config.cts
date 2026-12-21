import { app } from 'electron';
import * as fs from 'fs';
import * as path from 'path';

/**
 * 所有项目都由用户自行添加（应用不再内置任何项目）。
 * 每个项目有两个显示名称：
 * - shortName：简称，显示在左栏条目上方（大字），如「音效」
 * - name：项目名，显示在左栏条目下方（小字），如「SFX」
 */
export interface CustomProjectDef {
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
  custom: CustomProjectDef[];
}

const STORE_VERSION = 2;

const LEGACY_CUSTOM_NAME = '自定义';

let storeCache: ProjectConfigStore | null = null;

function configFile(): string {
  return path.join(app.getPath('userData'), 'project-config.json');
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
  const legacy = obj.version !== STORE_VERSION || Object.prototype.hasOwnProperty.call(obj, 'builtins');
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

  // 旧版内置项目（obj.builtins）全部丢弃，包括里面填写过的启动路径 / 脚本 / 资源目录，不再迁移。
  // 只保留用户自己添加过的项目：新版直接读取简称 + 项目名；旧版只有一个名称 → 简称沿用原名，下方小字记为「自定义」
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
          // 新版条目两个名称都必填；缺少时按旧版结构兜底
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
    // 迁移前先备份旧配置，便于回滚；已有备份不覆盖
    try {
      const backup = path.join(app.getPath('userData'), 'project-config.v1.bak.json');
      if (!fs.existsSync(backup)) fs.copyFileSync(file, backup);
    } catch {
      /* 备份失败不阻塞迁移 */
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
    fs.writeFileSync(file, JSON.stringify(store, null, 2), 'utf8');
  } catch {
    /* 持久化失败不阻塞当前会话 */
  }
}

export function listCustomProjects(): CustomProjectDef[] {
  return readStore().custom.map((c) => ({ ...c }));
}

export function findCustomProject(id: string): CustomProjectDef | null {
  if (!id) return null;
  const found = readStore().custom.find((c) => c.id === id);
  return found ? { ...found } : null;
}

function shortNameTaken(store: ProjectConfigStore, shortName: string, exceptIndex = -1): boolean {
  const key = shortName.toLowerCase();
  return store.custom.some((c, i) => i !== exceptIndex && c.shortName.toLowerCase() === key);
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
  if (shortNameTaken(store, shortName)) {
    return { ok: false, message: `简称已存在：${shortName}` };
  }
  const id = `proj-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const project: CustomProjectDef = {
    id,
    shortName,
    name,
    script: cleanPath(payload?.script),
    launchPath: cleanPath(payload?.launchPath),
    resourceDir: cleanPath(payload?.resourceDir),
    hidden: (payload as { hidden?: unknown } | undefined)?.hidden === true,
  };
  persistStore({ ...store, custom: [...store.custom, project] });
  return { ok: true, project: { ...project } };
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
  if (patch && Object.prototype.hasOwnProperty.call(patch, 'shortName')) {
    const clean = cleanText(patch.shortName, 60);
    if (!clean) return { ok: false, message: '请填写简称' };
    if (shortNameTaken(store, clean, idx)) {
      return { ok: false, message: `简称已存在：${clean}` };
    }
    shortName = clean;
  }
  if (patch && Object.prototype.hasOwnProperty.call(patch, 'name')) {
    const clean = cleanText(patch.name, 60);
    if (!clean) return { ok: false, message: '请填写项目名' };
    name = clean;
  }
  const next: CustomProjectDef = {
    ...prev,
    shortName,
    name,
    script: patch && Object.prototype.hasOwnProperty.call(patch, 'script') ? cleanPath(patch.script) : prev.script,
    launchPath: patch && Object.prototype.hasOwnProperty.call(patch, 'launchPath') ? cleanPath(patch.launchPath) : prev.launchPath,
    resourceDir: patch && Object.prototype.hasOwnProperty.call(patch, 'resourceDir') ? cleanPath(patch.resourceDir) : prev.resourceDir,
    hidden: patch && typeof patch.hidden === 'boolean' ? patch.hidden : prev.hidden,
  };
  const custom = store.custom.slice();
  custom[idx] = next;
  persistStore({ ...store, custom });
  return { ok: true, project: { ...next } };
}

export function deleteCustomProject(id: unknown): { ok: boolean; message?: string } {
  const pid = typeof id === 'string' ? id : '';
  const store = readStore();
  const next = store.custom.filter((c) => c.id !== pid);
  if (next.length === store.custom.length) return { ok: false, message: '找不到该项目' };
  persistStore({ ...store, custom: next });
  return { ok: true };
}

/** 启动覆盖：只认用户自己添加的项目；返回 name 用简称做提示文案 */
export function getLaunchOverride(projectId: string): { name: string; script: string; launchPath: string } | null {
  const custom = findCustomProject(typeof projectId === 'string' ? projectId : '');
  if (!custom) return null;
  return { name: custom.shortName || custom.name, script: custom.script, launchPath: custom.launchPath };
}
