import * as fs from 'fs';
import * as path from 'path';
import { getEmbedRoots, getProjectConfigView, listCustomResources } from './assets.cjs';
import { embedTags, resolveEmbedIndexDir } from './embed.cjs';
import { collectMediaRelPaths } from './workspace.cjs';

/**
 * 索引可信度仪表（只读）：
 * 对每个配置了资源目录的项目，比较「磁盘上的真实媒体文件」「标签索引」「向量索引」三者，
 * 给出索引模式、最后更新时间、有效/过期/缺失向量数、标签覆盖率与向量覆盖率。
 * 不写回任何索引文件；统计口径与语义搜索一致（同 relPath 后写覆盖前写；size 相等且 mtime 差值 ≤2s 才算有效）。
 */

export type IndexTrustMode = 'multimodal' | 'text' | 'unknown' | 'none';

export interface ProjectIndexTrust {
  projectId: string;
  projectName: string;
  hidden: boolean;
  hasIndex: boolean;
  indexMode: IndexTrustMode;
  indexModeLabel: string;
  lastIndexedAt: string | null;
  vectors: number;
  validVectors: number;
  staleVectors: number;
  missingVectors: number;
  invalidVectorLines: number;
  totalFiles: number;
  taggedFiles: number;
  tagCoverage: number;
  vectorCoverage: number;
  scannedTruncated: boolean;
}

const MODE_LABELS: Record<IndexTrustMode, string> = {
  multimodal: '全模态',
  text: '文本降级',
  unknown: '未知模式',
  none: '未建索引',
};

function readJson(file: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function toIsoFromMs(raw: unknown): string | null {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  try { return new Date(n > 1e12 ? n : n * 1000).toISOString(); } catch { return null; }
}

interface TrustVectorRecord { relPath: string; kind: string; size: number; mtime: number }

function readTrustVectors(file: string): { records: Map<string, TrustVectorRecord>; invalidLines: number } {
  const records = new Map<string, TrustVectorRecord>();
  let invalidLines = 0;
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { return { records, invalidLines }; }
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const rec = JSON.parse(line) as Record<string, unknown>;
      const relRaw = typeof rec.relPath === 'string' ? rec.relPath.replace(/\\/g, '/').replace(/^\/+/, '') : '';
      const vec = rec.vector;
      if (!relRaw || !Array.isArray(vec) || vec.length !== 768) { invalidLines += 1; continue; }
      const key = relRaw.toLowerCase();
      // 与语义搜索一致：同一 relPath 后写覆盖前写（Map.set 更新值但保留首次插入顺序，计数仍按去重后）
      records.set(key, {
        relPath: relRaw,
        kind: typeof rec.kind === 'string' ? rec.kind : '',
        size: Number(rec.size),
        mtime: Number(rec.mtime),
      });
    } catch {
      invalidLines += 1;
    }
  }
  return { records, invalidLines };
}

