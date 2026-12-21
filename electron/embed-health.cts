import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { getEmbedRoots } from './assets.cjs';
import { defaultTagDefs, embedStatus, normalizeTagDefs, readEmbedSettings, tagDefsFile } from './embed.cjs';

export type EmbedHealthStatus = 'ok' | 'warn' | 'error';

export interface EmbedHealthCheck {
  id: string;
  label: string;
  status: EmbedHealthStatus;
  message: string;
  hint?: string;
}

export interface EmbedHealthResult {
  ok: boolean;
  checks: EmbedHealthCheck[];
  checkedAt: string;
}

interface ModuleProbe {
  ok: boolean;
  version?: string;
  error?: string;
}

interface CudaProbe {
  available: boolean;
  device?: string;
  torch?: string;
  compiled_cuda?: string;
  error?: string;
}

interface ParsedProbe {
  pythonVersion: string;
  executable: string;
  required: Record<string, ModuleProbe>;
  optional: Record<string, ModuleProbe>;
  cuda: CudaProbe;
}

type ExecError = NodeJS.ErrnoException & {
  killed?: boolean;
  signal?: string;
};

interface ExecOutcome {
  stdout: string;
  stderr: string;
  error: ExecError | null;
}

interface ProbeRun {
  command: string;
  outcome: ExecOutcome;
  parsed: ParsedProbe | null;
}

const REQUIRED_MODULES = ['numpy', 'torch', 'sentence_transformers'];
const OPTIONAL_MODULES = ['PIL', 'scipy', 'transformers'];
const PYTHON_HINT = '请安装可用的 Python（建议 3.10+）并加入 PATH，或把环境变量 LRC_PYTHON 设置为已安装依赖的 python.exe 完整路径。';
const DEPENDENCY_HINT = '请在所选 Python 环境中安装/修复运行依赖：numpy、torch、transformers、sentence-transformers（例如 pip install numpy torch transformers sentence-transformers），或把 LRC_PYTHON 指向已装好这些依赖的 Python。';

const PROBE_SCRIPT = [
  'import json, platform, sys, importlib, importlib.metadata',
  'required = ["numpy", "torch", "sentence_transformers"]',
  'optional = ["PIL", "scipy", "transformers"]',
  'result = {"python_version": platform.python_version(), "executable": sys.executable, "required": {}, "optional": {}, "cuda": {"available": False}}',
  'def probe(name):',
  '    try:',
  '        mod = importlib.import_module(name)',
  '        ver = getattr(mod, "__version__", None)',
  '        if not ver:',
  '            try:',
  '                ver = importlib.metadata.version(name)',
  '            except Exception:',
  '                ver = "installed"',
  '        return {"ok": True, "version": str(ver)}',
  '    except Exception as exc:',
  '        return {"ok": False, "error": type(exc).__name__ + ": " + str(exc)[:300]}',
  'for name in required:',
  '    result["required"][name] = probe(name)',
  'for name in optional:',
  '    result["optional"][name] = probe(name)',
  'try:',
  '    import torch',
  '    cuda_info = {"available": bool(torch.cuda.is_available())}',
  '    cuda_info["torch"] = str(getattr(torch, "__version__", ""))',
  '    cuda_info["compiled_cuda"] = str(getattr(getattr(torch, "version", None), "cuda", "") or "")',
  '    if cuda_info["available"]:',
  '        try:',
  '            cuda_info["device"] = str(torch.cuda.get_device_name(0))',
  '        except Exception:',
  '            pass',
  '    result["cuda"] = cuda_info',
  'except Exception as exc:',
  '    result["cuda"] = {"available": False, "error": type(exc).__name__ + ": " + str(exc)[:200]}',
  'print(json.dumps(result, ensure_ascii=True))',
].join('\n');

