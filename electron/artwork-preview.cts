import { app } from 'electron';
import { spawn } from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

/**
 * 设计稿缩略图（PSD / PSB / AI / EPS）的本地生成与缓存。
 *
 * 只有渲染层显式传入 { artworkPreview: true }（项目设置页签里的「缩略图」开关打开）才会调用；
 * 默认关闭时仍沿用 assets.cts 原来的系统缩略图路径。生成过程不联网，不启动任何 GUI 应用：
 * - PSD/PSB：tools/artwork_preview.py 用 Pillow 读嵌入合并图，失败再用 ImageMagick；
 * - AI/EPS：Ghostscript（优先 GIMP 自带的 libgs DLL，其次 PATH/注册目录里的 gswin64c）。
 * 预览 PNG 写入 <userData>/cache/artwork-preview，键包含路径、大小、mtime，源文件变化自动换键。
 */

export const ARTWORK_PREVIEW_EXTS = new Set(['.psd', '.psb', '.ai', '.eps']);

export interface ArtworkPreviewResult {
  ok: boolean;
  dataUrl?: string;
  width?: number;
  height?: number;
  source?: string;
  message?: string;
  cached?: boolean;
}

const PREVIEW_VERSION = 'artwork-preview-v1';
const CACHE_MAX_ENTRIES = 320;
const CACHE_KEEP_ENTRIES = 256;
const PREVIEW_CONCURRENCY = 2;

const pendingByKey = new Map<string, Promise<ArtworkPreviewResult>>();
let activeWorkers = 0;
const waiters: Array<() => void> = [];

function cacheDir(): string {
  return path.join(app.getPath('userData'), 'cache', 'artwork-preview');
}

function maxPreviewSize(): number {
  const raw = Number(process.env.LRC_ARTWORK_PREVIEW_MAX);
  if (Number.isFinite(raw) && raw > 0) return Math.max(256, Math.min(1536, Math.round(raw)));
  return 768;
}

function helperTimeoutMs(): number {
  const raw = Number(process.env.LRC_ARTWORK_PREVIEW_TIMEOUT_MS);
  if (Number.isFinite(raw) && raw > 0) return Math.max(5000, Math.min(120000, Math.round(raw)));
  return 45000;
}

function previewScriptPath(): string | null {
  const candidates = [
    path.join(app.getAppPath(), 'tools', 'artwork_preview.py'),
    path.join(process.resourcesPath ?? '', 'tools', 'artwork_preview.py'),
    path.join(process.resourcesPath ?? '', 'app.asar.unpacked', 'tools', 'artwork_preview.py'),
    path.join(__dirname, '..', 'tools', 'artwork_preview.py'),
    path.resolve(__dirname, '..', '..', 'tools', 'artwork_preview.py'),
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
    } catch { /* try next */ }
  }
  return null;
}

function pythonPath(): string {
  return (process.env.LRC_PYTHON || '').trim() || 'python';
}

export function isArtworkPreviewExt(fileNameOrPath: string): boolean {
  return ARTWORK_PREVIEW_EXTS.has(path.extname(fileNameOrPath).toLowerCase());
}

function cacheKey(absPath: string, stat: fs.Stats, maxSize: number): string {
  const signature = [PREVIEW_VERSION, maxSize, path.resolve(absPath).toLowerCase(), stat.size, stat.mtimeMs].join('|');
  return crypto.createHash('sha1').update(signature).digest('hex');
}

async function acquireSlot(): Promise<void> {
  if (activeWorkers < PREVIEW_CONCURRENCY) {
    activeWorkers += 1;
    return;
  }
  await new Promise<void>((resolve) => waiters.push(resolve));
}

function releaseSlot(): void {
  const next = waiters.shift();
  if (next) next(); // hand the permit directly to the next waiter
  else activeWorkers = Math.max(0, activeWorkers - 1);
}

function pruneCache(dir: string): void {
  try {
    const entries = fs.readdirSync(dir);
    const stems = new Set<string>();
    for (const name of entries) {
      const match = /^([a-f0-9]{40})\.(png|json)$/.exec(name);
      if (match) stems.add(match[1]);
    }
    if (stems.size <= CACHE_MAX_ENTRIES) return;
    const withTimes = Array.from(stems).map((stem) => {
      let time = 0;
      for (const ext of ['png', 'json']) {
        try { time = Math.max(time, fs.statSync(path.join(dir, `${stem}.${ext}`)).mtimeMs); } catch { /* missing half */ }
      }
      return { stem, time };
    }).sort((a, b) => b.time - a.time);
    for (const old of withTimes.slice(CACHE_KEEP_ENTRIES)) {
      for (const ext of ['png', 'json']) {
        try { fs.unlinkSync(path.join(dir, `${old.stem}.${ext}`)); } catch { /* ignore */ }
      }
    }
  } catch { /* cache pruning is best effort */ }
}

function readCached(dir: string, key: string): ArtworkPreviewResult | null {
  try {
    const meta = JSON.parse(fs.readFileSync(path.join(dir, `${key}.json`), 'utf8')) as { width?: unknown; height?: unknown; source?: unknown };
    const width = Number(meta.width);
    const height = Number(meta.height);
    if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) return null;
    const png = fs.readFileSync(path.join(dir, `${key}.png`));
    if (!png.length) return null;
    return {
      ok: true, dataUrl: `data:image/png;base64,${png.toString('base64')}`,
      width, height, source: typeof meta.source === 'string' ? meta.source : undefined, cached: true,
    };
  } catch {
    return null;
  }
}

interface HelperRun { ok: boolean; code?: number; stdout?: string; stderr?: string; message?: string; }

