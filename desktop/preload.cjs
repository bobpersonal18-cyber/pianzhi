// 给编辑器暴露的桌面端能力。编辑器检测到 window.pianzhiDesktop 就走本机出图，否则走 /api/render。

const { contextBridge, ipcRenderer } = require('electron');

const on = (channel) => (fn) => ipcRenderer.on(channel, (_e, ...args) => fn(...args));

contextBridge.exposeInMainWorld('pianzhiDesktop', {
  platform: process.platform,
  exportPng: (spec, name, page) => ipcRenderer.invoke('pianzhi:export', spec, name, page),
  exportPdf: (spec, name) => ipcRenderer.invoke('pianzhi:export-pdf', spec, name),
  copyPng: (spec, page) => ipcRenderer.invoke('pianzhi:copy', spec, page),
  onPaste: on('pianzhi:paste'),
  onMenuExport: on('pianzhi:menu-export'),
  onMenuExportPdf: on('pianzhi:menu-export-pdf'),
  onMenuCopy: on('pianzhi:menu-copy'),
  onUpdate: on('pianzhi:update'),
  updateState: () => ipcRenderer.invoke('pianzhi:update-state'),
  installUpdate: () => ipcRenderer.invoke('pianzhi:update-install'),
  checkUpdate: () => ipcRenderer.invoke('pianzhi:update-check'),
  ai: {
    settings: () => ipcRenderer.invoke('pianzhi:ai-settings'),
    save: (patch) => ipcRenderer.invoke('pianzhi:ai-save', patch),
    test: (draft) => ipcRenderer.invoke('pianzhi:ai-test', draft),
    models: (draft) => ipcRenderer.invoke('pianzhi:ai-models', draft),
    run: (id, req) => ipcRenderer.invoke('pianzhi:ai-run', id, req),
    stop: (id) => ipcRenderer.invoke('pianzhi:ai-stop', id),
    onChunk: on('pianzhi:ai-chunk'),
    openKeyPage: (provider) => ipcRenderer.invoke('pianzhi:ai-open-key-page', provider),
  },
});
