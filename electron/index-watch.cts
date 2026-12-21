import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { getEmbedRoots } from './assets.cjs';
import { embedStart, embedStatus, readEmbedSettings, resolveEmbedIndexDir } from './embed.cjs';

export interface IndexWatchProject {
  projectId: string;
  root: string;
  pending: number;
  added: number;
  modified: number;
  removed: number;
  files: number;
  indexed: boolean;
}

export type IndexAutoState = 'off' | 'idle' | 'waiting' | 'starting' | 'error';

export type IndexWorkerState = 'idle' | 'running' | 'paused' | 'done' | 'error';

export interface IndexWatchState {
  ok: boolean;
  pending: number;
  added: number;
  modified: number;
  removed: number;
  files: number;
  roots: number;
  scanning: boolean;
  autoIndex: boolean;
  autoIdleMs: number;
  autoState: IndexAutoState;
  workerState: IndexWorkerState;
  message?: string;
  updatedAt: string;
  projects: IndexWatchProject[];
}

type MediaKind = 'image' | 'video' | 'audio';

interface ScannedFile {
  relPath: string;
  size: number;
  mtime: number;
  kind: MediaKind;
}

interface ProjectMeta {
  valid: boolean;
  files: Record<string, unknown>;
  root: string;
}

interface ScanInfo {
  ok: boolean;
  roots: number;
  pending: number;
  added: number;
  modified: number;
  removed: number;
  files: number;
  projects: IndexWatchProject[];
  warnings: string[];
  pendingSignature: string;
  error?: string;
}

interface SafeStatus {
  state: IndexWorkerState;
  message?: string;
}

const MEDIA_KIND_BY_EXT: Record<string, MediaKind> = {
  '.png': 'image', '.jpg': 'image', '.jpeg': 'image', '.webp': 'image', '.gif': 'image', '.bmp': 'image',
  '.mp4': 'video', '.mov': 'video', '.webm': 'video', '.mkv': 'video', '.avi': 'video',
  '.wav': 'audio', '.mp3': 'audio', '.flac': 'audio', '.ogg': 'audio', '.m4a': 'audio', '.aac': 'audio', '.opus': 'audio',
};

const MTIME_TOLERANCE_SECONDS = 1e-4;
const WATCH_DEBOUNCE_MS = 900;
const HEARTBEAT_MS = 2000;
const FALLBACK_SCAN_MS = 60000;
const WORKER_SETTLE_MS = 500;
const DEFAULT_AUTO_IDLE_MS = 15000;
const DEFAULT_AUTO_RETRY_MS = 60000;

let lastState: IndexWatchState | null = null;
let lastScanInfo: ScanInfo | null = null;
let scanPromise: Promise<IndexWatchState> | null = null;
let scanQueued = false;
let scanningFlag = false;
let scanStartedAt = 0;
let scanEpoch = 0;
let lifecycleEpoch = 0;
let schedulerEnabled = true;

let watchActive = false;
let watchers = new Map<string, fs.FSWatcher>();
let watchedSignature = '';
let debounceTimer: NodeJS.Timeout | null = null;
let heartbeatTimer: NodeJS.Timeout | null = null;
let fallbackTimer: NodeJS.Timeout | null = null;
let autoTimer: NodeJS.Timeout | null = null;
let rescanTimer: NodeJS.Timeout | null = null;

let pendingSince: number | null = null;
let pendingSignature = '';
let autoState: IndexAutoState = 'off';
let autoStartPending = false;
let lastAutoError = '';
let autoCooldownUntil = 0;
let autoFailureKey = '';
let lastAutoEnabled: boolean | null = null;
let lastModelPath: string | null = null;
let lastWorkerState: IndexWorkerState = 'idle';
let settleRescanNeeded = false;
let settleRescanSince = 0;

function errorText(err: unknown): string {
  if (err instanceof Error) return err.message || err.name;
  return String(err);
}

function errorCode(err: unknown): string {
  try {
    const code = (err as NodeJS.ErrnoException | null)?.code;
    return code === undefined || code === null ? '' : String(code);
  } catch {
    return '';
  }
}

