import { app } from 'electron';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

/**
 * 本地数据安全层：
 * 1) 滚动备份：关键配置写盘前把旧版本复制到 <userData>/backups/<kind>/，每类保留最近 20 份；
 * 2) 回收站：删除的项目/收藏集/接力工具/标签定义先把快照写入 <userData>/trash/trash.json，
 *    由领域模块负责恢复。这里只提供存储，不直接依赖各业务模块，避免循环引用。
 */

export type TrashKind = 'project' | 'collection' | 'relay-tool' | 'tag-def';

export interface TrashEntry {
  id: string;
  kind: TrashKind;
  label: string;
  deletedAt: string;
  payload: unknown;
}

interface TrashStore {
  version: number;
  entries: TrashEntry[];
}

const MAX_TRASH_ENTRIES = 50;
const TRASH_VERSION = 1;
const TRASH_KINDS: TrashKind[] = ['project', 'collection', 'relay-tool', 'tag-def'];

export function backupsDir(): string {
  return path.join(app.getPath('userData'), 'backups');
}

/** 每类保留的最新备份份数；可用环境变量 LRC_BACKUP_KEEP_PER_KIND 覆盖（1–200，默认 20）。 */
function maxBackupsPerKind(): number {
  const raw = Number(process.env.LRC_BACKUP_KEEP_PER_KIND);
  if (Number.isFinite(raw) && raw >= 1) return Math.min(200, Math.floor(raw));
  return 20;
}

export function trashDir(): string {
  return path.join(app.getPath('userData'), 'trash');
}

function trashFile(): string {
  return path.join(trashDir(), 'trash.json');
}

function safeKind(kind: string): string {
  return String(kind || 'misc').replace(/[^a-z0-9_-]/gi, '_').slice(0, 40) || 'misc';
}

function fileTag(filePath: string): string {
  return path.basename(filePath).replace(/[^a-z0-9._-]/gi, '_');
}

/**
 * 关键配置写盘前调用：把当前文件内容备份到 backups/<kind>/。
 * 与最近一份内容完全相同则跳过；任何失败都静默返回 null，不阻塞主流程。
 */
export function backupBeforeWrite(filePath: string, kind: string): string | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size === 0) return null;
    const dir = path.join(backupsDir(), safeKind(kind));
    fs.mkdirSync(dir, { recursive: true });
    const suffix = `-${fileTag(filePath)}`;
    const list = fs.readdirSync(dir).filter((name) => name.endsWith(suffix)).sort();
    const content = fs.readFileSync(filePath);
    if (list.length > 0) {
      try {
        const latest = fs.readFileSync(path.join(dir, list[list.length - 1]));
        if (latest.equals(content)) return null;
      } catch {
        /* 最近备份读不到时照常新建 */
      }
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dest = path.join(dir, `${stamp}-${crypto.randomBytes(3).toString('hex')}${suffix}`);
    fs.writeFileSync(dest, content);
    const after = fs.readdirSync(dir).filter((name) => name.endsWith(suffix)).sort();
    const limit = maxBackupsPerKind();
    while (after.length > limit) {
      const old = after.shift();
      if (!old) break;
      try { fs.unlinkSync(path.join(dir, old)); } catch { /* ignore */ }
    }
    return dest;
  } catch {
    return null;
  }
}

function sanitizeEntry(raw: unknown): TrashEntry | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const id = typeof o.id === 'string' ? o.id.trim() : '';
  const kind = typeof o.kind === 'string' && (TRASH_KINDS as string[]).includes(o.kind) ? (o.kind as TrashKind) : null;
  if (!id || !kind) return null;
  return {
    id,
    kind,
    label: typeof o.label === 'string' ? o.label : '',
    deletedAt: typeof o.deletedAt === 'string' ? o.deletedAt : new Date().toISOString(),
    payload: o.payload,
  };
}

/** 读取回收站全部条目（新的在前）；文件缺失/损坏时返回空列表，不抛异常。 */
export function listTrashEntries(): TrashEntry[] {
  try {
    const raw = JSON.parse(fs.readFileSync(trashFile(), 'utf8').replace(/^\uFEFF/, '')) as unknown;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];
    const entries = (raw as Record<string, unknown>).entries;
    if (!Array.isArray(entries)) return [];
    const out: TrashEntry[] = [];
    for (const item of entries) {
      const clean = sanitizeEntry(item);
      if (clean) out.push(clean);
    }
    return out;
  } catch {
    return [];
  }
}

