import { app, dialog } from 'electron';
import * as fs from 'fs';
import * as path from 'path';

/**
 * 项目右侧可添加的标签面板（提示词 / LoRA）。
 * 内容保存在软件安装目录内：project-prompts.json；预览图复制到 prompt-previews/<projectId>/。
 * 开发模式（未打包）保存在仓库根目录；可用 LRC_PANEL_DATA_DIR 指向其它目录（测试/便携场景）。
 * 不改动 project-config.json 与 local-projects 模块定义。
 */

export type ProjectPanelKind = 'prompt' | 'lora';

export interface PromptItem {
  id: string;
  title: string;
  content: string;
  previewEnabled: boolean;
  previewPath: string;
}

export interface LoraItem {
  id: string;
  name: string;
  triggerWord: string;
  hidden: boolean;
  previewPath: string;
}

export interface ProjectPanelsState {
  tabs: ProjectPanelKind[];
  prompts: PromptItem[];
  loras: LoraItem[];
}

interface PanelStore {
  version: 1;
  projects: Record<string, ProjectPanelsState>;
}

const EMPTY_STATE = (): ProjectPanelsState => ({ tabs: [], prompts: [], loras: [] });

/** 内容保存目录：打包后是安装目录（exe 所在目录），开发模式是项目根目录。 */
export function panelDataRoot(): string {
  const explicit = (process.env.LRC_PANEL_DATA_DIR || '').trim();
  if (explicit) return path.resolve(explicit);
  if (app.isPackaged) return path.dirname(app.getPath('exe'));
  return app.getAppPath();
}

export function panelPreviewsRoot(): string {
  return path.join(panelDataRoot(), 'prompt-previews');
}

export function projectPromptsFile(): string {
  return path.join(panelDataRoot(), 'project-prompts.json');
}

function cleanId(raw: unknown, max = 100): string {
  const text = typeof raw === 'string' ? raw.trim() : '';
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(text) ? text.slice(0, max) : '';
}

function isInside(child: string, parent: string): boolean {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function normalizePanels(raw: unknown): ProjectPanelsState {
  const out = EMPTY_STATE();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const obj = raw as Record<string, unknown>;
  if (Array.isArray(obj.tabs)) {
    for (const kind of obj.tabs) {
      if ((kind === 'prompt' || kind === 'lora') && !out.tabs.includes(kind)) out.tabs.push(kind);
    }
  }
  if (Array.isArray(obj.prompts)) {
    const seen = new Set<string>();
    for (const item of obj.prompts) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const p = item as Record<string, unknown>;
      const id = cleanId(p.id, 80);
      if (!id || seen.has(id)) continue;
      let previewPath = typeof p.previewPath === 'string' ? p.previewPath.trim() : '';
      if (previewPath && !isInside(previewPath, panelPreviewsRoot())) previewPath = '';
      out.prompts.push({
        id,
        title: typeof p.title === 'string' ? p.title.slice(0, 500) : '',
        content: typeof p.content === 'string' ? p.content.slice(0, 50000) : '',
        previewEnabled: p.previewEnabled !== false,
        previewPath,
      });
      seen.add(id);
    }
  }
  if (Array.isArray(obj.loras)) {
    const seenLora = new Set<string>();
    for (const item of obj.loras) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const l = item as Record<string, unknown>;
      const id = cleanId(l.id, 80);
      if (!id || seenLora.has(id)) continue;
      let previewPath = typeof l.previewPath === 'string' ? l.previewPath.trim() : '';
      if (previewPath && !isInside(previewPath, panelPreviewsRoot())) previewPath = '';
      out.loras.push({
        id,
        name: typeof l.name === 'string' ? l.name.slice(0, 200) : '',
        triggerWord: typeof l.triggerWord === 'string' ? l.triggerWord.slice(0, 200) : '',
        hidden: l.hidden === true,
        previewPath,
      });
      seenLora.add(id);
    }
  }
  // 有提示词数据但标签缺失时自动补上提示词标签。
  if (out.prompts.length > 0 && !out.tabs.includes('prompt')) out.tabs.unshift('prompt');
  if (out.loras.length > 0 && !out.tabs.includes('lora')) out.tabs.push('lora');
  return out;
}

function readStore(): PanelStore {
  try {
    const parsed = JSON.parse(fs.readFileSync(projectPromptsFile(), 'utf8')) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { version: 1, projects: {} };
    const projects: Record<string, ProjectPanelsState> = {};
    if (parsed.projects && typeof parsed.projects === 'object' && !Array.isArray(parsed.projects)) {
      for (const [pid, value] of Object.entries(parsed.projects as Record<string, unknown>)) {
        const id = cleanId(pid);
        if (id) projects[id] = normalizePanels(value);
      }
    }
    return { version: 1, projects };
  } catch {
    return { version: 1, projects: {} };
  }
}

