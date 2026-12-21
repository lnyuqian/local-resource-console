import * as fs from 'fs';
import * as path from 'path';
import { findCustomProject } from './project-config.cjs';

export interface ScannedWorkflow {
  file: string;
  format: string;
  nodeCount: number;
  tags: string[];
  evidence: Record<string, string[]>;
  size: number;
  mtime: string;
}

// 已知工作流目录约定（按顺序扫描并合并）；跟随「项目设置」里的启动路径。
// 键是项目 id；只有从旧版内置项目迁移过来的项目（保留原 id）才命中这些约定。
const WORKFLOW_SUBDIRS: Record<string, string[]> = {
  'comfy-img': ['ComfyUI\\user\\default\\workflows'],
  'comfy-h3': ['工作流', 'ComfyUI\\user\\default\\workflows'],
  n8n: ['工作路径'],
};

function workflowDirs(pid: string): string[] {
  const subdirs = WORKFLOW_SUBDIRS[pid];
  if (!subdirs) return [];
  const meta = findCustomProject(pid);
  if (!meta || !meta.launchPath) return [];
  return subdirs.map((sub) => path.join(meta.launchPath, sub));
}

function fmtTime(ms: number): string {
  const d = new Date(ms);
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export async function rescanWorkflows(projectId: unknown): Promise<ScannedWorkflow[]> {
  const pid = String(projectId ?? '');
  const dirs = workflowDirs(pid);
  if (dirs.length === 0) return [];
  const seen = new Set<string>();
  const out: ScannedWorkflow[] = [];
  for (const dir of dirs) {
    let entries: fs.Dirent[] = [];
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (!ent.isFile()) continue;
      const name = ent.name;
      if (!name.toLowerCase().endsWith('.json') || name.startsWith('.index')) continue;
      if (seen.has(name)) continue;
      seen.add(name);
      const full = path.join(dir, name);
      try {
        const st = await fs.promises.stat(full);
        out.push({
          file: name,
          format: 'ui',
          nodeCount: 0,
          tags: [],
          evidence: {},
          size: st.size,
          mtime: fmtTime(st.mtimeMs),
        });
      } catch {
        /* ignore unreadable file */
      }
    }
  }
  out.sort((a, b) => (a.mtime < b.mtime ? 1 : a.mtime > b.mtime ? -1 : a.file.localeCompare(b.file)));
  return out;
}
