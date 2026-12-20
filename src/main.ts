import './style.css';
import demoWorkflowsRaw from './data/demo-workflows.json';

/* ============================================================
 * 类型与数据
 * ============================================================ */

export interface WorkflowEntry {
  file: string;
  format: string;
  nodeCount: number;
  tags: string[];
  evidence: Record<string, string[]>;
  size: number;
  mtime: string;
}

export interface WorkflowData {
  total: number;
  tagCounts: Record<string, number>;
  workflows: WorkflowEntry[];
}

interface DemoWorkflowBundle {
  image: WorkflowData;
  video: WorkflowData;
  automation: WorkflowData;
}

/* 仓库只自带合成示例工作流；真实工作流由本机目录在运行时扫描。 */
const demoWorkflowBundle = demoWorkflowsRaw as unknown as DemoWorkflowBundle;

function demoWorkflowsFor(pid: ProjectId): WorkflowEntry[] {
  if (pid === 'comfy-img') return demoWorkflowBundle.image.workflows;
  if (pid === 'comfy-h3') return demoWorkflowBundle.video.workflows;
  if (pid === 'n8n') return demoWorkflowBundle.automation.workflows;
  return [];
}

function freshDemoWorkflows(pid: ProjectId): WorkflowEntry[] {
  return demoWorkflowsFor(pid).map((w) => ({
    ...w,
    tags: w.tags.slice(),
    evidence: Object.fromEntries(Object.entries(w.evidence).map(([key, list]) => [key, list.slice()])),
  }));
}

type ProjectId = 'comfy-img' | 'comfy-h3' | 'ace' | 'voxcpm' | 'sa3' | 'tango' | 'llama' | 'docker' | 'n8n';
type ProjectKind = 'workflows' | 'presets' | 'llama' | 'docker' | 'custom';

interface CustomResource {
  id: string;
  name: string;
  path: string;
}

interface CustomResourceResult {
  ok: boolean;
  message?: string;
  resource?: CustomResource;
}

interface PillDef {
  text: string;
  cls: 'run' | 'off' | 'warn';
}

interface PresetDef {
  title: string;
  prompt: string;
}

interface LlamaScriptDef {
  model: string;
  script: string;
  port: string;
  conflict?: boolean;
}

interface ComposeItemDef {
  name: string;
  path: string;
}

interface ProjectDef {
  id: ProjectId;
  label: string;
  sub: string;
  subTitle?: string;
  title: string;
  path: string;
  kind: ProjectKind;
  railOn: boolean;
  pill: PillDef;
  workflows?: WorkflowEntry[];
  presets?: PresetDef[];
}

interface CardDef {
  kind: 'image' | 'video' | 'audio';
  file: string;
  img?: string;
  alt?: string;
  tags: string[];
  conf: string;
  fav: boolean;
  kindLabel?: string;
  duration?: string;
  waves?: number[];
}

const TAG_ORDER = [
  '文生图',
  '图生图',
  '编辑工作流',
  '放大工作流',
  '姿态/控制',
  '视频工作流',
  '音频工作流',
  '未分类',
];

function isIndexFile(name: string): boolean {
  return /(^|[/\\])\.index/i.test(name) || /\.index\.json$/i.test(name);
}

function sortWorkflows(list: WorkflowEntry[]): WorkflowEntry[] {
  return list
    .filter((w) => !isIndexFile(w.file))
    .slice()
    .sort((a, b) => b.mtime.localeCompare(a.mtime));
}

const PRESETS: Record<'ace' | 'voxcpm' | 'sa3' | 'tango', PresetDef[]> = {
  ace: [
    { title: '国风电子 · 120 BPM', prompt: 'Chinese guofeng electronic, guzheng plucks, 120 BPM, female vocal, bright mix' },
    { title: '8-bit 冒险 BGM · 轻快', prompt: '8-bit chiptune adventure loop, square lead, upbeat 140 BPM, 30s' },
    { title: 'Lo-fi 学习伴奏 · 慢速', prompt: 'lofi hip hop, warm rhodes chords, vinyl crackle, 78 BPM, no vocals' },
    { title: '史诗管弦 · 电影预告', prompt: 'epic cinematic orchestral trailer, taiko hits, brass swell, riser' },
    { title: '赛博朋克夜店 · 强节拍', prompt: 'cyberpunk synthwave, gritty bass, four-on-the-floor 126 BPM' },
    { title: '治愈钢琴 · 极简', prompt: 'solo piano, gentle arpeggio, soft room reverb, 70 BPM, calm' },
    { title: '人声吟唱 · 空灵', prompt: 'ethereal female vocalise, pad drone, wide stereo, slow build' },
    { title: '节日锣鼓 · 喜庆', prompt: 'festival Chinese drums, gongs, bright and festive, 108 BPM' },
  ],
  voxcpm: [
    { title: '温柔女声旁白', prompt: 'Gentle young female voice, warm tone, slow pacing, clear Mandarin narration' },
    { title: '磁性男声广告', prompt: 'Deep magnetic male voice, confident commercial tone, crisp articulation' },
    { title: '活泼少女短视频', prompt: 'Bright playful young girl voice, energetic pace, upbeat short-video narration' },
    { title: '沉稳播音腔', prompt: 'Calm news-anchor male voice, authoritative broadcast style, steady rhythm' },
    { title: '童声讲故事', prompt: 'Cute child voice, storytelling tone, lively and expressive' },
    { title: '睡前电台轻声', prompt: 'Soft late-night radio host voice, intimate whisper-like delivery, slow tempo' },
  ],
  sa3: [
    { title: '转场 whoosh', prompt: 'Cinematic transition whoosh, fast air sweep, stereo, 1.5s' },
    { title: '按钮点击', prompt: 'Crisp UI button click, short tactile tick, clean transient, 80ms' },
    { title: '成功提示音', prompt: 'Bright success chime, ascending two-note synth bell, 600ms' },
    { title: '环境雨声', prompt: 'Steady rain ambience, soft droplets on window, loopable, 30s' },
    { title: '键盘敲击', prompt: 'Mechanical keyboard typing, rapid clicks, close mic, 2s' },
    { title: '相机快门', prompt: 'DSLR camera shutter click, mechanical mirror slap, 200ms' },
  ],
  tango: [
    { title: '金属撞击', prompt: 'Heavy metallic impact, hammer on steel, short resonant decay' },
    { title: '玻璃碎裂', prompt: 'Glass shattering, bright high-frequency shards, sharp burst' },
    { title: '脚步木地板', prompt: 'Footsteps on wooden floor, 4 steps, close mic, dry' },
    { title: '夜晚风声', prompt: 'Night wind blowing through trees, soft howl, continuous ambience' },
    { title: '爆炸冲击', prompt: 'Cinematic explosion boom, deep sub bass, debris tail' },
    { title: '科幻传送', prompt: 'Sci-fi teleport shimmer, rising synth sweep, digital sparkle' },
  ],
};

/* 具体模型与 Compose 服务由使用者在「项目设置」里自行配置；开源版本不内置启动清单。 */
const LLAMA_SCRIPTS: LlamaScriptDef[] = [];
const COMPOSE_ITEMS: ComposeItemDef[] = [];

const PROJECTS: Record<ProjectId, ProjectDef> = {
  'comfy-img': {
    id: 'comfy-img',
    label: '生图',
    sub: 'comfyui',
    title: 'ComfyUI 生图',
    path: '',
    kind: 'workflows',
    railOn: false,
    pill: { text: '静默', cls: 'off' },
    workflows: sortWorkflows(demoWorkflowBundle.image.workflows),
  },
  'comfy-h3': {
    id: 'comfy-h3',
    label: '视频',
    sub: 'comfyui',
    title: 'ComfyUI 视频',
    path: '',
    kind: 'workflows',
    railOn: false,
    pill: { text: '静默', cls: 'off' },
    workflows: sortWorkflows(demoWorkflowBundle.video.workflows),
  },
  ace: {
    id: 'ace',
    label: '音乐',
    sub: 'ACE',
    title: 'ACE 音乐',
    path: '',
    kind: 'presets',
    railOn: false,
    pill: { text: '静默', cls: 'off' },
    presets: PRESETS.ace,
  },
  voxcpm: {
    id: 'voxcpm',
    label: '音色',
    sub: 'voxcpm',
    title: '音色合成',
    path: '',
    kind: 'presets',
    railOn: false,
    pill: { text: '静默', cls: 'off' },
    presets: PRESETS.voxcpm,
  },
  sa3: {
    id: 'sa3',
    label: 'BGM',
    sub: 'SA-3',
    title: 'BGM 生成',
    path: '',
    kind: 'presets',
    railOn: false,
    pill: { text: '静默', cls: 'off' },
    presets: PRESETS.sa3,
  },
  tango: {
    id: 'tango',
    label: '音效',
    sub: 'SFX',
    title: '音效生成',
    path: '',
    kind: 'presets',
    railOn: false,
    pill: { text: '静默', cls: 'off' },
    presets: PRESETS.tango,
  },
  llama: {
    id: 'llama',
    label: '模型',
    sub: 'llama',
    subTitle: 'llama.cpp',
    title: 'llama.cpp 模型服务',
    path: '',
    kind: 'llama',
    railOn: false,
    pill: { text: '静默', cls: 'off' },
  },
  docker: {
    id: 'docker',
    label: 'Docker',
    sub: '引擎',
    title: 'Docker Desktop',
    path: '',
    kind: 'docker',
    railOn: false,
    pill: { text: '静默', cls: 'off' },
  },
  n8n: {
    id: 'n8n',
    label: 'N8N',
    sub: '自动化',
    title: 'N8N 自动化',
    path: '',
    kind: 'workflows',
    railOn: false,
    pill: { text: '静默', cls: 'off' },
    workflows: sortWorkflows(demoWorkflowBundle.automation.workflows),
  },
};

const PROJECT_ORDER: ProjectId[] = [
  'comfy-img',
  'comfy-h3',
  'ace',
  'voxcpm',
  'sa3',
  'tango',
  'llama',
  'docker',
  'n8n',
];

const BUILTIN_DEFAULTS: Record<ProjectId, { label: string; title: string; path: string; resourceDir: string }> = {
  'comfy-img': { label: '生图', title: 'ComfyUI 生图', path: '', resourceDir: '' },
  'comfy-h3': { label: '视频', title: 'ComfyUI 视频', path: '', resourceDir: '' },
  ace: { label: '音乐', title: 'ACE 音乐', path: '', resourceDir: '' },
  voxcpm: { label: '音色', title: '音色合成', path: '', resourceDir: '' },
  sa3: { label: 'BGM', title: 'BGM 生成', path: '', resourceDir: '' },
  tango: { label: '音效', title: '音效生成', path: '', resourceDir: '' },
  llama: { label: '模型', title: 'llama.cpp 模型服务', path: '', resourceDir: '' },
  docker: { label: 'Docker', title: 'Docker Desktop', path: '', resourceDir: '' },
  n8n: { label: 'N8N', title: 'N8N 自动化', path: '', resourceDir: '' },
};

const customProjectDefs = new Map<string, ProjectDef>();

/* ============================================================
 * 小工具
 * ============================================================ */

function esc(input: unknown): string {
  return String(input ?? '').replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&': return '&amp;';
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '"': return '&quot;';
      default: return '&#39;';
    }
  });
}

function lsGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function lsSet(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* localStorage 不可用时忽略 */
  }
}

function orderTags(tags: string[]): string[] {
  const rank = new Map<string, number>(TAG_ORDER.map((t, i) => [t, i]));
  return tags.slice().sort((a, b) => (rank.get(a) ?? 1000) - (rank.get(b) ?? 1000));
}

function formatMtime(mtime: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(mtime || '');
  if (!m) return mtime || '';
  return `${m[2]}-${m[3]} ${m[4]}:${m[5]}`;
}

/* ============================================================
 * 全局状态
 * ============================================================ */

interface AssetFolder {
  name: string;
  path: string;
  mtime: number;
}

interface MediaFile {
  name: string;
  path: string;
  url: string;
  kind: 'image' | 'video' | 'audio' | 'design' | 'model' | 'file' | 'other';
  size: number;
  mtime: number;
}

interface ProjectAssets {
  projectId: string;
  root: string;
  exists: boolean;
  folders: AssetFolder[];
  files: MediaFile[];
  message?: string;
  /** true = 未连接本机资源目录时展示的合成示例，不是真实文件 */
  demo?: boolean;
}

interface DemoAssetSeed {
  name: string;
  size: number;
  ageDays: number;
  kind: 'image' | 'file';
}

/* 以下是仓库自带的合成示例（全新 SVG 占位图 / 示例 JSON 名称），与本机私有素材无关。 */
const DEMO_UNCONFIGURED_MESSAGE = '示例内容 · 尚未配置本机资源目录';
const DEMO_ASSET_SEEDS: Partial<Record<ProjectId, DemoAssetSeed[]>> = {
  'comfy-img': [
    { name: 'sample-aurora.svg', size: 24576, ageDays: 0, kind: 'image' },
    { name: 'sample-sunset-grid.svg', size: 28672, ageDays: 0, kind: 'image' },
    { name: 'sample-ocean-waves.svg', size: 26624, ageDays: 1, kind: 'image' },
    { name: 'sample-night-peaks.svg', size: 22528, ageDays: 2, kind: 'image' },
    { name: 'sample-pastel-orbs.svg', size: 30720, ageDays: 4, kind: 'image' },
    { name: 'sample-mono-blocks.svg', size: 20480, ageDays: 6, kind: 'image' },
  ],
  'comfy-h3': [
    { name: 'sample-storyboard-01-arrival.svg', size: 18432, ageDays: 0, kind: 'image' },
    { name: 'sample-storyboard-02-journey.svg', size: 19456, ageDays: 1, kind: 'image' },
    { name: 'sample-storyboard-03-conversation.svg', size: 17408, ageDays: 3, kind: 'image' },
    { name: 'sample-storyboard-04-finale.svg', size: 20480, ageDays: 5, kind: 'image' },
  ],
  n8n: [
    { name: 'sample-automation-daily-report.json', size: 2048, ageDays: 0, kind: 'file' },
    { name: 'sample-automation-form-to-email.json', size: 1792, ageDays: 1, kind: 'file' },
    { name: 'sample-automation-webhook-to-sheet.json', size: 2304, ageDays: 2, kind: 'file' },
  ],
};

function isDemoFilePath(path: string): boolean {
  return path.startsWith('demo://');
}

function buildDemoAssets(pid: string): ProjectAssets | null {
  const seeds = DEMO_ASSET_SEEDS[pid as ProjectId];
  if (!seeds || seeds.length === 0) return null;
  const now = Date.now();
  return {
    projectId: pid,
    root: '',
    exists: true,
    demo: true,
    folders: [],
    files: seeds.map((seed) => ({
      name: seed.name,
      path: `demo://${pid}/${seed.name}`,
      url: seed.kind === 'image' ? `./demo/${seed.name}` : '',
      kind: seed.kind,
      size: seed.size,
      mtime: now - seed.ageDays * 24 * 60 * 60 * 1000,
    })),
    message: DEMO_UNCONFIGURED_MESSAGE,
  };
}

interface EmbedStatus {
  state: 'idle' | 'running' | 'paused' | 'done' | 'error';
  indexed: number;
  total: number;
  message?: string;
}

interface EmbedTagsResult {
  indexed: number;
  tags: { label: string; count: number }[];
  byPath: Record<string, string[]>;
}

interface TagDef {
  label: string;
  prototype: string;
  group: 'visual' | 'audio';
  dimension?: string;
}

interface TaxonomyDimension {
  name: string;
  group: 'visual' | 'audio';
  description?: string;
  order?: number;
}

interface TagDefs {
  threshold: number;
  taxonomyVersion?: number;
  dimensions?: TaxonomyDimension[];
  tags: TagDef[];
}

interface ProjectConfigEntry {
  id: string;
  builtin: boolean;
  name: string;
  launchPath: string;
  script: string;
  resourceDir: string;
  hidden: boolean;
}

interface ProjectConfigView {
  builtins: ProjectConfigEntry[];
  custom: ProjectConfigEntry[];
}

interface ProjectConfigResult {
  ok: boolean;
  message?: string;
  config?: ProjectConfigView;
  project?: ProjectConfigEntry;
}

interface AgentConfigState {
  version: 1;
  name: string;
  mcpEnabled: boolean;
  cliEnabled: boolean;
  tagSearchEnabled: boolean;
}

interface AgentConfigView {
  ok: boolean;
  config: AgentConfigState;
  bridgeReady: boolean;
  bridgePort: number;
  bridgePid: number;
  stats: { projects: number; tags: number; resources: number };
  mcpConfig: string;
  cliCommand: string;
  scriptPath: string;
  tools: string[];
  generatedAt: string;
}

interface AgentConfigSaveResult {
  ok: boolean;
  message?: string;
  config?: AgentConfigView;
}

interface AgentTagSearchResult {
  ok: boolean;
  query: string;
  totalTags: number;
  totalResources: number;
  matchedTags: number;
  tags: Array<{ label: string; count: number; projects: Array<{ id: string; name: string; count: number }> }>;
  projects: Array<{ id: string; name: string; indexedResources: number; hasIndex: boolean }>;
  generatedAt: string;
}

const DEFAULT_TAXONOMY_DIMENSIONS: TaxonomyDimension[] = [
  { name: '主体', group: 'visual', order: 1 },
  { name: '场景', group: 'visual', order: 2 },
  { name: '风格', group: 'visual', order: 3 },
  { name: '色调', group: 'visual', order: 4 },
  { name: '光线', group: 'visual', order: 5 },
  { name: '构图', group: 'visual', order: 6 },
  { name: '情绪', group: 'visual', order: 7 },
  { name: '音频类别', group: 'audio', order: 1 },
  { name: '音频情绪', group: 'audio', order: 2 },
  { name: '节奏', group: 'audio', order: 3 },
  { name: '音源', group: 'audio', order: 4 },
  { name: '用途', group: 'audio', order: 5 },
];

interface TagDefSaveResult {
  ok: boolean;
  message?: string;
  defs?: TagDefs;
}

interface ProbeResult {
  running: boolean;
  detail?: string;
}

interface SupervisorResult {
  ok: boolean;
  message: string;
  running?: boolean;
}

interface RendererApi {
  listProjectAssets(projectId: string): Promise<ProjectAssets>;
  listFolderAssets(projectId: string, folderPath: string): Promise<MediaFile[]>;
  getAssetThumbnail?(filePath: string): Promise<{ ok: boolean; dataUrl?: string; message?: string }>;
  openAssetPath?(filePath: string): Promise<{ ok: boolean; message?: string }>;
  probeProject(projectId: string): Promise<ProbeResult>;
  supervisorAction(projectId: string, action: 'start' | 'stop', payload?: { script?: string; port?: string; model?: string }): Promise<SupervisorResult>;
  embedStatus(): Promise<EmbedStatus>;
  embedStart(): Promise<{ ok: boolean; message?: string }>;
  embedPause(): Promise<{ ok: boolean; message?: string }>;
  embedTags?(projectId: string): Promise<EmbedTagsResult>;
  tagDefs?(): Promise<TagDefs>;
  tagSaveDef?(tag: TagDef, threshold?: number): Promise<TagDefSaveResult>;
  tagDeleteDef?(label: string): Promise<TagDefSaveResult>;
  embedRetag?(projectId: string): Promise<{ ok: boolean; message?: string }>;
  listCustomResources?(): Promise<CustomResource[]>;
  addCustomResource?(name: string): Promise<CustomResourceResult>;
  updateCustomResource?(id: string, patch: { name?: string; path?: string }): Promise<CustomResourceResult>;
  setProjectPath?(projectId: string, resourcePath: string): Promise<{ ok: boolean; message?: string; projectId?: string; path?: string }>;
  getProjectConfig?(): Promise<ProjectConfigView>;
  saveBuiltinProject?(id: string, patch: Record<string, unknown>): Promise<ProjectConfigResult>;
  addProject?(payload: Record<string, unknown>): Promise<ProjectConfigResult>;
  updateProject?(id: string, patch: Record<string, unknown>): Promise<ProjectConfigResult>;
  deleteProject?(id: string): Promise<ProjectConfigResult>;
  agentGetConfig?(): Promise<AgentConfigView>;
  agentSaveConfig?(patch: { name?: string; mcpEnabled?: boolean; cliEnabled?: boolean; tagSearchEnabled?: boolean }): Promise<AgentConfigSaveResult>;
  agentSearchTags?(query?: string, limit?: number): Promise<AgentTagSearchResult>;
  startFileDrag?(paths: string[]): Promise<unknown> | void;
  rescanWorkflows?(projectId: string): Promise<{ file: string; format: string; nodeCount: number; tags: string[]; evidence: Record<string, string[]>; size: number; mtime: string }[]>;
  copyText?(text: string): Promise<boolean>;
  minimizeWindow?(): Promise<void>;
  toggleMaximizeWindow?(): Promise<boolean>;
  closeWindow?(): Promise<void>;
}

function getApi(): Partial<RendererApi> | undefined {
  return (window as unknown as { api?: Partial<RendererApi> }).api;
}

type WfFilterState = Partial<Record<string, string | null>>;

const state = {
  project: 'comfy-img' as string,
  wfProject: 'comfy-img' as string,
  customResources: [] as CustomResource[],
  projectConfig: { builtins: [], custom: [] } as ProjectConfigView,
  showProjectSettings: false,
  settingsTab: 'projects' as 'projects' | 'mcp-cli',
  agentConfig: null as AgentConfigView | null,
  agentSaving: false,
  agentTagQuery: '',
  agentTagResults: null as AgentTagSearchResult | null,
  agentTagLoading: false,
  agentTagRequestSeq: 0,
  projectRootPaths: {} as Partial<Record<string, string>>,
  editingPath: false,
  gridColumns: 5,
  viewMode: 'zoom' as 'zoom' | 'waterfall',
  col2Collapsed: false,
  col3Collapsed: false,
  comfyProbe: 'unknown' as 'unknown' | 'running' | 'stopped',
  wfFilter: {} as WfFilterState,
  presetSel: {} as Partial<Record<ProjectId, number>>,
  wfTagCache: new Map<ProjectId, string[]>(),
  wfTagModalProject: null as ProjectId | null,
  mediaTagSelected: null as string | null,
  timeFilter: null as string | null,
  embedTagsCache: {} as Partial<Record<string, EmbedTagsResult>>,
  search: '',
  page: 0,
  llamaScript: '',
  selectedFiles: new Set<string>(),
  lastClickedSelectableIndex: -1,
  favorites: new Set<string>(),
  assetsCache: {} as Partial<Record<string, ProjectAssets>>,
  assetsLoading: false,
  assetsPending: {} as Partial<Record<string, Promise<ProjectAssets>>>,
  currentFolder: {} as Partial<Record<string, string>>,
  folderName: {} as Partial<Record<string, string>>,
  currentFiles: [] as MediaFile[],
  filesLoading: false,
  filesMessage: '',
  embedState: 'idle' as EmbedStatus['state'],
  embedIndexed: 0,
  embedTotal: 0,
  tagDefs: null as TagDefs | null,
  tagDefsLoaded: false,
  tagEditLabel: null as string | null,
};


/* ============================================================
 * 图标
 * ============================================================ */

const ICON_REFRESH = '<svg viewBox="0 0 24 24"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 5v6h-6"/></svg>';
const ICON_OPEN = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17L17 7M9 7h8v8"/></svg>';
const ICON_FOLDER = '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';
const ICON_STOP = '<svg viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>';
const ICON_COPY = '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>';
const ICON_ARROW = '<svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';
const ICON_SEARCH = '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>';
const ICON_PLAY = '<svg viewBox="0 0 24 24"><path d="M8 5l12 7-12 7z"/></svg>';
const ICON_CLOSE = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>';
const ICON_GRID = '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/></svg>';
const ICON_PLUS = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';
const ICON_GEAR = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';
const ICON_AGENT = '<svg viewBox="0 0 24 24"><path d="M12 3.2l2 5.5 5.5 2-5.5 2-2 5.5-2-5.5-5.5-2 5.5-2z"/><path d="M18.6 16.3l.8 2.1 2.1.8-2.1.8-.8 2.1-.8-2.1-2.1-.8 2.1-.8z"/></svg>';
const ICON_EDIT = '<svg viewBox="0 0 24 24"><path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3z"/><path d="M13.5 7.5l3 3"/></svg>';
const ICON_CHECK = '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7"/></svg>';
const ICON_CHEVRON = '<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>';
const ICON_STAR = '<svg viewBox="0 0 1024 1024" aria-hidden="true" focusable="false"><path fill="currentColor" d="M535.376 838.544c-25.152-13.872-66.096-13.776-91.104 0L267.536 935.84c-50.256 27.696-83.232 2.4-73.632-56.064l33.744-206.064c4.8-29.376-7.92-70.08-28.176-90.72L56.528 436.976c-40.704-41.52-27.84-82.176 28.128-90.72l197.568-30c28.128-4.32 61.2-29.568 73.728-56.112L444.32 72.704c25.152-53.328 66.048-53.136 91.056 0l88.32 187.488c12.624 26.688 45.84 51.84 73.776 56.112l197.568 30.048c56.256 8.544 68.64 49.296 28.176 90.672l-142.992 145.92c-20.352 20.784-32.928 61.584-28.176 90.768l33.744 206.064c9.6 58.656-23.568 83.616-73.632 56.064l-176.784-97.296z"/></svg>';

