import { app, BrowserWindow, Menu, clipboard, ipcMain, protocol } from 'electron';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  addCustomResource,
  addProjectSettings,
  deleteProjectSettings,
  getFileThumbnail,
  getConfiguredRoots,
  getProjectConfigView,
  handleMediaRequest,
  listCustomResources,
  listFolderAssets,
  listFolderContents,
  listProjectAssets,
  openAssetPath,
  readTextFile,
  saveTextFile,
  setProjectPath,
  updateProjectSettings,
  updateCustomResource,
} from './assets.cjs';
import { probeProject, supervisorAction } from './supervisor.cjs';
import { rescanWorkflows } from './workflows.cjs';
import { embedPause, embedRetag, embedStart, embedStatus, embedTags, ensureTagDefs, getEmbedSettings, isEmbedWorkerActive, normalizeTagDefs, restoreTagDefFromTrash, saveEmbedSettings, tagDefsFile, tagDeleteDef, tagSaveDef } from './embed.cjs';
import { getIndexWatchState, startIndexWatch, stopIndexWatch } from './index-watch.cjs';
import { runEmbedHealthCheck } from './embed-health.cjs';
import { startFileDrag } from './drag.cjs';
import { agentSearchSemantic, agentSearchTags, buildAgentConfigView, saveAgentConfigPatch, startAgentBridge, stopAgentBridge } from './agent.cjs';
import { collectionsFilePath, createCollectionFromSelection, createRuleCollection, deleteCollection, evaluateRuleCollection, listCollectionSummaries, readCollectionsFile, restoreCollectionFromTrash, setWorkspaceSelection } from './workspace.cjs';
import { getRelayConfigView, openPathsDefault, openPathsWithTool, relayToolsFile, restoreRelayToolFromTrash, revealPaths, saveRelayTools } from './relay.cjs';
import { semanticWorkerStatus, stopSemanticWorker } from './semantic.cjs';
import { invalidateProjectConfigCache, projectConfigFilePath, restoreProjectFromTrash } from './project-config.cjs';
import { backupBeforeWrite, getTrashEntry, listBackupVersions, listTrashEntries, readBackupText, removeTrashEntry } from './safety.cjs';
import { computeIndexTrust } from './index-trust.cjs';
import { setViewState } from './view-state.cjs';
import { getAutoLaunchStatus, setAutoLaunch } from './auto-launch.cjs';
import { getProjectPanels, panelPreviewsRoot, pickLoraPreview, pickPromptPreview, saveProjectPanels } from './project-prompts.cjs';

const APP_NAME = '本机资源管理器';
const isSmoke = process.argv.includes('--smoke');
const isAgentService = process.argv.includes('--agent-service');
const isDev = !app.isPackaged && !isSmoke;

// 打包后从资源管理器启动时没有 stdout 管道，console.log 可能抛 EPIPE；
// safeWrite + stream error 兜底。
const safeWrite = (stream: 'log' | 'error' | 'warn', args: unknown[]) => {
  try {
    console[stream](...args);
  } catch {
    // no pipe: drop the line
  }
};
const log = (...args: unknown[]) => safeWrite('log', args);
for (const stream of [process.stdout, process.stderr]) {
  if (!stream) continue;
  stream.on('error', (err: NodeJS.ErrnoException) => {
    if (err && err.code === 'EPIPE') return;
    try { stream.write(`[SYS] stream error: ${String(err)}\n`); } catch { /* ignore */ }
  });
}

const userDataOverride = process.env.LRC_USER_DATA;
let smokeUserDataDir = '';
if (isSmoke) {
  // 冒烟测试固定使用一次性的空配置目录：不读取真实用户配置，也不依赖任何本机资源目录
  try {
    // 每个进程独立目录：并发冒烟不会互相删缓存；脚本在子进程完全退出后再兜底清理。
    const smokeDir = path.join(os.tmpdir(), `lrc-smoke-profile-${process.pid}`);
    try { fs.rmSync(smokeDir, { recursive: true, force: true }); } catch { /* 上次残留可能仍被占用 */ }
    fs.mkdirSync(smokeDir, { recursive: true });
    smokeUserDataDir = smokeDir;
    // 冒烟必须保持通用空配置：不加载本机可能存在的 local-projects 私有模块。
    process.env.LRC_LOCAL_PROJECTS_DIR = path.join(smokeDir, 'no-local-projects');
    app.setPath('userData', smokeUserDataDir);
  } catch {
    /* 创建失败时退回 Electron 默认目录 */
  }
} else if (userDataOverride) {
  try {
    const resolvedUserData = path.resolve(userDataOverride);
    // app.setPath 要求目录已存在；先建目录，避免无效覆盖被静默吞掉后回落到真实用户目录。
    fs.mkdirSync(resolvedUserData, { recursive: true });
    app.setPath('userData', resolvedUserData);
  } catch (err) {
    console.error(`[SYS] LRC_USER_DATA 无效，回退默认用户目录：${String(err)}`);
  }
}
app.setName(isDev ? `${APP_NAME}Dev` : APP_NAME);