const EXPECTED_CHECKS: Array<{ id: string; label: string }> = [
  { id: 'model', label: '模型目录' },
  { id: 'python', label: 'Python 解释器' },
  { id: 'dependencies', label: '运行依赖' },
  { id: 'tags', label: '标签词表' },
  { id: 'resources', label: '项目资源目录' },
  { id: 'index', label: '索引状态' },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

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

function probeCommand(): string {
  return (process.env.LRC_PYTHON || '').trim() || 'python';
}

function execPythonProbe(command: string): Promise<ExecOutcome> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (outcome: ExecOutcome): void => {
      if (settled) return;
      settled = true;
      resolve(outcome);
    };
    try {
      execFile(
        command,
        ['-c', PROBE_SCRIPT],
        {
          windowsHide: true,
          timeout: 60000,
          maxBuffer: 2 * 1024 * 1024,
          env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
        },
        (err, stdout, stderr) => {
          finish({
            stdout: typeof stdout === 'string' ? stdout : String(stdout || ''),
            stderr: typeof stderr === 'string' ? stderr : String(stderr || ''),
            error: (err as ExecError | null) || null,
          });
        },
      );
    } catch (err) {
      finish({ stdout: '', stderr: '', error: err as ExecError });
    }
  });
}

function normalizeModuleProbe(raw: unknown): ModuleProbe {
  if (raw === true) return { ok: true };
  if (typeof raw === 'string') return { ok: true, version: clip(raw, 80) };
  if (isRecord(raw)) {
    const error = typeof raw.error === 'string' ? raw.error : '';
    if (raw.ok === false || (raw.ok !== true && error)) {
      return { ok: false, error: error || '导入失败' };
    }
    if (raw.ok === true || raw.version !== undefined) {
      const out: ModuleProbe = { ok: true };
      if (typeof raw.version === 'string' || typeof raw.version === 'number') {
        out.version = clip(String(raw.version), 80);
      }
      return out;
    }
  }
  return { ok: false, error: '未返回有效检测结果' };
}

function normalizeModuleMap(raw: unknown): Record<string, ModuleProbe> {
  const out: Record<string, ModuleProbe> = {};
  if (!isRecord(raw)) return out;
  for (const [name, value] of Object.entries(raw)) {
    out[name] = normalizeModuleProbe(value);
  }
  return out;
}

function parseProbe(stdout: string): ParsedProbe | null {
  const lines = String(stdout || '').split(/\r?\n/);
  let obj: Record<string, unknown> | null = null;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i].trim();
    if (!line.startsWith('{')) continue;
    try {
      const parsed: unknown = JSON.parse(line);
      if (isRecord(parsed) && (isRecord(parsed.required) || typeof parsed.python_version === 'string' || typeof parsed.pythonVersion === 'string')) {
        obj = parsed;
        break;
      }
    } catch {
      /* 扫描上一条以 { 开头的日志 */
    }
  }
  if (!obj) return null;
  const versionRaw = obj.python_version ?? obj.pythonVersion ?? obj.version ?? '';
  const executableRaw = obj.executable ?? obj.executablePath ?? '';
  const required = normalizeModuleMap(obj.required);
  const optionalRaw = obj.optional;
  const optional = isRecord(optionalRaw) ? normalizeModuleMap(optionalRaw) : {};
  if (!isRecord(optionalRaw)) {
    for (const name of OPTIONAL_MODULES) optional[name] = { ok: true };
  }
  let cuda: CudaProbe = { available: false };
  if (isRecord(obj.cuda)) {
    const c = obj.cuda;
    cuda = {
      available: c.available === true,
      device: typeof c.device === 'string' ? c.device : undefined,
      torch: typeof c.torch === 'string' ? c.torch : undefined,
      compiled_cuda: typeof c.compiled_cuda === 'string'
        ? c.compiled_cuda
        : (typeof c.cuda_version === 'string' ? c.cuda_version : undefined),
      error: typeof c.error === 'string' ? c.error : undefined,
    };
  }
  return {
    pythonVersion: typeof versionRaw === 'string' || typeof versionRaw === 'number' ? String(versionRaw) : '',
    executable: typeof executableRaw === 'string' ? executableRaw : '',
    required,
    optional,
    cuda,
  };
}