/* ============================================================
 * Toast
 * ============================================================ */

let toastTimer: number | undefined;
function toast(msg: string): void {
  let el = document.getElementById('toastFixed');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toastFixed';
    el.className = 'toast-fixed';
    el.setAttribute('role', 'status');
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add('show');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    document.getElementById('toastFixed')?.classList.remove('show');
  }, 1800);
}

/* ============================================================
 * 静态骨架
 * ============================================================ */

function appTemplate(): string {
  return `
  <div class="app">
    <header class="titlebar">
      <div class="menubar">
        <button type="button" data-action="menu" data-menu="文件">文件</button>
        <button type="button" data-action="menu" data-menu="编辑">编辑</button>
        <button type="button" data-action="menu" data-menu="视图">视图</button>
        <button type="button" data-action="menu" data-menu="图片">图片</button>
        <button type="button" data-action="menu" data-menu="视频">视频</button>
        <button type="button" data-action="menu" data-menu="帮助">帮助</button>
      </div>
      <div class="title-projects" id="titleProjects" role="tablist" aria-label="项目切换"></div>
      <div class="win-ctrls">
        <button type="button" aria-label="最小化" data-win="minimize">—</button>
        <button type="button" aria-label="最大化" data-win="maximize">□</button>
        <button class="close" type="button" aria-label="关闭" data-win="close">×</button>
      </div>
    </header>
    <div class="menu-dropdown" id="menuDropdown" role="menu" hidden></div>

    <div class="workspace" id="workspace">
      <nav class="rail" id="rail" aria-label="本机项目"></nav>
      <section class="dock col-workflows" id="col2" aria-label="工作流"></section>

      <section class="dock col-filters" aria-label="筛选">
        <button class="collapsed-bar col3-bar" type="button" data-action="toggle-col3" title="展开筛选面板" aria-label="展开筛选面板"><span class="collapsed-arrow" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg></span><span class="collapsed-icon" aria-hidden="true">${ICON_FOLDER}</span></button>
        <div class="dock-tabs">
          <button class="dock-tab active" type="button">筛选</button>
          <span class="dock-tools">
            <button class="icon-btn" type="button" title="折叠" aria-label="折叠" data-action="collapse-filters"><svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg></button>
          </span>
        </div>
        <div class="filters-body" id="filtersBody">
          <div class="filters-top" id="filtersTop">
            <div class="search" role="search">
              ${ICON_SEARCH}
              <input id="mediaSearch" type="search" placeholder="搜索产出、工作流、提示词…" aria-label="搜索产出" autocomplete="off" spellcheck="false"
                style="flex:1;min-width:0;border:0;background:transparent;color:var(--ph-text);font-family:inherit;font-size:12px;outline:none;appearance:none;">
              <kbd>Ctrl K</kbd>
            </div>

            <div>
              <div class="group-label folder-head" id="folderHead"><span>文件夹</span></div>
              <div class="folder-list" id="folderList"><div class="wf-empty">加载中…</div></div>
            </div>
          </div>

          <div class="filters-splitter" id="filtersSplitter" role="separator" aria-orientation="horizontal" aria-label="拖动调整上下栏高度"></div>

          <div class="filters-bottom" id="filtersBottom">
        <div class="dock-tabs filters-bottom-tabs"><button class="dock-tab active" type="button">索引</button></div>
            <div>
              <div class="group-label">
                <span>标签</span>
                <span class="tag-head-actions">
                  <button class="link" id="tagNewBtn" type="button" title="新建标签定义">＋ 新建</button>
                  <button class="link" id="tagManageBtn" type="button" title="管理标签定义">管理</button>
                </span>
              </div>
              <div class="tag-grid" id="tagGrid"></div>
            </div>

            <div class="ai-card">
              <div class="ai-head">
                <b><span class="ai-dot"></span>EmbeddingGemma 2</b>
                <span class="pill off" id="embedPill">空闲</span>
              </div>
              <div class="ai-sub" id="embedSub">768 维 · 图像/音频编码器待接入</div>
              <div class="ai-bar"><i id="embedBar" style="width:0%"></i></div>
              <div class="ai-foot"><span id="embedCount">已索引 0 / 0</span><span class="embed-actions"><button class="link" id="embedRetagBtn" type="button" hidden disabled>重新打标</button><button class="link" id="embedStartBtn" type="button">启动索引</button><button class="link" id="embedPauseBtn" type="button">暂停索引</button></span></div>
            </div>
          </div>
        </div>
      </section>

      <section class="canvas" aria-label="产物">
        <div class="options-bar">
          <div class="chips options-time" id="optionsTime" role="group" aria-label="时间筛选">
            <button class="chip" type="button" data-time="收藏"><span class="star-i">★</span>收藏</button>
            <button class="chip" type="button" data-time="今天">今天</button>
            <button class="chip" type="button" data-time="3天内">3天内</button>
            <button class="chip" type="button" data-time="1周内">1周内</button>
            <button class="chip" type="button" data-time="1月内">1月内</button>
          </div>
          <span class="options-spacer"></span>
          <div class="view-mode-toggle" id="viewModeToggle" role="group" aria-label="图片预览模式">
            <button class="mode-btn" type="button" data-action="view-mode" data-mode="zoom" title="悬停图片自动放大">放大</button>
            <span class="mode-sep" aria-hidden="true">|</span>
            <button class="mode-btn" type="button" data-action="view-mode" data-mode="waterfall" title="悬停不放大，保持排版">瀑布流</button>
          </div>
          <button class="icon-btn" type="button" title="刷新资源" aria-label="刷新资源" data-action="refresh-assets">${ICON_REFRESH}</button>
          <button class="select" type="button" data-action="sort">最新优先 ${ICON_CHEVRON}</button>
          <button class="icon-btn" type="button" title="网格密度" aria-label="网格密度" data-action="grid-density">${ICON_GRID}</button>
          <button class="btn editor" type="button" data-action="calibrate">手动校准标签</button>
        </div>
        <div class="masonry" id="masonry"></div>
      </section>
    </div>

    <footer class="statusbar">
      <span class="item" id="statusRun">9 个项目 · 0 个运行</span>
      <span class="sep"></span>
      <span class="item">ComfyUI 生图 · <span id="statusComfy">探测中…</span></span>
      <span class="sep"></span>
      <span class="item">EmbeddingGemma 2 · <code>索引模型由 LRC_EMBED_MODEL 配置</code> · 768d（文本）</span>
      <div class="right">
        <span id="statusSel">5 列 · 0 项 · 已选 0 项</span>
        <span>UTF-8</span>
        <span>100%</span>
      </div>
    </footer>
  </div>

  <div class="zoom-overlay" id="zoomOverlay">
    <div class="zoom-caption">预览已展开到窗口高度 · 点击放大图标收起（Esc）</div>
    <div class="zoom-stage"><img id="zoomImg" alt="放大预览"></div>
  </div>

  <div class="video-overlay" id="videoOverlay" hidden>
    <div class="video-name" id="videoName"></div>
    <button class="video-close" id="videoClose" type="button" aria-label="关闭视频">${ICON_CLOSE}</button>
    <div class="video-stage"><video id="videoPlayer" controls playsinline preload="metadata"></video></div>
  </div>

  <div class="modal-backdrop" id="wfTagModal" hidden>
    <div class="modal" role="dialog" aria-modal="true" aria-label="管理工作流标签">
      <div class="modal-head"><b>管理工作流标签</b><button class="icon-btn" id="wfTagClose" type="button" aria-label="关闭">${ICON_CLOSE}</button></div>
      <div class="modal-hint">标签来自对工作流 JSON 的节点分析（文生图 / 图生图 / 编辑 / 放大 / 姿态…），可新建或删除；删除后不再用于筛选。</div>
      <div class="tag-manage-list" id="wfTagManageList"></div>
      <div class="tm-new"><input class="field" id="wfNewTag" placeholder="新标签名，例如 高清修复"><button class="btn compact primary" id="wfAddTag" type="button">＋ 添加</button></div>
      <div class="modal-actions"><button class="btn compact" id="wfTagDone" type="button">完成</button></div>
    </div>
  </div>

  <div class="modal-backdrop" id="tagDefModal" hidden>
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="tagDefModalTitle">
      <div class="modal-head"><b id="tagDefModalTitle">新建标签</b><button class="icon-btn" id="tagDefClose" type="button" aria-label="关闭">${ICON_CLOSE}</button></div>
      <label class="field-label" for="tagDefName">标签名<span>未填 # 时自动补</span></label>
      <input class="field" id="tagDefName" placeholder="例如 #产品" autocomplete="off" spellcheck="false">
      <label class="field-label" for="tagDefPrototype">原型描述<span>用于 EmbeddingGemma 2 向量匹配</span></label>
      <textarea class="field field-area" id="tagDefPrototype" placeholder="描述该标签代表的内容，例如：复古胶片色调、颗粒感、暖黄光…"></textarea>
      <label class="field-label" for="tagDefGroup">适用范围</label>
      <select class="field" id="tagDefGroup">
        <option value="visual">图片 / 视频</option>
        <option value="audio">音频</option>
      </select>
      <label class="field-label" for="tagDefDimension">所属分类维度<span>同维度内取相似度最高的一个标签</span></label>
      <select class="field" id="tagDefDimension"></select>
      <div class="modal-hint">EmbeddingGemma 2 会按原型描述计算向量相似度并自动匹配内容：索引前保存则在索引时生效，索引后保存会自动重新打标。</div>
      <div class="modal-actions"><button class="btn compact" id="tagDefCancel" type="button">取消</button><button class="btn compact primary" id="tagDefSave" type="button">保存</button></div>
    </div>
  </div>

  <div class="modal-backdrop" id="tagDefsModal" hidden>
    <div class="modal" role="dialog" aria-modal="true" aria-label="管理标签">
      <div class="modal-head"><b>管理标签</b><button class="icon-btn" id="tagDefsClose" type="button" aria-label="关闭">${ICON_CLOSE}</button></div>
      <div class="modal-hint">这些是当前的 EmbeddingGemma 2 标签定义：删除后会同步更新筛选与已打标签。</div>
      <div class="tag-manage-list" id="tagDefsList"></div>
      <div class="modal-actions"><button class="btn compact" id="tagDefsNew" type="button">＋ 新建标签</button><span class="spacer"></span><button class="btn compact" id="tagDefsDone" type="button">完成</button></div>
    </div>
  </div>

  <div class="modal-backdrop" id="customResModal" hidden>
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="customResTitle">
      <div class="modal-head"><b id="customResTitle">添加自定义资源</b><button class="icon-btn" id="customResClose" type="button" aria-label="关闭">${ICON_CLOSE}</button></div>
      <label class="field-label" for="customResName">资源名称<span>显示在顶部项目栏</span></label>
      <input class="field" id="customResName" placeholder="例如：我的素材" autocomplete="off" spellcheck="false">
      <div class="modal-hint">添加后在「文件夹」行输入本机路径，即可映射该路径下的所有文件夹与根目录资源（图片 / 视频 / 音频）。</div>
      <div class="modal-actions"><button class="btn compact" id="customResCancel" type="button">取消</button><button class="btn compact primary" id="customResSave" type="button">添加</button></div>
    </div>
  </div>
  `;
}

/* ============================================================
 * 左栏
 * ============================================================ */

function defaultProjectConfigView(): ProjectConfigView {
  return {
    builtins: PROJECT_ORDER.map((id) => ({
      id,
      builtin: true,
      name: BUILTIN_DEFAULTS[id].label,
      launchPath: BUILTIN_DEFAULTS[id].path,
      script: '',
      resourceDir: BUILTIN_DEFAULTS[id].resourceDir,
      hidden: false,
    })),
    custom: [],
  };
}

function isBuiltinProjectId(id: string): id is ProjectId {
  return Object.prototype.hasOwnProperty.call(BUILTIN_DEFAULTS, id);
}

function getProjectConfigEntry(id: string): ProjectConfigEntry | undefined {
  return state.projectConfig.builtins.find((e) => e.id === id) ?? state.projectConfig.custom.find((e) => e.id === id);
}

function hasLaunchConfig(p: ProjectDef): boolean {
  const cfg = getProjectConfigEntry(p.id);
  return !!(p.path.trim() || (cfg?.script ?? '').trim());
}

function syncBuiltinProjectDefs(): void {
  for (const id of PROJECT_ORDER) {
    const def = PROJECTS[id];
    const base = BUILTIN_DEFAULTS[id];
    const cfg = state.projectConfig.builtins.find((e) => e.id === id);
    def.label = cfg?.name || base.label;
    const launchPath = typeof cfg?.launchPath === 'string' ? cfg.launchPath.trim() : '';
    def.path = launchPath || base.path;
    def.title = cfg && cfg.name && cfg.name !== base.label ? cfg.name : base.title;
  }
}

function rebuildCustomProjectDefs(): void {
  const keep = new Set<string>();
  for (const c of state.projectConfig.custom) {
    keep.add(c.id);
    const prev = customProjectDefs.get(c.id);
    customProjectDefs.set(c.id, {
      id: c.id as unknown as ProjectId,
      label: c.name,
      sub: '自定义',
      title: c.name,
      path: c.launchPath,
      kind: 'custom',
      railOn: prev?.railOn ?? false,
      pill: prev?.pill ?? { text: '静默', cls: 'off' },
    });
  }
  for (const id of Array.from(customProjectDefs.keys())) {
    if (!keep.has(id)) customProjectDefs.delete(id);
  }
}

function getProjectDef(id: string): ProjectDef | undefined {
  if (isBuiltinProjectId(id)) return PROJECTS[id];
  return customProjectDefs.get(id);
}

function visibleRailProjectDefs(): ProjectDef[] {
  const builtins = PROJECT_ORDER
    .filter((id) => !getProjectConfigEntry(id)?.hidden)
    .map((id) => PROJECTS[id]);
  const custom = state.projectConfig.custom
    .filter((c) => !c.hidden)
    .map((c) => customProjectDefs.get(c.id))
    .filter((x): x is ProjectDef => !!x);
  return [...builtins, ...custom];
}

function allProjectDefs(): ProjectDef[] {
  return [
    ...PROJECT_ORDER.map((id) => PROJECTS[id]),
    ...state.projectConfig.custom.map((c) => customProjectDefs.get(c.id)).filter((x): x is ProjectDef => !!x),
  ];
}

function applyProjectConfig(view: ProjectConfigView, rerender = true): void {
  const base = defaultProjectConfigView();
  const builtins = base.builtins.map((fallback) => {
    const incoming = Array.isArray(view?.builtins) ? view.builtins.find((e) => e.id === fallback.id) : undefined;
    if (!incoming) return fallback;
    const launchPath = typeof incoming.launchPath === 'string' ? incoming.launchPath.trim() : '';
    const resourceDir = typeof incoming.resourceDir === 'string' ? incoming.resourceDir.trim() : '';
    return {
      ...fallback,
      name: typeof incoming.name === 'string' && incoming.name.trim() ? incoming.name.trim() : fallback.name,
      launchPath: launchPath || fallback.launchPath,
      script: typeof incoming.script === 'string' ? incoming.script : '',
      resourceDir: resourceDir || fallback.resourceDir,
      hidden: incoming.hidden === true,
    };
  });
  const custom = (Array.isArray(view?.custom) ? view.custom : [])
    .filter((c) => c && typeof c.id === 'string' && typeof c.name === 'string' && c.name.trim())
    .map((c) => ({
      id: c.id,
      builtin: false,
      name: c.name.trim(),
      launchPath: typeof c.launchPath === 'string' ? c.launchPath.trim() : '',
      script: typeof c.script === 'string' ? c.script : '',
      resourceDir: typeof c.resourceDir === 'string' ? c.resourceDir.trim() : '',
      hidden: c.hidden === true,
    }));
  state.projectConfig = { builtins, custom };
  for (const e of [...builtins, ...custom]) {
    if (e.resourceDir) state.projectRootPaths[e.id] = e.resourceDir;
    else delete state.projectRootPaths[e.id];
  }
  syncBuiltinProjectDefs();
  rebuildCustomProjectDefs();
  const wfDef = getProjectDef(state.wfProject);
  if (!wfDef || getProjectConfigEntry(state.wfProject)?.hidden) {
    const first = visibleRailProjectDefs()[0];
    if (first) state.wfProject = first.id;
  }
  const assetCfg = getProjectConfigEntry(state.project);
  if (!getAssetDef(state.project) || assetCfg?.hidden) {
    const fallback = state.projectConfig.builtins.find((b) => !b.hidden)?.id
      ?? state.projectConfig.custom.find((c) => !c.hidden && c.resourceDir.trim())?.id
      ?? state.customResources[0]?.id
      ?? 'comfy-img';
    state.project = fallback;
  }
  if (rerender) {
    renderRail();
    renderCol2(state.showProjectSettings ? false : true);
    renderFolderHead();
  }
}

async function loadProjectConfig(): Promise<void> {
  const api = getApi();
  const prevAsset = state.project;
  const prevEntry = getProjectConfigEntry(prevAsset);
  const prevRoot = prevEntry?.resourceDir ?? '';
  const prevLaunch = prevEntry?.launchPath ?? '';
  if (!api || typeof api.getProjectConfig !== 'function') {
    applyProjectConfig(defaultProjectConfigView(), true);
    return;
  }
  try {
    const view = await api.getProjectConfig();
    applyProjectConfig(view, true);
  } catch {
    applyProjectConfig(defaultProjectConfigView(), true);
  }
  if (state.project !== prevAsset) {
    renderFolderHead();
    void openProjectAssets(state.project, true);
  } else {
    // 配置异步返回后若路径发生变化，重新取一次资源，避免停留在示例/旧目录。
    const curEntry = getProjectConfigEntry(state.project);
    if ((curEntry?.resourceDir ?? '') !== prevRoot || (curEntry?.launchPath ?? '') !== prevLaunch) {
      delete state.assetsCache[state.project];
      delete state.assetsPending[state.project];
      renderFolderHead();
      void openProjectAssets(state.project, true);
    }
  }
  for (const c of state.projectConfig.custom) void probeOneProject(c.id);
}

function getAssetDef(id: string): ProjectDef | undefined {
  const fixed = isBuiltinProjectId(id) ? PROJECTS[id] : undefined;
  if (fixed) {
    if (getProjectConfigEntry(id)?.hidden) return undefined;
    return fixed;
  }
  const customProject = getProjectConfigEntry(id);
  if (customProject && !customProject.builtin && !customProject.hidden && customProject.resourceDir.trim()) {
    return {
      id: id as unknown as ProjectId,
      label: customProject.name,
      sub: '',
      title: customProject.name,
      path: customProject.resourceDir.trim(),
      kind: 'custom',
      railOn: false,
      pill: { text: '静默', cls: 'off' },
    };
  }
  const custom = state.customResources.find((r) => r.id === id);
  if (!custom) return undefined;
  return {
    id: custom.id as unknown as ProjectId,
    label: custom.name,
    sub: '',
    title: custom.name,
    path: custom.path,
    kind: 'custom',
    railOn: false,
    pill: { text: '自定义', cls: 'off' },
  };
}

function displayRootPath(pid: string): string {
  const known = state.projectRootPaths[pid];
  if (known !== undefined) return known;
  const custom = state.customResources.find((r) => r.id === pid);
  if (custom) return custom.path || '';
  return getAssetDef(pid)?.path || '';
}

function renderFolderHead(): void {
  const head = document.getElementById('folderHead');
  if (!head) return;
  const path = displayRootPath(state.project);
  const editing = state.editingPath;
  const actionBtn = editing
    ? `<button class="icon-btn path-action-btn confirm" type="button" data-action="confirm-folder-path" title="确定路径" aria-label="确定路径">${ICON_CHECK}</button>`
    : `<button class="icon-btn path-action-btn" type="button" data-action="edit-folder-path" title="修改路径" aria-label="修改路径">${ICON_EDIT}</button>`;
  head.innerHTML = `<span>文件夹</span><input class="folder-path-input" id="folderPathInput" type="text" value="${esc(path)}" placeholder="未配置 · 在「项目设置」中填写资源目录" title="${path ? esc(path) : '未配置资源目录，请在项目设置中填写'}" aria-label="资源本机路径" autocomplete="off" spellcheck="false"${editing ? '' : ' readonly'}>${actionBtn}`;
  if (editing) {
    const input = document.getElementById('folderPathInput') as HTMLInputElement | null;
    if (input) {
      input.focus();
      input.select();
    }
  }
}

function renderTitleProjects(): void {
  const el = document.getElementById('titleProjects');
  if (!el) return;
  const fixed = PROJECT_ORDER.filter((id) => !getProjectConfigEntry(id)?.hidden).map((id) => {
    const p = PROJECTS[id];
    const sel = state.project === id;
    return `<button class="tproj${sel ? ' sel' : ''}" type="button" role="tab" aria-selected="${sel}" data-project="${id}" title="${esc(p.title)}"><span class="tproj-label">${esc(p.label)}</span></button>`;
  }).join('');
  const addBtn = `<button class="tproj-add" type="button" data-action="add-custom-resource" title="添加自定义资源" aria-label="添加自定义资源">${ICON_PLUS}</button>`;
  const custom = state.customResources.map((r) => {
    const sel = state.project === r.id;
    return `<button class="tproj${sel ? ' sel' : ''}" type="button" role="tab" aria-selected="${sel}" data-project="${esc(r.id)}" title="${esc(r.name)}"><span class="tproj-label">${esc(r.name)}</span></button>`;
  }).join('');
  const pluggable = state.projectConfig.custom
    .filter((c) => !c.hidden && c.resourceDir.trim() && !state.customResources.some((r) => r.id === c.id))
    .map((c) => {
      const sel = state.project === c.id;
      return `<button class="tproj${sel ? ' sel' : ''}" type="button" role="tab" aria-selected="${sel}" data-project="${esc(c.id)}" title="${esc(c.name)}"><span class="tproj-label">${esc(c.name)}</span></button>`;
    }).join('');
  el.innerHTML = fixed + addBtn + custom + pluggable;
}

async function loadCustomResources(): Promise<void> {
  const api = getApi();
  if (!api || typeof api.listCustomResources !== 'function') {
    renderTitleProjects();
    renderFolderHead();
    return;
  }
  try {
    const list = await api.listCustomResources();
    state.customResources = Array.isArray(list)
      ? list.filter((r) => r && typeof r.id === 'string' && typeof r.name === 'string').map((r) => ({ id: r.id, name: r.name, path: typeof r.path === 'string' ? r.path : '' }))
      : [];
  } catch {
    state.customResources = [];
  }
  renderTitleProjects();
  renderFolderHead();
}

function openCustomResModal(): void {
  const modal = document.getElementById('customResModal');
  if (!modal) return;
  modal.hidden = false;
  const input = document.getElementById('customResName') as HTMLInputElement | null;
  if (input) {
    input.value = '';
    input.focus();
  }
}

function closeCustomResModal(): void {
  const modal = document.getElementById('customResModal');
  if (modal) modal.hidden = true;
}

async function saveCustomResource(): Promise<void> {
  const input = document.getElementById('customResName') as HTMLInputElement | null;
  const name = (input?.value ?? '').trim();
  if (!name) {
    toast('请填写资源名称');
    input?.focus();
    return;
  }
  const api = getApi();
  if (!api || typeof api.addCustomResource !== 'function') {
    toast('未连接主进程，无法添加自定义资源');
    return;
  }
  try {
    const res = await api.addCustomResource(name);
    if (!res.ok || !res.resource) {
      toast(res.message || '添加自定义资源失败');
      return;
    }
    state.customResources.push(res.resource);
    closeCustomResModal();
    renderTitleProjects();
    switchAssetProject(res.resource.id);
    state.editingPath = true;
    renderFolderHead();
    toast(`已添加自定义资源：${res.resource.name}，请输入本机路径后点确定`);
  } catch {
    toast('添加自定义资源失败');
  }
}