function writeStore(store: PanelStore): void {
  const file = projectPromptsFile();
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

export function getProjectPanels(projectId: unknown): { ok: boolean; message?: string; panels?: ProjectPanelsState } {
  const pid = cleanId(projectId);
  if (!pid) return { ok: false, message: '项目 id 无效' };
  const panels = readStore().projects[pid] || EMPTY_STATE();
  return { ok: true, panels };
}

export function saveProjectPanels(
  projectId: unknown,
  payload: unknown,
): { ok: boolean; message?: string; panels?: ProjectPanelsState } {
  const pid = cleanId(projectId);
  if (!pid) return { ok: false, message: '项目 id 无效' };
  const panels = normalizePanels(payload);
  try {
    const store = readStore();
    if (panels.tabs.length === 0 && panels.prompts.length === 0 && panels.loras.length === 0) delete store.projects[pid];
    else store.projects[pid] = panels;
    writeStore(store);
  } catch (err) {
    return { ok: false, message: `保存提示词面板失败：${String(err).slice(0, 160)}` };
  }
  return { ok: true, panels };
}

function copyPreviewSource(
  projectId: unknown,
  itemId: unknown,
  sourcePath: unknown,
): { ok: boolean; message?: string; previewPath?: string; previewUrl?: string } {
  const pid = cleanId(projectId);
  const prid = cleanId(itemId, 80);
  if (!pid || !prid) return { ok: false, message: '项目或条目 id 无效' };
  const source = typeof sourcePath === 'string' ? sourcePath.trim().replace(/^["']+|["']+$/g, '').trim() : '';
  if (!source) return { ok: false, message: '请提供预览图路径' };
  const ext = path.extname(source).toLowerCase();
  if (!['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp'].includes(ext)) {
    return { ok: false, message: '仅支持 png / jpg / jpeg / webp / gif / bmp 图片' };
  }
  try {
    const absSource = path.resolve(source);
    const stat = fs.statSync(absSource);
    if (!stat.isFile()) return { ok: false, message: '所选路径不是文件' };
    const destDir = path.join(panelPreviewsRoot(), pid);
    fs.mkdirSync(destDir, { recursive: true });
    const dest = path.join(destDir, `${prid}-${Date.now()}${ext}`);
    fs.copyFileSync(absSource, dest);
    return { ok: true, previewPath: dest, previewUrl: `lrc-media://local/?p=${encodeURIComponent(dest)}` };
  } catch (err) {
    return { ok: false, message: `导入预览图失败：${String(err).slice(0, 160)}` };
  }
}

async function pickPreview(projectId: unknown, itemId: unknown, title: string): Promise<{ ok: boolean; canceled?: boolean; message?: string; previewPath?: string; previewUrl?: string }> {
  const pid = cleanId(projectId);
  const prid = cleanId(itemId, 80);
  if (!pid || !prid) return { ok: false, message: '项目或条目 id 无效' };
  try {
    const result = await dialog.showOpenDialog({
      title,
      properties: ['openFile'],
      filters: [{ name: '图片文件', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] }],
    });
    if (result.canceled || !result.filePaths.length) return { ok: false, canceled: true };
    const copied = copyPreviewSource(pid, prid, result.filePaths[0]);
    if (!copied.ok) return { ok: false, message: copied.message };
    return { ok: true, previewPath: copied.previewPath, previewUrl: copied.previewUrl };
  } catch (err) {
    return { ok: false, message: `选择预览图失败：${String(err).slice(0, 160)}` };
  }
}

/** 从本地路径直接导入预览图（CLI/MCP 使用，不弹窗），复制到安装目录 prompt-previews/<projectId>/。 */
export function importPreviewFromPath(
  projectId: unknown,
  itemId: unknown,
  sourcePath: unknown,
): { ok: boolean; message?: string; previewPath?: string; previewUrl?: string } {
  return copyPreviewSource(projectId, itemId, sourcePath);
}

/** 选择本地图片并复制到安装目录 prompt-previews/<projectId>/，返回可用的本地媒体路径。 */
export function pickPromptPreview(
  projectId: unknown,
  promptId: unknown,
): Promise<{ ok: boolean; canceled?: boolean; message?: string; previewPath?: string; previewUrl?: string }> {
  return pickPreview(projectId, promptId, '选择提示词预览图');
}

export function pickLoraPreview(
  projectId: unknown,
  loraId: unknown,
): Promise<{ ok: boolean; canceled?: boolean; message?: string; previewPath?: string; previewUrl?: string }> {
  return pickPreview(projectId, loraId, '选择 LoRA 预览图');
}