function describeExecFailure(command: string, outcome: ExecOutcome): { message: string; hint: string; summary: string } | null {
  const err = outcome.error;
  if (!err) return null;
  if (err.code === 'ENOENT') {
    return {
      message: `找不到 Python 解释器：${command}（ENOENT）`,
      hint: PYTHON_HINT,
      summary: `找不到 Python 解释器 ${command}`,
    };
  }
  if (err.killed || err.code === 'ETIMEDOUT' || /timed?\s*out|timeout/i.test(err.message || '')) {
    return {
      message: `Python 探测超时（60 秒）：${command}`,
      hint: PYTHON_HINT,
      summary: 'Python 探测超时',
    };
  }
  const detail = clip(outcome.stderr || outcome.stdout || err.message || '', 300);
  const rawCode = err.code !== undefined && err.code !== null ? String(err.code) : '';
  const numeric = rawCode !== '' && /^\d+$/.test(rawCode);
  if (numeric) {
    return {
      message: `Python 启动失败（退出码 ${rawCode}）：${detail || '无错误输出'}`,
      hint: PYTHON_HINT,
      summary: `Python 启动失败（退出码 ${rawCode}）`,
    };
  }
  return {
    message: `Python 无法启动（${rawCode || '未知错误'}）：${detail || err.message || '无错误输出'}`,
    hint: PYTHON_HINT,
    summary: `Python 无法启动（${rawCode || '未知错误'}）`,
  };
}

function buildPythonCheck(command: string, outcome: ExecOutcome, parsed: ParsedProbe | null): EmbedHealthCheck {
  const base = { id: 'python', label: 'Python 解释器' };
  const failure = describeExecFailure(command, outcome);
  if (failure) {
    return { ...base, status: 'error', message: failure.message, hint: failure.hint };
  }
  if (!parsed) {
    const detail = clip(outcome.stdout || outcome.stderr || '无输出', 240);
    return {
      ...base,
      status: 'error',
      message: `Python 探测未返回可解析的 JSON 结果：${detail}`,
      hint: '请确认 LRC_PYTHON 指向可用的 Python 3 解释器，且没有被包装脚本改写或吞掉标准输出。',
    };
  }
  const version = parsed.pythonVersion ? `Python ${parsed.pythonVersion}` : 'Python（版本未知）';
  const executable = parsed.executable || command;
  return { ...base, status: 'ok', message: `${version}（${executable}）` };
}

function buildDependenciesCheck(command: string, outcome: ExecOutcome, parsed: ParsedProbe | null): EmbedHealthCheck {
  const base = { id: 'dependencies', label: '运行依赖' };
  const deviceEnv = (process.env.EMBED_INDEX_DEVICE || '').trim().toLowerCase();
  const wantsCuda = deviceEnv === 'cuda';
  const cudaHint = wantsCuda
    ? ' 当前 EMBED_INDEX_DEVICE=cuda，但 torch.cuda.is_available() 为 false：请安装与 CUDA 匹配的 torch，或把 EMBED_INDEX_DEVICE 改为 cpu/auto。'
    : '';
  const failure = describeExecFailure(command, outcome);
  if (failure) {
    return {
      ...base,
      status: 'error',
      message: `无法检测运行依赖：${failure.summary}（${command}）`,
      hint: `${DEPENDENCY_HINT}${cudaHint}`,
    };
  }
  if (!parsed) {
    return {
      ...base,
      status: 'error',
      message: `无法检测运行依赖：Python 探测未返回可解析结果（${command}）`,
      hint: `${DEPENDENCY_HINT}${cudaHint}`,
    };
  }

  const missingRequired: string[] = [];
  const okRequired: string[] = [];
  for (const name of REQUIRED_MODULES) {
    const info = parsed.required[name];
    if (info && info.ok) {
      okRequired.push(info.version ? `${name} ${clip(info.version, 60)}` : name);
    } else {
      const reason = info?.error ? clip(info.error, 140) : '未返回该模块检测结果';
      missingRequired.push(`${name}（${reason}）`);
    }
  }

  const missingOptional: string[] = [];
  for (const name of OPTIONAL_MODULES) {
    const info = parsed.optional[name];
    if (!info || !info.ok) {
      const reason = info?.error ? clip(info.error, 100) : '未检测到';
      missingOptional.push(`${name}（${reason}）`);
    }
  }

  const cudaAvailable = parsed.cuda.available === true;
  let cudaText = 'CPU 可用（CUDA 不可用）';
  if (cudaAvailable) {
    const device = parsed.cuda.device ? `：${clip(parsed.cuda.device, 80)}` : '';
    cudaText = `GPU 可用（CUDA${device}）`;
  }

  if (missingRequired.length > 0) {
    let message = `运行依赖不完整，缺少或导入失败：${missingRequired.join('；')}；${cudaText}`;
    if (wantsCuda && !cudaAvailable) message += '；已设置 EMBED_INDEX_DEVICE=cuda 但 CUDA 不可用';
    return {
      ...base,
      status: 'error',
      message,
      hint: `${DEPENDENCY_HINT}${cudaHint}`,
    };
  }

  if (missingOptional.length > 0) {
    let message = `必需依赖已就绪：${okRequired.join('、')}；可选依赖未通过：${missingOptional.join('；')}；${cudaText}`;
    let hint = '可选依赖仅影响部分多模态解码/模型能力，可按需安装 Pillow、scipy、transformers。';
    if (wantsCuda && !cudaAvailable) {
      message += '；已设置 EMBED_INDEX_DEVICE=cuda 但 CUDA 不可用';
      hint += cudaHint;
    }
    return { ...base, status: 'warn', message, hint };
  }

  if (wantsCuda && !cudaAvailable) {
    return {
      ...base,
      status: 'warn',
      message: `必需依赖已就绪：${okRequired.join('、')}；可选依赖已就绪；${cudaText}；已设置 EMBED_INDEX_DEVICE=cuda 但 CUDA 不可用`,
      hint: cudaHint.trim(),
    };
  }
  return {
    ...base,
    status: 'ok',
    message: `必需依赖已就绪：${okRequired.join('、')}；可选依赖已就绪；${cudaText}`,
  };
}

