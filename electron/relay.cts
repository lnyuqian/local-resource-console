/**
 * 接力动作（主进程后端）
 *
 * 负责三件事：
 * 1. 读写用户配置的「接力工具」（外部可执行程序），配置保存在 <userData>/relay-tools.json；
 * 2. 用指定工具（或系统默认程序）批量打开资源目录内的文件；
 * 3. 在资源管理器中显示指定资源。
 *
 * 安全边界：只有位于 getConfiguredRoots() 某个资源根内、仍然存在且为普通文件的路径才允许被打开或显示；
 * 外部程序只接受 .exe / .com，通过参数数组直接启动，不经过 shell 拼接命令行。
 */
import * as fs from 'fs';
import * as path from 'path';
import { spawn, type ChildProcess } from 'child_process';
import { app, shell } from 'electron';
import { getConfiguredRoots, resolveLocalFileTarget } from './assets.cjs';
import { backupBeforeWrite, pushTrashEntry, removeTrashEntry, type TrashEntry } from './safety.cjs';

/** 一个可配置的外部接力工具。 */
export interface RelayTool {
  id: string;
  name: string;
  exe: string;
  args?: string[];
}

const CONFIG_VERSION = 1;
const CONFIG_FILE_NAME = 'relay-tools.json';
const TOOL_ID_PATTERN = /^[a-z0-9_-]{1,40}$/;
const MAX_TOOLS = 20;
const MAX_TOOL_NAME_LENGTH = 30;
const MAX_TOOL_ARGS = 30;
const MAX_ARG_LENGTH = 500;
const MAX_OPEN_PATHS = 100;
/** 等待子进程 'spawn' / 'error' 事件的安全超时（毫秒）。只结束等待，不等待工具退出。 */
const SPAWN_TIMEOUT_MS = 8000;

const INVALID_CONFIG_MESSAGE = '接力工具配置格式无效';
const NO_VALID_RESOURCE_MESSAGE = '没有可打开的有效资源（不在资源目录内或已不存在）';
const NO_TOOL_MESSAGE = '找不到接力工具';
const UNSUPPORTED_EXE_MESSAGE = '目前只支持 .exe / .com 可执行文件';

/** 把未知异常转成可读文本。 */
function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * 返回接力工具配置文件的绝对路径：<userData>/relay-tools.json。
 */
export function relayToolsFile(): string {
  return path.join(app.getPath('userData'), CONFIG_FILE_NAME);
}

/**
 * 把未知的 args 归一化为字符串数组：非数组按 []；最多取前 30 项；
 * 每项经 String() 转换后截断到 500 字符；任一项转换抛错则整体按 []。
 */
function normalizeToolArgs(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const limit = Math.min(raw.length, MAX_TOOL_ARGS);
  try {
    for (let i = 0; i < limit; i += 1) {
      out.push(String(raw[i]).slice(0, MAX_ARG_LENGTH));
    }
  } catch {
    return [];
  }
  return out;
}

/**
 * 读取已保存的接力工具列表。
 * 文件缺失、不可读、不是合法 JSON 或结构不符时返回空数组；
 * 只做结构清洗，不校验可执行文件此刻是否仍存在（启动前会再次校验）。
 */
export function readRelayTools(): RelayTool[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(relayToolsFile(), 'utf8'));
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
  const rawTools = (parsed as Record<string, unknown>).tools;
  if (!Array.isArray(rawTools)) return [];
  const tools: RelayTool[] = [];
  for (const raw of rawTools) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const item = raw as Record<string, unknown>;
    const id = typeof item.id === 'string' ? item.id : '';
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    const exe = typeof item.exe === 'string' ? item.exe.trim() : '';
    const nameLength = Array.from(name).length;
    if (!TOOL_ID_PATTERN.test(id)) continue;
    if (nameLength < 1 || nameLength > MAX_TOOL_NAME_LENGTH) continue;
    if (!exe) continue;
    tools.push({ id, name, exe, args: normalizeToolArgs(item.args) });
  }
  return tools;
}

/**
 * 返回配置页展示用的接力工具视图（始终以 ok:true 返回当前读到的列表）。
 */
export function getRelayConfigView(): { ok: true; tools: RelayTool[] } {
  return { ok: true, tools: readRelayTools() };
}