function clip(text: string, max: number): string {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

function unrefTimer(timer: NodeJS.Timeout): void {
  try {
    timer.unref();
  } catch {
    /* 测试用假定时器可能没有 unref */
  }
}

function getAutoIdleMs(): number {
  const raw = (process.env.LRC_AUTO_INDEX_IDLE_MS || '').trim();
  if (raw) {
    const n = Number(raw);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return DEFAULT_AUTO_IDLE_MS;
}

function getAutoRetryMs(): number {
  const raw = (process.env.LRC_AUTO_INDEX_RETRY_MS || '').trim();
  if (raw) {
    const n = Number(raw);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return DEFAULT_AUTO_RETRY_MS;
}

function safeEmbedStatus(): SafeStatus {
  try {
    const status = embedStatus();
    const state: IndexWorkerState = status.state;
    const out: SafeStatus = { state };
    if (typeof status.message === 'string') out.message = status.message;
    return out;
  } catch (err) {
    return { state: 'error', message: `读取索引状态失败：${errorText(err)}` };
  }
}

function safeReadSettings(): { modelPath: string; autoIndexEnabled: boolean } {
  try {
    const settings = readEmbedSettings();
    return {
      modelPath: typeof settings.modelPath === 'string' ? settings.modelPath : '',
      autoIndexEnabled: settings.autoIndexEnabled === true,
    };
  } catch {
    return { modelPath: '', autoIndexEnabled: false };
  }
}

function normalizeRootForCompare(raw: string): string {
  let resolved = path.normalize(path.resolve(String(raw || '').trim()));
  if (process.platform === 'win32') resolved = resolved.toLowerCase();
  return resolved;
}

async function scanRootFiles(absRoot: string, warnings: string[], projectId: string): Promise<ScannedFile[] | null> {
  const out: ScannedFile[] = [];
  const stack: Array<{ dir: string; rel: string }> = [{ dir: absRoot, rel: '' }];
  while (stack.length > 0) {
    const cur = stack.pop() as { dir: string; rel: string };
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(cur.dir, { withFileTypes: true });
    } catch (err) {
      const code = errorCode(err);
      if (!cur.rel) {
        warnings.push(`项目 ${projectId} 的根目录无法读取（${code || errorText(err)}）`);
        return null;
      }
      warnings.push(`项目 ${projectId} 有子目录无法读取（${code || errorText(err)}）`);
      continue;
    }
    for (const entry of entries) {
      const name = entry.name;
      if (!name || name.startsWith('.') || name === '.index.json') continue;
      if (entry.isSymbolicLink()) continue;
      const rel = cur.rel ? `${cur.rel}/${name}` : name;
      const full = path.join(cur.dir, name);
      if (entry.isDirectory()) {
        stack.push({ dir: full, rel });
        continue;
      }
      if (!entry.isFile()) continue;
      const kind = MEDIA_KIND_BY_EXT[path.extname(name).toLowerCase()];
      if (!kind) continue;
      try {
        const st = await fs.promises.stat(full);
        if (!st.isFile()) continue;
        out.push({ relPath: rel, size: st.size, mtime: st.mtimeMs / 1000, kind });
      } catch (err) {
        const code = errorCode(err);
        warnings.push(`项目 ${projectId} 有媒体文件无法读取（${code || errorText(err)}）`);
      }
    }
  }
  out.sort((a, b) => a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0);
  return out;
}

async function readProjectMeta(projectId: string, warnings: string[]): Promise<ProjectMeta> {
  const empty: ProjectMeta = { valid: false, files: {}, root: '' };
  let metaPath = '';
  try {
    const base = path.resolve(resolveEmbedIndexDir());
    const dir = path.resolve(base, projectId);
    const prefix = base.endsWith(path.sep) ? base : `${base}${path.sep}`;
    if (!dir.startsWith(prefix)) {
      warnings.push(`项目 ${projectId} 的索引目录名无效`);
      return empty;
    }
    metaPath = path.join(dir, 'meta.json');
  } catch (err) {
    warnings.push(`无法定位项目 ${projectId} 的索引元数据（${errorText(err)}）`);
    return empty;
  }
  let raw = '';
  try {
    raw = await fs.promises.readFile(metaPath, 'utf8');
  } catch (err) {
    if (errorCode(err) !== 'ENOENT') {
      warnings.push(`读取项目 ${projectId} 的索引元数据失败（${errorCode(err) || errorText(err)}）`);
    }
    return empty;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const obj = parsed as Record<string, unknown>;
      if (obj.files && typeof obj.files === 'object' && !Array.isArray(obj.files)) {
        return {
          valid: true,
          files: obj.files as Record<string, unknown>,
          root: typeof obj.root === 'string' ? obj.root : '',
        };
      }
    }
    warnings.push(`项目 ${projectId} 的索引元数据格式无效`);
  } catch {
    warnings.push(`项目 ${projectId} 的索引元数据无法解析`);
  }
  return empty;
}

function emptyProject(projectId: string, root: string): IndexWatchProject {
  return { projectId, root, pending: 0, added: 0, modified: 0, removed: 0, files: 0, indexed: false };
}

function compareProject(
  projectId: string,
  root: string,
  current: ScannedFile[],
  meta: ProjectMeta,
): { project: IndexWatchProject; signatureEntries: string[] } {
  let added = 0;
  let modified = 0;
  let removed = 0;
  const signatureEntries: string[] = [];
  if (!meta.valid) {
    added = current.length;
    for (const file of current) signatureEntries.push(`added:${file.relPath}`);
  } else if (meta.root.trim() && normalizeRootForCompare(meta.root) !== normalizeRootForCompare(root)) {
    // root 换了：旧索引里的所有文件都视为删除，当前根下所有媒体都视为新增。
    added = current.length;
    removed = Object.keys(meta.files).length;
    for (const file of current) signatureEntries.push(`added:${file.relPath}`);
    for (const rel of Object.keys(meta.files)) signatureEntries.push(`removed:${rel}`);
  } else {
    const present = new Set<string>();
    for (const file of current) {
      present.add(file.relPath);
      if (!Object.prototype.hasOwnProperty.call(meta.files, file.relPath)) {
        added += 1;
        signatureEntries.push(`added:${file.relPath}`);
        continue;
      }
      const prevRaw = meta.files[file.relPath];
      let same = false;
      if (prevRaw && typeof prevRaw === 'object' && !Array.isArray(prevRaw)) {
        const prev = prevRaw as Record<string, unknown>;
        const prevMtime = prev.mtime;
        same = prev.size === file.size
          && prev.kind === file.kind
          && typeof prevMtime === 'number'
          && Number.isFinite(prevMtime)
          && Math.abs(prevMtime - file.mtime) <= MTIME_TOLERANCE_SECONDS;
      }
      if (!same) {
        modified += 1;
        signatureEntries.push(`modified:${file.relPath}`);
      }
    }
    for (const rel of Object.keys(meta.files)) {
      if (!present.has(rel)) {
        removed += 1;
        signatureEntries.push(`removed:${rel}`);
      }
    }
  }
  signatureEntries.sort();
  return {
    project: {
      projectId,
      root,
      pending: added + modified + removed,
      added,
      modified,
      removed,
      files: current.length,
      // 已有可解析的 meta 即表示该项目建立过索引；pending>0 时索引只是过期，仍为 true。
      indexed: meta.valid,
    },
    signatureEntries,
  };
}

function failureScanInfo(message: string): ScanInfo {
  return {
    ok: false,
    roots: 0,
    pending: 0,
    added: 0,
    modified: 0,
    removed: 0,
    files: 0,
    projects: [],
    warnings: [],
    pendingSignature: '',
    error: message,
  };
}

async function performScan(): Promise<ScanInfo> {
  const warnings: string[] = [];
  let rootsConfig: Record<string, string>;
  try {
    rootsConfig = getEmbedRoots() || {};
  } catch (err) {
    return failureScanInfo(`读取项目资源目录配置失败：${errorText(err)}`);
  }

  const entries: Array<{ id: string; root: string }> = [];
  for (const id of Object.keys(rootsConfig).sort()) {
    const raw = rootsConfig[id];
    if (typeof raw !== 'string' || !raw.trim()) continue;
    let root = '';
    try {
      root = path.resolve(raw.trim());
    } catch {
      root = raw.trim();
    }
    entries.push({ id, root });
  }

  const projects: IndexWatchProject[] = [];
  const signatureInputs: string[] = [];
  let scannedRoots = 0;
  for (const { id, root } of entries) {
    let st: fs.Stats;
    try {
      st = await fs.promises.stat(root);
    } catch (err) {
      warnings.push(`项目 ${id} 的根目录不存在或无法访问（${errorCode(err) || errorText(err)}）`);
      projects.push(emptyProject(id, root));
      continue;
    }
    if (!st.isDirectory()) {
      warnings.push(`项目 ${id} 的根路径不是目录`);
      projects.push(emptyProject(id, root));
      continue;
    }
    const files = await scanRootFiles(root, warnings, id);
    if (files === null) {
      projects.push(emptyProject(id, root));
      continue;
    }
    scannedRoots += 1;
    const meta = await readProjectMeta(id, warnings);
    const comparison = compareProject(id, root, files, meta);
    projects.push(comparison.project);
    if (comparison.signatureEntries.length > 0) {
      signatureInputs.push(JSON.stringify({
        projectId: id,
        root: normalizeRootForCompare(root),
        entries: comparison.signatureEntries,
      }));
    }
  }

  projects.sort((a, b) => a.projectId < b.projectId ? -1 : a.projectId > b.projectId ? 1 : 0);
  const added = projects.reduce((n, p) => n + p.added, 0);
  const modified = projects.reduce((n, p) => n + p.modified, 0);
  const removed = projects.reduce((n, p) => n + p.removed, 0);
  const files = projects.reduce((n, p) => n + p.files, 0);
  const pending = added + modified + removed;
  const pendingSignature = pending > 0 && signatureInputs.length > 0
    ? createHash('sha256').update(signatureInputs.join('\n')).digest('hex')
    : '';
  return {
    ok: true,
    roots: scannedRoots,
    pending,
    added,
    modified,
    removed,
    files,
    projects,
    warnings,
    pendingSignature,
  };
}

function resetAutoFailure(): void {
  lastAutoError = '';
  autoCooldownUntil = 0;
  autoFailureKey = '';
}

function recordAutoFailure(
  message: string,
  settings: { modelPath: string; autoIndexEnabled: boolean },
  now: number = Date.now(),
): void {
  autoStartPending = false;
  autoState = 'error';
  lastAutoError = clip(message || '启动索引失败', 500);
  const retryMs = getAutoRetryMs();
  autoCooldownUntil = now + retryMs;
  autoFailureKey = autoRetryKey(settings);
  scheduleAutoTimer(retryMs);
}

function clearAutoTimer(): void {
  if (autoTimer) clearTimeout(autoTimer);
  autoTimer = null;
}

function clearRescanTimer(): void {
  if (rescanTimer) clearTimeout(rescanTimer);
  rescanTimer = null;
}

function autoRetryKey(settings: { modelPath: string; autoIndexEnabled: boolean }): string {
  return `${pendingSignature}|${settings.modelPath}|${settings.autoIndexEnabled ? '1' : '0'}`;
}

function scheduleAutoTimer(delayMs: number): void {
  clearAutoTimer();
  if (!schedulerEnabled) return;
  const epoch = lifecycleEpoch;
  const wait = Math.max(0, Math.ceil(delayMs));
  autoTimer = setTimeout(() => {
    autoTimer = null;
    if (epoch !== lifecycleEpoch || !schedulerEnabled) return;
    try {
      refreshRuntime(Date.now(), true);
    } catch {
      /* 下一次 heartbeat 会继续观察 */
    }
  }, wait);
  unrefTimer(autoTimer);
}

function scheduleRescanAfterWorker(): void {
  if (!schedulerEnabled) return;
  settleRescanNeeded = true;
  settleRescanSince = Date.now();
  clearRescanTimer();
  const epoch = lifecycleEpoch;
  rescanTimer = setTimeout(() => {
    rescanTimer = null;
    if (epoch !== lifecycleEpoch || !schedulerEnabled) return;
    if (scanPromise) {
      scanQueued = true;
    } else {
      void requestScan().catch(() => { /* requestScan 已兜底 */ });
    }
  }, WORKER_SETTLE_MS);
  unrefTimer(rescanTimer);
}

function consumeWorkerStatus(
  status: SafeStatus,
  drive: boolean,
  now: number,
  settings: { modelPath: string; autoIndexEnabled: boolean },
): IndexWorkerState {
  const prev = lastWorkerState;
  const next = status.state;
  lastWorkerState = next;
  const prevActive = prev === 'running' || prev === 'paused';
  const nextActive = next === 'running' || next === 'paused';
  if (prevActive && !nextActive) {
    const wasAutoStart = autoStartPending;
    autoStartPending = false;
    if (drive) {
      if (next === 'error' && wasAutoStart && settings.autoIndexEnabled) {
        const msg = typeof status.message === 'string' && status.message.trim()
          ? status.message.trim()
          : '索引进程异常退出';
        // worker 异步失败也属于自动更新失败：先记错误并进入冷却，不能被 pending 重扫绕过。
        recordAutoFailure(msg, settings, now);
      }
      scheduleRescanAfterWorker();
    }
  }
  return next;
}

function evaluateAuto(now: number, workerState: IndexWorkerState, settings: { modelPath: string; autoIndexEnabled: boolean }): boolean {
  if (!settings.autoIndexEnabled) {
    autoState = 'off';
    autoStartPending = false;
    clearAutoTimer();
    return false;
  }
  const info = lastScanInfo;
  if (!info) {
    autoState = 'idle';
    return false;
  }
  if (info.pending <= 0) {
    autoState = 'idle';
    autoStartPending = false;
    resetAutoFailure();
    clearAutoTimer();
    return false;
  }
  if (workerState === 'running' || workerState === 'paused') {
    autoState = autoStartPending ? 'starting' : 'idle';
    clearAutoTimer();
    return false;
  }
  if (autoStartPending && autoState === 'starting') {
    if (workerState === 'error') {
      recordAutoFailure('索引进程启动失败', settings, now);
    }
    return false;
  }
  const retryKey = autoRetryKey(settings);
  if (lastAutoError) {
    if (autoFailureKey === retryKey && autoCooldownUntil > now) {
      autoState = 'error';
      scheduleAutoTimer(autoCooldownUntil - now);
      return false;
    }
    if (autoCooldownUntil <= now || autoFailureKey !== retryKey) {
      resetAutoFailure();
    }
  }
  if (scanningFlag) {
    // 先把当前真实待更新统计扫完，避免依据旧 pending 提前启动。
    autoState = 'waiting';
    clearAutoTimer();
    return false;
  }
  if (settleRescanNeeded) {
    autoState = 'waiting';
    clearAutoTimer();
    return false;
  }
  if (pendingSince === null) pendingSince = now;
  const due = pendingSince + getAutoIdleMs();
  if (now < due) {
    autoState = 'waiting';
    scheduleAutoTimer(due - now);
    return false;
  }

  let result: { ok?: boolean; message?: string } | null = null;
  try {
    result = embedStart();
  } catch (err) {
    result = { ok: false, message: errorText(err) };
  }
  if (!result || result.ok !== true) {
    const msg = typeof result?.message === 'string' && result.message.trim()
      ? clip(result.message, 500)
      : '启动索引失败';
    recordAutoFailure(msg, settings, now);
    return false;
  }

  autoStartPending = true;
  autoState = 'starting';
  resetAutoFailure();
  clearAutoTimer();
  return true;
}

function buildWatchMessage(info: ScanInfo, autoIndex: boolean, effectiveAutoState: IndexAutoState): string {
  if (scanningFlag) return '正在检查索引变化…';
  let base = '';
  if (!info.ok) {
    base = `检查索引变化失败：${clip(info.error || '未知错误', 300)}`;
    return base;
  }
  if (autoIndex && effectiveAutoState === 'error' && lastAutoError) {
    return `自动更新失败：${clip(lastAutoError, 360)}`;
  }
  if (info.roots === 0) {
    base = '尚未配置资源目录';
  } else if (info.pending === 0) {
    base = '索引已是最新';
  } else {
    base = `发现 ${info.pending} 项待更新（新增 ${info.added} · 修改 ${info.modified} · 删除 ${info.removed}）`;
    if (autoIndex && effectiveAutoState === 'waiting') base += '，空闲后自动更新';
  }
  if (info.warnings.length > 0) {
    base += `；${info.warnings.slice(0, 3).map((w) => clip(w, 140)).join('；')}`;
  }
  return clip(base, 600);
}

function composeState(workerState: IndexWorkerState, autoIndex: boolean, info: ScanInfo): IndexWatchState {
  const effectiveAutoState: IndexAutoState = autoIndex ? autoState : 'off';
  return {
    ok: info.ok,
    pending: info.pending,
    added: info.added,
    modified: info.modified,
    removed: info.removed,
    files: info.files,
    roots: info.roots,
    scanning: scanningFlag,
    autoIndex,
    autoIdleMs: getAutoIdleMs(),
    autoState: effectiveAutoState,
    workerState,
    message: buildWatchMessage(info, autoIndex, effectiveAutoState),
    updatedAt: new Date().toISOString(),
    projects: info.projects.map((p) => ({ ...p })),
  };
}

function refreshRuntime(now: number = Date.now(), drive: boolean = true): IndexWatchState | null {
  if (!lastScanInfo) {
    const settings = safeReadSettings();
    const status = safeEmbedStatus();
    consumeWorkerStatus(status, drive, now, settings);
    if (lastAutoEnabled === null || lastModelPath === null) {
      lastAutoEnabled = settings.autoIndexEnabled;
      lastModelPath = settings.modelPath;
      if (!settings.autoIndexEnabled) autoState = 'off';
    }
    return null;
  }

  const settings = safeReadSettings();
  const status = safeEmbedStatus();
  let workerState = consumeWorkerStatus(status, drive, now, settings);
  if (lastAutoEnabled === null || lastModelPath === null) {
    lastAutoEnabled = settings.autoIndexEnabled;
    lastModelPath = settings.modelPath;
    if (!settings.autoIndexEnabled) autoState = 'off';
  } else if (lastAutoEnabled !== settings.autoIndexEnabled) {
    lastAutoEnabled = settings.autoIndexEnabled;
    lastModelPath = settings.modelPath;
    resetAutoFailure();
    clearAutoTimer();
    if (!settings.autoIndexEnabled) {
      autoState = 'off';
      autoStartPending = false;
      pendingSince = null;
    } else {
      if (lastScanInfo.pending > 0) pendingSince = now;
      if (autoState === 'starting' && workerState !== 'running' && workerState !== 'paused') {
        autoStartPending = false;
      }
    }
  } else if (settings.autoIndexEnabled && lastModelPath !== settings.modelPath) {
    lastModelPath = settings.modelPath;
    resetAutoFailure();
    if (lastScanInfo.pending > 0) pendingSince = now;
    if (autoState === 'starting' && workerState !== 'running' && workerState !== 'paused') {
      autoStartPending = false;
    }
  }

  if (drive) {
    const started = evaluateAuto(now, workerState, settings);
    if (started) {
      const afterStatus = safeEmbedStatus();
      const after = consumeWorkerStatus(afterStatus, true, now, settings);
      workerState = after;
      if (after === 'done' || after === 'error') {
        autoStartPending = false;
        scheduleRescanAfterWorker();
        if (after === 'error') {
          const msg = typeof afterStatus.message === 'string' && afterStatus.message.trim()
            ? clip(afterStatus.message, 500)
            : '索引进程启动失败';
          recordAutoFailure(msg, settings, now);
        } else {
          autoState = 'idle';
          clearAutoTimer();
        }
      }
    }
  }

  const state = composeState(workerState, settings.autoIndexEnabled, lastScanInfo);
  lastState = state;
  return state;
}

function commitScanInfo(info: ScanInfo, epoch: number): IndexWatchState {
  const now = Date.now();
  if (epoch !== lifecycleEpoch) {
    // stopIndexWatch 之后落地的旧扫描：只留快照，不注册任何新定时器。
    lastScanInfo = info;
    scanningFlag = false;
    const status = safeEmbedStatus();
    const settings = safeReadSettings();
    const state = composeState(status.state, settings.autoIndexEnabled, info);
    lastState = state;
    return state;
  }

  lastScanInfo = info;
  scanningFlag = false;
  if (settleRescanNeeded && scanStartedAt >= settleRescanSince) {
    settleRescanNeeded = false;
    clearRescanTimer();
  }
  const activeWorker = lastWorkerState === 'running' || lastWorkerState === 'paused';
  if (!info.ok) {
    pendingSignature = '';
    pendingSince = null;
    resetAutoFailure();
    if (!activeWorker) autoStartPending = false;
  } else if (info.pending === 0) {
    pendingSignature = '';
    pendingSince = null;
    resetAutoFailure();
    if (!activeWorker) autoStartPending = false;
  } else if (info.pendingSignature !== pendingSignature) {
    pendingSignature = info.pendingSignature;
    pendingSince = now;
    resetAutoFailure();
    if (!activeWorker) autoStartPending = false;
  } else if (pendingSince === null) {
    pendingSince = now;
  }

  const drive = schedulerEnabled && epoch === lifecycleEpoch;
  const state = refreshRuntime(now, drive);
  if (state) return state;
  const fallbackSettings = safeReadSettings();
  const fallback = composeState(lastWorkerState, fallbackSettings.autoIndexEnabled, info);
  lastState = fallback;
  return fallback;
}

function requestScan(): Promise<IndexWatchState> {
  if (scanPromise) return scanPromise;
  scanningFlag = true;
  scanStartedAt = Date.now();
  scanEpoch = lifecycleEpoch;
  if (lastState) {
    lastState = {
      ...lastState,
      scanning: true,
      message: '正在检查索引变化…',
      updatedAt: new Date().toISOString(),
    };
  }
  const epoch = scanEpoch;
  const p = (async (): Promise<IndexWatchState> => {
    let info: ScanInfo;
    try {
      info = await performScan();
    } catch (err) {
      info = failureScanInfo(`检查索引变化失败：${errorText(err)}`);
    }
    try {
      return commitScanInfo(info, epoch);
    } catch (err) {
      return commitScanInfo(failureScanInfo(`检查索引变化失败：${errorText(err)}`), epoch);
    }
  })();
  scanPromise = p;
  const cleanup = (): void => {
    if (scanPromise === p) scanPromise = null;
    scanningFlag = false;
    if (scanQueued) {
      scanQueued = false;
      void requestScan().catch(() => { /* requestScan 已兜底 */ });
      return;
    }
    if (lastState) {
      lastState = { ...lastState, scanning: false };
    }
  };
  void p.then(cleanup, cleanup);
  return p;
}

function enqueueBackgroundScan(): void {
  if (scanPromise) {
    scanQueued = true;
    return;
  }
  void requestScan().catch(() => { /* requestScan 已兜底 */ });
}

function desiredWatchRoots(): { signature: string; roots: Array<{ key: string; root: string }> } {
  let map: Record<string, string>;
  try {
    map = getEmbedRoots() || {};
  } catch {
    return { signature: '', roots: [] };
  }
  const byKey = new Map<string, { id: string; root: string }>();
  for (const id of Object.keys(map)) {
    const raw = map[id];
    if (typeof raw !== 'string' || !raw.trim()) continue;
    let abs = '';
    try {
      abs = path.resolve(raw.trim());
    } catch {
      continue;
    }
    const key = process.platform === 'win32' ? abs.toLowerCase() : abs;
    if (!byKey.has(key)) byKey.set(key, { id, root: abs });
  }
  const roots = Array.from(byKey.entries()).map(([key, v]) => ({ key, root: v.root }));
  const signature = Array.from(byKey.entries())
    .map(([key, v]) => `${v.id}=${key}`)
    .sort()
    .join('|');
  return { signature, roots };
}

function closeWatchers(): void {
  for (const watcher of watchers.values()) {
    try {
      watcher.close();
    } catch {
      /* ignore */
    }
  }
  watchers.clear();
}

function armWatchers(): boolean {
  const { signature, roots } = desiredWatchRoots();
  const changed = signature !== watchedSignature;
  if (changed) {
    closeWatchers();
    watchedSignature = signature;
  }
  for (const { key, root } of roots) {
    if (watchers.has(key)) continue;
    try {
      const watcher = fs.watch(root, { recursive: true, persistent: false }, () => {
        if (!watchActive) return;
        scheduleDebouncedScan();
      });
      watcher.on('error', () => {
        try {
          watcher.close();
        } catch {
          /* ignore */
        }
        if (watchers.get(key) === watcher) {
          watchers.delete(key);
          watchedSignature = '';
        }
      });
      watchers.set(key, watcher);
    } catch {
      /* 目录不存在 / 平台不支持 recursive：忽略，依靠 heartbeat 与 60s 全量扫描 */
    }
  }
  return changed;
}

function scheduleDebouncedScan(): void {
  if (!watchActive) return;
  if (debounceTimer) clearTimeout(debounceTimer);
  const epoch = lifecycleEpoch;
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    if (!watchActive || epoch !== lifecycleEpoch) return;
    enqueueBackgroundScan();
  }, WATCH_DEBOUNCE_MS);
  unrefTimer(debounceTimer);
}

