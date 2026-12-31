import './style.css';

/* ============================================================
 * 类型与数据
 * ============================================================ */

type ProjectId = string;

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

/**
 * 应用不再内置任何项目：所有项目都是用户在「项目概览」里自行添加的，
 * 每个项目用两个名称显示：简称（左栏上方大字）+ 项目名（左栏下方小字）。
 */
interface ProjectDef {
  id: ProjectId;
  /** 简称：左栏条目上方的大字，如「音效」 */
  label: string;
  /** 项目名：左栏条目下方的小字，如「SFX」 */
  sub: string;
  title: string;
  path: string;
  kind: 'custom';
  railOn: boolean;
  pill: PillDef;
}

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

function normalizeZoomMaxMb(raw: unknown): number {
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n) || n < 1) return DEFAULT_ARTWORK_ZOOM_MAX_MB;
  return Math.min(MAX_ARTWORK_ZOOM_LIMIT_MB, n);
}

function zoomMaxBytes(): number {
  return normalizeZoomMaxMb(state.artworkZoomMaxMb) * 1024 * 1024;
}

/** 放大文件大小门控：卡片 data-bytes 为字节；缺失/0 视为可试，超过上限则不允许悬停放大。 */
function cardWithinZoomLimit(card: HTMLElement | null): boolean {
  if (!card) return false;
  const size = Number(card.dataset.bytes);
  if (!Number.isFinite(size) || size <= 0) return true;
  return size <= zoomMaxBytes();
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
}

interface FolderContents {
  folders: AssetFolder[];
  files: MediaFile[];
}

type TextFileEncoding = 'utf-8' | 'utf-8-bom' | 'utf-16le' | 'utf-16be' | 'gb18030';

interface TextFileResult {
  ok: boolean;
  path?: string;
  name?: string;
  content?: string;
  encoding?: TextFileEncoding;
  size?: number;
  mtimeMs?: number;
  message?: string;
}

interface TextFileSaveResult {
  ok: boolean;
  encoding?: TextFileEncoding;
  convertedFrom?: TextFileEncoding;
  size?: number;
  mtimeMs?: number;
  message?: string;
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
  /** 简称：左栏上方大字 */
  shortName: string;
  /** 项目名：左栏下方小字 */
  name: string;
  launchPath: string;
  script: string;
  resourceDir: string;
  hidden: boolean;
  /** 内嵌项目来自本地可插拔模块；旧版后端/旧测试缺省按 custom 处理 */
  source?: 'custom' | 'embedded';
  moduleId?: string;
  moduleName?: string;
}

interface ProjectConfigView {
  custom: ProjectConfigEntry[];
}

interface ProjectConfigResult {
  ok: boolean;
  message?: string;
  config?: ProjectConfigView;
  project?: ProjectConfigEntry;
  trashId?: string;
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

/* ---- 语义搜索 / 收藏集（共享工作集）/ 接力动作 ---- */
interface SemanticSearchHit {
  projectId: string;
  projectName: string;
  name: string;
  relativePath: string;
  path: string;
  url: string;
  fileUrl?: string;
  kind: MediaFile['kind'];
  size: number;
  mtime: string;
  tags: string[];
  score: number;
  scorePercentile?: number;
  scoreKindCount?: number;
}

interface SemanticSearchResponse {
  ok: boolean;
  message?: string;
  query?: string;
  results?: SemanticSearchHit[];
  total?: number;
  indexed?: number;
  skipped?: { stale: number; missing: number; kindFiltered: number };
  scoreByKind?: Record<string, { count: number; min: number; median: number; max: number }>;
}

type SemanticSearchStatus = 'idle' | 'loading' | 'done' | 'error';

interface SemanticState {
  seq: number;
  status: SemanticSearchStatus;
  query: string;
  order: string[];
  byPath: Record<string, SemanticSearchHit>;
  message?: string;
  total?: number;
  skipped?: { stale: number; missing: number; kindFiltered: number };
}

interface CollectionSummary {
  id: string;
  name: string;
  count: number;
  createdAt: string;
  updatedAt: string;
  kind?: 'static' | 'rule';
  rule?: CollectionRule;
  paths: string[];
}

interface CollectionRule {
  projectId: string;
  keywords: string;
  tags: string[];
  tagMatch: 'all' | 'any';
  kind: string;
  sinceDays: number;
}

interface CollectionResolveResult {
  ok: boolean;
  message?: string;
  items: Array<{
    projectId: string; projectName: string; name: string; relativePath: string; path: string;
    url?: string; kind: string; size: number; mtime: string; tags: string[];
  }>;
  collections?: CollectionSummary[];
  scanned?: number;
  truncated?: boolean;
  missingProjects?: string[];
}

interface EmbedRuntimeStatus {
  ok: boolean;
  semantic: {
    ready: boolean;
    loading: boolean;
    message?: string;
    pid?: number;
    idleTimeoutMs?: number;
    lastUsedAt?: string;
    unloadedAt?: string;
    unloadReason?: string;
  };
  index: { state: string; indexed: number; total: number; active: boolean; message?: string };
  memory: { free: number; total: number };
}

interface TrashUndoResult {
  ok: boolean;
  message?: string;
  kind?: string;
  config?: ProjectConfigView;
  collections?: CollectionSummary[];
  tools?: RelayTool[];
  defs?: TagDefs;
}

interface BackupVersion {
  kind: string;
  name: string;
  size: number;
  mtimeMs: number;
  createdAt: string;
}

interface TrashEntryView {
  id: string;
  kind: 'project' | 'collection' | 'relay-tool' | 'tag-def';
  label: string;
  deletedAt: string;
}

interface SafetyListResult {
  ok: boolean;
  message?: string;
  trash: TrashEntryView[];
  backups: BackupVersion[];
  config?: ProjectConfigView;
  collections?: CollectionSummary[];
  tools?: RelayTool[];
  defs?: TagDefs;
  kind?: string;
}

interface ProjectIndexTrust {
  projectId: string;
  projectName: string;
  hidden: boolean;
  hasIndex: boolean;
  indexMode: 'multimodal' | 'text' | 'unknown' | 'none';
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

interface IndexTrustResult {
  ok: boolean;
  message?: string;
  projects: ProjectIndexTrust[];
  generatedAt?: string;
}

interface CollectionsListResult {
  ok: boolean;
  message?: string;
  collections: CollectionSummary[];
}

interface CollectionCreateResult {
  ok: boolean;
  message?: string;
  collection?: CollectionSummary;
  collections?: CollectionSummary[];
}

interface CollectionDeleteResult {
  ok: boolean;
  message?: string;
  collections?: CollectionSummary[];
  trashId?: string;
}

interface RelayTool {
  id: string;
  name: string;
  exe: string;
  args?: string[];
}

interface RelayConfigResult {
  ok: boolean;
  message?: string;
  tools: RelayTool[];
}

interface RelayConfigSaveResult {
  ok: boolean;
  message?: string;
  tools?: RelayTool[];
  trashIds?: string[];
}

interface RelayActionResult {
  ok: boolean;
  message?: string;
  opened?: number;
  revealed?: number;
  tool?: string;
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
  trashId?: string;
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

type ProjectPanelKind = 'prompt' | 'lora';

interface PromptItem {
  id: string;
  title: string;
  content: string;
  previewEnabled: boolean;
  previewPath: string;
}

interface LoraItem {
  id: string;
  name: string;
  triggerWord: string;
  hidden: boolean;
  previewPath: string;
}

interface ProjectPanelsState {
  tabs: ProjectPanelKind[];
  prompts: PromptItem[];
  loras: LoraItem[];
}

interface ProjectPanelsResult {
  ok: boolean;
  message?: string;
  panels?: ProjectPanelsState;
}

interface PromptPreviewPickResult {
  ok: boolean;
  canceled?: boolean;
  message?: string;
  previewPath?: string;
  previewUrl?: string;
}

interface RendererApi {
  listProjectAssets(projectId: string): Promise<ProjectAssets>;
  listFolderAssets(projectId: string, folderPath: string): Promise<MediaFile[]>;
  listFolderContents?(projectId: string, folderPath: string): Promise<FolderContents>;
  getAssetThumbnail?(filePath: string, options?: { artworkPreview?: boolean }): Promise<{ ok: boolean; dataUrl?: string; width?: number; height?: number; source?: string; message?: string }>;
  openAssetPath?(filePath: string): Promise<{ ok: boolean; message?: string }>;
  readTextFile?(filePath: string): Promise<TextFileResult>;
  saveTextFile?(filePath: string, content: string): Promise<TextFileSaveResult>;
  probeProject(projectId: string): Promise<ProbeResult>;
  supervisorAction(projectId: string, action: 'start' | 'stop'): Promise<SupervisorResult>;
  embedStatus(): Promise<EmbedStatus>;
  embedStart(): Promise<{ ok: boolean; message?: string }>;
  embedPause(): Promise<{ ok: boolean; message?: string }>;
  embedTags?(projectId: string): Promise<EmbedTagsResult>;
  getEmbedSettings?(): Promise<EmbedSettingsResult>;
  saveEmbedSettings?(patch: { modelPath?: string; autoIndexEnabled?: boolean }): Promise<EmbedSettingsResult>;
  embedWatchStatus?(): Promise<IndexWatchState>;
  embedHealthCheck?(): Promise<EmbedHealthResult>;
  embedRuntimeStatus?(): Promise<EmbedRuntimeStatus>;
  embedIndexTrust?(): Promise<IndexTrustResult>;
  tagDefs?(): Promise<TagDefs>;
  tagSaveDef?(tag: TagDef, threshold?: number): Promise<TagDefSaveResult>;
  tagDeleteDef?(label: string): Promise<TagDefSaveResult>;
  embedRetag?(projectId: string): Promise<{ ok: boolean; message?: string }>;
  listCustomResources?(): Promise<CustomResource[]>;
  addCustomResource?(name: string): Promise<CustomResourceResult>;
  updateCustomResource?(id: string, patch: { name?: string; path?: string }): Promise<CustomResourceResult>;
  setProjectPath?(projectId: string, resourcePath: string): Promise<{ ok: boolean; message?: string; projectId?: string; path?: string }>;
  getProjectConfig?(): Promise<ProjectConfigView>;
  addProject?(payload: Record<string, unknown>): Promise<ProjectConfigResult>;
  updateProject?(id: string, patch: Record<string, unknown>): Promise<ProjectConfigResult>;
  deleteProject?(id: string): Promise<ProjectConfigResult>;
  getProjectPanels?(projectId: string): Promise<ProjectPanelsResult>;
  saveProjectPanels?(projectId: string, payload: Record<string, unknown>): Promise<ProjectPanelsResult>;
  pickPromptPreview?(projectId: string, promptId: string): Promise<PromptPreviewPickResult>;
  pickLoraPreview?(projectId: string, loraId: string): Promise<PromptPreviewPickResult>;
  onDataChanged?(callback: () => void): void;
  agentGetConfig?(): Promise<AgentConfigView>;
  agentSaveConfig?(patch: { name?: string; mcpEnabled?: boolean; cliEnabled?: boolean; tagSearchEnabled?: boolean }): Promise<AgentConfigSaveResult>;
  agentSearchTags?(query?: string, limit?: number): Promise<AgentTagSearchResult>;
  semanticSearch?(payload: { projectId?: string; query: string; limit?: number; kind?: string }): Promise<SemanticSearchResponse>;
  workspaceSetSelection?(payload: { projectId: string; paths: string[] }): Promise<{ ok: boolean; count?: number; message?: string }>;
  collectionsList?(): Promise<CollectionsListResult>;
  collectionCreate?(name: string): Promise<CollectionCreateResult>;
  collectionCreateRule?(name: string, rule: CollectionRule): Promise<CollectionCreateResult>;
  collectionResolve?(id: string): Promise<CollectionResolveResult>;
  collectionDelete?(id: string): Promise<CollectionDeleteResult>;
  trashUndo?(id: string): Promise<TrashUndoResult>;
  setViewState?(payload: Record<string, unknown>): Promise<{ ok: boolean; message?: string }>;
  safetyList?(): Promise<SafetyListResult>;
  safetyPurge?(id: string): Promise<SafetyListResult>;
  safetyClearTrash?(): Promise<SafetyListResult>;
  safetyRestoreBackup?(payload: { kind: string; name: string }): Promise<SafetyListResult>;
  relayGetConfig?(): Promise<RelayConfigResult>;
  relaySaveConfig?(patch: { tools: RelayTool[] }): Promise<RelayConfigSaveResult>;
  relayOpenWith?(toolId: string, paths: string[]): Promise<RelayActionResult>;
  relayReveal?(paths: string[]): Promise<RelayActionResult>;
  relayOpenDefault?(paths: string[]): Promise<RelayActionResult>;
  startFileDrag?(paths: string[]): Promise<unknown> | void;
  copyText?(text: string): Promise<boolean>;
  minimizeWindow?(): Promise<void>;
  toggleMaximizeWindow?(): Promise<boolean>;
  closeWindow?(): Promise<void>;
}

function getApi(): Partial<RendererApi> | undefined {
  return (window as unknown as { api?: Partial<RendererApi> }).api;
}

type SortMode = 'relevance' | 'newest' | 'oldest' | 'name' | 'size' | 'ext' | 'tag';

/** 悬停放大的文件大小上限（MB）：本机 12 GB 内存 / i5-10400 / GT 710 2 GB，默认建议 64 MB，可在项目设置里调整。 */
const DEFAULT_ARTWORK_ZOOM_MAX_MB = 64;
const MAX_ARTWORK_ZOOM_LIMIT_MB = 4096;
const ZOOM_IDLE_DEFAULT_MS = 5 * 60 * 1000;
const ARTWORK_ZOOM_VIDEO_EXTS = new Set(['MP4', 'MKV']);

/**
 * 左侧「筛选」右边的文档页签（.txt / .md）。
 * 内容在渲染端内存中保留未保存编辑；保存写回原路径（快捷方式写到目标文件）。
 */
interface DocTab {
  id: string;
  /** 资源卡上的路径（.lnk 快捷方式仍是 .lnk，供主进程重新定位目标） */
  path: string;
  /** 显示名：实际目标文件名 */
  name: string;
  content: string;
  savedContent: string;
  /** 原文件换行风格：编辑区统一为 LF，保存时按原文件恢复（CRLF 文件不产生整篇换行 diff）。 */
  eol: '\n' | '\r\n';
  encoding: TextFileEncoding;
  loading: boolean;
  saving: boolean;
  error: string;
  message: string;
}

const state = {
  project: '' as string,
  wfProject: '' as string,
  customResources: [] as CustomResource[],
  projectConfig: { custom: [] } as ProjectConfigView,
  showProjectSettings: false,
  projectAddOpen: false,
  projectPanels: {} as Record<string, ProjectPanelsState>,
  projectPanelsLoaded: {} as Record<string, boolean>,
  projectPanelsPending: {} as Record<string, boolean>,
  projectPanelsDirty: {} as Record<string, boolean>,
  projectPanelTab: 'overview' as string,
  panelAddMenuOpen: false,
  /** LoRA 面板顶部「显示/隐藏LoRA」视图开关：开启时把逐条隐藏的 LoRA 一并显示，便于恢复。 */
  loraShowHidden: false,
  embedModelPath: '',
  settingsTab: 'projects' as 'projects' | 'mcp-cli' | 'safety',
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
  /** 项目设置页签右侧「放大」开关：默认关闭；开启后 PSD/PSB/AI/EPS 缩略图像图片一样支持悬停放大。缩略图始终显示。 */
  artworkZoomEnabled: false,
  /** 大于该 MB 数的文件仍显示缩略图，但鼠标悬停不放大（手动打开/点击播放不受影响）。 */
  artworkZoomMaxMb: DEFAULT_ARTWORK_ZOOM_MAX_MB,
  col2Collapsed: false,
  col3Collapsed: false,
  mediaTagSelected: null as string | null,
  timeFilter: null as string | null,
  sortMode: 'newest' as SortMode,
  embedTagsCache: {} as Partial<Record<string, EmbedTagsResult>>,
  search: '',
  semanticMode: false,
  semantic: { seq: 0, status: 'idle', query: '', order: [], byPath: {} } as SemanticState,
  semanticRev: 0,
  page: 0,
  selectedFiles: new Set<string>(),
  collections: [] as CollectionSummary[],
  collectionsLoaded: false,
  activeCollectionId: null as string | null,
  collectionSaving: false,
  ruleCollectionItems: [] as MediaFile[],
  ruleCollectionId: null as string | null,
  ruleCollectionLoading: false,
  ruleCollectionError: '',
  ruleCollectionTruncated: false,
  ruleCollectionRev: 0,
  ruleCollectionScanned: 0,
  relayTools: [] as RelayTool[],
  lastClickedSelectableIndex: -1,
  favorites: new Set<string>(),
  assetsCache: {} as Partial<Record<string, ProjectAssets>>,
  assetsLoading: false,
  assetsPending: {} as Partial<Record<string, Promise<ProjectAssets>>>,
  currentFolder: {} as Partial<Record<string, string>>,
  folderName: {} as Partial<Record<string, string>>,
  /** 已展开子文件夹的直属子目录缓存：key = `${pid}\n${folderPath.toLowerCase()}` */
  folderChildren: {} as Record<string, AssetFolder[]>,
  docTabs: [] as DocTab[],
  activeDocId: null as string | null,
  docSeq: 0,
  currentFiles: [] as MediaFile[],
  filesLoading: false,
  filesMessage: '',
  embedState: 'idle' as EmbedStatus['state'],
  embedIndexed: 0,
  embedTotal: 0,
  embedWatch: null as IndexWatchState | null,
  embedWatchBusy: false,
  embedWatchError: '',
  embedAutoSaving: false,
  embedHealth: null as EmbedHealthResult | null,
  safetyData: null as SafetyListResult | null,
  safetyLoading: false,
  indexTrust: null as IndexTrustResult | null,
  indexTrustLoading: false,
  embedHealthLoading: false,
  embedHealthError: '',
  embedHealthSeq: 0,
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
const ICON_SEARCH = '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>';
const ICON_FILTER = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16l-6 8v5l-4 2v-7z"/></svg>';
const ICON_PLAY = '<svg viewBox="0 0 24 24"><path d="M8 5l12 7-12 7z"/></svg>';
const ICON_CLOSE = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>';
const ICON_GRID = '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/></svg>';
const ICON_PLUS = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';
const ICON_EYE = '<svg viewBox="0 0 24 24"><path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z"/><circle cx="12" cy="12" r="2.6"/></svg>';
const ICON_EYE_OFF = '<svg viewBox="0 0 24 24"><path d="M3 3l18 18"/><path d="M10.6 6.2A10.8 10.8 0 0 1 12 6c6 0 9.5 6 9.5 6a17 17 0 0 1-3.2 3.7"/><path d="M6.5 7.3C4 9 2.5 12 2.5 12s3.5 6 9.5 6c1.5 0 2.9-.4 4.1-.9"/></svg>';
const ICON_COPY = '<svg viewBox="0 0 24 24"><rect x="8" y="8" width="11" height="11" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>';
const ICON_CARET_DOWN = '<svg viewBox="0 0 24 24"><path d="M6 9l6 7 6-7z" fill="currentColor" stroke="none"/></svg>';
const ICON_IMAGE = '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8.5" cy="10" r="1.5"/><path d="M21 16l-5-5-8 8"/></svg>';
const ICON_GEAR = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';
const ICON_AGENT = '<svg viewBox="0 0 24 24"><path d="M12 3.2l2 5.5 5.5 2-5.5 2-2 5.5-2-5.5-5.5-2 5.5-2z"/><path d="M18.6 16.3l.8 2.1 2.1.8-2.1.8-.8 2.1-.8-2.1-2.1-.8 2.1-.8z"/></svg>';
const ICON_EDIT = '<svg viewBox="0 0 24 24"><path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3z"/><path d="M13.5 7.5l3 3"/></svg>';
const ICON_CHECK = '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7"/></svg>';
const ICON_CHEVRON = '<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>';
const ICON_STAR_PATH = 'M535.376 838.544c-25.152-13.872-66.096-13.776-91.104 0L267.536 935.84c-50.256 27.696-83.232 2.4-73.632-56.064l33.744-206.064c4.8-29.376-7.92-70.08-28.176-90.72L56.528 436.976c-40.704-41.52-27.84-82.176 28.128-90.72l197.568-30c28.128-4.32 61.2-29.568 73.728-56.112L444.32 72.704c25.152-53.328 66.048-53.136 91.056 0l88.32 187.488c12.624 26.688 45.84 51.84 73.776 56.112l197.568 30.048c56.256 8.544 68.64 49.296 28.176 90.672l-142.992 145.92c-20.352 20.784-32.928 61.584-28.176 90.768l33.744 206.064c9.6 58.656-23.568 83.616-73.632 56.064l-176.784-97.296z';
const ICON_STAR = '<svg viewBox="0 0 1024 1024" aria-hidden="true" focusable="false"><use href="#lrc-ic-star"/></svg>';

/* ============================================================
 * Toast
 * ============================================================ */

let toastTimer: number | undefined;
let toastUndoFn: (() => void) | null = null;

function ensureToastEl(): HTMLElement {
  let el = document.getElementById('toastFixed');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toastFixed';
    el.className = 'toast-fixed';
    el.setAttribute('role', 'status');
    document.body.appendChild(el);
  }
  return el;
}

function toast(msg: string): void {
  const el = ensureToastEl();
  toastUndoFn = null;
  el.textContent = msg;
  el.classList.add('show');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    document.getElementById('toastFixed')?.classList.remove('show');
  }, 1800);
}

/** 带「撤销」按钮的 toast：删除类操作移入回收站后调用，6 秒内可一键恢复。 */
function toastWithUndo(msg: string, onUndo: () => void): void {
  const el = ensureToastEl();
  toastUndoFn = onUndo;
  el.innerHTML = `<span class="toast-msg">${esc(msg)}</span><button class="toast-undo" id="toastUndoBtn" type="button">撤销</button>`;
  el.classList.add('show');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastUndoFn = null;
    document.getElementById('toastFixed')?.classList.remove('show');
  }, 8000);
}

/* ============================================================
 * 静态骨架
 * ============================================================ */

function appTemplate(): string {
  return `
  <div class="app">
    <svg aria-hidden="true" width="0" height="0" style="position:absolute;width:0;height:0;overflow:hidden"><symbol id="lrc-ic-star" viewBox="0 0 1024 1024"><path fill="currentColor" d="${ICON_STAR_PATH}"/></symbol></svg>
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
    <div class="menu-dropdown relay-menu" id="relayMenu" role="menu" aria-label="接力动作" hidden></div>

    <div class="workspace" id="workspace">
      <nav class="rail" id="rail" aria-label="本机项目"></nav>
      <section class="dock col-workflows" id="col2" aria-label="工作流"></section>

      <section class="dock col-filters" aria-label="筛选">
        <button class="collapsed-bar col3-bar" type="button" data-action="toggle-col3" title="展开筛选面板" aria-label="展开筛选面板"><span class="collapsed-arrow" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg></span><span class="collapsed-icon" aria-hidden="true">${ICON_FOLDER}</span></button>
        <div class="filters-body" id="filtersBody">
          <section class="filters-panel filters-top-panel" id="filtersTopPanel" aria-label="筛选面板">
            <div class="dock-tabs filters-top-tabs" id="filtersTopTabs">
              <button class="dock-tab active" type="button" role="tab" id="filtersTabBtn" data-action="filters-tab" aria-selected="true" title="筛选与文件夹">筛选</button>
              <span class="doc-tabs" id="docTabs" role="tablist" aria-label="已打开文档"></span>
              <span class="dock-tools">
                <button class="icon-btn" type="button" title="折叠" aria-label="折叠" data-action="collapse-filters"><svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg></button>
              </span>
            </div>
            <div class="filters-top" id="filtersTop">
            <div>
              <div class="group-label folder-head" id="folderHead"><span>文件夹</span></div>
              <div class="folder-list" id="folderList"><div class="wf-empty">加载中…</div></div>
            </div>
          </div>
          <div class="doc-panel" id="docPanel" hidden>
            <div class="doc-toolbar">
              <button class="doc-btn" type="button" data-action="doc-copy-all" title="复制当前文档的全部内容">复制全文</button>
              <button class="doc-btn" type="button" data-action="doc-copy-para" title="有选中内容时复制选中部分；否则复制光标所在段落">复制段落</button>
              <button class="doc-btn primary" type="button" data-action="doc-save" id="docSaveBtn" title="保存到原文件（Ctrl+S）">保存</button>
            </div>
            <div class="doc-status" id="docStatus" role="status" aria-live="polite"></div>
            <textarea class="doc-text" id="docText" spellcheck="false" autocomplete="off" wrap="soft" aria-label="文档内容"></textarea>
          </div>
          </section>

          <div class="filters-splitter" id="filtersSplitter" role="separator" aria-orientation="horizontal" aria-label="拖动调整上下栏高度"></div>

          <section class="filters-panel filters-bottom-panel" id="filtersBottomPanel" aria-label="索引面板">
            <div class="dock-tabs filters-bottom-tabs"><button class="dock-tab active" type="button">索引</button></div>
            <div class="filters-bottom" id="filtersBottom">
            <div class="collections-block">
              <div class="group-label">
                <span>收藏集</span>
                <span class="tag-head-actions"><button class="link" id="collectionNewBtn" type="button" title="把选中的资源保存为静态收藏集">＋ 存为收藏集</button><button class="link" id="ruleNewBtn" type="button" title="按规则实时筛选资源并保存为智能收藏集">＋ 新建规则</button></span>
              </div>
              <div class="collections-list" id="collectionsList"><div class="wf-empty collection-empty">勾选资源后点上方按钮保存为收藏集</div></div>
            </div>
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
              <div class="embed-watch" id="embedWatch">
                <div class="embed-watch-top">
                  <span class="embed-watch-state" id="embedPending" role="status" aria-live="polite">检查索引变化…</span>
                  <button class="embed-watch-update" id="embedUpdateBtn" type="button" hidden disabled>立即更新</button>
                </div>
                <button class="embed-auto-toggle" id="embedAutoBtn" type="button" role="switch" aria-checked="false" hidden disabled title="空闲时自动更新索引"><span class="embed-auto-label">空闲自动更新：关</span><span class="embed-auto-track" aria-hidden="true"><i></i></span></button>
                <div class="embed-watch-msg" id="embedWatchMsg" hidden></div>
              </div>
              <div class="embed-model-mem" id="embedModelMem" role="status" aria-live="off">模型内存：检查中…</div>
            </div>
            </div>
          </section>
        </div>
      </section>

      <section class="canvas" aria-label="产物">
        <div class="options-bar">
          <div class="options-left">
            <div class="chips options-time" id="optionsTime" role="group" aria-label="快捷筛选">
              <button class="chip" type="button" data-time="收藏"><span class="star-i">★</span>收藏</button>
            </div>
            <div class="options-dropdown">
              <button class="chip options-filter-btn" id="dateFilterBtn" type="button" data-action="date-filter" aria-haspopup="menu" aria-expanded="false" aria-controls="dateFilterMenu" title="按修改时间筛选">${ICON_FILTER}<span id="dateFilterLabel">时间</span>${ICON_CHEVRON}</button>
              <div class="options-menu date-filter-menu" id="dateFilterMenu" role="menu" aria-label="时间筛选" hidden>
                <div class="options-menu-title">按修改时间筛选</div>
                <button class="menu-item" type="button" role="menuitemradio" aria-checked="false" data-time="今天"><span>今天</span><span class="menu-check">✓</span></button>
                <button class="menu-item" type="button" role="menuitemradio" aria-checked="false" data-time="3天内"><span>3天内</span><span class="menu-check">✓</span></button>
                <button class="menu-item" type="button" role="menuitemradio" aria-checked="false" data-time="1周内"><span>1周内</span><span class="menu-check">✓</span></button>
                <button class="menu-item" type="button" role="menuitemradio" aria-checked="false" data-time="1月内"><span>1月内</span><span class="menu-check">✓</span></button>
                <div class="options-menu-sep" role="separator"></div>
                <button class="menu-item" type="button" role="menuitemradio" aria-checked="false" data-time=""><span>不限时间</span><span class="menu-check">✓</span></button>
              </div>
            </div>
            <div class="options-search-wrap">
              <div class="search options-search" role="search">
                ${ICON_SEARCH}
                <input id="mediaSearch" type="search" placeholder="搜索产出、工作流、提示词…" aria-label="搜索产出" autocomplete="off" spellcheck="false"
                  style="flex:1;min-width:0;border:0;background:transparent;color:var(--ph-text);font-family:inherit;font-size:12px;outline:none;appearance:none;">
                <button class="semantic-toggle" id="semanticToggle" type="button" aria-pressed="false" title="当前：关键词搜索 · 点击切换到语义搜索">关键词</button>
                <kbd>Ctrl K</kbd>
              </div>
              <div class="semantic-status options-status" id="semanticStatus" role="status" aria-live="polite" hidden></div>
            </div>
          </div>
          <div class="view-mode-toggle" id="viewModeToggle" role="group" aria-label="图片预览模式">
            <button class="mode-btn" type="button" data-action="view-mode" data-mode="zoom" title="悬停图片自动放大">放大</button>
            <span class="mode-sep" aria-hidden="true">|</span>
            <button class="mode-btn" type="button" data-action="view-mode" data-mode="waterfall" title="悬停不放大，保持排版">瀑布流</button>
          </div>
          <button class="icon-btn" type="button" title="刷新资源" aria-label="刷新资源" data-action="refresh-assets">${ICON_REFRESH}</button>
          <div class="options-dropdown sort-dropdown">
            <button class="select" id="sortBtn" type="button" data-action="sort" aria-haspopup="menu" aria-expanded="false" aria-controls="sortMenu"><span id="sortBtnLabel">最新优先</span> ${ICON_CHEVRON}</button>
            <div class="options-menu sort-menu" id="sortMenu" role="menu" aria-label="排序方式" hidden></div>
          </div>
          <button class="select relay-btn" id="relayBtn" type="button" title="对选中资源执行接力动作" disabled>接力 ▾</button>
          <button class="icon-btn" type="button" title="网格密度" aria-label="网格密度" data-action="grid-density">${ICON_GRID}</button>
        </div>
        <div class="semantic-skip-bar" id="semanticSkipBar" hidden><span id="semanticSkipText"></span><button class="link" id="semanticUpdateBtn" type="button" title="对已修改/新增的文件执行增量索引，完成后重新搜索">立即更新索引</button></div>
        <div class="masonry" id="masonry"></div>
      </section>
    </div>

    <footer class="statusbar">
      <span class="item" id="statusRun">0 个项目 · 0 个运行</span>
      <span class="sep"></span>
      <span class="item">EmbeddingGemma 2 · <code>模型路径在「项目设置 → 嵌入模型」中配置</code> · 768d（文本）</span>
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

  <div class="video-hover-overlay" id="videoHoverOverlay" aria-hidden="true">
    <div class="zoom-caption">悬停放大播放（静音）· 移出或 Esc 收起 · 点播放按钮可带声音观看</div>
    <div class="video-hover-stage"><video id="videoHoverPlayer" muted loop playsinline preload="metadata"></video></div>
  </div>

  <div class="panel-thumb-pop" id="panelThumbPop" aria-hidden="true">
    <img id="panelThumbPopImg" alt="" draggable="false">
  </div>

  <div class="video-overlay" id="videoOverlay" hidden>
    <div class="video-name" id="videoName"></div>
    <button class="video-close" id="videoClose" type="button" aria-label="关闭视频">${ICON_CLOSE}</button>
    <div class="video-stage"><video id="videoPlayer" controls playsinline preload="metadata"></video></div>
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

  <div class="modal-backdrop" id="collectionModal" hidden>
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="collectionModalTitle">
      <div class="modal-head"><b id="collectionModalTitle">存为收藏集</b><button class="icon-btn" id="collectionCloseBtn" type="button" aria-label="关闭">${ICON_CLOSE}</button></div>
      <label class="field-label" for="collectionNameInput">收藏集名称<span>把当前选中的资源保存为一组</span></label>
      <input class="field" id="collectionNameInput" maxlength="40" placeholder="收藏集名称，例如：客户A备选" autocomplete="off" spellcheck="false">
      <div class="modal-hint">收藏集记录选中资源的路径，可在第三栏点击收藏集快速筛选；再次点击可取消筛选。</div>
      <div class="modal-actions"><button class="btn compact" id="collectionCancelBtn" type="button">取消</button><button class="btn compact primary" id="collectionSaveBtn" type="button">保存</button></div>
    </div>
  </div>

  <div class="modal-backdrop" id="ruleCollectionModal" hidden>
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="ruleCollectionModalTitle">
      <div class="modal-head"><b id="ruleCollectionModalTitle">新建规则收藏集</b><button class="icon-btn" id="ruleCollectionCloseBtn" type="button" aria-label="关闭">${ICON_CLOSE}</button></div>
      <label class="field-label" for="ruleNameInput">收藏集名称<span>按下面的规则实时筛选，不固定文件清单</span></label>
      <input class="field" id="ruleNameInput" maxlength="40" placeholder="例如：本周国风人物图" autocomplete="off" spellcheck="false">
      <label class="field-label" for="ruleProjectSelect">项目范围</label>
      <select class="field" id="ruleProjectSelect"></select>
      <label class="field-label" for="ruleKeywordsInput">关键词<span>空格分隔多个词，需全部命中（匹配相对路径与标签）</span></label>
      <input class="field" id="ruleKeywordsInput" maxlength="300" placeholder="可留空，例如：国风 人物" autocomplete="off" spellcheck="false">
      <label class="field-label" for="ruleTagsInput">标签<span>逗号分隔，可省略 #</span></label>
      <div class="rule-tags-row">
        <input class="field" id="ruleTagsInput" placeholder="例如：风景, 自然" autocomplete="off" spellcheck="false">
        <select class="field rule-tag-match" id="ruleTagMatchSelect" aria-label="标签匹配方式"><option value="all">全部命中</option><option value="any">任一命中</option></select>
      </div>
      <div class="rule-two-col">
        <div>
          <label class="field-label" for="ruleKindSelect">资源类型</label>
          <select class="field" id="ruleKindSelect">
            <option value="">全部媒体</option>
            <option value="image">图片</option>
            <option value="video">视频</option>
            <option value="audio">音频</option>
            <option value="design">设计文件</option>
            <option value="model">3D 模型</option>
            <option value="file">其他文件</option>
          </select>
        </div>
        <div>
          <label class="field-label" for="ruleSinceSelect">修改时间</label>
          <select class="field" id="ruleSinceSelect">
            <option value="0">不限时间</option>
            <option value="1">最近 24 小时</option>
            <option value="3">最近 3 天</option>
            <option value="7">最近 1 周</option>
            <option value="30">最近 1 月</option>
          </select>
        </div>
      </div>
      <div class="modal-hint">规则在每次打开时实时求值：新放入且命中规则的文件会自动出现，不再命中的会消失。标签来自已有嵌入索引，未索引文件只匹配路径关键词。</div>
      <div class="modal-actions"><button class="btn compact" id="ruleCollectionCancelBtn" type="button">取消</button><button class="btn compact primary" id="ruleCollectionSaveBtn" type="button">保存规则</button></div>
    </div>
  </div>

  <div class="modal-backdrop" id="embedHealthModal" hidden>
    <div class="modal modal-wide" role="dialog" aria-modal="true" aria-labelledby="embedHealthTitle">
      <div class="modal-head"><b id="embedHealthTitle">首次使用向导 · 环境体检</b><button class="icon-btn" id="embedHealthClose" type="button" aria-label="关闭">${ICON_CLOSE}</button></div>
      <div class="health-summary is-loading" id="embedHealthSummary" role="status" aria-live="polite">正在检查模型、Python 依赖与资源目录…</div>
      <div class="health-list" id="embedHealthList" role="list" aria-label="体检项目"></div>
      <div class="modal-actions"><button class="btn compact" id="embedHealthRerun" type="button">重新体检</button><button class="btn compact primary" id="embedHealthDone" type="button">关闭</button></div>
    </div>
  </div>

  <div class="modal-backdrop" id="indexTrustModal" hidden>
    <div class="modal modal-wide" role="dialog" aria-modal="true" aria-labelledby="indexTrustTitle">
      <div class="modal-head"><b id="indexTrustTitle">索引可信度仪表</b><button class="icon-btn" id="indexTrustClose" type="button" aria-label="关闭">${ICON_CLOSE}</button></div>
      <div class="health-summary" id="indexTrustSummary" role="status" aria-live="polite">正在统计索引…</div>
      <div class="index-trust-list" id="indexTrustList" role="list" aria-label="各项目索引可信度"></div>
      <div class="modal-hint">口径与语义搜索一致：只统计资源目录当前仍存在、类型为媒体的文件；向量需 size 相等且 mtime 差 ≤2 秒才算有效。全模态向量来自 EmbeddingGemma 2 图像/音频/文本编码器；文本降级向量语义质量较低。标签覆盖率 = 有嵌入标签的媒体文件数 / 媒体文件总数。本统计只读，不写回索引。</div>
      <div class="modal-actions"><button class="btn compact" id="indexTrustRefresh" type="button">重新统计</button><button class="btn compact primary" id="indexTrustDone" type="button">关闭</button></div>
    </div>
  </div>
  `;
}

