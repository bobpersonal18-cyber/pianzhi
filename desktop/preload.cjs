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
});
