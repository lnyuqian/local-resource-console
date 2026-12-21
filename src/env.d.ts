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

interface FileThumbnailResult {
  ok: boolean;
  dataUrl?: string;
  message?: string;
}

interface OpenAssetResult {
  ok: boolean;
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
}

interface ProjectConfigView {
  custom: ProjectConfigEntry[];
}

interface ProjectConfigResult {
  ok: boolean;
  message?: string;
  config?: ProjectConfigView;
  project?: ProjectConfigEntry;
}

interface EmbedSettingsResult {
  ok: boolean;
  message?: string;
  settings?: { modelPath: string };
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

declare global {
  interface Window {
    api: {
      getAppInfo: () => Promise<AppInfo>;
      copyText: (text: string) => Promise<boolean>;
      minimizeWindow: () => Promise<void>;
      toggleMaximizeWindow: () => Promise<boolean>;
      closeWindow: () => Promise<void>;
      listProjectAssets: (projectId: string) => Promise<ProjectAssets>;
      listFolderAssets: (projectId: string, folderPath: string) => Promise<MediaFile[]>;
      getAssetThumbnail: (filePath: string) => Promise<FileThumbnailResult>;
      openAssetPath: (filePath: string) => Promise<OpenAssetResult>;
      probeProject: (projectId: string) => Promise<ProbeResult>;
      supervisorAction: (projectId: string, action: 'start' | 'stop') => Promise<SupervisorResult>;
      embedStart: () => Promise<EmbedResult>;
      embedPause: () => Promise<EmbedResult>;
      embedStatus: () => Promise<EmbedStatusResult>;
      embedTags: (projectId: string) => Promise<EmbedTagsResult>;
      getEmbedSettings?: () => Promise<EmbedSettingsResult>;
      saveEmbedSettings?: (patch: { modelPath?: string }) => Promise<EmbedSettingsResult>;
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
    };
  }
}