/** 生成一个未被占用、且符合 [a-z0-9_-]{1,40} 的接力工具 id。 */
function generateToolId(used: Set<string>): string {
  for (;;) {
    const id = `tool-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    if (TOOL_ID_PATTERN.test(id) && !used.has(id)) return id;
  }
}

/**
 * 原子写入配置：先写同目录临时文件，再 rename 覆盖正式文件。
 * 任一步失败都会清理临时文件并抛出异常，由调用方转成错误返回。
 */
function writeRelayToolsFile(tools: RelayTool[]): void {
  const file = relayToolsFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  const body = JSON.stringify({ version: CONFIG_VERSION, tools }, null, 2);
  backupBeforeWrite(file, 'relay-tools');
  try {
    fs.writeFileSync(tmp, body, { encoding: 'utf8' });
    fs.renameSync(tmp, file);
  } catch (err) {
    try {
      fs.unlinkSync(tmp);
    } catch {
      /* 临时文件可能尚未创建或已改名，忽略清理失败 */
    }
    throw err;
  }
}

/**
 * 校验并保存接力工具配置（整份替换）。
 * 只接受对象 { tools: array }；任一工具校验失败时不写盘并返回带「第 N 个工具」的提示。
 * 成功时原子写入 { version: 1, tools: cleanTools } 并返回清洗后的列表。
 */
export function saveRelayTools(patch: unknown): { ok: boolean; message?: string; tools?: RelayTool[]; trashIds?: string[] } {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    return { ok: false, message: INVALID_CONFIG_MESSAGE };
  }
  const rawTools = (patch as Record<string, unknown>).tools;
  if (!Array.isArray(rawTools)) {
    return { ok: false, message: INVALID_CONFIG_MESSAGE };
  }
  if (rawTools.length > MAX_TOOLS) {
    return { ok: false, message: `接力工具最多只能配置 ${MAX_TOOLS} 个` };
  }

  const cleanTools: RelayTool[] = [];
  const usedIds = new Set<string>();
  for (let index = 0; index < rawTools.length; index += 1) {
    const label = `第 ${index + 1} 个工具`;
    const raw: unknown = rawTools[index];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { ok: false, message: `${label}格式无效` };
    }
    const item = raw as Record<string, unknown>;

    const name = typeof item.name === 'string' ? item.name.trim() : '';
    const nameLength = Array.from(name).length;
    if (nameLength < 1 || nameLength > MAX_TOOL_NAME_LENGTH) {
      return { ok: false, message: `${label}的名称必填，且不能超过 ${MAX_TOOL_NAME_LENGTH} 个字符` };
    }

    const exe = typeof item.exe === 'string' ? item.exe.trim() : '';
    if (!exe || !path.isAbsolute(exe)) {
      return { ok: false, message: `${label}的可执行文件必须是绝对路径` };
    }
    // 只收 .exe / .com：.cmd / .bat 必须经过 cmd.exe 解析命令行，参数引号与转义容易出错，
    // 也容易被恶意参数注入，因此这里统一拒绝，避免开启 shell:true。
    const ext = path.extname(exe).toLowerCase();
    if (ext !== '.exe' && ext !== '.com') {
      return { ok: false, message: `${label}：${UNSUPPORTED_EXE_MESSAGE}` };
    }
    let isRegularFile = false;
    try {
      isRegularFile = fs.statSync(exe).isFile();
    } catch {
      isRegularFile = false;
    }
    if (!isRegularFile) {
      return { ok: false, message: `${label}的可执行文件不存在或不是普通文件` };
    }

    // args：非数组按 []；超过 30 项只取前 30 项；每项 String() 后截断到 500 字符。
    const args = normalizeToolArgs(item.args);

    // id：合法且未重复才保留，否则（含缺省、非字符串、格式非法、重复）自动生成。
    let id = typeof item.id === 'string' && TOOL_ID_PATTERN.test(item.id) ? item.id : '';
    if (!id || usedIds.has(id)) id = generateToolId(usedIds);
    usedIds.add(id);

    cleanTools.push({ id, name, exe, args });
  }

  const before = readRelayTools();
  const removed = before.filter((old) => !cleanTools.some((t) => t.id === old.id));
  const pushed: string[] = [];
  try {
    for (const tool of removed) pushed.push(pushTrashEntry('relay-tool', tool.name, tool));
  } catch (err) {
    for (const id of pushed) removeTrashEntry(id);
    return { ok: false, message: `回收站写入失败，已取消保存：${errorText(err)}` };
  }
  try {
    writeRelayToolsFile(cleanTools);
  } catch (err) {
    for (const id of pushed) removeTrashEntry(id);
    return { ok: false, message: `保存接力工具配置失败：${errorText(err)}` };
  }
  return { ok: true, tools: cleanTools, ...(pushed.length ? { trashIds: pushed } : {}) };
}

/** 从回收站快照恢复接力工具（保留原 id；重复或达到上限时拒绝并保留回收站条目）。 */
export function restoreRelayToolFromTrash(entry: TrashEntry): { ok: boolean; message?: string; tools?: RelayTool[] } {
  if (entry.kind !== 'relay-tool') return { ok: false, message: '不是接力工具回收记录' };
  const raw = entry.payload;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, message: '接力工具回收记录已损坏，无法恢复' };
  const o = raw as Record<string, unknown>;
  const id = typeof o.id === 'string' ? o.id : '';
  const name = typeof o.name === 'string' ? o.name.trim() : '';
  const exe = typeof o.exe === 'string' ? o.exe.trim() : '';
  if (!TOOL_ID_PATTERN.test(id) || !name || !exe) return { ok: false, message: '接力工具回收记录已损坏，无法恢复' };
  const tools = readRelayTools();
  if (tools.some((t) => t.id === id)) return { ok: true, message: '接力工具已存在，无需恢复', tools };
  if (tools.length >= MAX_TOOLS) return { ok: false, message: `接力工具最多只能配置 ${MAX_TOOLS} 个，无法恢复` };
  const restored: RelayTool = { id, name, exe, args: normalizeToolArgs(o.args) };
  const next = [...tools, restored];
  try {
    writeRelayToolsFile(next);
  } catch (err) {
    return { ok: false, message: `恢复接力工具失败：${errorText(err)}` };
  }
  return { ok: true, message: `已恢复接力工具「${name}」`, tools: next };
}

/**
 * 判断 target 是否位于 root 内部（不含 root 自身）。
 * 与 assets.cts 的 isPathInside 口径一致：path.relative 结果非空、不以 '..' 开头、不是绝对路径。
 */
function isPathInside(target: string, root: string): boolean {
  const rel = path.relative(path.resolve(root), target);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * 把 rawPaths（字符串数组或单个字符串）解析为绝对路径，并过滤为：
 * 位于某个已配置资源根内、仍然存在且为普通文件的路径；跳过无效项，
 * 按（Windows 下大小写不敏感的）解析后路径去重，最多保留 100 条。
 */
function collectValidResourcePaths(rawPaths: unknown): string[] {
  let candidates: unknown[];
  if (typeof rawPaths === 'string') candidates = [rawPaths];
  else if (Array.isArray(rawPaths)) candidates = rawPaths;
  else return [];

  let roots: string[] = [];
  try {
    const configured = getConfiguredRoots();
    if (Array.isArray(configured)) {
      roots = configured
        .filter((root): root is string => typeof root === 'string' && root.trim() !== '')
        .map((root) => path.resolve(root.trim()));
    }
  } catch {
    roots = [];
  }
  if (roots.length === 0) return [];

  const valid: string[] = [];
  const seen = new Set<string>();
  for (const raw of candidates) {
    if (valid.length >= MAX_OPEN_PATHS) break;
    if (typeof raw !== 'string') continue;
    const text = raw.trim();
    if (!text) continue;
    let abs: string;
    try {
      abs = path.resolve(text);
    } catch {
      continue;
    }
    if (!roots.some((root) => isPathInside(abs, root))) continue;
    const key = process.platform === 'win32' ? abs.toLowerCase() : abs;
    if (seen.has(key)) continue;
    try {
      if (!fs.statSync(abs).isFile()) continue;
    } catch {
      continue;
    }
    seen.add(key);
    // 校验通过后把库内 .lnk 换成真实素材路径，供外部工具/资源管理器/默认应用使用。
    let resolved = abs;
    try {
      const target = path.resolve(resolveLocalFileTarget(abs));
      if (fs.statSync(target).isFile()) resolved = target;
    } catch { /* 保留原路径，后续打开会返回失败信息 */ }
    valid.push(resolved);
  }
  return valid;
}

/**
 * 用指定的接力工具打开资源路径（批量）。
 * 校验工具存在、路径有效且工具程序仍存在且为 .exe / .com 后，
 * 以 detached + 参数数组直接 spawn，不经过 shell；拿到 'spawn' 事件即返回，不等工具退出。
 * 'error' 事件或 8 秒安全超时返回失败。
 */
export function openPathsWithTool(
  toolId: unknown,
  rawPaths: unknown,
): Promise<{ ok: boolean; message?: string; opened?: number; tool?: string }> {
  const id = typeof toolId === 'string' ? toolId : '';
  const tool = id ? readRelayTools().find((item) => item.id === id) : undefined;
  if (!tool) return Promise.resolve({ ok: false, message: NO_TOOL_MESSAGE });

  const validPaths = collectValidResourcePaths(rawPaths);
  if (validPaths.length === 0) return Promise.resolve({ ok: false, message: NO_VALID_RESOURCE_MESSAGE });

  // 再次确认程序仍然存在且类型受支持（配置可能在保存后被改动或程序被卸载）。
  if (!path.isAbsolute(tool.exe)) {
    return Promise.resolve({ ok: false, message: '接力工具的可执行文件路径无效' });
  }
  const ext = path.extname(tool.exe).toLowerCase();
  if (ext !== '.exe' && ext !== '.com') {
    return Promise.resolve({ ok: false, message: UNSUPPORTED_EXE_MESSAGE });
  }
  let exeIsFile = false;
  try {
    exeIsFile = fs.statSync(tool.exe).isFile();
  } catch {
    exeIsFile = false;
  }
  if (!exeIsFile) {
    return Promise.resolve({ ok: false, message: '接力工具的可执行文件不存在或不是普通文件' });
  }

  const spawnArgs = [...(tool.args ?? []), ...validPaths];
  const toolName = tool.name;
  return new Promise((resolve) => {
    let settled = false;
    let timer: NodeJS.Timeout | undefined;
    const finish = (result: { ok: boolean; message?: string; opened?: number; tool?: string }): void => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      resolve(result);
    };

    let child: ChildProcess;
    try {
      // 参数以数组传递，含空格/中文的可执行路径与文件路径都不拼命令行；不启用 shell。
      child = spawn(tool.exe, spawnArgs, { detached: true, stdio: 'ignore', windowsHide: false });
    } catch (err) {
      finish({ ok: false, message: `启动工具失败：${errorText(err)}` });
      return;
    }

    timer = setTimeout(() => {
      finish({ ok: false, message: '启动工具超时，未能确认进程已启动' });
    }, SPAWN_TIMEOUT_MS);

    child.once('spawn', () => {
      try {
        child.unref();
      } catch {
        /* 已退出或无法解绑时忽略 */
      }
      finish({ ok: true, opened: validPaths.length, tool: toolName });
    });
    child.once('error', (err) => {
      finish({ ok: false, message: '启动工具失败：' + err.message });
    });
  });
}

/**
 * 在资源管理器中显示第一个有效资源（壳层同步调用一次 showItemInFolder）。
 * 没有有效路径时返回 { ok:false, message:'没有可显示的有效资源' }。
 */
export function revealPaths(rawPaths: unknown): { ok: boolean; message?: string; revealed?: number } {
  const validPaths = collectValidResourcePaths(rawPaths);
  if (validPaths.length === 0) return { ok: false, message: '没有可显示的有效资源' };
  try {
    shell.showItemInFolder(validPaths[0]);
  } catch (err) {
    return { ok: false, message: `无法在资源管理器中显示资源：${errorText(err)}` };
  }
  return { ok: true, revealed: 1 };
}

/**
 * 用系统默认程序逐个打开有效资源（await shell.openPath，串行）。
 * 至少一个成功即 ok:true 并返回成功数，message 为首个失败信息（若有）；
 * 全部失败时 ok:false 并附上首个错误；没有有效路径时同样返回 ok:false。
 */
export async function openPathsDefault(
  rawPaths: unknown,
): Promise<{ ok: boolean; message?: string; opened?: number }> {
  const validPaths = collectValidResourcePaths(rawPaths);
  if (validPaths.length === 0) return { ok: false, message: NO_VALID_RESOURCE_MESSAGE, opened: 0 };

  let opened = 0;
  let firstError: string | undefined;
  for (const filePath of validPaths) {
    try {
      const result = await shell.openPath(filePath);
      if (!result) {
        opened += 1;
      } else if (firstError === undefined) {
        firstError = result;
      }
    } catch (err) {
      if (firstError === undefined) firstError = errorText(err);
    }
  }

  if (opened > 0) {
    return firstError === undefined ? { ok: true, opened } : { ok: true, opened, message: firstError };
  }
  return { ok: false, opened: 0, message: firstError ?? '没有资源被成功打开' };
}