async function checkModel(): Promise<EmbedHealthCheck> {
  const base = { id: 'model', label: '模型目录' };
  const hint = '请打开「项目设置 → 嵌入模型」，填写包含 config.json 与 modules.json 的本地 EmbeddingGemma 2 模型文件夹；也可设置环境变量 LRC_EMBED_MODEL 后重启应用。';
  let fromSettings = '';
  try {
    const settings = readEmbedSettings();
    fromSettings = typeof settings.modelPath === 'string' ? settings.modelPath.trim() : '';
  } catch {
    fromSettings = '';
  }
  const fromEnv = (process.env.LRC_EMBED_MODEL || '').trim();
  const modelDir = fromSettings || fromEnv;
  if (!modelDir) {
    return {
      ...base,
      status: 'error',
      message: '尚未配置嵌入模型目录：请在「项目设置 → 嵌入模型」中填写模型路径，或设置环境变量 LRC_EMBED_MODEL。',
      hint,
    };
  }
  const source = fromSettings ? '项目设置 → 嵌入模型' : '环境变量 LRC_EMBED_MODEL';
  let st: fs.Stats;
  try {
    st = await fs.promises.stat(modelDir);
  } catch (err) {
    return {
      ...base,
      status: 'error',
      message: `模型目录不存在或无法访问：${modelDir}（${errorCode(err) || errorText(err)}）`,
      hint,
    };
  }
  if (!st.isDirectory()) {
    return { ...base, status: 'error', message: `模型路径不是目录：${modelDir}`, hint };
  }
  let hasConfig = false;
  let hasModules = false;
  try {
    hasConfig = (await fs.promises.stat(path.join(modelDir, 'config.json'))).isFile();
  } catch {
    hasConfig = false;
  }
  try {
    hasModules = (await fs.promises.stat(path.join(modelDir, 'modules.json'))).isFile();
  } catch {
    hasModules = false;
  }
  if (!hasConfig || !hasModules) {
    const missing = [!hasConfig ? 'config.json' : '', !hasModules ? 'modules.json' : ''].filter(Boolean).join(' / ');
    return {
      ...base,
      status: 'error',
      message: `模型目录存在，但未找到 ${missing}（可能选到了子目录或目录层级不对）：${modelDir}`,
      hint: '请确认没有选到子目录：应指向同时包含 config.json 与 modules.json 的本地 EmbeddingGemma 2 模型根目录。',
    };
  }
  return {
    ...base,
    status: 'ok',
    message: `模型目录可用（来源：${source}）：${modelDir}`,
  };
}

