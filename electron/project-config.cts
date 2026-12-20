import { app } from 'electron';
import * as fs from 'fs';
import * as path from 'path';

export interface BuiltinProjectMeta {
  name: string;
  launchPath: string;
  script: string;
  hidden: boolean;
}

export interface CustomProjectDef {
  id: string;
  name: string;
  script: string;
  launchPath: string;
  resourceDir: string;
  hidden: boolean;
}

interface ProjectConfigStore {
  version: number;
  builtins: Record<string, BuiltinProjectMeta>;
  custom: CustomProjectDef[];
}

const STORE_VERSION = 1;

const DEFAULT_BUILTINS: Record<string, BuiltinProjectMeta> = {
  'comfy-img': { name: '生图', launchPath: '', script: '', hidden: false },
  'comfy-h3': { name: '视频', launchPath: '', script: '', hidden: false },
  ace: { name: '音乐', launchPath: '', script: '', hidden: false },
  voxcpm: { name: '音色', launchPath: '', script: '', hidden: false },
  sa3: { name: 'BGM', launchPath: '', script: '', hidden: false },
  tango: { name: '音效', launchPath: '', script: '', hidden: false },
  llama: { name: '模型', launchPath: '', script: '', hidden: false },
  docker: { name: 'Docker', launchPath: '', script: '', hidden: false },
  n8n: { name: 'N8N', launchPath: '', script: '', hidden: false },
};

export const BUILTIN_PROJECT_IDS = Object.keys(DEFAULT_BUILTINS);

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
  const builtins: Record<string, BuiltinProjectMeta> = {};
  for (const id of BUILTIN_PROJECT_IDS) builtins[id] = { ...DEFAULT_BUILTINS[id] };
  return { version: STORE_VERSION, builtins, custom: [] };
}

function normalizeStore(raw: unknown): ProjectConfigStore {
  const base = defaultStore();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  const obj = raw as Record<string, unknown>;
  if (obj.builtins && typeof obj.builtins === 'object' && !Array.isArray(obj.builtins)) {
    for (const id of BUILTIN_PROJECT_IDS) {
      const item = (obj.builtins as Record<string, unknown>)[id];
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const o = item as Record<string, unknown>;
      const def = base.builtins[id];
      const name = cleanText(o.name, 60);
      base.builtins[id] = {
        name: name || def.name,
        launchPath: cleanPath(o.launchPath),
        script: cleanPath(o.script),
        hidden: o.hidden === true,
      };
    }
  }
  if (Array.isArray(obj.custom)) {
    for (const item of obj.custom) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const o = item as Record<string, unknown>;
      const id = cleanText(o.id, 80);
      const name = cleanText(o.name, 60);
      if (!id || !name || base.custom.some((c) => c.id === id)) continue;
      base.custom.push({
        id,
        name,
        script: cleanPath(o.script),
        launchPath: cleanPath(o.launchPath),
        resourceDir: cleanPath(o.resourceDir),
        hidden: o.hidden === true,
      });
    }
  }
  return base;
}

