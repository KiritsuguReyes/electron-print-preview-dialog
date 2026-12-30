import { contextBridge, ipcRenderer } from 'electron';
import { CHANNELS, DIALOG_BRIDGE_KEY } from '../shared/constants';
import type { DialogBridge } from '../shared/types';

const bridge: DialogBridge = {
  init: () => ipcRenderer.invoke(CHANNELS.init),
  getPapers: (destination) => ipcRenderer.invoke(CHANNELS.papers, destination),
  render: (settings) => ipcRenderer.invoke(CHANNELS.render, settings),
  print: (settings) => ipcRenderer.invoke(CHANNELS.print, settings),
  savePdf: (settings) => ipcRenderer.invoke(CHANNELS.savePdf, settings),
  cancel: () => ipcRenderer.invoke(CHANNELS.cancel),
};

contextBridge.exposeInMainWorld(DIALOG_BRIDGE_KEY, bridge);
