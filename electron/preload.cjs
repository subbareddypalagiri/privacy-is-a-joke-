const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('fufNative', {
  isElectron: true,
  platform: process.platform,
  getApiToken: () => ipcRenderer.invoke('fuf:get-api-token'),
  getSystemStatus: () => ipcRenderer.invoke('fuf:get-system-status'),
  enableProtection: (options) => ipcRenderer.invoke('fuf:enable-protection', options || {}),
  disableProtection: () => ipcRenderer.invoke('fuf:disable-protection'),
  quitAndRestore: () => ipcRenderer.invoke('fuf:quit-restore'),
  relaunchAsAdmin: () => ipcRenderer.invoke('fuf:relaunch-admin'),
  openExtensionFolder: () => ipcRenderer.invoke('fuf:open-extension-folder'),
  openExternal: (url) => ipcRenderer.invoke('fuf:open-external', url),
  resetOnboarding: () => ipcRenderer.invoke('fuf:reset-onboarding'),
});
