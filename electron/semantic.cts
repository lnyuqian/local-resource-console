import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { app } from 'electron';
import { isEmbedWorkerActive, readEmbedSettings } from './embed.cjs';

/**
 * 语义查询工作进程（tools/semantic_query.py）的单例懒加载管理器。
 *
 * 只负责「文本 → 768 维向量」：不写 IPC、不做搜索打分。
 * 模型只在首次调用 semanticEncodeQuery 时加载一次；并发调用共享同一次启动。
 */
export interface SemanticWorkerStatus {
  ready: boolean;
  loading: boolean;
  message?: string;
  pid?: number;
  idleTimeoutMs?: number;
  lastUsedAt?: string;
  unloadedAt?: string;
  unloadReason?: string;
}

const EMBED_DIM = 768;
const MAX_QUERY_CHARS = 2000;
const READY_TIMEOUT_MS = 300_000;
const QUERY_TIMEOUT_MS = 60_000;
/** 子进程日志只保留尾部约 8KB，避免长输出常驻内存 */
const LOG_TAIL_LIMIT = 8 * 1024;
/** 失败时附在 Error.message 里的日志字符数 */
const ERROR_LOG_CHARS = 500;
/** 单行 stdout 超过该长度仍无换行时按噪音截断，防止内存无限增长 */
const MAX_STDOUT_BUFFER = 1024 * 1024;
/** 已在该误差内单位化的向量原样返回，避免无意义的末位浮点改动 */
const NORMALIZED_EPS = 1e-6;
/** 语义文本模型空闲多久后自动卸载释放内存（毫秒）；LRC_SEMANTIC_IDLE_MS=0 关闭自动卸载。 */
const DEFAULT_IDLE_UNLOAD_MS = 120_000;

function idleUnloadMs(): number {
  const raw = Number(process.env.LRC_SEMANTIC_IDLE_MS);
  if (Number.isFinite(raw) && raw >= 0) return Math.floor(raw);
  return DEFAULT_IDLE_UNLOAD_MS;
}

interface PendingRequest {
  resolve: (vector: number[]) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

interface WorkerHandle {
  child: ChildProcessWithoutNullStreams;
  python: string;
  ready: boolean;
  /** 已失败或已主动停止：后续事件全部忽略，防止旧进程覆盖新进程状态 */
  dead: boolean;
  startupDone: boolean;
  loadTimer: NodeJS.Timeout | null;
  /** 'exit' 已到达但 stdio 可能还没排空：等 close 收尾，超时则兜底收口 */
  pendingExit: string | null;
  exitFallback: NodeJS.Timeout | null;
  stdoutBuffer: string;
  /** 子进程 stderr + 非 JSON stdout 行的尾部 */
  logTail: string;
  resolveReady: () => void;
  rejectReady: (error: Error) => void;
}

let current: WorkerHandle | null = null;
let startupPromise: Promise<void> | null = null;
let statusMessage: string | undefined;
let nextRequestId = 1;
const pending = new Map<number, PendingRequest>();
let idleTimer: NodeJS.Timeout | null = null;
let lastUsedAt = '';
let unloadedAt = '';
let unloadReason = '';

function clearIdleTimer(): void {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
}

/** 每次查询结束后调用：按最近一次使用时间重新计时空闲卸载。 */
function armIdleTimer(): void {
  clearIdleTimer();
  const ms = idleUnloadMs();
  if (ms <= 0) return;
  const worker = current;
  if (!worker || worker.dead || !worker.ready) return;
  idleTimer = setTimeout(() => {
    idleTimer = null;
    const w = current;
    if (!w || w.dead || !w.ready || pending.size > 0) return;
    unloadedAt = new Date().toISOString();
    unloadReason = `空闲 ${Math.max(1, Math.round(ms / 1000))} 秒自动释放`;
    stopSemanticWorker('idle');
  }, ms);
  idleTimer.unref?.();
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 模型目录：优先「项目设置 → 嵌入模型」，未保存时回退环境变量 LRC_EMBED_MODEL */
function resolveModelDir(): string {
  let fromSettings = '';
  try {
    fromSettings = (readEmbedSettings().modelPath || '').trim();
  } catch {
    fromSettings = '';
  }
  return fromSettings || (process.env.LRC_EMBED_MODEL || '').trim();
}

/**
 * 按约定顺序定位查询编码服务脚本，取第一个存在的候选路径。
 * 打包后 script 可能需要从 asar.unpacked 或 resourcesPath 中读取。
 */
function resolveSemanticScript(): string {
  const candidates: string[] = [];
  const add = (build: () => string): void => {
    try {
      candidates.push(build());
    } catch {
      /* 某些运行环境取不到对应根目录，跳过该候选 */
    }
  };
  add(() => path.join(app.getAppPath(), 'tools', 'semantic_query.py'));
  add(() => path.join(process.resourcesPath ?? '', 'tools', 'semantic_query.py'));
  add(() => path.join(process.resourcesPath ?? '', 'app.asar.unpacked', 'tools', 'semantic_query.py'));
  add(() => path.resolve(__dirname, '..', 'tools', 'semantic_query.py'));
  add(() => path.join(path.dirname(process.execPath), 'tools', 'semantic_query.py'));
  add(() => path.join(path.dirname(process.execPath), '..', '..', 'tools', 'semantic_query.py'));

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      /* 继续尝试下一个候选路径 */
    }
  }
  throw new Error('找不到 tools/semantic_query.py（打包时需把该文件一并包含）');
}

