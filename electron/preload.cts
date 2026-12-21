import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('api', {
  getAppInfo: () => ipcRenderer.invoke('app:get-info'),
  copyText: (text: string) => ipcRenderer.invoke('clipboard:write', text),
  minimizeWindow: () => ipcRenderer.invoke('window:minimize'),
  toggleMaximizeWindow: () => ipcRenderer.invoke('window:toggle-maximize'),
  closeWindow: () => ipcRenderer.invoke('window:close'),
  listProjectAssets: (projectId: string) => ipcRenderer.invoke('assets:list-project', projectId),
  listFolderAssets: (projectId: string, folderPath: string) =>
    ipcRenderer.invoke('assets:list-folder', projectId, folderPath),
  getAssetThumbnail: (filePath: string) => ipcRenderer.invoke('assets:thumbnail', filePath),
  openAssetPath: (filePath: string) => ipcRenderer.invoke('assets:open-file', filePath),
  probeProject: (projectId: string) => ipcRenderer.invoke('supervisor:probe', projectId),
  supervisorAction: (projectId: string, action: 'start' | 'stop') =>
    ipcRenderer.invoke('supervisor:action', projectId, action),
  embedStart: () => ipcRenderer.invoke('embed:start'),
  embedPause: () => ipcRenderer.invoke('embed:pause'),
  embedStatus: () => ipcRenderer.invoke('embed:status'),
  embedTags: (projectId: string) => ipcRenderer.invoke('embed:tags', projectId),
  getEmbedSettings: () => ipcRenderer.invoke('embed:get-settings'),
  saveEmbedSettings: (patch: { modelPath?: string }) => ipcRenderer.invoke('embed:save-settings', patch),
  rescanWorkflows: (projectId: string) => ipcRenderer.invoke('workflows:rescan', projectId),
  startFileDrag: (paths: string[]) => ipcRenderer.invoke('file:start-drag', paths),
  tagDefs: () => ipcRenderer.invoke('tags:defs'),
  tagSaveDef: (tag: { label: string; prototype: string; group: 'visual' | 'audio' }, threshold?: number) =>
    ipcRenderer.invoke('tags:save', tag, threshold),
  tagDeleteDef: (label: string) => ipcRenderer.invoke('tags:delete', label),
  embedRetag: (projectId: string) => ipcRenderer.invoke('embed:retag', projectId),
  listCustomResources: () => ipcRenderer.invoke('custom:list'),
  addCustomResource: (name: string) => ipcRenderer.invoke('custom:add', name),
  updateCustomResource: (id: string, patch: { name?: string; path?: string }) => ipcRenderer.invoke('custom:update', id, patch),
  setProjectPath: (projectId: string, resourcePath: string) => ipcRenderer.invoke('project:set-path', projectId, resourcePath),
  getProjectConfig: () => ipcRenderer.invoke('projects:get'),
  addProject: (payload: Record<string, unknown>) => ipcRenderer.invoke('projects:add', payload),
  updateProject: (id: string, patch: Record<string, unknown>) => ipcRenderer.invoke('projects:update', id, patch),
  deleteProject: (id: string) => ipcRenderer.invoke('projects:delete', id),
  agentGetConfig: () => ipcRenderer.invoke('agent:get-config'),
  agentSaveConfig: (patch: { name?: string; mcpEnabled?: boolean; cliEnabled?: boolean; tagSearchEnabled?: boolean }) =>
    ipcRenderer.invoke('agent:save-config', patch),
  agentSearchTags: (query?: string, limit?: number) => ipcRenderer.invoke('agent:search-tags', query ?? '', limit ?? 10),
  semanticSearch: (payload: { projectId?: string; query: string; limit?: number; kind?: string }) =>
    ipcRenderer.invoke('semantic:search', payload),
  workspaceSetSelection: (payload: { projectId: string; paths: string[] }) =>
    ipcRenderer.invoke('workspace:set-selection', payload),
  collectionsList: () => ipcRenderer.invoke('collections:list'),
  collectionCreate: (name: string) => ipcRenderer.invoke('collections:create', name),
  collectionDelete: (id: string) => ipcRenderer.invoke('collections:delete', id),
  relayGetConfig: () => ipcRenderer.invoke('relay:get-config'),
  relaySaveConfig: (patch: { tools: unknown[] }) => ipcRenderer.invoke('relay:save-config', patch),
  relayOpenWith: (toolId: string, paths: string[]) => ipcRenderer.invoke('relay:open-with', toolId, paths),
  relayReveal: (paths: string[]) => ipcRenderer.invoke('relay:reveal', paths),
  relayOpenDefault: (paths: string[]) => ipcRenderer.invoke('relay:open-default', paths),
});
