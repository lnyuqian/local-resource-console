import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('api', {
  getAppInfo: () => ipcRenderer.invoke('app:get-info'),
  copyText: (text: string) => ipcRenderer.invoke('clipboard:write', text),
  minimizeWindow: () => ipcRenderer.invoke('window:minimize'),
  toggleMaximizeWindow: () => ipcRenderer.invoke('window:toggle-maximize'),
  closeWindow: () => ipcRenderer.invoke('window:close'),
  probeComfyImg: () => ipcRenderer.invoke('probe:comfy-img'),
  listProjectAssets: (projectId: string) => ipcRenderer.invoke('assets:list-project', projectId),
  listFolderAssets: (projectId: string, folderPath: string) =>
    ipcRenderer.invoke('assets:list-folder', projectId, folderPath),
  getAssetThumbnail: (filePath: string) => ipcRenderer.invoke('assets:thumbnail', filePath),
  openAssetPath: (filePath: string) => ipcRenderer.invoke('assets:open-file', filePath),
  probeProject: (projectId: string) => ipcRenderer.invoke('supervisor:probe', projectId),
  supervisorAction: (projectId: string, action: 'start' | 'stop', payload?: { script?: string; port?: string; model?: string }) =>
    ipcRenderer.invoke('supervisor:action', projectId, action, payload),
  embedStart: () => ipcRenderer.invoke('embed:start'),
  embedPause: () => ipcRenderer.invoke('embed:pause'),
  embedStatus: () => ipcRenderer.invoke('embed:status'),
  embedTags: (projectId: string) => ipcRenderer.invoke('embed:tags', projectId),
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
  saveBuiltinProject: (id: string, patch: Record<string, unknown>) => ipcRenderer.invoke('projects:save-builtin', id, patch),
  addProject: (payload: Record<string, unknown>) => ipcRenderer.invoke('projects:add', payload),
  updateProject: (id: string, patch: Record<string, unknown>) => ipcRenderer.invoke('projects:update', id, patch),
  deleteProject: (id: string) => ipcRenderer.invoke('projects:delete', id),
  agentGetConfig: () => ipcRenderer.invoke('agent:get-config'),
  agentSaveConfig: (patch: { name?: string; mcpEnabled?: boolean; cliEnabled?: boolean; tagSearchEnabled?: boolean }) =>
    ipcRenderer.invoke('agent:save-config', patch),
  agentSearchTags: (query?: string, limit?: number) => ipcRenderer.invoke('agent:search-tags', query ?? '', limit ?? 10),
});
