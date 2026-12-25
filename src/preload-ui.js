'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('launcherAPI', {
  getInitialState: () => ipcRenderer.invoke('app:getInitialState'),
  toggleDrawer: (tab) => ipcRenderer.invoke('ui:toggleDrawer', tab),

  // Game actions
  reloadGame: () => ipcRenderer.invoke('game:reload'),
  goHome: () => ipcRenderer.invoke('game:goHome'),
  toggleMute: () => ipcRenderer.invoke('game:toggleMute'),
  toggleBorderless: (enabled) => ipcRenderer.invoke('game:toggleBorderless', enabled),
  toggleAlwaysOnTop: (enabled) => ipcRenderer.invoke('game:toggleAlwaysOnTop', enabled),
  toggleChinese: (enabled) => ipcRenderer.invoke('game:toggleChinese', enabled),
  openDevTools: () => ipcRenderer.invoke('game:openDevTools'),
  captureScreenshot: (label) => ipcRenderer.invoke('game:screenshot', label),

  // Proxy actions
  updateProxySettings: (patch) => ipcRenderer.invoke('proxy:updateSettings', patch),
  fetchSubscription: (url) => ipcRenderer.invoke('proxy:fetchSubscription', url),
  importProxyFile: () => ipcRenderer.invoke('proxy:importFile'),
  selectNode: (nodeName) => ipcRenderer.invoke('proxy:selectNode', nodeName),
  testNodeDelay: (nodeName) => ipcRenderer.invoke('proxy:testNodeDelay', nodeName),
  testExternalProxy: () => ipcRenderer.invoke('proxy:testExternalProxy'),
  manualSwitchProxy: (enable) => ipcRenderer.invoke('proxy:manualSwitch', enable),

  // Cache actions
  getCacheStats: () => ipcRenderer.invoke('cache:getStats'),
  updateCacheSettings: (patch) => ipcRenderer.invoke('cache:updateSettings', patch),
  chooseDataDir: () => ipcRenderer.invoke('cache:chooseDataDir'),
  resetDataDir: () => ipcRenderer.invoke('cache:resetDataDir'),
  clearAssetCache: () => ipcRenderer.invoke('cache:clearAssets'),
  clearLoginCookies: () => ipcRenderer.invoke('cache:clearCookies'),
  openCacheFolder: () => ipcRenderer.invoke('cache:openFolder'),

  // Performance actions
  getPerfStatus: () => ipcRenderer.invoke('perf:getStatus'),
  updatePerfSettings: (patch) => ipcRenderer.invoke('perf:updateSettings', patch),
  toggleEcoMode: () => ipcRenderer.invoke('perf:toggleEco'),

  // Updater actions
  getUpdaterState: () => ipcRenderer.invoke('updater:getState'),
  checkUpdates: () => ipcRenderer.invoke('updater:check'),
  applyHotUpdate: () => ipcRenderer.invoke('updater:applyHot'),
  openReleaseDownload: () => ipcRenderer.invoke('updater:openDownload'),

  // Push events from main process
  onStateEvent: (channel, cb) => {
    const allowed = ['status:proxy', 'status:cn', 'status:cache', 'status:perf', 'status:updater', 'status:ui'];
    if (!allowed.includes(channel)) return () => {};
    const listener = (_e, data) => cb(data);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  }
});