function resolvePython(): string {
  return (process.env.LRC_PYTHON || '').trim() || 'python';
}

function appendLogTail(worker: WorkerHandle, chunk: string): void {
  if (!chunk) return;
  const combined = worker.logTail + chunk;
  worker.logTail = combined.length > LOG_TAIL_LIMIT ? combined.slice(-LOG_TAIL_LIMIT) : combined;
}

function tailExcerpt(tail: string, limit: number): string {
  const cleaned = tail.replace(/\r\n/g, '\n').trim();
  if (!cleaned) return '';
  return cleaned.length > limit ? `…${cleaned.slice(-limit)}` : cleaned;
}

/**
 * 统一失败出口：stderr 只打印简短错误 + 子进程日志末尾几行；
 * 返回给调用方的 Error.message 末尾附带最后约 500 字符日志，便于界面直接显示原因。
 */
function buildWorkerError(message: string, tail: string): Error {
  const excerpt = tailExcerpt(tail, ERROR_LOG_CHARS);
  console.error(`[semantic] ${message}`);
  const lines = tail
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .slice(-5);
  for (const line of lines) {
    console.error(`[semantic] ${line.length > 240 ? `…${line.slice(-240)}` : line}`);
  }
  return new Error(excerpt ? `${message}\n${excerpt}` : message);
}

function rejectAllPending(error: Error): void {
  for (const [id, request] of pending) {
    pending.delete(id);
    clearTimeout(request.timer);
    request.reject(error);
  }
}

/** 先礼貌关闭 stdin，再结束子进程；失败只忽略（进程可能已自行退出） */
function terminateChild(worker: WorkerHandle): void {
  try {
    worker.child.stdin.end();
  } catch {
    /* stdin 可能已关闭 */
  }
  try {
    worker.child.kill();
  } catch {
    /* 进程可能已退出 */
  }
}

/**
 * 子进程失败（fatal / 意外退出 / error / 加载超时 / 输入流错误）的统一处理：
 * 清状态、唤醒并拒绝所有等待者、拒绝全部 pending、结束子进程。
 * 只处理当前活跃 worker；迟到的旧进程事件直接忽略。
 */
function failWorker(worker: WorkerHandle, message: string): void {
  if (worker.dead || current !== worker) return;
  worker.dead = true;
  clearIdleTimer();
  if (worker.loadTimer) {
    clearTimeout(worker.loadTimer);
    worker.loadTimer = null;
  }
  if (worker.exitFallback) {
    clearTimeout(worker.exitFallback);
    worker.exitFallback = null;
  }
  const error = buildWorkerError(message, worker.logTail);
  current = null;
  startupPromise = null;
  statusMessage = message;
  if (!worker.startupDone) {
    worker.startupDone = true;
    worker.rejectReady(error);
  }
  rejectAllPending(error);
  terminateChild(worker);
}

/**
 * 把响应向量校验为 768 维有限数值数组，并保证单位长度。
 * 服务端通常已归一化；仅当模长明显偏离 1 时补做 L2 归一化。
 */
function normalizeVector(raw: unknown): number[] | null {
  if (!Array.isArray(raw) || raw.length !== EMBED_DIM) return null;
  const vector = new Array<number>(EMBED_DIM);
  let sumSquares = 0;
  for (let i = 0; i < EMBED_DIM; i += 1) {
    const value: unknown = raw[i];
    if (typeof value !== 'number' || !Number.isFinite(value)) return null;
    vector[i] = value;
    sumSquares += value * value;
  }
  const norm = Math.sqrt(sumSquares);
  if (!Number.isFinite(norm) || norm <= 1e-12) return null;
  if (Math.abs(norm - 1) > NORMALIZED_EPS) {
    for (let i = 0; i < EMBED_DIM; i += 1) vector[i] /= norm;
  }
  return vector;
}