async function confirmFolderPath(): Promise<void> {
  const pid = state.project;
  const input = document.getElementById('folderPathInput') as HTMLInputElement | null;
  if (!input) return;
  const raw = input.value.trim().replace(/^["']+|["']+$/g, '').trim();
  if (!raw) {
    toast('请输入本机路径');
    input.focus();
    return;
  }
  const api = getApi();
  if (!api) {
    toast('未连接主进程，无法保存路径');
    return;
  }
  let ok = false;
  let msg = '';
  let savedPath = raw;
  try {
    if (typeof api.setProjectPath === 'function') {
      const res = await api.setProjectPath(pid, raw);
      ok = !!res.ok;
      msg = res.message || '';
      if (typeof res.path === 'string' && res.path) savedPath = res.path;
    } else if (typeof api.updateCustomResource === 'function' && state.customResources.some((r) => r.id === pid)) {
      const res = await api.updateCustomResource(pid, { path: raw });
      ok = !!res.ok;
      msg = res.message || '';
      if (res.resource && res.resource.path) savedPath = res.resource.path;
    } else {
      toast('未连接主进程，无法保存路径');
      return;
    }
  } catch {
    toast('保存路径失败');
    return;
  }
  if (!ok) {
    toast(msg || '保存路径失败');
    input.focus();
    return;
  }
  const idx = state.customResources.findIndex((r) => r.id === pid);
  if (idx >= 0) state.customResources[idx] = { ...state.customResources[idx], path: savedPath };
  state.projectRootPaths[pid] = savedPath;
  state.editingPath = false;
  delete state.assetsCache[pid];
  delete state.assetsPending[pid];
  state.currentFolder[pid] = '';
  state.folderName[pid] = '根目录';
  state.selectedFiles.clear();
  state.lastClickedSelectableIndex = -1;
  state.page = 0;
  state.embedTagsCache[pid] = { indexed: 0, tags: [], byPath: {} };
  projectLoadToken += 1;
  renderFolderHead();
  toast('路径已更新，正在映射…');
  await openProjectAssets(pid, true);
  await refreshEmbedTags(pid);
}

function renderRail(): void {
  const rail = document.getElementById('rail');
  if (rail) {
    const items = visibleRailProjectDefs().map((p) => {
      const sel = state.wfProject === p.id && !state.showProjectSettings;
      return `<button class="rail-item${sel ? ' sel' : ''}${p.railOn ? ' running' : ''}" type="button" data-project="${esc(p.id)}" title="${esc(p.title)}" aria-pressed="${sel}">
        <span class="rlabel">${esc(p.label)}</span>
        <span class="rsub" title="${esc(p.subTitle ?? p.sub)}">${esc(p.sub)}</span>
        <span class="switch${p.railOn ? ' on' : ''}" role="switch" aria-checked="${p.railOn}" aria-label="${esc(p.title)} 启停" title="${esc(p.title)} 启停"><i></i></span>
      </button>`;
    }).join('');
    rail.innerHTML = `${items}<button class="rail-settings${state.showProjectSettings ? ' active' : ''}" type="button" data-action="open-project-settings" title="项目设置" aria-label="项目设置">${ICON_GEAR}</button>`;
  }
  renderTitleProjects();
}

/* ============================================================
 * Agent 接入面板：MCP / CLI 开关 + 标签检索预览
 * ============================================================ */

function defaultAgentConfigView(): AgentConfigView {
  return {
    ok: true,
    config: { version: 1, name: 'Agent', mcpEnabled: true, cliEnabled: true, tagSearchEnabled: true },
    bridgeReady: false,
    bridgePort: 0,
    bridgePid: 0,
    stats: { projects: 0, tags: 0, resources: 0 },
    mcpConfig: '',
    cliCommand: '',
    scriptPath: '',
    tools: ['list_projects', 'project_control', 'search_tags', 'find_resources'],
    generatedAt: '',
  };
}

async function loadAgentConfig(): Promise<void> {
  const api = getApi();
  if (!api || typeof api.agentGetConfig !== 'function') {
    state.agentConfig = defaultAgentConfigView();
    renderRail();
    renderAgentPanel();
    return;
  }
  try {
    const view = await api.agentGetConfig();
    state.agentConfig = view && view.config ? view : defaultAgentConfigView();
  } catch {
    state.agentConfig = defaultAgentConfigView();
  }
  renderRail();
  renderAgentPanel();
  if (state.showProjectSettings && state.settingsTab === 'mcp-cli' && state.agentConfig.config.tagSearchEnabled && state.agentTagResults === null && !state.agentTagLoading) {
    void searchAgentTagPreview();
  }
}

function renderAgentTagResultsHtml(): string {
  const view = state.agentConfig;
  if (!view || !view.config.tagSearchEnabled) {
    return '<span class="agent-tags-placeholder">标签检索已关闭，打开上方开关后可预览</span>';
  }
  if (state.agentTagLoading) return '<span class="agent-tags-placeholder">正在搜索标签…</span>';
  const result = state.agentTagResults;
  if (!result) return '<span class="agent-tags-placeholder">输入关键词，预览可检索的标签</span>';
  if (!Array.isArray(result.tags) || result.tags.length === 0) {
    return '<span class="agent-tags-placeholder">没有匹配的标签，换一个关键词试试</span>';
  }
  const summary = `<div class="agent-tags-summary"><span>匹配 ${Number(result.matchedTags) || result.tags.length} 个标签</span><span>索引 ${Number(result.totalResources) || 0} 条资源</span></div>`;
  const cloud = `<div class="agent-tag-cloud">${result.tags.map((tag) => `<span class="agent-tag-chip" title="${esc(tag.label)} · ${Number(tag.count) || 0} 个资源"><b>${esc(tag.label)}</b><small>${Number(tag.count) || 0}</small></span>`).join('')}</div>`;
  return summary + cloud;
}

function updateAgentTagResultsDom(): void {
  const box = document.getElementById('agentTagResults');
  if (box) box.innerHTML = renderAgentTagResultsHtml();
}

async function searchAgentTagPreview(): Promise<void> {
  const view = state.agentConfig;
  if (!view || !view.config.tagSearchEnabled) {
    state.agentTagResults = null;
    updateAgentTagResultsDom();
    return;
  }
  const input = document.getElementById('agentTagSearch') as HTMLInputElement | null;
  const query = (input?.value ?? state.agentTagQuery).trim();
  state.agentTagQuery = query;
  state.agentTagLoading = true;
  const seq = ++state.agentTagRequestSeq;
  updateAgentTagResultsDom();
  const api = getApi();
  try {
    if (!api || typeof api.agentSearchTags !== 'function') {
      state.agentTagResults = null;
    } else {
      const result = await api.agentSearchTags(query, 8);
      if (seq !== state.agentTagRequestSeq) return;
      state.agentTagResults = result;
    }
  } catch {
    if (seq !== state.agentTagRequestSeq) return;
    state.agentTagResults = null;
    toast('标签查询失败');
  } finally {
    if (seq === state.agentTagRequestSeq) {
      state.agentTagLoading = false;
      updateAgentTagResultsDom();
    }
  }
}

function settingsTabsHtml(active: 'projects' | 'mcp-cli'): string {
  const projectsActive = active === 'projects';
  return `<div class="dock-tabs settings-tabs">
    <div class="settings-tablist" role="tablist" aria-label="设置面板">
      <button class="dock-tab${projectsActive ? ' active' : ''}" type="button" role="tab" id="settingsTab-projects" aria-controls="settingsPanel-projects" aria-selected="${projectsActive}" tabindex="${projectsActive ? 0 : -1}" data-action="settings-tab" data-tab="projects">项目设置</button>
      <button class="dock-tab${projectsActive ? '' : ' active'}" type="button" role="tab" id="settingsTab-mcp-cli" aria-controls="settingsPanel-mcp-cli" aria-selected="${!projectsActive}" tabindex="${projectsActive ? -1 : 0}" data-action="settings-tab" data-tab="mcp-cli">MCP-CLI</button>
    </div>
    <span class="dock-tools"><button class="icon-btn" type="button" title="收起面板" aria-label="收起面板" data-action="toggle-col2"><svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg></button></span>
  </div>`;
}

function renderAgentPanelHtml(view: AgentConfigView | null): string {
  const name = view?.config.name || 'Agent';
  const tabsHtml = settingsTabsHtml('mcp-cli');
  if (!view) {
    return `${tabsHtml}<section class="agent-body" id="agentPanel" role="tabpanel" aria-labelledby="settingsTab-mcp-cli"><div class="agent-loading">正在读取 Agent 配置…</div></section>`;
  }
  const c = view.config;
  const clientsOpen = c.mcpEnabled || c.cliEnabled;
  const tagStats = `${Number(view.stats.tags) || 0} 标签 · ${Number(view.stats.resources) || 0} 资源`;
  return `${tabsHtml}
    <section class="agent-body" id="agentPanel" role="tabpanel" aria-labelledby="settingsTab-mcp-cli">
      <div class="agent-head">
        <div class="agent-title-wrap">
          <span class="agent-orb" aria-hidden="true">${ICON_AGENT}</span>
          <div class="agent-title-copy">
            <div class="agent-eyebrow">LOCAL AGENT · ${esc(name)}</div>
            <h2>DSH 工具与标签检索</h2>
          </div>
        </div>
      </div>
      <div class="agent-grid">
        <section class="agent-card" aria-labelledby="agentCardTools">
          <div class="agent-card-head">
            <div><span class="agent-card-kicker">01 / 运行项目</span><h3 id="agentCardTools">工具接入</h3></div>
            <span class="pill ${clientsOpen ? 'run' : 'off'}">${clientsOpen ? '已开放' : '已暂停'}</span>
          </div>
          <p class="agent-desc">DSH 可查询状态、启动或停止项目；两种入口共用同一套本机逻辑。</p>
          <div class="agent-toggles">
            <button class="agent-toggle${c.mcpEnabled ? ' on' : ''}" type="button" role="switch" aria-checked="${c.mcpEnabled}" data-action="agent-toggle" data-field="mcpEnabled">
              <span class="agent-toggle-copy"><b>MCP 工具 <em>DSH 推荐</em></b><small>stdio · ${view.tools.length} 个工具 · 自动拉起</small></span>
              <span class="agent-switch" aria-hidden="true"><i></i></span>
            </button>
            <button class="agent-toggle${c.cliEnabled ? ' on' : ''}" type="button" role="switch" aria-checked="${c.cliEnabled}" data-action="agent-toggle" data-field="cliEnabled">
              <span class="agent-toggle-copy"><b>CLI 命令</b><small>终端 · 与 MCP 共用本地桥和权限</small></span>
              <span class="agent-switch" aria-hidden="true"><i></i></span>
            </button>
          </div>
          <div class="agent-actions">
            <button class="btn compact primary" type="button" data-action="agent-copy-mcp" title="复制 DSH 的 stdio MCP 配置片段">复制 MCP 配置</button>
            <button class="btn compact" type="button" data-action="agent-copy-cli" title="复制可直接运行的 CLI 示例命令">复制 CLI 命令</button>
          </div>
          <div class="agent-card-foot" title="${view.bridgeReady ? `本地桥 PID ${Number(view.bridgePid) || 0}` : ''}"><span class="agent-bridge-dot${view.bridgeReady ? ' online' : ''}" aria-hidden="true"></span>${view.bridgeReady ? `本地桥在线 · 127.0.0.1:${Number(view.bridgePort) || 0}` : '本地桥未就绪 · 重启应用后可用'}</div>
        </section>
        <section class="agent-card" aria-labelledby="agentCardTags">
          <div class="agent-card-head">
            <div><span class="agent-card-kicker">02 / 搜索标签</span><h3 id="agentCardTags">标签找资源</h3></div>
            <span class="pill ${c.tagSearchEnabled ? 'run' : 'off'}">${c.tagSearchEnabled ? '已开放' : '已关闭'}</span>
          </div>
          <p class="agent-desc">先定位标签，再返回真实文件路径；DSH 可直接预览图片或继续处理。</p>
          <button class="agent-toggle${c.tagSearchEnabled ? ' on' : ''}" type="button" role="switch" aria-checked="${c.tagSearchEnabled}" data-action="agent-toggle" data-field="tagSearchEnabled">
            <span class="agent-toggle-copy"><b>标签资源检索</b><small>标签 → 文件 · 已索引 ${Number(view.stats.resources) || 0} 条</small></span>
            <span class="agent-switch" aria-hidden="true"><i></i></span>
          </button>
          <div class="agent-tag-search">
            <div class="agent-search-label"><label for="agentTagSearch">预览可用标签</label><small>${tagStats}</small></div>
            <div class="agent-search-row">
              <input id="agentTagSearch" class="field agent-search-input" type="search" value="${esc(state.agentTagQuery)}" placeholder="输入关键词，如 风景 / 国风" autocomplete="off" spellcheck="false"${c.tagSearchEnabled ? '' : ' disabled'}>
              <button class="btn compact" type="button" data-action="agent-tag-search"${c.tagSearchEnabled ? '' : ' disabled'}>搜索</button>
            </div>
            <div class="agent-tag-results" id="agentTagResults" aria-live="polite">${renderAgentTagResultsHtml()}</div>
          </div>
        </section>
      </div>
      <div class="agent-panel-foot">
        <form class="agent-name-form" id="agentNameForm">
          <label for="agentNameInput">显示名称</label>
          <input id="agentNameInput" class="field agent-name-input" maxlength="10" value="${esc(name)}" autocomplete="off" spellcheck="false">
          <button class="btn compact" type="submit">保存名称</button>
        </form>
        <span class="agent-foot-note">仅保存在本机 · 所有工具请求只走回环桥</span>
      </div>
    </section>`;
}

function renderAgentPanel(): void {
  if (state.showProjectSettings && state.settingsTab === 'mcp-cli') renderCol2(false);
}

async function saveAgentConfigChange(patch: { name?: string; mcpEnabled?: boolean; cliEnabled?: boolean; tagSearchEnabled?: boolean }): Promise<void> {
  const api = getApi();
  if (!api || typeof api.agentSaveConfig !== 'function') {
    toast('未连接主进程，无法保存 Agent 配置');
    return;
  }
  const wasTagEnabled = state.agentConfig?.config.tagSearchEnabled === true;
  state.agentSaving = true;
  try {
    const res = await api.agentSaveConfig(patch);
    if (!res.ok || !res.config) {
      toast(res.message || '保存 Agent 配置失败');
      return;
    }
    state.agentConfig = res.config;
    if (!res.config.config.tagSearchEnabled) {
      state.agentTagResults = null;
      state.agentTagLoading = false;
      state.agentTagRequestSeq += 1;
    }
    renderRail();
    renderAgentPanel();
    toast(res.message || '已保存 Agent 配置');
    if (!wasTagEnabled && res.config.config.tagSearchEnabled && state.showProjectSettings && state.settingsTab === 'mcp-cli') void searchAgentTagPreview();
  } catch {
    toast('保存 Agent 配置失败');
  } finally {
    state.agentSaving = false;
  }
}

async function saveAgentNameFromForm(): Promise<void> {
  const input = document.getElementById('agentNameInput') as HTMLInputElement | null;
  const name = (input?.value ?? '').trim();
  if (!name) {
    toast('Agent 名称不能为空');
    input?.focus();
    return;
  }
  if (name === state.agentConfig?.config.name) {
    toast('名称未变化');
    return;
  }
  await saveAgentConfigChange({ name });
}

async function copyAgentBlock(kind: 'mcp' | 'cli'): Promise<void> {
  const view = state.agentConfig;
  const text = kind === 'mcp' ? view?.mcpConfig : view?.cliCommand;
  if (!text) {
    toast('当前没有可复制的配置');
    return;
  }
  const api = getApi();
  try {
    if (api && typeof api.copyText === 'function') await api.copyText(text);
    else if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') await navigator.clipboard.writeText(text);
    else { toast('复制失败：剪贴板不可用'); return; }
    toast(kind === 'mcp' ? '已复制 MCP 配置片段' : '已复制 CLI 示例命令');
  } catch {
    toast('复制失败：剪贴板不可用');
  }
}

function updateRuntimeStatus(): void {
  const defs = allProjectDefs();
  const runCount = defs.filter((p) => p.railOn).length;
  const runEl = document.getElementById('statusRun');
  if (runEl) {
    runEl.textContent = `${defs.length} 个项目 · ${runCount} 个运行`;
    runEl.classList.toggle('ok', runCount > 0);
  }
  const comfyEl = document.getElementById('statusComfy');
  if (comfyEl) {
    comfyEl.textContent = state.comfyProbe === 'running'
      ? '运行中'
      : state.comfyProbe === 'stopped' ? '未运行' : '探测中…';
  }
}

async function probeOneProject(id: string): Promise<void> {
  const p = getProjectDef(id);
  if (!p) return;
  let running = false;
  try {
    const api = getApi();
    if (api && typeof api.probeProject === 'function') {
      const res = await api.probeProject(id);
      running = !!res.running;
    }
  } catch {
    running = false;
  }
  p.railOn = running;
  p.pill = running ? { text: '运行中', cls: 'run' } : { text: '静默', cls: 'off' };
  if (id === 'comfy-img') state.comfyProbe = running ? 'running' : 'stopped';
  updateRuntimeStatus();
  renderRail();
  if (state.wfProject === id) renderCol2(true);
}

async function probeAllProjects(): Promise<void> {
  await Promise.allSettled(allProjectDefs().map((p) => probeOneProject(p.id)));
}

let pollingRunning = false;
async function pollRunningProjects(): Promise<void> {
  if (pollingRunning) return;
  pollingRunning = true;
  try {
    const api = getApi();
    if (!api || typeof api.probeProject !== 'function') return;
    for (const p of allProjectDefs()) {
      const id = p.id;
      if (!p.railOn) continue;
      let running = false;
      try { running = !!(await api.probeProject(id)); } catch { running = false; }
      if (!running) {
        p.railOn = false;
        p.pill = { text: '静默', cls: 'off' };
        if (id === 'comfy-img') state.comfyProbe = 'stopped';
        updateRuntimeStatus();
        renderRail();
        if (state.wfProject === id) renderCol2(true);
        toast(`检测到 ${p.title} 已关闭`);
      }
    }
  } finally {
    pollingRunning = false;
  }
}

async function toggleProjectSwitch(id: string): Promise<void> {
  const p = getProjectDef(id);
  if (!p) return;
  const action: 'start' | 'stop' = p.railOn ? 'stop' : 'start';
  if (action === 'start' && !hasLaunchConfig(p)) {
    toast('尚未配置启动路径或脚本，请在「项目设置」中填写');
    return;
  }
  const api = getApi();
  if (!api || typeof api.supervisorAction !== 'function') {
    toast('未连接主进程，无法启停');
    return;
  }
  try {
    const res = await api.supervisorAction(id, action);
    toast(res.message || (res.ok ? (action === 'start' ? '已启动' : '已停止') : '操作失败'));
    await probeOneProject(id);
    if (id === 'docker' && action === 'start') await probeOneProject('n8n');
  } catch {
    toast('操作失败：' + p.title);
  }
}

async function stopCurrentProject(): Promise<void> {
  const p = currentWfProject();
  const api = getApi();
  if (!api || typeof api.supervisorAction !== 'function') {
    toast('未连接主进程，无法停止');
    return;
  }
  try {
    const res = await api.supervisorAction(p.id, 'stop');
    toast(res.message || (res.ok ? '已停止' : '停止失败'));
    await probeOneProject(p.id);
  } catch {
    toast('停止失败：' + p.title);
  }
}

let projectLoadToken = 0;
let projectLoadTimer: number | undefined;

function switchWorkflowProject(pid: string): void {
  if (!getProjectDef(pid) || pid === state.wfProject) return;
  state.wfProject = pid;
  renderRail();
  renderCol2(false);
}

function switchAssetProject(pid: string): void {
  if (!getAssetDef(pid) || pid === state.project) return;
  stopAllPlayback();
  closeZoom();
  state.project = pid;
  state.editingPath = false;
  state.search = '';
  state.page = 0;
  state.timeFilter = null;
  state.mediaTagSelected = null;
  const search = document.getElementById('mediaSearch') as HTMLInputElement | null;
  if (search) search.value = '';
  document.querySelectorAll<HTMLElement>('[data-time]').forEach((el) => el.classList.remove('on'));
  state.selectedFiles.clear();
  state.lastClickedSelectableIndex = -1;
  state.currentFiles = [];
  state.filesMessage = '';
  state.filesLoading = false;
  state.currentFolder[pid] = '';
  state.folderName[pid] = '根目录';
  projectLoadToken += 1;
  const token = projectLoadToken;
  if (projectLoadTimer !== undefined) { window.clearTimeout(projectLoadTimer); projectLoadTimer = undefined; }
  renderTitleProjects();
  renderFolderHead();
  renderMediaTags();
  renderFolders();
  renderMasonry();
  updateOptionsBar();
  updateSelectionUI();
  void refreshEmbedTags(pid);
  void fetchTagDefs(true);
  // 防抖：快速来回切项目时只加载最后停下的项目，避免并发扫描与大数据集反复渲染导致卡死
  projectLoadTimer = window.setTimeout(() => {
    projectLoadTimer = undefined;
    if (state.project === pid && token === projectLoadToken) void openProjectAssets(pid, false, token);
  }, 120);
}

async function refreshCurrent(): Promise<void> {
  const pid = state.project;
  if (PROJECTS[pid as ProjectId]) void probeOneProject(pid as ProjectId);
  await openProjectAssets(pid, true);
  if (state.project === pid) toast('已刷新');
}

/* ============================================================
 * 工作流标签集合与默认工作流
 * ============================================================ */

function initialTagSet(p: ProjectDef): string[] {
  const workflows = p.workflows ?? [];
  const seen = new Set<string>();
  const present: string[] = [];
  for (const w of workflows) {
    for (const t of w.tags) {
      if (!seen.has(t)) {
        seen.add(t);
        present.push(t);
      }
    }
  }
  const ordered = orderTags(present);
  return ordered;
}

function getTagSet(p: ProjectDef): string[] {
  if (!p.workflows) return [];
  const cached = state.wfTagCache.get(p.id);
  if (cached) return cached;
  const key = `lrc.wfTags.${p.id}`;
  const raw = lsGet(key);
  let tags: string[] | null = null;
  if (raw !== null) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.every((x) => typeof x === 'string')) {
        tags = Array.from(new Set(parsed as string[]));
      }
    } catch {
      tags = null;
    }
  }
  const result = tags ?? initialTagSet(p);
  state.wfTagCache.set(p.id, result);
  return result;
}

function saveTagSet(p: ProjectDef, tags: string[]): void {
  state.wfTagCache.set(p.id, tags);
  lsSet(`lrc.wfTags.${p.id}`, JSON.stringify(tags));
}

function getDefaultWorkflow(p: ProjectDef): string {
  const list = p.workflows ?? [];
  if (list.length === 0) return '';
  const stored = lsGet(`lrc.defaultWf.${p.id}`);
  if (stored && list.some((w) => w.file === stored)) return stored;
  return list[0].file;
}

function setDefaultWorkflow(p: ProjectDef, file: string): void {
  lsSet(`lrc.defaultWf.${p.id}`, file);
}

/* ============================================================
 * 第二栏渲染
 * ============================================================ */

function pillHtml(p: ProjectDef): string {
  return `<span class="pill ${p.pill.cls}">${esc(p.pill.text)}</span>`;
}

function col2HeadHtml(p: ProjectDef, tabsHtml: string): string {
  const primaryLabel = p.kind === 'custom'
    ? (p.railOn ? '重新启动' : '启动脚本')
    : (p.id === 'comfy-img' && !p.railOn ? '启动 ComfyUI' : '打开界面');
  const hasPath = !!p.path.trim();
  const pathHtml = hasPath ? esc(p.path) : '未配置 · 在「项目设置」中填写';
  return `
    <div class="dock-tabs">
      ${tabsHtml}
      <span class="dock-tools">
        <button class="icon-btn" type="button" title="收起面板" aria-label="收起面板" data-action="toggle-col2"><svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg></button>
      </span>
    </div>
    <div class="c2-head">
      <div class="c2-title-row">
        <h2>${esc(p.title)}</h2>
        ${pillHtml(p)}
      </div>
      <div class="c2-path${hasPath ? '' : ' is-empty'}" title="${hasPath ? esc(p.path) : '未配置项目路径，可在项目设置中填写'}">${pathHtml}</div>
      <div class="c2-actions">
        <button class="btn compact primary" type="button" data-action="open-ui">${ICON_OPEN}${primaryLabel}</button>
        <button class="btn compact" type="button" data-action="logs">日志</button>
        <span class="spacer"></span>
        <button class="icon-btn" type="button" title="刷新工作流" aria-label="刷新工作流" data-action="refresh-wf">${ICON_REFRESH}</button>
        <button class="icon-btn" type="button" title="打开项目目录" aria-label="打开项目目录" data-action="open-dir">${ICON_FOLDER}</button>
        <button class="icon-btn" type="button" title="停止（待接入 supervisor）" aria-label="停止" data-action="stop">${ICON_STOP}</button>
      </div>
    </div>`;
}