function heartbeat(): void {
  if (!watchActive) return;
  try {
    const rootsChanged = armWatchers();
    refreshRuntime(Date.now(), schedulerEnabled);
    if (rootsChanged) enqueueBackgroundScan();
  } catch {
    /* heartbeat 不能因单个异常停掉；下个周期重试 */
  }
}

export async function getIndexWatchState(forceScan: boolean = false): Promise<IndexWatchState> {
  if (!forceScan && lastScanInfo && lastState) {
    try {
      const state = refreshRuntime(Date.now(), schedulerEnabled);
      if (state) return state;
    } catch {
      /* 返回最近一次缓存快照 */
    }
    return { ...lastState, projects: lastState.projects.map((p) => ({ ...p })) };
  }
  return requestScan();
}

export function startIndexWatch(): void {
  if (watchActive) {
    armWatchers();
    return;
  }
  watchActive = true;
  schedulerEnabled = true;
  const settings = safeReadSettings();
  if (lastAutoEnabled === null || lastModelPath === null) {
    lastAutoEnabled = settings.autoIndexEnabled;
    lastModelPath = settings.modelPath;
  }
  autoState = settings.autoIndexEnabled ? 'idle' : 'off';
  armWatchers();
  if (scanPromise) scanQueued = true;
  else void requestScan().catch(() => { /* requestScan 已兜底 */ });

  if (!heartbeatTimer) {
    heartbeatTimer = setInterval(heartbeat, HEARTBEAT_MS);
    unrefTimer(heartbeatTimer);
  }
  if (!fallbackTimer) {
    fallbackTimer = setInterval(() => {
      if (!watchActive) return;
      enqueueBackgroundScan();
    }, FALLBACK_SCAN_MS);
    unrefTimer(fallbackTimer);
  }
}

export function stopIndexWatch(): void {
  watchActive = false;
  schedulerEnabled = false;
  lifecycleEpoch += 1;
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = null;
  if (heartbeatTimer) clearInterval(heartbeatTimer);
  heartbeatTimer = null;
  if (fallbackTimer) clearInterval(fallbackTimer);
  fallbackTimer = null;
  clearAutoTimer();
  clearRescanTimer();
  closeWatchers();
  watchedSignature = '';
  scanQueued = false;
  pendingSince = null;
  pendingSignature = '';
  settleRescanNeeded = false;
  autoStartPending = false;
  resetAutoFailure();
  scanningFlag = false;
  const settings = safeReadSettings();
  autoState = settings.autoIndexEnabled ? 'idle' : 'off';
  if (lastScanInfo) {
    try {
      refreshRuntime(Date.now(), false);
    } catch {
      /* ignore */
    }
  }
  if (lastState) lastState = { ...lastState, scanning: false };
}
