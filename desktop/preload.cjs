// Safe bridge between the desktop shell and the editor page.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('codexusDesktop', {
  platform: process.platform,
  onOpenFile(cb) {
    ipcRenderer.on('open-file', (_e, payload) => cb(payload));
  },
});