function writeTrashEntries(entries: TrashEntry[]): void {
  fs.mkdirSync(trashDir(), { recursive: true });
  const tmp = `${trashFile()}.${process.pid}.${Date.now()}.tmp`;
  const store: TrashStore = { version: TRASH_VERSION, entries };
  fs.writeFileSync(tmp, `${JSON.stringify(store, null, 2)}\n`, 'utf8');
  try {
    fs.renameSync(tmp, trashFile());
  } catch {
    try { fs.copyFileSync(tmp, trashFile()); } finally {
      try { fs.unlinkSync(tmp); } catch { /* ignore */ }
    }
  }
}

/** 写入一条回收站记录；失败会抛出，调用方应据此取消删除并提示用户。 */
export function pushTrashEntry(kind: TrashKind, label: string, payload: unknown): string {
  const entries = listTrashEntries();
  const id = `trash-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
  const entry: TrashEntry = { id, kind, label: String(label || ''), deletedAt: new Date().toISOString(), payload };
  writeTrashEntries([entry, ...entries].slice(0, MAX_TRASH_ENTRIES));
  return id;
}

export function getTrashEntry(id: unknown): TrashEntry | null {
  if (typeof id !== 'string' || !id.trim()) return null;
  return listTrashEntries().find((e) => e.id === id.trim()) ?? null;
}

export function removeTrashEntry(id: string): boolean {
  const entries = listTrashEntries();
  const next = entries.filter((e) => e.id !== id);
  if (next.length === entries.length) return false;
  try {
    writeTrashEntries(next);
    return true;
  } catch {
    return false;
  }
}

export interface BackupVersion {
  kind: string;
  name: string;
  size: number;
  mtimeMs: number;
  createdAt: string;
}

/** 列出所有关键配置的历史备份（按时间倒序）。只读，不创建目录。 */
export function listBackupVersions(): BackupVersion[] {
  const out: BackupVersion[] = [];
  let kinds: fs.Dirent[] = [];
  try {
    kinds = fs.readdirSync(backupsDir(), { withFileTypes: true });
  } catch {
    return out;
  }
  for (const kindDir of kinds) {
    if (!kindDir.isDirectory() || kindDir.isSymbolicLink()) continue;
    const dir = path.join(backupsDir(), kindDir.name);
    let files: fs.Dirent[] = [];
    try { files = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const file of files) {
      if (!file.isFile() || file.isSymbolicLink() || file.name.startsWith('.')) continue;
      try {
        const st = fs.statSync(path.join(dir, file.name));
        out.push({
          kind: kindDir.name,
          name: file.name,
          size: st.size,
          mtimeMs: st.mtimeMs,
          createdAt: new Date(st.mtimeMs).toISOString(),
        });
      } catch { /* 文件在扫描时被清理 */ }
    }
  }
  out.sort((a, b) => b.mtimeMs - a.mtimeMs || a.name.localeCompare(b.name));
  return out;
}

/**
 * 解析某个备份文件的绝对路径；只接受 backups/<kind>/<单层文件名> 且确实存在，
 * 防止 IPC 传入路径穿越或任意文件读取。
 */
export function resolveBackupFile(kind: unknown, name: unknown): string | null {
  if (typeof kind !== 'string' || typeof name !== 'string') return null;
  const k = kind.trim();
  const n = name.trim();
  if (!k || !n || /[\\/]/.test(k) || /[\\/]/.test(n) || n === '.' || n === '..' || n.includes('\0')) return null;
  const dir = path.resolve(backupsDir(), k);
  const abs = path.resolve(dir, n);
  const rel = path.relative(dir, abs);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  try {
    const st = fs.statSync(abs);
    if (!st.isFile()) return null;
    return abs;
  } catch {
    return null;
  }
}

/** 读取一份备份的原始文本（供恢复前校验与回写）。 */
export function readBackupText(kind: unknown, name: unknown): string | null {
  const abs = resolveBackupFile(kind, name);
  if (!abs) return null;
  try {
    return fs.readFileSync(abs, 'utf8');
  } catch {
    return null;
  }
}