async function checkTags(): Promise<EmbedHealthCheck> {
  const base = { id: 'tags', label: '标签词表' };
  let defaults = 0;
  try {
    defaults = defaultTagDefs().tags.length;
  } catch {
    defaults = 0;
  }
  let defsPath = '';
  try {
    defsPath = tagDefsFile();
  } catch (err) {
    return {
      ...base,
      status: 'warn',
      message: `无法定位用户标签文件；启动索引时将使用默认词表（${defaults} 个标签）：${errorText(err)}`,
      hint: '请检查 userData 目录是否可访问。',
    };
  }
  let raw = '';
  try {
    raw = await fs.promises.readFile(defsPath, 'utf8');
  } catch (err) {
    if (errorCode(err) === 'ENOENT') {
      return {
        ...base,
        status: 'ok',
        message: `尚无用户标签文件，首次索引将使用默认词表（${defaults} 个标签）`,
      };
    }
    return {
      ...base,
      status: 'warn',
      message: `无法读取用户标签文件（${errorCode(err) || errorText(err)}），启动索引时将使用默认词表（${defaults} 个标签）`,
      hint: `请检查 ${defsPath} 的读取权限。`,
    };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (isRecord(parsed) && Array.isArray(parsed.tags)) {
      const normalized = normalizeTagDefs(parsed);
      const total = parsed.tags.length;
      const valid = normalized ? normalized.tags.length : 0;
      const invalid = Math.max(0, total - valid);
      if (valid > 0 && invalid === 0) {
        return { ...base, status: 'ok', message: `已加载用户标签词表（${valid} 个标签）` };
      }
      return {
        ...base,
        status: 'warn',
        message: `标签定义损坏/为空，启动索引时会自动恢复默认（有效 ${valid}/${total} 个条目）`,
        hint: `可修复或删除 ${defsPath}；下次启动索引时会按默认词表（${defaults} 个标签）重建。`,
      };
    }
  } catch {
    /* 坏 JSON 按损坏处理 */
  }
  return {
    ...base,
    status: 'warn',
    message: '标签定义损坏/为空，启动索引时会自动恢复默认',
    hint: `可修复或删除 ${defsPath}；下次启动索引时会按默认词表（${defaults} 个标签）重建。`,
  };
}

async function checkResources(): Promise<EmbedHealthCheck> {
  const base = { id: 'resources', label: '项目资源目录' };
  let roots: Record<string, string>;
  try {
    roots = getEmbedRoots() || {};
  } catch (err) {
    return {
      ...base,
      status: 'error',
      message: `读取项目资源目录失败：${errorText(err)}`,
      hint: '请在「项目设置」中检查项目配置后重试。',
    };
  }
  const entries = Object.keys(roots)
    .filter((id) => typeof roots[id] === 'string' && !!roots[id].trim())
    .sort()
    .map((id) => ({ id, dir: roots[id].trim() }));
  if (entries.length === 0) {
    return {
      ...base,
      status: 'error',
      message: '尚未配置项目资源目录',
      hint: '请在「项目设置」中为至少一个项目填写资源目录。',
    };
  }
  const missing: Array<{ id: string; reason: string }> = [];
  for (const { id, dir } of entries) {
    try {
      const st = await fs.promises.stat(dir);
      if (!st.isDirectory()) missing.push({ id, reason: '不是目录' });
    } catch (err) {
      missing.push({ id, reason: errorCode(err) || errorText(err) });
    }
  }
  if (missing.length > 0) {
    return {
      ...base,
      status: 'error',
      message: `以下项目的资源目录缺失或不可访问：${missing.map((m) => `${m.id}（${m.reason}）`).join('、')}`,
      hint: `请在「项目设置」中检查这些项目的资源目录：${missing.map((m) => m.id).join('、')}。`,
    };
  }
  return {
    ...base,
    status: 'ok',
    message: `已配置 ${entries.length} 个项目资源目录，全部可访问`,
  };
}