let mainWindow: BrowserWindow | null = null;
let singleInstanceLock = true;
if (!isSmoke) {
  singleInstanceLock = app.requestSingleInstanceLock();
  if (!singleInstanceLock) app.quit();
  else {
    app.on('second-instance', () => {
      if (!app.isReady()) return;
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
      } else {
        createWindow();
      }
    });
  }
}

// lrc-media:// 本地媒体协议：必须在 app ready 前注册特权
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'lrc-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
    },
  },
]);

function registerMediaProtocol(): void {
  protocol.handle('lrc-media', (request) => {
    const allowedRoots = [
      ...getConfiguredRoots(),
      path.join(app.getPath('userData'), 'embed'),
      panelPreviewsRoot(),
    ];
    return handleMediaRequest(request as unknown as Request, allowedRoots);
  });
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 1100,
    minHeight: 700,
    backgroundColor: '#424242',
    title: APP_NAME,
    frame: false,
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
    },
  });
  mainWindow = win;
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });

  win.once('ready-to-show', () => {
    win.show();
  });

  if (isDev) {
    void win.loadURL(process.env.LRC_DEV_URL || 'http://127.0.0.1:4180');
  } else {
    void win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  win.webContents.on('did-finish-load', () => {
    log('[SYS] renderer loaded');
    if (isSmoke) {
      setTimeout(() => {
        void (async () => {
          let exitCode = 0;
          try {
            const info = (await win.webContents.executeJavaScript(
              "(() => { const titleProjects = document.querySelectorAll('#titleProjects .tproj').length; const hasOldTitle = !!document.querySelector('.app-title') || document.body.innerText.includes('本机资源管理器'); const gear = document.querySelector('.rail-settings'); const rail = document.getElementById('rail'); return { titleProjects, hasOldTitle, rail: document.querySelectorAll('.rail-item').length, railIcons: document.querySelectorAll('.rail svg').length, railAdd: document.querySelectorAll('.rail-add').length, railAgent: document.querySelectorAll('.rail-agent').length, railSettings: document.querySelectorAll('.rail-settings').length, railSettingsLast: !!gear && rail?.lastElementChild === gear, emptyCol2: !!document.querySelector('#col2 .col-empty'), demoBanners: document.querySelectorAll('.demo-banner').length, hasTitlebar: !!document.querySelector('.titlebar'), hasCanvas: !!document.querySelector('.canvas'), hasStatus: !!document.querySelector('.statusbar') }; })()",
            )) as {
              titleProjects: number;
              hasOldTitle: boolean;
              rail: number;
              railIcons: number;
              railAdd: number;
              railAgent: number;
              railSettings: number;
              railSettingsLast: boolean;
              emptyCol2: boolean;
              demoBanners: number;
              hasTitlebar: boolean;
              hasCanvas: boolean;
              hasStatus: boolean;
            };
            // 空配置冒烟：无内置项目、默认没有任何项目，资源接口应正常返回空结果而不是报错
            const assetsInfo = (await win.webContents.executeJavaScript(
              "window.api.listProjectAssets('not-a-project').then((a) => ({ exists: !!a.exists, folders: (a.folders || []).length, files: (a.files || []).length, emptyMessage: typeof a.message === 'string' && a.message.length > 0, hasUrl: (a.files || []).every((f) => typeof f.url === 'string' && f.url.startsWith('lrc-media://')) })).catch((e) => ({ error: String(e) }))",
            )) as { exists?: boolean; folders?: number; files?: number; emptyMessage?: boolean; hasUrl?: boolean; error?: string };
            const configInfo = (await win.webContents.executeJavaScript(
              "window.api.getProjectConfig().then((c) => ({ custom: (c.custom || []).length, hasBuiltins: Array.isArray(c.builtins) })).catch((e) => ({ error: String(e) }))",
            )) as { custom?: number; hasBuiltins?: boolean; error?: string };
            log(`SMOKE_ASSETS ${JSON.stringify(assetsInfo)}`);
            log(`SMOKE_CONFIG ${JSON.stringify(configInfo)}`);
            log(`SMOKE_DOM ${JSON.stringify(info)}`);
            const ok = info.titleProjects === 0
              && !info.hasOldTitle
              && info.rail === 0
              && info.railIcons === 2
              && info.railAdd === 1
              && info.railAgent === 0
              && info.railSettings === 1
              && info.railSettingsLast
              && info.emptyCol2
              && info.demoBanners === 0
              && info.hasTitlebar
              && info.hasCanvas
              && info.hasStatus
              && assetsInfo.exists === false
              && (assetsInfo.folders ?? 0) === 0
              && (assetsInfo.files ?? 0) === 0
              && assetsInfo.emptyMessage === true
              && !assetsInfo.error
              && configInfo.custom === 0
              && configInfo.hasBuiltins === false;
            log(ok ? 'SMOKE_OK renderer-loaded' : `SMOKE_FAIL dom-mismatch ${JSON.stringify({ info, assetsInfo, configInfo })}`);
            if (!ok) exitCode = 1;
          } catch (err) {
            log(`SMOKE_FAIL ${String(err)}`);
            exitCode = 1;
          }
          try {
            if (smokeUserDataDir) fs.rmSync(smokeUserDataDir, { recursive: true, force: true });
          } catch {
            /* 临时目录清理失败不影响冒烟结论 */
          }
          app.exit(exitCode);
        })();
      }, 400);
    }
  });

  win.webContents.on('did-fail-load', (_e, code, desc) => {
    log(`[SYS] did-fail-load ${code} ${desc}`);
  });

  return win;
}