function workflowRowHtml(p: ProjectDef, w: WorkflowEntry, tagSet: string[], defaultFile: string): string {
  const isDefault = w.file === defaultFile;
  const visibleTags = tagSet.length > 0 ? w.tags.filter((t) => tagSet.includes(t)) : [];
  const tagsHtml = visibleTags.map((t) => `<span class="wtag">${esc(t)}</span>`).join('');
  return `
    <div class="wf-row${isDefault ? ' sel' : ''}" data-file="${esc(w.file)}" role="button" tabindex="0" title="${esc(w.file)}">
      <span class="radio" aria-hidden="true"></span>
      <div class="wf-txt">
        <div class="wf-name-row"><div class="wf-name">${esc(w.file)}</div>${isDefault ? '<span class="def-badge">默认</span>' : ''}</div>
        <div class="wf-sub">${tagsHtml}<span class="wf-time">${esc(formatMtime(w.mtime))}</span></div>
      </div>
    </div>`;
}

function workflowsBodyHtml(p: ProjectDef): string {
  const workflows = p.workflows ?? [];
  const tagSet = getTagSet(p);
  let filter = state.wfFilter[p.id] ?? null;
  if (filter !== null && !tagSet.includes(filter)) {
    filter = null;
    state.wfFilter[p.id] = null;
  }
  const defaultFile = getDefaultWorkflow(p);
  const visible = filter === null ? workflows : workflows.filter((w) => w.tags.includes(filter));
  const chipHtml = [
    `<button class="chip wchip${filter === null ? ' on' : ''}" type="button" data-action="wf-filter" data-tag="">全部 <small>${workflows.length}</small></button>`,
    ...orderTags(tagSet).map((tag) => {
      const count = workflows.filter((w) => w.tags.includes(tag)).length;
      return `<button class="chip wchip${filter === tag ? ' on' : ''}" type="button" data-action="wf-filter" data-tag="${esc(tag)}">${esc(tag)} <small>${count}</small></button>`;
    }),
    `<button class="icon-btn" id="wfManageTags" type="button" title="管理工作流标签（新建 / 删除）" aria-label="管理工作流标签" data-action="wf-manage-tags">＋</button>`,
  ].join('');
  const listHtml = visible.length > 0
    ? visible.map((w) => workflowRowHtml(p, w, tagSet, defaultFile)).join('')
    : '<div class="wf-empty">没有匹配的工作流</div>';
  const isDemo = workflows.length > 0 && workflows.every((w) => /^(sample|demo)[-_]/i.test(w.file));
  return `
    <div class="wf-tagbar" role="group" aria-label="按标签筛选工作流">${chipHtml}</div>
    <div class="sec-label"><span>工作流 · 按修改时间${isDemo ? ' · 示例' : ''}</span><span class="count">${visible.length}</span></div>
    <div class="wf-list">${listHtml}</div>
    <div class="c2-foot"><span id="defaultWf">启动默认：${esc(defaultFile || '—')}</span><code>${isDemo ? '合成示例数据' : '左侧圆点 = 启动工作流'}</code></div>`;
}

function presetsBodyHtml(p: ProjectDef): string {
  const presets = p.presets ?? [];
  const selected = state.presetSel[p.id] ?? 0;
  const rows = presets.map((preset, idx) => `
    <div class="wf-row${idx === selected ? ' sel' : ''}" data-action="preset" data-preset-idx="${idx}" role="button" tabindex="0" style="height:56px;align-items:flex-start;padding-top:6px;">
      <span class="radio" aria-hidden="true" style="margin-top:3px;"></span>
      <div class="wf-txt">
        <div class="wf-name">${esc(preset.title)}</div>
        <div class="wf-meta prompt-meta">${esc(preset.prompt)}</div>
      </div>
      <button class="icon-btn preset-go" type="button" style="opacity:1" title="套用预设" aria-label="套用预设 ${esc(preset.title)}" data-action="preset" data-preset-idx="${idx}">${ICON_ARROW}</button>
    </div>`).join('');
  return `
    <div class="sec-label"><span>提示词预设 · 按常用排序</span><span class="count">${presets.length}</span></div>
    <div class="wf-list">${rows}</div>
    <div class="c2-foot"><span>选预设 → 填入提示词框</span><code>可另存为我的预设</code></div>`;
}

function llamaBodyHtml(): string {
  if (LLAMA_SCRIPTS.length === 0) {
    return `
    <div class="sec-label"><span>模型与启动脚本</span><span class="count">0</span></div>
    <div class="wf-list"><div class="wf-empty">尚未配置模型启动脚本<br>请在「项目设置」中填写通用启动脚本与启动路径</div></div>
    <div class="c2-foot"><span>未配置启动脚本</span><code>在「项目设置」中填写</code></div>`;
  }
  const runningScript = PROJECTS.llama.railOn ? state.llamaScript : '';
  const rows = LLAMA_SCRIPTS.map((s) => {
    const isRunning = !!runningScript && runningScript === s.script;
    return `
    <div class="wf-row${isRunning ? ' sel' : ''}" style="height:52px;">
      <span class="radio" aria-hidden="true"></span>
      <div class="wf-txt">
        <div class="wf-name-row">
          <div class="wf-name" title="${esc(s.model)}">${esc(s.model)}</div>
          ${isRunning ? '<span class="pill run">运行中</span>' : s.conflict ? `<span class="pill warn">${esc(s.port)} 冲突</span>` : `<span class="pill off">${esc(s.port)}</span>`}
        </div>
        <div class="wf-sub"><span class="wtag">${esc(s.script)}</span><span class="wf-time">${isRunning ? `端口 ${esc(s.port)}` : s.conflict ? '端口冲突' : ''}</span></div>
      </div>
      ${isRunning
        ? '<button class="btn editor" type="button" data-action="stop-llama" data-script="' + esc(s.script) + '">停止</button>'
        : `<button class="btn editor" type="button" data-action="start-llama" data-model="${esc(s.model)}" data-script="${esc(s.script)}" data-port="${esc(s.port)}" data-conflict="${s.conflict ? '1' : ''}">启动</button>`}
    </div>`;
  }).join('');
  return `
    <div class="sec-label"><span>模型与启动脚本</span><span class="count">${LLAMA_SCRIPTS.length}</span></div>
    <div class="wf-list">${rows}</div>
    <div class="c2-foot"><span>启动后高亮正在运行的模型</span><code>端口冲突自动提示</code></div>`;
}

function dockerBodyHtml(): string {
  if (COMPOSE_ITEMS.length === 0) {
    return `
    <div class="sec-label"><span>Compose 服务</span><span class="count">0</span></div>
    <div class="wf-list"><div class="wf-empty">尚未配置 Compose 服务<br>在「项目设置」中填写启动脚本或启动路径后，可在此管理外部容器服务</div></div>
    <div class="c2-foot"><span>Docker Desktop 为可选的外部引擎</span><code>未配置 Compose 项目</code></div>`;
  }
  const rows = COMPOSE_ITEMS.map((item) => `
    <div class="wf-row" style="height:52px;">
      <span class="radio" aria-hidden="true"></span>
      <div class="wf-txt">
        <div class="wf-name-row"><div class="wf-name">${esc(item.name)}</div></div>
        <div class="wf-sub"><span class="wf-meta" style="margin-top:0;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;">${esc(item.path)}</span></div>
      </div>
      <button class="btn editor" type="button" data-action="start-compose" data-name="${esc(item.name)}">启动</button>
    </div>`).join('');
  return `
    <div class="sec-label"><span>Compose 服务</span><span class="count">${COMPOSE_ITEMS.length}</span></div>
    <div class="wf-list">${rows}</div>
    <div class="c2-foot"><span>Docker Desktop 为外部引擎</span><code>Compose 项目</code></div>`;
}

function col2Html(p: ProjectDef): string {
  if (p.kind === 'custom') {
    const cfg = getProjectConfigEntry(p.id);
    return col2HeadHtml(p, '<button class="dock-tab active" type="button">自定义项目</button>') + `
      <div class="ps-info">
        <div class="ps-info-row"><span>启动脚本</span><code>${esc(cfg?.script || '未设置')}</code></div>
        <div class="ps-info-row"><span>启动路径</span><code>${esc(p.path || '未设置')}</code></div>
        <div class="ps-info-row"><span>资源目录</span><code>${esc(cfg?.resourceDir || '未设置')}</code></div>
        <div class="c2-foot"><span>支持 .bat/.cmd/.ps1/.exe/.py 启动脚本</span><code>${p.railOn ? '运行中' : '静默'}</code></div>
      </div>`;
  }
  if (p.kind === 'presets') {
    return col2HeadHtml(p, '<button class="dock-tab active" type="button">提示词预设</button><button class="dock-tab" type="button">生成参数</button>') + presetsBodyHtml(p);
  }
  if (p.kind === 'llama') {
    return col2HeadHtml(p, '<button class="dock-tab active" type="button">启动项</button><button class="dock-tab" type="button">日志</button>') + llamaBodyHtml();
  }
  if (p.kind === 'docker') {
    return col2HeadHtml(p, '<button class="dock-tab active" type="button">启动项</button><button class="dock-tab" type="button">日志</button>') + dockerBodyHtml();
  }
  return col2HeadHtml(p, '<button class="dock-tab active" type="button">工作流</button><button class="dock-tab" type="button">启动项</button>') + workflowsBodyHtml(p);
}

function renderProjectSettingsHtml(): string {
  const entries = [...state.projectConfig.builtins, ...state.projectConfig.custom];
  const rows = entries.map((e) => `
    <div class="ps-row${e.hidden ? ' is-hidden' : ''}" data-project-id="${esc(e.id)}" data-builtin="${e.builtin ? '1' : '0'}">
      <div class="ps-row-head">
        <b>${esc(e.name)}</b>
        <span class="ps-badge">${e.builtin ? '内置' : '自定义'}</span>
        <button class="ps-mini${e.hidden ? ' off' : ''}" type="button" data-action="project-toggle-hidden" data-id="${esc(e.id)}" title="${e.hidden ? '点击显示' : '点击隐藏'}">${e.hidden ? '隐藏中' : '显示中'}</button>
        ${e.builtin ? '' : `<button class="ps-mini danger" type="button" data-action="project-delete" data-id="${esc(e.id)}" title="删除自定义项目">删除</button>`}
      </div>
      <label class="ps-label"><span>名称</span><input class="field ps-input" data-ps-field="name" value="${esc(e.name)}" autocomplete="off" spellcheck="false"></label>
      <label class="ps-label"><span>启动路径</span><input class="field ps-input" data-ps-field="launchPath" value="${esc(e.launchPath)}" placeholder="工作目录或启动入口路径" autocomplete="off" spellcheck="false"></label>
      <label class="ps-label"><span>启动脚本</span><input class="field ps-input" data-ps-field="script" value="${esc(e.script)}" placeholder="${e.builtin ? '留空使用内置启动器' : '.bat / .ps1 / .exe / .py'}" autocomplete="off" spellcheck="false"></label>
      <label class="ps-label"><span>资源目录</span><input class="field ps-input" data-ps-field="resourceDir" value="${esc(e.resourceDir)}" placeholder="可选；填写后顶部项目栏出现" autocomplete="off" spellcheck="false"></label>
      <div class="ps-row-actions"><button class="btn compact primary" type="button" data-action="project-save" data-id="${esc(e.id)}">保存</button></div>
    </div>`).join('');
  return `
    ${settingsTabsHtml('projects')}
    <div class="ps-body" id="settingsPanel-projects" role="tabpanel" aria-labelledby="settingsTab-projects">
      <div class="ps-section-head"><span>已有项目</span><small>${entries.length} 个</small></div>
      ${rows}
      <div class="ps-section-head"><span>添加新项目</span><small>可插拔</small></div>
      <div class="ps-add" id="psAddForm">
        <label class="ps-label"><span>名称</span><input class="field ps-input" data-add-field="name" placeholder="项目名称" autocomplete="off" spellcheck="false"></label>
        <label class="ps-label"><span>启动脚本</span><input class="field ps-input" data-add-field="script" placeholder=".bat / .ps1 / .exe / .py 路径" autocomplete="off" spellcheck="false"></label>
        <label class="ps-label"><span>启动路径</span><input class="field ps-input" data-add-field="launchPath" placeholder="工作目录（可留空）" autocomplete="off" spellcheck="false"></label>
        <label class="ps-label"><span>资源目录</span><input class="field ps-input" data-add-field="resourceDir" placeholder="可选；填写后顶部出现资源项目" autocomplete="off" spellcheck="false"></label>
        <button class="btn compact primary" type="button" data-action="project-add">＋ 添加项目</button>
      </div>
    </div>`;
}

function findProjectRow(id: string): HTMLElement | null {
  const rows = document.querySelectorAll<HTMLElement>('.ps-row');
  for (const row of rows) {
    if (row.dataset.projectId === id) return row;
  }
  return null;
}

async function persistProjectRow(id: string): Promise<void> {
  const cfg = getProjectConfigEntry(id);
  const row = findProjectRow(id);
  if (!cfg || !row) return;
  const val = (field: string): string => (row.querySelector<HTMLInputElement>(`[data-ps-field="${field}"]`)?.value ?? '').trim();
  const patch = { name: val('name'), launchPath: val('launchPath'), script: val('script'), resourceDir: val('resourceDir') };
  if (!patch.name) {
    toast('请填写项目名称');
    return;
  }
  const api = getApi();
  if (!api) {
    toast('未连接主进程');
    return;
  }
  const prevAsset = state.project;
  try {
    const res = cfg.builtin
      ? (typeof api.saveBuiltinProject === 'function' ? await api.saveBuiltinProject(id, patch) : null)
      : (typeof api.updateProject === 'function' ? await api.updateProject(id, patch) : null);
    if (!res || !res.ok) {
      toast(res?.message || '保存项目设置失败');
      return;
    }
    if (res.config) applyProjectConfig(res.config, true);
    else await loadProjectConfig();
    delete state.assetsCache[id];
    delete state.assetsPending[id];
    toast(`已保存项目设置：${patch.name}`);
    if (state.project === id) {
      renderFolderHead();
      void openProjectAssets(id, true);
    } else if (state.project !== prevAsset) {
      void openProjectAssets(state.project, true);
    }
  } catch {
    toast('保存项目设置失败');
  }
}

async function addProjectFromForm(): Promise<void> {
  const form = document.getElementById('psAddForm');
  if (!form) return;
  const val = (field: string): string => (form.querySelector<HTMLInputElement>(`[data-add-field="${field}"]`)?.value ?? '').trim();
  const payload = { name: val('name'), script: val('script'), launchPath: val('launchPath'), resourceDir: val('resourceDir') };
  if (!payload.name) {
    toast('请填写项目名称');
    return;
  }
  const api = getApi();
  if (!api || typeof api.addProject !== 'function') {
    toast('未连接主进程，无法添加项目');
    return;
  }
  try {
    const res = await api.addProject(payload);
    if (!res.ok) {
      toast(res.message || '添加项目失败');
      return;
    }
    const newId = res.project?.id || '';
    if (res.config) applyProjectConfig(res.config, true);
    else await loadProjectConfig();
    if (newId) void probeOneProject(newId);
    toast(payload.resourceDir ? `已添加项目：${payload.name}（顶部已出现资源项目）` : `已添加项目：${payload.name}`);
  } catch {
    toast('添加项目失败');
  }
}

async function toggleProjectHiddenAction(id: string): Promise<void> {
  const cfg = getProjectConfigEntry(id);
  if (!cfg) return;
  const api = getApi();
  if (!api) {
    toast('未连接主进程');
    return;
  }
  const nextHidden = !cfg.hidden;
  const prevAsset = state.project;
  try {
    const res = cfg.builtin
      ? (typeof api.saveBuiltinProject === 'function' ? await api.saveBuiltinProject(id, { hidden: nextHidden }) : null)
      : (typeof api.updateProject === 'function' ? await api.updateProject(id, { hidden: nextHidden }) : null);
    if (!res || !res.ok) {
      toast(res?.message || '操作失败');
      return;
    }
    if (res.config) applyProjectConfig(res.config, true);
    else await loadProjectConfig();
    toast(nextHidden ? `已隐藏：${cfg.name}` : `已显示：${cfg.name}`);
    if (state.project !== prevAsset) {
      renderFolderHead();
      void openProjectAssets(state.project, true);
    }
  } catch {
    toast('操作失败');
  }
}

async function deleteProjectAction(id: string): Promise<void> {
  const cfg = getProjectConfigEntry(id);
  if (!cfg || cfg.builtin) return;
  const api = getApi();
  if (!api || typeof api.deleteProject !== 'function') {
    toast('未连接主进程，无法删除项目');
    return;
  }
  const prevAsset = state.project;
  try {
    const res = await api.deleteProject(id);
    if (!res.ok) {
      toast(res.message || '删除项目失败');
      return;
    }
    if (res.config) applyProjectConfig(res.config, true);
    else await loadProjectConfig();
    delete state.assetsCache[id];
    delete state.assetsPending[id];
    toast(`已删除项目：${cfg.name}`);
    if (state.project !== prevAsset) {
      renderFolderHead();
      void openProjectAssets(state.project, true);
    }
  } catch {
    toast('删除项目失败');
  }
}

function renderCol2(preserveScroll = false): void {
  const container = document.getElementById('col2');
  if (!container) return;
  const ws = document.getElementById('workspace');
  ws?.classList.toggle('col2-collapsed', state.col2Collapsed);
  container.classList.toggle('collapsed', state.col2Collapsed);
  if (state.col2Collapsed) {
    container.innerHTML = `<button class="collapsed-bar" type="button" data-action="toggle-col2" title="展开工作流面板" aria-label="展开工作流面板"><span class="collapsed-arrow" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg></span><span class="collapsed-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="6" height="5" rx="1.5"/><rect x="15" y="4" width="6" height="5" rx="1.5"/><rect x="9" y="15" width="6" height="5" rx="1.5"/><path d="M6 9v3h12V9M12 12v3"/></svg></span></button>`;
    return;
  }
  if (state.showProjectSettings) {
    container.innerHTML = state.settingsTab === 'mcp-cli' ? renderAgentPanelHtml(state.agentConfig) : renderProjectSettingsHtml();
    return;
  }
  const prevScroll = preserveScroll ? (container.querySelector('.wf-list')?.scrollTop ?? 0) : 0;
  const p = getProjectDef(state.wfProject) ?? PROJECTS['comfy-img'];
  container.innerHTML = col2Html(p);
  if (preserveScroll) {
    const list = container.querySelector('.wf-list');
    if (list) list.scrollTop = prevScroll;
  }
}

/* ============================================================
 * 第三栏：媒体标签
 * ============================================================ */

interface MediaTagDef {
  label: string;
  count: number;
}