function checkIndex(): EmbedHealthCheck {
  const base = { id: 'index', label: '索引状态' };
  let st: ReturnType<typeof embedStatus>;
  try {
    st = embedStatus();
  } catch (err) {
    return {
      ...base,
      status: 'error',
      message: `读取索引状态失败：${errorText(err)}`,
      hint: '请重试；若持续失败，请检查 userData/embed/progress.json 是否损坏。',
    };
  }
  const indexed = typeof st.indexed === 'number' && Number.isFinite(st.indexed) ? st.indexed : 0;
  const total = typeof st.total === 'number' && Number.isFinite(st.total) ? st.total : 0;
  const progress = `${indexed}/${total}`;
  if (st.state === 'running') {
    return { ...base, status: 'ok', message: `正在索引（${progress}）` };
  }
  if (st.state === 'paused') {
    return { ...base, status: 'warn', message: `索引已暂停（${progress}）`, hint: '可在界面继续索引，或先处理模型/Python 环境问题。' };
  }
  if (st.state === 'error') {
    return {
      ...base,
      status: 'error',
      message: `索引出错（${progress}）：${st.message || '未知错误'}`,
      hint: '请先处理模型目录、Python 与运行依赖问题，再重新启动索引。',
    };
  }
  if (st.state === 'done') {
    return { ...base, status: 'ok', message: `索引完成（${progress}）` };
  }
  if (st.state === 'idle') {
    return { ...base, status: 'ok', message: '尚未开始索引（环境就绪后可点击启动索引）' };
  }
  return { ...base, status: 'error', message: `未知索引状态：${String(st.state)}（${progress}）`, hint: '请重试环境体检。' };
}

async function guardedCheck(id: string, label: string, run: () => EmbedHealthCheck | Promise<EmbedHealthCheck>): Promise<EmbedHealthCheck> {
  try {
    const check = await run();
    return { ...check, id, label };
  } catch (err) {
    return {
      id,
      label,
      status: 'error',
      message: `该项体检异常：${errorText(err)}`,
      hint: '请重试环境体检；若持续异常，请检查应用日志与该项目的本机环境。',
    };
  }
}

function finalizeHealth(checks: EmbedHealthCheck[], failureMessage?: string): EmbedHealthResult {
  const byId = new Map<string, EmbedHealthCheck>();
  for (const check of checks) byId.set(check.id, check);
  const ordered: EmbedHealthCheck[] = EXPECTED_CHECKS.map((meta) => {
    const found = byId.get(meta.id);
    if (found) return { ...found, id: meta.id, label: meta.label };
    return {
      id: meta.id,
      label: meta.label,
      status: 'error',
      message: `体检项未完成${failureMessage ? `：${failureMessage}` : ''}`,
      hint: '请重试环境体检。',
    };
  });
  return {
    ok: ordered.every((c) => c.status !== 'error'),
    checks: ordered,
    checkedAt: new Date().toISOString(),
  };
}

export async function runEmbedHealthCheck(): Promise<EmbedHealthResult> {
  const checks: EmbedHealthCheck[] = [];
  try {
    checks.push(await guardedCheck('model', '模型目录', checkModel));
    const command = probeCommand();
    let run: ProbeRun;
    try {
      const outcome = await execPythonProbe(command);
      run = { command, outcome, parsed: outcome.error ? null : parseProbe(outcome.stdout) };
    } catch (err) {
      run = {
        command,
        outcome: { stdout: '', stderr: '', error: err as ExecError },
        parsed: null,
      };
    }
    checks.push(await guardedCheck('python', 'Python 解释器', () => buildPythonCheck(run.command, run.outcome, run.parsed)));
    checks.push(await guardedCheck('dependencies', '运行依赖', () => buildDependenciesCheck(run.command, run.outcome, run.parsed)));
    checks.push(await guardedCheck('tags', '标签词表', checkTags));
    checks.push(await guardedCheck('resources', '项目资源目录', checkResources));
    checks.push(await guardedCheck('index', '索引状态', checkIndex));
    return finalizeHealth(checks);
  } catch (err) {
    return finalizeHealth(checks, clip(errorText(err), 200));
  }
}
