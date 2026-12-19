import { contextBridge, ipcRenderer } from 'electron';
import type { StatePatch } from '../shared/state-patch';
import type { Broadcast, DesktopApi, StreamChunk } from '../shared/types';

const api: DesktopApi = {
  init: () => ipcRenderer.invoke('init'),
  act: (name, ...args) => ipcRenderer.invoke('act', name, ...args),
  onState: (fn) => { ipcRenderer.on('state', (_e, state: Broadcast) => fn(state)); },
  onPatch: (fn) => { ipcRenderer.on('patch', (_e, patch: StatePatch) => fn(patch)); },
  onStream: (fn) => { ipcRenderer.on('stream', (_e, data: StreamChunk) => fn(data)); },
};
contextBridge.exposeInMainWorld('desktop', api);