ipcMain.handle('app:get-info', () => ({
  name: app.getName(),
  version: app.getVersion(),
  platform: process.platform,
  packaged: app.isPackaged,
  dev: isDev,
}));

/* ---- 编辑菜单：开机启动（只操作当前用户登录启动项；冒烟/测试不碰注册表） ---- */
ipcMain.handle('app:get-auto-launch', () => {
  if (isSmoke) return { ok: true, supported: false, enabled: false, registered: false, executable: '', args: [], name: app.getName() };
  return getAutoLaunchStatus();
});
ipcMain.handle('app:set-auto-launch', (_event, enabled: unknown) => {
  if (isSmoke) return { ok: false, supported: false, enabled: false, registered: false, executable: '', args: [], name: app.getName(), message: '冒烟模式不读写系统启动项' };
  return setAutoLaunch(enabled === true);
});

ipcMain.handle('clipboard:write', (_event, text: unknown) => {
  clipboard.writeText(String(text ?? ''));
  return true;
});

ipcMain.handle('window:minimize', (event) => {
  BrowserWindow.fromWebContents(event.sender)?.minimize();
});

ipcMain.handle('window:toggle-maximize', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return false;
  if (win.isMaximized()) win.unmaximize();
  else win.maximize();
  return win.isMaximized();
});

ipcMain.handle('window:close', (event) => {
  BrowserWindow.fromWebContents(event.sender)?.close();
});

ipcMain.handle('assets:list-project', (_event, projectId: unknown) => listProjectAssets(String(projectId ?? '')));
ipcMain.handle('assets:thumbnail', (_event, filePath: unknown, options: unknown) => {
  const opts = options && typeof options === 'object' && !Array.isArray(options) ? options as { artworkPreview?: unknown } : undefined;
  return getFileThumbnail(filePath, opts ? { artworkPreview: opts.artworkPreview === true } : undefined);
});
ipcMain.handle('assets:open-file', (_event, filePath: unknown) => openAssetPath(filePath));
ipcMain.handle('assets:read-text', (_event, filePath: unknown) => readTextFile(filePath));
ipcMain.handle('assets:save-text', (_event, filePath: unknown, content: unknown) => saveTextFile(filePath, content));

ipcMain.handle('assets:list-folder', (_event, projectId: unknown, folderPath: unknown) =>
  listFolderAssets(String(projectId ?? ''), String(folderPath ?? '')),
);
ipcMain.handle('assets:list-folder-contents', (_event, projectId: unknown, folderPath: unknown) =>
  listFolderContents(String(projectId ?? ''), String(folderPath ?? '')),
);