function runHelper(script: string, input: string, output: string, maxSize: number): Promise<HelperRun> {
  return new Promise((resolve) => {
    let settled = false;
    let stdout = '';
    let stderr = '';
    const finish = (result: HelperRun): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(pythonPath(), ['-B', script, '--input', input, '--output', output, '--max-size', String(maxSize)], {
        windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env },
      });
    } catch (err) {
      finish({ ok: false, message: `无法启动缩略图进程：${err instanceof Error ? err.message : String(err)}` });
      return;
    }
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* ignore */ }
      finish({ ok: false, message: '缩略图生成超时' });
    }, helperTimeoutMs());
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
      if (stdout.length > 262144) stdout = stdout.slice(-262144);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
      if (stderr.length > 16384) stderr = stderr.slice(-16384);
    });
    child.on('error', (err) => finish({ ok: false, message: `无法启动 Python：${err.message}` }));
    child.on('close', (code) => finish({ ok: true, code: code ?? -1, stdout, stderr }));
  });
}

function parseHelperResult(run: HelperRun): { ok: boolean; width?: number; height?: number; source?: string; message?: string } {
  if (!run.ok) return { ok: false, message: run.message || '缩略图生成失败' };
  const lines = (run.stdout || '').split(/\r?\n/);
  let line: string | undefined;
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    if (lines[index].startsWith('LRC_PREVIEW ')) { line = lines[index]; break; }
  }
  if (!line) {
    const detail = `${(run.stderr || '').trim()}`.slice(0, 180);
    return { ok: false, message: `缩略图脚本未返回结果（退出码 ${run.code ?? '?'}）${detail ? `：${detail}` : ''}` };
  }
  try {
    const parsed = JSON.parse(line.slice('LRC_PREVIEW '.length)) as Record<string, unknown>;
    if (parsed.ok !== true) return { ok: false, message: typeof parsed.message === 'string' ? parsed.message.slice(0, 300) : '无法生成该文件的缩略图' };
    const width = Number(parsed.width);
    const height = Number(parsed.height);
    if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
      return { ok: false, message: '缩略图尺寸无效' };
    }
    return { ok: true, width, height, source: typeof parsed.source === 'string' ? parsed.source : undefined };
  } catch (err) {
    return { ok: false, message: `缩略图结果无法解析：${err instanceof Error ? err.message : String(err)}` };
  }
}

async function generatePreview(absPath: string, dir: string, key: string, maxSize: number): Promise<ArtworkPreviewResult> {
  const script = previewScriptPath();
  if (!script) return { ok: false, message: '未找到 tools/artwork_preview.py（打包时需随 extraResources 一并包含）' };
  const tempOutput = path.join(dir, `.${key}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.png`);
  try {
    fs.mkdirSync(dir, { recursive: true });
    await acquireSlot();
    let run: HelperRun;
    try {
      run = await runHelper(script, absPath, tempOutput, maxSize);
    } finally {
      releaseSlot();
    }
    const parsed = parseHelperResult(run);
    if (!parsed.ok) return { ok: false, message: parsed.message };
    let png: Buffer;
    try {
      png = fs.readFileSync(tempOutput);
    } catch {
      return { ok: false, message: '缩略图输出文件未生成' };
    }
    if (png.length < 8 || png[0] !== 0x89 || png[1] !== 0x50 || png[2] !== 0x4e || png[3] !== 0x47) {
      return { ok: false, message: '缩略图输出不是有效 PNG' };
    }
    const finalPng = path.join(dir, `${key}.png`);
    const metaPath = path.join(dir, `${key}.json`);
    try {
      fs.writeFileSync(`${finalPng}.${process.pid}.tmp`, png);
      fs.renameSync(`${finalPng}.${process.pid}.tmp`, finalPng);
    } catch {
      fs.writeFileSync(finalPng, png);
    }
    try {
      fs.writeFileSync(metaPath, JSON.stringify({
        width: parsed.width, height: parsed.height, source: parsed.source || '', createdAt: new Date().toISOString(),
      }));
    } catch { /* metadata is only an optimization; PNG alone still works this session */ }
    pruneCache(dir);
    return {
      ok: true, dataUrl: `data:image/png;base64,${png.toString('base64')}`,
      width: parsed.width, height: parsed.height, source: parsed.source, cached: false,
    };
  } catch (err) {
    return { ok: false, message: `生成缩略图失败：${err instanceof Error ? err.message : String(err)}`.slice(0, 300) };
  } finally {
    try { fs.unlinkSync(tempOutput); } catch { /* already renamed or never created */ }
    try { fs.unlinkSync(`${path.join(dir, `${key}.png`)}.${process.pid}.tmp`); } catch { /* ignore */ }
  }
}

export async function getArtworkPreview(absPath: string): Promise<ArtworkPreviewResult> {
  const ext = path.extname(absPath).toLowerCase();
  if (!ARTWORK_PREVIEW_EXTS.has(ext)) return { ok: false, message: `不支持的缩略图格式：${ext || '未知'}` };
  let stat: fs.Stats;
  try { stat = fs.statSync(absPath); } catch { return { ok: false, message: '文件不存在' }; }
  if (!stat.isFile()) return { ok: false, message: '不是普通文件' };
  const maxSize = maxPreviewSize();
  const dir = cacheDir();
  const key = cacheKey(absPath, stat, maxSize);
  const cached = readCached(dir, key);
  if (cached) return cached;
  const existing = pendingByKey.get(key);
  if (existing) return existing;
  const job = generatePreview(absPath, dir, key, maxSize).finally(() => pendingByKey.delete(key));
  pendingByKey.set(key, job);
  return job;
}
