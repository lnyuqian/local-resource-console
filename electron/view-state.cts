/**
 * 当前界面视图快照（只存主进程内存，渲染层经 IPC 推送）。
 * 供 MCP/CLI 的 get_view 回答「用户此刻在看什么范围」；应用重启即清空。
 */

export interface ViewSnapshotItem {
  name: string;
  path: string;
  kind?: string;
}

export interface ViewSnapshot {
  projectId: string;
  projectName: string;
  folder: string;
  search: string;
  searchMode: 'keyword' | 'semantic';
  timeFilter: string | null;
  tagFilter: string | null;
  sortMode: string;
  activeCollection: { id: string; name: string; kind: 'static' | 'rule'; rule?: Record<string, unknown> } | null;
  visibleCount: number;
  items: ViewSnapshotItem[];
  semantic: { status: string; query: string; skipped?: { stale: number; missing: number; kindFiltered: number } } | null;
  updatedAt: string;
}

let current: ViewSnapshot | null = null;

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

function int(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(1_000_000_000, Math.floor(n));
}

function optionalFilter(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 80) : null;
}

export function setViewState(raw: unknown): { ok: boolean; message?: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, message: '视图快照格式无效' };
  const o = raw as Record<string, unknown>;
  const items: ViewSnapshotItem[] = [];
  if (Array.isArray(o.items)) {
    for (const entry of o.items.slice(0, 50)) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const it = entry as Record<string, unknown>;
      const p = text(it.path, 2000);
      if (!p) continue;
      items.push({ name: text(it.name, 500) || p, path: p, ...(typeof it.kind === 'string' && it.kind ? { kind: text(it.kind, 20) } : {}) });
    }
  }
  let activeCollection: ViewSnapshot['activeCollection'] = null;
  const rawCol = o.activeCollection;
  if (rawCol && typeof rawCol === 'object' && !Array.isArray(rawCol)) {
    const c = rawCol as Record<string, unknown>;
    const id = text(c.id, 120);
    if (id) {
      activeCollection = {
        id,
        name: text(c.name, 200),
        kind: c.kind === 'rule' ? 'rule' : 'static',
        ...(c.rule && typeof c.rule === 'object' && !Array.isArray(c.rule) ? { rule: c.rule as Record<string, unknown> } : {}),
      };
    }
  }
  let semantic: ViewSnapshot['semantic'] = null;
  if (o.semantic && typeof o.semantic === 'object' && !Array.isArray(o.semantic)) {
    const s = o.semantic as Record<string, unknown>;
    const sk = s.skipped && typeof s.skipped === 'object' && !Array.isArray(s.skipped) ? s.skipped as Record<string, unknown> : null;
    semantic = {
      status: text(s.status, 20),
      query: text(s.query, 500),
      ...(sk ? { skipped: { stale: int(sk.stale), missing: int(sk.missing), kindFiltered: int(sk.kindFiltered) } } : {}),
    };
  }
  current = {
    projectId: text(o.projectId, 120),
    projectName: text(o.projectName, 200),
    folder: text(o.folder, 2000),
    search: text(o.search, 2000),
    searchMode: o.searchMode === 'semantic' ? 'semantic' : 'keyword',
    timeFilter: optionalFilter(o.timeFilter),
    tagFilter: optionalFilter(o.tagFilter),
    sortMode: text(o.sortMode, 30) || 'newest',
    activeCollection,
    visibleCount: int(o.visibleCount),
    items,
    semantic,
    updatedAt: new Date().toISOString(),
  };
  return { ok: true };
}

export function getViewState(): ViewSnapshot | null {
  if (!current) return null;
  return JSON.parse(JSON.stringify(current)) as ViewSnapshot;
}

export function clearViewState(): void {
  current = null;
}