ipcMain.handle('supervisor:probe', (_event, projectId: unknown) => probeProject(projectId));

ipcMain.handle('supervisor:action', (_event, projectId: unknown, action: unknown) =>
  supervisorAction(projectId, action),
);

ipcMain.handle('embed:start', () => embedStart());
ipcMain.handle('embed:pause', () => embedPause());
ipcMain.handle('embed:status', () => embedStatus());
ipcMain.handle('embed:tags', (_event, projectId: unknown) => embedTags(projectId));
ipcMain.handle('embed:get-settings', () => getEmbedSettings());
ipcMain.handle('embed:save-settings', (_event, patch: unknown) => saveEmbedSettings((patch && typeof patch === 'object' ? patch : {}) as { modelPath?: unknown; autoIndexEnabled?: unknown }));
ipcMain.handle('embed:watch-status', () => getIndexWatchState());
ipcMain.handle('embed:health-check', () => runEmbedHealthCheck());
ipcMain.handle('embed:index-trust', () => computeIndexTrust());
ipcMain.handle('embed:runtime-status', () => {
  let indexState = 'idle';
  let indexed = 0;
  let total = 0;
  let indexMessage: string | undefined;
  try {
    const st = embedStatus();
    indexState = st.state;
    indexed = st.indexed;
    total = st.total;
    indexMessage = st.message;
  } catch { /* 读取失败时只报告语义状态 */ }
  return {
    ok: true,
    semantic: semanticWorkerStatus(),
    index: { state: indexState, indexed, total, active: isEmbedWorkerActive(), ...(indexMessage ? { message: indexMessage } : {}) },
    memory: { free: os.freemem(), total: os.totalmem() },
  };
});

ipcMain.handle('workflows:rescan', (_event, projectId: unknown) => rescanWorkflows(projectId));
ipcMain.handle('tags:defs', () => ensureTagDefs());
ipcMain.handle('tags:save', (_event, tag: unknown, threshold?: unknown) => tagSaveDef(tag, threshold));
ipcMain.handle('tags:delete', (_event, label: unknown) => tagDeleteDef(label));
ipcMain.handle('embed:retag', (_event, projectId: unknown) => embedRetag(projectId));

ipcMain.handle('file:start-drag', (event, paths: unknown) => startFileDrag(event.sender, paths));

ipcMain.handle('custom:list', () => listCustomResources());
ipcMain.handle('custom:add', (_event, name: unknown, resourcePath: unknown) => addCustomResource(name, resourcePath));
ipcMain.handle('custom:update', (_event, id: unknown, patch: unknown) =>
  updateCustomResource(id, (patch && typeof patch === 'object' ? patch : {}) as { name?: unknown; path?: unknown }),
);
ipcMain.handle('project:set-path', (_event, projectId: unknown, resourcePath: unknown) => setProjectPath(projectId, resourcePath));

