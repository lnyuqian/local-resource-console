import { app } from 'electron';
import { spawn, execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { getLaunchOverride } from './project-config.cjs';

export interface ProbeResult {
  running: boolean;
  detail?: string;
}

export interface SupervisorResult {
  ok: boolean;
  message: string;
  running?: boolean;
}

export type SupervisorActionType = 'start' | 'stop';

interface RunResult {
  ok: boolean;
  code: number | null;
  stdout: string;
  stderr: string;
}

function runFile(file: string, args: string[], timeoutMs = 6000): Promise<RunResult> {
  return new Promise((resolve) => {
    try {
      execFile(
        file,
        args,
        { timeout: timeoutMs, windowsHide: true, encoding: 'utf8', maxBuffer: 2 * 1024 * 1024 },
        (err, stdout, stderr) => {
          const rawCode = err && typeof (err as { code?: unknown }).code === 'number' ? Number((err as { code?: unknown }).code) : null;
          resolve({
            ok: !err,
            code: rawCode,
            stdout: String(stdout ?? ''),
            stderr: String(stderr ?? ''),
          });
        },
      );
    } catch (err) {
      resolve({ ok: false, code: null, stdout: '', stderr: String(err) });
    }
  });
}

function runPowerShell(command: string, timeoutMs = 6000): Promise<RunResult> {
  const full = `[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $OutputEncoding=[System.Text.Encoding]::UTF8; ${command}`;
  return runFile(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', full],
    timeoutMs,
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function trimMsg(s: string): string {
  return s.replace(/\s+/g, ' ').trim().slice(0, 240);
}

function isPidAlive(pid: number): boolean {
  if (!Number.isFinite(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

interface ProcInfo {
  name: string;
  commandLine: string;
  createdAtMs: number | null;
}

async function getProcessInfo(pid: number): Promise<ProcInfo | null> {
  const num = Math.floor(Number(pid));
  if (!Number.isFinite(num) || num <= 0) return null;
  const cmd = `$p = Get-CimInstance Win32_Process -Filter "ProcessId=${num}"; if ($p) { Write-Output ("" + $p.Name + "|" + $p.CreationDate.ToUniversalTime().ToString('o') + "|" + $p.CommandLine) }`;
  const r = await runPowerShell(cmd, 6000);
  if (!r.ok) return null;
  const line = r.stdout.split(/\r?\n/).map((s) => s.trim()).find((s) => s.length > 0);
  if (!line) return null;
  const parts = line.split('|');
  const name = parts[0] ?? '';
  const createdRaw = parts[1] ?? '';
  const commandLine = parts.slice(2).join('|');
  const createdMs = createdRaw ? Date.parse(createdRaw) : NaN;
  return {
    name,
    commandLine,
    createdAtMs: Number.isFinite(createdMs) ? createdMs : null,
  };
}

interface KillResult {
  ok: boolean;
  stdout: string;
  stderr: string;
}

async function killTree(pid: number): Promise<KillResult> {
  if (process.platform === 'win32') {
    const r = await runFile('taskkill.exe', ['/PID', String(pid), '/T', '/F'], 8000);
    return { ok: r.ok, stdout: r.stdout, stderr: r.stderr };
  }
  try {
    process.kill(pid, 'SIGTERM');
    return { ok: true, stdout: '', stderr: '' };
  } catch (err) {
    return { ok: false, stdout: '', stderr: String(err) };
  }
}

/* ============================================================
 * 启动记录（只停止本应用自己启动且身份校验通过的进程）
 * 状态与日志统一落在 app.getPath('userData') 下，不依赖任何作者机器路径。
 * ============================================================ */

interface StateRecord {
  pid: number;
  startedAt: string;
  /** 启动时实际使用的入口（脚本或可执行文件路径），用于停止前的身份校验 */
  command?: string;
}

function logsDir(): string {
  const dir = path.join(app.getPath('userData'), 'logs');
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {
    /* ignore */
  }
  return dir;
}

function stateFilePath(): string {
  return path.join(app.getPath('userData'), 'supervisor-state.json');
}

function readState(): Record<string, StateRecord> {
  try {
    const raw = fs.readFileSync(stateFilePath(), 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const out: Record<string, StateRecord> = {};
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (v && typeof v === 'object') {
          const rec = v as { pid?: unknown; startedAt?: unknown; command?: unknown };
          if (typeof rec.pid === 'number' && Number.isFinite(rec.pid) && rec.pid > 0) {
            const item: StateRecord = { pid: rec.pid, startedAt: typeof rec.startedAt === 'string' ? rec.startedAt : '' };
            if (typeof rec.command === 'string' && rec.command) item.command = rec.command;
            out[k] = item;
          }
        }
      }
      return out;
    }
  } catch {
    /* missing / corrupt → empty */
  }
  return {};
}

function writeState(state: Record<string, StateRecord>): void {
  try {
    fs.mkdirSync(path.dirname(stateFilePath()), { recursive: true });
    fs.writeFileSync(stateFilePath(), JSON.stringify(state, null, 2), 'utf8');
  } catch {
    /* ignore */
  }
}

function recordPid(projectId: string, pid: number, command: string): void {
  const st = readState();
  st[projectId] = { pid, startedAt: new Date().toISOString(), command };
  writeState(st);
}

function clearPid(projectId: string): void {
  const st = readState();
  if (Object.prototype.hasOwnProperty.call(st, projectId)) {
    delete st[projectId];
    writeState(st);
  }
}

const startingAt = new Map<string, number>();

function resolvePython(): string {
  return (process.env.LRC_PYTHON || '').trim() || 'python';
}

/** 绝对路径要求真实存在；PATH 中的裸命令（如 python / powershell.exe / cmd.exe）交给 spawn 解析 */
function commandExists(exe: string): boolean {
  if (path.isAbsolute(exe)) {
    try {
      return fs.statSync(exe).isFile();
    } catch {
      return false;
    }
  }
  return true;
}

interface LaunchOpts {
  logName: string;
  /** 实际入口路径（写进状态文件，用于停止时校验 PID 身份） */
  command: string;
  windowsVerbatimArguments?: boolean;
}

function launchDetachedRecorded(
  projectId: string,
  exe: string,
  args: string[],
  cwd: string,
  opts: LaunchOpts,
): SupervisorResult {
  if (!commandExists(exe)) return { ok: false, message: `启动入口缺失：${exe}` };
  const last = startingAt.get(projectId) ?? 0;
  if (Date.now() - last < 20000) return { ok: true, message: '正在启动中，请稍候…', running: true };
  const dir = logsDir();
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {
    /* ignore */
  }
  const outLog = path.join(dir, opts.logName);
  const errLog = path.join(dir, opts.logName + '.err');
  let outFd: number | null = null;
  let errFd: number | null = null;
  try {
    outFd = fs.openSync(outLog, 'a');
  } catch {
    outFd = null;
  }
  try {
    errFd = fs.openSync(errLog, 'a');
  } catch {
    errFd = null;
  }
  try {
    const child = spawn(exe, args, {
      cwd,
      detached: true,
      windowsHide: true,
      windowsVerbatimArguments: opts.windowsVerbatimArguments === true,
      stdio: ['ignore', outFd ?? 'ignore', errFd ?? 'ignore'],
    });
    try {
      child.unref();
    } catch {
      /* ignore */
    }
    if (outFd !== null) {
      try {
        fs.closeSync(outFd);
      } catch {
        /* ignore */
      }
      outFd = null;
    }
    if (errFd !== null) {
      try {
        fs.closeSync(errFd);
      } catch {
        /* ignore */
      }
      errFd = null;
    }
    child.on('error', (err: Error) => {
      try {
        fs.appendFileSync(errLog, `\n[launcher] ${String(err)}\n`, 'utf8');
      } catch {
        /* ignore */
      }
    });
    const pid = Number(child.pid) || 0;
    if (pid <= 0) {
      return { ok: false, message: `启动失败：无法执行 ${exe}（请检查解释器是否在 PATH 中或 LRC_PYTHON 配置）` };
    }
    startingAt.set(projectId, Date.now());
    recordPid(projectId, pid, opts.command);
    return { ok: true, message: `已启动（PID ${pid}），正在加载…` };
  } catch (err) {
    if (outFd !== null) {
      try {
        fs.closeSync(outFd);
      } catch {
        /* ignore */
      }
    }
    if (errFd !== null) {
      try {
        fs.closeSync(errFd);
      } catch {
        /* ignore */
      }
    }
    return { ok: false, message: `启动失败：${String(err).slice(0, 200)}` };
  }
}

/**
 * 通用启动：入口可以是 .bat/.cmd/.ps1/.py/.exe（绝对路径），
 * 解释器一律使用系统解释器或环境变量（ComSpec / LRC_PYTHON），不硬编码任何机器路径。
 */
function startConfiguredProject(
  pid: string,
  override: { name: string; script: string; launchPath: string },
): SupervisorResult {
  const scriptField = override.script.trim();
  const launchField = override.launchPath.trim();
  let scriptPath = scriptField;
  if (!scriptPath && launchField) {
    try {
      if (fs.statSync(launchField).isFile()) scriptPath = launchField;
    } catch {
      /* ignore */
    }
  }
  if (!scriptPath) {
    return { ok: false, message: `项目「${override.name}」尚未配置启动脚本，请在项目设置中填写启动脚本` };
  }
  let scriptIsFile = false;
  try {
    scriptIsFile = fs.statSync(scriptPath).isFile();
  } catch {
    scriptIsFile = false;
  }
  if (!scriptIsFile) return { ok: false, message: `启动脚本不存在：${scriptPath}` };
  let cwd = '';
  try {
    if (launchField && fs.statSync(launchField).isDirectory()) cwd = launchField;
  } catch {
    /* ignore */
  }
  if (!cwd) cwd = path.dirname(scriptPath);
  const ext = path.extname(scriptPath).toLowerCase();
  let exe = scriptPath;
  let args: string[] = [];
  let verbatim = false;
  if (ext === '.bat' || ext === '.cmd') {
    exe = process.env.ComSpec || 'cmd.exe';
    // 经典 cmd /s /c ""脚本路径"" 写法：兼容用户名/目录中的中文与空格
    args = ['/d', '/s', '/c', `""${scriptPath}""`];
    verbatim = true;
  } else if (ext === '.ps1') {
    exe = 'powershell.exe';
    args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath];
  } else if (ext === '.py') {
    exe = resolvePython();
    args = [scriptPath];
  } else if (ext === '.exe') {
    exe = scriptPath;
    args = [];
  } else {
    return { ok: false, message: `不支持的启动脚本类型：${ext || '无扩展名'}（支持 .bat/.cmd/.ps1/.exe/.py）` };
  }
  if (!commandExists(exe)) return { ok: false, message: `启动入口缺失：${exe}` };
  return launchDetachedRecorded(pid, exe, args, cwd, {
    logName: `${pid}.log`,
    command: scriptPath,
    windowsVerbatimArguments: verbatim,
  });
}

/* ============================================================
 * 探测：只认「已配置启动入口 + 本应用记录的 PID 仍存活」
 * 不再主动探测/猜测任何本机私有服务或进程。
 * ============================================================ */

export async function probeProject(projectId: unknown): Promise<ProbeResult> {
  const pid = String(projectId ?? '');
  try {
    const override = getLaunchOverride(pid);
    if (!override) return { running: false };
    if (!override.script.trim() && !override.launchPath.trim()) return { running: false };
    const rec = readState()[pid];
    if (rec && Number.isFinite(rec.pid) && rec.pid > 0 && isPidAlive(rec.pid)) {
      return { running: true, detail: `PID ${rec.pid}` };
    }
    return { running: false };
  } catch (err) {
    return { running: false, detail: `探测失败：${String(err)}` };
  }
}

/* ============================================================
 * 停止：仅停止本应用记录、仍存活且通过基本身份校验的 PID
 * ============================================================ */

function normPathText(s: string): string {
  return s.replace(/\//g, '\\').toLowerCase();
}

function matchesRecordedIdentity(
  info: ProcInfo | null,
  rec: StateRecord,
  override: { script: string; launchPath: string },
): boolean {
  if (!info) return false;
  // 校验 1：进程创建时间与启动记录吻合，防止 PID 被复用后误杀无关进程
  const recMs = Date.parse(rec.startedAt);
  if (Number.isFinite(recMs) && info.createdAtMs !== null) {
    if (info.createdAtMs < recMs - 30000 || info.createdAtMs > recMs + 10000) return false;
  }
  // 校验 2：命令行 / 进程名与记录的入口（或当前配置的入口）一致
  const rawIdent = (rec.command || override.script || override.launchPath || '').trim();
  if (!rawIdent) return false;
  const ident = normPathText(rawIdent);
  const name = (info.name || '').toLowerCase();
  const haystack = normPathText(`${info.name} ${info.commandLine}`);
  if (haystack.includes(ident)) return true;
  const base = path.basename(ident);
  const ext = path.extname(base);
  switch (ext) {
    case '.bat':
    case '.cmd':
      return name === 'cmd.exe' && haystack.includes(base);
    case '.ps1':
      return (name === 'powershell.exe' || name === 'pwsh.exe') && haystack.includes(base);
    case '.py':
      return /^pythonw?(\.exe)?$/.test(name) && haystack.includes(base);
    case '.exe':
      return name === base;
    default:
      return haystack.includes(base);
  }
}

async function stopConfiguredProject(
  pid: string,
  override: { name: string; script: string; launchPath: string },
): Promise<SupervisorResult> {
  startingAt.delete(pid);
  const rec = readState()[pid];
  if (!rec || !Number.isFinite(rec.pid) || rec.pid <= 0) {
    return { ok: true, message: '未在运行', running: false };
  }
  if (!isPidAlive(rec.pid)) {
    clearPid(pid);
    return { ok: true, message: '未在运行', running: false };
  }
  const info = await getProcessInfo(rec.pid);
  if (!info) {
    return { ok: false, message: '无法校验进程身份，已放弃停止', running: true };
  }
  if (!matchesRecordedIdentity(info, rec, override)) {
    clearPid(pid);
    return { ok: false, message: '进程身份校验未通过（PID 可能已被复用），已放弃停止', running: false };
  }
  const k = await killTree(rec.pid);
  if (!k.ok) {
    if (!isPidAlive(rec.pid)) {
      clearPid(pid);
      return { ok: true, message: `已停止（PID ${rec.pid}）`, running: false };
    }
    return { ok: false, message: `停止失败：${trimMsg(k.stderr || k.stdout) || '未知错误'}`, running: true };
  }
  clearPid(pid);
  await sleep(400);
  const stillAlive = isPidAlive(rec.pid);
  return {
    ok: !stillAlive,
    message: stillAlive ? '已请求停止但进程仍在运行' : `已停止（PID ${rec.pid}）`,
    running: stillAlive,
  };
}

/* ============================================================
 * 启停动作
 * ============================================================ */

async function startProject(pid: string, _payload?: { script?: string; port?: string; model?: string }): Promise<SupervisorResult> {
  const override = getLaunchOverride(pid);
  if (!override) {
    return { ok: false, message: '尚未配置启动脚本，请在项目设置中填写启动脚本' };
  }
  const cur = await probeProject(pid);
  if (cur.running) return { ok: true, message: `${override.name} 已在运行`, running: true };
  return startConfiguredProject(pid, override);
}

async function stopProject(pid: string): Promise<SupervisorResult> {
  const rec = readState()[pid];
  if (!rec) return { ok: true, message: '未在运行', running: false };
  const override = getLaunchOverride(pid) || { name: '', script: '', launchPath: '' };
  return stopConfiguredProject(pid, override);
}

export async function supervisorAction(
  projectId: unknown,
  action: unknown,
  payload?: { script?: string; port?: string; model?: string },
): Promise<SupervisorResult> {
  const pid = String(projectId ?? '');
  const act = action === 'stop' ? 'stop' : action === 'start' ? 'start' : null;
  if (!act) return { ok: false, message: '未知动作（仅支持 start / stop）' };
  try {
    return act === 'start' ? await startProject(pid, payload) : await stopProject(pid);
  } catch (err) {
    return { ok: false, message: `操作失败：${String(err)}` };
  }
}