function normPathKey(p: string): string {
  return p.replace(/\//g, '\\').toLowerCase();
}

function tagsForPath(pid: string, filePath: string): string[] {
  const data = state.embedTagsCache[pid];
  if (!data || !data.byPath) return [];
  const key = normPathKey(filePath);
  for (const k of Object.keys(data.byPath)) {
    if (normPathKey(k) === key) return data.byPath[k] ?? [];
  }
  return [];
}

async function refreshEmbedTags(pid: string, options?: { silent?: boolean }): Promise<void> {
  const silent = options?.silent === true;
  const api = getApi();
  if (!api || typeof api.embedTags !== 'function') {
    state.embedTagsCache[pid] = { indexed: 0, tags: [], byPath: {} };
    if (!silent && state.project === pid) {
      renderMediaTags();
      renderMasonry();
      updateOptionsBar();
      updateSelectionUI();
    }
    return;
  }
  try {
    const data = await api.embedTags(pid);
    const safe: EmbedTagsResult = {
      indexed: Number(data && data.indexed) || 0,
      tags: Array.isArray(data && data.tags) ? data.tags.filter((t) => t && typeof t.label === 'string').map((t) => ({ label: t.label, count: Number(t.count) || 0 })) : [],
      byPath: data && data.byPath && typeof data.byPath === 'object' ? data.byPath : {},
    };
    state.embedTagsCache[pid] = safe;
  } catch {
    state.embedTagsCache[pid] = { indexed: 0, tags: [], byPath: {} };
  }
  if (silent) return;
  if (state.project === pid) {
    // 卡片本身不显示标签；未启用标签筛选时只更新标签面板，避免整排卡片被重建、图片重新解码而造成闪屏。
    const hadTagFilter = !!state.mediaTagSelected;
    renderMediaTags();
    if (hadTagFilter) {
      renderMasonry();
      updateOptionsBar();
      updateSelectionUI();
    }
  }
  updateRetagButton();
}

function renderMediaTags(): void {
  const grid = document.getElementById('tagGrid');
  if (!grid) return;
  const data = state.embedTagsCache[state.project];
  const tags: MediaTagDef[] = data && Array.isArray(data.tags) ? data.tags.filter((t) => t.count > 0) : [];
  if (tags.length === 0) {
    state.mediaTagSelected = null;
    grid.innerHTML = '<div class="wf-empty" style="grid-column:1/-1">索引后生成标签</div>';
    updateRetagButton();
    return;
  }
  if (state.mediaTagSelected && !tags.some((t) => t.label === state.mediaTagSelected)) {
    state.mediaTagSelected = null;
  }
  const defs = state.tagDefs;
  const tagDefMap = new Map((defs?.tags ?? []).map((t) => [t.label, t]));
  const dims = (defs?.dimensions && defs.dimensions.length > 0 ? defs.dimensions : DEFAULT_TAXONOMY_DIMENSIONS).slice();
  const dimIndex = new Map<string, number>();
  dims.forEach((d, i) => dimIndex.set(`${d.group}:${d.name}`, i));
  const groups: Array<{ name: string; group: 'visual' | 'audio'; order: number; items: MediaTagDef[] }> = [];
  const groupIndex = new Map<string, number>();
  for (const tag of tags) {
    const def = tagDefMap.get(tag.label);
    const group: 'visual' | 'audio' = def?.group === 'audio' ? 'audio' : 'visual';
    const dimName = def?.dimension || (group === 'audio' ? '音频类别' : '主体');
    const key = `${group}:${dimName}`;
    let gi = groupIndex.get(key);
    if (gi === undefined) {
      gi = groups.length;
      groupIndex.set(key, gi);
      const rawOrder = dimIndex.get(key);
      const groupBase = group === 'visual' ? 0 : 100;
      groups.push({ name: dimName, group, order: rawOrder !== undefined ? groupBase + rawOrder : groupBase + 999, items: [] });
    }
    groups[gi].items.push(tag);
  }
  groups.sort((a, b) => a.order - b.order);
  grid.innerHTML = groups.map((g) => `
    <div class="tag-dim" data-dimension="${esc(g.name)}" data-group="${g.group}">
      <div class="tag-dim-head"><span>${esc(g.name)}</span><small>${g.items.length} 项</small></div>
      <div class="tag-dim-chips">
        ${g.items.map((t) => `<button class="chip tag-chip${state.mediaTagSelected === t.label ? ' on' : ''}" type="button" data-media-tag="${esc(t.label)}"><span>${esc(t.label)}</span><small>${t.count}</small></button>`).join('')}
      </div>
    </div>`).join('');
  updateRetagButton();
}

/* ============================================================
 * 标签定义管理（新建 / 编辑 / 删除）+ 重新打标
 * ============================================================ */

function normalizeTagDefs(input: unknown): TagDefs {
  const src = (input && typeof input === 'object') ? input as { threshold?: unknown; taxonomyVersion?: unknown; version?: unknown; dimensions?: unknown; tags?: unknown } : {};
  const dimensions: TaxonomyDimension[] = [];
  if (Array.isArray(src.dimensions)) {
    for (const item of src.dimensions) {
      if (!item || typeof item !== 'object') continue;
      const d = item as { name?: unknown; group?: unknown; description?: unknown; order?: unknown };
      const name = typeof d.name === 'string' ? d.name.trim() : '';
      if (!name) continue;
      const group: 'visual' | 'audio' = d.group === 'audio' ? 'audio' : 'visual';
      if (dimensions.some((x) => x.group === group && x.name === name)) continue;
      dimensions.push({
        name,
        group,
        description: typeof d.description === 'string' ? d.description.trim() : undefined,
        order: typeof d.order === 'number' && Number.isFinite(d.order) ? d.order : dimensions.length + 1,
      });
    }
  }
  const rawTags = Array.isArray(src.tags) ? src.tags : [];
  const tags: TagDef[] = [];
  for (const item of rawTags) {
    if (!item || typeof item !== 'object') continue;
    const t = item as { label?: unknown; prototype?: unknown; group?: unknown; dimension?: unknown };
    const label = typeof t.label === 'string' ? t.label.trim() : '';
    if (!label) continue;
    const group: 'visual' | 'audio' = t.group === 'audio' ? 'audio' : 'visual';
    const dimension = typeof t.dimension === 'string' && t.dimension.trim()
      ? t.dimension.trim()
      : (group === 'audio' ? '音频类别' : '主体');
    if (!dimensions.some((d) => d.group === group && d.name === dimension)) {
      dimensions.push({ name: dimension, group, order: 99 });
    }
    tags.push({
      label: label.startsWith('#') ? label : `#${label}`,
      prototype: typeof t.prototype === 'string' ? t.prototype : '',
      group,
      dimension,
    });
  }
  const rawVersion = typeof src.taxonomyVersion === 'number' ? src.taxonomyVersion : (typeof src.version === 'number' ? src.version : 0);
  return {
    threshold: Number(src.threshold) > 0 ? Number(src.threshold) : 0.28,
    taxonomyVersion: rawVersion,
    dimensions,
    tags,
  };
}

function applyTagDefs(defs?: unknown): void {
  if (defs !== undefined) state.tagDefs = normalizeTagDefs(defs);
  state.tagDefsLoaded = true;
}

function updateTagDefButtons(): void {
  const api = getApi();
  const available = !!(api && typeof api.tagDefs === 'function');
  for (const id of ['tagNewBtn', 'tagManageBtn']) {
    const btn = document.getElementById(id) as HTMLButtonElement | null;
    if (!btn) continue;
    btn.disabled = !available;
    if (!available) btn.title = '未连接主进程，无法管理标签';
  }
}

async function fetchTagDefs(force = false): Promise<TagDefs> {
  updateTagDefButtons();
  if (!force && state.tagDefsLoaded && state.tagDefs) return state.tagDefs;
  const api = getApi();
  if (!api || typeof api.tagDefs !== 'function') {
    state.tagDefs = state.tagDefs ?? { threshold: 0.28, tags: [] };
    state.tagDefsLoaded = true;
    return state.tagDefs;
  }
  try {
    const defs = await api.tagDefs();
    state.tagDefs = normalizeTagDefs(defs);
  } catch {
    state.tagDefs = state.tagDefs ?? { threshold: 0.28, tags: [] };
  }
  state.tagDefsLoaded = true;
  updateTagDefButtons();
  if (state.embedTagsCache[state.project]) renderMediaTags();
  return state.tagDefs;
}

function updateRetagButton(): void {
  const btn = document.getElementById('embedRetagBtn') as HTMLButtonElement | null;
  if (!btn) return;
  const api = getApi();
  const data = state.embedTagsCache[state.project];
  const indexed = Math.max(Number(state.embedIndexed) || 0, Number(data && data.indexed) || 0);
  const show = indexed > 0 && !!(api && typeof api.embedRetag === 'function');
  btn.hidden = !show;
  btn.disabled = !show;
}

function isTagDefModalOpen(): boolean {
  const el = document.getElementById('tagDefModal');
  return !!el && !(el as HTMLElement).hidden;
}

function isTagDefsModalOpen(): boolean {
  const el = document.getElementById('tagDefsModal');
  return !!el && !(el as HTMLElement).hidden;
}

function getTaxonomyDimensions(): TaxonomyDimension[] {
  const dims = state.tagDefs?.dimensions;
  return dims && dims.length > 0 ? dims : DEFAULT_TAXONOMY_DIMENSIONS;
}

function populateTagDimensionOptions(group: 'visual' | 'audio', selected?: string): void {
  const el = document.getElementById('tagDefDimension') as HTMLSelectElement | null;
  if (!el) return;
  const dims = getTaxonomyDimensions()
    .filter((d) => d.group === group)
    .slice()
    .sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
  const list = dims.length > 0 ? dims : DEFAULT_TAXONOMY_DIMENSIONS.filter((d) => d.group === group);
  el.innerHTML = list.map((d) => `<option value="${esc(d.name)}"${selected === d.name ? ' selected' : ''}>${esc(d.name)}</option>`).join('');
  if (selected && list.some((d) => d.name === selected)) el.value = selected;
}

function openTagDefModal(label: string | null = null): void {
  const modal = document.getElementById('tagDefModal');
  if (!modal) return;
  void (async () => {
    const defs = await fetchTagDefs(true);
    const existing = label ? defs.tags.find((t) => t.label === label) : undefined;
    state.tagEditLabel = existing ? existing.label : label;
    const title = document.getElementById('tagDefModalTitle');
    if (title) title.textContent = existing ? '编辑标签' : '新建标签';
    const nameInput = document.getElementById('tagDefName') as HTMLInputElement | null;
    const protoInput = document.getElementById('tagDefPrototype') as HTMLTextAreaElement | null;
    const groupInput = document.getElementById('tagDefGroup') as HTMLSelectElement | null;
    if (nameInput) nameInput.value = existing ? existing.label : (label ?? '');
    if (protoInput) protoInput.value = existing ? existing.prototype : '';
    if (groupInput) groupInput.value = existing ? existing.group : 'visual';
    const group: 'visual' | 'audio' = groupInput?.value === 'audio' ? 'audio' : 'visual';
    populateTagDimensionOptions(group, existing?.dimension);
    modal.hidden = false;
    if (nameInput) { nameInput.focus(); nameInput.select(); }
  })();
}

function closeTagDefModal(): void {
  const modal = document.getElementById('tagDefModal');
  if (modal) modal.hidden = true;
  state.tagEditLabel = null;
}

function renderTagDefsList(): void {
  const list = document.getElementById('tagDefsList');
  if (!list) return;
  const defs = state.tagDefs?.tags ?? [];
  if (defs.length === 0) {
    list.innerHTML = '<div class="wf-empty">暂无标签定义，点击下方「＋ 新建标签」添加</div>';
    return;
  }
    list.innerHTML = defs.map((d) => `
      <div class="tag-def-row" data-label="${esc(d.label)}">
        <span class="tag-def-main">
          <span class="tag-def-top"><span class="tag-def-label">${esc(d.label)}</span><span class="tag-def-group">${d.group === 'audio' ? '音频' : '图片/视频'}</span><span class="tag-def-dim">${esc(d.dimension || (d.group === 'audio' ? '音频类别' : '主体'))}</span></span>
          <span class="tag-def-proto" title="${esc(d.prototype)}">${esc(d.prototype || '（无原型描述）')}</span>
        </span>
      <button class="link" type="button" data-action="tag-def-edit" data-label="${esc(d.label)}" title="编辑标签" aria-label="编辑标签 ${esc(d.label)}">编辑</button>
      <button class="tm-del" type="button" data-action="tag-def-del" data-label="${esc(d.label)}" title="删除标签" aria-label="删除标签 ${esc(d.label)}">×</button>
    </div>`).join('');
}

async function openTagDefsModal(): Promise<void> {
  const modal = document.getElementById('tagDefsModal');
  if (!modal) return;
  modal.hidden = false;
  renderTagDefsList();
  await fetchTagDefs(true);
  renderTagDefsList();
}

function closeTagDefsModal(): void {
  const modal = document.getElementById('tagDefsModal');
  if (modal) modal.hidden = true;
}

async function maybeRetagAfterDefChange(savedToast: string, idleToast: string): Promise<void> {
  const api = getApi();
  const pid = state.project;
  const indexed = Math.max(Number(state.embedIndexed) || 0, Number(state.embedTagsCache[pid]?.indexed) || 0);
  if (indexed > 0 && api && typeof api.embedRetag === 'function') {
    toast(savedToast);
    try {
      const r = await api.embedRetag(pid);
      if (r && r.ok === false) toast(r.message || '重新打标失败');
    } catch {
      toast('重新打标失败');
    }
    await refreshEmbedStatus();
  } else {
    toast(idleToast);
  }
}

async function saveTagDefFromModal(): Promise<void> {
  const api = getApi();
  const nameEl = document.getElementById('tagDefName') as HTMLInputElement | null;
  const protoEl = document.getElementById('tagDefPrototype') as HTMLTextAreaElement | null;
  const groupEl = document.getElementById('tagDefGroup') as HTMLSelectElement | null;
  const dimensionEl = document.getElementById('tagDefDimension') as HTMLSelectElement | null;
  const rawName = (nameEl?.value ?? '').trim();
  if (!rawName) { toast('请填写标签名'); nameEl?.focus(); return; }
  const label = rawName.startsWith('#') ? rawName : `#${rawName}`;
  const prototype = (protoEl?.value ?? '').trim();
  if (!prototype) { toast('请填写原型描述'); protoEl?.focus(); return; }
  const group: TagDef['group'] = groupEl?.value === 'audio' ? 'audio' : 'visual';
  const dimension = (dimensionEl?.value ?? '').trim() || (group === 'audio' ? '音频类别' : '主体');
  if (!api || typeof api.tagSaveDef !== 'function') {
    toast('未连接主进程，无法保存标签定义');
    return;
  }
  const editing = state.tagEditLabel;
  try {
    const res = await api.tagSaveDef({ label, prototype, group, dimension });
    if (res && res.ok === false) {
      toast(res.message || '保存标签失败');
      return;
    }
    if (editing && editing !== label && typeof api.tagDeleteDef === 'function') {
      try { await api.tagDeleteDef(editing); } catch { /* ignore */ }
    }
    applyTagDefs(res?.defs);
    if (!res || res.defs === undefined) await fetchTagDefs(true);
    closeTagDefModal();
    toast(res?.message || `已保存标签定义：${label}`);
    if (isTagDefsModalOpen()) renderTagDefsList();
    await maybeRetagAfterDefChange('已保存，正在重新打标…', '已保存标签定义，索引后生效');
  } catch {
    toast('保存标签失败');
  }
}

async function deleteTagDef(label: string): Promise<void> {
  const api = getApi();
  if (!api || typeof api.tagDeleteDef !== 'function') {
    toast('未连接主进程，无法删除标签定义');
    return;
  }
  try {
    const res = await api.tagDeleteDef(label);
    if (res && res.ok === false) {
      toast(res.message || '删除标签失败');
      return;
    }
    applyTagDefs(res?.defs);
    if (!res || res.defs === undefined) await fetchTagDefs(true);
    renderTagDefsList();
    toast(res?.message || `已删除标签定义：${label}`);
    await maybeRetagAfterDefChange('已删除，正在重新打标…', '已删除标签定义');
    await refreshEmbedTags(state.project);
  } catch {
    toast('删除标签失败');
  }
}

async function retagCurrentProject(): Promise<void> {
  const api = getApi();
  const pid = state.project;
  if (!api || typeof api.embedRetag !== 'function') {
    toast('重新打标不可用');
    return;
  }
  try {
    const res = await api.embedRetag(pid);
    toast(res.message || (res.ok ? '已开始重新打标' : '重新打标失败'));
    await refreshEmbedStatus();
  } catch {
    toast('重新打标失败');
  }
}

/* ============================================================
 * 第四栏：当前项目真实资源（文件夹 / 卡片 / 选择）
 * ============================================================ */

function isMediaKind(f: MediaFile): boolean {
  return f.kind === 'image' || f.kind === 'video' || f.kind === 'audio'
    || f.kind === 'design' || f.kind === 'model' || f.kind === 'file';
}

function isAssetFileKind(kind: MediaFile['kind']): boolean {
  return kind === 'design' || kind === 'model' || kind === 'file';
}

function assetKindLabel(kind: MediaFile['kind']): string {
  if (kind === 'model') return '3D 模型';
  if (kind === 'design') return '设计 / 矢量源文件';
  return '素材文件';
}

function toMs(n: number): number {
  if (!n || !isFinite(n) || n <= 0) return 0;
  return n < 1e12 ? n * 1000 : n;
}

function formatFolderTime(ms: number): string {
  const t = toMs(ms);
  if (!t) return '';
  const d = new Date(t);
  const pad = (x: number): string => String(x).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatSize(bytes: number): string {
  if (!bytes || !isFinite(bytes) || bytes <= 0) return '';
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

function formatDuration(sec: number): string {
  if (!isFinite(sec) || sec < 0) return '';
  const s = Math.round(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function fileExt(name: string): string {
  const m = /\.([a-z0-9]+)$/i.exec(name);
  return m ? m[1].toUpperCase() : '';
}

function findMediaByPath(path: string): MediaFile | undefined {
  return state.currentFiles.find((f) => f.path === path);
}

function currentFolderPath(pid: string): string {
  return state.currentFolder[pid] ?? '';
}

function visibleMediaFiles(): MediaFile[] {
  const q = state.search.trim().toLowerCase();
  const now = Date.now();
  const timeLimits: Record<string, number> = {
    '今天': 24 * 60 * 60 * 1000,
    '3天内': 3 * 24 * 60 * 60 * 1000,
    '1周内': 7 * 24 * 60 * 60 * 1000,
    '1月内': 30 * 24 * 60 * 60 * 1000,
  };
  return state.currentFiles.filter((f) => {
    if (!isMediaKind(f)) return false;
    if (q && !(f.name.toLowerCase().includes(q) || f.path.toLowerCase().includes(q))) return false;
    const tf = state.timeFilter;
    if (tf) {
      if (tf === '收藏') {
        if (!state.favorites.has(f.path)) return false;
      } else {
        const lim = timeLimits[tf] ?? 0;
        const t = toMs(f.mtime);
        if (!(lim > 0) || !t || now - t > lim) return false;
      }
    }
    const mt = state.mediaTagSelected;
    if (mt && !tagsForPath(state.project, f.path).includes(mt)) return false;
    return true;
  });
}

function renderFolders(): void {
  const el = document.getElementById('folderList');
  if (!el) return;
  const pid = state.project;
  const assets = state.assetsCache[pid];
  if (!assets) {
    el.innerHTML = '<div class="wf-empty">加载中…</div>';
    return;
  }
  if (!assets.exists) {
    el.innerHTML = `<div class="wf-empty">${esc(assets.message || '未找到输出目录')}</div>`;
    return;
  }
  const selected = currentFolderPath(pid);
  const rootCount = (assets.files ?? []).filter(isMediaKind).length;
  const parts: string[] = [];
  const rootCountLabel = assets.demo ? `${rootCount} 项示例` : `${rootCount} 项`;
  parts.push(`<button class="folder${selected === '' ? ' sel' : ''}" type="button" title="${assets.demo ? '根目录（示例）' : '根目录'}" data-folder="" data-folder-name="根目录">${ICON_FOLDER}<span class="fname">根目录</span><span class="fnum">${rootCountLabel}</span></button>`);
  for (const f of assets.folders ?? []) {
    parts.push(`<button class="folder${selected === f.path ? ' sel' : ''}" type="button" title="${esc(f.path)}" data-folder="${esc(f.path)}" data-folder-name="${esc(f.name)}">${ICON_FOLDER}<span class="fname">${esc(f.name)}</span><span class="fnum">${esc(formatFolderTime(f.mtime))}</span></button>`);
  }
  if (assets.demo) parts.push(`<div class="wf-empty">${esc(assets.message || DEMO_UNCONFIGURED_MESSAGE)}<br>可在「项目设置」中填写资源目录</div>`);
  else if (assets.message) parts.push(`<div class="wf-empty">${esc(assets.message)}</div>`);
  el.innerHTML = parts.join('');
}

async function fetchProjectAssets(pid: string, force = false): Promise<ProjectAssets | undefined> {
  const api = getApi();
  if (!api || typeof api.listProjectAssets !== 'function') {
    const demo = buildDemoAssets(pid);
    const fallback: ProjectAssets = demo ?? {
      projectId: pid,
      root: '',
      exists: false,
      folders: [],
      files: [],
      message: isBuiltinProjectId(pid) ? '尚未配置资源目录 · 请在「项目设置」中填写' : '未连接主进程',
    };
    state.assetsCache[pid] = fallback;
    return fallback;
  }
  if (!force && state.assetsCache[pid]) return state.assetsCache[pid];
  if (!force && state.assetsPending[pid]) return state.assetsPending[pid];
  state.assetsLoading = true;
  let req!: Promise<ProjectAssets>;
  req = (async () => {
    await Promise.resolve();
    let resolved: ProjectAssets;
    try {
      const data = await api.listProjectAssets!(pid);
      if (data && data.exists === true) {
        resolved = {
          ...data,
          projectId: pid,
          root: typeof data.root === 'string' ? data.root : '',
          folders: Array.isArray(data.folders) ? data.folders : [],
          files: Array.isArray(data.files) ? data.files : [],
        };
      } else {
        // 没有可用的本机资源目录：生图 / 视频 / 自动化项目展示明确标注的合成示例，其余项目给出配置引导。
        const demo = buildDemoAssets(pid);
        if (demo) {
          resolved = demo;
        } else {
          const backendMessage = data && typeof data.message === 'string' ? data.message.trim() : '';
          resolved = {
            projectId: pid,
            root: data && typeof data.root === 'string' ? data.root : '',
            exists: false,
            folders: [],
            files: [],
            message: backendMessage || '尚未配置资源目录 · 请在「项目设置」中填写',
          };
        }
      }
    } catch {
      const demo = buildDemoAssets(pid);
      resolved = demo ?? { projectId: pid, root: '', exists: false, folders: [], files: [], message: '读取项目资源失败' };
    }
    if (resolved.root) state.projectRootPaths[pid] = resolved.root;
    // 后发起的刷新若已开始，不让较旧的扫描覆盖缓存
    if (!state.assetsPending[pid] || state.assetsPending[pid] === req) {
      state.assetsCache[pid] = resolved;
      delete state.assetsPending[pid];
      state.assetsLoading = Object.keys(state.assetsPending).length > 0;
    }
    return resolved;
  })();
  state.assetsPending[pid] = req;
  return req;
}

async function loadCurrentFolderFiles(pid: string): Promise<void> {
  const startToken = projectLoadToken;
  const folderPath = currentFolderPath(pid);
  const assets = state.assetsCache[pid];
  if (!assets || !assets.exists) {
    state.currentFiles = [];
    state.filesLoading = false;
    state.filesMessage = assets?.message || '未找到输出目录';
    if (state.project === pid) { renderMasonry(); updateOptionsBar(); updateSelectionUI(); }
    return;
  }
  if (folderPath === '') {
    state.filesLoading = false;
    state.filesMessage = '';
    state.currentFiles = (assets.files ?? []).filter(isMediaKind);
    if (state.project === pid) { renderMasonry(); updateOptionsBar(); updateSelectionUI(); }
    return;
  }
  state.filesLoading = true;
  state.filesMessage = '';
  state.currentFiles = [];
  if (state.project === pid) { renderMasonry(); updateOptionsBar(); }
  const api = getApi();
  let files: MediaFile[] = [];
  if (api && typeof api.listFolderAssets === 'function') {
    try {
      files = await api.listFolderAssets(pid, folderPath);
    } catch {
      state.filesMessage = '读取文件夹失败';
    }
  } else {
    state.filesMessage = '未连接主进程';
  }
  if (state.project !== pid || currentFolderPath(pid) !== folderPath || startToken !== projectLoadToken) return;
  state.filesLoading = false;
  state.currentFiles = (files ?? []).filter(isMediaKind);
  renderMasonry();
  updateOptionsBar();
  updateSelectionUI();
}

async function openProjectAssets(pid: string, force = false, token?: number): Promise<void> {
  const data = await fetchProjectAssets(pid, force);
  if (state.project !== pid) return;
  if (token !== undefined && token !== projectLoadToken) return;
  if (!state.editingPath) renderFolderHead();
  const cur = currentFolderPath(pid);
  if (cur !== '' && data && !(data.folders ?? []).some((f) => f.path === cur)) {
    state.currentFolder[pid] = '';
    state.folderName[pid] = '根目录';
  }
  renderFolders();
  await loadCurrentFolderFiles(pid);
}

async function selectFolder(pid: string, folderPath: string, folderName: string): Promise<void> {
  stopAllPlayback();
  closeZoom();
  projectLoadToken += 1;
  if (projectLoadTimer !== undefined) { window.clearTimeout(projectLoadTimer); projectLoadTimer = undefined; }
  state.currentFolder[pid] = folderPath;
  state.folderName[pid] = folderName || (folderPath === '' ? '根目录' : folderPath.split(/[\\/]/).pop() || '');
  state.selectedFiles.clear();
  state.lastClickedSelectableIndex = -1;
  state.search = '';
  state.page = 0;
  const search = document.getElementById('mediaSearch') as HTMLInputElement | null;
  if (search) search.value = '';
  renderFolders();
  await loadCurrentFolderFiles(pid);
}

/* 设计 / 3D / 通用素材：懒加载系统缩略图（Windows Shell 可提供则显示，否则保留格式占位卡） */
const assetThumbCache = new Map<string, string | null>();
const assetThumbPending = new Set<string>();
const assetThumbQueue: string[] = [];
let assetThumbActive = 0;
const ASSET_THUMB_CONCURRENCY = 3;

function applyAssetThumb(path: string, dataUrl: string): void {
  assetThumbCache.set(path, dataUrl);
  document.querySelectorAll<HTMLElement>('.asset-card').forEach((card) => {
    if (card.dataset.path !== path) return;
    const img = card.querySelector<HTMLImageElement>('.asset-thumb-img');
    const wrap = card.querySelector<HTMLElement>('.asset-thumb');
    if (!img) return;
    img.src = dataUrl;
    img.hidden = false;
    wrap?.classList.add('has-thumb');
  });
}

async function pumpAssetThumbQueue(): Promise<void> {
  if (assetThumbActive >= ASSET_THUMB_CONCURRENCY) return;
  while (assetThumbActive < ASSET_THUMB_CONCURRENCY && assetThumbQueue.length > 0) {
    const path = assetThumbQueue.shift() as string;
    if (assetThumbCache.has(path)) {
      assetThumbPending.delete(path);
      continue;
    }
    assetThumbActive += 1;
    void (async () => {
      try {
        const api = getApi();
        const res = api && typeof api.getAssetThumbnail === 'function' ? await api.getAssetThumbnail(path) : null;
        const dataUrl = res && res.ok && typeof res.dataUrl === 'string' && res.dataUrl.startsWith('data:image/') ? res.dataUrl : '';
        if (dataUrl) applyAssetThumb(path, dataUrl);
        else assetThumbCache.set(path, null);
      } catch {
        assetThumbCache.set(path, null);
      } finally {
        assetThumbPending.delete(path);
        assetThumbActive -= 1;
        void pumpAssetThumbQueue();
      }
    })();
  }
}

function requestAssetThumb(path: string): void {
  if (!path || assetThumbCache.has(path) || assetThumbPending.has(path)) return;
  const api = getApi();
  if (!api || typeof api.getAssetThumbnail !== 'function') {
    assetThumbCache.set(path, null);
    return;
  }
  assetThumbPending.add(path);
  assetThumbQueue.push(path);
  void pumpAssetThumbQueue();
}

function activateAssetThumb(card: HTMLElement): void {
  const path = card.dataset.thumbPath || card.dataset.path || '';
  if (!path) return;
  if (assetThumbCache.has(path)) {
    const cached = assetThumbCache.get(path);
    if (cached) applyAssetThumb(path, cached);
    return;
  }
  requestAssetThumb(path);
}

function assetCardHtml(file: MediaFile): string {
  const meta = formatSize(file.size);
  const fav = state.favorites.has(file.path);
  const selected = state.selectedFiles.has(file.path);
  const favLabel = fav ? '取消收藏' : '收藏';
  const ext = fileExt(file.name) || 'FILE';
  return `
    <article class="card asset-card asset-${esc(file.kind)}${selected ? ' sel' : ''}" data-path="${esc(file.path)}" data-file="${esc(file.name)}" data-kind="${esc(file.kind)}" data-thumb-path="${esc(file.path)}" data-ext="${esc(ext)}" draggable="true" title="双击用系统默认应用打开">
      <div class="thumb asset-thumb">
        <div class="asset-fallback" aria-hidden="true">
          <span class="asset-ext">${esc(ext)}</span>
          <span class="asset-cat">${esc(assetKindLabel(file.kind))}</span>
        </div>
        <img class="asset-thumb-img" alt="${esc(file.name)}" draggable="false" hidden>
        <button class="favorite${fav ? ' on' : ''}" type="button" title="${favLabel}" aria-label="${favLabel}">${ICON_STAR}</button>
        <button class="pick" type="button" title="选中（Ctrl / Shift 可多选）" aria-label="选中 ${esc(file.name)}">✓</button>
        <span class="kind">${esc(ext)}</span>
        <button class="asset-open" type="button" title="用系统默认应用打开" aria-label="用系统默认应用打开 ${esc(file.name)}">${ICON_OPEN}</button>
        <div class="img-caption">
          <span class="cname" title="${esc(file.name)}">${esc(file.name)}</span>
          <span class="csize">${esc(meta)}</span>
        </div>
      </div>
    </article>`;
}

function mediaCardHtml(file: MediaFile): string {
  const meta = formatSize(file.size);
  if (file.kind === 'image') {
    const fav = state.favorites.has(file.path);
    const selected = state.selectedFiles.has(file.path);
    const favLabel = fav ? '取消收藏' : '收藏';
    const ratio = imageAspectCache.get(file.path);
    const ratioStyle = ratio ? ` style="aspect-ratio:${ratio}"` : '';
    return `
      <article class="card${selected ? ' sel' : ''}" data-path="${esc(file.path)}" data-file="${esc(file.name)}" data-kind="image" draggable="true">
        <div class="thumb">
          <img class="lazy-card-img" data-lazy-src="${esc(file.url)}" data-lazy-path="${esc(file.path)}" alt="${esc(file.name)}" draggable="false" decoding="async"${ratioStyle}>
          <button class="favorite${fav ? ' on' : ''}" type="button" title="${favLabel}" aria-label="${favLabel}">${ICON_STAR}</button>
          <button class="pick" type="button" title="选中（Ctrl / Shift 可多选）" aria-label="选中 ${esc(file.name)}">✓</button>
          <span class="kind">${esc(fileExt(file.name) || 'IMG')}</span>
          <div class="img-caption">
            <span class="cname" title="${esc(file.name)}">${esc(file.name)}</span>
            <span class="csize">${esc(meta)}</span>
          </div>
        </div>
      </article>`;
  }
  if (file.kind === 'video') {
    const fav = state.favorites.has(file.path);
    const selected = state.selectedFiles.has(file.path);
    const favLabel = fav ? '取消收藏' : '收藏';
    return `
      <article class="card${selected ? ' sel' : ''}" data-path="${esc(file.path)}" data-file="${esc(file.name)}" data-kind="video" draggable="true">
        <div class="thumb">
          <video class="video-el" data-lazy-src="${esc(file.url)}" muted preload="metadata" playsinline draggable="false"></video>
          <button class="favorite${fav ? ' on' : ''}" type="button" title="${favLabel}" aria-label="${favLabel}">${ICON_STAR}</button>
          <button class="pick" type="button" title="选中（Ctrl / Shift 可多选）" aria-label="选中 ${esc(file.name)}">✓</button>
          <span class="kind">${esc(fileExt(file.name) || 'VIDEO')}</span>
          <button class="play-btn" type="button" title="点击播放" aria-label="播放 ${esc(file.name)}">${ICON_PLAY}</button>
        </div>
        <div class="cmeta">
          <div class="cname" title="${esc(file.name)}">${esc(file.name)}</div>
          <div class="ctags"><span class="cconf">${esc(meta)}</span></div>
        </div>
      </article>`;
  }
  if (isAssetFileKind(file.kind)) return assetCardHtml(file);
  const waves = [8, 14, 9, 16, 11, 18, 7, 13, 10, 15, 8, 12, 17, 9, 14, 7, 12, 10, 15, 8].map((h) => `<i style="height:${h}px"></i>`).join('');
  const selected = state.selectedFiles.has(file.path);
  return `
    <article class="card audio-card${selected ? ' sel' : ''}" data-path="${esc(file.path)}" data-file="${esc(file.name)}" data-kind="audio" draggable="true">
      <div class="audio-top">
        <button class="aplay" type="button" title="播放 / 暂停" aria-label="播放 ${esc(file.name)}">${ICON_PLAY}</button>
        <div class="wave">${waves}</div>
        <span class="adur">--:--</span>
      </div>
      <div class="a-name" title="${esc(file.name)}">${esc(file.name)}<button class="pick pick-inline" type="button" title="选中（Ctrl / Shift 可多选）" aria-label="选中 ${esc(file.name)}">✓</button></div>
      <audio class="audio-el" data-lazy-src="${esc(file.url)}" preload="metadata"></audio>
      <div class="ctags"><span class="cconf">${esc(meta)}</span></div>
    </article>`;
}

/* 媒体按需加载：只给当前视口 ±900px 的卡片挂 src，滚出后卸载以释放解码内存与媒体控件 */
const imageAspectCache = new Map<string, string>();
let masonryImgObserver: IntersectionObserver | null = null;

function bindLazyImages(root: HTMLElement): void {
  masonryImgObserver?.disconnect();
  masonryImgObserver = null;
  const cards = Array.from(root.querySelectorAll<HTMLElement>('.card')).filter((card) => !!card.dataset.thumbPath || !!card.querySelector('img[data-lazy-src], video[data-lazy-src]'));
  if (cards.length === 0) return;
  masonryImgObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const card = entry.target as HTMLElement;
      if (!card.isConnected) continue;
      if (entry.isIntersecting && card.dataset.thumbPath) activateAssetThumb(card);
      // 音频不随视口自动加载：WAV 体积大，仅在悬停/点击播放时按需拉流
      const nodes = card.querySelectorAll<HTMLElement>('img[data-lazy-src], video[data-lazy-src]');
      for (const el of nodes) {
        const dataSrc = el.dataset.lazySrc;
        if (!dataSrc) continue;
        if (entry.isIntersecting) {
          if (!el.getAttribute('src')) {
            el.setAttribute('src', dataSrc);
            if (el.tagName === 'AUDIO') el.setAttribute('controls', '');
          }
        } else if (el.getAttribute('src')) {
          if (el.tagName === 'AUDIO' || el.tagName === 'VIDEO') {
            const media = el as HTMLMediaElement;
            if (!media.paused) continue; // 正在播放的媒体不卸载
            media.removeAttribute('src');
            if (el.tagName === 'AUDIO') media.removeAttribute('controls');
            try { media.load(); } catch { /* ignore */ }
          } else {
            el.removeAttribute('src');
          }
        }
      }
    }
  }, { root, rootMargin: '400px 0px', threshold: 0.01 });
  cards.forEach((card) => {
    card.querySelectorAll<HTMLImageElement>('img[data-lazy-src]').forEach((img) => {
      img.addEventListener('load', () => {
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          const ratio = `${img.naturalWidth} / ${img.naturalHeight}`;
          img.style.aspectRatio = ratio;
          const key = img.dataset.lazyPath;
          if (key) imageAspectCache.set(key, ratio);
        }
      });
    });
    masonryImgObserver!.observe(card);
  });
}

function renderMasonry(): void {
  const masonry = document.getElementById('masonry');
  if (!masonry) return;
  masonry.style.gridTemplateColumns = `repeat(${state.gridColumns}, minmax(0, 1fr))`;
  masonryImgObserver?.disconnect();
  masonryImgObserver = null;
  clearHoverTimer();
  clearLongPress();
  hoverCard = null;
  pauseAllInlineMedia();
  const assets = state.assetsCache[state.project];
  if (!assets) {
    masonry.innerHTML = '<div class="wf-empty" style="column-span:all">正在加载…</div>';
    return;
  }
  if (!assets.exists) {
    masonry.innerHTML = `<div class="wf-empty" style="column-span:all">${esc(assets.message || '未找到输出目录')}</div>`;
    return;
  }
  if (state.filesLoading) {
    masonry.innerHTML = '<div class="wf-empty" style="column-span:all">正在读取…</div>';
    return;
  }
  if (state.filesMessage) {
    masonry.innerHTML = `<div class="wf-empty" style="column-span:all">${esc(state.filesMessage)}</div>`;
    return;
  }
  const demoBanner = assets.demo
    ? `<div class="demo-banner" role="note"><b>示例内容</b><span>当前未连接本机资源目录，以下卡片为仓库自带的合成示例；在「项目设置」中填写资源目录后将显示本机资源。</span></div>`
    : '';
  const visible = visibleMediaFiles();
  if (visible.length === 0) {
    masonry.innerHTML = demoBanner + '<div class="wf-empty" style="column-span:all">此文件夹暂无支持展示的资源</div>';
    return;
  }
  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  state.page = Math.min(Math.max(0, state.page), pageCount - 1);
  const start = state.page * PAGE_SIZE;
  const pageItems = visible.slice(start, start + PAGE_SIZE);
  const pager = pageCount > 1
    ? `<div class="page-bar">
        <button class="btn compact" type="button" data-action="page-prev"${state.page <= 0 ? ' disabled' : ''}>‹ 上一页</button>
        <span class="page-info">第 ${state.page + 1} / ${pageCount} 页 · ${start + 1}–${Math.min(start + PAGE_SIZE, visible.length)} / ${visible.length} 项</span>
        <button class="btn compact" type="button" data-action="page-next"${state.page >= pageCount - 1 ? ' disabled' : ''}>下一页 ›</button>
      </div>`
    : '';
  masonry.innerHTML = demoBanner + pageItems.map(mediaCardHtml).join('') + pager;
  bindLazyImages(masonry);
  masonry.querySelectorAll<HTMLAudioElement>('audio.audio-el').forEach((a) => {
    a.addEventListener('loadedmetadata', () => {
      const adur = a.closest('.audio-card')?.querySelector('.adur');
      if (adur && isFinite(a.duration)) adur.textContent = formatDuration(a.duration);
    });
  });
}

function updateOptionsBar(): void {
  const masonry = document.getElementById('masonry');
  if (masonry) masonry.style.gridTemplateColumns = `repeat(${state.gridColumns}, minmax(0, 1fr))`;
}

function updateSelectionUI(): void {
  const visible = visibleMediaFiles();
  const valid = new Set(visible.map((f) => f.path));
  const n = Array.from(state.selectedFiles).filter((path) => valid.has(path)).length;
  const statusSel = document.getElementById('statusSel');
  if (statusSel) statusSel.textContent = `${state.gridColumns} 列 · ${visible.length} 项 · 已选 ${n} 项`;
  document.querySelectorAll<HTMLElement>('#masonry .card').forEach((card) => {
    const path = card.dataset.path ?? '';
    card.classList.toggle('sel', state.selectedFiles.has(path));
  });
}

function applySelection(card: HTMLElement, e: MouseEvent): void {
  const path = card.dataset.path ?? '';
  if (!path) return;
  lastActiveCard = card;
  const order = visibleMediaFiles().map((f) => f.path);
  const idx = order.indexOf(path);
  if (idx < 0) return;
  if (e.shiftKey && state.lastClickedSelectableIndex >= 0) {
    const a = Math.min(idx, state.lastClickedSelectableIndex);
    const b = Math.max(idx, state.lastClickedSelectableIndex);
    for (let i = a; i <= b; i += 1) state.selectedFiles.add(order[i]);
  } else {
    // 普通点击 / Ctrl 点击：additive toggle，不清空其它已选
    if (state.selectedFiles.has(path)) state.selectedFiles.delete(path);
    else state.selectedFiles.add(path);
  }
  state.lastClickedSelectableIndex = idx;
  updateSelectionUI();
}

function toggleSelectionPath(path: string): boolean {
  const willSelect = !state.selectedFiles.has(path);
  if (willSelect) state.selectedFiles.add(path);
  else state.selectedFiles.delete(path);
  const order = visibleMediaFiles().map((f) => f.path);
  const idx = order.indexOf(path);
  if (idx >= 0) state.lastClickedSelectableIndex = idx;
  updateSelectionUI();
  return willSelect;
}

/* ============================================================
 * 放大预览 / 拖拽
 * ============================================================ */

const HOVER_DELAY_MS = 500;
const LONG_PRESS_MS = 400;
const PAGE_SIZE = 50;

let hoverTimer: number | undefined;
let hoverCard: HTMLElement | null = null;
let zoomCard: HTMLElement | null = null;
let zoomHoverAnchor: HTMLElement | null = null;
let zoomPath = '';
let videoOverlayCard: HTMLElement | null = null;
let videoOverlayPath = '';
let lastActiveCard: HTMLElement | null = null;
let pointerDownCard: HTMLElement | null = null;
let longPressTimer: number | undefined;
let longPressCard: HTMLElement | null = null;
let longPressStartX = 0;
let longPressStartY = 0;
let longPressFired = false;

function clearHoverTimer(): void {
  if (hoverTimer !== undefined) {
    window.clearTimeout(hoverTimer);
    hoverTimer = undefined;
  }
}

function clearLongPress(): void {
  if (longPressTimer !== undefined) {
    window.clearTimeout(longPressTimer);
    longPressTimer = undefined;
  }
  longPressCard = null;
}

function openZoomCard(card: HTMLElement, keepAnchor = false): boolean {
  const img = card.querySelector<HTMLImageElement>('.thumb img');
  if (!img) return false;
  const src = img.currentSrc || img.getAttribute('src') || img.dataset.lazySrc || '';
  if (!src) return false;
  const overlayImg = document.getElementById('zoomImg') as HTMLImageElement | null;
  if (!overlayImg) return false;
  overlayImg.src = src;
  overlayImg.alt = img.alt || card.dataset.file || '';
  zoomCard = card;
  zoomPath = card.dataset.path ?? '';
  lastActiveCard = card;
  if (!keepAnchor || !zoomHoverAnchor || !zoomHoverAnchor.isConnected) zoomHoverAnchor = card;
  document.body.classList.add('zoom-open');
  return true;
}

function openZoom(img: HTMLImageElement): void {
  const card = img.closest<HTMLElement>('.card');
  if (card) {
    openZoomCard(card);
    return;
  }
  const overlayImg = document.getElementById('zoomImg') as HTMLImageElement | null;
  if (!overlayImg) return;
  overlayImg.src = img.currentSrc || img.src;
  overlayImg.alt = img.alt || '';
  zoomCard = null;
  zoomHoverAnchor = null;
  zoomPath = '';
  document.body.classList.add('zoom-open');
}

function closeZoom(): void {
  document.body.classList.remove('zoom-open');
  zoomCard = null;
  zoomHoverAnchor = null;
  zoomPath = '';
}

function navigateZoomImage(delta: number): void {
  const files = visibleMediaFiles().filter((f) => f.kind === 'image');
  if (files.length === 0) return;
  const curPath = zoomPath || zoomCard?.dataset.path || '';
  const idx = files.findIndex((f) => f.path === curPath);
  if (idx < 0) return;
  const nextIdx = idx + delta;
  if (nextIdx < 0 || nextIdx >= files.length) {
    toast(delta < 0 ? '已是第一张图片' : '已是最后一张图片');
    return;
  }
  const target = files[nextIdx];
  const all = visibleMediaFiles();
  const mixedIdx = all.findIndex((f) => f.path === target.path);
  const targetPage = mixedIdx >= 0 ? Math.floor(mixedIdx / PAGE_SIZE) : state.page;
  if (targetPage !== state.page) {
    state.page = targetPage;
    renderMasonry();
    updateSelectionUI();
  }
  const cards = Array.from(document.querySelectorAll<HTMLElement>('#masonry .card[data-kind="image"]'));
  const card = cards.find((c) => (c.dataset.path ?? '') === target.path) ?? null;
  if (card) {
    openZoomCard(card, true);
  } else {
    const overlayImg = document.getElementById('zoomImg') as HTMLImageElement | null;
    if (!overlayImg) return;
    overlayImg.src = target.url;
    overlayImg.alt = target.name;
    zoomCard = null;
    zoomHoverAnchor = null;
    zoomPath = target.path;
    document.body.classList.add('zoom-open');
  }
  toast(target.name);
}

function pauseAudioCard(card: HTMLElement, reset = true): void {
  const audio = card.querySelector<HTMLAudioElement>('audio.audio-el');
  if (!audio) return;
  try { audio.pause(); } catch { /* ignore */ }
  if (reset) { try { audio.currentTime = 0; } catch { /* ignore */ } }
  delete card.dataset.hoverPlaying;
  card.classList.remove('playing', 'hover-playing');
}

function pauseVideoCard(card: HTMLElement, reset = true): void {
  const video = card.querySelector<HTMLVideoElement>('video.video-el');
  if (!video) return;
  try { video.pause(); } catch { /* ignore */ }
  if (reset) { try { video.currentTime = 0; } catch { /* ignore */ } }
  delete card.dataset.hoverPlaying;
  card.classList.remove('hover-playing', 'playing');
}

function ensureLazyMedia(media: HTMLMediaElement): void {
  const ds = media.dataset.lazySrc;
  if (!media.getAttribute('src') && ds) {
    media.setAttribute('src', ds);
    if (media.tagName === 'AUDIO') media.setAttribute('controls', '');
  }
}

function pauseAllInlineMedia(): void {
  document.querySelectorAll<HTMLElement>('#masonry .card[data-kind="audio"]').forEach((c) => pauseAudioCard(c, true));
  document.querySelectorAll<HTMLElement>('#masonry .card[data-kind="video"]').forEach((c) => pauseVideoCard(c, true));
}

function closeVideoPlayer(): void {
  const overlay = document.getElementById('videoOverlay');
  const video = document.getElementById('videoPlayer') as HTMLVideoElement | null;
  if (video) {
    try { video.pause(); } catch { /* ignore */ }
    try { video.currentTime = 0; } catch { /* ignore */ }
    video.removeAttribute('src');
    try { video.load(); } catch { /* ignore */ }
  }
  if (overlay) overlay.hidden = true;
  videoOverlayCard = null;
  videoOverlayPath = '';
}

function openVideoPlayer(file: MediaFile, card?: HTMLElement | null): void {
  const overlay = document.getElementById('videoOverlay');
  const video = document.getElementById('videoPlayer') as HTMLVideoElement | null;
  const name = document.getElementById('videoName');
  if (!overlay || !video) return;
  clearHoverTimer();
  pauseAllInlineMedia();
  videoOverlayCard = card ?? null;
  videoOverlayPath = file.path || '';
  if (card) lastActiveCard = card;
  if (name) name.textContent = file.name;
  video.src = file.url;
  try { video.currentTime = 0; } catch { /* ignore */ }
  overlay.hidden = false;
  try {
    const pr = video.play();
    if (pr && typeof pr.catch === 'function') pr.catch(() => { /* 解码/自动播放失败时保留控制条 */ });
  } catch { /* ignore */ }
}

function navigateVideo(delta: number): void {
  const overlay = document.getElementById('videoOverlay');
  if (!overlay || overlay.hidden) return;
  const files = visibleMediaFiles().filter((f) => f.kind === 'video');
  if (files.length === 0) return;
  let idx = files.findIndex((f) => f.path === videoOverlayPath);
  if (idx < 0 && videoOverlayCard) idx = files.findIndex((f) => f.path === (videoOverlayCard?.dataset.path ?? ''));
  if (idx < 0) return;
  const nextIdx = idx + delta;
  if (nextIdx < 0 || nextIdx >= files.length) {
    toast(delta < 0 ? '已是第一个视频' : '已是最后一个视频');
    return;
  }
  const target = files[nextIdx];
  const all = visibleMediaFiles();
  const mixedIdx = all.findIndex((f) => f.path === target.path);
  const targetPage = mixedIdx >= 0 ? Math.floor(mixedIdx / PAGE_SIZE) : state.page;
  if (targetPage !== state.page) {
    state.page = targetPage;
    renderMasonry();
    updateSelectionUI();
  }
  const cards = Array.from(document.querySelectorAll<HTMLElement>('#masonry .card[data-kind="video"]'));
  const card = cards.find((c) => (c.dataset.path ?? '') === target.path) ?? null;
  openVideoPlayer(target, card);
  toast(target.name);
}

function stopAllPlayback(): void {
  clearHoverTimer();
  clearLongPress();
  pointerDownCard = null;
  pauseAllInlineMedia();
  closeVideoPlayer();
}

function startHoverAudio(card: HTMLElement): void {
  const audio = card.querySelector<HTMLAudioElement>('audio.audio-el');
  if (!audio) return;
  ensureLazyMedia(audio);
  document.querySelectorAll<HTMLElement>('#masonry .card[data-kind="video"]').forEach((c) => {
    if (c !== card) pauseVideoCard(c, true);
  });
  document.querySelectorAll<HTMLElement>('#masonry .card[data-kind="audio"]').forEach((c) => {
    if (c !== card) pauseAudioCard(c, true);
  });
  card.dataset.hoverPlaying = '1';
  card.classList.add('playing');
  try {
    audio.currentTime = 0;
    const pr = audio.play();
    if (pr && typeof pr.catch === 'function') pr.catch(() => { /* 自动播放失败时保持静默 */ });
  } catch { /* ignore */ }
}

function stopHoverAudio(card: HTMLElement): void {
  pauseAudioCard(card, true);
}

function startHoverVideo(card: HTMLElement): void {
  const overlay = document.getElementById('videoOverlay');
  if (overlay && !overlay.hidden) return;
  const video = card.querySelector<HTMLVideoElement>('video.video-el');
  if (!video) return;
  ensureLazyMedia(video);
  document.querySelectorAll<HTMLElement>('#masonry .card[data-kind="video"]').forEach((c) => {
    if (c !== card) pauseVideoCard(c, true);
  });
  document.querySelectorAll<HTMLElement>('#masonry .card[data-kind="audio"]').forEach((c) => {
    pauseAudioCard(c, true);
  });
  closeVideoPlayer();
  card.dataset.hoverPlaying = '1';
  card.classList.add('hover-playing');
  try {
    video.muted = false;
    video.currentTime = 0;
    const pr = video.play();
    if (pr && typeof pr.catch === 'function') {
      pr.catch(() => {
        // Chromium 阻止带声自动播放时退回静音播放
        try {
          video.muted = true;
          const p2 = video.play();
          if (p2 && typeof p2.catch === 'function') p2.catch(() => { /* ignore */ });
        } catch { /* ignore */ }
      });
    }
  } catch { /* ignore */ }
}

function stopHoverVideo(card: HTMLElement): void {
  pauseVideoCard(card, true);
}

function isInteractiveTarget(t: Element): boolean {
  return !!t.closest('button, audio, input, textarea, select');
}

function handleCardHoverIn(e: MouseEvent): void {
  const target = e.target instanceof Element ? e.target : null;
  const card = target?.closest<HTMLElement>('#masonry .card');
  if (!card) return;
  if (e.relatedTarget instanceof Node && card.contains(e.relatedTarget)) return;
  clearHoverTimer();
  hoverCard = card;
  lastActiveCard = card;
  hoverTimer = window.setTimeout(() => {
    hoverTimer = undefined;
    if (hoverCard !== card || pointerDownCard === card || !card.isConnected) return;
    const kind = card.dataset.kind;
    if (kind === 'image') {
      if (state.viewMode !== 'zoom') return;
      const img = card.querySelector<HTMLImageElement>('.thumb img');
      if (img) openZoom(img);
    } else if (kind === 'audio') {
      startHoverAudio(card);
    } else if (kind === 'video') {
      startHoverVideo(card);
    }
  }, HOVER_DELAY_MS);
}

function handleCardHoverOut(e: MouseEvent): void {
  const target = e.target instanceof Element ? e.target : null;
  const card = target?.closest<HTMLElement>('#masonry .card');
  if (!card) return;
  if (e.relatedTarget instanceof Node && card.contains(e.relatedTarget)) return;
  if (hoverCard === card) {
    hoverCard = null;
    clearHoverTimer();
  }
  if (zoomCard === card || zoomHoverAnchor === card) closeZoom();
  const kind = card.dataset.kind;
  if (kind === 'audio' && card.dataset.hoverPlaying === '1') stopHoverAudio(card);
  else if (kind === 'video' && card.dataset.hoverPlaying === '1') stopHoverVideo(card);
}

function toggleAudioCard(card: HTMLElement): void {
  const audio = card.querySelector<HTMLAudioElement>('audio.audio-el');
  if (!audio) return;
  ensureLazyMedia(audio);
  if (audio.paused) {
    pauseAllInlineMedia();
    closeVideoPlayer();
    try {
      const pr = audio.play();
      if (pr && typeof pr.catch === 'function') pr.catch(() => toast('无法播放此音频'));
    } catch {
      toast('无法播放此音频');
    }
  } else {
    audio.pause();
  }
}

function loadFavorites(): Set<string> {
  const raw = lsGet('lrc.favorites');
  if (!raw) return new Set<string>();
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) return new Set(parsed.filter((x): x is string => typeof x === 'string'));
  } catch { /* ignore */ }
  return new Set<string>();
}

