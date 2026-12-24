export {};

interface AppInfo {
  name: string;
  version: string;
  platform: string;
  packaged: boolean;
  dev: boolean;
}

type MediaKind = 'image' | 'video' | 'audio' | 'design' | 'model' | 'file' | 'other';

interface AssetFolder {
  name: string;
  path: string;
  mtime: string;
}

interface MediaFile {
  name: string;
  path: string;
  url: string;
  kind: MediaKind;
  size: number;
  mtime: string;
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

interface FileThumbnailResult {
  ok: boolean;
  dataUrl?: string;
  width?: number;
  height?: number;
  source?: string;
  message?: string;
}

interface OpenAssetResult {
  ok: boolean;
  message?: string;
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

interface ProbeResult {
  running: boolean;
  detail?: string;
}

interface SupervisorResult {
  ok: boolean;
  message: string;
  running?: boolean;
}

type EmbedState = 'idle' | 'running' | 'paused' | 'done' | 'error';

interface EmbedStatusResult {
  state: EmbedState;
  indexed: number;
  total: number;
  message?: string;
  updatedAt?: string;
}

interface EmbedResult {
  ok: boolean;
  message?: string;
}

interface EmbedTagCount {
  label: string;
  count: number;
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

interface TagDefResult {
  ok: boolean;
  message?: string;
  defs?: TagDefs;
}

interface EmbedTagsResult {
  indexed: number;
  tags: EmbedTagCount[];
  byPath: Record<string, string[]>;
}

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

interface SemanticSearchHit {
  projectId: string;
  projectName: string;
  name: string;
  relativePath: string;
  path: string;
  url: string;
  fileUrl?: string;
  kind: MediaKind;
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

interface CollectionRuleItem {
  projectId: string;
  projectName: string;
  name: string;
  relativePath: string;
  path: string;
  fileUrl?: string;
  url: string;
  kind: string;
  size: number;
  mtime: string;
  tags: string[];
}

interface CollectionResolveResult {
  ok: boolean;
  message?: string;
  items: CollectionRuleItem[];
  scanned?: number;
  truncated?: boolean;
  missingProjects?: string[];
  collections?: CollectionSummary[];
}

interface TrashUndoResult {
  ok: boolean;
  message?: string;
  kind?: 'project' | 'collection' | 'relay-tool' | 'tag-def';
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
  index: {
    state: string;
    indexed: number;
    total: number;
    active: boolean;
    message?: string;
  };
  memory: { free: number; total: number };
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

declare global {
  type IndexAutoState = 'off' | 'idle' | 'waiting' | 'starting' | 'error';

  interface IndexWatchProject {
    projectId: string;
    root: string;
    pending: number;
    added: number;
    modified: number;
    removed: number;
    files: number;
    indexed: boolean;
  }

  interface IndexWatchState {
    ok: boolean;
    pending: number;
    added: number;
    modified: number;
    removed: number;
    files: number;
    roots: number;
    scanning: boolean;
    autoIndex: boolean;
    autoIdleMs: number;
    autoState: IndexAutoState;
    workerState: 'idle' | 'running' | 'paused' | 'done' | 'error';
    message?: string;
    updatedAt: string;
    projects: IndexWatchProject[];
  }

  interface EmbedSettings {
    modelPath: string;
    autoIndexEnabled?: boolean;
  }

  interface EmbedSettingsResult {
    ok: boolean;
    message?: string;
    settings?: EmbedSettings;
  }

  type EmbedHealthStatus = 'ok' | 'warn' | 'error';

  interface EmbedHealthCheck {
    id: string;
    label: string;
    status: EmbedHealthStatus;
    message: string;
    hint?: string;
  }

  interface EmbedHealthResult {
    ok: boolean;
    checks: EmbedHealthCheck[];
    checkedAt: string;
  }

  interface AutoLaunchStatus {
    ok: boolean;
    supported: boolean;
    enabled: boolean;
    registered: boolean;
    executable: string;
    args: string[];
    name: string;
    message?: string;
  }

  interface Window {
    api: {
      getAppInfo: () => Promise<AppInfo>;
      getAutoLaunch?: () => Promise<AutoLaunchStatus>;
      setAutoLaunch?: (enabled: boolean) => Promise<AutoLaunchStatus>;
      copyText: (text: string) => Promise<boolean>;
      minimizeWindow: () => Promise<void>;
      toggleMaximizeWindow: () => Promise<boolean>;
      closeWindow: () => Promise<void>;
      listProjectAssets: (projectId: string) => Promise<ProjectAssets>;
      listFolderAssets: (projectId: string, folderPath: string) => Promise<MediaFile[]>;
      listFolderContents?: (projectId: string, folderPath: string) => Promise<FolderContents>;
      getAssetThumbnail: (filePath: string, options?: { artworkPreview?: boolean }) => Promise<FileThumbnailResult>;
      openAssetPath: (filePath: string) => Promise<OpenAssetResult>;
      readTextFile?: (filePath: string) => Promise<TextFileResult>;
      saveTextFile?: (filePath: string, content: string) => Promise<TextFileSaveResult>;
      probeProject: (projectId: string) => Promise<ProbeResult>;
      supervisorAction: (projectId: string, action: 'start' | 'stop') => Promise<SupervisorResult>;
      embedStart: () => Promise<EmbedResult>;
      embedPause: () => Promise<EmbedResult>;
      embedStatus: () => Promise<EmbedStatusResult>;
      embedWatchStatus?: () => Promise<IndexWatchState>;
      embedHealthCheck?: () => Promise<EmbedHealthResult>;
      embedRuntimeStatus?: () => Promise<EmbedRuntimeStatus>;
      embedIndexTrust?: () => Promise<IndexTrustResult>;
      embedTags: (projectId: string) => Promise<EmbedTagsResult>;
      getEmbedSettings?: () => Promise<EmbedSettingsResult>;
      saveEmbedSettings?: (patch: { modelPath?: string; autoIndexEnabled?: boolean }) => Promise<EmbedSettingsResult>;
      rescanWorkflows: (projectId: string) => Promise<{ file: string; format: string; nodeCount: number; tags: string[]; evidence: Record<string, string[]>; size: number; mtime: string }[]>;
      tagDefs: () => Promise<TagDefs>;
      tagSaveDef: (tag: TagDef, threshold?: number) => Promise<TagDefResult>;
      tagDeleteDef: (label: string) => Promise<TagDefResult>;
      embedRetag: (projectId: string) => Promise<EmbedResult>;
      startFileDrag: (paths: string[]) => Promise<{ ok: boolean; message?: string }>;
      listCustomResources?: () => Promise<CustomResource[]>;
      addCustomResource?: (name: string) => Promise<CustomResourceResult>;
      updateCustomResource?: (id: string, patch: { name?: string; path?: string }) => Promise<CustomResourceResult>;
      setProjectPath?: (projectId: string, resourcePath: string) => Promise<{ ok: boolean; message?: string; projectId?: string; path?: string }>;
      getProjectConfig?: () => Promise<ProjectConfigView>;
      addProject?: (payload: Record<string, unknown>) => Promise<ProjectConfigResult>;
      updateProject?: (id: string, patch: Record<string, unknown>) => Promise<ProjectConfigResult>;
      deleteProject?: (id: string) => Promise<ProjectConfigResult>;
      agentGetConfig?: () => Promise<AgentConfigView>;
      agentSaveConfig?: (patch: { name?: string; mcpEnabled?: boolean; cliEnabled?: boolean; tagSearchEnabled?: boolean }) => Promise<AgentConfigSaveResult>;
      agentSearchTags?: (query?: string, limit?: number) => Promise<AgentTagSearchResult>;
      /* ---- 语义搜索 / 共享工作集 / 接力动作（主进程新能力，均为可选以兼容旧版） ---- */
      semanticSearch?: (payload: { projectId?: string; query: string; limit?: number; kind?: string }) => Promise<SemanticSearchResponse>;
      workspaceSetSelection?: (payload: { projectId: string; paths: string[] }) => Promise<{ ok: boolean; count?: number; message?: string }>;
      collectionsList?: () => Promise<CollectionsListResult>;
      collectionCreate?: (name: string) => Promise<CollectionCreateResult>;
      collectionCreateRule?: (name: string, rule: CollectionRule) => Promise<CollectionCreateResult>;
      collectionResolve?: (id: string) => Promise<CollectionResolveResult>;
      collectionDelete?: (id: string) => Promise<CollectionDeleteResult>;
      trashUndo?: (id: string) => Promise<TrashUndoResult>;
      setViewState?: (payload: Record<string, unknown>) => Promise<{ ok: boolean; message?: string }>;
      safetyList?: () => Promise<SafetyListResult>;
      safetyPurge?: (id: string) => Promise<SafetyListResult>;
      safetyClearTrash?: () => Promise<SafetyListResult>;
      safetyRestoreBackup?: (payload: { kind: string; name: string }) => Promise<SafetyListResult>;
      relayGetConfig?: () => Promise<RelayConfigResult>;
      relaySaveConfig?: (patch: { tools: RelayTool[] }) => Promise<RelayConfigSaveResult>;
      relayOpenWith?: (toolId: string, paths: string[]) => Promise<RelayActionResult>;
      relayReveal?: (paths: string[]) => Promise<RelayActionResult>;
      relayOpenDefault?: (paths: string[]) => Promise<RelayActionResult>;
    };
  }
}