/* ============================================================
 * 左栏
 * ============================================================ */

function defaultProjectConfigView(): ProjectConfigView {
  // 没有任何内置项目：初始为空，全部由用户点「＋」自行添加
  return { custom: [] };
}

function getProjectConfigEntry(id: string): ProjectConfigEntry | undefined {
  return state.projectConfig.custom.find((e) => e.id === id);
}

function hasLaunchConfig(p: ProjectDef): boolean {
  const cfg = getProjectConfigEntry(p.id);
  return !!(p.path.trim() || (cfg?.script ?? '').trim());
}

function rebuildCustomProjectDefs(): void {
  const keep = new Set<string>();
  for (const c of state.projectConfig.custom) {
    keep.add(c.id);
    const prev = customProjectDefs.get(c.id);
    customProjectDefs.set(c.id, {
      id: c.id,
      label: c.shortName, // 简称：左栏上方大字
      sub: c.name, // 项目名：左栏下方小字
      title: `${c.shortName} · ${c.name}`,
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
  return customProjectDefs.get(id);
}

function visibleRailProjectDefs(): ProjectDef[] {
  return state.projectConfig.custom
    .filter((c) => !c.hidden)
    .map((c) => customProjectDefs.get(c.id))
    .filter((x): x is ProjectDef => !!x);
}

function allProjectDefs(): ProjectDef[] {
  return state.projectConfig.custom
    .map((c) => customProjectDefs.get(c.id))
    .filter((x): x is ProjectDef => !!x);
}

function applyProjectConfig(view: ProjectConfigView, rerender = true): void {
  const prevAsset = state.project;
  const custom = (Array.isArray(view?.custom) ? view.custom : [])
    .filter((c) => c && typeof c.id === 'string' && typeof c.shortName === 'string' && typeof c.name === 'string' && c.shortName.trim() && c.name.trim())
    .map((c): ProjectConfigEntry => ({
      id: c.id,
      shortName: c.shortName.trim(),
      name: c.name.trim(),
      launchPath: typeof c.launchPath === 'string' ? c.launchPath.trim() : '',
      script: typeof c.script === 'string' ? c.script : '',
      resourceDir: typeof c.resourceDir === 'string' ? c.resourceDir.trim() : '',
      hidden: c.hidden === true,
      source: c.source === 'embedded' ? 'embedded' : 'custom',
      ...(typeof c.moduleId === 'string' ? { moduleId: c.moduleId } : {}),
      ...(typeof c.moduleName === 'string' ? { moduleName: c.moduleName } : {}),
    }));
  state.projectConfig = { custom };
  for (const e of custom) {
    if (e.resourceDir) state.projectRootPaths[e.id] = e.resourceDir;
    else delete state.projectRootPaths[e.id];
  }
  rebuildCustomProjectDefs();
  const visible = visibleRailProjectDefs();
  const wfDef = getProjectDef(state.wfProject);
  const prevWfProject = state.wfProject;
  if (!wfDef || getProjectConfigEntry(state.wfProject)?.hidden) {
    state.wfProject = visible[0]?.id ?? '';
  }
  if (state.wfProject !== prevWfProject) {
    state.projectPanelTab = 'overview';
    state.panelAddMenuOpen = false;
  }
  const assetCfg = getProjectConfigEntry(state.project);
  if (!getAssetDef(state.project) || assetCfg?.hidden) {
    state.project = visible.find((p) => (getProjectConfigEntry(p.id)?.resourceDir ?? '').trim())?.id
      ?? visible[0]?.id
      ?? state.customResources[0]?.id
      ?? '';
  }
  if (state.project !== prevAsset) {
    // 当前资源项目变化（被删除/隐藏后自动改选，或首次选中）：清理旧项目的检索、选择与收藏集激活态
    state.search = '';
    state.page = 0;
    state.timeFilter = null;
    state.mediaTagSelected = null;
    state.lastClickedSelectableIndex = -1;
    state.activeCollectionId = null;
    clearRuleCollectionState();
    state.currentFiles = [];
    state.filesLoading = false;
    state.filesMessage = '';
    clearSemanticState();
    state.selectedFiles.clear();
    const searchInput = document.getElementById('mediaSearch') as HTMLInputElement | null;
    if (searchInput) searchInput.value = '';
    updateDateFilterUI();
    closeOptionMenus();
    closeRelayMenu();
    renderCollections();
    void scheduleWorkspaceSelectionSync();
  }
  if (rerender) {
    renderRail();
    renderCol2(state.showProjectSettings ? false : true);
    renderFolderHead();
    if (state.project !== prevAsset) renderMasonry();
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
    // 配置异步返回后若路径发生变化，重新取一次资源，避免停留在旧目录。
    const curEntry = getProjectConfigEntry(state.project);
    if ((curEntry?.resourceDir ?? '') !== prevRoot || (curEntry?.launchPath ?? '') !== prevLaunch) {
      delete state.assetsCache[state.project];
      delete state.assetsPending[state.project];
      renderFolderHead();
      void openProjectAssets(state.project, true);
    }
  }
  // 启动时配置异步到达可能晚于首次嵌入状态查询；在这里为最终选中的项目补读标签索引。
  if (state.project) void refreshEmbedTags(state.project);
  for (const c of state.projectConfig.custom) void probeOneProject(c.id);
}

function getAssetDef(id: string): ProjectDef | undefined {
  if (!id) return undefined;
  const customProject = getProjectConfigEntry(id);
  if (customProject) {
    if (customProject.hidden || !customProject.resourceDir.trim()) return undefined;
    return customProjectDefs.get(id);
  }
  const custom = state.customResources.find((r) => r.id === id);
  if (!custom) return undefined;
  return {
    id: custom.id,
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
  head.innerHTML = `<span>文件夹</span><input class="folder-path-input" id="folderPathInput" type="text" value="${esc(path)}" placeholder="未配置 · 在右侧「项目概览」中填写资源目录" title="${path ? esc(path) : '未配置资源目录，请在右侧「项目概览」中填写'}" aria-label="资源本机路径" autocomplete="off" spellcheck="false"${editing ? '' : ' readonly'}>${actionBtn}`;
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
  // 顶部项目栏只展示用户自己的资源：自定义资源（＋ 添加）与填写了资源目录的自定义项目
  const addBtn = `<button class="tproj-add" type="button" data-action="add-custom-resource" title="添加自定义资源" aria-label="添加自定义资源">${ICON_PLUS}</button>`;
  const custom = state.customResources.map((r) => {
    const sel = state.project === r.id;
    return `<button class="tproj${sel ? ' sel' : ''}" type="button" role="tab" aria-selected="${sel}" data-project="${esc(r.id)}" title="${esc(r.name)}"><span class="tproj-label">${esc(r.name)}</span></button>`;
  }).join('');
  const pluggable = state.projectConfig.custom
    .filter((c) => !c.hidden && c.resourceDir.trim() && !state.customResources.some((r) => r.id === c.id))
    .map((c) => {
      const sel = state.project === c.id;
      return `<button class="tproj${sel ? ' sel' : ''}" type="button" role="tab" aria-selected="${sel}" data-project="${esc(c.id)}" title="${esc(c.shortName)} · ${esc(c.name)}"><span class="tproj-label">${esc(c.shortName)}</span></button>`;
    }).join('');
  el.innerHTML = addBtn + custom + pluggable;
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
  void scheduleWorkspaceSelectionSync();
  clearSemanticState();
  state.lastClickedSelectableIndex = -1;
  state.page = 0;
  state.embedTagsCache[pid] = { indexed: 0, tags: [], byPath: {} };
  projectLoadToken += 1;
  renderFolderHead();
  toast('路径已更新，正在映射…');
  await openProjectAssets(pid, true);
  if (state.project === pid && state.semanticMode && state.search.trim()) {
    scheduleSemanticSearch();
    renderMasonry();
  }
  await refreshEmbedTags(pid);
}

function renderRail(): void {
  const rail = document.getElementById('rail');
  if (rail) {
    const items = visibleRailProjectDefs().map((p) => {
      const sel = state.wfProject === p.id && !state.showProjectSettings && !state.projectAddOpen;
      return `<button class="rail-item${sel ? ' sel' : ''}${p.railOn ? ' running' : ''}" type="button" data-project="${esc(p.id)}" title="${esc(p.title)}" aria-pressed="${sel}">
        <span class="rlabel">${esc(p.label)}</span>
        <span class="rsub" title="${esc(p.sub)}">${esc(p.sub)}</span>
        <span class="switch${p.railOn ? ' on' : ''}" role="switch" aria-checked="${p.railOn}" aria-label="${esc(p.title)} 启停" title="${esc(p.title)} 启停"><i></i></span>
      </button>`;
    }).join('');
    const addActive = state.projectAddOpen && !state.showProjectSettings;
    const addBtn = `<button class="rail-add${addActive ? ' active' : ''}" type="button" data-action="project-new-open" title="新建项目" aria-label="新建项目" aria-pressed="${addActive}">${ICON_PLUS}</button>`;
    rail.innerHTML = `${items}${addBtn}<button class="rail-settings${state.showProjectSettings ? ' active' : ''}" type="button" data-action="open-project-settings" title="项目设置" aria-label="项目设置">${ICON_GEAR}</button>`;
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

/** 项目设置页签栏内、紧随「项目设置」的悬停放大开关（默认关闭，状态存 localStorage）。缩略图不受该开关影响，始终显示。 */
function artworkZoomSwitchHtml(): string {
  const on = state.artworkZoomEnabled === true;
  const tip = '悬停放大（默认关闭）：缩略图始终显示；开启后鼠标移到 PSD / PSB / AI / EPS 缩略图上会像图片一样放大预览';
  return `<button class="dock-zoom-switch${on ? ' on' : ''}" id="artworkZoomToggle" type="button" role="switch" aria-checked="${on ? 'true' : 'false'}" aria-label="悬停放大" data-action="toggle-artwork-zoom" title="${tip}"><span class="dock-zoom-label">放大</span><span class="dock-zoom-track" aria-hidden="true"><span class="dock-zoom-knob"></span></span></button>`;
}

function syncArtworkZoomControls(): void {
  const on = state.artworkZoomEnabled === true;
  document.querySelectorAll<HTMLButtonElement>('[data-action="toggle-artwork-zoom"]').forEach((btn) => {
    btn.setAttribute('aria-checked', on ? 'true' : 'false');
    btn.classList.toggle('on', on);
  });
}

function toggleArtworkZoom(): void {
  state.artworkZoomEnabled = state.artworkZoomEnabled !== true;
  lsSet('lrc.artworkZoomEnabled', state.artworkZoomEnabled ? '1' : '0');
  if (!state.artworkZoomEnabled) {
    if (zoomCard && zoomCard.dataset.artPreview === '1') closeZoom();
    closeVideoHoverZoom();
  }
  syncArtworkZoomControls();
  toast(state.artworkZoomEnabled ? '悬停放大已开启' : '悬停放大已关闭');
}

function saveArtworkZoomLimitFromForm(): void {
  const input = document.getElementById('artworkZoomMaxMb') as HTMLInputElement | null;
  const raw = (input?.value ?? '').trim();
  const n = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isFinite(n) || n < 1 || n > MAX_ARTWORK_ZOOM_LIMIT_MB) {
    toast(`请输入 1–${MAX_ARTWORK_ZOOM_LIMIT_MB} 之间的整数 MB`);
    input?.focus();
    input?.select();
    return;
  }
  state.artworkZoomMaxMb = n;
  lsSet('lrc.artworkZoomMaxMb', String(n));
  if (input) input.value = String(n);
  // 上限调低后立即收起已超过新上限的放大预览（缩略图不受影响）。
  if (zoomCard && !cardWithinZoomLimit(zoomCard)) closeZoom();
  if (videoHoverCard && !cardWithinZoomLimit(videoHoverCard)) closeVideoHoverZoom();
  toast(`悬停放大的文件上限已设为 ${n} MB`);
}

function settingsTabsHtml(active: 'projects' | 'mcp-cli' | 'safety'): string {
  const tabs: Array<{ id: 'projects' | 'mcp-cli' | 'safety'; label: string }> = [
    { id: 'projects', label: '项目设置' },
    { id: 'mcp-cli', label: 'MCP-CLI' },
    { id: 'safety', label: '数据安全' },
  ];
  const buttons = tabs.map((t) => {
    const on = active === t.id;
    const tab = `<button class="dock-tab${on ? ' active' : ''}" type="button" role="tab" id="settingsTab-${t.id}" aria-controls="settingsPanel-${t.id}" aria-selected="${on}" tabindex="${on ? 0 : -1}" data-action="settings-tab" data-tab="${t.id}">${t.label}</button>`;
    // 用户要求：开关放在「项目设置」右边，MCP-CLI / 数据安全依次向后。
    return t.id === 'projects' ? `${tab}${artworkZoomSwitchHtml()}` : tab;
  }).join('');
  return `<div class="dock-tabs settings-tabs">
    <div class="settings-tablist" role="tablist" aria-label="设置面板">
      ${buttons}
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
            <div><span class="agent-card-kicker">02 / 检索与工作集</span><h3 id="agentCardTags">标签、语义与选中</h3></div>
            <span class="pill ${c.tagSearchEnabled ? 'run' : 'off'}">${c.tagSearchEnabled ? '已开放' : '已关闭'}</span>
          </div>
          <p class="agent-desc">按标签或自然语言找资源，也可读取界面当前选中与命名收藏集；结果均为真实文件路径。</p>
          <button class="agent-toggle${c.tagSearchEnabled ? ' on' : ''}" type="button" role="switch" aria-checked="${c.tagSearchEnabled}" data-action="agent-toggle" data-field="tagSearchEnabled">
            <span class="agent-toggle-copy"><b>资源检索与工作集</b><small>标签 / 语义 / 选中 → 文件 · 已索引 ${Number(view.stats.resources) || 0} 条</small></span>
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

const SAFETY_KIND_LABEL: Record<string, string> = {
  project: '项目', collection: '收藏集', 'relay-tool': '接力工具', 'tag-def': '标签定义',
  'project-config': '项目配置', collections: '收藏集备份', 'relay-tools': '接力工具备份', 'tag-defs': '标签定义备份',
};

function formatSafetyTime(iso: string): string {
  const ms = Date.parse(String(iso || ''));
  if (!Number.isFinite(ms)) return String(iso || '');
  const d = new Date(ms);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function formatSafetySize(n: number): string {
  const v = Number(n) || 0;
  if (v >= 1024 * 1024) return `${(v / 1024 / 1024).toFixed(1)} MB`;
  if (v >= 1024) return `${(v / 1024).toFixed(1)} KB`;
  return `${v} B`;
}

function renderSafetyPanelHtml(data: SafetyListResult | null): string {
  const loading = state.safetyLoading && !data;
  const trash = Array.isArray(data?.trash) ? data.trash : [];
  const backups = Array.isArray(data?.backups) ? data.backups : [];
  const trashRows = trash.length === 0
    ? '<div class="wf-empty safety-empty">回收站是空的</div>'
    : trash.map((e) => `<div class="safety-row" data-trash-row="${esc(e.id)}">
        <span class="safety-kind">${esc(SAFETY_KIND_LABEL[e.kind] || e.kind)}</span>
        <b class="safety-label" title="${esc(e.label)}">${esc(e.label)}</b>
        <small class="safety-time">${esc(formatSafetyTime(e.deletedAt))}</small>
        <span class="safety-actions"><button class="ps-mini" type="button" data-safety-undo="${esc(e.id)}">恢复</button><button class="ps-mini danger" type="button" data-safety-purge="${esc(e.id)}">永久删除</button></span>
      </div>`).join('');
  const ordered = backups.slice().sort((a, b) => b.mtimeMs - a.mtimeMs);
  const backupRows = ordered.length === 0
    ? '<div class="wf-empty safety-empty">还没有配置备份（修改项目/收藏集/接力工具/标签定义时自动生成）</div>'
    : ordered.map((b) => `<div class="safety-row" data-backup-row="${esc(b.kind)}/${esc(b.name)}">
        <span class="safety-kind">${esc(SAFETY_KIND_LABEL[b.kind] || b.kind)}</span>
        <b class="safety-label" title="${esc(b.name)}">${esc(formatSafetyTime(b.createdAt))}</b>
        <small class="safety-time">${esc(formatSafetySize(b.size))}</small>
        <span class="safety-actions"><button class="ps-mini" type="button" data-safety-restore-kind="${esc(b.kind)}" data-safety-restore-name="${esc(b.name)}" title="把 ${esc(b.kind)} 整份回滚到这个版本（当前状态先自动备份）">回滚到此版本</button></span>
      </div>`).join('');
  return `
    ${settingsTabsHtml('safety')}
    <section class="ps-body safety-body" id="settingsPanel-safety" role="tabpanel" aria-labelledby="settingsTab-safety">
      <div class="ps-section-head"><span>回收站</span><span class="ps-head-right"><small>${trash.length} 条</small><button class="ps-mini${trash.length ? ' danger' : ''}" type="button" id="safetyClearTrashBtn" ${trash.length ? '' : 'disabled'} title="永久清空回收站里的所有记录">清空回收站</button></span></div>
      <div class="ps-hint">删除的自定义项目、收藏集、接力工具、标签定义先进入这里；「恢复」保留原 id 与内容。永久删除后只能靠下方的配置备份回滚。</div>
      <div class="safety-list" id="safetyTrashList">${loading ? '<div class="wf-empty safety-empty">正在读取回收站与备份…</div>' : trashRows}</div>
      <div class="ps-section-head safety-backups-head"><span>配置备份</span><span class="ps-head-right"><small>${ordered.length} 份</small><button class="ps-mini" type="button" id="safetyRefreshBtn" title="重新读取回收站与备份列表">刷新</button></span></div>
      <div class="ps-hint">关键配置每次写盘前自动备份旧版本（内容相同不重复），每类默认保留最近 20 份（环境变量 LRC_BACKUP_KEEP_PER_KIND 可调）。回滚会先自动备份当前状态，再整份恢复所选版本。</div>
      <div class="safety-list" id="safetyBackupList">${loading ? '' : backupRows}</div>
    </section>`;
}

async function loadSafetyData(): Promise<void> {
  const fn = getApi()?.safetyList;
  if (typeof fn !== 'function') {
    state.safetyData = { ok: false, message: '当前版本不支持数据安全面板', trash: [], backups: [] };
    if (state.showProjectSettings && state.settingsTab === 'safety') renderCol2(false);
    return;
  }
  if (state.safetyLoading) return;
  state.safetyLoading = true;
  if (state.showProjectSettings && state.settingsTab === 'safety') renderCol2(false);
  try {
    const res = await fn();
    if (res && Array.isArray(res.trash) && Array.isArray(res.backups)) state.safetyData = res;
  } catch {
    /* 保留上一次数据（若有） */
  }
  state.safetyLoading = false;
  if (state.showProjectSettings && state.settingsTab === 'safety') renderCol2(false);
}

function refreshSafetyIfVisible(): void {
  if (state.showProjectSettings && state.settingsTab === 'safety') void loadSafetyData();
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
  updateRuntimeStatus();
  renderRail();
  if (state.wfProject === id) renderCol2(true);
  scheduleRunningPoll();
}

let pollingRunning = false;
const RUNNING_POLL_MS = 2500;
let runningPollTimer: number | undefined;

function stopRunningPoll(): void {
  if (runningPollTimer !== undefined) {
    window.clearTimeout(runningPollTimer);
    runningPollTimer = undefined;
  }
}

/** 只有至少一个项目处于运行态且窗口可见时才定时探测；全停后不留常驻定时器。 */
function scheduleRunningPoll(): void {
  if (runningPollTimer !== undefined) return;
  if (document.visibilityState !== 'visible') return;
  if (!allProjectDefs().some((p) => p.railOn)) return;
  runningPollTimer = window.setTimeout(() => {
    runningPollTimer = undefined;
    void pollRunningProjects().finally(() => scheduleRunningPoll());
  }, RUNNING_POLL_MS);
}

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
    toast('尚未配置启动路径或脚本，请在右侧「项目概览」中填写');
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
  } catch {
    toast('操作失败：' + p.title);
  }
}

async function stopCurrentProject(): Promise<void> {
  const p = getProjectDef(state.wfProject);
  if (!p) return;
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
  updateDateFilterUI();
  closeOptionMenus();
  clearSemanticState();
  state.activeCollectionId = null;
  clearRuleCollectionState();
  closeRelayMenu();
  state.selectedFiles.clear();
  void scheduleWorkspaceSelectionSync();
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
  renderCollections();
  renderMasonry();
  void refreshEmbedTags(pid);
  void fetchTagDefs();
  // 防抖：快速来回切项目时只加载最后停下的项目，避免并发扫描与大数据集反复渲染导致卡死
  projectLoadTimer = window.setTimeout(() => {
    projectLoadTimer = undefined;
    if (state.project === pid && token === projectLoadToken) void openProjectAssets(pid, false, token);
  }, 120);
}

/* ============================================================
 * 第二栏渲染（只有用户自定义项目）
 * ============================================================ */

function pillHtml(p: ProjectDef): string {
  return `<span class="pill ${p.pill.cls}">${esc(p.pill.text)}</span>`;
}

function col2TabsBarHtml(tabsHtml: string): string {
  return `
    <div class="dock-tabs col2-tabs">
      ${tabsHtml}
      <span class="dock-tools">
        <button class="icon-btn" type="button" title="收起面板" aria-label="收起面板" data-action="toggle-col2"><svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg></button>
      </span>
    </div>`;
}

function col2HeadHtml(p: ProjectDef, tabsHtml: string): string {
  const primaryLabel = p.railOn ? '重新启动' : '启动脚本';
  const hasPath = !!p.path.trim();
  const pathHtml = hasPath ? esc(p.path) : '未配置 · 在右侧「项目概览」中填写';
  return col2TabsBarHtml(tabsHtml) + `
    <div class="c2-head">
      <div class="c2-title-row">
        <h2>${esc(p.title)}</h2>
        ${pillHtml(p)}
      </div>
      <div class="c2-path${hasPath ? '' : ' is-empty'}" title="${hasPath ? esc(p.path) : '未配置项目路径，可在右侧项目概览中填写'}">${pathHtml}</div>
      <div class="c2-actions">
        <button class="btn compact primary" type="button" data-action="open-ui">${ICON_OPEN}${primaryLabel}</button>
        <button class="btn compact" type="button" data-action="logs">日志</button>
        <span class="spacer"></span>
        <button class="icon-btn" type="button" title="刷新工作流" aria-label="刷新工作流" data-action="refresh-wf">${ICON_REFRESH}</button>
        <button class="icon-btn" type="button" title="打开项目目录" aria-label="打开项目目录" data-action="open-dir">${ICON_FOLDER}</button>
        <button class="icon-btn" type="button" title="停止" aria-label="停止" data-action="stop">${ICON_STOP}</button>
      </div>
    </div>`;
}

/** 项目概览编辑表单：新建与已有项目共用；底部固定「确认 / 隐藏 / 删除」三个按钮。 */
function projectOverviewFormHtml(entry: ProjectConfigEntry | undefined, isNew: boolean): string {
  const draft = entry ?? { shortName: '', name: '', launchPath: '', script: '', resourceDir: '', hidden: false, source: 'custom' as const };
  const pid = isNew ? '' : (entry?.id ?? '');
  const hidden = !isNew && entry?.hidden === true;
  const badge = isNew
    ? '<span class="po-new-tag">新建项目</span>'
    : (entry?.source === 'embedded'
      ? '<span class="ps-source-tag" title="由本地可插拔项目模块加载">内嵌</span>'
      : '<span class="po-new-tag">自定义项目</span>');
  return `
    <div class="po-body">
      <form class="po-form" id="projectOverviewForm" data-project-id="${esc(pid)}" data-project-new="${isNew ? '1' : '0'}" autocomplete="off" novalidate>
        <div class="po-source-row">${badge}</div>
        <label class="ps-label"><span>简称 <em class="po-req">*</em></span><input class="field ps-input" data-po-field="shortName" value="${esc(draft.shortName)}" placeholder="左栏上方大字，如 音效" autocomplete="off" spellcheck="false" maxlength="60"></label>
        <label class="ps-label"><span>项目名 <em class="po-req">*</em></span><input class="field ps-input" data-po-field="name" value="${esc(draft.name)}" placeholder="左栏下方小字，如 SFX" autocomplete="off" spellcheck="false" maxlength="60"></label>
        <label class="ps-label"><span>启动路径</span><input class="field ps-input" data-po-field="launchPath" value="${esc(draft.launchPath)}" placeholder="工作目录或启动入口路径" autocomplete="off" spellcheck="false"></label>
        <label class="ps-label"><span>启动脚本</span><input class="field ps-input" data-po-field="script" value="${esc(draft.script)}" placeholder=".bat / .ps1 / .exe / .py" autocomplete="off" spellcheck="false"></label>
        <label class="ps-label"><span>资源目录</span><input class="field ps-input" data-po-field="resourceDir" value="${esc(draft.resourceDir)}" placeholder="可选；填写后顶部项目栏出现" autocomplete="off" spellcheck="false"></label>
        <div class="po-hint"><em class="po-req">*</em> 为必填项。简称、项目名、路径与脚本都可以直接修改，点「确认」保存。</div>
        <div class="po-actions">
          <button class="btn compact primary" type="submit">确认</button>
          <button class="btn compact po-hide" type="button" data-action="project-overview-hide" data-id="${esc(pid)}"${isNew ? ' disabled title="保存项目后才能隐藏"' : ''}>${hidden ? '显示' : '隐藏'}</button>
          <button class="btn compact po-delete" type="button" data-action="project-overview-delete" data-id="${esc(pid)}">删除</button>
        </div>
      </form>
    </div>`;
}

function col2Html(p: ProjectDef): string {
  ensureProjectPanels(p.id);
  const panels = getPanelsState(p.id);
  let active = state.projectPanelTab;
  if (active !== 'overview' && !panels.tabs.includes(active as ProjectPanelKind)) active = 'overview';
  const tabsHtml = col2TabsButtonsHtml(p.id, active);
  // 提示词 / LoRA 面板只保留页签条与面板内容，不再重复显示项目标题、路径与启动脚本按钮区。
  if (active === 'prompt') return col2TabsBarHtml(tabsHtml) + renderPromptPanelHtml(panels);
  if (active === 'lora') return col2TabsBarHtml(tabsHtml) + renderLoraPanelHtml(panels);
  return col2HeadHtml(p, tabsHtml) + projectOverviewFormHtml(getProjectConfigEntry(p.id), false);
}

function col2NewProjectHtml(): string {
  return `
    <div class="dock-tabs col2-tabs">
      <button class="dock-tab active" type="button">项目概览</button>
      <span class="dock-tools">
        <button class="icon-btn" type="button" title="收起面板" aria-label="收起面板" data-action="toggle-col2"><svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg></button>
      </span>
    </div>
    <div class="po-new-head"><h2>新建项目</h2><span class="po-new-tag">填写完成后点「确认」</span></div>
    ${projectOverviewFormHtml(undefined, true)}`;
}

/* ============================================================
 * 项目概览右侧可添加标签面板：添加 ▼（提示词 / LoRA）
 * ============================================================ */

function emptyPanelsState(): ProjectPanelsState {
  return { tabs: [], prompts: [], loras: [] };
}

function getPanelsState(pid: string): ProjectPanelsState {
  let panels = state.projectPanels[pid];
  if (!panels) {
    panels = emptyPanelsState();
    state.projectPanels[pid] = panels;
  }
  return panels;
}

function normalizeProjectPanels(raw: unknown): ProjectPanelsState {
  const out = emptyPanelsState();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const obj = raw as Record<string, unknown>;
  if (Array.isArray(obj.tabs)) {
    for (const kind of obj.tabs) {
      if ((kind === 'prompt' || kind === 'lora') && !out.tabs.includes(kind)) out.tabs.push(kind);
    }
  }
  if (Array.isArray(obj.prompts)) {
    for (const item of obj.prompts) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const p = item as Record<string, unknown>;
      if (typeof p.id !== 'string' || !p.id.trim()) continue;
      out.prompts.push({
        id: p.id.trim(),
        title: typeof p.title === 'string' ? p.title : '',
        content: typeof p.content === 'string' ? p.content : '',
        previewEnabled: p.previewEnabled !== false,
        previewPath: typeof p.previewPath === 'string' ? p.previewPath : '',
      });
    }
  }
  if (Array.isArray(obj.loras)) {
    for (const item of obj.loras) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const l = item as Record<string, unknown>;
      if (typeof l.id !== 'string' || !l.id.trim()) continue;
      out.loras.push({
        id: l.id.trim(),
        name: typeof l.name === 'string' ? l.name : '',
        triggerWord: typeof l.triggerWord === 'string' ? l.triggerWord : '',
        hidden: l.hidden === true,
        previewPath: typeof l.previewPath === 'string' ? l.previewPath : '',
      });
    }
  }
  if (out.prompts.length > 0 && !out.tabs.includes('prompt')) out.tabs.unshift('prompt');
  if (out.loras.length > 0 && !out.tabs.includes('lora')) out.tabs.push('lora');
  return out;
}

function ensureProjectPanels(pid: string): void {
  if (!pid || state.projectPanelsLoaded[pid] || state.projectPanelsPending[pid]) return;
  const api = getApi();
  if (!api || typeof api.getProjectPanels !== 'function') {
    state.projectPanelsLoaded[pid] = true;
    return;
  }
  state.projectPanelsPending[pid] = true;
  void api.getProjectPanels(pid).then((res) => {
    state.projectPanelsPending[pid] = false;
    if (!state.projectPanelsDirty[pid] && res && res.ok && res.panels) {
      state.projectPanels[pid] = normalizeProjectPanels(res.panels);
    }
    state.projectPanelsLoaded[pid] = true;
    if (state.wfProject === pid && !state.showProjectSettings && !state.projectAddOpen) renderCol2(true);
  }).catch(() => {
    state.projectPanelsPending[pid] = false;
    state.projectPanelsLoaded[pid] = true;
  });
}

const promptSaveTimers = new Map<string, number>();

function schedulePromptSave(pid: string): void {
  const prev = promptSaveTimers.get(pid);
  if (prev) window.clearTimeout(prev);
  const timer = window.setTimeout(() => {
    promptSaveTimers.delete(pid);
    void saveProjectPanelsNow(pid);
  }, 260);
  promptSaveTimers.set(pid, timer);
}

async function saveProjectPanelsNow(pid: string): Promise<boolean> {
  const prev = promptSaveTimers.get(pid);
  if (prev) {
    window.clearTimeout(prev);
    promptSaveTimers.delete(pid);
  }
  const panels = state.projectPanels[pid];
  if (!panels) return true;
  const api = getApi();
  if (!api || typeof api.saveProjectPanels !== 'function') return true;
  try {
    const res = await api.saveProjectPanels(pid, {
      tabs: panels.tabs.slice(),
      prompts: panels.prompts.map((p) => ({ ...p })),
      loras: panels.loras.map((l) => ({ ...l })),
    });
    if (!res || !res.ok) {
      toast(res?.message || '保存提示词失败');
      return false;
    }
    return true;
  } catch {
    toast('保存提示词失败');
    return false;
  }
}

let cachedPromptPreviewSize = 78;

/** LoRA 名称多行输入框自适应高度：1–2 行，超过 2 行时固定 2 行并可内部滚动。 */
function autoSizeLoraName(el: HTMLTextAreaElement): void {
  const lineHeight = parseFloat(getComputedStyle(el).lineHeight) || 14.175;
  const maxHeight = Math.ceil(lineHeight * 2);
  el.style.height = 'auto';
  const fullHeight = el.scrollHeight;
  const nextHeight = Math.max(Math.ceil(lineHeight), Math.min(fullHeight, maxHeight));
  el.style.height = `${nextHeight}px`;
  el.style.overflowY = fullHeight > maxHeight + 0.5 ? 'auto' : 'hidden';
}

function syncLoraNameHeights(): void {
  document.querySelectorAll<HTMLTextAreaElement>('.lora-name-input').forEach(autoSizeLoraName);
  document.querySelectorAll<HTMLElement>('.lora-card:not(.lora-card-add)').forEach(updateLoraNameHighlight);
}

/** 在 LoRA 名称中高亮触发词匹配到的每一段（触发词去首尾空白，区分大小写）。 */
function loraNameHighlightHtml(name: string, triggerWord: string): { html: string; matched: boolean } {
  const needle = triggerWord.trim();
  if (!needle || !name) return { html: esc(name), matched: false };
  let html = '';
  let matched = false;
  let cursor = 0;
  while (cursor <= name.length) {
    const idx = name.indexOf(needle, cursor);
    if (idx < 0) {
      html += esc(name.slice(cursor));
      break;
    }
    if (idx > cursor) html += esc(name.slice(cursor, idx));
    html += `<mark class="lora-trigger-hit">${esc(name.slice(idx, idx + needle.length))}</mark>`;
    matched = true;
    cursor = idx + needle.length;
    if (cursor >= name.length) break;
  }
  return { html, matched };
}

function syncLoraHighlightScroll(card: HTMLElement | null): void {
  if (!card) return;
  const input = card.querySelector<HTMLTextAreaElement>('.lora-name-input');
  const inner = card.querySelector<HTMLElement>('.lora-name-highlight-inner');
  if (input && inner) inner.style.transform = `translateY(${-input.scrollTop}px)`;
}

function updateLoraNameHighlight(card: HTMLElement | null): void {
  if (!card) return;
  const input = card.querySelector<HTMLTextAreaElement>('.lora-name-input:not([readonly])');
  const trigger = card.querySelector<HTMLInputElement>('.lora-trigger-input:not([readonly])');
  const field = card.querySelector<HTMLElement>('.lora-name-field');
  const layer = card.querySelector<HTMLElement>('.lora-name-highlight');
  const inner = card.querySelector<HTMLElement>('.lora-name-highlight-inner');
  if (!input || !trigger || !field || !layer || !inner) return;
  const hl = loraNameHighlightHtml(input.value, trigger.value);
  inner.innerHTML = hl.html;
  field.classList.toggle('has-text', input.value.length > 0);
  layer.classList.toggle('has-match', hl.matched);
  card.classList.toggle('has-trigger-match', hl.matched);
  syncLoraHighlightScroll(card);
}

function loraNameFieldHtml(value: string, triggerWord: string, placeholderOnly = false): string {
  if (placeholderOnly) {
    return `
        <div class="lora-name-field">
          <div class="lora-name-highlight" aria-hidden="true"><div class="lora-name-highlight-inner"></div></div>
          <textarea class="lora-name-input" rows="1" placeholder="请输入Lora名称" readonly tabindex="-1" aria-label="LoRA 名称占位提示"></textarea>
        </div>`;
  }
  const hl = loraNameHighlightHtml(value, triggerWord);
  return `
        <div class="lora-name-field${value.length > 0 ? ' has-text' : ''}">
          <div class="lora-name-highlight${hl.matched ? ' has-match' : ''}" aria-hidden="true"><div class="lora-name-highlight-inner">${hl.html}</div></div>
          <textarea class="lora-name-input" rows="1" data-lora-field="name" placeholder="请输入Lora名称" aria-label="LoRA 名称" autocomplete="off" spellcheck="false" maxlength="200">${esc(value)}</textarea>
        </div>`;
}

function syncPromptPreviewSize(): void {
  const col2 = document.getElementById('col2');
  if (!col2) return;
  const btn = col2.querySelector<HTMLElement>('.c2-actions [data-action="open-ui"]');
  if (btn && btn.offsetWidth > 0) cachedPromptPreviewSize = btn.offsetWidth;
  const size = cachedPromptPreviewSize || 78;
  col2.style.setProperty('--prompt-preview-size', `${size}px`);
  syncLoraNameHeights();
}

function col2TabsButtonsHtml(pid: string, active: string): string {
  const panels = getPanelsState(pid);
  const parts: string[] = [];
  const tab = (id: string, label: string): string =>
    `<button class="dock-tab${active === id ? ' active' : ''}" type="button" role="tab" aria-selected="${active === id}" data-action="col2-panel-tab" data-tab="${id}">${label}</button>`;
  parts.push(tab('overview', '项目概览'));
  if (panels.tabs.includes('prompt')) parts.push(tab('prompt', '提示词'));
  if (panels.tabs.includes('lora')) parts.push(tab('lora', 'LoRA'));
  const menuOpen = state.panelAddMenuOpen;
  const menu = menuOpen
    ? `<div class="dock-add-menu" role="menu" aria-label="添加面板">
        <button class="dock-add-item" type="button" role="menuitem" data-action="panel-add" data-kind="prompt">提示词</button>
        <button class="dock-add-item" type="button" role="menuitem" data-action="panel-add" data-kind="lora">LoRA 面板</button>
      </div>`
    : '';
  parts.push(`<span class="dock-add"><button class="dock-tab dock-add-btn${menuOpen ? ' active' : ''}" type="button" data-action="panel-add-menu" aria-haspopup="menu" aria-expanded="${menuOpen}" title="添加面板">添加<span class="dock-add-caret" aria-hidden="true">${ICON_CARET_DOWN}</span></button>${menu}</span>`);
  return parts.join('');
}

function renderPromptItemHtml(item: PromptItem): string {
  const enabled = item.previewEnabled;
  const showImage = enabled && !!item.previewPath;
  const previewBody = showImage
    ? `<img src="lrc-media://local/?p=${encodeURIComponent(item.previewPath)}" alt="提示词预览图" draggable="false">`
    : (enabled
      ? `<span class="prompt-preview-placeholder">${ICON_IMAGE}<span>上传预览图</span></span>`
      : '<span class="prompt-preview-off">已隐藏</span>');
  return `
    <div class="prompt-item" data-prompt-id="${esc(item.id)}">
      <div class="prompt-preview-col">
        <button class="prompt-preview-btn${enabled ? '' : ' is-hidden'}${showImage ? ' has-image' : ''}" type="button" data-action="prompt-upload-preview" data-prompt-id="${esc(item.id)}" title="${enabled ? '点击上传或更换预览图' : '预览图已隐藏，先点击眼睛图标启用'}" aria-label="上传预览图">${previewBody}</button>
        <button class="prompt-eye-btn${enabled ? ' on' : ''}" type="button" data-action="prompt-toggle-preview" data-prompt-id="${esc(item.id)}" aria-pressed="${enabled}" title="${enabled ? '点击隐藏预览图（不启用）' : '点击启用预览图，并可上传'}" aria-label="${enabled ? '隐藏预览图' : '启用预览图'}">${enabled ? ICON_EYE : ICON_EYE_OFF}</button>
      </div>
      <div class="prompt-text-col">
        <div class="prompt-title-row">
          <input class="prompt-title-input" type="text" data-prompt-field="title" value="${esc(item.title)}" placeholder="提示词标题" aria-label="提示词标题" autocomplete="off" spellcheck="false" maxlength="120">
          <button class="prompt-copy-btn" type="button" data-action="prompt-copy" data-prompt-id="${esc(item.id)}" data-field="title" title="复制标题" aria-label="复制提示词标题">${ICON_COPY}</button>
        </div>
        <div class="prompt-content-row">
          <textarea class="prompt-content-input" data-prompt-field="content" placeholder="提示词正文…" aria-label="提示词正文" rows="3" spellcheck="false">${esc(item.content)}</textarea>
          <button class="prompt-copy-btn" type="button" data-action="prompt-copy" data-prompt-id="${esc(item.id)}" data-field="content" title="复制正文" aria-label="复制提示词正文">${ICON_COPY}</button>
        </div>
      </div>
    </div>`;
}

function renderPromptPanelHtml(panels: ProjectPanelsState): string {
  const list = panels.prompts.length > 0
    ? panels.prompts.map(renderPromptItemHtml).join('')
    : '<div class="prompt-empty">还没有提示词。点下方「＋」添加第一条提示词和预览图。</div>';
  return `
    <div class="po-body prompt-panel" id="promptPanel">
      <div class="prompt-panel-head"><span>提示词</span><small>${panels.prompts.length} 条</small></div>
      <div class="prompt-list">${list}</div>
      <button class="prompt-add-btn" type="button" data-action="prompt-add" title="添加提示词和预览图" aria-label="添加提示词">${ICON_PLUS}</button>
    </div>`;
}

function renderLoraCardHtml(item: LoraItem): string {
  const preview = item.previewPath
    ? `<img src="lrc-media://local/?p=${encodeURIComponent(item.previewPath)}" alt="LoRA 预览图" draggable="false">`
    : `<span class="lora-plus" aria-hidden="true">${ICON_PLUS}</span>`;
  const matchClass = loraNameHighlightHtml(item.name, item.triggerWord).matched ? ' has-trigger-match' : '';
  const hiddenClass = item.hidden ? ' is-lora-hidden' : '';
  return `
    <div class="lora-card${matchClass}${hiddenClass}" data-lora-id="${esc(item.id)}">
      <div class="lora-preview-wrap">
        <button class="lora-preview-btn${item.previewPath ? ' has-image' : ''}" type="button" data-action="lora-upload-preview" data-lora-id="${esc(item.id)}" title="${item.previewPath ? '点击更换 LoRA 预览图' : '点击添加 LoRA 预览图'}" aria-label="添加或更换 LoRA 预览图">${preview}</button>
        <button class="lora-eye-btn${item.hidden ? ' off' : ''}" type="button" data-action="lora-toggle-hidden" data-lora-id="${esc(item.id)}" title="${item.hidden ? '显示此 LoRA' : '隐藏此 LoRA'}" aria-label="${item.hidden ? '显示此 LoRA' : '隐藏此 LoRA'}" aria-pressed="${item.hidden}">${item.hidden ? ICON_EYE_OFF : ICON_EYE}</button>
      </div>
      <div class="lora-name-row">
        ${loraNameFieldHtml(item.name, item.triggerWord)}
        <button class="lora-copy-btn" type="button" data-action="lora-copy" data-lora-id="${esc(item.id)}" title="复制 LoRA 名称" aria-label="复制 LoRA 名称">${ICON_COPY}</button>
      </div>
      <input class="lora-trigger-input" type="text" data-lora-field="triggerWord" value="${esc(item.triggerWord)}" placeholder="请输入触发词" aria-label="LoRA 触发词" autocomplete="off" spellcheck="false" maxlength="200">
    </div>`;
}

function renderLoraPanelHtml(panels: ProjectPanelsState): string {
  const hiddenCount = panels.loras.filter((l) => l.hidden).length;
  const visibleCount = panels.loras.length - hiddenCount;
  const shownLoras = state.loraShowHidden ? panels.loras : panels.loras.filter((l) => !l.hidden);
  const items = shownLoras.map(renderLoraCardHtml).join('');
  const hiddenViewOn = state.loraShowHidden;
  // 末尾的添加占位框：未填写时它是唯一显示的框；每添加一个 LoRA 后自动出现下一个占位框。
  const addCard = `
    <div class="lora-card lora-card-add">
      <button class="lora-preview-btn lora-add-btn" type="button" data-action="lora-add" title="添加 LoRA 预览图" aria-label="添加 LoRA 预览图"><span class="lora-plus" aria-hidden="true">${ICON_PLUS}</span></button>
      <div class="lora-name-row">
        ${loraNameFieldHtml('', '', true)}
        <button class="lora-copy-btn" type="button" data-action="lora-copy" data-lora-id="" title="复制 LoRA 名称" aria-label="复制 LoRA 名称">${ICON_COPY}</button>
      </div>
      <input class="lora-trigger-input" type="text" placeholder="请输入触发词" readonly tabindex="-1" aria-label="LoRA 触发词占位提示">
    </div>`;
  return `
    <div class="po-body prompt-panel lora-panel" id="loraPanel">
      <div class="prompt-panel-head lora-panel-head">
        <span class="lora-head-left">
          <span>LoRA</span>
          <button class="lora-hidden-view-btn${hiddenViewOn ? ' on' : ''}" type="button" data-action="lora-toggle-hidden-view" title="显示/隐藏LoRA" aria-label="显示/隐藏LoRA" aria-pressed="${hiddenViewOn}">${hiddenViewOn ? ICON_EYE : ICON_EYE_OFF}<span>显示/隐藏LoRA</span></button>
        </span>
        <small>${visibleCount} 个${hiddenCount > 0 ? ` · 隐藏 ${hiddenCount}` : ''}</small>
      </div>
      <div class="lora-grid">${items}${addCard}</div>
    </div>`;
}

async function addProjectPanelAction(kind: ProjectPanelKind): Promise<void> {
  const pid = state.wfProject;
  if (!pid) return;
  const panels = getPanelsState(pid);
  state.projectPanelsDirty[pid] = true;
  if (!panels.tabs.includes(kind)) {
    panels.tabs.push(kind);
    await saveProjectPanelsNow(pid);
  }
  state.projectPanelTab = kind;
  state.panelAddMenuOpen = false;
  state.showProjectSettings = false;
  state.projectAddOpen = false;
  renderCol2(false);
  syncPromptPreviewSize();
}

function addPromptItem(pid: string): void {
  if (!pid) return;
  const panels = getPanelsState(pid);
  const id = `prompt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  panels.prompts.push({ id, title: '', content: '', previewEnabled: true, previewPath: '' });
  state.projectPanelsDirty[pid] = true;
  void saveProjectPanelsNow(pid);
  renderCol2(false);
  syncPromptPreviewSize();
  window.setTimeout(() => {
    document.querySelector<HTMLInputElement>(`.prompt-item[data-prompt-id="${id}"] .prompt-title-input`)?.focus();
  }, 0);
}

function findPromptItem(pid: string, promptId: string): PromptItem | undefined {
  return state.projectPanels[pid]?.prompts.find((p) => p.id === promptId);
}

async function togglePromptPreview(promptId: string): Promise<void> {
  const pid = state.wfProject;
  const item = findPromptItem(pid, promptId);
  if (!item) return;
  item.previewEnabled = !item.previewEnabled;
  state.projectPanelsDirty[pid] = true;
  renderCol2(true);
  syncPromptPreviewSize();
  const ok = await saveProjectPanelsNow(pid);
  if (!ok) toast('保存预览图开关失败');
}

async function uploadPromptPreview(promptId: string): Promise<void> {
  const pid = state.wfProject;
  const item = findPromptItem(pid, promptId);
  if (!item) return;
  if (!item.previewEnabled) {
    toast('预览图已隐藏，请先点击眼睛图标启用');
    return;
  }
  const api = getApi();
  if (!api || typeof api.pickPromptPreview !== 'function') {
    toast('未连接主进程，无法上传预览图');
    return;
  }
  try {
    const res = await api.pickPromptPreview(pid, promptId);
    if (res?.canceled) return;
    if (!res || !res.ok) {
      toast(res?.message || '上传预览图失败');
      return;
    }
    item.previewPath = res.previewPath || item.previewPath;
    item.previewEnabled = true;
    state.projectPanelsDirty[pid] = true;
    await saveProjectPanelsNow(pid);
    renderCol2(true);
    syncPromptPreviewSize();
    toast('已上传预览图');
  } catch {
    toast('上传预览图失败');
  }
}

async function copyPromptField(promptId: string, field: 'title' | 'content'): Promise<void> {
  const pid = state.wfProject;
  const item = findPromptItem(pid, promptId);
  if (!item) return;
  const text = field === 'title' ? item.title : item.content;
  if (!text.trim()) {
    toast(field === 'title' ? '标题为空，无法复制' : '提示词正文为空，无法复制');
    return;
  }
  const ok = await copyTextToClipboard(text);
  toast(ok ? (field === 'title' ? '已复制标题' : '已复制提示词正文') : '复制失败');
}

function findLoraItem(pid: string, loraId: string): LoraItem | undefined {
  return state.projectPanels[pid]?.loras.find((l) => l.id === loraId);
}

async function uploadLoraPreview(loraId: string, isNew: boolean): Promise<void> {
  const pid = state.wfProject;
  if (!pid) return;
  const api = getApi();
  if (!api || typeof api.pickLoraPreview !== 'function') {
    toast('未连接主进程，无法添加 LoRA 预览图');
    return;
  }
  const id = isNew ? `lora-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}` : loraId;
  try {
    const res = await api.pickLoraPreview(pid, id);
    if (res?.canceled) return;
    if (!res || !res.ok || !res.previewPath) {
      toast(res?.message || '添加 LoRA 预览图失败');
      return;
    }
    const panels = getPanelsState(pid);
    state.projectPanelsDirty[pid] = true;
    if (isNew) {
      panels.loras.push({ id, name: '', triggerWord: '', hidden: false, previewPath: res.previewPath });
    } else {
      const item = findLoraItem(pid, id);
      if (!item) return;
      item.previewPath = res.previewPath;
    }
    await saveProjectPanelsNow(pid);
    renderCol2(true);
    syncPromptPreviewSize();
    toast(isNew ? '已添加 LoRA' : '已更换 LoRA 预览图');
  } catch {
    toast('添加 LoRA 预览图失败');
  }
}

async function copyLoraName(loraId: string): Promise<void> {
  const pid = state.wfProject;
  const item = findLoraItem(pid, loraId);
  if (!item || !item.name.trim()) {
    toast('LoRA 名称为空，无法复制');
    return;
  }
  const ok = await copyTextToClipboard(item.name);
  toast(ok ? '已复制 LoRA 名称' : '复制失败');
}
function renderEmbedSettingsHtml(): string {
  return `
    <div class="ps-section-head"><span>嵌入模型</span><small>本机索引</small></div>
    <div class="ps-add ps-embed">
      <label class="ps-label"><span>模型目录</span><input class="field ps-input" id="embedModelPath" data-embed-field="modelPath" value="${esc(state.embedModelPath)}" placeholder="模型文件夹路径，如 C:/embeddinggemma-2" autocomplete="off" spellcheck="false"></label>
      <div class="ps-hint">EmbeddingGemma 2 本地模型文件夹；留空时回退环境变量 LRC_EMBED_MODEL。</div>
      <button class="btn compact primary" type="button" data-action="embed-settings-save">保存模型路径</button>
      <button class="btn compact embed-health-entry" id="embedHealthBtn" type="button" aria-haspopup="dialog" title="检查模型目录、Python 依赖与资源目录是否就绪">首次使用向导 · 环境体检</button>
      <button class="btn compact embed-health-entry" id="indexTrustBtn" type="button" aria-haspopup="dialog" title="查看每个项目的索引模式、有效/过期/缺失向量与标签覆盖率">索引可信度仪表</button>
    </div>`;
}

/* ---- 项目设置 · 接力工具配置 ---- */
function relayToolListHtml(): string {
  if (state.relayTools.length === 0) return '<div class="ps-hint relay-empty">还没有配置接力工具</div>';
  return state.relayTools.map((t) => `
    <div class="relay-tool-row">
      <div class="relay-tool-main"><b title="${esc(t.name)}">${esc(t.name)}</b><small title="${esc(t.exe)}">${esc(t.exe)}</small></div>
      <button class="ps-mini danger relay-tool-del" type="button" data-tool-id="${esc(t.id)}" title="删除工具">删除</button>
    </div>`).join('');
}

function renderRelaySettingsHtml(): string {
  return `
    <div class="ps-section-head"><span>接力工具</span><small id="relayToolsCount">${state.relayTools.length} 个</small></div>
    <div class="ps-add ps-relay">
      <div class="ps-hint">配置常用外部程序，在资源卡右键菜单里可直接用它们打开选中文件</div>
      <div class="relay-tool-list" id="relayToolList">${relayToolListHtml()}</div>
      <label class="ps-label"><span>名称</span><input class="field ps-input" id="relayToolName" placeholder="名称，如 Blender" autocomplete="off" spellcheck="false" maxlength="40"></label>
      <label class="ps-label"><span>可执行文件</span><input class="field ps-input" id="relayToolExe" placeholder="可执行文件绝对路径，如 C:\\Program Files\\Blender Foundation\\...\\blender.exe" autocomplete="off" spellcheck="false"></label>
      <button class="btn compact primary" id="relayToolAddBtn" type="button">添加工具</button>
    </div>`;
}

function renderZoomSettingsHtml(): string {
  return `
    <div class="ps-zoom-prefs" id="zoomPrefs">
      <div class="ps-zoom-head"><b>悬停放大</b><small>默认建议 ${DEFAULT_ARTWORK_ZOOM_MAX_MB} MB</small></div>
      <div class="ps-zoom-row">
        <label for="artworkZoomMaxMb">文件上限</label>
        <input class="field ps-input" id="artworkZoomMaxMb" type="number" inputmode="numeric" min="1" max="${MAX_ARTWORK_ZOOM_LIMIT_MB}" step="1" value="${normalizeZoomMaxMb(state.artworkZoomMaxMb)}" aria-describedby="artworkZoomMaxHint">
        <span class="unit">MB</span>
        <button class="btn compact primary" type="button" id="artworkZoomLimitSave" data-action="save-zoom-limit">保存上限</button>
      </div>
      <div class="ps-hint" id="artworkZoomMaxHint">大于上限的文件只限制“鼠标悬停放大”，缩略图照常显示；手动打开/点击播放不受影响。范围 1–${MAX_ARTWORK_ZOOM_LIMIT_MB} MB，按本机内存/显卡性能调整。</div>
    </div>`;
}

function renderProjectSettingsHtml(): string {
  const entries = state.projectConfig.custom;
  const hiddenRows = entries.filter((e) => e.hidden).map((e) => `
    <div class="ps-hidden-row" data-project-id="${esc(e.id)}">
      <span class="ps-hidden-name" title="${esc(e.shortName)} · ${esc(e.name)}">${esc(e.shortName)}<span class="ps-head-name"> · ${esc(e.name)}</span></span>
      <button class="btn compact" type="button" data-action="project-toggle-hidden" data-id="${esc(e.id)}">显示</button>
    </div>`).join('');
  const hiddenSection = hiddenRows
    ? `<div class="ps-section-head"><span>隐藏的项目</span><small>${entries.filter((e) => e.hidden).length} 个</small></div><div class="ps-hidden-list">${hiddenRows}</div>`
    : '';
  return `
    ${settingsTabsHtml('projects')}
    <div class="ps-body" id="settingsPanel-projects" role="tabpanel" aria-labelledby="settingsTab-projects">
      ${renderZoomSettingsHtml()}
      ${hiddenSection}
      ${renderEmbedSettingsHtml()}
      ${renderRelaySettingsHtml()}
    </div>`;
}

async function loadEmbedSettings(): Promise<void> {
  const api = getApi();
  if (!api || typeof api.getEmbedSettings !== 'function') return;
  try {
    const res = await api.getEmbedSettings();
    if (res && res.ok && res.settings) {
      state.embedModelPath = typeof res.settings.modelPath === 'string' ? res.settings.modelPath : '';
      const input = document.getElementById('embedModelPath') as HTMLInputElement | null;
      if (input && document.activeElement !== input) input.value = state.embedModelPath;
    }
    void refreshEmbedWatchStatus();
  } catch {
    /* 保留当前已显示的值 */
  }
}

async function saveEmbedSettingsFromForm(): Promise<void> {
  const input = document.getElementById('embedModelPath') as HTMLInputElement | null;
  const api = getApi();
  if (!api || typeof api.saveEmbedSettings !== 'function') {
    toast('未连接主进程，无法保存嵌入模型路径');
    return;
  }
  const value = (input?.value ?? '').trim();
  try {
    const res = await api.saveEmbedSettings({ modelPath: value });
    if (!res.ok) {
      toast(res.message || '保存嵌入模型路径失败');
      input?.focus();
      return;
    }
    state.embedModelPath = res.settings?.modelPath ?? '';
    if (input) input.value = state.embedModelPath;
    toast(res.message || '已保存嵌入模型路径');
    void refreshEmbedStatus();
    void refreshEmbedWatchStatus();
  } catch {
    toast('保存嵌入模型路径失败');
  }
}

function focusOverviewField(field: string): void {
  document.querySelector<HTMLInputElement>(`#projectOverviewForm [data-po-field="${field}"]`)?.focus();
}

function openNewProjectOverview(): void {
  state.showProjectSettings = false;
  state.projectAddOpen = true;
  state.projectPanelTab = 'overview';
  state.panelAddMenuOpen = false;
  state.col2Collapsed = false;
  renderRail();
  renderCol2(false);
  focusOverviewField('shortName');
}

/** 项目概览「确认」：新建则添加项目，已有项目则保存原地修改。简称与项目名必填。 */
async function confirmProjectOverview(): Promise<void> {
  const form = document.getElementById('projectOverviewForm') as HTMLFormElement | null;
  if (!form) return;
  const isNew = form.dataset.projectNew === '1';
  const id = form.dataset.projectId ?? '';
  const val = (field: string): string => (form.querySelector<HTMLInputElement>(`[data-po-field="${field}"]`)?.value ?? '').trim();
  const payload = { shortName: val('shortName'), name: val('name'), launchPath: val('launchPath'), script: val('script'), resourceDir: val('resourceDir') };
  if (!payload.shortName) {
    toast('请填写简称');
    focusOverviewField('shortName');
    return;
  }
  if (!payload.name) {
    toast('请填写项目名');
    focusOverviewField('name');
    return;
  }
  const api = getApi();
  if (!api) {
    toast('未连接主进程');
    return;
  }
  if (isNew) {
    if (typeof api.addProject !== 'function') {
      toast('未连接主进程，无法添加项目');
      return;
    }
    try {
      const res = await api.addProject(payload);
      if (!res.ok) {
        toast(res.message || '添加项目失败');
        return;
      }
      const newId = typeof (res.project as { id?: unknown } | undefined)?.id === 'string' ? String((res.project as { id: string }).id) : '';
      state.projectAddOpen = false;
      state.showProjectSettings = false;
      if (res.config) applyProjectConfig(res.config, true);
      else await loadProjectConfig();
      if (newId) {
        state.wfProject = newId;
        renderRail();
        renderCol2(false);
        const entry = getProjectConfigEntry(newId);
        if (entry && entry.resourceDir) {
          if (state.project !== newId) switchAssetProject(newId);
          else {
            renderFolderHead();
            void openProjectAssets(newId, true);
            void refreshEmbedTags(newId);
          }
        }
        void probeOneProject(newId);
      }
      toast(`已添加项目：${payload.shortName}`);
    } catch {
      toast('添加项目失败');
    }
    return;
  }
  if (!id || !getProjectConfigEntry(id)) {
    toast('找不到该项目');
    return;
  }
  if (typeof api.updateProject !== 'function') {
    toast('未连接主进程');
    return;
  }
  try {
    const res = await api.updateProject(id, payload);
    if (!res.ok) {
      toast(res.message || '保存项目失败');
      return;
    }
    if (res.config) applyProjectConfig(res.config, true);
    else await loadProjectConfig();
    delete state.assetsCache[id];
    delete state.assetsPending[id];
    toast(`已保存项目：${payload.shortName}`);
    renderFolderHead();
    if (state.project) void openProjectAssets(state.project, true);
    void probeOneProject(id);
  } catch {
    toast('保存项目失败');
  }
}

async function toggleProjectHiddenAction(id: string): Promise<void> {
  const cfg = getProjectConfigEntry(id);
  if (!cfg) return;
  const api = getApi();
  if (!api || typeof api.updateProject !== 'function') {
    toast('未连接主进程');
    return;
  }
  const nextHidden = !cfg.hidden;
  const prevAsset = state.project;
  try {
    const res = await api.updateProject(id, { hidden: nextHidden });
    if (!res.ok) {
      toast(res.message || '操作失败');
      return;
    }
    if (res.config) applyProjectConfig(res.config, true);
    else await loadProjectConfig();
    toast(nextHidden ? `已隐藏：${cfg.shortName}（可在「项目设置」的隐藏项目中恢复）` : `已显示：${cfg.shortName}`);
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
  if (!cfg) return;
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
    // 删除后当前项目可能切换（applyProjectConfig 内重新选择）；保证不再停留在新建表单。
    state.projectAddOpen = false;
    if (res.config) applyProjectConfig(res.config, true);
    else await loadProjectConfig();
    delete state.assetsCache[id];
    delete state.assetsPending[id];
    if (res.trashId) {
      const trashId = res.trashId;
      toastWithUndo(`已移入回收站：${cfg.shortName}`, () => { void undoTrash(trashId); });
    } else {
      toast(`已删除项目：${cfg.shortName}`);
    }
    if (state.project !== prevAsset) {
      renderFolderHead();
      void openProjectAssets(state.project, true);
      if (state.project) void refreshEmbedTags(state.project);
    }
  } catch {
    toast('删除项目失败');
  }
}
function renderCol2(_preserveScroll = false): void {
  const container = document.getElementById('col2');
  if (!container) return;
  hidePanelThumbPop();
  const ws = document.getElementById('workspace');
  ws?.classList.toggle('col2-collapsed', state.col2Collapsed);
  container.classList.toggle('collapsed', state.col2Collapsed);
  if (state.col2Collapsed) {
    container.innerHTML = `<button class="collapsed-bar" type="button" data-action="toggle-col2" title="展开工作流面板" aria-label="展开工作流面板"><span class="collapsed-arrow" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg></span><span class="collapsed-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="6" height="5" rx="1.5"/><rect x="15" y="4" width="6" height="5" rx="1.5"/><rect x="9" y="15" width="6" height="5" rx="1.5"/><path d="M6 9v3h12V9M12 12v3"/></svg></span></button>`;
    return;
  }
  if (state.showProjectSettings) {
    if (state.settingsTab === 'mcp-cli') container.innerHTML = renderAgentPanelHtml(state.agentConfig);
    else if (state.settingsTab === 'safety') container.innerHTML = renderSafetyPanelHtml(state.safetyData);
    else container.innerHTML = renderProjectSettingsHtml();
    return;
  }
  if (state.projectAddOpen) {
    container.innerHTML = col2NewProjectHtml();
    return;
  }
  const p = getProjectDef(state.wfProject);
  if (!p) {
    // 没有项目时第二栏显示引导：从最左侧项目栏底部的「＋」新建。
    container.innerHTML = `<div class="col-empty" role="status"><b>还没有项目</b><span>点最左侧栏底部的「＋」，在项目概览里填写并点「确认」添加第一个项目。</span></div>`;
    return;
  }
  container.innerHTML = col2Html(p);
  syncPromptPreviewSize();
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
    // 标签定义按需加载：只有真的存在索引标签时才读取分类体系（管理弹窗仍会主动刷新）。
    if (!state.tagDefsLoaded && safe.tags.length > 0) void fetchTagDefs();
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

/* ============================================================
 * 语义搜索（第三栏）
 * ============================================================ */

const KEYWORD_SEARCH_PLACEHOLDER = '搜索产出、工作流、提示词…';
const SEMANTIC_SEARCH_PLACEHOLDER = '语义搜索：描述画面、声音或风格…';
const SEMANTIC_DEBOUNCE_MS = 350;
let semanticDebounceTimer: number | undefined;

function updateSemanticSkipBar(): void {
  const bar = document.getElementById('semanticSkipBar');
  if (!bar) return;
  const sem = state.semantic;
  const skipped = sem.skipped;
  const show = state.semanticMode && sem.status === 'done' && !!skipped && (skipped.stale > 0 || skipped.missing > 0);
  bar.hidden = !show;
  const textEl = document.getElementById('semanticSkipText');
  if (show && textEl && skipped) {
    const parts: string[] = [];
    if (skipped.stale > 0) parts.push(`过期 ${skipped.stale} 条`);
    if (skipped.missing > 0) parts.push(`缺失 ${skipped.missing} 条`);
    textEl.textContent = `语义结果已跳过 ${parts.join(' / ')}（文件已修改或移走，向量索引过期）`;
    bar.dataset.stale = String(skipped.stale);
    bar.dataset.missing = String(skipped.missing);
  } else if (textEl) {
    textEl.textContent = '';
    delete bar.dataset.stale;
    delete bar.dataset.missing;
  }
}

function updateSemanticStatus(): void {
  const el = document.getElementById('semanticStatus');
  updateSemanticSkipBar();
  if (!el) return;
  if (!state.semanticMode) {
    el.hidden = true;
    el.textContent = '';
    el.classList.remove('is-loading', 'is-error');
    return;
  }
  const sem = state.semantic;
  const query = state.search.trim();
  let text = '';
  if (sem.status === 'loading') {
    text = '语义搜索中…（首次会加载本地模型，请稍候）';
  } else if (sem.status === 'error') {
    text = sem.message || '语义搜索失败';
  } else if (sem.status === 'done') {
    const returned = sem.order.length;
    const total = typeof sem.total === 'number' && sem.total > returned ? sem.total : returned;
    text = `语义命中 ${returned} 项`;
    if (total > returned) text += ` · 显示前 ${returned} / ${total} 项`;
    if (Object.values(sem.byPath).some((hit) => typeof hit.scorePercentile === 'number')) {
      text += ' · 相关度=同类型内百分位';
    }
  } else if (!query) {
    text = '输入描述，跨整个项目进行语义搜索';
  }
  el.textContent = text;
  el.hidden = text === '';
  el.classList.toggle('is-loading', sem.status === 'loading');
  el.classList.toggle('is-error', sem.status === 'error');
}

const SORT_MODE_LABELS: Record<SortMode, string> = {
  relevance: '相关度优先',
  newest: '最新优先',
  oldest: '最旧优先',
  name: '按名称',
  size: '按大小',
  ext: '按扩展名',
  tag: '按标签名',
};
const SORT_MODE_OPTIONS: SortMode[] = ['newest', 'oldest', 'name', 'size', 'ext', 'tag'];

function normalizeSortMode(raw: unknown): SortMode | null {
  return raw === 'relevance' || raw === 'newest' || raw === 'oldest' || raw === 'name'
    || raw === 'size' || raw === 'ext' || raw === 'tag' ? raw : null;
}

/** 语义模式下默认为相关度优先；离开语义模式时「相关度」自动回退到最新优先。 */
function effectiveSortMode(): SortMode {
  return state.sortMode === 'relevance' && !state.semanticMode ? 'newest' : state.sortMode;
}

function updateSortButtonUI(): void {
  const mode = effectiveSortMode();
  const label = document.getElementById('sortBtnLabel');
  if (label) label.textContent = SORT_MODE_LABELS[mode];
  const btn = document.getElementById('sortBtn');
  if (btn) btn.title = `排序方式：${SORT_MODE_LABELS[mode]}`;
}

function buildSortMenuHtml(): string {
  const active = effectiveSortMode();
  const modes: SortMode[] = state.semanticMode ? ['relevance', ...SORT_MODE_OPTIONS] : SORT_MODE_OPTIONS.slice();
  return `<div class="options-menu-title">排序方式</div>${modes.map((mode) => {
    const text = mode === 'tag' ? '按标签名（同标签相邻）' : SORT_MODE_LABELS[mode];
    const on = mode === active;
    return `<button class="menu-item${on ? ' on' : ''}" type="button" role="menuitemradio" aria-checked="${on ? 'true' : 'false'}" data-sort="${mode}"><span>${esc(text)}</span><span class="menu-check">✓</span></button>`;
  }).join('')}`;
}

function closeOptionMenus(): void {
  for (const id of ['dateFilterMenu', 'sortMenu']) {
    const menu = document.getElementById(id);
    if (menu) menu.hidden = true;
  }
  for (const id of ['dateFilterBtn', 'sortBtn']) {
    document.getElementById(id)?.setAttribute('aria-expanded', 'false');
  }
}

/** 选项栏两个下拉（时间筛选 / 排序方式）：互斥打开，打开前收起其它临时菜单。 */
function toggleOptionMenu(menuId: 'dateFilterMenu' | 'sortMenu'): void {
  const menu = document.getElementById(menuId);
  const wasOpen = !!menu && !menu.hidden;
  closeOptionMenus();
  if (wasOpen || !menu) return;
  if (menuId === 'sortMenu') menu.innerHTML = buildSortMenuHtml();
  menu.hidden = false;
  document.getElementById(menuId === 'dateFilterMenu' ? 'dateFilterBtn' : 'sortBtn')?.setAttribute('aria-expanded', 'true');
  closeAppMenu();
  closeRelayMenu();
}

function applySortMode(raw: unknown): void {
  const mode = normalizeSortMode(raw);
  if (!mode) return;
  if (mode === 'relevance' && !state.semanticMode) return;
  state.sortMode = mode;
  lsSet('lrc.sortMode', mode);
  state.page = 0;
  updateSortButtonUI();
  closeOptionMenus();
  renderMasonry();
  toast(`排序：${SORT_MODE_LABELS[effectiveSortMode()]}`);
}

function compareMediaByName(a: MediaFile, b: MediaFile): number {
  return a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true, sensitivity: 'base' });
}

/** 对可见列表应用排序。relevance 只在语义结果存在时保留原顺序。 */
function sortMediaList(list: MediaFile[], mode: SortMode): MediaFile[] {
  if (mode === 'relevance') {
    if (state.semanticMode && state.search.trim() !== '' && state.semantic.status === 'done') return list;
    return sortMediaList(list, 'newest');
  }
  const arr = list.slice();
  if (mode === 'newest') {
    arr.sort((a, b) => toMs(b.mtime) - toMs(a.mtime) || compareMediaByName(a, b));
  } else if (mode === 'oldest') {
    arr.sort((a, b) => toMs(a.mtime) - toMs(b.mtime) || compareMediaByName(a, b));
  } else if (mode === 'name') {
    arr.sort(compareMediaByName);
  } else if (mode === 'size') {
    arr.sort((a, b) => (Number(b.size) || 0) - (Number(a.size) || 0) || compareMediaByName(a, b));
  } else if (mode === 'ext') {
    const extOf = (f: MediaFile): string => (fileExt(f.name) || '').toLowerCase();
    arr.sort((a, b) => {
      const ea = extOf(a); const eb = extOf(b);
      if (ea !== eb) {
        if (!ea) return 1;
        if (!eb) return -1;
        return ea.localeCompare(eb, 'en');
      }
      return compareMediaByName(a, b);
    });
  } else if (mode === 'tag') {
    const keyCache = new Map<string, string>();
    const tagKey = (f: MediaFile): string => {
      const cached = keyCache.get(f.path);
      if (cached !== undefined) return cached;
      const tags = tagsForPath(state.project, f.path).slice()
        .sort((a, b) => a.localeCompare(b, 'zh-Hans-CN', { numeric: true })).join('|');
      keyCache.set(f.path, tags);
      return tags;
    };
    arr.sort((a, b) => {
      const ka = tagKey(a); const kb = tagKey(b);
      if (ka !== kb) {
        if (!ka) return 1;
        if (!kb) return -1;
        return ka.localeCompare(kb, 'zh-Hans-CN', { numeric: true });
      }
      return compareMediaByName(a, b);
    });
  }
  return arr;
}

/** 同步时间筛选按钮文案与下拉选中态（收藏是独立快捷 chip，不在日期菜单里）。 */
function updateDateFilterUI(): void {
  const tf = state.timeFilter;
  const isDate = !!tf && tf !== '收藏';
  const btn = document.getElementById('dateFilterBtn');
  const label = document.getElementById('dateFilterLabel');
  if (btn) {
    btn.classList.toggle('on', isDate);
    btn.setAttribute('aria-label', isDate ? `时间筛选：${tf}` : '按时间筛选');
    btn.title = isDate ? `时间筛选：${tf}（点击更改）` : '按修改时间筛选';
  }
  if (label) label.textContent = isDate ? String(tf) : '时间';
  document.querySelectorAll<HTMLElement>('[data-time]').forEach((el) => {
    const value = el.dataset.time ?? '';
    const on = value ? value === tf : !tf;
    el.classList.toggle('on', on);
    if (el.getAttribute('role') === 'menuitemradio') el.setAttribute('aria-checked', on ? 'true' : 'false');
  });
}

/** 搜索框（已整体移到选项栏）里的小模式开关：文案显示当前模式，点击在关键词/语义间切换。 */
function updateSemanticToggleUI(): void {
  const btn = document.getElementById('semanticToggle');
  const search = document.getElementById('mediaSearch') as HTMLInputElement | null;
  const on = state.semanticMode;
  if (btn) {
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.textContent = on ? '语义' : '关键词';
    btn.title = on ? '当前：语义搜索 · 点击切回关键词搜索' : '当前：关键词搜索 · 点击切换到语义搜索';
  }
  if (search) {
    search.placeholder = on ? SEMANTIC_SEARCH_PLACEHOLDER : KEYWORD_SEARCH_PLACEHOLDER;
    search.setAttribute('aria-label', on ? '语义搜索资源' : '搜索产出');
  }
  updateSemanticStatus();
}

/** 取消队列中的防抖请求，并让在途响应的 token 失效；语义状态回到 idle */
function clearSemanticState(): void {
  if (semanticDebounceTimer !== undefined) {
    window.clearTimeout(semanticDebounceTimer);
    semanticDebounceTimer = undefined;
  }
  state.semantic.seq += 1;
  state.semantic.status = 'idle';
  state.semantic.query = '';
  state.semantic.order = [];
  state.semantic.byPath = {};
  state.semantic.message = undefined;
  state.semantic.total = undefined;
  state.semantic.skipped = undefined;
  state.semanticRev += 1;
}

/** 语义模式输入变化：旧结果立即失效，有词时 350ms 后发起请求 */
function scheduleSemanticSearch(): void {
  if (semanticDebounceTimer !== undefined) {
    window.clearTimeout(semanticDebounceTimer);
    semanticDebounceTimer = undefined;
  }
  const query = state.search.trim();
  const seq = state.semantic.seq + 1;
  state.semantic.seq = seq;
  state.semantic.query = query;
  state.semantic.order = [];
  state.semantic.byPath = {};
  state.semantic.message = undefined;
  state.semantic.total = undefined;
  state.semantic.skipped = undefined;
  state.semanticRev += 1;
  if (!query) {
    state.semantic.status = 'idle';
    return;
  }
  const search = getApi()?.semanticSearch;
  if (typeof search !== 'function') {
    state.semantic.status = 'error';
    state.semantic.message = '当前版本不支持语义搜索';
    return;
  }
  state.semantic.status = 'loading';
  const projectId = state.project;
  semanticDebounceTimer = window.setTimeout(() => {
    semanticDebounceTimer = undefined;
    void runSemanticSearch(projectId, query, seq);
  }, SEMANTIC_DEBOUNCE_MS);
}

async function runSemanticSearch(projectId: string, query: string, seq: number): Promise<void> {
  const stillCurrent = (): boolean =>
    state.semanticMode
    && state.project === projectId
    && state.semantic.seq === seq
    && state.search.trim() === query;
  if (!stillCurrent()) return;
  const search = getApi()?.semanticSearch;
  if (typeof search !== 'function') {
    state.semantic.status = 'error';
    state.semantic.message = '当前版本不支持语义搜索';
    state.semantic.order = [];
    state.semantic.byPath = {};
    state.semantic.total = undefined;
    state.semantic.skipped = undefined;
    state.semanticRev += 1;
    renderMasonry();
    return;
  }
  try {
    const res = await search({ projectId, query, limit: 80 });
    // 旧响应（token / 项目 / 查询词已变）直接丢弃
    if (!stillCurrent()) return;
    if (!res || res.ok === false) {
      state.semantic.status = 'error';
      state.semantic.message = (res && res.message) || '语义搜索失败';
      state.semantic.order = [];
      state.semantic.byPath = {};
      state.semantic.total = undefined;
      state.semantic.skipped = undefined;
    } else {
      const results = Array.isArray(res.results) ? res.results.filter((r) => !!r && typeof r.path === 'string') : [];
      const byPath: Record<string, SemanticSearchHit> = {};
      for (const hit of results) {
        if (!byPath[hit.path]) byPath[hit.path] = hit;
      }
      state.semantic.status = 'done';
      state.semantic.query = query;
      state.semantic.order = results.map((r) => r.path);
      state.semantic.byPath = byPath;
      state.semantic.total = typeof res.total === 'number' && Number.isFinite(res.total) ? res.total : results.length;
      const rawSkipped = res.skipped;
      state.semantic.skipped = rawSkipped ? {
        stale: Math.max(0, Number(rawSkipped.stale) || 0),
        missing: Math.max(0, Number(rawSkipped.missing) || 0),
        kindFiltered: Math.max(0, Number(rawSkipped.kindFiltered) || 0),
      } : undefined;
      state.semantic.message = undefined;
    }
  } catch {
    if (!stillCurrent()) return;
    state.semantic.status = 'error';
    state.semantic.message = '语义搜索失败';
    state.semantic.order = [];
    state.semantic.byPath = {};
    state.semantic.total = undefined;
    state.semantic.skipped = undefined;
  }
  state.semanticRev += 1;
  renderMasonry();
}

function toggleSemanticMode(): void {
  const searchEl = document.getElementById('mediaSearch') as HTMLInputElement | null;
  state.page = 0;
  if (state.semanticMode) {
    // 语义 → 关键词：清空语义状态，按当前输入词恢复原关键词过滤
    state.semanticMode = false;
    if (state.sortMode === 'relevance') {
      state.sortMode = 'newest';
      lsSet('lrc.sortMode', 'newest');
    }
    clearSemanticState();
    updateSortButtonUI();
    updateSemanticToggleUI();
    renderMasonry();
    return;
  }
  // 关键词 → 语义
  state.semanticMode = true;
  if (state.sortMode === 'newest') {
    state.sortMode = 'relevance';
    lsSet('lrc.sortMode', 'relevance');
  }
  updateSortButtonUI();
  updateSemanticToggleUI();
  const pid = state.project;
  const query = state.search;
  if (currentFolderPath(pid) !== '') {
    // 先回到全项目根目录（selectFolder 会清空搜索词与语义状态），完成后再恢复搜索词并发起语义请求
    void (async () => {
      await selectFolder(pid, '', '根目录');
      if (!state.semanticMode || state.project !== pid) return;
      state.search = query;
      if (searchEl) searchEl.value = query;
      state.page = 0;
      scheduleSemanticSearch();
      renderMasonry();
    })();
  } else {
    scheduleSemanticSearch();
    renderMasonry();
  }
}

/* ============================================================
 * 共享工作集：选中同步 + 收藏集
 * ============================================================ */

let workspaceSelectionTimer: number | undefined;
let workspaceSelectionPending: {
  projectId: string;
  paths: string[];
  resolvers: Array<() => void>;
} | null = null;

/** 立即把最新选择快照发给主进程；失败静默，只负责兑现等待中的 Promise */
function flushWorkspaceSelectionSync(): Promise<void> {
  if (workspaceSelectionTimer !== undefined) {
    window.clearTimeout(workspaceSelectionTimer);
    workspaceSelectionTimer = undefined;
  }
  const pending = workspaceSelectionPending;
  workspaceSelectionPending = null;
  if (!pending) return Promise.resolve();
  const done = (): void => { pending.resolvers.forEach((resolve) => resolve()); };
  const setSelection = getApi()?.workspaceSetSelection;
  if (typeof setSelection !== 'function') {
    done();
    return Promise.resolve();
  }
  try {
    const req = setSelection({ projectId: pending.projectId, paths: pending.paths });
    return Promise.resolve(req)
      .catch(() => undefined)
      .then(() => { done(); });
  } catch {
    done();
    return Promise.resolve();
  }
}

/** 选中变化后 80ms 防抖同步（合并多次变更，只发最后一次快照）；返回的 Promise 在发送完成后兑现 */
function scheduleWorkspaceSelectionSync(): Promise<void> {
  const api = getApi();
  if (!api || typeof api.workspaceSetSelection !== 'function') return Promise.resolve();
  if (workspaceSelectionTimer !== undefined) window.clearTimeout(workspaceSelectionTimer);
  if (!workspaceSelectionPending) workspaceSelectionPending = { projectId: state.project, paths: [], resolvers: [] };
  const pending = workspaceSelectionPending;
  pending.projectId = state.project;
  pending.paths = Array.from(state.selectedFiles);
  const promise = new Promise<void>((resolve) => { pending.resolvers.push(resolve); });
  workspaceSelectionTimer = window.setTimeout(() => {
    workspaceSelectionTimer = undefined;
    void flushWorkspaceSelectionSync();
  }, 80);
  return promise;
}

function normalizeCollectionList(input: unknown): CollectionSummary[] {
  if (!Array.isArray(input)) return [];
  const out: CollectionSummary[] = [];
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') continue;
    const c = raw as Partial<CollectionSummary>;
    if (typeof c.id !== 'string' || !c.id || typeof c.name !== 'string') continue;
    const paths = Array.isArray(c.paths) ? c.paths.filter((p): p is string => typeof p === 'string') : [];
    const hasRule = c.kind === 'rule' && !!c.rule && typeof c.rule === 'object';
    out.push({
      id: c.id,
      name: c.name,
      count: typeof c.count === 'number' && Number.isFinite(c.count) ? c.count : paths.length,
      createdAt: typeof c.createdAt === 'string' ? c.createdAt : '',
      updatedAt: typeof c.updatedAt === 'string' ? c.updatedAt : '',
      kind: hasRule ? 'rule' : 'static',
      ...(hasRule ? { rule: {
        projectId: typeof c.rule?.projectId === 'string' ? c.rule.projectId : '',
        keywords: typeof c.rule?.keywords === 'string' ? c.rule.keywords : '',
        tags: Array.isArray(c.rule?.tags) ? c.rule.tags.filter((t): t is string => typeof t === 'string') : [],
        tagMatch: c.rule?.tagMatch === 'any' ? 'any' : 'all',
        kind: typeof c.rule?.kind === 'string' ? c.rule.kind : '',
        sinceDays: typeof c.rule?.sinceDays === 'number' ? c.rule.sinceDays : 0,
      } } : {}),
      paths,
    });
  }
  return out;
}

function renderCollections(): void {
  const list = document.getElementById('collectionsList');
  if (!list) return;
  if (state.collections.length === 0) {
    list.innerHTML = '<div class="wf-empty collection-empty">勾选资源后可「存为收藏集」，或点「新建规则」按条件实时筛选</div>';
    return;
  }
  list.innerHTML = state.collections.map((c) => {
    const on = c.id === state.activeCollectionId;
    const count = typeof c.count === 'number' ? c.count : (c.paths?.length ?? 0);
    const isRule = c.kind === 'rule';
    return `<div class="collection-item${on ? ' on' : ''}" data-collection-id="${esc(c.id)}">
      <button class="collection-pick${on ? ' on' : ''}" type="button" aria-pressed="${on}" title="${esc(c.name)} · ${isRule ? '规则收藏集（实时求值）' : `${count} 项`}">
        <span class="collection-name">${esc(c.name)}</span>
        <span class="collection-count">${isRule ? '规则' : `${count} 项`}</span>
      </button>
      <button class="collection-del" type="button" title="删除收藏集" aria-label="删除收藏集 ${esc(c.name)}">×</button>
    </div>`;
  }).join('');
}

async function loadCollections(): Promise<void> {
  const listFn = getApi()?.collectionsList;
  if (typeof listFn !== 'function') {
    state.collections = [];
    state.collectionsLoaded = true;
    renderCollections();
    return;
  }
  try {
    const res = await listFn();
    if (res && res.ok && Array.isArray(res.collections)) {
      state.collections = normalizeCollectionList(res.collections);
    }
  } catch {
    /* 读取失败时保留现有列表（启动时为空），不打扰用户 */
  }
  state.collectionsLoaded = true;
  const active = state.activeCollectionId;
  const activeRec = active ? state.collections.find((c) => c.id === active) : undefined;
  if (active && !activeRec) {
    state.activeCollectionId = null;
    clearRuleCollectionState();
    state.page = 0;
    renderCollections();
    renderMasonry();
    return;
  }
  renderCollections();
  if (activeRec && activeRec.kind === 'rule') {
    // 规则收藏集内容随文件变化：每次刷新列表后实时重新求值
    void resolveRuleCollection(activeRec.id);
    return;
  }
  // 列表刷新后收藏集内容可能变化：激活中时重算一次当前可见列表
  if (state.activeCollectionId) renderMasonry();
}

function toggleCollection(id: string): void {
  const rec = state.collections.find((c) => c.id === id);
  if (!rec) return;
  const turningOn = state.activeCollectionId !== id;
  state.activeCollectionId = turningOn ? id : null;
  state.page = 0;
  clearRuleCollectionState();
  renderCollections();
  if (turningOn && rec.kind === 'rule') {
    void resolveRuleCollection(id);
    renderMasonry();
    return;
  }
  renderMasonry();
}

function clearRuleCollectionState(): void {
  state.ruleCollectionItems = [];
  state.ruleCollectionId = null;
  state.ruleCollectionLoading = false;
  state.ruleCollectionError = '';
  state.ruleCollectionTruncated = false;
  state.ruleCollectionScanned = 0;
  state.ruleCollectionRev += 1;
}

let ruleResolveSeq = 0;

/** 智能收藏集：实时求值并存入可渲染的规则结果列表。 */
async function resolveRuleCollection(id: string): Promise<void> {
  const api = getApi();
  const resolveFn = api?.collectionResolve;
  if (typeof resolveFn !== 'function') {
    state.ruleCollectionError = '当前版本不支持智能收藏集';
    state.ruleCollectionLoading = false;
    state.ruleCollectionRev += 1;
    renderMasonry();
    return;
  }
  const seq = ++ruleResolveSeq;
  state.ruleCollectionId = null;
  state.ruleCollectionItems = [];
  state.ruleCollectionLoading = true;
  state.ruleCollectionError = '';
  state.ruleCollectionTruncated = false;
  state.ruleCollectionScanned = 0;
  state.ruleCollectionRev += 1;
  renderMasonry();
  try {
    const res = await resolveFn(id);
    if (seq !== ruleResolveSeq || state.activeCollectionId !== id) return;
    if (!res || !res.ok) {
      state.ruleCollectionError = (res && res.message) || '规则求值失败';
    } else {
      const items: MediaFile[] = [];
      for (const raw of res.items || []) {
        if (!raw || typeof raw.path !== 'string' || !raw.path) continue;
        items.push({
          name: raw.name || raw.path,
          path: raw.path,
          url: raw.url || '',
          kind: (raw.kind || 'file') as MediaFile['kind'],
          size: Number(raw.size) || 0,
          mtime: Date.parse(raw.mtime) || 0,
        });
      }
      state.ruleCollectionItems = items;
      state.ruleCollectionId = id;
      state.ruleCollectionTruncated = !!res.truncated;
      state.ruleCollectionScanned = Number(res.scanned) || 0;
    }
  } catch {
    if (seq === ruleResolveSeq && state.activeCollectionId === id) state.ruleCollectionError = '规则求值失败';
  } finally {
    if (seq === ruleResolveSeq && state.activeCollectionId === id) {
      state.ruleCollectionLoading = false;
      state.ruleCollectionRev += 1;
      renderMasonry();
    }
  }
}

function openCollectionModal(): void {
  if (state.selectedFiles.size === 0) {
    toast('先在资源区勾选要加入收藏集的资源');
    return;
  }
  const modal = document.getElementById('collectionModal');
  if (!modal) return;
  closeRelayMenu();
  modal.hidden = false;
  const input = document.getElementById('collectionNameInput') as HTMLInputElement | null;
  if (input) {
    input.value = '';
    input.focus();
  }
}

function closeCollectionModal(): void {
  const modal = document.getElementById('collectionModal');
  if (modal) modal.hidden = true;
}

function openRuleCollectionModal(): void {
  const modal = document.getElementById('ruleCollectionModal');
  if (!modal) return;
  closeRelayMenu();
  const sel = document.getElementById('ruleProjectSelect') as HTMLSelectElement | null;
  if (sel) {
    const visible = state.projectConfig.custom.filter((e) => !e.hidden && e.resourceDir.trim());
    const current = visible.find((e) => e.id === state.project);
    const opts: Array<{ value: string; label: string }> = [];
    if (current) opts.push({ value: current.id, label: `当前项目 · ${current.shortName}` });
    opts.push({ value: '', label: '所有可见项目' });
    for (const e of visible) {
      if (e.id !== current?.id) opts.push({ value: e.id, label: `${e.shortName}${e.name ? ` · ${e.name}` : ''}` });
    }
    sel.innerHTML = opts.map((o) => `<option value="${esc(o.value)}">${esc(o.label)}</option>`).join('');
    sel.value = current ? current.id : '';
  }
  const setVal = (id: string, value: string): void => {
    const el = document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null;
    if (el) el.value = value;
  };
  setVal('ruleNameInput', '');
  setVal('ruleKeywordsInput', '');
  setVal('ruleTagsInput', '');
  setVal('ruleTagMatchSelect', 'all');
  setVal('ruleKindSelect', '');
  setVal('ruleSinceSelect', '0');
  modal.hidden = false;
  (document.getElementById('ruleNameInput') as HTMLInputElement | null)?.focus();
}

function closeRuleCollectionModal(): void {
  const modal = document.getElementById('ruleCollectionModal');
  if (modal) modal.hidden = true;
}

async function saveRuleCollectionFromModal(): Promise<void> {
  if (state.collectionSaving) return;
  const val = (id: string): string => {
    const el = document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null;
    return (el?.value ?? '').trim();
  };
  const name = val('ruleNameInput');
  if (!name) {
    toast('请输入收藏集名称');
    (document.getElementById('ruleNameInput') as HTMLInputElement | null)?.focus();
    return;
  }
  const createFn = getApi()?.collectionCreateRule;
  if (typeof createFn !== 'function') {
    toast('当前版本不支持智能收藏集');
    return;
  }
  const rule: CollectionRule = {
    projectId: val('ruleProjectSelect'),
    keywords: val('ruleKeywordsInput'),
    tags: val('ruleTagsInput').split(/[,，]/).map((t) => t.trim()).filter(Boolean),
    tagMatch: val('ruleTagMatchSelect') === 'any' ? 'any' : 'all',
    kind: val('ruleKindSelect'),
    sinceDays: Number(val('ruleSinceSelect')) || 0,
  };
  state.collectionSaving = true;
  const btn = document.getElementById('ruleCollectionSaveBtn') as HTMLButtonElement | null;
  if (btn) btn.disabled = true;
  try {
    const res = await createFn(name, rule);
    if (!res || !res.ok) {
      toast((res && res.message) || '保存规则收藏集失败');
      return;
    }
    if (Array.isArray(res.collections)) {
      state.collections = normalizeCollectionList(res.collections);
    } else if (res.collection) {
      state.collections = normalizeCollectionList([...state.collections, res.collection]);
    } else {
      await loadCollections();
    }
    state.collectionsLoaded = true;
    renderCollections();
    closeRuleCollectionModal();
    toast(`已保存规则收藏集「${res.collection?.name || name}」`);
  } catch {
    toast('保存规则收藏集失败');
  } finally {
    state.collectionSaving = false;
    if (btn) btn.disabled = false;
  }
}

async function saveCollectionFromModal(): Promise<void> {
  if (state.collectionSaving) return;
  const input = document.getElementById('collectionNameInput') as HTMLInputElement | null;
  const name = (input?.value ?? '').trim();
  if (!name) {
    toast('请输入收藏集名称');
    input?.focus();
    return;
  }
  if (state.selectedFiles.size === 0) {
    toast('先在资源区勾选要加入收藏集的资源');
    return;
  }
  const createFn = getApi()?.collectionCreate;
  if (typeof createFn !== 'function') {
    toast('当前版本不支持收藏集');
    return;
  }
  state.collectionSaving = true;
  const btn = document.getElementById('collectionSaveBtn') as HTMLButtonElement | null;
  if (btn) btn.disabled = true;
  try {
    // 先把当前选择同步给主进程，再创建收藏集，避免主进程拿到旧选择
    await scheduleWorkspaceSelectionSync();
    const res = await createFn(name);
    if (!res || !res.ok) {
      toast((res && res.message) || '保存收藏集失败');
      input?.focus();
      return;
    }
    const created = res.collection;
    if (Array.isArray(res.collections)) {
      state.collections = normalizeCollectionList(res.collections);
    } else if (created) {
      state.collections = [...state.collections.filter((c) => c.id !== created.id), created];
    } else {
      await loadCollections();
    }
    state.collectionsLoaded = true;
    renderCollections();
    closeCollectionModal();
    toast(`已保存收藏集「${created?.name || name}」`);
    renderMasonry();
  } catch {
    toast('保存收藏集失败');
  } finally {
    state.collectionSaving = false;
    if (btn) btn.disabled = false;
  }
}

async function deleteCollection(id: string): Promise<void> {
  const target = state.collections.find((c) => c.id === id);
  if (!target) return;
  const deleteFn = getApi()?.collectionDelete;
  if (typeof deleteFn !== 'function') {
    toast('当前版本不支持收藏集');
    return;
  }
  try {
    const res = await deleteFn(id);
    if (!res || !res.ok) {
      toast((res && res.message) || '删除收藏集失败');
      return;
    }
    if (Array.isArray(res.collections)) {
      state.collections = normalizeCollectionList(res.collections);
    } else {
      state.collections = state.collections.filter((c) => c.id !== id);
    }
    if (state.activeCollectionId && !state.collections.some((c) => c.id === state.activeCollectionId)) {
      state.activeCollectionId = null;
      clearRuleCollectionState();
      state.page = 0;
    }
    renderCollections();
    renderMasonry();
    if (res.trashId) {
      const trashId = res.trashId;
      toastWithUndo(`已移入回收站：${target.name}`, () => { void undoTrash(trashId); });
    } else {
      toast(`已删除收藏集「${target.name}」`);
    }
  } catch {
    toast('删除收藏集失败');
  }
}

/** 撤销一次删除（主进程从回收站快照恢复），按类型刷新界面。 */
async function undoTrash(id: string): Promise<void> {
  const api = getApi();
  if (!api || typeof api.trashUndo !== 'function') {
    toast('当前版本不支持撤销');
    return;
  }
  try {
    const res = await api.trashUndo(id);
    if (!res || !res.ok) {
      toast((res && res.message) || '撤销失败');
      return;
    }
    if (res.kind === 'project') {
      if (res.config) applyProjectConfig(res.config, true);
      else await loadProjectConfig();
      renderFolderHead();
      void openProjectAssets(state.project, true);
    } else if (res.kind === 'collection') {
      if (Array.isArray(res.collections)) state.collections = normalizeCollectionList(res.collections);
      state.collectionsLoaded = true;
      renderCollections();
      if (state.activeCollectionId) renderMasonry();
    } else if (res.kind === 'relay-tool') {
      if (Array.isArray(res.tools)) state.relayTools = sanitizeRelayTools(res.tools);
      updateRelayToolsListDom();
    } else if (res.kind === 'tag-def') {
      applyTagDefs(res.defs);
      if (res.defs === undefined) await fetchTagDefs(true);
      if (isTagDefsModalOpen()) renderTagDefsList();
      await refreshEmbedTags(state.project);
      await maybeRetagAfterDefChange('已恢复标签，正在重新打标…', '已恢复标签定义，索引后生效');
    }
    toast(res.message || '已撤销');
    refreshSafetyIfVisible();
  } catch {
    toast('撤销失败');
  }
}

async function purgeTrashEntry(id: string): Promise<void> {
  const fn = getApi()?.safetyPurge;
  if (typeof fn !== 'function') { toast('当前版本不支持回收站管理'); return; }
  try {
    const res = await fn(id);
    if (res && Array.isArray(res.trash) && state.safetyData) {
      state.safetyData = { ...state.safetyData, trash: res.trash, backups: Array.isArray(res.backups) ? res.backups : state.safetyData.backups };
    }
    toast((res && res.message) || (res && res.ok ? '已永久清除' : '清除失败'));
    if (state.showProjectSettings && state.settingsTab === 'safety') void loadSafetyData();
  } catch { toast('清除失败'); }
}

async function clearSafetyTrash(): Promise<void> {
  const fn = getApi()?.safetyClearTrash;
  if (typeof fn !== 'function') { toast('当前版本不支持回收站管理'); return; }
  try {
    const res = await fn();
    if (res && Array.isArray(res.trash) && state.safetyData) {
      state.safetyData = { ...state.safetyData, trash: res.trash, backups: Array.isArray(res.backups) ? res.backups : state.safetyData.backups };
    }
    toast((res && res.message) || (res && res.ok ? '已清空回收站' : '清空失败'));
    if (state.showProjectSettings && state.settingsTab === 'safety') void loadSafetyData();
  } catch { toast('清空失败'); }
}

async function restoreBackupVersion(kind: string, name: string): Promise<void> {
  const fn = getApi()?.safetyRestoreBackup;
  if (typeof fn !== 'function') { toast('当前版本不支持备份回滚'); return; }
  try {
    const res = await fn({ kind, name });
    if (!res || !res.ok) {
      toast((res && res.message) || '回滚失败');
      return;
    }
    if (kind === 'project-config') {
      if (res.config) applyProjectConfig(res.config, true);
      renderFolderHead();
      void openProjectAssets(state.project, true);
      if (state.project) void refreshEmbedTags(state.project);
    } else if (kind === 'collections') {
      if (Array.isArray(res.collections)) state.collections = normalizeCollectionList(res.collections);
      state.collectionsLoaded = true;
      if (state.activeCollectionId && !state.collections.some((c) => c.id === state.activeCollectionId)) {
        state.activeCollectionId = null;
        clearRuleCollectionState();
        state.page = 0;
      }
      renderCollections();
      renderMasonry();
    } else if (kind === 'relay-tools') {
      if (Array.isArray(res.tools)) state.relayTools = sanitizeRelayTools(res.tools);
      updateRelayToolsListDom();
    } else if (kind === 'tag-defs') {
      if (res.defs) applyTagDefs(res.defs);
      if (isTagDefsModalOpen()) renderTagDefsList();
      await refreshEmbedTags(state.project);
      await maybeRetagAfterDefChange('已回滚标签定义，正在重新打标…', '已回滚标签定义，索引后生效');
    }
    toast(res.message || '已回滚到备份版本');
    if (state.showProjectSettings && state.settingsTab === 'safety') void loadSafetyData();
  } catch {
    toast('回滚失败');
  }
}

/* ============================================================
 * 接力动作：工具配置 + 自定义菜单 + 复制清单
 * ============================================================ */

function sanitizeRelayTools(input: unknown): RelayTool[] {
  if (!Array.isArray(input)) return [];
  const out: RelayTool[] = [];
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') continue;
    const t = raw as Partial<RelayTool>;
    if (typeof t.id !== 'string' || !t.id || typeof t.name !== 'string' || typeof t.exe !== 'string') continue;
    out.push({
      id: t.id,
      name: t.name,
      exe: t.exe,
      args: Array.isArray(t.args) ? t.args.filter((a): a is string => typeof a === 'string') : undefined,
    });
  }
  return out;
}

function updateRelayToolsListDom(): void {
  const list = document.getElementById('relayToolList');
  if (list) list.innerHTML = relayToolListHtml();
  const count = document.getElementById('relayToolsCount');
  if (count) count.textContent = `${state.relayTools.length} 个`;
  // 菜单若正开着，工具配置变化后需重开才能看到新列表；直接关闭避免点到旧项
  closeRelayMenu();
}

async function loadRelayTools(): Promise<void> {
  const getConfig = getApi()?.relayGetConfig;
  if (typeof getConfig !== 'function') {
    state.relayTools = [];
    return;
  }
  try {
    const res = await getConfig();
    if (res && res.ok && Array.isArray(res.tools)) {
      state.relayTools = sanitizeRelayTools(res.tools);
    }
  } catch {
    /* 容错：读取失败按未配置工具处理 */
  }
  // 只原地刷新工具列表 DOM，不整栏重绘，避免冲掉用户正在填写的其它设置
  const list = document.getElementById('relayToolList');
  if (list) {
    list.innerHTML = relayToolListHtml();
    const count = document.getElementById('relayToolsCount');
    if (count) count.textContent = `${state.relayTools.length} 个`;
  }
}

function newRelayToolId(): string {
  let id = '';
  do {
    id = `tool-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5).padEnd(3, '0')}`;
  } while (state.relayTools.some((t) => t.id === id));
  return id;
}

async function addRelayToolFromForm(): Promise<void> {
  const nameEl = document.getElementById('relayToolName') as HTMLInputElement | null;
  const exeEl = document.getElementById('relayToolExe') as HTMLInputElement | null;
  const name = (nameEl?.value ?? '').trim();
  const exe = (exeEl?.value ?? '').trim();
  if (!name) {
    toast('请填写工具名称');
    nameEl?.focus();
    return;
  }
  if (!exe) {
    toast('请填写可执行文件路径');
    exeEl?.focus();
    return;
  }
  const saveConfig = getApi()?.relaySaveConfig;
  if (typeof saveConfig !== 'function') {
    toast('当前版本不支持配置接力工具');
    return;
  }
  const next = [...state.relayTools, { id: newRelayToolId(), name, exe }];
  try {
    const res = await saveConfig({ tools: next });
    if (!res || !res.ok) {
      toast((res && res.message) || '添加工具失败');
      return;
    }
    state.relayTools = Array.isArray(res.tools) ? sanitizeRelayTools(res.tools) : next;
    updateRelayToolsListDom();
    if (nameEl) nameEl.value = '';
    if (exeEl) exeEl.value = '';
    toast('已添加工具');
  } catch {
    toast('添加工具失败');
  }
}

async function deleteRelayTool(id: string): Promise<void> {
  const target = state.relayTools.find((t) => t.id === id);
  if (!target) return;
  const saveConfig = getApi()?.relaySaveConfig;
  if (typeof saveConfig !== 'function') {
    toast('当前版本不支持配置接力工具');
    return;
  }
  const next = state.relayTools.filter((t) => t.id !== id);
  try {
    const res = await saveConfig({ tools: next });
    if (!res || !res.ok) {
      toast((res && res.message) || '删除工具失败');
      return;
    }
    state.relayTools = Array.isArray(res.tools) ? sanitizeRelayTools(res.tools) : next;
    updateRelayToolsListDom();
    if (Array.isArray(res.trashIds) && res.trashIds.length > 0) {
      const trashId = res.trashIds[res.trashIds.length - 1];
      toastWithUndo(`已移入回收站：${target.name}`, () => { void undoTrash(trashId); });
    } else {
      toast(`已删除工具：${target.name}`);
    }
  } catch {
    toast('删除工具失败');
  }
}

let relayMenuPaths: string[] = [];

function relayMenuHtml(count: number): string {
  const toolItems = state.relayTools.map((t) => `<button class="menu-item" type="button" role="menuitem" data-relay-action="tool" data-relay-tool-id="${esc(t.id)}"><span>用 ${esc(t.name)} 打开</span></button>`).join('');
  return `
    <div class="relay-menu-head">接力 · ${count} 项</div>
    <button class="menu-item" type="button" role="menuitem" data-relay-action="open-default"><span>用系统默认应用打开</span></button>
    <button class="menu-item" type="button" role="menuitem" data-relay-action="reveal"><span>在资源管理器中显示</span></button>
    ${toolItems ? `<div class="relay-menu-sep" role="separator"></div>${toolItems}` : ''}
    <div class="relay-menu-sep" role="separator"></div>
    <button class="menu-item" type="button" role="menuitem" data-relay-action="copy-paths"><span>复制绝对路径</span></button>
    <button class="menu-item" type="button" role="menuitem" data-relay-action="copy-rel-paths"><span>复制相对路径</span></button>
    <button class="menu-item" type="button" role="menuitem" data-relay-action="copy-md"><span>复制为 AI 清单（Markdown）</span></button>
    <button class="menu-item" type="button" role="menuitem" data-relay-action="copy-json"><span>复制为 JSON 清单</span></button>`;
}

/** 以视口坐标打开接力菜单（用于按钮锚点与右键）；超出视口时自动收回边界内 */
function openRelayMenu(paths: string[], x: number, y: number): void {
  const menu = document.getElementById('relayMenu');
  if (!menu) return;
  const unique = Array.from(new Set(paths.filter((p) => typeof p === 'string' && p.length > 0)));
  if (unique.length === 0) {
    toast('请先选择要接力的资源');
    return;
  }
  relayMenuPaths = unique;
  closeAppMenu();
  closeOptionMenus();
  menu.innerHTML = relayMenuHtml(unique.length);
  menu.style.left = '0px';
  menu.style.top = '0px';
  menu.hidden = false;
  const rect = menu.getBoundingClientRect();
  const margin = 6;
  const maxLeft = Math.max(margin, window.innerWidth - rect.width - margin);
  const maxTop = Math.max(margin, window.innerHeight - rect.height - margin);
  const left = Math.min(Math.max(margin, x), maxLeft);
  const top = Math.min(Math.max(margin, y), maxTop);
  menu.style.left = `${Math.round(left)}px`;
  menu.style.top = `${Math.round(top)}px`;
}

function closeRelayMenu(): void {
  const menu = document.getElementById('relayMenu');
  if (menu) menu.hidden = true;
  relayMenuPaths = [];
}

/** 当前选中且仍可见的合法文件（接力按钮与右键菜单共用） */
function selectedRelayFiles(): MediaFile[] {
  return visibleMediaFiles().filter((f) => state.selectedFiles.has(f.path));
}

/** 右键卡片：若该卡在选中集合内则接力全部有效选中项，否则只接力该卡（不改变当前选择） */
function relayPathsForCard(cardPath: string): string[] {
  const selected = selectedRelayFiles();
  if (selected.some((f) => f.path === cardPath)) return selected.map((f) => f.path);
  return cardPath ? [cardPath] : [];
}

function relayProjectRoot(): string {
  return state.assetsCache[state.project]?.root || displayRootPath(state.project) || '';
}

function relayRelativePath(filePath: string, root: string): string {
  let rel = filePath;
  const normRoot = root.replace(/[\\/]+$/, '');
  if (normRoot && filePath.length > normRoot.length && filePath.slice(0, normRoot.length).toLowerCase() === normRoot.toLowerCase()) {
    const next = filePath.charAt(normRoot.length);
    if (next === '\\' || next === '/') rel = filePath.slice(normRoot.length);
  } else if (normRoot && filePath.length === normRoot.length && filePath.toLowerCase() === normRoot.toLowerCase()) {
    rel = '';
  }
  return rel.replace(/^[\\/]+/, '');
}

interface RelayItemInfo {
  file?: MediaFile;
  name: string;
  relativePath: string;
  tags: string[];
}

function relayItemInfo(path: string): RelayItemInfo {
  const file = findMediaByPath(path);
  const root = relayProjectRoot();
  const name = file?.name || path.split(/[\\/]/).pop() || path;
  const tags = (file ? tagsForPath(state.project, file.path) : []).map((t) => (t.startsWith('#') ? t : `#${t}`));
  return { file, name, relativePath: relayRelativePath(file?.path || path, root), tags };
}

function buildRelayMarkdown(paths: string[]): string {
  const projectTitle = getAssetDef(state.project)?.title || state.project || '当前项目';
  const lines: string[] = [`# ${projectTitle} · 素材清单（${paths.length} 项）`];
  for (const p of paths) {
    const info = relayItemInfo(p);
    const file = info.file;
    const kind = file?.kind ?? '';
    const sizeText = file && file.size ? `, ${formatSize(file.size)}` : '';
    const tagsText = info.tags.length ? ` — ${info.tags.join(' ')}` : '';
    lines.push(`- ${info.relativePath} — ${kind}${sizeText}${tagsText}`);
  }
  return `${lines.join('\n')}\n`;
}

function buildRelayJson(paths: string[]): string {
  const projectId = state.project;
  const projectName = getAssetDef(state.project)?.title || '';
  const items = paths.map((p) => {
    const info = relayItemInfo(p);
    const file = info.file;
    return {
      projectId,
      projectName,
      name: info.name,
      relativePath: info.relativePath,
      path: p,
      kind: file?.kind ?? '',
      size: file?.size ?? 0,
      mtime: file?.mtime,
      tags: info.tags,
    };
  });
  return JSON.stringify(items, null, 2);
}

async function copyRelayText(text: string, okMessage: string): Promise<void> {
  const copyText = getApi()?.copyText;
  if (typeof copyText !== 'function') {
    toast('当前版本不支持复制');
    return;
  }
  try {
    const ok = await copyText(text);
    toast(ok ? okMessage : '复制失败');
  } catch {
    toast('复制失败');
  }
}

async function relayOpenDefaultAction(paths: string[]): Promise<void> {
  const api = getApi();
  const openDefault = api?.relayOpenDefault;
  if (typeof openDefault === 'function') {
    try {
      const res = await openDefault(paths);
      if (!res || !res.ok) toast((res && res.message) || '打开失败');
    } catch {
      toast('打开失败');
    }
    return;
  }
  // 旧版回退：逐条走已有的 openAssetPath
  const openPath = api?.openAssetPath;
  if (typeof openPath !== 'function') {
    toast('当前版本不支持接力打开');
    return;
  }
  for (const p of paths) {
    try {
      const res = await openPath(p);
      if (!res || !res.ok) toast((res && res.message) || '打开失败');
    } catch {
      toast('打开失败');
    }
  }
}

async function relayRevealAction(paths: string[]): Promise<void> {
  const reveal = getApi()?.relayReveal;
  if (typeof reveal !== 'function') {
    toast('当前版本不支持在资源管理器中显示');
    return;
  }
  try {
    const res = await reveal(paths);
    if (!res || !res.ok) toast((res && res.message) || '无法在资源管理器中显示');
  } catch {
    toast('无法在资源管理器中显示');
  }
}

async function relayOpenWithAction(toolId: string, paths: string[]): Promise<void> {
  const tool = state.relayTools.find((t) => t.id === toolId);
  const openWith = getApi()?.relayOpenWith;
  if (typeof openWith !== 'function') {
    toast('当前版本不支持用外部工具打开');
    return;
  }
  try {
    const res = await openWith(toolId, paths);
    if (!res || !res.ok) toast((res && res.message) || `无法用「${tool?.name || '所选工具'}」打开`);
  } catch {
    toast('接力打开失败');
  }
}

function runRelayAction(action: string, toolId: string, paths: string[]): void {
  closeRelayMenu();
  if (!action || paths.length === 0) return;
  if (action === 'open-default') {
    void relayOpenDefaultAction(paths);
  } else if (action === 'reveal') {
    void relayRevealAction(paths);
  } else if (action === 'tool') {
    if (toolId) void relayOpenWithAction(toolId, paths);
  } else if (action === 'copy-paths') {
    void copyRelayText(paths.join('\n'), `已复制 ${paths.length} 条绝对路径`);
  } else if (action === 'copy-rel-paths') {
    const root = relayProjectRoot();
    const text = paths.map((p) => relayRelativePath(findMediaByPath(p)?.path || p, root)).join('\n');
    void copyRelayText(text, `已复制 ${paths.length} 条相对路径`);
  } else if (action === 'copy-md') {
    void copyRelayText(buildRelayMarkdown(paths), `已复制 AI 清单（${paths.length} 项）`);
  } else if (action === 'copy-json') {
    void copyRelayText(buildRelayJson(paths), `已复制 JSON 清单（${paths.length} 项）`);
  }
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
    void refreshEmbedWatchStatus();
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
    if (res?.trashId) {
      const trashId = res.trashId;
      toastWithUndo(`已移入回收站：${label}`, () => { void undoTrash(trashId); });
    } else {
      toast(res?.message || `已删除标签定义：${label}`);
    }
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
    void refreshEmbedWatchStatus();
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

/** 后端返回的 mtime 是本地时间字符串（YYYY-MM-DD HH:mm:ss），语义命中可能直接给毫秒数字；两种都兼容。 */
function toMs(n: number | string): number {
  let v: number;
  if (typeof n === 'string') {
    const s = n.trim();
    if (!s) return 0;
    const direct = Number(s);
    if (Number.isFinite(direct)) {
      v = direct;
    } else {
      let parsed = Date.parse(s);
      if (!Number.isFinite(parsed)) parsed = Date.parse(s.replace(' ', 'T'));
      if (!Number.isFinite(parsed)) return 0;
      v = parsed;
    }
  } else {
    v = n;
  }
  if (!Number.isFinite(v) || v <= 0) return 0;
  return v < 1e12 ? v * 1000 : v;
}

function formatFolderTime(ms: number): string {
  const t = toMs(ms);
  if (!t) return '';
  const d = new Date(t);
  const pad = (x: number): string => String(x).padStart(2, '0');
  // 2026-12-24 用户要求：文件夹日期只显示「月.日-两位年份」（如 06.13-26），不再显示时间。
  return `${pad(d.getMonth() + 1)}.${pad(d.getDate())}-${String(d.getFullYear()).slice(-2)}`;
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
  const direct = state.currentFiles.find((f) => f.path === path);
  if (direct) return direct;
  if (state.activeCollectionId && state.ruleCollectionId === state.activeCollectionId) {
    const ruled = state.ruleCollectionItems.find((f) => f.path === path);
    if (ruled) return ruled;
  }
  // 语义结果可能来自尚未加载的子文件夹：从命中项构造 MediaFile，保证预览/接力仍可用。
  const hit = state.semanticMode ? state.semantic.byPath[path] : undefined;
  if (hit) {
    return { name: hit.name, path: hit.path, url: hit.url || '', kind: hit.kind, size: hit.size, mtime: Date.parse(hit.mtime) || 0 };
  }
  return undefined;
}

function currentFolderPath(pid: string): string {
  return state.currentFolder[pid] ?? '';
}

function folderChildrenKey(pid: string, folderPath: string): string {
  return `${pid}\n${folderPath.replace(/[\\/]+$/, '').toLowerCase()}`;
}

/** selected 是否就是 folderPath 或位于其更深层（Windows 路径大小写不敏感）。 */
function folderOnSelectedBranch(folderPath: string, selected: string): boolean {
  const f = folderPath.replace(/[\\/]+$/, '').toLowerCase();
  const s = selected.replace(/[\\/]+$/, '').toLowerCase();
  if (!f || !s) return false;
  return s === f || s.startsWith(`${f}\\`) || s.startsWith(`${f}/`);
}

const MEDIA_TIME_LIMITS: Record<string, number> = {
  '今天': 24 * 60 * 60 * 1000,
  '3天内': 3 * 24 * 60 * 60 * 1000,
  '1周内': 7 * 24 * 60 * 60 * 1000,
  '1月内': 30 * 24 * 60 * 60 * 1000,
};
let favoritesRev = 0;

/* 筛选结果按输入状态记忆化：一次重绘里 renderMasonry / updateSelectionUI / updateOptionsBar
 * 会多次取可见列表，命中去重后只做一次 O(n) 过滤。 */
interface VisibleMediaCache {
  source: MediaFile[];
  project: string;
  search: string;
  timeFilter: string | null;
  mediaTag: string | null;
  favoritesRev: number;
  tagsRef: EmbedTagsResult | undefined;
  bucket: number;
  /** 当前是否处于「语义模式且有关键词」：语义结果由独立 revision 驱动缓存失效 */
  semanticActive: boolean;
  semanticRev: number;
  collectionId: string | null;
  collectionRef: CollectionSummary | undefined;
  ruleRev: number;
  sortMode: SortMode;
  list: MediaFile[];
}
let visibleMediaCache: VisibleMediaCache | null = null;
const lowerNameCache = new WeakMap<MediaFile, { name: string; path: string }>();

function visibleMediaFiles(): MediaFile[] {
  const q = state.search.trim().toLowerCase();
  const now = Date.now();
  const tf = state.timeFilter;
  const mt = state.mediaTagSelected;
  const tagsRef = state.embedTagsCache[state.project];
  // 时间筛选是相对当前时刻的；用 5 秒桶保证跨边界时会刷新，其余情况零成本命中。
  const bucket = tf && tf !== '收藏' ? Math.floor(now / 5000) : 0;
  const semanticActive = state.semanticMode && q !== '';
  const collectionId = state.activeCollectionId;
  const collection = collectionId ? state.collections.find((c) => c.id === collectionId) : undefined;
  const cached = visibleMediaCache;
  if (
    cached
    && cached.source === state.currentFiles
    && cached.project === state.project
    && cached.search === q
    && cached.timeFilter === tf
    && cached.mediaTag === mt
    && cached.favoritesRev === favoritesRev
    && cached.tagsRef === tagsRef
    && cached.bucket === bucket
    && cached.semanticActive === semanticActive
    && cached.semanticRev === state.semanticRev
    && cached.collectionId === collectionId
    && cached.collectionRef === collection
    && cached.ruleRev === state.ruleCollectionRev
    && cached.sortMode === state.sortMode
  ) return cached.list;
  const passesLocal = (f: MediaFile): boolean => {
    if (q) {
      let lower = lowerNameCache.get(f);
      if (!lower) {
        lower = { name: f.name.toLowerCase(), path: f.path.toLowerCase() };
        lowerNameCache.set(f, lower);
      }
      if (!(lower.name.includes(q) || lower.path.includes(q))) return false;
    }
    if (tf) {
      if (tf === '收藏') {
        if (!state.favorites.has(f.path)) return false;
      } else {
        const lim = MEDIA_TIME_LIMITS[tf] ?? 0;
        const t = toMs(f.mtime);
        if (!(lim > 0) || !t || now - t > lim) return false;
      }
    }
    if (mt && !tagsForPath(state.project, f.path).includes(mt)) return false;
    return true;
  };
  let list: MediaFile[];
  if (semanticActive) {
    // 语义模式：按分数顺序把 semantic.order 映射为可渲染的 MediaFile（结果可跨子目录，不限于当前已加载文件）；
    // 忽略关键词文本 / 时间 / 标签筛选
    if (state.semantic.status !== 'done') {
      list = [];
    } else {
      const loadedByPath = new Map<string, MediaFile>();
      for (const f of state.currentFiles) loadedByPath.set(f.path, f);
      const hits: MediaFile[] = [];
      const seen = new Set<string>();
      for (const path of state.semantic.order) {
        if (seen.has(path)) continue;
        seen.add(path);
        const hit = state.semantic.byPath[path];
        if (!hit) continue;
        const loaded = loadedByPath.get(path);
        hits.push(loaded ?? {
          name: hit.name,
          path: hit.path,
          url: hit.url || '',
          kind: hit.kind,
          size: hit.size,
          mtime: Date.parse(hit.mtime) || 0,
        });
      }
      if (collectionId !== null) {
        // 语义结果与收藏集同时激活：收藏集作为额外过滤
        const allowed = new Set(collection?.kind === 'rule'
          ? state.ruleCollectionItems.map((f) => f.path)
          : (collection?.paths ?? []));
        list = hits.filter((f) => allowed.has(f.path));
      } else {
        list = hits;
      }
    }
  } else {
    if (collectionId !== null && collection?.kind === 'rule') {
      // 智能收藏集：用后端实时求值的结果直接渲染（可跨子目录，不要求已加载到 currentFiles）
      list = state.ruleCollectionItems.filter(passesLocal);
    } else {
      list = state.currentFiles.filter((f) => isMediaKind(f) && passesLocal(f));
    }
    if (collectionId !== null && collection?.kind !== 'rule') {
      // 收藏集不属于当前项目时 paths 自然对不上，返回 0 条
      const allowed = new Set(collection?.paths ?? []);
      list = list.filter((f) => allowed.has(f.path));
    }
  }
  list = sortMediaList(list, effectiveSortMode());
  visibleMediaCache = {
    source: state.currentFiles,
    project: state.project,
    search: q,
    timeFilter: tf,
    mediaTag: mt,
    favoritesRev,
    tagsRef,
    bucket,
    semanticActive,
    semanticRev: state.semanticRev,
    collectionId,
    collectionRef: collection,
    ruleRev: state.ruleCollectionRev,
    sortMode: state.sortMode,
    list,
  };
  return list;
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
  parts.push(`<button class="folder${selected === '' ? ' sel' : ''}" type="button" title="根目录" data-folder="" data-folder-name="根目录">${ICON_FOLDER}<span class="fname">根目录</span><span class="fnum">${rootCount} 项</span></button>`);
  // 目录树：根目录的直属子文件夹常驻；选中分支上的各级子文件夹按需展开（缓存自后端 listFolderContents）。
  const renderBranch = (folders: AssetFolder[], depth: number): void => {
    for (const f of folders) {
      const indent = depth > 0 ? ` style="padding-left:${6 + depth * 14}px"` : '';
      parts.push(`<button class="folder${selected === f.path ? ' sel' : ''}" type="button" title="${esc(f.path)}" data-folder="${esc(f.path)}" data-folder-name="${esc(f.name)}" data-depth="${depth}"${indent}>${ICON_FOLDER}<span class="fname">${esc(f.name)}</span><span class="fnum">${esc(formatFolderTime(f.mtime))}</span></button>`);
      if (folderOnSelectedBranch(f.path, selected)) {
        const children = state.folderChildren[folderChildrenKey(pid, f.path)];
        if (Array.isArray(children) && children.length > 0) renderBranch(children, depth + 1);
      }
    }
  };
  renderBranch(assets.folders ?? [], 0);
  if (assets.message) parts.push(`<div class="wf-empty">${esc(assets.message)}</div>`);
  el.innerHTML = parts.join('');
}

async function fetchProjectAssets(pid: string, force = false): Promise<ProjectAssets | undefined> {
  const emptyState: ProjectAssets = {
    projectId: pid,
    root: '',
    exists: false,
    folders: [],
    files: [],
    message: pid ? '尚未配置资源目录 · 请在右侧「项目概览」中填写' : '还没有项目 · 点左侧栏底部的 ＋ 新建',
  };
  if (!pid) {
    // 已清空所有项目：不展示任何示例或旧项目资源，只给出空状态
    state.assetsCache[''] = emptyState;
    return emptyState;
  }
  const api = getApi();
  if (!api || typeof api.listProjectAssets !== 'function') {
    const fallback: ProjectAssets = { ...emptyState, message: '未连接主进程' };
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
        // 不再有任何内置项目的合成示例：没有可用的本机资源目录时只给空状态
        const backendMessage = data && typeof data.message === 'string' ? data.message.trim() : '';
        resolved = {
          projectId: pid,
          root: data && typeof data.root === 'string' ? data.root : '',
          exists: false,
          folders: [],
          files: [],
          message: backendMessage || emptyState.message,
        };
      }
    } catch {
      resolved = { projectId: pid, root: '', exists: false, folders: [], files: [], message: '读取项目资源失败' };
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
    if (state.project === pid) { renderMasonry(); }
    return;
  }
  if (folderPath === '') {
    state.filesLoading = false;
    state.filesMessage = '';
    state.currentFiles = (assets.files ?? []).filter(isMediaKind);
    if (state.project === pid) { renderMasonry(); }
    return;
  }
  state.filesLoading = true;
  state.filesMessage = '';
  state.currentFiles = [];
  if (state.project === pid) { renderMasonry(); }
  const api = getApi();
  let files: MediaFile[] = [];
  let folders: AssetFolder[] | null = null;
  if (api && typeof api.listFolderContents === 'function') {
    try {
      const res = await api.listFolderContents(pid, folderPath);
      files = Array.isArray(res?.files) ? res.files : [];
      folders = Array.isArray(res?.folders) ? res.folders : [];
    } catch {
      state.filesMessage = '读取文件夹失败';
    }
  } else if (api && typeof api.listFolderAssets === 'function') {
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
  if (folders !== null) state.folderChildren[folderChildrenKey(pid, folderPath)] = folders;
  state.currentFiles = (files ?? []).filter(isMediaKind);
  if (state.project === pid) renderFolders();
  renderMasonry();
}

async function openProjectAssets(pid: string, force = false, token?: number): Promise<void> {
  const data = await fetchProjectAssets(pid, force);
  if (state.project !== pid) return;
  if (token !== undefined && token !== projectLoadToken) return;
  if (!state.editingPath) renderFolderHead();
  const cur = currentFolderPath(pid);
  if (cur !== '' && data && !(data.folders ?? []).some((f) => f.path === cur || folderOnSelectedBranch(f.path, cur))) {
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
  closeRelayMenu();
  void scheduleWorkspaceSelectionSync();
  state.lastClickedSelectableIndex = -1;
  state.search = '';
  state.page = 0;
  const search = document.getElementById('mediaSearch') as HTMLInputElement | null;
  if (search) search.value = '';
  clearSemanticState();
  renderFolders();
  await loadCurrentFolderFiles(pid);
}

/* 设计 / 3D / 通用素材：懒加载缩略图；PSD/PSB/AI/EPS 始终优先使用本地生成的原比例缩略图（悬停放大另由「放大」开关控制） */
interface AssetThumbData {
  dataUrl: string;
  width?: number;
  height?: number;
}
const assetThumbCache = new Map<string, AssetThumbData | null>();
const assetThumbPending = new Map<string, number>();
const assetThumbQueue: Array<{ path: string; artwork: boolean; gen: number }> = [];
let assetThumbActive = 0;
let assetThumbGeneration = 0;
const ASSET_THUMB_CONCURRENCY = 3;
const ARTWORK_PREVIEW_EXTS = new Set(['PSD', 'PSB', 'AI', 'EPS']);
// data URL 长期驻留内存可观；只保留最近用到的 160 张（含失败占位），旧的按 LRU 淘汰。
const ASSET_THUMB_CACHE_MAX = 160;

function isArtworkPreviewFile(nameOrPath: string): boolean {
  const m = /\.([a-z0-9]+)$/i.exec(nameOrPath);
  return !!m && ARTWORK_PREVIEW_EXTS.has(m[1].toUpperCase());
}

function rememberAssetThumb(path: string, value: AssetThumbData | null): void {
  if (assetThumbCache.has(path)) assetThumbCache.delete(path);
  assetThumbCache.set(path, value);
  while (assetThumbCache.size > ASSET_THUMB_CACHE_MAX) {
    const oldest = assetThumbCache.keys().next().value;
    if (oldest === undefined) break;
    assetThumbCache.delete(oldest);
  }
}

function applyAssetThumb(path: string, thumb: AssetThumbData): void {
  rememberAssetThumb(path, thumb);
  document.querySelectorAll<HTMLElement>('.asset-card').forEach((card) => {
    if (card.dataset.path !== path) return;
    const img = card.querySelector<HTMLImageElement>('.asset-thumb-img');
    const wrap = card.querySelector<HTMLElement>('.asset-thumb');
    if (!img) return;
    img.src = thumb.dataUrl;
    img.hidden = false;
    wrap?.classList.add('has-thumb');
    if (card.dataset.artPreview === '1' && wrap) {
      // 原比例缩略图：素材卡不再是固定的 4:3 盒，而是按预览图宽高比收缩/展开（和普通图片卡一致）。
      const ratioText = (width: number | undefined, height: number | undefined): string => {
        const w = Number(width) || 0, h = Number(height) || 0;
        return w > 0 && h > 0 ? `${w} / ${h}` : '';
      };
      let ratio = ratioText(thumb.width, thumb.height);
      if (!ratio) {
        const apply = (): void => {
          const loaded = ratioText(img.naturalWidth, img.naturalHeight);
          if (loaded) wrap.style.aspectRatio = loaded;
        };
        if (img.complete) apply();
        else img.addEventListener('load', apply, { once: true });
      } else {
        wrap.style.aspectRatio = ratio;
      }
      wrap.classList.add('natural-ratio');
    }
  });
}

async function pumpAssetThumbQueue(): Promise<void> {
  if (assetThumbActive >= ASSET_THUMB_CONCURRENCY) return;
  while (assetThumbActive < ASSET_THUMB_CONCURRENCY && assetThumbQueue.length > 0) {
    const task = assetThumbQueue.shift() as { path: string; artwork: boolean; gen: number };
    if (task.gen !== assetThumbGeneration) continue;
    if (assetThumbCache.has(task.path)) {
      if (assetThumbPending.get(task.path) === task.gen) assetThumbPending.delete(task.path);
      continue;
    }
    if (assetThumbPending.get(task.path) !== task.gen) continue;
    assetThumbActive += 1;
    void (async () => {
      try {
        const api = getApi();
        const res = api && typeof api.getAssetThumbnail === 'function'
          ? await api.getAssetThumbnail(task.path, task.artwork ? { artworkPreview: true } : undefined)
          : null;
        if (task.gen !== assetThumbGeneration) return;
        const dataUrl = res && res.ok && typeof res.dataUrl === 'string' && res.dataUrl.startsWith('data:image/') ? res.dataUrl : '';
        if (dataUrl) applyAssetThumb(task.path, { dataUrl, width: res?.width, height: res?.height });
        else rememberAssetThumb(task.path, null);
      } catch {
        if (task.gen === assetThumbGeneration) rememberAssetThumb(task.path, null);
      } finally {
        if (assetThumbPending.get(task.path) === task.gen) assetThumbPending.delete(task.path);
        assetThumbActive -= 1;
        void pumpAssetThumbQueue();
      }
    })();
  }
}

function requestAssetThumb(path: string, artwork = false): void {
  if (!path || assetThumbCache.has(path) || assetThumbPending.has(path)) return;
  const api = getApi();
  if (!api || typeof api.getAssetThumbnail !== 'function') {
    rememberAssetThumb(path, null);
    return;
  }
  const gen = assetThumbGeneration;
  assetThumbPending.set(path, gen);
  assetThumbQueue.push({ path, artwork, gen });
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
  requestAssetThumb(path, card.dataset.artPreview === '1');
}

function assetCardHtml(file: MediaFile): string {
  const meta = formatSize(file.size);
  const fav = state.favorites.has(file.path);
  const selected = state.selectedFiles.has(file.path);
  const favLabel = fav ? '取消收藏' : '收藏';
  const ext = fileExt(file.name) || 'FILE';
  const artPreview = file.kind === 'design' && isArtworkPreviewFile(file.name);
  const textDoc = file.kind === 'file' && isTextDocName(file.name);
  return `
    <article class="card asset-card asset-${esc(file.kind)}${selected ? ' sel' : ''}${artPreview ? ' art-preview-card' : ''}" data-path="${esc(file.path)}" data-file="${esc(file.name)}" data-kind="${esc(file.kind)}" data-thumb-path="${esc(file.path)}" data-ext="${esc(ext)}" data-bytes="${Number(file.size) || 0}"${artPreview ? ' data-art-preview="1"' : ''}${textDoc ? ' data-text-doc="1"' : ''} draggable="true" title="${textDoc ? '点击在左侧页签中打开并编辑；右上角按钮用系统应用打开' : '双击用系统默认应用打开'}">
      <div class="thumb asset-thumb">
        <div class="asset-fallback" aria-hidden="true">
          <span class="asset-ext">${esc(ext)}</span>
          <span class="asset-cat">${esc(textDoc ? '文本文档' : assetKindLabel(file.kind))}</span>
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
      <article class="card${selected ? ' sel' : ''}" data-path="${esc(file.path)}" data-file="${esc(file.name)}" data-kind="image" data-bytes="${Number(file.size) || 0}" draggable="true">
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
      <article class="card${selected ? ' sel' : ''}" data-path="${esc(file.path)}" data-file="${esc(file.name)}" data-kind="video" data-bytes="${Number(file.size) || 0}" draggable="true">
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
    <article class="card audio-card${selected ? ' sel' : ''}" data-path="${esc(file.path)}" data-file="${esc(file.name)}" data-kind="audio" data-bytes="${Number(file.size) || 0}" draggable="true">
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
  updateSemanticStatus();
  masonryImgObserver?.disconnect();
  masonryImgObserver = null;
  clearHoverTimer();
  clearLongPress();
  closeVideoHoverZoom();
  hoverCard = null;
  pauseAllInlineMedia();
  const assets = state.assetsCache[state.project];
  if (!assets) {
    masonry.innerHTML = '<div class="wf-empty" style="column-span:all">正在加载…</div>';
    updateSelectionStatus([]);
    return;
  }
  if (!assets.exists) {
    masonry.innerHTML = `<div class="wf-empty" style="column-span:all">${esc(assets.message || '未找到输出目录')}</div>`;
    updateSelectionStatus([]);
    return;
  }
  if (state.filesLoading) {
    masonry.innerHTML = '<div class="wf-empty" style="column-span:all">正在读取…</div>';
    updateSelectionStatus([]);
    return;
  }
  if (state.filesMessage) {
    masonry.innerHTML = `<div class="wf-empty" style="column-span:all">${esc(state.filesMessage)}</div>`;
    updateSelectionStatus([]);
    return;
  }
  const visible = visibleMediaFiles();
  if (visible.length === 0) {
    let emptyText = '此文件夹暂无支持展示的资源';
    const semanticOn = state.semanticMode && state.search.trim() !== '';
    if (semanticOn) {
      if (state.semantic.status === 'loading') {
        emptyText = '语义搜索中… 首次会加载本地模型，请稍候';
      } else if (state.semantic.status === 'error') {
        emptyText = state.semantic.message || '语义搜索失败';
      } else if (state.semantic.status === 'done') {
        emptyText = state.activeCollectionId ? '该收藏集在当前项目没有资源' : '没有找到与描述相符的资源，换个说法试试';
      } else {
        emptyText = '输入画面、声音或风格的描述，开始语义搜索';
      }
    } else if (state.activeCollectionId) {
      const activeCol = state.collections.find((c) => c.id === state.activeCollectionId);
      if (activeCol?.kind === 'rule') {
        if (state.ruleCollectionLoading) emptyText = '正在按规则实时筛选…';
        else if (state.ruleCollectionError) emptyText = state.ruleCollectionError;
        else if (state.ruleCollectionTruncated) emptyText = '没有符合规则当前条件的资源（已达到扫描上限，结果可能不完整）';
        else emptyText = '没有符合规则当前条件的资源';
      } else {
        emptyText = '该收藏集在当前项目没有资源';
      }
    }
    masonry.innerHTML = `<div class="wf-empty" style="column-span:all">${esc(emptyText)}</div>`;
    updateSelectionStatus(visible);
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
  masonry.innerHTML = pageItems.map(mediaCardHtml).join('') + pager;
  bindLazyImages(masonry);
  // 新卡片已按当前选中态生成，只需刷新状态栏，不必再遍历卡片或重算可见列表。
  updateSelectionStatus(visible);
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

function updateSelectionStatus(visible: MediaFile[]): void {
  const valid = new Set(visible.map((f) => f.path));
  const n = Array.from(state.selectedFiles).filter((path) => valid.has(path)).length;
  const statusSel = document.getElementById('statusSel');
  if (statusSel) statusSel.textContent = `${state.gridColumns} 列 · ${visible.length} 项 · 已选 ${n} 项`;
  // 接力按钮：没有当前可见的有效选中项时禁用
  const relayBtn = document.getElementById('relayBtn') as HTMLButtonElement | null;
  if (relayBtn) relayBtn.disabled = n === 0;
  scheduleViewStateSync(visible);
}

let viewSyncTimer: number | undefined;
let pendingViewVisible: MediaFile[] | null = null;

/** 把当前界面视图（项目/文件夹/搜索/筛选/收藏集/可见项前 40 条）防抖同步给主进程，供 MCP get_view 读取。 */
function scheduleViewStateSync(visible: MediaFile[]): void {
  pendingViewVisible = visible;
  if (viewSyncTimer !== undefined) return;
  viewSyncTimer = window.setTimeout(() => {
    viewSyncTimer = undefined;
    const list = pendingViewVisible;
    pendingViewVisible = null;
    if (list) void pushViewState(list);
  }, 150);
}

async function pushViewState(list: MediaFile[]): Promise<void> {
  const fn = getApi()?.setViewState;
  if (typeof fn !== 'function') return;
  const cfg = getProjectConfigEntry(state.project);
  const resource = state.customResources.find((r) => r.id === state.project);
  const col = state.activeCollectionId ? state.collections.find((c) => c.id === state.activeCollectionId) : undefined;
  const payload: Record<string, unknown> = {
    projectId: state.project,
    projectName: cfg?.shortName || cfg?.name || resource?.name || '',
    folder: state.project ? currentFolderPath(state.project) : '',
    search: state.search.trim(),
    searchMode: state.semanticMode ? 'semantic' : 'keyword',
    timeFilter: state.timeFilter,
    tagFilter: state.mediaTagSelected,
    sortMode: effectiveSortMode(),
    activeCollection: col ? {
      id: col.id, name: col.name, kind: col.kind === 'rule' ? 'rule' : 'static',
      ...(col.rule ? { rule: col.rule } : {}),
    } : null,
    visibleCount: list.length,
    items: list.slice(0, 40).map((f) => ({ name: f.name, path: f.path, kind: f.kind })),
    semantic: state.semanticMode && state.semantic.status !== 'idle'
      ? {
          status: state.semantic.status,
          query: state.semantic.query || state.search.trim(),
          ...(state.semantic.skipped ? { skipped: state.semantic.skipped } : {}),
        }
      : null,
  };
  try {
    await fn(payload);
  } catch {
    /* 视图同步失败不影响界面功能 */
  }
}

function updateSelectionUI(): void {
  const visible = visibleMediaFiles();
  updateSelectionStatus(visible);
  document.querySelectorAll<HTMLElement>('#masonry .card').forEach((card) => {
    const path = card.dataset.path ?? '';
    card.classList.toggle('sel', state.selectedFiles.has(path));
  });
  // 任何来源的选择变化（点选 / 快捷键 / 长按 / 拖拽）最终都会走到这里，统一同步共享工作集
  void scheduleWorkspaceSelectionSync();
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
let videoHoverCard: HTMLElement | null = null;
let videoHoverPath = '';
let videoHoverErrorNotified = '';
let zoomIdleTimer: number | undefined;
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
  closeVideoHoverZoom();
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
  closeVideoHoverZoom();
  overlayImg.src = img.currentSrc || img.src;
  overlayImg.alt = img.alt || '';
  zoomCard = null;
  zoomHoverAnchor = null;
  zoomPath = '';
  document.body.classList.add('zoom-open');
}

function closeZoom(): void {
  document.body.classList.remove('zoom-open');
  const overlayImg = document.getElementById('zoomImg') as HTMLImageElement | null;
  if (overlayImg) {
    // 收起时释放隐藏 <img> 对放大图的引用/解码缓存；下次放大时重新赋 src。
    overlayImg.removeAttribute('src');
    overlayImg.alt = '';
  }
  zoomCard = null;
  zoomHoverAnchor = null;
  zoomPath = '';
}

/** MP4/MKV 悬停放大：非阻塞全窗浮层静音循环播放，移出/Esc/点击/无操作超时即暂停并释放解码器。 */
function closeVideoHoverZoom(): void {
  document.body.classList.remove('video-zoom-open');
  const player = document.getElementById('videoHoverPlayer') as HTMLVideoElement | null;
  if (player) {
    try { player.pause(); } catch { /* ignore */ }
    try { player.currentTime = 0; } catch { /* ignore */ }
    player.removeAttribute('src');
    try { player.load(); } catch { /* ignore */ }
  }
  videoHoverCard = null;
  videoHoverPath = '';
}

/* ============================================================
 * 提示词 / LoRA 缩略图：悬停 0.5 秒后 3 倍弹窗放大，移出收回
 * ============================================================ */

const PANEL_THUMB_POP_SCALE = 3;
const PANEL_THUMB_POP_DELAY_MS = 500;
const PANEL_THUMB_POP_SELECTOR = '.prompt-preview-btn.has-image:not(.is-hidden), .lora-preview-btn.has-image';
let panelThumbPopTimer: number | undefined;
let panelThumbPopPending: HTMLElement | null = null;
let panelThumbPopActive: HTMLElement | null = null;

function clearPanelThumbPopTimer(): void {
  if (panelThumbPopTimer !== undefined) {
    window.clearTimeout(panelThumbPopTimer);
    panelThumbPopTimer = undefined;
  }
}

function hidePanelThumbPop(): void {
  clearPanelThumbPopTimer();
  panelThumbPopPending = null;
  panelThumbPopActive = null;
  const pop = document.getElementById('panelThumbPop');
  if (pop) pop.classList.remove('is-open');
}

function showPanelThumbPop(trigger: HTMLElement): void {
  const pop = document.getElementById('panelThumbPop');
  const popImg = document.getElementById('panelThumbPopImg') as HTMLImageElement | null;
  const thumb = trigger.querySelector<HTMLImageElement>('img');
  if (!pop || !popImg || !thumb) return;
  const rect = trigger.getBoundingClientRect();
  const src = thumb.currentSrc || thumb.getAttribute('src') || '';
  if (!src || rect.width <= 0 || rect.height <= 0) return;
  const width = rect.width * PANEL_THUMB_POP_SCALE;
  const height = rect.height * PANEL_THUMB_POP_SCALE;
  const margin = 8;
  const centerX = rect.left + rect.width / 2;
  const centerY = rect.top + rect.height / 2;
  const maxLeft = Math.max(margin, window.innerWidth - width - margin);
  const maxTop = Math.max(margin, window.innerHeight - height - margin);
  pop.style.width = `${width}px`;
  pop.style.height = `${height}px`;
  pop.style.left = `${Math.min(Math.max(centerX - width / 2, margin), maxLeft)}px`;
  pop.style.top = `${Math.min(Math.max(centerY - height / 2, margin), maxTop)}px`;
  popImg.src = src;
  popImg.alt = thumb.alt ? `${thumb.alt}（放大）` : '缩略图放大预览';
  panelThumbPopActive = trigger;
  pop.classList.add('is-open');
}

function panelThumbPopTrigger(e: MouseEvent): HTMLElement | null {
  const target = e.target instanceof Element ? e.target : null;
  return target ? target.closest<HTMLElement>(PANEL_THUMB_POP_SELECTOR) : null;
}

function handlePanelThumbPopIn(e: MouseEvent): void {
  const trigger = panelThumbPopTrigger(e);
  if (!trigger) return;
  if (e.relatedTarget instanceof Node && trigger.contains(e.relatedTarget)) return;
  if (panelThumbPopActive === trigger) return;
  if (panelThumbPopActive) hidePanelThumbPop();
  if (panelThumbPopPending === trigger && panelThumbPopTimer !== undefined) return;
  clearPanelThumbPopTimer();
  panelThumbPopPending = trigger;
  panelThumbPopTimer = window.setTimeout(() => {
    panelThumbPopTimer = undefined;
    const pending = panelThumbPopPending;
    panelThumbPopPending = null;
    if (!pending || pending !== trigger || !pending.isConnected) return;
    showPanelThumbPop(trigger);
  }, PANEL_THUMB_POP_DELAY_MS);
}

function handlePanelThumbPopOut(e: MouseEvent): void {
  const trigger = panelThumbPopTrigger(e);
  if (!trigger) return;
  if (e.relatedTarget instanceof Node && trigger.contains(e.relatedTarget)) return;
  if (panelThumbPopPending === trigger) {
    panelThumbPopPending = null;
    clearPanelThumbPopTimer();
  }
  if (panelThumbPopActive === trigger) hidePanelThumbPop();
}

function openVideoHoverZoom(card: HTMLElement): boolean {
  const overlay = document.getElementById('videoHoverOverlay');
  const player = document.getElementById('videoHoverPlayer') as HTMLVideoElement | null;
  if (!overlay || !player) return false;
  const inline = card.querySelector<HTMLVideoElement>('video.video-el');
  const src = inline?.currentSrc || inline?.getAttribute('src') || inline?.dataset.lazySrc || '';
  if (!src) return false;
  closeZoom();
  closeVideoPlayer();
  pauseAllInlineMedia();
  clearHoverTimer();
  videoHoverCard = card;
  videoHoverPath = card.dataset.path || '';
  lastActiveCard = card;
  player.muted = true;
  player.defaultMuted = true;
  player.loop = true;
  player.playsInline = true;
  player.src = src;
  try { player.currentTime = 0; } catch { /* metadata not ready yet */ }
  document.body.classList.add('video-zoom-open');
  try {
    const pr = player.play();
    if (pr && typeof pr.catch === 'function') {
      pr.catch(() => {
        if (videoHoverCard === card) {
          if (videoHoverErrorNotified !== src) {
            videoHoverErrorNotified = src;
            toast('该视频无法放大预览（编码或容器不受支持）');
          }
          closeVideoHoverZoom();
        }
      });
    }
  } catch {
    closeVideoHoverZoom();
  }
  return true;
}

function zoomIdleTimeoutMs(): number {
  const raw = Number(lsGet('lrc.zoomIdleMs'));
  return Number.isFinite(raw) && raw >= 200 ? Math.floor(raw) : ZOOM_IDLE_DEFAULT_MS;
}

/** 无操作超时（默认 5 分钟）：收起放大层、释放图片/视频解码与渲染端缩略图 LRU 内存缓存；可见缩略图保留在 DOM，磁盘缓存下次可直接复用。 */
function clearZoomCachesOnIdle(): void {
  closeZoom();
  closeVideoHoverZoom();
  assetThumbGeneration += 1;
  assetThumbQueue.length = 0;
  assetThumbPending.clear();
  assetThumbCache.clear();
  imageAspectCache.clear();
}

function resetZoomIdleTimer(): void {
  if (zoomIdleTimer !== undefined) window.clearTimeout(zoomIdleTimer);
  zoomIdleTimer = window.setTimeout(() => {
    zoomIdleTimer = undefined;
    clearZoomCachesOnIdle();
  }, zoomIdleTimeoutMs());
}

function bindZoomIdleCleanup(): void {
  const onActivity = (): void => resetZoomIdleTimer();
  for (const ev of ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart', 'input']) {
    window.addEventListener(ev, onActivity, { passive: true, capture: true });
  }
  resetZoomIdleTimer();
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
  closeVideoHoverZoom();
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
      if (!cardWithinZoomLimit(card)) return;
      const img = card.querySelector<HTMLImageElement>('.thumb img');
      if (img) openZoom(img);
    } else if (kind === 'design') {
      // 「放大」开关开启后，PSD/PSB/AI/EPS 缩略图复用图片的悬停放大浮层（缩略图本身始终显示）。
      if (state.artworkZoomEnabled !== true || card.dataset.artPreview !== '1') return;
      if (!cardWithinZoomLimit(card)) return;
      const img = card.querySelector<HTMLImageElement>('.asset-thumb-img');
      if (img && !img.hidden && (img.currentSrc || img.getAttribute('src'))) openZoomCard(card);
    } else if (kind === 'audio') {
      startHoverAudio(card);
    } else if (kind === 'video') {
      const ext = fileExt(card.dataset.file || '').toUpperCase();
      if (state.artworkZoomEnabled === true && ARTWORK_ZOOM_VIDEO_EXTS.has(ext) && cardWithinZoomLimit(card)) {
        if (!openVideoHoverZoom(card)) startHoverVideo(card);
      } else {
        // 开关关闭、非 MP4/MKV 或超过大小上限：保持原来的小卡片内悬停播放，不放大。
        startHoverVideo(card);
      }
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
  if (videoHoverCard === card) closeVideoHoverZoom();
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
  favoritesRev += 1;
  saveFavorites();
  updateFavoriteButtons(path);
  if (state.timeFilter === '收藏') {
    renderMasonry();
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


function applyColumnCollapse(): void {
  const ws = document.getElementById('workspace');
  const col3 = document.querySelector<HTMLElement>('.col-filters');
  ws?.classList.toggle('col2-collapsed', state.col2Collapsed);
  ws?.classList.toggle('col3-collapsed', state.col3Collapsed);
  col3?.classList.toggle('collapsed', state.col3Collapsed);
}

async function refreshCurrentAssets(): Promise<void> {
  const pid = state.project;
  delete state.assetsCache[pid];
  projectLoadToken += 1;
  const tk = projectLoadToken;
  await openProjectAssets(pid, true, tk);
  if (state.project !== pid || tk !== projectLoadToken) return;
  if (pid) {
    void refreshEmbedTags(pid);
    void fetchTagDefs();
  }
  const assets = state.assetsCache[pid];
  toast(assets && assets.exists ? '已刷新资源' : (assets?.message || '资源目录不存在'));
}

/* ============================================================
 * 动作：启动自定义项目
 * ============================================================ */

async function openUiAction(): Promise<void> {
  const p = getProjectDef(state.wfProject);
  if (!p) {
    toast('还没有项目，请点击左侧栏底部的 ＋ 新建项目');
    return;
  }
  if (!hasLaunchConfig(p)) {
    toast('尚未配置启动路径或脚本，请在右侧「项目概览」中填写');
    return;
  }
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
}
/* ============================================================
 * Embedding 索引状态
 * ============================================================ */

let embedPillBase: { text: string; cls: string } = { text: '空闲', cls: 'off' };

/** 索引处于 idle/done 但磁盘已有变化时把状态 pill 标成「待更新」；其余情况还原为基础状态。 */
function applyEmbedWatchPill(): void {
  const pill = document.getElementById('embedPill');
  if (!pill) return;
  const w = state.embedWatch;
  const pending = w && w.ok !== false ? Math.max(0, Number(w.pending) || 0) : 0;
  const busy = !!w && (w.workerState === 'running' || w.workerState === 'paused');
  const stale = pending > 0 && !busy && (state.embedState === 'idle' || state.embedState === 'done');
  if (stale) {
    pill.textContent = '待更新';
    pill.className = 'pill warn';
    return;
  }
  pill.textContent = embedPillBase.text;
  pill.className = `pill ${embedPillBase.cls}`;
}

function setEmbedView(kind: EmbedStatus['state'], indexed: number, total: number, message?: string): void {
  const map: Record<EmbedStatus['state'], [string, string]> = {
    idle: ['空闲', 'off'],
    running: ['索引中', 'run'],
    paused: ['已暂停', 'warn'],
    done: ['索引完成', 'run'],
    error: ['异常', 'warn'],
  };
  const [text, cls] = map[kind] ?? ['空闲', 'off'];
  embedPillBase = { text, cls };
  applyEmbedWatchPill();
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
    embedPillBase = { text: '未连接主进程', cls: 'off' };
    applyEmbedWatchPill();
    const sub = document.getElementById('embedSub');
    if (sub) sub.textContent = '未连接主进程';
    const count = document.getElementById('embedCount');
    if (count) count.textContent = '';
    stopEmbedPolling();
    return;
  }
  try {
    const st = await api.embedStatus();
    const prevState = state.embedState;
    state.embedState = st.state;
    state.embedIndexed = Number(st.indexed) || 0;
    state.embedTotal = Number(st.total) || 0;
    if (st.state === 'idle' || st.state === 'done' || st.state === 'error') embedPollUntil = 0;
    setEmbedView(st.state, Number(st.indexed) || 0, Number(st.total) || 0, st.message);
    const sig = `${st.state}:${st.indexed}:${st.total}`;
    const enteredDone = st.state === 'done' && prevState !== 'done';
    if (sig !== lastEmbedSig || enteredDone) {
      lastEmbedSig = sig;
      // 后台索引期间每个文件完成都会让 indexed 变化：只刷新进度控件，不碰标签面板和资源网格。
      if (st.state !== 'running') {
        if (state.project) {
          await refreshEmbedTags(state.project, { silent: st.state === 'paused' });
        }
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
  scheduleEmbedPoll();
}

let lastEmbedSig = '';
const EMBED_POLL_MS = 1500;
let embedTimer: number | undefined;
// 暂停后点「启动」时 worker 可能需要片刻才把进度写回 running；给恢复操作留一段轮询窗口。
let embedPollUntil = 0;

function stopEmbedPolling(): void {
  if (embedTimer !== undefined) {
    window.clearTimeout(embedTimer);
    embedTimer = undefined;
  }
}

/** 只有索引 worker 处于 running 且窗口可见时才轮询；空闲/暂停/完成后自动停表。 */
function scheduleEmbedPoll(): void {
  stopEmbedPolling();
  const active = state.embedState === 'running' || Date.now() < embedPollUntil;
  if (!active || document.visibilityState !== 'visible') return;
  embedTimer = window.setTimeout(() => {
    embedTimer = undefined;
    void refreshEmbedStatus();
  }, EMBED_POLL_MS);
}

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
    if (res.ok) embedPollUntil = kind === 'start' ? Date.now() + 30000 : 0;
    await refreshEmbedStatus();
    if (res.ok) void refreshEmbedWatchStatus();
  } catch {
    toast('索引操作失败');
  }
}

function startEmbedPolling(): void {
  void refreshEmbedStatus();
  void refreshEmbedWatchStatus();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void refreshEmbedStatus();
      void refreshEmbedWatchStatus();
      scheduleRunningPoll();
    } else {
      stopEmbedPolling();
      stopEmbedWatchPolling();
      stopRunningPoll();
    }
  });
}

/* ============================================================
 * 增量索引监测（独立轻量轮询，不干扰索引进度的自适应轮询）
 * ============================================================ */

const EMBED_WATCH_POLL_MS = 3000;
let embedWatchTimer: number | undefined;
let embedWatchInFlight = false;
let embedWatchUnsupported = false;
let embedStatusFromWatchBusy = false;
let modelRuntimeInFlight = false;

/** 刷新 Embedding 卡片里的模型内存调度状态：语义模型是否加载、索引是否占用模型、系统可用内存。 */
async function refreshModelRuntimeStatus(): Promise<void> {
  const el = document.getElementById('embedModelMem');
  if (!el) return;
  const fn = getApi()?.embedRuntimeStatus;
  if (typeof fn !== 'function') {
    el.textContent = '模型内存：状态不可用';
    return;
  }
  if (modelRuntimeInFlight) return;
  modelRuntimeInFlight = true;
  try {
    const st = await fn();
    if (!st || !st.ok) {
      el.textContent = '模型内存：状态不可用';
      return;
    }
    const sem = st.semantic.ready ? '语义模型已加载' : st.semantic.loading ? '语义模型加载中' : '语义模型未加载';
    const idx = st.index.active
      ? (st.index.state === 'paused' ? '索引已暂停（仍占用内存）' : '索引运行中')
      : '索引空闲';
    const gb = (b: number): string => `${(b / 1024 / 1024 / 1024).toFixed(1)} GB`;
    const idleMs = Number(st.semantic.idleTimeoutMs) || 0;
    const idle = idleMs > 0 ? ` · 空闲 ${Math.max(1, Math.round(idleMs / 1000))} 秒后卸载` : '';
    el.textContent = `模型内存：${sem}${idle} · ${idx} · 系统可用 ${gb(st.memory.free)} / ${gb(st.memory.total)}`;
    el.dataset.semantic = st.semantic.ready ? 'ready' : st.semantic.loading ? 'loading' : 'idle';
    el.dataset.index = st.index.active ? 'active' : 'idle';
  } catch {
    el.textContent = '模型内存：状态不可用';
  } finally {
    modelRuntimeInFlight = false;
  }
}

function embedWatchBusyWorker(w: IndexWatchState): boolean {
  return w.workerState === 'running' || w.workerState === 'paused';
}

/** 由 IndexWatchState 生成一行摘要：扫描中 / 待更新 N 项 / 索引已是最新 / 未配置资源目录。 */
function embedWatchSummary(w: IndexWatchState): string {
  const pending = Math.max(0, Number(w.pending) || 0);
  const added = Math.max(0, Number(w.added) || 0);
  const modified = Math.max(0, Number(w.modified) || 0);
  const removed = Math.max(0, Number(w.removed) || 0);
  const roots = Number(w.roots) || 0;
  if (w.scanning) return pending > 0 ? `扫描中… · 待更新 ${pending} 项` : '扫描中…';
  if (w.workerState === 'running') return pending > 0 ? `正在更新索引… 剩余 ${pending} 项` : '正在更新索引…';
  if (w.workerState === 'paused') return pending > 0 ? `已暂停 · 待更新 ${pending} 项` : '索引已暂停';
  if (roots <= 0 && pending <= 0) return '未配置资源目录';
  if (pending > 0) {
    const parts: string[] = [];
    if (added > 0) parts.push(`+${added}`);
    if (modified > 0) parts.push(`~${modified}`);
    if (removed > 0) parts.push(`-${removed}`);
    return `待更新 ${pending} 项${parts.length ? ` · ${parts.join(' ')}` : ''}`;
  }
  if (w.workerState === 'error') return '索引异常';
  return '索引已是最新';
}

/** 把 state.embedWatch / 保存中标志同步到第三栏 Embedding 卡片里的监测控件。 */
function renderEmbedWatch(): void {
  const pendingEl = document.getElementById('embedPending');
  const updateBtn = document.getElementById('embedUpdateBtn') as HTMLButtonElement | null;
  const autoBtn = document.getElementById('embedAutoBtn') as HTMLButtonElement | null;
  const msgEl = document.getElementById('embedWatchMsg');
  if (!pendingEl && !updateBtn && !autoBtn && !msgEl) return;
  const api = getApi();
  const hasApi = !!api && typeof api.embedWatchStatus === 'function';
  const w = state.embedWatch;
  const usable = hasApi && !!w && w.ok !== false;
  const pending = usable && w ? Math.max(0, Number(w.pending) || 0) : 0;
  const busy = usable && w ? embedWatchBusyWorker(w) : false;

  if (pendingEl) {
    if (!hasApi) pendingEl.textContent = '索引监测不可用';
    else if (w && w.ok !== false) pendingEl.textContent = embedWatchSummary(w);
    else pendingEl.textContent = state.embedWatchError || '正在检查索引变化…';
  }

  const showUpdate = usable && pending > 0 && !busy;
  if (updateBtn) {
    updateBtn.hidden = !showUpdate;
    updateBtn.disabled = !showUpdate || state.embedWatchBusy;
  }

  let msg = '';
  if (usable && w) {
    const smsg = typeof w.message === 'string' ? w.message.trim() : '';
    if (w.autoState === 'error') msg = smsg || '自动更新失败';
    else if (smsg) msg = smsg;
    else if (w.autoState === 'waiting') msg = '等待空闲后自动更新…';
  }
  if (state.embedWatchError) msg = state.embedWatchError;

  if (autoBtn) {
    const showAuto = usable;
    const on = showAuto && !!w && !!w.autoIndex;
    autoBtn.hidden = !showAuto;
    autoBtn.disabled = !showAuto || state.embedAutoSaving;
    autoBtn.classList.toggle('on', on);
    autoBtn.setAttribute('aria-checked', on ? 'true' : 'false');
    const label = autoBtn.querySelector<HTMLElement>('.embed-auto-label');
    if (label) label.textContent = `空闲自动更新：${on ? '开' : '关'}`;
    autoBtn.title = on ? '空闲时自动更新索引已开启，点击关闭' : '空闲时自动更新索引已关闭，点击开启';
  }

  if (msgEl) {
    msgEl.hidden = !msg;
    msgEl.textContent = msg;
    msgEl.classList.toggle('is-warn', !!state.embedWatchError || (usable && w?.autoState === 'error'));
  }
}

function stopEmbedWatchPolling(): void {
  if (embedWatchTimer !== undefined) {
    window.clearTimeout(embedWatchTimer);
    embedWatchTimer = undefined;
  }
}

/** 仅窗口可见时每 3s 检查一次索引变化；旧后端没有该 API 时静默停表。 */
function scheduleEmbedWatchPoll(): void {
  stopEmbedWatchPolling();
  if (embedWatchUnsupported || document.visibilityState !== 'visible') return;
  embedWatchTimer = window.setTimeout(() => {
    embedWatchTimer = undefined;
    if (document.visibilityState !== 'visible') return;
    void refreshEmbedWatchStatus();
  }, EMBED_WATCH_POLL_MS);
}

async function refreshEmbedWatchStatus(): Promise<void> {
  const api = getApi();
  if (!api || typeof api.embedWatchStatus !== 'function') {
    embedWatchUnsupported = true;
    stopEmbedWatchPolling();
    state.embedWatch = null;
    state.embedWatchError = '';
    renderEmbedWatch();
    applyEmbedWatchPill();
    void refreshModelRuntimeStatus();
    return;
  }
  embedWatchUnsupported = false;
  if (embedWatchInFlight) return;
  embedWatchInFlight = true;
  try {
    const res = await api.embedWatchStatus();
    if (res && typeof res === 'object' && res.ok !== false) {
      state.embedWatch = res;
      state.embedWatchError = '';
      // 自动/后台索引已启动但本地 embedState 还停在 idle/paused/done：拉一次 embedStatus，
      // 让现有进度条与 1.5s 自适应轮询重新接管。refreshEmbedStatus 不反向调用 watch，避免递归。
      const needSync = (res.workerState === 'running' && state.embedState !== 'running')
        || (res.workerState === 'paused' && state.embedState !== 'paused');
      if (needSync) void kickEmbedStatusFromWatch();
    } else {
      state.embedWatch = null;
      const msg = res && typeof res.message === 'string' ? res.message.trim() : '';
      state.embedWatchError = msg ? (msg.includes('索引监测不可用') ? msg : `索引监测不可用：${msg}`) : '索引监测不可用';
    }
  } catch {
    state.embedWatchError = state.embedWatch ? '索引监测暂时不可用，稍后自动重试' : '索引监测不可用';
  } finally {
    embedWatchInFlight = false;
    renderEmbedWatch();
    applyEmbedWatchPill();
    void refreshModelRuntimeStatus();
    scheduleEmbedWatchPoll();
  }
}

async function kickEmbedStatusFromWatch(): Promise<void> {
  if (embedStatusFromWatchBusy) return;
  embedStatusFromWatchBusy = true;
  try {
    await refreshEmbedStatus();
  } finally {
    embedStatusFromWatchBusy = false;
  }
}

/** 「立即更新」：走现有 embedControl('start') 的增量启动，不绕过原有状态/提示逻辑。 */
async function updateEmbedIndexNow(): Promise<void> {
  if (state.embedWatchBusy) return;
  const w = state.embedWatch;
  if (!w || w.ok === false) return;
  const pending = Math.max(0, Number(w.pending) || 0);
  if (pending <= 0 || embedWatchBusyWorker(w)) return;
  state.embedWatchBusy = true;
  renderEmbedWatch();
  try {
    await embedControl('start');
  } finally {
    state.embedWatchBusy = false;
    renderEmbedWatch();
    void refreshEmbedWatchStatus();
  }
}

async function toggleAutoIndex(): Promise<void> {
  if (state.embedAutoSaving) return;
  const w = state.embedWatch;
  if (!w || w.ok === false) return;
  const api = getApi();
  if (!api || typeof api.saveEmbedSettings !== 'function') {
    toast('当前后端不支持保存空闲自动更新设置');
    return;
  }
  const next = !w.autoIndex;
  state.embedAutoSaving = true;
  renderEmbedWatch();
  let saved = false;
  try {
    const res = await api.saveEmbedSettings({ autoIndexEnabled: next });
    if (!res || res.ok === false) {
      toast((res && res.message) || '保存空闲自动更新设置失败');
      return;
    }
    const effective = res.settings && typeof res.settings.autoIndexEnabled === 'boolean' ? res.settings.autoIndexEnabled : next;
    const cur = state.embedWatch ?? w;
    state.embedWatch = { ...cur, autoIndex: effective };
    state.embedWatchError = '';
    saved = true;
    toast(effective ? '已开启空闲自动更新' : '已关闭空闲自动更新');
  } catch {
    toast('保存空闲自动更新设置失败');
    return;
  } finally {
    state.embedAutoSaving = false;
    renderEmbedWatch();
  }
  if (saved) await refreshEmbedWatchStatus();
}

/* ============================================================
 * 首次使用向导 · 环境体检
 * ============================================================ */

const EMBED_HEALTH_GLYPH: Record<EmbedHealthStatus, string> = { ok: '✓', warn: '!', error: '✕' };
const EMBED_HEALTH_WORD: Record<EmbedHealthStatus, string> = { ok: '正常', warn: '提醒', error: '需处理' };
let embedHealthReturnFocus: HTMLElement | null = null;

function normalizeEmbedHealthStatus(status: unknown): EmbedHealthStatus {
  return status === 'ok' || status === 'warn' || status === 'error' ? status : 'warn';
}

function isEmbedHealthModalOpen(): boolean {
  const modal = document.getElementById('embedHealthModal');
  return !!modal && !modal.hidden;
}

function renderIndexTrustModal(): void {
  const sum = document.getElementById('indexTrustSummary');
  const list = document.getElementById('indexTrustList');
  if (!sum || !list) return;
  if (state.indexTrustLoading && !state.indexTrust) {
    sum.textContent = '正在统计各项目索引…';
    list.innerHTML = '';
    return;
  }
  const data = state.indexTrust;
  if (!data) {
    sum.textContent = '尚未统计';
    list.innerHTML = '';
    return;
  }
  if (data.ok === false) {
    sum.textContent = data.message || '索引可信度统计失败';
    list.innerHTML = '';
    return;
  }
  const projects = Array.isArray(data.projects) ? data.projects : [];
  const totalVectors = projects.reduce((a, p) => a + p.vectors, 0);
  const valid = projects.reduce((a, p) => a + p.validVectors, 0);
  const stale = projects.reduce((a, p) => a + p.staleVectors, 0);
  const missing = projects.reduce((a, p) => a + p.missingVectors, 0);
  const needsAttention = (p: ProjectIndexTrust): boolean => !p.hasIndex || p.indexMode === 'text' || p.staleVectors > 0 || p.missingVectors > 0 || p.invalidVectorLines > 0 || p.tagCoverage < 100;
  const attention = projects.filter(needsAttention).length;
  sum.textContent = projects.length === 0
    ? '还没有配置了资源目录的项目'
    : `共 ${projects.length} 个项目 · 有效向量 ${valid}/${totalVectors} · 过期 ${stale} · 缺失 ${missing}${attention > 0 ? ` · ${attention} 个项目需关注` : ' · 全部可信'}`;
  if (projects.length === 0) {
    list.innerHTML = '<div class="wf-empty">配置项目资源目录并建立索引后，这里会显示每个项目的索引可信度。</div>';
    return;
  }
  list.innerHTML = projects.map((p) => {
    const attentionRow = needsAttention(p);
    const modeClass = p.indexMode === 'multimodal' ? 'is-ok' : p.indexMode === 'text' ? 'is-warn' : 'is-off';
    return `<div class="trust-row${attentionRow ? ' has-issues' : ''}" role="listitem" data-trust-project="${esc(p.projectId)}" data-trust-mode="${esc(p.indexMode)}" data-trust-stale="${p.staleVectors}" data-trust-missing="${p.missingVectors}" data-trust-tag-coverage="${p.tagCoverage}">
      <div class="trust-head"><b>${esc(p.projectName)}</b>${p.hidden ? '<span class="trust-warn">已隐藏</span>' : ''}<span class="trust-mode ${modeClass}">${esc(p.indexModeLabel)}</span>${p.hasIndex ? '' : '<span class="trust-warn">尚未建立索引</span>'}</div>
      <div class="trust-metrics">
        <span>有效向量 <b>${p.validVectors}/${p.vectors}</b></span>
        <span class="${p.staleVectors > 0 ? 'is-warn' : ''}">过期 <b>${p.staleVectors}</b></span>
        <span class="${p.missingVectors > 0 ? 'is-warn' : ''}">缺失 <b>${p.missingVectors}</b></span>
        <span>媒体文件 <b>${p.totalFiles}</b></span>
        <span class="${p.taggedFiles < p.totalFiles ? 'is-warn' : ''}">标签覆盖 <b>${p.tagCoverage}%</b>（${p.taggedFiles}/${p.totalFiles}）</span>
        <span class="${p.vectorCoverage < 100 ? 'is-warn' : ''}">向量覆盖 <b>${p.vectorCoverage}%</b></span>
      </div>
      <div class="trust-foot">最后更新：${p.lastIndexedAt ? esc(formatSafetyTime(p.lastIndexedAt)) : '—'}${p.indexMode === 'text' ? ' · 文本降级向量语义质量较低，建议全模态重建索引' : ''}${p.staleVectors > 0 || p.missingVectors > 0 ? ' · 存在过期/缺失向量，建议立即增量更新或重新索引' : ''}${p.invalidVectorLines > 0 ? ` · ${p.invalidVectorLines} 条无效向量行` : ''}${p.scannedTruncated ? ' · 文件数达到扫描上限，覆盖率可能不完整' : ''}</div>
    </div>`;
  }).join('');
}

async function runIndexTrustCheck(): Promise<void> {
  if (state.indexTrustLoading) return;
  const fn = getApi()?.embedIndexTrust;
  if (typeof fn !== 'function') {
    state.indexTrust = { ok: false, message: '当前版本不支持索引可信度统计', projects: [] };
    renderIndexTrustModal();
    return;
  }
  state.indexTrustLoading = true;
  renderIndexTrustModal();
  try {
    const res = await fn();
    if (res && Array.isArray(res.projects)) state.indexTrust = res;
    else state.indexTrust = { ok: false, message: (res && res.message) || '索引可信度统计失败', projects: [] };
  } catch {
    state.indexTrust = { ok: false, message: '索引可信度统计失败', projects: [] };
  }
  state.indexTrustLoading = false;
  renderIndexTrustModal();
}

function openIndexTrustModal(): void {
  const modal = document.getElementById('indexTrustModal');
  if (!modal) return;
  closeRelayMenu();
  state.indexTrust = null;
  state.indexTrustLoading = false;
  renderIndexTrustModal();
  modal.hidden = false;
  void runIndexTrustCheck();
}

function closeIndexTrustModal(): void {
  const modal = document.getElementById('indexTrustModal');
  const wasOpen = !!modal && !modal.hidden;
  if (modal) modal.hidden = true;
  if (wasOpen) {
    const btn = document.getElementById('indexTrustBtn');
    if (btn) (btn as HTMLElement).focus();
  }
}

function closeEmbedHealthModal(): void {
  const modal = document.getElementById('embedHealthModal');
  if (!modal || modal.hidden) return;
  modal.hidden = true;
  // 让尚未返回的体检结果失效；下次打开会重新跑一遍完整检查。
  state.embedHealthSeq += 1;
  state.embedHealthLoading = false;
  const back = embedHealthReturnFocus;
  embedHealthReturnFocus = null;
  if (back && back.isConnected) back.focus();
}

function openEmbedHealthModal(): void {
  const modal = document.getElementById('embedHealthModal');
  if (!modal) return;
  const active = document.activeElement;
  embedHealthReturnFocus = active instanceof HTMLElement && active !== document.body ? active : null;
  state.embedHealth = null;
  state.embedHealthError = '';
  state.embedHealthLoading = false;
  modal.hidden = false;
  modal.scrollTop = 0;
  renderEmbedHealth();
  document.getElementById('embedHealthClose')?.focus();
  void runEmbedHealthCheck();
}

async function runEmbedHealthCheck(): Promise<void> {
  const api = getApi();
  const seq = ++state.embedHealthSeq;
  state.embedHealth = null;
  state.embedHealthError = '';
  if (!api || typeof api.embedHealthCheck !== 'function') {
    state.embedHealthLoading = false;
    state.embedHealthError = '当前后端不支持环境体检，请重启应用';
    renderEmbedHealth();
    return;
  }
  state.embedHealthLoading = true;
  renderEmbedHealth();
  try {
    const res = await api.embedHealthCheck();
    if (seq !== state.embedHealthSeq) return;
    if (!res || !Array.isArray(res.checks) || res.checks.some((c) => !c || typeof c !== 'object')) {
      state.embedHealth = null;
      state.embedHealthError = '环境体检返回的数据不完整，请重新体检';
    } else {
      state.embedHealth = res;
    }
  } catch (err) {
    if (seq !== state.embedHealthSeq) return;
    state.embedHealth = null;
    const detail = err instanceof Error && err.message ? err.message.trim() : '';
    state.embedHealthError = detail ? `环境体检失败：${detail.slice(0, 240)}` : '环境体检失败，请稍后重试';
  } finally {
    if (seq === state.embedHealthSeq) {
      state.embedHealthLoading = false;
      renderEmbedHealth();
    }
  }
}

function renderEmbedHealth(): void {
  const summaryEl = document.getElementById('embedHealthSummary');
  const listEl = document.getElementById('embedHealthList');
  const rerunBtn = document.getElementById('embedHealthRerun') as HTMLButtonElement | null;
  if (!summaryEl && !listEl && !rerunBtn) return;
  const setSummary = (text: string, tone: 'loading' | 'ok' | 'warn' | 'error'): void => {
    if (!summaryEl) return;
    summaryEl.textContent = text;
    summaryEl.className = `health-summary is-${tone}`;
  };
  if (rerunBtn) {
    rerunBtn.disabled = state.embedHealthLoading;
    rerunBtn.textContent = state.embedHealthLoading ? '正在体检…' : '重新体检';
  }
  if (state.embedHealthLoading) {
    setSummary('正在检查模型、Python 依赖与资源目录…', 'loading');
    if (listEl) listEl.innerHTML = '<div class="health-empty health-loading" role="status">正在检查…</div>';
    return;
  }
  if (state.embedHealthError) {
    setSummary(state.embedHealthError, 'error');
    if (listEl) listEl.innerHTML = '<div class="health-empty">修复后点击「重新体检」再次检查。</div>';
    return;
  }
  const res = state.embedHealth;
  if (!res) {
    setSummary('正在检查模型、Python 依赖与资源目录…', 'loading');
    if (listEl) listEl.innerHTML = '';
    return;
  }
  const checks = res.checks;
  let warnCount = 0;
  let errorCount = 0;
  for (const c of checks) {
    const st = normalizeEmbedHealthStatus(c.status);
    if (st === 'warn') warnCount += 1;
    else if (st === 'error') errorCount += 1;
  }
  let summary = '';
  let tone: 'ok' | 'warn' | 'error' = 'ok';
  if (checks.length === 0) {
    summary = '体检没有返回检查项，请重新体检';
    tone = 'error';
  } else if (errorCount > 0) {
    summary = `还有 ${errorCount} 项需要处理，按下方提示修复后重新体检`;
    tone = 'error';
  } else if (warnCount > 0) {
    // 仅剩提醒时环境仍可用：即使后端整体 ok=false，也按提醒（warn）呈现，而不是红色错误。
    summary = `环境可用，但有 ${warnCount} 项提醒`;
    tone = 'warn';
  } else if (!res.ok) {
    summary = '环境尚未就绪，请按下方提示处理后重新体检';
    tone = 'error';
  } else {
    summary = '环境已就绪，可以开始索引';
    tone = 'ok';
  }
  setSummary(summary, tone);
  if (listEl) {
    listEl.innerHTML = checks.length === 0
      ? '<div class="health-empty">体检没有返回检查项，请重新体检。</div>'
      : checks.map((c) => {
        const status = normalizeEmbedHealthStatus(c.status);
        const id = String(c.id ?? '');
        const label = String(c.label ?? id);
        const message = String(c.message ?? '');
        const hint = typeof c.hint === 'string' ? c.hint.trim() : '';
        return `<div class="health-row status-${status}" data-check-id="${esc(id)}" role="listitem">
          <span class="health-icon" aria-hidden="true">${EMBED_HEALTH_GLYPH[status]}</span>
          <div class="health-main">
            <div class="health-title"><span class="health-label">${esc(label)}</span><span class="health-status-text">${EMBED_HEALTH_WORD[status]}</span></div>
            <div class="health-message">${esc(message)}</div>
            ${hint ? `<div class="health-hint">${esc(hint)}</div>` : ''}
          </div>
        </div>`;
      }).join('');
  }
}

/* ============================================================
 * 事件绑定（全部委托，避免重复监听）
 * ============================================================ */

/** 仅 .txt / .md（大小写不敏感）走左侧文档页签；其它素材保持原打开方式。 */
function isTextDocName(nameOrPath: string): boolean {
  return /\.(txt|md)$/i.test(String(nameOrPath ?? '').trim());
}

function docTabByPath(path: string): DocTab | undefined {
  const key = path.toLowerCase();
  return state.docTabs.find((t) => t.path.toLowerCase() === key);
}

function activeDocTab(): DocTab | undefined {
  return state.activeDocId ? state.docTabs.find((t) => t.id === state.activeDocId) : undefined;
}

function docIsDirty(tab: DocTab): boolean {
  return !tab.loading && !tab.error && tab.content !== tab.savedContent;
}

function docEncodingLabel(encoding: TextFileEncoding): string {
  if (encoding === 'utf-8-bom') return 'UTF-8 BOM';
  if (encoding === 'utf-16le' || encoding === 'utf-16be') return encoding.toUpperCase();
  if (encoding === 'gb18030') return 'GB18030';
  return 'UTF-8';
}

/** 页签条：只在「筛选」右边渲染已打开的文档，不重建筛选面板本身。 */
function renderDocTabs(): void {
  const filterBtn = document.getElementById('filtersTabBtn');
  const noDoc = state.activeDocId === null || !activeDocTab();
  if (filterBtn) {
    filterBtn.classList.toggle('active', noDoc);
    filterBtn.setAttribute('aria-selected', String(noDoc));
  }
  const wrap = document.getElementById('docTabs');
  if (!wrap) return;
  wrap.innerHTML = state.docTabs.map((t) => {
    const active = t.id === state.activeDocId;
    const dirty = docIsDirty(t);
    return `<div class="doc-tab${active ? ' active' : ''}${dirty ? ' dirty' : ''}" role="presentation" data-doc-id="${esc(t.id)}">
      <button class="doc-tab-main" type="button" role="tab" aria-selected="${active}" data-action="doc-tab-open" data-doc-id="${esc(t.id)}" title="${esc(t.name)}${dirty ? '（未保存）' : ''}">${esc(t.name)}</button>
      <button class="doc-tab-close" type="button" data-action="doc-tab-close" data-doc-id="${esc(t.id)}" title="关闭 ${esc(t.name)}" aria-label="关闭 ${esc(t.name)}">×</button>
    </div>`;
  }).join('');
  // 页签多到超出 240px 栏宽时，让当前激活的页签保持在可见区域（只做横向滚动）。
  if (state.activeDocId) {
    const activeEl = wrap.querySelector<HTMLElement>('.doc-tab.active');
    if (activeEl) {
      const r = activeEl.getBoundingClientRect();
      const wr = wrap.getBoundingClientRect();
      if (r.right > wr.right) wrap.scrollLeft += r.right - wr.right + 4;
      else if (r.left < wr.left) wrap.scrollLeft -= wr.left - r.left + 4;
    }
  }
}

function renderDocStatus(): void {
  const statusEl = document.getElementById('docStatus');
  const saveBtn = document.getElementById('docSaveBtn') as HTMLButtonElement | null;
  const text = document.getElementById('docText') as HTMLTextAreaElement | null;
  const tab = activeDocTab();
  if (!statusEl || !saveBtn || !text) return;
  if (!tab) {
    statusEl.textContent = '';
    statusEl.className = 'doc-status';
    return;
  }
  if (tab.loading) {
    statusEl.textContent = '读取中…';
    statusEl.className = 'doc-status';
  } else if (tab.error) {
    statusEl.textContent = tab.error;
    statusEl.className = 'doc-status error';
  } else {
    const dirty = docIsDirty(tab);
    const parts = [tab.saving ? '保存中…' : (dirty ? '未保存' : '已保存'), docEncodingLabel(tab.encoding), `${tab.content.length} 字`];
    if (tab.message) parts.push(tab.message);
    statusEl.textContent = parts.join(' · ');
    statusEl.className = `doc-status${dirty ? ' dirty' : ''}${tab.saving ? ' saving' : ''}`;
  }
  saveBtn.disabled = tab.loading || tab.saving || !!tab.error || !docIsDirty(tab);
  saveBtn.textContent = tab.saving ? '保存中…' : '保存';
  text.disabled = tab.loading || tab.saving || !!tab.error;
}

/** 当前文档页签激活时隐藏筛选区、显示编辑器；切回「筛选」时编辑器状态保留在内存。 */
function renderDocPanel(): void {
  const filtersTop = document.getElementById('filtersTop');
  const docPanel = document.getElementById('docPanel');
  const text = document.getElementById('docText') as HTMLTextAreaElement | null;
  const tab = activeDocTab();
  if (!filtersTop || !docPanel || !text) return;
  filtersTop.hidden = !!tab;
  docPanel.hidden = !tab;
  if (!tab) return;
  const nextValue = tab.loading || tab.error ? '' : tab.content;
  if (text.value !== nextValue) text.value = nextValue;
  text.placeholder = tab.loading ? '正在读取文档…' : (tab.error ? '' : '输入文档内容…');
  renderDocStatus();
}

function setActiveDocTab(id: string | null): void {
  state.activeDocId = id && state.docTabs.some((t) => t.id === id) ? id : null;
  renderDocTabs();
  renderDocPanel();
}

async function loadDocTabContent(tab: DocTab, api: Partial<RendererApi>): Promise<void> {
  if (!api || typeof api.readTextFile !== 'function') {
    tab.loading = false;
    tab.error = '未连接主进程，无法读取文档';
    renderDocTabs();
    if (state.activeDocId === tab.id) renderDocPanel();
    return;
  }
  let res: TextFileResult | undefined;
  try {
    res = await api.readTextFile(tab.path);
  } catch {
    res = { ok: false, message: '读取文档失败' };
  }
  // 等待期间页签可能已被关闭：丢弃过期回包，不重建已关闭的页签。
  if (!state.docTabs.some((t) => t.id === tab.id)) return;
  tab.loading = false;
  if (!res || !res.ok) {
    tab.error = res?.message || '读取文档失败';
    renderDocTabs();
    if (state.activeDocId === tab.id) renderDocPanel();
    toast(tab.error);
    return;
  }
  const rawContent = typeof res.content === 'string' ? res.content : '';
  tab.eol = rawContent.includes('\r\n') ? '\r\n' : '\n';
  // textarea.value 会把 CRLF/CR 规范成 LF；页签内容同步按 LF 保存与比较未保存状态。
  tab.content = rawContent.replace(/\r\n?/g, '\n');
  tab.savedContent = tab.content;
  tab.name = res.name || tab.name;
  tab.encoding = res.encoding || 'utf-8';
  tab.error = '';
  tab.message = '';
  renderDocTabs();
  if (state.activeDocId === tab.id) renderDocPanel();
}

/** 左键点击 .txt / .md 卡片：在「筛选」右侧打开（或激活）同名页签；同一路径只保留一个页签。 */
async function openTextDoc(path: string, nameHint?: string): Promise<void> {
  if (!path) return;
  const existing = docTabByPath(path);
  if (existing) {
    state.activeDocId = existing.id;
    if (existing.error) {
      // 上次读取失败（如文件暂时被占用/过大）：点击同一页签可重试。
      existing.error = '';
      existing.loading = true;
      existing.message = '';
      renderDocTabs();
      renderDocPanel();
      await loadDocTabContent(existing, getApi() ?? {});
      return;
    }
    renderDocTabs();
    renderDocPanel();
    return;
  }
  const id = `doc-${++state.docSeq}`;
  const fallbackName = nameHint || path.split(/[\\/]/).pop() || '文档';
  const tab: DocTab = {
    id,
    path,
    name: fallbackName,
    content: '',
    savedContent: '',
    eol: '\n',
    encoding: 'utf-8',
    loading: true,
    saving: false,
    error: '',
    message: '',
  };
  state.docTabs.push(tab);
  state.activeDocId = id;
  renderDocTabs();
  renderDocPanel();
  await loadDocTabContent(tab, getApi() ?? {});
}

function closeDocTab(id: string): void {
  const idx = state.docTabs.findIndex((t) => t.id === id);
  if (idx < 0) return;
  const tab = state.docTabs[idx];
  if (docIsDirty(tab) && !window.confirm(`「${tab.name}」有未保存的修改，确定关闭？`)) return;
  state.docTabs.splice(idx, 1);
  if (state.activeDocId === id) {
    const next = state.docTabs[idx] ?? state.docTabs[idx - 1] ?? null;
    state.activeDocId = next ? next.id : null;
  }
  renderDocTabs();
  renderDocPanel();
}

/** 光标所在段落（空行分段）；选区内有内容时调用方优先复制选区。 */
function paragraphAtCursor(text: string, pos: number): string {
  const clamped = Math.max(0, Math.min(pos, text.length));
  const ranges: Array<{ start: number; end: number }> = [];
  const sep = /\r?\n[ \t]*\r?\n/g;
  let start = 0;
  let m: RegExpExecArray | null;
  while ((m = sep.exec(text))) {
    ranges.push({ start, end: m.index });
    start = m.index + m[0].length;
  }
  ranges.push({ start, end: text.length });
  const slice = (i: number): string => (i >= 0 && i < ranges.length ? text.slice(ranges[i].start, ranges[i].end).trim() : '');
  const idx = ranges.findIndex((r) => clamped >= r.start && clamped <= r.end);
  if (idx >= 0) {
    const own = slice(idx);
    if (own) return own;
    for (let i = idx - 1; i >= 0; i -= 1) { const p = slice(i); if (p) return p; }
    for (let i = idx + 1; i < ranges.length; i += 1) { const p = slice(i); if (p) return p; }
    return '';
  }
  // 光标落在段落之间的空行上：优先取它前面最近的非空段落，其次取后面。
  let prev = -1;
  for (let i = 0; i < ranges.length; i += 1) {
    if (ranges[i].end <= clamped) prev = i;
    else break;
  }
  for (let i = prev; i >= 0; i -= 1) { const p = slice(i); if (p) return p; }
  for (let i = prev + 1; i < ranges.length; i += 1) { const p = slice(i); if (p) return p; }
  return '';
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  const api = getApi();
  try {
    if (api && typeof api.copyText === 'function') {
      await api.copyText(text);
      return true;
    }
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* 剪贴板不可用由调用方 toast */ }
  return false;
}

async function copyDocText(kind: 'all' | 'para'): Promise<void> {
  const tab = activeDocTab();
  if (!tab || tab.loading || tab.error) {
    toast('文档尚未读取成功，无法复制');
    return;
  }
  const textarea = document.getElementById('docText') as HTMLTextAreaElement | null;
  const source = textarea ? textarea.value : tab.content;
  let value = source;
  let label = '全文';
  if (kind === 'para') {
    const selStart = textarea?.selectionStart ?? 0;
    const selEnd = textarea?.selectionEnd ?? 0;
    if (selEnd > selStart) {
      value = source.slice(selStart, selEnd);
      label = '选中内容';
    } else {
      value = paragraphAtCursor(source, selStart);
      label = '当前段落';
    }
    if (!value || !value.trim()) {
      toast('当前没有可复制的段落');
      return;
    }
  }
  const ok = await copyTextToClipboard(value);
  toast(ok ? `已复制${label}` : '复制失败：剪贴板不可用');
}

async function saveActiveDoc(): Promise<void> {
  const tab = activeDocTab();
  if (!tab || tab.loading || tab.saving || tab.error) return;
  if (!docIsDirty(tab)) {
    toast('没有需要保存的修改');
    return;
  }
  const api = getApi();
  if (!api || typeof api.saveTextFile !== 'function') {
    toast('未连接主进程，无法保存');
    return;
  }
  const content = tab.content;
  const wireContent = tab.eol === '\r\n' ? content.replace(/\n/g, '\r\n') : content;
  tab.saving = true;
  tab.message = '';
  renderDocStatus();
  let res: TextFileSaveResult | undefined;
  try {
    res = await api.saveTextFile(tab.path, wireContent);
  } catch {
    res = { ok: false, message: '保存失败' };
  }
  if (!state.docTabs.some((t) => t.id === tab.id)) return;
  tab.saving = false;
  if (!res || !res.ok) {
    tab.message = res?.message || '保存失败';
    if (state.activeDocId === tab.id) renderDocStatus();
    toast(tab.message);
    return;
  }
  tab.savedContent = content;
  if (res.encoding) tab.encoding = res.encoding;
  tab.message = res.message || '';
  renderDocTabs();
  if (state.activeDocId === tab.id) renderDocPanel();
  toast(res.message || '已保存');
}

async function openAssetExternally(path: string): Promise<void> {
  if (!path) return;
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
  if (state.panelAddMenuOpen && !target.closest('.dock-add')) {
    state.panelAddMenuOpen = false;
    renderCol2(true);
  }
  if (target.closest('#toastUndoBtn')) {
    e.preventDefault();
    e.stopPropagation();
    const fn = toastUndoFn;
    toastUndoFn = null;
    window.clearTimeout(toastTimer);
    document.getElementById('toastFixed')?.classList.remove('show');
    if (fn) fn();
    return;
  }
  const safetyUndoBtn = target.closest<HTMLElement>('[data-safety-undo]');
  if (safetyUndoBtn) {
    e.preventDefault();
    const id = safetyUndoBtn.dataset.safetyUndo || '';
    if (id) void undoTrash(id);
    return;
  }
  const safetyPurgeBtn = target.closest<HTMLElement>('[data-safety-purge]');
  if (safetyPurgeBtn) {
    e.preventDefault();
    const id = safetyPurgeBtn.dataset.safetyPurge || '';
    if (id) void purgeTrashEntry(id);
    return;
  }
  if (target.closest('#safetyClearTrashBtn')) {
    e.preventDefault();
    void clearSafetyTrash();
    return;
  }
  if (target.closest('#safetyRefreshBtn')) {
    e.preventDefault();
    void loadSafetyData();
    return;
  }
  const safetyRestoreBtn = target.closest<HTMLElement>('[data-safety-restore-kind]');
  if (safetyRestoreBtn) {
    e.preventDefault();
    const kind = safetyRestoreBtn.dataset.safetyRestoreKind || '';
    const name = safetyRestoreBtn.dataset.safetyRestoreName || '';
    if (kind && name) void restoreBackupVersion(kind, name);
    return;
  }

  /* ---- 长按已选中：吞掉后续那一次 click ---- */
  if (longPressFired) {
    longPressFired = false;
    e.preventDefault();
    e.stopPropagation();
    return;
  }

  /* ---- 接力菜单：菜单项 / 按钮锚点 / 点击外部关闭 ---- */
  const relayMenuEl = document.getElementById('relayMenu');
  const relayItem = target.closest<HTMLElement>('#relayMenu [data-relay-action]');
  if (relayItem) {
    e.preventDefault();
    runRelayAction(relayItem.dataset.relayAction ?? '', relayItem.dataset.relayToolId ?? '', relayMenuPaths.slice());
    return;
  }
  const relayBtnEl = target.closest<HTMLElement>('#relayBtn');
  if (relayBtnEl) {
    if (relayMenuEl && !relayMenuEl.hidden) {
      closeRelayMenu();
      return;
    }
    const files = selectedRelayFiles();
    if (files.length === 0) {
      toast('请先选择要接力的资源');
      return;
    }
    const rect = relayBtnEl.getBoundingClientRect();
    openRelayMenu(files.map((f) => f.path), rect.left, rect.bottom + 4);
    return;
  }
  if (relayMenuEl && !relayMenuEl.hidden && !target.closest('#relayMenu')) closeRelayMenu();

  /* ---- 选项栏排序菜单项 / 点击外部关闭日期与排序下拉 ---- */
  const sortChoice = target.closest<HTMLElement>('#sortMenu [data-sort]');
  if (sortChoice) {
    e.preventDefault();
    applySortMode(sortChoice.dataset.sort ?? '');
    return;
  }
  if (!target.closest('.options-dropdown')) closeOptionMenus();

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
  if (document.body.classList.contains('video-zoom-open')) closeVideoHoverZoom();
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

  /* ---- 语义搜索切换 ---- */
  if (target.closest('#semanticToggle')) {
    toggleSemanticMode();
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

  /* ---- 收藏集：弹窗 / 新建 / 删除 / 点击筛选 ---- */
  if (target.closest('#collectionCloseBtn') || target.closest('#collectionCancelBtn')) {
    closeCollectionModal();
    return;
  }
  if (target.closest('#collectionSaveBtn')) {
    void saveCollectionFromModal();
    return;
  }
  if (target.id === 'collectionModal') {
    closeCollectionModal();
    return;
  }
  if (target.closest('#collectionNewBtn')) {
    openCollectionModal();
    return;
  }
  if (target.closest('#ruleNewBtn')) {
    openRuleCollectionModal();
    return;
  }
  if (target.closest('#ruleCollectionCloseBtn') || target.closest('#ruleCollectionCancelBtn')) {
    closeRuleCollectionModal();
    return;
  }
  if (target.closest('#ruleCollectionSaveBtn')) {
    void saveRuleCollectionFromModal();
    return;
  }
  if (target.id === 'ruleCollectionModal') {
    closeRuleCollectionModal();
    return;
  }
  const collectionDel = target.closest<HTMLElement>('.collection-del');
  if (collectionDel) {
    e.preventDefault();
    e.stopPropagation();
    const item = collectionDel.closest<HTMLElement>('.collection-item');
    const id = item?.dataset.collectionId ?? '';
    if (id) void deleteCollection(id);
    return;
  }
  const collectionItem = target.closest<HTMLElement>('.collection-item');
  if (collectionItem) {
    const id = collectionItem.dataset.collectionId ?? '';
    if (id) toggleCollection(id);
    return;
  }

  /* ---- 首次使用向导 · 环境体检 ---- */
  if (target.closest('#indexTrustBtn')) {
    openIndexTrustModal();
    return;
  }
  if (target.closest('#indexTrustClose') || target.closest('#indexTrustDone')) {
    closeIndexTrustModal();
    return;
  }
  if (target.id === 'indexTrustModal') {
    closeIndexTrustModal();
    return;
  }
  if (target.closest('#indexTrustRefresh')) {
    void runIndexTrustCheck();
    return;
  }
  if (target.closest('#semanticUpdateBtn')) {
    e.preventDefault();
    if ((state.embedWatch?.pending || 0) > 0 && !state.embedWatchBusy) {
      void updateEmbedIndexNow();
    } else {
      toast('正在检查索引变化…');
      void refreshEmbedWatchStatus().then(() => {
        if ((state.embedWatch?.pending || 0) > 0) void updateEmbedIndexNow();
        else toast('索引已是最新，没有待更新项');
      });
    }
    return;
  }
  if (target.closest('#embedHealthBtn')) {
    openEmbedHealthModal();
    return;
  }
  if (target.closest('#embedHealthClose') || target.closest('#embedHealthDone')) {
    closeEmbedHealthModal();
    return;
  }
  if (target.id === 'embedHealthModal') {
    closeEmbedHealthModal();
    return;
  }
  if (target.closest('#embedHealthRerun')) {
    void runEmbedHealthCheck();
    return;
  }

  /* ---- 增量索引监测：立即更新 / 空闲自动更新开关 ---- */
  if (target.closest('#embedUpdateBtn')) {
    void updateEmbedIndexNow();
    return;
  }
  if (target.closest('#embedAutoBtn')) {
    void toggleAutoIndex();
    return;
  }

  if (target.closest('#embedRetagBtn')) {
    void retagCurrentProject();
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
  if (target.closest('#relayToolAddBtn')) {
    void addRelayToolFromForm();
    return;
  }
  const relayToolDel = target.closest<HTMLElement>('.relay-tool-del');
  if (relayToolDel) {
    const id = relayToolDel.dataset.toolId ?? '';
    if (id) void deleteRelayTool(id);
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
      if (state.showProjectSettings || state.projectAddOpen || pid !== state.wfProject) {
        state.showProjectSettings = false;
        state.projectAddOpen = false;
        state.projectPanelTab = 'overview';
        state.panelAddMenuOpen = false;
        state.settingsTab = 'projects';
        if (pid !== state.wfProject) state.wfProject = pid;
        renderRail();
        renderCol2(false);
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
      // .txt / .md：左键单击直接把内容打开到左侧「筛选」右边的同名页签，可复制与编辑保存。
      if (kind === 'file' && isTextDocName(card.dataset.file ?? '')) {
        e.preventDefault();
        const file = findMediaByPath(card.dataset.path ?? '');
        void openTextDoc(card.dataset.path ?? '', file?.name || card.dataset.file || undefined);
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

  if (action === 'filters-tab') {
    setActiveDocTab(null);
  } else if (action === 'doc-tab-open') {
    setActiveDocTab(actionEl.dataset.docId ?? null);
  } else if (action === 'doc-tab-close') {
    closeDocTab(actionEl.dataset.docId ?? '');
  } else if (action === 'doc-copy-all') {
    void copyDocText('all');
  } else if (action === 'doc-copy-para') {
    void copyDocText('para');
  } else if (action === 'doc-save') {
    void saveActiveDoc();
  } else if (action === 'open-ui') {
    void openUiAction();
  } else if (action === 'logs') {
    const p = getProjectDef(state.wfProject);
    toast(p ? `查看日志（${p.title} supervisor 待接入）` : '还没有项目');
  } else if (action === 'open-dir') {
    const targetPath = getProjectDef(state.wfProject)?.path.trim() ?? '';
    toast(targetPath ? `打开目录：${targetPath}（待接入）` : '尚未配置项目目录，请在右侧「项目概览」中填写');
  } else if (action === 'stop') {
    void stopCurrentProject();
  } else if (action === 'refresh-wf') {
    toast('自定义项目没有工作流目录');
  } else if (action === 'refresh-assets') {
    void refreshCurrentAssets();
  } else if (action === 'add-custom-resource') {
    openCustomResModal();
  } else if (action === 'toggle-artwork-zoom') {
    toggleArtworkZoom();
  } else if (action === 'save-zoom-limit') {
    saveArtworkZoomLimitFromForm();
  } else if (action === 'settings-tab') {
    const rawTab = actionEl.dataset.tab;
    const tab: 'projects' | 'mcp-cli' | 'safety' = rawTab === 'mcp-cli' ? 'mcp-cli' : rawTab === 'safety' ? 'safety' : 'projects';
    if (state.settingsTab !== tab) {
      state.settingsTab = tab;
      renderCol2(false);
    }
    document.querySelector<HTMLButtonElement>(`.settings-tabs [data-tab="${tab}"]`)?.focus();
    if (tab === 'mcp-cli') {
      const view = state.agentConfig;
      if (!view) void loadAgentConfig();
      else if (view.config.tagSearchEnabled) void searchAgentTagPreview();
    } else if (tab === 'safety') {
      void loadSafetyData();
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
    state.projectAddOpen = false;
    state.projectPanelTab = 'overview';
    state.panelAddMenuOpen = false;
    state.settingsTab = 'projects';
    state.col2Collapsed = false;
    renderRail();
    renderCol2(false);
    void loadEmbedSettings();
  } else if (action === 'project-new-open') {
    openNewProjectOverview();
  } else if (action === 'col2-panel-tab') {
    const rawTab = actionEl.dataset.tab;
    state.projectPanelTab = rawTab === 'prompt' || rawTab === 'lora' ? rawTab : 'overview';
    state.panelAddMenuOpen = false;
    renderCol2(false);
    syncPromptPreviewSize();
  } else if (action === 'panel-add-menu') {
    state.panelAddMenuOpen = !state.panelAddMenuOpen;
    renderCol2(false);
  } else if (action === 'panel-add') {
    void addProjectPanelAction(actionEl.dataset.kind === 'lora' ? 'lora' : 'prompt');
  } else if (action === 'prompt-add') {
    addPromptItem(state.wfProject);
  } else if (action === 'prompt-toggle-preview') {
    void togglePromptPreview(actionEl.dataset.promptId ?? '');
  } else if (action === 'prompt-upload-preview') {
    void uploadPromptPreview(actionEl.dataset.promptId ?? '');
  } else if (action === 'prompt-copy') {
    void copyPromptField(actionEl.dataset.promptId ?? '', actionEl.dataset.field === 'content' ? 'content' : 'title');
  } else if (action === 'lora-add') {
    void uploadLoraPreview('', true);
  } else if (action === 'lora-upload-preview') {
    const loraId = actionEl.dataset.loraId ?? '';
    if (loraId) void uploadLoraPreview(loraId, false);
  } else if (action === 'lora-copy') {
    void copyLoraName(actionEl.dataset.loraId ?? '');
  } else if (action === 'lora-toggle-hidden') {
    const pid = state.wfProject;
    const lora = findLoraItem(pid, actionEl.dataset.loraId ?? '');
    if (lora) {
      lora.hidden = !lora.hidden;
      state.projectPanelsDirty[pid] = true;
      void saveProjectPanelsNow(pid);
      renderCol2(true);
      syncPromptPreviewSize();
      toast(lora.hidden ? '已隐藏 LoRA' : '已显示 LoRA');
    }
  } else if (action === 'lora-toggle-hidden-view') {
    state.loraShowHidden = !state.loraShowHidden;
    renderCol2(true);
    syncPromptPreviewSize();
  } else if (action === 'project-overview-hide') {
    const id = actionEl.dataset.id ?? '';
    if (id) void toggleProjectHiddenAction(id);
  } else if (action === 'project-overview-delete') {
    const id = actionEl.dataset.id ?? '';
    if (id) void deleteProjectAction(id);
    else {
      state.projectAddOpen = false;
      renderRail();
      renderCol2(false);
      toast('已取消新建项目');
    }
  } else if (action === 'embed-settings-save') {
    void saveEmbedSettingsFromForm();
  } else if (action === 'project-toggle-hidden') {
    void toggleProjectHiddenAction(actionEl.dataset.id ?? '');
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
  } else if (action === 'reclassify') {
    toast('自动分类待接入：需加载 EmbeddingGemma 2 图像/音频编码器');
  } else if (action === 'date-filter') {
    toggleOptionMenu('dateFilterMenu');
  } else if (action === 'sort') {
    toggleOptionMenu('sortMenu');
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
    if (menuName === '图片' || menuName === '视频' || menuName === '编辑') {
      openAppMenu(menuName, actionEl);
    } else {
      closeAppMenu();
      toast(`菜单「${menuName}」待接入`);
    }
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
    return;
  }
  const timeChip = target.closest<HTMLElement>('[data-time]');
  if (timeChip) {
    const label = timeChip.dataset.time ?? '';
    state.timeFilter = state.timeFilter === label ? null : (label || null);
    state.page = 0;
    updateDateFilterUI();
    closeOptionMenus();
    renderMasonry();
  }
}

interface MenuItemDef {
  action: string;
  label: string;
  shortcut: string;
}

const MENU_ITEMS: Record<string, MenuItemDef[]> = {
  编辑: [
    { action: 'toggle-auto-launch', label: '开机启动', shortcut: '' },
  ],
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
  if (name === '编辑') {
    // 编辑菜单目前只有「开机启动」一项：复选样式，勾选状态在打开后向主进程读取。
    dd.innerHTML = items
      .map((it) => `<button class="menu-item" type="button" role="menuitemcheckbox" aria-checked="false" data-menu-action="${esc(it.action)}"><span>${esc(it.label)}</span><span class="menu-check" aria-hidden="true">✓</span></button>`)
      .join('');
  } else {
    dd.innerHTML = items
      .map((it) => `<button class="menu-item" type="button" role="menuitem" data-menu-action="${esc(it.action)}"><span>${esc(it.label)}</span><kbd>${esc(it.shortcut)}</kbd></button>`)
      .join('');
  }
  const r = btn.getBoundingClientRect();
  dd.style.left = `${Math.round(r.left)}px`;
  dd.style.top = `${Math.round(r.bottom + 2)}px`;
  dd.hidden = false;
  openMenuName = name;
  if (name === '编辑') void refreshAutoLaunchMenu();
}

function closeAppMenu(): void {
  const dd = document.getElementById('menuDropdown');
  if (dd) dd.hidden = true;
  openMenuName = null;
}

let autoLaunchBusy = false;

/** 把主进程读到的开机启动状态画到编辑菜单项上（支持/失败提示放在 title）。 */
function applyAutoLaunchMenuStatus(status: AutoLaunchStatus): void {
  const item = document.querySelector<HTMLButtonElement>('#menuDropdown [data-menu-action="toggle-auto-launch"]');
  if (!item) return;
  item.setAttribute('aria-checked', status.enabled ? 'true' : 'false');
  item.classList.toggle('on', status.enabled);
  item.disabled = !status.ok || !status.supported || autoLaunchBusy;
  item.title = status.message || (status.enabled ? '已开启：登录 Windows 后自动启动本软件，点击关闭' : '已关闭：点击开启登录后自动启动');
}

async function refreshAutoLaunchMenu(): Promise<void> {
  if (!window.api.getAutoLaunch) {
    applyAutoLaunchMenuStatus({ ok: false, supported: false, enabled: false, registered: false, executable: '', args: [], name: '', message: '当前版本不支持在界面设置开机启动' });
    return;
  }
  try {
    const status = await window.api.getAutoLaunch();
    if (openMenuName === '编辑') applyAutoLaunchMenuStatus(status);
  } catch (err) {
    if (openMenuName === '编辑') {
      applyAutoLaunchMenuStatus({ ok: false, supported: false, enabled: false, registered: false, executable: '', args: [], name: '', message: `读取开机启动设置失败：${err instanceof Error ? err.message : String(err)}` });
    }
  }
}

async function toggleAutoLaunch(): Promise<void> {
  if (autoLaunchBusy) return;
  if (!window.api.getAutoLaunch || !window.api.setAutoLaunch) {
    toast('当前版本不支持在界面设置开机启动');
    return;
  }
  autoLaunchBusy = true;
  try {
    // 每次切换前重新读系统真实状态，避免使用过期勾选值。
    const before = await window.api.getAutoLaunch();
    if (!before.ok || !before.supported) {
      toast(before.message || '当前系统暂不支持在此设置开机启动');
      return;
    }
    const after = await window.api.setAutoLaunch(!before.enabled);
    if (after.ok) toast(after.enabled ? '已开启开机启动' : '已关闭开机启动');
    else toast(after.message || '设置开机启动失败');
  } catch (err) {
    toast(`设置开机启动失败：${err instanceof Error ? err.message : String(err)}`);
  } finally {
    autoLaunchBusy = false;
  }
}

function runMenuAction(action: string): void {
  if (action === 'toggle-auto-launch') {
    void toggleAutoLaunch();
    return;
  }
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
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's' && keyTarget?.closest('#docPanel')) {
    e.preventDefault();
    void saveActiveDoc();
    return;
  }
  if (e.key === 'Tab' && isEmbedHealthModalOpen()) {
    // 环境体检弹窗内的焦点循环：Tab 只在本弹窗可用按钮之间移动。
    const modal = document.getElementById('embedHealthModal');
    const focusables = modal ? Array.from(modal.querySelectorAll<HTMLElement>('button:not([disabled]):not([hidden])')) : [];
    if (modal && focusables.length > 0) {
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      if (e.shiftKey) {
        if (active === first || !modal.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (active === last || !modal.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    }
  }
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
  if (keyTarget?.id === 'collectionNameInput' && !e.isComposing && e.key === 'Enter') {
    e.preventDefault();
    void saveCollectionFromModal();
    return;
  }
  if ((keyTarget?.id === 'relayToolName' || keyTarget?.id === 'relayToolExe') && !e.isComposing && e.key === 'Enter') {
    e.preventDefault();
    void addRelayToolFromForm();
    return;
  }
  if (keyTarget?.id === 'artworkZoomMaxMb' && e.key === 'Enter') {
    e.preventDefault();
    saveArtworkZoomLimitFromForm();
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
    const order: Array<'projects' | 'mcp-cli' | 'safety'> = ['projects', 'mcp-cli', 'safety'];
    const curRaw = settingsTabButton.dataset.tab;
    const curIdx = Math.max(0, order.indexOf((curRaw === 'mcp-cli' || curRaw === 'safety' ? curRaw : 'projects') as 'projects' | 'mcp-cli' | 'safety'));
    const next = order[(curIdx + (e.key === 'ArrowRight' ? 1 : order.length - 1)) % order.length];
    state.settingsTab = next;
    renderCol2(false);
    document.querySelector<HTMLButtonElement>(`.settings-tabs [data-tab="${next}"]`)?.focus();
    if (next === 'mcp-cli') {
      const view = state.agentConfig;
      if (!view) void loadAgentConfig();
      else if (view.config.tagSearchEnabled) void searchAgentTagPreview();
    } else if (next === 'safety') {
      void loadSafetyData();
    }
    return;
  }
  if (e.key === 'Escape') {
    closeAppMenu();
    closeRelayMenu();
    closeOptionMenus();
    hidePanelThumbPop();
    const videoOverlay = document.getElementById('videoOverlay');
    if (videoOverlay && !videoOverlay.hidden) {
      closeVideoPlayer();
      return;
    }
    if (document.body.classList.contains('video-zoom-open')) closeVideoHoverZoom();
    if (document.body.classList.contains('zoom-open')) {
      closeZoom();
    }
    if (isTagDefModalOpen()) closeTagDefModal();
    if (isTagDefsModalOpen()) closeTagDefsModal();
    closeCustomResModal();
    closeCollectionModal();
    closeRuleCollectionModal();
    closeEmbedHealthModal();
    closeIndexTrustModal();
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
  state.artworkZoomEnabled = lsGet('lrc.artworkZoomEnabled') === '1';
  state.artworkZoomMaxMb = normalizeZoomMaxMb(lsGet('lrc.artworkZoomMaxMb'));
  const savedSortMode = normalizeSortMode(lsGet('lrc.sortMode'));
  if (savedSortMode && savedSortMode !== 'relevance') state.sortMode = savedSortMode;
  applyProjectConfig(defaultProjectConfigView(), false);

  root.innerHTML = appTemplate();
  renderDocTabs();
  renderDocPanel();
  document.getElementById('videoHoverPlayer')?.addEventListener('error', () => {
    if (!videoHoverCard) return;
    const src = document.getElementById('videoHoverPlayer')?.getAttribute('src') || '';
    if (src && videoHoverErrorNotified !== src) {
      videoHoverErrorNotified = src;
      toast('该视频无法放大预览（编码或容器不受支持）');
    }
    closeVideoHoverZoom();
  });
  updateViewModeUI();
  updateTagDefButtons();
  updateSortButtonUI();
  updateDateFilterUI();
  updateSemanticToggleUI();
  renderCollections();
  renderRail();
  renderFolderHead();
  renderCol2(false);
  renderMediaTags();
  renderFolders();
  renderMasonry();
  updateRuntimeStatus();
  startEmbedPolling();
  void loadCustomResources();
  void loadCollections();
  void loadRelayTools();
  void loadProjectConfig();
  void openProjectAssets(state.project);
  // Agent 面板与嵌入模型路径只在打开对应设置页时加载，减少启动期 IPC 与文件读取。
  const bridgeApi = getApi();
  if (bridgeApi && typeof bridgeApi.onDataChanged === 'function') {
    bridgeApi.onDataChanged(() => {
      // CLI / MCP 在后台改动项目或提示词/LoRA 面板后，界面自动重新载入。
      state.projectPanels = {};
      state.projectPanelsLoaded = {};
      state.projectPanelsPending = {};
      state.projectPanelsDirty = {};
      void loadProjectConfig().then(() => {
        if (state.wfProject && !state.showProjectSettings && !state.projectAddOpen) ensureProjectPanels(state.wfProject);
      });
    });
  }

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
      if (state.semanticMode) scheduleSemanticSearch();
      renderMasonry();
    });
  }
  const docText = document.getElementById('docText') as HTMLTextAreaElement | null;
  docText?.addEventListener('input', () => {
    const tab = activeDocTab();
    if (!tab || tab.loading || tab.error) return;
    tab.content = docText.value;
    tab.message = '';
    renderDocStatus();
    // 只更新当前页签的未保存标记，不重建页签条（避免打断输入法/选区/输入焦点）。
    const tabEl = document.querySelector<HTMLElement>(`.doc-tab[data-doc-id="${tab.id}"]`);
    if (tabEl) {
      const dirty = docIsDirty(tab);
      tabEl.classList.toggle('dirty', dirty);
      const main = tabEl.querySelector<HTMLElement>('.doc-tab-main');
      if (main) main.title = `${tab.name}${dirty ? '（未保存）' : ''}`;
    }
  });

  const tagDefGroup = document.getElementById('tagDefGroup') as HTMLSelectElement | null;
  if (tagDefGroup) {
    tagDefGroup.addEventListener('change', () => {
      populateTagDimensionOptions(tagDefGroup.value === 'audio' ? 'audio' : 'visual');
    });
  }
  document.addEventListener('click', (e) => {
    handleClick(e);
    handleMediaTagClick(e);
  });
  // 右键资源卡打开接力菜单；其它区域（输入框、菜单等）保留系统默认右键
  document.addEventListener('contextmenu', (e) => {
    const target = e.target instanceof Element ? e.target : null;
    if (!target) return;
    const card = target.closest<HTMLElement>('#masonry .card');
    if (!card) return;
    const path = card.dataset.path ?? '';
    if (!path) return;
    e.preventDefault();
    openRelayMenu(relayPathsForCard(path), e.clientX, e.clientY);
  });
  // 滚动 / 窗口失焦时收起接力菜单与选项栏下拉
  document.addEventListener('scroll', (e) => {
    closeRelayMenu();
    closeOptionMenus();
    hidePanelThumbPop();
    const target = e.target;
    if (target instanceof HTMLTextAreaElement && target.classList.contains('lora-name-input')) {
      syncLoraHighlightScroll(target.closest<HTMLElement>('.lora-card'));
    }
  }, true);
  document.addEventListener('click', () => hidePanelThumbPop(), true);
  window.addEventListener('blur', () => { closeRelayMenu(); closeOptionMenus(); hidePanelThumbPop(); });
  window.addEventListener('resize', () => { closeRelayMenu(); closeOptionMenus(); hidePanelThumbPop(); syncPromptPreviewSize(); });
  document.addEventListener('submit', (e) => {
    const form = e.target instanceof HTMLFormElement ? e.target : null;
    if (form?.id === 'agentNameForm') {
      e.preventDefault();
      void saveAgentNameFromForm();
    } else if (form?.id === 'projectOverviewForm') {
      e.preventDefault();
      void confirmProjectOverview();
    }
  });
  document.addEventListener('input', (e) => {
    const target = e.target instanceof HTMLElement ? e.target : null;
    if (!target) return;
    const field = target.getAttribute('data-prompt-field');
    const pid = state.wfProject;
    if (field === 'title' || field === 'content') {
      const itemEl = target.closest<HTMLElement>('.prompt-item');
      const prompt = findPromptItem(pid, itemEl?.dataset.promptId ?? '');
      if (!prompt) return;
      prompt[field] = (target as HTMLInputElement | HTMLTextAreaElement).value;
    } else if (target.getAttribute('data-lora-field') === 'name') {
      const itemEl = target.closest<HTMLElement>('.lora-card');
      const lora = findLoraItem(pid, itemEl?.dataset.loraId ?? '');
      if (!lora) return;
      lora.name = (target as HTMLTextAreaElement).value;
      autoSizeLoraName(target as HTMLTextAreaElement);
      updateLoraNameHighlight(itemEl);
    } else if (target.getAttribute('data-lora-field') === 'triggerWord') {
      const itemEl = target.closest<HTMLElement>('.lora-card');
      const lora = findLoraItem(pid, itemEl?.dataset.loraId ?? '');
      if (!lora) return;
      lora.triggerWord = (target as HTMLInputElement).value;
      updateLoraNameHighlight(itemEl);
    } else {
      return;
    }
    state.projectPanelsDirty[pid] = true;
    schedulePromptSave(pid);
  });
  document.addEventListener('focusout', (e) => {
    const target = e.target instanceof HTMLElement ? e.target : null;
    if ((target?.getAttribute('data-prompt-field') || target?.getAttribute('data-lora-field')) && state.wfProject) {
      void saveProjectPanelsNow(state.wfProject);
    }
  });
  document.addEventListener('dblclick', (e) => {
    const target = e.target instanceof Element ? e.target : null;
    if (!target) return;
    const assetCard = target.closest<HTMLElement>('#masonry .card[data-kind="design"], #masonry .card[data-kind="model"], #masonry .card[data-kind="file"]');
    if (assetCard) {
      if (target.closest('.favorite, .pick, .asset-open')) return;
      // .txt / .md 单击已在左侧页签打开；双击不再额外用系统应用打开。
      if (assetCard.dataset.kind === 'file' && isTextDocName(assetCard.dataset.file ?? '')) return;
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
  document.addEventListener('mouseover', handlePanelThumbPopIn);
  document.addEventListener('mouseout', handlePanelThumbPopOut);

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
  const filtersTopPanel = document.getElementById('filtersTopPanel');
  const filtersBottomPanel = document.getElementById('filtersBottomPanel');
  if (splitter && filtersBody && filtersTopPanel && filtersBottomPanel) {
    let dragging = false;
    const onMove = (ev: MouseEvent): void => {
      if (!dragging) return;
      const rect = filtersBody.getBoundingClientRect();
      const splitH = splitter.getBoundingClientRect().height || 6;
      const usable = Math.max(1, rect.height - splitH);
      const ratio = Math.min(0.8, Math.max(0.2, (ev.clientY - rect.top) / usable));
      filtersTopPanel.style.flexGrow = String(ratio);
      filtersBottomPanel.style.flexGrow = String(1 - ratio);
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
    if (document.body.classList.contains('video-zoom-open')) closeVideoHoverZoom();
  }, { passive: true });

  document.addEventListener('keydown', handleKeydown);
  bindZoomIdleCleanup();
}

// 启动渲染
init();