ipcMain.handle('projects:get', () => getProjectConfigView());
ipcMain.handle('projects:add', (_event, payload: unknown) =>
  addProjectSettings((payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>),
);
ipcMain.handle('projects:update', (_event, id: unknown, patch: unknown) =>
  updateProjectSettings(id, (patch && typeof patch === 'object' ? patch : {}) as Record<string, unknown>),
);
ipcMain.handle('projects:delete', (_event, id: unknown) => deleteProjectSettings(id));

ipcMain.handle('project-panels:get', (_event, projectId: unknown) => getProjectPanels(projectId));
ipcMain.handle('project-panels:save', (_event, projectId: unknown, payload: unknown) => saveProjectPanels(projectId, payload));
ipcMain.handle('project-panels:pick-preview', (_event, projectId: unknown, promptId: unknown) => pickPromptPreview(projectId, promptId));
ipcMain.handle('project-panels:pick-lora-preview', (_event, projectId: unknown, loraId: unknown) => pickLoraPreview(projectId, loraId));

ipcMain.handle('agent:get-config', () => buildAgentConfigView());
ipcMain.handle('agent:save-config', (_event, patch: unknown) => saveAgentConfigPatch(patch));
ipcMain.handle('agent:search-tags', (_event, query: unknown, limit: unknown) => agentSearchTags({
  query: typeof query === 'string' ? query : '',
  limit: typeof limit === 'number' ? limit : 10,
}));

/* ---- 语义搜索（共享同一份向量索引与 bridge 侧的排序/校验逻辑） ---- */
ipcMain.handle('semantic:search', async (_event, payload: unknown) => {
  const p = (payload && typeof payload === 'object' && !Array.isArray(payload)) ? payload as Record<string, unknown> : {};
  try {
    return await agentSearchSemantic({
      query: typeof p.query === 'string' ? p.query : '',
      ...(typeof p.projectId === 'string' && p.projectId ? { projectId: p.projectId } : {}),
      ...(typeof p.kind === 'string' && p.kind ? { kind: p.kind } : {}),
      ...(typeof p.limit === 'number' ? { limit: p.limit } : {}),
      ...(typeof p.offset === 'number' ? { offset: p.offset } : {}),
    });
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
});

/* ---- 共享工作集：选中同步 + 命名收藏集 ---- */
ipcMain.handle('workspace:set-selection', (_event, payload: unknown) => setWorkspaceSelection(payload));
ipcMain.handle('view:set-state', (_event, payload: unknown) => setViewState(payload));
ipcMain.handle('collections:list', () => ({ ok: true, collections: listCollectionSummaries() }));
ipcMain.handle('collections:create', (_event, name: unknown) => {
  const result = createCollectionFromSelection(name);
  return { ...result, collections: listCollectionSummaries() };
});
ipcMain.handle('collections:create-rule', (_event, name: unknown, rule: unknown) => createRuleCollection(name, rule));
ipcMain.handle('collections:resolve', async (_event, id: unknown) => {
  const key = typeof id === 'string' ? id.trim() : '';
  const record = readCollectionsFile().collections.find((c) => c.id === key);
  if (!record) return { ok: false, message: '找不到收藏集', items: [], scanned: 0, truncated: false, missingProjects: [] };
  if (record.kind !== 'rule' || !record.rule) {
    return { ok: true, items: [], scanned: 0, truncated: false, missingProjects: [] };
  }
  return evaluateRuleCollection(record.rule);
});
ipcMain.handle('collections:delete', (_event, id: unknown) => {
  const result = deleteCollection(id);
  return { ...result, collections: listCollectionSummaries() };
});

/* ---- 回收站：最近删除清单与撤销 ---- */
ipcMain.handle('trash:list', () => ({ ok: true, entries: listTrashEntries() }));
ipcMain.handle('safety:list', () => ({ ok: true, trash: listTrashEntries(), backups: listBackupVersions() }));
ipcMain.handle('safety:purge', (_event, id: unknown) => {
  const entry = getTrashEntry(id);
  if (!entry) return { ok: false, message: '找不到该回收记录（可能已恢复或已清除）' };
  const ok = removeTrashEntry(entry.id);
  return ok
    ? { ok: true, message: `已永久清除：${entry.label}`, trash: listTrashEntries(), backups: listBackupVersions() }
    : { ok: false, message: '清除回收记录失败' };
});
ipcMain.handle('safety:clear-trash', () => {
  const entries = listTrashEntries();
  if (entries.length === 0) return { ok: true, message: '回收站已经是空的', trash: [], backups: listBackupVersions() };
  let failed = 0;
  for (const e of entries) { if (!removeTrashEntry(e.id)) failed += 1; }
  return failed === 0
    ? { ok: true, message: `已清空回收站（${entries.length} 条）`, trash: listTrashEntries(), backups: listBackupVersions() }
    : { ok: false, message: `有 ${failed} 条回收记录清除失败`, trash: listTrashEntries(), backups: listBackupVersions() };
});

/** 备份回滚：先校验内容，再把当前文件自动备份一份，最后原子回写并刷新对应内存状态。 */
ipcMain.handle('safety:restore-backup', (_event, payload: unknown) => {
  const p = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload as Record<string, unknown> : {};
  const kind = typeof p.kind === 'string' ? p.kind.trim() : '';
  const name = typeof p.name === 'string' ? p.name.trim() : '';
  const text = readBackupText(kind, name);
  if (text === null) return { ok: false, message: '找不到该备份文件' };
  let parsed: unknown;
  try { parsed = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { return { ok: false, message: '备份文件不是合法 JSON，已取消恢复' }; }
  let target = '';
  let extra: Record<string, unknown> = {};
  try {
    if (kind === 'project-config') {
      const o = parsed as Record<string, unknown>;
      if (!o || typeof o !== 'object' || Array.isArray(o) || !Array.isArray(o.custom)) return { ok: false, message: '项目配置备份结构无效，已取消恢复' };
      target = projectConfigFilePath();
    } else if (kind === 'collections') {
      const o = parsed as Record<string, unknown>;
      if (!o || typeof o !== 'object' || Array.isArray(o) || !Array.isArray(o.collections)) return { ok: false, message: '收藏集备份结构无效，已取消恢复' };
      target = collectionsFilePath();
    } else if (kind === 'relay-tools') {
      const o = parsed as Record<string, unknown>;
      if (!o || typeof o !== 'object' || Array.isArray(o) || !Array.isArray(o.tools)) return { ok: false, message: '接力工具备份结构无效，已取消恢复' };
      target = relayToolsFile();
    } else if (kind === 'tag-defs') {
      if (!normalizeTagDefs(parsed)) return { ok: false, message: '标签定义备份结构无效，已取消恢复' };
      target = tagDefsFile();
    } else {
      return { ok: false, message: '不支持的备份类型' };
    }
  } catch {
    return { ok: false, message: '备份内容校验失败，已取消恢复' };
  }
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    backupBeforeWrite(target, kind);
    const tmp = `${target}.restore.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, text, 'utf8');
    try {
      fs.renameSync(tmp, target);
    } catch {
      try { fs.copyFileSync(tmp, target); } finally { try { fs.unlinkSync(tmp); } catch { /* ignore */ } }
    }
  } catch (err) {
    return { ok: false, message: `恢复备份失败：${err instanceof Error ? err.message : String(err)}` };
  }
  if (kind === 'project-config') {
    invalidateProjectConfigCache();
    extra = { config: getProjectConfigView() };
  } else if (kind === 'collections') {
    extra = { collections: listCollectionSummaries() };
  } else if (kind === 'relay-tools') {
    extra = { tools: getRelayConfigView().tools };
  } else if (kind === 'tag-defs') {
    try { extra = { defs: ensureTagDefs() }; } catch { extra = {}; }
  }
  const kindLabel: Record<string, string> = {
    'project-config': '项目配置', collections: '收藏集', 'relay-tools': '接力工具', 'tag-defs': '标签定义',
  };
  return { ok: true, kind, message: `已回滚${kindLabel[kind] || kind}到备份版本（当前状态已自动备份）`, backups: listBackupVersions(), ...extra };
});
ipcMain.handle('trash:undo', (_event, id: unknown) => {
  const entry = getTrashEntry(id);
  if (!entry) return { ok: false, message: '找不到可撤销的删除记录（可能已撤销或已过期）' };
  let result: { ok: boolean; message?: string } & Record<string, unknown>;
  if (entry.kind === 'project') {
    const res = restoreProjectFromTrash(entry);
    result = { ...res, config: res.ok ? getProjectConfigView() : undefined };
  } else if (entry.kind === 'collection') {
    result = { ...restoreCollectionFromTrash(entry) };
  } else if (entry.kind === 'relay-tool') {
    result = { ...restoreRelayToolFromTrash(entry) };
  } else if (entry.kind === 'tag-def') {
    result = { ...restoreTagDefFromTrash(entry) };
  } else {
    result = { ok: false, message: '不支持的回收记录类型' };
  }
  if (result.ok) removeTrashEntry(entry.id);
  return { ...result, kind: entry.kind };
});

/* ---- 接力动作：可配置外部工具 / 资源管理器显示 / 默认打开 ---- */
ipcMain.handle('relay:get-config', () => getRelayConfigView());
ipcMain.handle('relay:save-config', (_event, patch: unknown) => saveRelayTools(patch));
ipcMain.handle('relay:open-with', (_event, toolId: unknown, paths: unknown) => openPathsWithTool(toolId, paths));
ipcMain.handle('relay:reveal', (_event, paths: unknown) => revealPaths(paths));
ipcMain.handle('relay:open-default', (_event, paths: unknown) => openPathsDefault(paths));

app.whenReady().then(async () => {
  if (!singleInstanceLock) return;
  registerMediaProtocol();
  Menu.setApplicationMenu(null);
  if (!isSmoke) {
    startIndexWatch();
    try {
      await startAgentBridge();
    } catch (err) {
      log(`[AGENT] bridge start failed: ${String(err)}`);
    }
  }
  if (!isAgentService) createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => {
  stopIndexWatch();
  stopAgentBridge();
  stopSemanticWorker();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
