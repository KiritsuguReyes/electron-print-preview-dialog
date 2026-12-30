// Runs sandboxed in the app's pages: it may only import `electron`.
import { contextBridge, ipcRenderer } from 'electron';
import { BRIDGE_KEY, CHANNELS } from '../shared/constants';
import type { PrintPreviewBridge } from '../shared/types';

const bridge: PrintPreviewBridge = {
  open: (request) => ipcRenderer.invoke(CHANNELS.open, request),
  getPrinters: () => ipcRenderer.invoke(CHANNELS.printers),
};

if (process.contextIsolated) {
  contextBridge.exposeInMainWorld(BRIDGE_KEY, bridge);
} else {
  (globalThis as Record<string, unknown>)[BRIDGE_KEY] = bridge;
}