function saveFavorites(): void {
  lsSet('lrc.favorites', JSON.stringify(Array.from(state.favorites)));
}

function updateFavoriteButtons(path: string): void {
  const on = state.favorites.has(path);
  const label = on ? '取消收藏' : '收藏';
  document.querySelectorAll<HTMLElement>('#masonry .card').forEach((card) => {
    if ((card.dataset.path ?? '') !== path) return;
    const btn = card.querySelector<HTMLElement>('.favorite');
    if (!btn) return;
    btn.classList.toggle('on', on);
    btn.title = label;
    btn.setAttribute('aria-label', label);
  });
}

function toggleFavoritePath(path: string): boolean {
  const on = !state.favorites.has(path);
  if (on) state.favorites.add(path);
  else state.favorites.delete(path);
  saveFavorites();
  updateFavoriteButtons(path);
  if (state.timeFilter === '收藏') {
    renderMasonry();
    updateOptionsBar();
    updateSelectionUI();
  }
  return on;
}

function toggleFavorite(path: string, _btn: HTMLElement): void {
  toggleFavoritePath(path);
}

let dragGhost: HTMLElement | null = null;
let dragMoveHandler: ((ev: DragEvent) => void) | null = null;

function cleanupDragGhost(): void {
  if (dragGhost) {
    dragGhost.remove();
    dragGhost = null;
  }
  if (dragMoveHandler) {
    document.removeEventListener('dragover', dragMoveHandler);
    dragMoveHandler = null;
  }
}