function isInside(root: string, abs: string): boolean {
  const rel = path.relative(root, abs);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

export async function computeIndexTrust(): Promise<{ ok: true; projects: ProjectIndexTrust[]; generatedAt: string }> {
  let roots: Record<string, string> = {};
  try { roots = getEmbedRoots(); } catch { roots = {}; }
  const names = new Map<string, string>();
  const hidden = new Set<string>();
  try {
    for (const entry of getProjectConfigView().custom) {
      names.set(entry.id, entry.shortName || entry.name || entry.id);
      if (entry.hidden) hidden.add(entry.id);
    }
    for (const res of listCustomResources()) {
      if (!names.has(res.id)) names.set(res.id, res.name || res.id);
    }
  } catch { /* 仅用 id 兜底 */ }

  const indexDir = resolveEmbedIndexDir();
  const summary = readJson(path.join(indexDir, '_summary.json'));
  const summaryProjects = summary && summary.projects && typeof summary.projects === 'object' && !Array.isArray(summary.projects)
    ? summary.projects as Record<string, unknown>
    : {};
  const summaryMode = typeof summary?.mode === 'string' ? summary.mode : '';
  const summaryUpdatedAt = toIsoFromMs(summary?.updatedAt);

  const projects: ProjectIndexTrust[] = [];
  for (const [projectId, rootRaw] of Object.entries(roots)) {
    const root = path.resolve(String(rootRaw || ''));
    let rootOk = false;
    try { rootOk = fs.statSync(root).isDirectory(); } catch { rootOk = false; }
    const projectSummary = summaryProjects[projectId] && typeof summaryProjects[projectId] === 'object'
      ? summaryProjects[projectId] as Record<string, unknown>
      : null;
    const pdir = path.join(indexDir, projectId);
    const meta = readJson(path.join(pdir, 'meta.json'));
    const { records, invalidLines } = readTrustVectors(path.join(pdir, 'vectors.jsonl'));

    let valid = 0;
    let stale = 0;
    let missing = 0;
    if (records.size > 0 && rootOk) {
      for (const rec of records.values()) {
        const abs = path.resolve(root, rec.relPath);
        if (!isInside(root, abs)) { missing += 1; continue; }
        let st: fs.Stats;
        try { st = fs.statSync(abs); } catch { missing += 1; continue; }
        if (!st.isFile()) { missing += 1; continue; }
        const sizeBad = Number.isFinite(rec.size) && rec.size >= 0 && rec.size !== st.size;
        let mtimeBad = false;
        if (Number.isFinite(rec.mtime) && rec.mtime > 0) {
          mtimeBad = Math.abs(st.mtimeMs / 1000 - rec.mtime) > 2;
        }
        if (sizeBad || mtimeBad) { stale += 1; } else { valid += 1; }
      }
    } else if (records.size > 0) {
      missing = records.size;
    }

    let totalFiles = 0;
    let taggedFiles = 0;
    let scannedTruncated = false;
    if (rootOk) {
      const walked = await collectMediaRelPaths(root);
      totalFiles = walked.files.length;
      scannedTruncated = walked.truncated;
      let tagsByAbs = new Map<string, string[]>();
      try {
        for (const [abs, tags] of Object.entries(embedTags(projectId).byPath)) {
          tagsByAbs.set(path.resolve(abs).toLowerCase(), tags);
        }
      } catch { tagsByAbs = new Map(); }
      for (const rel of walked.files) {
        const tags = tagsByAbs.get(path.resolve(root, rel).toLowerCase());
        if (tags && tags.length > 0) taggedFiles += 1;
      }
    }

    const vectors = records.size;
    const hasIndex = vectors > 0 || !!meta;
    let modeRaw = typeof projectSummary?.mode === 'string' ? projectSummary.mode : (summaryMode || '');
    if (typeof meta?.mode === 'string' && meta.mode) modeRaw = meta.mode;
    let indexMode: IndexTrustMode;
    if (!hasIndex || vectors === 0 && !rootOk) {
      indexMode = 'none';
    } else if (modeRaw === 'multimodal') {
      indexMode = 'multimodal';
    } else if (modeRaw === 'text') {
      indexMode = 'text';
    } else {
      indexMode = vectors > 0 ? 'unknown' : 'none';
    }
    if (vectors === 0) indexMode = 'none';
    const lastIndexedAt = toIsoFromMs(meta?.updatedAt) ?? toIsoFromMs(projectSummary?.updatedAt) ?? summaryUpdatedAt;
    const tagCoverage = totalFiles > 0 ? Math.round((taggedFiles / totalFiles) * 100) : 0;
    const vectorCoverage = totalFiles > 0 ? Math.min(100, Math.round((valid / totalFiles) * 100)) : 0;
    projects.push({
      projectId,
      projectName: names.get(projectId) ?? projectId,
      hidden: hidden.has(projectId),
      hasIndex,
      indexMode,
      indexModeLabel: MODE_LABELS[indexMode],
      lastIndexedAt,
      vectors,
      validVectors: valid,
      staleVectors: stale,
      missingVectors: missing,
      invalidVectorLines: invalidLines,
      totalFiles,
      taggedFiles,
      tagCoverage,
      vectorCoverage,
      scannedTruncated,
    });
  }
  return { ok: true, projects, generatedAt: new Date().toISOString() };
}