function handleReady(worker: WorkerHandle): void {
  if (worker.dead || worker.ready) return;
  worker.ready = true;
  if (worker.loadTimer) {
    clearTimeout(worker.loadTimer);
    worker.loadTimer = null;
  }
  if (current === worker) {
    startupPromise = null;
    statusMessage = undefined;
  }
  if (!worker.startupDone) {
    worker.startupDone = true;
    worker.resolveReady();
  }
}

function handleResponse(worker: WorkerHandle, message: Record<string, unknown>): void {
  if (worker.dead) return;
  const id = message.id;
  if (typeof id !== 'number' || !Number.isFinite(id)) return;
  const request = pending.get(id);
  if (!request) return;
  pending.delete(id);
  clearTimeout(request.timer);

  if (message.ok === true) {
    const vector = normalizeVector(message.vector);
    if (!vector) {
      request.reject(new Error(`语义查询返回的向量无效：需要 ${EMBED_DIM} 维有限数值数组`));
      return;
    }
    request.resolve(vector);
    return;
  }
  const detail = typeof message.error === 'string' && message.error.trim()
    ? message.error.trim()
    : '语义查询失败';
  request.reject(new Error(detail));
}

/** 处理 stdout 上的一行：ready / fatal / 带 id 的响应；其余作为日志噪音收进尾部 */
function handleLine(worker: WorkerHandle, rawLine: string): void {
  if (worker.dead) return;
  const line = rawLine.replace(/\r$/, '').trim();
  if (!line) return;

  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    appendLogTail(worker, `${line}\n`);
    return;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    appendLogTail(worker, `${line}\n`);
    return;
  }
  const message = parsed as Record<string, unknown>;
  if (message.type === 'ready') {
    handleReady(worker);
    return;
  }
  if (message.type === 'fatal') {
    const detail = typeof message.error === 'string' && message.error.trim()
      ? message.error.trim()
      : '未知错误';
    failWorker(worker, `语义查询服务加载失败：${detail}`);
    return;
  }
  if (typeof message.id === 'number' && Number.isFinite(message.id)) {
    handleResponse(worker, message);
    return;
  }
  appendLogTail(worker, `${line}\n`);
}

/** stdout 按行缓冲：处理 chunk 拆行、粘行，以及末尾没有换行的残留行 */
function handleStdout(worker: WorkerHandle, chunk: string): void {
  if (worker.dead || current !== worker) return;
  worker.stdoutBuffer += chunk;
  let newlineIndex = worker.stdoutBuffer.indexOf('\n');
  while (newlineIndex >= 0) {
    const line = worker.stdoutBuffer.slice(0, newlineIndex);
    worker.stdoutBuffer = worker.stdoutBuffer.slice(newlineIndex + 1);
    handleLine(worker, line);
    if (worker.dead || current !== worker) return;
    newlineIndex = worker.stdoutBuffer.indexOf('\n');
  }
  if (worker.stdoutBuffer.length > MAX_STDOUT_BUFFER) {
    appendLogTail(worker, worker.stdoutBuffer.slice(-4096));
    worker.stdoutBuffer = '';
  }
}

function flushStdoutBuffer(worker: WorkerHandle): void {
  if (!worker.stdoutBuffer) return;
  const rest = worker.stdoutBuffer;
  worker.stdoutBuffer = '';
  if (rest.trim()) handleLine(worker, rest);
}

/**
 * 取得可用的工作进程；首次调用时同步完成配置校验并发起 spawn，
 * 随后返回等待 ready 的 Promise。并发调用复用同一个 startupPromise。
 */