/* ============================================================
 * 工作流标签管理弹窗
 * ============================================================ */

const TAG_DOTS = ['#8fb7ff', '#74d8a2', '#f8cb76', '#d6a3ff', '#f59ab0', '#9adbd8', '#c9c9c9', '#8f8f8f'];

function applyColumnCollapse(): void {
  const ws = document.getElementById('workspace');
  const col3 = document.querySelector<HTMLElement>('.col-filters');
  ws?.classList.toggle('col2-collapsed', state.col2Collapsed);
  ws?.classList.toggle('col3-collapsed', state.col3Collapsed);
  col3?.classList.toggle('collapsed', state.col3Collapsed);
}

async function refreshWorkflows(): Promise<void> {
  const pid = state.wfProject;
  const p = getProjectDef(pid) ?? PROJECTS['comfy-img'];
  const showDemo = (): boolean => {
    const demo = freshDemoWorkflows(p.id);
    if (demo.length === 0) return false;
    p.workflows = sortWorkflows(demo);
    state.wfFilter[p.id] = null;
    toast('当前显示合成示例工作流 · 在「项目设置」中填写项目路径后可刷新本机数据');
    return true;
  };
  if (p.kind === 'workflows') {
    const api = getApi();
    if (api && typeof api.rescanWorkflows === 'function') {
      try {
        const rows = await api.rescanWorkflows(pid);
        const list = Array.isArray(rows) ? rows : [];
        if (list.length > 0) {
          const old = new Map((p.workflows ?? []).map((w) => [w.file, w.tags]));
          p.workflows = list.map((r) => ({
            ...r,
            tags: (old.get(r.file) && old.get(r.file)!.length ? old.get(r.file)! : ['未分类']),
          }));
          toast(`已刷新工作流：${list.length} 个`);
        } else if (!(p.path.trim() === '' && showDemo())) {
          p.workflows = [];
          toast('未找到工作流目录或没有 json 文件');
        }
      } catch {
        if (!(p.path.trim() === '' && showDemo())) toast('刷新工作流失败');
      }
    } else if (!(p.path.trim() === '' && showDemo())) {
      toast('未连接主进程，无法刷新工作流');
    }
  } else if (p.kind === 'presets') {
    toast('提示词预设为内置数据，已刷新');
  } else {
    toast('该项目没有工作流目录');
  }
  if (!state.col2Collapsed) renderCol2(true);
}

async function refreshCurrentAssets(): Promise<void> {
  const pid = state.project;
  delete state.assetsCache[pid];
  projectLoadToken += 1;
  const tk = projectLoadToken;
  await openProjectAssets(pid, true, tk);
  if (state.project !== pid || tk !== projectLoadToken) return;
  void refreshEmbedTags(pid);
  void fetchTagDefs(true);
  const assets = state.assetsCache[pid];
  toast(assets?.demo
    ? '当前为合成示例内容 · 在「项目设置」中填写资源目录后显示本机资源'
    : (assets && assets.exists ? '已刷新资源' : (assets?.message || '资源目录不存在')));
}

function currentProject(): ProjectDef {
  return getAssetDef(state.project) ?? PROJECTS['comfy-img'];
}

function currentWfProject(): ProjectDef {
  return getProjectDef(state.wfProject) ?? PROJECTS['comfy-img'];
}

function openWfTagModal(): void {
  const p = currentWfProject();
  if (p.kind !== 'workflows') return;
  state.wfTagModalProject = p.id;
  renderWfTagModal();
  const modal = document.getElementById('wfTagModal');
  if (!modal) return;
  modal.hidden = false;
  const input = document.getElementById('wfNewTag') as HTMLInputElement | null;
  if (input) {
    input.value = '';
    input.focus();
  }
}

function closeWfTagModal(): void {
  const modal = document.getElementById('wfTagModal');
  if (modal) modal.hidden = true;
  state.wfTagModalProject = null;
}

function renderWfTagModal(): void {
  const list = document.getElementById('wfTagManageList');
  if (!list) return;
  const pid = state.wfTagModalProject;
  const p = pid ? PROJECTS[pid] : null;
  if (!p || !p.workflows) {
    list.innerHTML = '';
    return;
  }
  const tagSet = getTagSet(p);
  if (tagSet.length === 0) {
    list.innerHTML = '<div class="wf-empty">还没有标签，可在下方新建</div>';
    return;
  }
  list.innerHTML = orderTags(tagSet).map((tag, i) => {
    const count = p.workflows!.filter((w) => w.tags.includes(tag)).length;
    const color = TAG_DOTS[i % TAG_DOTS.length];
    return `<div class="tag-manage-row">
      <span class="dotc" style="background:${color}"></span>
      <span>${esc(tag)}</span>
      <small>${count} 个工作流</small>
      <button class="tm-del" type="button" title="删除标签" aria-label="删除标签 ${esc(tag)}" data-tag="${esc(tag)}">×</button>
    </div>`;
  }).join('');
}

function addWfTag(): void {
  const pid = state.wfTagModalProject;
  const p = pid ? PROJECTS[pid] : null;
  const input = document.getElementById('wfNewTag') as HTMLInputElement | null;
  if (!p || !p.workflows || !input) return;
  const name = input.value.trim();
  if (!name) {
    input.focus();
    return;
  }
  const tagSet = getTagSet(p);
  if (tagSet.includes(name)) {
    toast(`标签已存在：${name}`);
    return;
  }
  saveTagSet(p, [...tagSet, name]);
  input.value = '';
  renderWfTagModal();
  if (state.wfProject === p.id) renderCol2(true);
  toast(`已新建标签：${name}`);
}

function deleteWfTag(tag: string): void {
  const pid = state.wfTagModalProject;
  const p = pid ? PROJECTS[pid] : null;
  if (!p || !p.workflows) return;
  const tagSet = getTagSet(p);
  if (!tagSet.includes(tag)) return;
  saveTagSet(p, tagSet.filter((t) => t !== tag));
  if (state.wfFilter[p.id] === tag) state.wfFilter[p.id] = null;
  renderWfTagModal();
  if (state.wfProject === p.id) renderCol2(true);
  toast(`已删除标签：${tag}`);
}

/* ============================================================
 * 媒体标签新建弹窗
 * ============================================================ */

/* ============================================================
 * 动作：打开界面 / 复制 / 启停提示
 * ============================================================ */

async function openUiAction(): Promise<void> {
  const p = currentWfProject();
  if (!hasLaunchConfig(p)) {
    toast('尚未配置启动路径或脚本，请在「项目设置」中填写');
    return;
  }
  if (p.kind === 'custom') {
    const api = getApi();
    if (!api || typeof api.supervisorAction !== 'function') {
      toast('未连接主进程，无法启动项目');
      return;
    }
    try {
      const res = await api.supervisorAction(p.id, 'start');
      toast(res.message || (res.ok ? `已启动 ${p.title}` : '启动失败'));
      await probeOneProject(p.id);
    } catch {
      toast(`启动失败：${p.title}`);
    }
    return;
  }
  if (p.id === 'comfy-img') {
    if (p.railOn) {
      toast('ComfyUI 已在运行');
      return;
    }
    const api = getApi();
    if (!api || typeof api.supervisorAction !== 'function') {
      toast('未连接主进程，无法启动 ComfyUI');
      return;
    }
    try {
      const res = await api.supervisorAction('comfy-img', 'start');
      toast(res.message || `启动 ComfyUI 并载入工作流：${getDefaultWorkflow(p)}`);
      await probeOneProject('comfy-img');
    } catch {
      toast('启动 ComfyUI 失败');
    }
    return;
  }
  if (p.kind === 'workflows' && p.workflows) {
    const def = getDefaultWorkflow(p);
    toast(`打开 ${p.title} · 载入工作流：${def || '（未选择）'}（supervisor 待接入）`);
  } else if (p.kind === 'presets') {
    toast(`打开界面（${p.title}，supervisor 待接入）`);
  } else if (p.kind === 'llama') {
    toast('启动 llama.cpp 服务（supervisor 待接入）');
  } else {
    toast('启动 Docker Desktop（外部引擎，supervisor 待接入）');
  }
}

function copyWorkflowName(name: string): void {
  const report = (): void => toast(`已复制名称：${name}`);
  const api = (window as unknown as { api?: { copyText?: (t: string) => Promise<boolean> } }).api;
  const fallback = (): void => {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(name).then(report).catch(() => toast('复制失败：剪贴板不可用'));
    } else {
      toast('复制失败：剪贴板不可用');
    }
  };
  if (api && typeof api.copyText === 'function') {
    Promise.resolve(api.copyText(name)).then((ok) => {
      if (ok === false) fallback();
      else report();
    }).catch(fallback);
  } else {
    fallback();
  }
}

/* ============================================================
 * Embedding 索引状态
 * ============================================================ */

function setEmbedView(kind: EmbedStatus['state'], indexed: number, total: number, message?: string): void {
  const pill = document.getElementById('embedPill');
  if (pill) {
    const map: Record<EmbedStatus['state'], [string, string]> = {
      idle: ['空闲', 'off'],
      running: ['索引中', 'run'],
      paused: ['已暂停', 'warn'],
      done: ['索引完成', 'run'],
      error: ['异常', 'warn'],
    };
    const [text, cls] = map[kind] ?? ['空闲', 'off'];
    pill.textContent = text;
    pill.className = `pill ${cls}`;
  }
  const bar = document.getElementById('embedBar');
  if (bar) {
    const pct = total > 0 ? Math.max(0, Math.min(100, Math.round((indexed / total) * 100))) : 0;
    bar.style.width = `${pct}%`;
  }
  const count = document.getElementById('embedCount');
  if (count) count.textContent = `已索引 ${indexed} / ${total}`;
  const sub = document.getElementById('embedSub');
  if (sub && message) sub.textContent = message;
}

async function refreshEmbedStatus(): Promise<void> {
  const api = getApi();
  if (!api || typeof api.embedStatus !== 'function') {
    const pill = document.getElementById('embedPill');
    if (pill) { pill.textContent = '未连接主进程'; pill.className = 'pill off'; }
    const sub = document.getElementById('embedSub');
    if (sub) sub.textContent = '未连接主进程';
    const count = document.getElementById('embedCount');
    if (count) count.textContent = '';
    return;
  }
  try {
    const st = await api.embedStatus();
    const prevState = state.embedState;
    state.embedState = st.state;
    state.embedIndexed = Number(st.indexed) || 0;
    state.embedTotal = Number(st.total) || 0;
    setEmbedView(st.state, Number(st.indexed) || 0, Number(st.total) || 0, st.message);
    const sig = `${st.state}:${st.indexed}:${st.total}`;
    const enteredDone = st.state === 'done' && prevState !== 'done';
    if (sig !== lastEmbedSig || enteredDone) {
      lastEmbedSig = sig;
      // 后台索引期间每个文件完成都会让 indexed 变化：只刷新进度控件，不碰标签面板和资源网格。
      if (st.state !== 'running') {
        await refreshEmbedTags(state.project, { silent: st.state === 'paused' });
        if (enteredDone) {
          await fetchTagDefs(true);
          if (isTagDefsModalOpen()) renderTagDefsList();
        }
      }
    }
    updateRetagButton();
  } catch {
    /* 保留上次状态 */
  }
}

let lastEmbedSig = '';

async function embedControl(kind: 'start' | 'pause'): Promise<void> {
  const api = getApi();
  if (!api) {
    toast('未连接主进程');
    return;
  }
  try {
    const res = kind === 'start'
      ? (typeof api.embedStart === 'function' ? await api.embedStart() : { ok: false, message: '启动索引不可用' })
      : (typeof api.embedPause === 'function' ? await api.embedPause() : { ok: false, message: '暂停索引不可用' });
    toast(res.message || (res.ok ? (kind === 'start' ? '已开始索引' : '已暂停索引') : '操作失败'));
    await refreshEmbedStatus();
  } catch {
    toast('索引操作失败');
  }
}

let embedTimer: number | undefined;

function startEmbedPolling(): void {
  void refreshEmbedStatus();
  window.clearInterval(embedTimer);
  embedTimer = window.setInterval(() => {
    if (document.visibilityState === 'visible') void refreshEmbedStatus();
  }, 1500);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void refreshEmbedStatus();
  });
}

/* ============================================================
 * 事件绑定（全部委托，避免重复监听）
 * ============================================================ */

async function openAssetExternally(path: string): Promise<void> {
  if (!path) return;
  if (isDemoFilePath(path)) {
    toast('示例条目仅用于界面展示，没有对应的本机文件');
    return;
  }
  const api = getApi();
  if (!api || typeof api.openAssetPath !== 'function') {
    toast('未连接主进程，无法用系统默认应用打开');
    return;
  }
  try {
    const res = await api.openAssetPath(path);
    if (!res || !res.ok) toast(res?.message || '无法打开文件');
  } catch {
    toast('打开文件失败');
  }
}

function handleClick(e: MouseEvent): void {
  const target = e.target instanceof Element ? e.target : null;
  if (!target) return;

  /* ---- 长按已选中：吞掉后续那一次 click ---- */
  if (longPressFired) {
    longPressFired = false;
    e.preventDefault();
    e.stopPropagation();
    return;
  }

  /* ---- 自绘标题栏窗口按钮 ---- */
  const winBtn = target.closest<HTMLElement>('[data-win]');
  if (winBtn) {
    const act = winBtn.dataset.win;
    if (act === 'minimize') void window.api.minimizeWindow();
    else if (act === 'maximize') void window.api.toggleMaximizeWindow();
    else if (act === 'close') void window.api.closeWindow();
    return;
  }

  /* ---- 视频浮层关闭 ---- */
  if (target.closest('#videoClose') || target.id === 'videoOverlay') {
    closeVideoPlayer();
    return;
  }

  /* ---- 放大预览为非阻塞悬停预览：任意点击先收起并继续执行本次点击 ---- */
  if (document.body.classList.contains('zoom-open')) {
    closeZoom();
  }

  /* ---- 顶部菜单下拉（图片 / 视频） ---- */
  const menuBtn = target.closest<HTMLElement>('.menubar [data-menu]');
  const menuItem = target.closest<HTMLElement>('#menuDropdown [data-menu-action]');
  if (!menuBtn && !menuItem && openMenuName) closeAppMenu();
  if (menuItem) {
    const menuAction = menuItem.dataset.menuAction ?? '';
    closeAppMenu();
    runMenuAction(menuAction);
    return;
  }

  /* ---- 标题栏项目切换 ---- */
  const tproj = target.closest<HTMLElement>('#titleProjects .tproj');
  if (tproj) {
    const pid = tproj.dataset.project;
    if (pid && getAssetDef(pid)) switchAssetProject(pid);
    return;
  }

  /* ---- 弹窗 backdrop ---- */
  if (target.id === 'wfTagModal') {
    closeWfTagModal();
    return;
  }
  if (target.closest('#wfTagClose') || target.closest('#wfTagDone')) {
    closeWfTagModal();
    return;
  }
  if (target.closest('#wfAddTag')) {
    addWfTag();
    return;
  }
  /* ---- 媒体标签定义弹窗 / 重新打标 ---- */
  const tagDefDel = target.closest<HTMLElement>('[data-action="tag-def-del"]');
  if (tagDefDel) {
    const label = tagDefDel.dataset.label ?? '';
    if (label) void deleteTagDef(label);
    return;
  }
  const tagDefEdit = target.closest<HTMLElement>('[data-action="tag-def-edit"]');
  if (tagDefEdit) {
    const label = tagDefEdit.dataset.label ?? '';
    closeTagDefsModal();
    openTagDefModal(label);
    return;
  }
  if (target.closest('#tagNewBtn')) {
    openTagDefModal(null);
    return;
  }
  if (target.closest('#tagManageBtn')) {
    void openTagDefsModal();
    return;
  }
  if (target.closest('#tagDefsNew')) {
    closeTagDefsModal();
    openTagDefModal(null);
    return;
  }
  if (target.closest('#tagDefSave')) {
    void saveTagDefFromModal();
    return;
  }
  if (target.closest('#tagDefClose') || target.closest('#tagDefCancel')) {
    closeTagDefModal();
    return;
  }
  if (target.id === 'tagDefModal') {
    closeTagDefModal();
    return;
  }
  if (target.closest('#tagDefsClose') || target.closest('#tagDefsDone')) {
    closeTagDefsModal();
    return;
  }
  if (target.id === 'tagDefsModal') {
    closeTagDefsModal();
    return;
  }
  if (target.closest('#customResClose') || target.closest('#customResCancel')) {
    closeCustomResModal();
    return;
  }
  if (target.closest('#customResSave')) {
    void saveCustomResource();
    return;
  }
  if (target.id === 'customResModal') {
    closeCustomResModal();
    return;
  }
  if (target.closest('#embedRetagBtn')) {
    void retagCurrentProject();
    return;
  }
  const tmDel = target.closest<HTMLElement>('.tm-del');
  if (tmDel) {
    const tag = tmDel.dataset.tag ?? '';
    if (tag) deleteWfTag(tag);
    return;
  }
  if (target.closest('#embedStartBtn')) {
    void embedControl('start');
    return;
  }
  if (target.closest('#embedPauseBtn')) {
    void embedControl('pause');
    return;
  }

  /* ---- 左栏项目 / 开关 ---- */
  const railItem = target.closest<HTMLElement>('.rail-item');
  if (railItem) {
    const pid = railItem.dataset.project;
    if (target.closest('.switch')) {
      if (pid) void toggleProjectSwitch(pid);
      return;
    }
    if (pid && getProjectDef(pid)) {
      if (state.showProjectSettings) {
        state.showProjectSettings = false;
        state.settingsTab = 'projects';
        if (pid !== state.wfProject) state.wfProject = pid;
        renderRail();
        renderCol2(false);
      } else if (pid !== state.wfProject) {
        switchWorkflowProject(pid);
      }
    }
    return;
  }

  /* ---- 当前项目的文件夹 ---- */
  const folderBtn = target.closest<HTMLElement>('#folderList .folder');
  if (folderBtn) {
    const path = folderBtn.dataset.folder ?? '';
    const name = folderBtn.dataset.folderName ?? (path === '' ? '根目录' : path);
    if (path === currentFolderPath(state.project) && folderBtn.classList.contains('sel')) return;
    void selectFolder(state.project, path, name);
    return;
  }

  /* ---- 工作流复制 ---- */
  const wfCopy = target.closest<HTMLElement>('.wf-copy[data-action="wf-copy"]');
  if (wfCopy) {
    e.preventDefault();
    e.stopPropagation();
    const file = wfCopy.dataset.file ?? '';
    if (file) copyWorkflowName(file);
    return;
  }

  /* ---- 工作流筛选 chips ---- */
  const wfFilter = target.closest<HTMLElement>('[data-action="wf-filter"]');
  if (wfFilter) {
    const tag = wfFilter.dataset.tag ?? '';
    state.wfFilter[state.wfProject] = tag === '' ? null : tag;
    renderCol2(false);
    return;
  }

  /* ---- 管理标签按钮 ---- */
  if (target.closest('#wfManageTags') || target.closest('[data-action="wf-manage-tags"]')) {
    openWfTagModal();
    return;
  }

  /* ---- 工作流行 = 启动默认工作流 ---- */
  const wfRow = target.closest<HTMLElement>('.wf-list .wf-row[data-file]');
  if (wfRow && !wfRow.dataset.action) {
    const file = wfRow.dataset.file ?? '';
    const p = currentWfProject();
    if (file && p.workflows) {
      setDefaultWorkflow(p, file);
      renderCol2(true);
    }
    return;
  }

  /* ---- 预设点击 ---- */
  const presetEl = target.closest<HTMLElement>('[data-action="preset"]');
  if (presetEl) {
    const p = currentWfProject();
    const idx = Number(presetEl.dataset.presetIdx);
    const preset = p.presets?.[idx];
    if (preset) {
      state.presetSel[p.id] = idx;
      renderCol2(true);
      toast(`已填入提示词预设：${preset.title}`);
    }
    return;
  }

  /* ---- 卡片收藏 ---- */
  const favBtn = target.closest<HTMLElement>('.favorite');
  if (favBtn) {
    e.preventDefault();
    e.stopPropagation();
    const card = favBtn.closest<HTMLElement>('.card');
    const path = card?.dataset.path ?? '';
    if (path) toggleFavorite(path, favBtn);
    return;
  }

  /* ---- 音频播放 / 暂停 ---- */
  const aplay = target.closest<HTMLElement>('.aplay');
  if (aplay) {
    e.preventDefault();
    e.stopPropagation();
    const audioCard = aplay.closest<HTMLElement>('.audio-card');
    if (audioCard) toggleAudioCard(audioCard);
    return;
  }

  /* ---- 勾选按钮 / 卡片点击 ---- */
  const pick = target.closest<HTMLElement>('.pick');
  if (pick) {
    e.preventDefault();
    e.stopPropagation();
    const card = pick.closest<HTMLElement>('.card');
    if (card) applySelection(card, e);
    return;
  }
  const card = target.closest<HTMLElement>('.card');
  if (card) {
    const kind = card.dataset.kind;
    lastActiveCard = card;
    if (kind === 'image') {
      applySelection(card, e);
      return;
    }
    if (kind === 'video') {
      if (target.closest('.play-btn')) {
        const file = findMediaByPath(card.dataset.path ?? '');
        if (file) {
          e.preventDefault();
          stopHoverVideo(card);
          openVideoPlayer(file, card);
        }
        return;
      }
      applySelection(card, e);
      return;
    }
    if (kind === 'audio') {
      if (target.closest('audio')) return;
      if (card.dataset.hoverPlaying === '1' && !target.closest('.aplay')) {
        stopHoverAudio(card);
        return;
      }
      toggleAudioCard(card);
      return;
    }
    if (kind === 'design' || kind === 'model' || kind === 'file') {
      if (target.closest('.asset-open')) {
        e.preventDefault();
        e.stopPropagation();
        void openAssetExternally(card.dataset.path ?? '');
        return;
      }
      applySelection(card, e);
      return;
    }
  }

  /* ---- 第二栏动作按钮 ---- */
  const actionEl = target.closest<HTMLElement>('[data-action]');
  if (!actionEl) return;
  const action = actionEl.dataset.action ?? '';

  if (action === 'open-ui') {
    void openUiAction();
  } else if (action === 'logs') {
    toast(`查看日志（${currentWfProject().title} supervisor 待接入）`);
  } else if (action === 'open-dir') {
    const targetPath = currentWfProject().path.trim();
    toast(targetPath ? `打开目录：${targetPath}（待接入）` : '尚未配置项目目录，请在「项目设置」中填写');
  } else if (action === 'stop') {
    void stopCurrentProject();
  } else if (action === 'refresh-wf') {
    void refreshWorkflows();
  } else if (action === 'refresh-assets') {
    void refreshCurrentAssets();
  } else if (action === 'add-custom-resource') {
    openCustomResModal();
  } else if (action === 'settings-tab') {
    const tab: 'projects' | 'mcp-cli' = actionEl.dataset.tab === 'mcp-cli' ? 'mcp-cli' : 'projects';
    if (state.settingsTab !== tab) {
      state.settingsTab = tab;
      renderCol2(false);
    }
    document.querySelector<HTMLButtonElement>(`.settings-tabs [data-tab="${tab}"]`)?.focus();
    if (tab === 'mcp-cli') {
      const view = state.agentConfig;
      if (!view) void loadAgentConfig();
      else if (view.config.tagSearchEnabled) void searchAgentTagPreview();
    }
  } else if (action === 'agent-toggle') {
    const field = actionEl.dataset.field;
    const view = state.agentConfig;
    if (view && (field === 'mcpEnabled' || field === 'cliEnabled' || field === 'tagSearchEnabled')) {
      const patch: { mcpEnabled?: boolean; cliEnabled?: boolean; tagSearchEnabled?: boolean } = {};
      patch[field] = !view.config[field];
      void saveAgentConfigChange(patch);
    }
  } else if (action === 'agent-tag-search') {
    void searchAgentTagPreview();
  } else if (action === 'agent-copy-mcp') {
    void copyAgentBlock('mcp');
  } else if (action === 'agent-copy-cli') {
    void copyAgentBlock('cli');
  } else if (action === 'open-project-settings') {
    state.showProjectSettings = true;
    state.settingsTab = 'projects';
    state.col2Collapsed = false;
    renderRail();
    renderCol2(false);
  } else if (action === 'project-save') {
    void persistProjectRow(actionEl.dataset.id ?? '');
  } else if (action === 'project-add') {
    void addProjectFromForm();
  } else if (action === 'project-toggle-hidden') {
    void toggleProjectHiddenAction(actionEl.dataset.id ?? '');
  } else if (action === 'project-delete') {
    void deleteProjectAction(actionEl.dataset.id ?? '');
  } else if (action === 'edit-folder-path') {
    state.editingPath = true;
    renderFolderHead();
  } else if (action === 'confirm-folder-path') {
    void confirmFolderPath();
  } else if (action === 'toggle-col2') {
    state.col2Collapsed = !state.col2Collapsed;
    renderCol2(true);
  } else if (action === 'toggle-col3') {
    state.col3Collapsed = !state.col3Collapsed;
    applyColumnCollapse();
  } else if (action === 'start-llama') {
    const { model, script, port } = actionEl.dataset;
    if (!model || !script || !port) { toast('尚未配置模型启动脚本，请在「项目设置」中填写'); return; }
    const api = getApi();
    if (!api || typeof api.supervisorAction !== 'function') { toast('未连接主进程，无法启动'); return; }
    void (async () => {
      try {
        const res = await api.supervisorAction!('llama', 'start', { script: script ?? '', port: port ?? '', model: model ?? '' });
        toast(res.message || (res.ok ? `已启动 ${model ?? ''}` : '启动失败'));
        if (res.ok) {
          state.llamaScript = script ?? '';
          lsSet('lrc.llamaScript', state.llamaScript);
        }
        await probeOneProject('llama');
      } catch { toast('启动 llama.cpp 失败'); }
    })();
  } else if (action === 'stop-llama') {
    const api = getApi();
    if (!api || typeof api.supervisorAction !== 'function') { toast('未连接主进程，无法停止'); return; }
    void (async () => {
      try {
        const res = await api.supervisorAction!('llama', 'stop');
        toast(res.message || (res.ok ? '已停止' : '停止失败'));
        await probeOneProject('llama');
      } catch { toast('停止 llama.cpp 失败'); }
    })();
  } else if (action === 'start-compose') {
    const name = actionEl.dataset.name ?? '';
    toast(`启动 Compose 项「${name}」（supervisor 待接入）`);
  } else if (action === 'reclassify') {
    toast('自动分类待接入：需加载 EmbeddingGemma 2 图像/音频编码器');
  } else if (action === 'sort') {
    toast('排序方式：最新优先（示例）');
  } else if (action === 'grid-density') {
    const cycle = [5, 4, 3, 6];
    const idx = cycle.indexOf(state.gridColumns);
    state.gridColumns = cycle[(idx + 1) % cycle.length];
    updateOptionsBar();
    updateSelectionUI();
    toast(`网格密度：${state.gridColumns} 列`);
  } else if (action === 'view-mode') {
    const mode: 'zoom' | 'waterfall' = actionEl.dataset.mode === 'waterfall' ? 'waterfall' : 'zoom';
    if (state.viewMode !== mode) {
      state.viewMode = mode;
      lsSet('lrc.viewMode', mode);
      updateViewModeUI();
      if (mode === 'waterfall') closeZoom();
      toast(mode === 'waterfall' ? '瀑布流模式：悬停不放大' : '放大模式：悬停图片自动放大');
    }
  } else if (action === 'calibrate') {
    toast('手动校准标签待接入');
  } else if (action === 'collapse-filters') {
    state.col3Collapsed = true;
    applyColumnCollapse();
  } else if (action === 'page-prev') {
    if (state.page > 0) {
      state.page -= 1;
      renderMasonry();
      const masonry = document.getElementById('masonry');
      if (masonry) masonry.scrollTop = 0;
    }
  } else if (action === 'page-next') {
    const total = visibleMediaFiles().length;
    if ((state.page + 1) * PAGE_SIZE < total) {
      state.page += 1;
      renderMasonry();
      const masonry = document.getElementById('masonry');
      if (masonry) masonry.scrollTop = 0;
    }
  } else if (action === 'menu') {
    const menuName = actionEl.dataset.menu ?? '';
    if (menuName === '图片' || menuName === '视频') {
      openAppMenu(menuName, actionEl);
    } else {
      closeAppMenu();
      toast(`菜单「${menuName}」待接入`);
    }
  } else if (action === 'preset') {
    // handled above
  }
}