function readStore(): ProjectConfigStore {
  if (storeCache) return storeCache;
  try {
    const raw = fs.readFileSync(configFile(), 'utf8');
    storeCache = normalizeStore(JSON.parse(raw));
  } catch {
    storeCache = defaultStore();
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

export function getBuiltinMetas(): Record<string, BuiltinProjectMeta> {
  const store = readStore();
  const out: Record<string, BuiltinProjectMeta> = {};
  for (const id of BUILTIN_PROJECT_IDS) out[id] = { ...store.builtins[id] };
  return out;
}

export function getBuiltinMeta(id: string): BuiltinProjectMeta | null {
  if (!Object.prototype.hasOwnProperty.call(DEFAULT_BUILTINS, id)) return null;
  return { ...readStore().builtins[id] };
}

export function updateBuiltinMeta(
  id: unknown,
  patch: { name?: unknown; launchPath?: unknown; script?: unknown; hidden?: unknown },
): { ok: boolean; message?: string; meta?: BuiltinProjectMeta } {
  const pid = typeof id === 'string' ? id : '';
  if (!Object.prototype.hasOwnProperty.call(DEFAULT_BUILTINS, pid)) return { ok: false, message: '未知内置项目' };
  const store = readStore();
  const prev = store.builtins[pid];
  let name = prev.name;
  if (patch && Object.prototype.hasOwnProperty.call(patch, 'name')) {
    const clean = cleanText(patch.name, 60);
    if (!clean) return { ok: false, message: '项目名称不能为空' };
    name = clean;
  }
  const next: BuiltinProjectMeta = {
    name,
    launchPath: patch && Object.prototype.hasOwnProperty.call(patch, 'launchPath') ? cleanPath(patch.launchPath) : prev.launchPath,
    script: patch && Object.prototype.hasOwnProperty.call(patch, 'script') ? cleanPath(patch.script) : prev.script,
    hidden: patch && typeof patch.hidden === 'boolean' ? patch.hidden : prev.hidden,
  };
  const nextStore: ProjectConfigStore = {
    ...store,
    builtins: { ...store.builtins, [pid]: next },
  };
  persistStore(nextStore);
  return { ok: true, meta: { ...next } };
}

export function listCustomProjects(): CustomProjectDef[] {
  return readStore().custom.map((c) => ({ ...c }));
}

export function findCustomProject(id: string): CustomProjectDef | null {
  if (!id) return null;
  const found = readStore().custom.find((c) => c.id === id);
  return found ? { ...found } : null;
}

export function addCustomProject(payload: {
  name?: unknown;
  script?: unknown;
  launchPath?: unknown;
  resourceDir?: unknown;
  hidden?: unknown;
}): { ok: boolean; message?: string; project?: CustomProjectDef } {
  const name = cleanText(payload?.name, 60);
  if (!name) return { ok: false, message: '请填写项目名称' };
  const store = readStore();
  if (store.custom.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
    return { ok: false, message: `项目名称已存在：${name}` };
  }
  const id = `proj-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const project: CustomProjectDef = {
    id,
    name,
    script: cleanPath(payload?.script),
    launchPath: cleanPath(payload?.launchPath),
    resourceDir: cleanPath(payload?.resourceDir),
    hidden: payload?.hidden === true,
  };
  persistStore({ ...store, custom: [...store.custom, project] });
  return { ok: true, project: { ...project } };
}

export function updateCustomProject(
  id: unknown,
  patch: { name?: unknown; script?: unknown; launchPath?: unknown; resourceDir?: unknown; hidden?: unknown },
): { ok: boolean; message?: string; project?: CustomProjectDef } {
  const pid = typeof id === 'string' ? id : '';
  const store = readStore();
  const idx = store.custom.findIndex((c) => c.id === pid);
  if (idx < 0) return { ok: false, message: '找不到该自定义项目' };
  const prev = store.custom[idx];
  let name = prev.name;
  if (patch && Object.prototype.hasOwnProperty.call(patch, 'name')) {
    const clean = cleanText(patch.name, 60);
    if (!clean) return { ok: false, message: '项目名称不能为空' };
    if (store.custom.some((c, i) => i !== idx && c.name.toLowerCase() === clean.toLowerCase())) {
      return { ok: false, message: `项目名称已存在：${clean}` };
    }
    name = clean;
  }
  const next: CustomProjectDef = {
    ...prev,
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
  if (next.length === store.custom.length) return { ok: false, message: '找不到该自定义项目' };
  persistStore({ ...store, custom: next });
  return { ok: true };
}

/** 启动覆盖：自定义项目一律用它；内置项目只在用户填了启动脚本时启用通用启动器 */
export function getLaunchOverride(projectId: string): { name: string; script: string; launchPath: string } | null {
  const pid = typeof projectId === 'string' ? projectId : '';
  if (!pid) return null;
  const custom = findCustomProject(pid);
  if (custom) return { name: custom.name, script: custom.script, launchPath: custom.launchPath };
  const builtin = getBuiltinMeta(pid);
  if (builtin && builtin.script) return { name: builtin.name, script: builtin.script, launchPath: builtin.launchPath };
  return null;
}
