// Electron loads .cjs preloads as CommonJS, so `require` is required here.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("mukuyuDesktop", Object.freeze({
  getStatus: () => ipcRenderer.invoke("mukuyu:desktop-status"),
  getSyncSettings: () => ipcRenderer.invoke("mukuyu:desktop-sync-settings:get"),
  setSyncSettings: (input) => ipcRenderer.invoke("mukuyu:desktop-sync-settings:set", input),
  pair: (input) => ipcRenderer.invoke("mukuyu:desktop-pair", input),
  sync: (payload) => ipcRenderer.invoke("mukuyu:desktop-sync", payload),
  unpair: () => ipcRenderer.invoke("mukuyu:desktop-unpair"),
  openExternal: (url) => ipcRenderer.invoke("mukuyu:open-external", url),
}));