function handleMediaTagClick(e: MouseEvent): void {
  const target = e.target instanceof Element ? e.target : null;
  if (!target) return;
  const tagChip = target.closest<HTMLElement>('.tag-chip[data-media-tag]');
  if (tagChip) {
    const label = tagChip.dataset.mediaTag ?? null;
    state.mediaTagSelected = state.mediaTagSelected === label ? null : label;
    state.page = 0;
    renderMediaTags();
    renderMasonry();
    updateOptionsBar();
    updateSelectionUI();
    return;
  }
  const timeChip = target.closest<HTMLElement>('[data-time]');
  if (timeChip) {
    const label = timeChip.dataset.time ?? '';
    state.timeFilter = state.timeFilter === label ? null : (label || null);
    state.page = 0;
    document.querySelectorAll<HTMLElement>('[data-time]').forEach((c) => {
      c.classList.toggle('on', c.dataset.time === state.timeFilter);
    });
    renderMasonry();
    updateOptionsBar();
    updateSelectionUI();
  }
}

interface MenuItemDef {
  action: string;
  label: string;
  shortcut: string;
}

const MENU_ITEMS: Record<string, MenuItemDef[]> = {
  图片: [
    { action: 'favorite', label: '收藏 / 取消收藏', shortcut: '小键盘 1' },
    { action: 'select', label: '选中 / 取消选中', shortcut: '小键盘 2' },
    { action: 'prev', label: '上一张图片', shortcut: '←' },
    { action: 'next', label: '下一张图片', shortcut: '→' },
  ],
  视频: [
    { action: 'open-video', label: '放大播放（双击视频）', shortcut: '双击' },
    { action: 'favorite', label: '收藏 / 取消收藏', shortcut: '小键盘 1' },
    { action: 'select', label: '选中 / 取消选中', shortcut: '小键盘 2' },
    { action: 'prev', label: '上一段视频', shortcut: '←' },
    { action: 'next', label: '下一段视频', shortcut: '→' },
  ],
};

let openMenuName: string | null = null;

function openAppMenu(name: string, btn: HTMLElement): void {
  const dd = document.getElementById('menuDropdown');
  if (!dd) return;
  if (openMenuName === name && !dd.hidden) {
    closeAppMenu();
    return;
  }
  const items = MENU_ITEMS[name];
  if (!items) {
    closeAppMenu();
    return;
  }
  dd.innerHTML = items
    .map((it) => `<button class="menu-item" type="button" role="menuitem" data-menu-action="${esc(it.action)}"><span>${esc(it.label)}</span><kbd>${esc(it.shortcut)}</kbd></button>`)
    .join('');
  const r = btn.getBoundingClientRect();
  dd.style.left = `${Math.round(r.left)}px`;
  dd.style.top = `${Math.round(r.bottom + 2)}px`;
  dd.hidden = false;
  openMenuName = name;
}

function closeAppMenu(): void {
  const dd = document.getElementById('menuDropdown');
  if (dd) dd.hidden = true;
  openMenuName = null;
}

function runMenuAction(action: string): void {
  if (action === 'favorite' || action === 'select') {
    const target = getShortcutTarget();
    if (!target || !target.path) {
      toast('请先把鼠标移到图片或视频上');
      return;
    }
    if (action === 'favorite') {
      const on = toggleFavoritePath(target.path);
      toast(on ? '已收藏' : '已取消收藏');
    } else {
      const on = toggleSelectionPath(target.path);
      toast(on ? '已选中' : '已取消选中');
    }
    return;
  }
  if (action === 'prev' || action === 'next') {
    const delta = action === 'next' ? 1 : -1;
    const videoOverlay = document.getElementById('videoOverlay');
    if (videoOverlay && !videoOverlay.hidden) {
      navigateVideo(delta);
      return;
    }
    if (document.body.classList.contains('zoom-open')) {
      navigateZoomImage(delta);
      return;
    }
    const target = getShortcutTarget();
    if (target && target.kind === 'image' && target.card) {
      if (openZoomCard(target.card)) navigateZoomImage(delta);
      return;
    }
    toast('请先放大图片预览');
    return;
  }
  if (action === 'open-video') {
    const target = getShortcutTarget();
    if (!target || target.kind !== 'video') {
      toast('请先把鼠标移到视频上');
      return;
    }
    const file = findMediaByPath(target.path);
    if (!file) {
      toast('未找到视频');
      return;
    }
    const card = target.card ?? findCardByPath(target.path);
    if (card) stopHoverVideo(card);
    openVideoPlayer(file, card);
  }
}

function updateViewModeUI(): void {
  const toggle = document.getElementById('viewModeToggle');
  if (!toggle) return;
  toggle.querySelectorAll<HTMLElement>('.mode-btn').forEach((btn) => {
    const active = btn.dataset.mode === state.viewMode;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
}

function isEditableElement(el: HTMLElement | null): boolean {
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function hasOpenModal(): boolean {
  return !!document.querySelector('.modal-backdrop:not([hidden])');
}

function findCardByPath(path: string): HTMLElement | null {
  if (!path) return null;
  const cards = document.querySelectorAll<HTMLElement>('#masonry .card');
  for (const card of cards) {
    if ((card.dataset.path ?? '') === path) return card;
  }
  return null;
}

function getShortcutTarget(): { path: string; kind: string; card: HTMLElement | null } | null {
  if (document.body.classList.contains('zoom-open') && zoomPath) {
    return { path: zoomPath, kind: 'image', card: zoomCard && zoomCard.isConnected ? zoomCard : findCardByPath(zoomPath) };
  }
  const videoOverlay = document.getElementById('videoOverlay');
  if (videoOverlay && !videoOverlay.hidden && videoOverlayPath) {
    return { path: videoOverlayPath, kind: 'video', card: videoOverlayCard && videoOverlayCard.isConnected ? videoOverlayCard : findCardByPath(videoOverlayPath) };
  }
  const card = hoverCard && hoverCard.isConnected ? hoverCard : (lastActiveCard && lastActiveCard.isConnected ? lastActiveCard : null);
  if (!card) return null;
  const path = card.dataset.path ?? '';
  if (!path) return null;
  return { path, kind: card.dataset.kind ?? '', card };
}

function handleKeydown(e: KeyboardEvent): void {
  const keyTarget = e.target instanceof HTMLElement ? e.target : null;
  if (keyTarget?.id === 'folderPathInput') {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (state.editingPath) void confirmFolderPath();
      return;
    }
    if (e.key === 'Escape' && state.editingPath) {
      e.preventDefault();
      state.editingPath = false;
      renderFolderHead();
      return;
    }
  }
  if (keyTarget?.id === 'customResName' && e.key === 'Enter') {
    e.preventDefault();
    void saveCustomResource();
    return;
  }
  if (keyTarget?.id === 'agentTagSearch' && !e.isComposing && e.key === 'Enter') {
    e.preventDefault();
    void searchAgentTagPreview();
    return;
  }
  const settingsTabButton = keyTarget?.closest<HTMLElement>('.settings-tabs [role="tab"]');
  if (settingsTabButton && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
    e.preventDefault();
    const next: 'projects' | 'mcp-cli' = settingsTabButton.dataset.tab === 'projects' ? 'mcp-cli' : 'projects';
    state.settingsTab = next;
    renderCol2(false);
    document.querySelector<HTMLButtonElement>(`.settings-tabs [data-tab="${next}"]`)?.focus();
    if (next === 'mcp-cli') {
      const view = state.agentConfig;
      if (!view) void loadAgentConfig();
      else if (view.config.tagSearchEnabled) void searchAgentTagPreview();
    }
    return;
  }
  if (e.key === 'Escape') {
    closeAppMenu();
    const videoOverlay = document.getElementById('videoOverlay');
    if (videoOverlay && !videoOverlay.hidden) {
      closeVideoPlayer();
      return;
    }
    if (document.body.classList.contains('zoom-open')) {
      closeZoom();
    }
    const wfModal = document.getElementById('wfTagModal');
    if (wfModal && !(wfModal as HTMLElement).hidden) closeWfTagModal();
    if (isTagDefModalOpen()) closeTagDefModal();
    if (isTagDefsModalOpen()) closeTagDefsModal();
    closeCustomResModal();
    return;
  }
  if (!isEditableElement(keyTarget) && !hasOpenModal() && !e.ctrlKey && !e.metaKey && !e.altKey) {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const delta = e.key === 'ArrowRight' ? 1 : -1;
      const videoOverlay = document.getElementById('videoOverlay');
      if (videoOverlay && !videoOverlay.hidden) {
        e.preventDefault();
        navigateVideo(delta);
        return;
      }
      if (document.body.classList.contains('zoom-open')) {
        e.preventDefault();
        navigateZoomImage(delta);
        return;
      }
    }
    if (e.code === 'Numpad1' || e.code === 'Digit1') {
      const target = getShortcutTarget();
      if (target && target.path) {
        e.preventDefault();
        const on = toggleFavoritePath(target.path);
        toast(on ? '已收藏' : '已取消收藏');
      }
      return;
    }
    if (e.code === 'Numpad2' || e.code === 'Digit2') {
      const target = getShortcutTarget();
      if (target && target.path) {
        e.preventDefault();
        const on = toggleSelectionPath(target.path);
        toast(on ? '已选中' : '已取消选中');
      }
      return;
    }
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    const search = document.getElementById('mediaSearch') as HTMLInputElement | null;
    if (search) search.focus();
  }
}

function init(): void {
  const root = document.getElementById('app');
  if (!root) return;

  state.favorites = loadFavorites();
  const savedViewMode = lsGet('lrc.viewMode');
  if (savedViewMode === 'waterfall') state.viewMode = 'waterfall';
  applyProjectConfig(defaultProjectConfigView(), false);

  root.innerHTML = appTemplate();
  updateViewModeUI();
  updateTagDefButtons();
  renderRail();
  renderFolderHead();
  renderCol2(false);
  renderMediaTags();
  renderFolders();
  renderMasonry();
  updateOptionsBar();
  updateSelectionUI();
  updateRuntimeStatus();
  startEmbedPolling();
  void probeAllProjects();
  void fetchTagDefs(true);
  void loadCustomResources();
  void loadProjectConfig();
  void loadAgentConfig();
  window.setInterval(() => { if (document.visibilityState === 'visible') void pollRunningProjects(); }, 2500);
  void openProjectAssets('comfy-img');
  void refreshEmbedTags('comfy-img');

  const titlebar = document.querySelector<HTMLElement>('.titlebar');
  titlebar?.addEventListener('dblclick', (e) => {
    const t = e.target instanceof Element ? e.target : null;
    if (t?.closest('button')) return;
    void window.api.toggleMaximizeWindow();
  });

  const search = document.getElementById('mediaSearch') as HTMLInputElement | null;
  if (search) {
    search.addEventListener('input', () => {
      state.search = search.value;
      state.page = 0;
      renderMasonry();
      updateOptionsBar();
      updateSelectionUI();
    });
  }

  const wfNewTag = document.getElementById('wfNewTag') as HTMLInputElement | null;
  const tagDefGroup = document.getElementById('tagDefGroup') as HTMLSelectElement | null;
  if (tagDefGroup) {
    tagDefGroup.addEventListener('change', () => {
      populateTagDimensionOptions(tagDefGroup.value === 'audio' ? 'audio' : 'visual');
    });
  }
  if (wfNewTag) {
    wfNewTag.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addWfTag();
      }
    });
  }

  document.addEventListener('click', (e) => {
    handleClick(e);
    handleMediaTagClick(e);
  });
  document.addEventListener('submit', (e) => {
    const form = e.target instanceof HTMLFormElement ? e.target : null;
    if (form?.id === 'agentNameForm') {
      e.preventDefault();
      void saveAgentNameFromForm();
    }
  });
  document.addEventListener('dblclick', (e) => {
    const target = e.target instanceof Element ? e.target : null;
    if (!target) return;
    const assetCard = target.closest<HTMLElement>('#masonry .card[data-kind="design"], #masonry .card[data-kind="model"], #masonry .card[data-kind="file"]');
    if (assetCard) {
      if (target.closest('.favorite, .pick, .asset-open')) return;
      e.preventDefault();
      lastActiveCard = assetCard;
      void openAssetExternally(assetCard.dataset.path ?? '');
      return;
    }
    const card = target.closest<HTMLElement>('#masonry .card[data-kind="video"]');
    if (!card) return;
    if (target.closest('.favorite, .pick')) return;
    const file = findMediaByPath(card.dataset.path ?? '');
    if (!file) return;
    e.preventDefault();
    lastActiveCard = card;
    stopHoverVideo(card);
    openVideoPlayer(file, card);
  });

  document.addEventListener('mouseover', handleCardHoverIn);
  document.addEventListener('mouseout', handleCardHoverOut);

  /* ---- 长按（约 400ms）选中并准备拖动；移动超过 0px 取消 ---- */
  document.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    const target = e.target instanceof Element ? e.target : null;
    const card = target?.closest<HTMLElement>('#masonry .card');
    if (!card || !target) return;
    longPressFired = false;
    clearHoverTimer();
    if (isInteractiveTarget(target)) return;
    clearLongPress();
    pointerDownCard = card;
    longPressStartX = e.clientX;
    longPressStartY = e.clientY;
    longPressCard = card;
    longPressTimer = window.setTimeout(() => {
      longPressTimer = undefined;
      if (pointerDownCard !== card || longPressCard !== card) return;
      longPressFired = true;
      const path = card.dataset.path ?? '';
      if (path) {
        state.selectedFiles.add(path);
        state.lastClickedSelectableIndex = visibleMediaFiles().findIndex((f) => f.path === path);
        updateSelectionUI();
      }
      window.setTimeout(() => { longPressFired = false; }, 900);
    }, LONG_PRESS_MS);
  });

  document.addEventListener('mousemove', (e) => {
    if (longPressTimer !== undefined && longPressCard && (e.clientX !== longPressStartX || e.clientY !== longPressStartY)) {
      clearLongPress();
    }
  });

  document.addEventListener('mouseup', () => {
    if (longPressTimer !== undefined) {
      window.clearTimeout(longPressTimer);
      longPressTimer = undefined;
    }
    pointerDownCard = null;
    longPressCard = null;
  });

  /* ---- 第三栏上下分隔条拖动（默认 65/35） ---- */
  const splitter = document.getElementById('filtersSplitter');
  const filtersBody = document.getElementById('filtersBody');
  const filtersTop = document.getElementById('filtersTop');
  const filtersBottom = document.getElementById('filtersBottom');
  if (splitter && filtersBody && filtersTop && filtersBottom) {
    let dragging = false;
    const onMove = (ev: MouseEvent): void => {
      if (!dragging) return;
      const rect = filtersBody.getBoundingClientRect();
      const splitH = splitter.getBoundingClientRect().height || 6;
      const usable = Math.max(1, rect.height - splitH);
      const ratio = Math.min(0.8, Math.max(0.2, (ev.clientY - rect.top) / usable));
      filtersTop.style.flexGrow = String(ratio);
      filtersBottom.style.flexGrow = String(1 - ratio);
    };
    const onUp = (): void => {
      dragging = false;
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };
    splitter.addEventListener('mousedown', (ev) => {
      ev.preventDefault();
      dragging = true;
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });
  }

  document.addEventListener('dragstart', (e) => {
    const target = e.target instanceof Element ? e.target : null;
    const cardEl = target?.closest<HTMLElement>('.card');
    if (!cardEl) return;
    const path = cardEl.dataset.path ?? '';
    if (!path) return;
    if (isDemoFilePath(path)) {
      // 示例卡片没有本机文件，不进入系统文件拖拽。
      e.preventDefault();
      return;
    }
    // 阻止 Chromium 自己的 HTML5 拖拽与主进程 startDrag 争抢系统拖放会话
    e.preventDefault();
    longPressFired = false;
    if (!state.selectedFiles.has(path)) {
      state.selectedFiles.add(path);
      state.lastClickedSelectableIndex = visibleMediaFiles().findIndex((f) => f.path === path);
      updateSelectionUI();
    }
    const selected = visibleMediaFiles().filter((f) => state.selectedFiles.has(f.path));
    if (selected.length === 0) return;
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'copy';
      e.dataTransfer.setData('text/plain', selected.map((f) => f.path).join('\n'));
    }
    const api = getApi();
    if (api && typeof api.startFileDrag === 'function') {
      try {
        const pr = api.startFileDrag(selected.map((f) => f.path));
        if (pr && typeof (pr as Promise<unknown>).then === 'function') {
          (pr as Promise<unknown>)
            .then(() => { cleanupDragGhost(); })
            .catch(() => { cleanupDragGhost(); toast('启动系统拖拽失败'); });
        }
      } catch {
        cleanupDragGhost();
        toast('启动系统拖拽失败');
      }
    }
    cleanupDragGhost();
    const ghost = document.createElement('div');
    ghost.className = 'drag-ghost';
    const stack = document.createElement('div');
    stack.className = 'stack';
    selected.filter((f) => f.kind === 'image').slice(0, 4).forEach((f) => {
      const im = document.createElement('img');
      im.src = f.url;
      im.alt = '';
      stack.appendChild(im);
    });
    const txt = document.createElement('div');
    const b = document.createElement('b');
    b.textContent = `${selected.length} 个文件`;
    const small = document.createElement('small');
    small.textContent = '松开拖入 Photoshop 或 DSH 对话窗口';
    txt.append(b, small);
    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.textContent = String(selected.length);
    ghost.append(stack, txt, badge);
    document.body.appendChild(ghost);
    dragGhost = ghost;
    const move = (ev: DragEvent): void => {
      ghost.style.left = `${Math.max(0, ev.clientX)}px`;
      ghost.style.top = `${Math.max(0, ev.clientY)}px`;
    };
    move(e);
    dragMoveHandler = move;
    document.addEventListener('dragover', move);
  });

  document.addEventListener('play', (e) => {
    const t = e.target;
    if (t instanceof HTMLAudioElement) {
      document.querySelectorAll<HTMLAudioElement>('audio.audio-el').forEach((a) => {
        if (a !== t) a.pause();
      });
      document.querySelectorAll<HTMLVideoElement>('video.video-el').forEach((v) => {
        try { v.pause(); } catch { /* ignore */ }
        v.closest<HTMLElement>('.card')?.classList.remove('hover-playing');
      });
      t.closest('.audio-card')?.classList.add('playing');
    } else if (t instanceof HTMLVideoElement) {
      document.querySelectorAll<HTMLAudioElement>('audio.audio-el').forEach((a) => {
        if (a !== t) a.pause();
      });
      document.querySelectorAll<HTMLVideoElement>('video.video-el').forEach((v) => {
        if (v !== t) { try { v.pause(); } catch { /* ignore */ } v.closest<HTMLElement>('.card')?.classList.remove('hover-playing'); }
      });
    }
  }, true);
  document.addEventListener('pause', (e) => {
    if (e.target instanceof HTMLAudioElement) e.target.closest('.audio-card')?.classList.remove('playing');
  }, true);

  document.addEventListener('dragend', () => {
    cleanupDragGhost();
  });

  // 放大预览不拦截任何鼠标事件；鼠标离开原卡片即自动收起
  document.addEventListener('wheel', () => {
    if (document.body.classList.contains('zoom-open')) closeZoom();
  }, { passive: true });

  document.addEventListener('keydown', handleKeydown);
}

// 启动渲染
init();