function ensureWorker(): Promise<void> {
  if (current && current.ready && !current.dead) return Promise.resolve();
  if (startupPromise) return startupPromise;
  if (isEmbedWorkerActive()) {
    const message = '索引任务正在运行，为避免内存不足已暂缓语义查询；请等索引完成或暂停后再试';
    statusMessage = message;
    throw new Error(message);
  }

  const rawModelDir = resolveModelDir();
  if (!rawModelDir) {
    const message = '未配置嵌入模型目录，请在「项目设置 → 嵌入模型」中填写模型文件夹路径';
    statusMessage = message;
    throw new Error(message);
  }
  let modelDir = rawModelDir;
  try {
    // 子进程 cwd 会切到脚本上级目录，相对路径先按应用当前目录解析成绝对路径
    modelDir = path.resolve(rawModelDir);
  } catch {
    modelDir = rawModelDir;
  }
  let stat: fs.Stats;
  try {
    stat = fs.statSync(modelDir);
  } catch {
    const message = `嵌入模型目录不存在：${modelDir}（请检查「项目设置 → 嵌入模型」）`;
    statusMessage = message;
    throw new Error(message);
  }
  if (!stat.isDirectory()) {
    const message = `嵌入模型路径不是文件夹：${modelDir}（请检查「项目设置 → 嵌入模型」）`;
    statusMessage = message;
    throw new Error(message);
  }

  let script: string;
  try {
    script = resolveSemanticScript();
  } catch (error) {
    statusMessage = errorMessage(error);
    throw error;
  }

  const python = resolvePython();
  if (path.isAbsolute(python) && !fs.existsSync(python)) {
    const message = `Python 不存在：${python}（请检查环境变量 LRC_PYTHON 或 Python 安装路径）`;
    statusMessage = message;
    throw new Error(message);
  }

  let child: ChildProcessWithoutNullStreams;
  try {
    child = spawn(python, [script, '--model', modelDir], {
      cwd: path.resolve(path.dirname(script), '..'),
      env: {
        ...process.env,
        PYTHONIOENCODING: 'utf-8',
        PYTHONUNBUFFERED: '1',
        EMBED_INDEX_FORCE_TEXT: '1',
        EMBED_INDEX_DEVICE: (process.env.EMBED_INDEX_DEVICE || 'cpu'),
        HF_HUB_DISABLE_PROGRESS_BARS: '1',
        TRANSFORMERS_VERBOSITY: 'error',
      },
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (error) {
    const message = `无法启动语义查询服务（${python}）：${errorMessage(error)}`;
    statusMessage = message;
    console.error(`[semantic] ${message}`);
    throw new Error(message);
  }

  const worker: WorkerHandle = {
    child,
    python,
    ready: false,
    dead: false,
    startupDone: false,
    loadTimer: null,
    pendingExit: null,
    exitFallback: null,
    stdoutBuffer: '',
    logTail: '',
    resolveReady: () => {},
    rejectReady: () => {},
  };
  const promise = new Promise<void>((resolve, reject) => {
    worker.resolveReady = resolve;
    worker.rejectReady = reject;
  });
  // 调用方仍通过 await 收到拒绝；这里额外挂一个空 catch，防止无等待者时触发 unhandledRejection
  void promise.catch(() => {});

  current = worker;
  startupPromise = promise;
  statusMessage = '正在加载语义模型…';
  unloadedAt = '';
  unloadReason = '';
  clearIdleTimer();

  worker.loadTimer = setTimeout(() => {
    if (worker.dead || current !== worker || worker.ready) return;
    failWorker(worker, '语义模型加载超时（300 秒），请检查模型目录、内存/显存与 Python 环境');
  }, READY_TIMEOUT_MS);

  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => handleStdout(worker, String(chunk)));
  child.stderr.on('data', (chunk: string) => {
    if (worker.dead || current !== worker) return;
    appendLogTail(worker, String(chunk));
  });
  // 进程退出时管道可能被对端关闭，这些错误由 exit/error 统一收口
  child.stdout.on('error', () => {});
  child.stderr.on('error', () => {});
  child.stdin.on('error', (error: Error) => {
    if (worker.dead || current !== worker) return;
    failWorker(worker, `语义查询服务输入流出错：${error.message}`);
  });
  child.on('error', (error: Error) => {
    if (worker.dead || current !== worker) return;
    failWorker(worker, `启动或运行语义查询服务失败（${worker.python}）：${error.message}`);
  });
  child.on('exit', (code: number | null, signal: NodeJS.Signals | null) => {
    if (worker.dead || current !== worker) return;
    const reason = signal ? `信号 ${signal}` : `退出码 ${code ?? '未知'}`;
    worker.pendingExit = `语义查询服务意外退出（${reason}）`;
    // exit 可能早于 stdout 最后一块数据：等 close 把残留行（例如没有换行的 fatal）处理完；
    // 若管道被孙进程占用迟迟不 close，则由短定时器兜底收口，避免 pending 永久悬挂
    worker.exitFallback = setTimeout(() => {
      if (worker.dead || current !== worker) return;
      flushStdoutBuffer(worker);
      if (worker.dead || current !== worker) return;
      failWorker(worker, worker.pendingExit ?? '语义查询服务意外退出');
    }, 200);
  });
  child.on('close', () => {
    if (worker.dead || current !== worker) return;
    if (!worker.pendingExit) return;
    flushStdoutBuffer(worker);
    if (worker.dead || current !== worker) return;
    failWorker(worker, worker.pendingExit);
  });

  return promise;
}

function sendEncode(query: string): Promise<number[]> {
  return new Promise<number[]>((resolve, reject) => {
    const worker = current;
    if (!worker || worker.dead || !worker.ready || !worker.child.stdin.writable) {
      reject(new Error('语义查询服务未就绪，请重试'));
      return;
    }
    const id = nextRequestId;
    nextRequestId = nextRequestId >= Number.MAX_SAFE_INTEGER ? 1 : nextRequestId + 1;
    const timer = setTimeout(() => {
      const request = pending.get(id);
      if (!request) return;
      pending.delete(id);
      request.reject(new Error('语义查询超时（60 秒内未返回结果）'));
    }, QUERY_TIMEOUT_MS);
    pending.set(id, { resolve, reject, timer });

    try {
      const line = `${JSON.stringify({ id, op: 'encode', query })}\n`;
      worker.child.stdin.write(line, (error?: Error | null) => {
        if (!error) return;
        const request = pending.get(id);
        if (!request) return;
        pending.delete(id);
        clearTimeout(request.timer);
        request.reject(new Error(`语义查询请求发送失败：${error.message}`));
      });
    } catch (error) {
      const request = pending.get(id);
      if (request) {
        pending.delete(id);
        clearTimeout(request.timer);
        reject(new Error(`语义查询请求发送失败：${errorMessage(error)}`));
      }
    }
  });
}

/** 返回工作进程当前状态（每次返回新对象，避免外部修改内部状态） */
export function semanticWorkerStatus(): SemanticWorkerStatus {
  const worker = current;
  const ready = worker !== null && worker.ready && !worker.dead;
  const loading = worker !== null && !worker.ready && !worker.dead;
  const status: SemanticWorkerStatus = { ready, loading, idleTimeoutMs: idleUnloadMs() };
  if (statusMessage) status.message = statusMessage;
  if (worker && (ready || loading)) {
    const pid = worker.child.pid;
    if (typeof pid === 'number' && Number.isFinite(pid)) status.pid = pid;
  }
  if (lastUsedAt) status.lastUsedAt = lastUsedAt;
  if (!ready && !loading && unloadedAt) {
    status.unloadedAt = unloadedAt;
    if (unloadReason) status.unloadReason = unloadReason;
  }
  return status;
}

/**
 * 文本 → 768 维语义向量。
 * 首次调用会启动常驻 Python 工作进程并等待模型加载完成（最多 300 秒）；
 * 之后每条查询独立 60 秒超时。并发调用共享同一个启动 Promise 与同一个子进程。
 * 输入：trim 后为空报错；超过 2000 字符直接拒绝（不静默截断）。
 */
export async function semanticEncodeQuery(text: string): Promise<number[]> {
  if (typeof text !== 'string') throw new Error('请输入语义搜索内容');
  const query = text.trim();
  if (!query) throw new Error('请输入语义搜索内容');
  if (query.length > MAX_QUERY_CHARS) {
    throw new Error(`语义搜索内容不能超过 ${MAX_QUERY_CHARS} 个字符（当前 ${query.length} 个字符）`);
  }
  try {
    await ensureWorker();
    return await sendEncode(query);
  } finally {
    lastUsedAt = new Date().toISOString();
    armIdleTimer();
  }
}

/**
 * 主动停止并清除状态；不打印错误日志。
 * pending 与等待启动的调用会收到「语义查询服务已停止」的拒绝；下次调用会重新 spawn。
 */
export function stopSemanticWorker(reason: 'manual' | 'idle' | 'index' = 'manual'): void {
  const worker = current;
  clearIdleTimer();
  current = null;
  startupPromise = null;
  statusMessage = undefined;
  if (reason === 'index') {
    unloadedAt = new Date().toISOString();
    unloadReason = '为索引任务释放内存';
  }
  const stopError = new Error('语义查询服务已停止');
  if (worker && !worker.dead) {
    worker.dead = true;
    if (worker.loadTimer) {
      clearTimeout(worker.loadTimer);
      worker.loadTimer = null;
    }
    if (worker.exitFallback) {
      clearTimeout(worker.exitFallback);
      worker.exitFallback = null;
    }
    if (!worker.startupDone) {
      worker.startupDone = true;
      worker.rejectReady(stopError);
    }
  }
  rejectAllPending(stopError);
  if (worker) terminateChild(worker);
}
