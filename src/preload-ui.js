'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('launcherAPI', {
  getInitialState: () => ipcRenderer.invoke('app:getInitialState'),
  setAppLanguage: (lang) => ipcRenderer.invoke('app:setLanguage', lang),
  openLanguageMenu: (anchor) => ipcRenderer.invoke('ui:openLanguageMenu', anchor),
  setZhStyle: (style) => ipcRenderer.invoke('app:setZhStyle', style),
  toggleDrawer: (tab) => ipcRenderer.invoke('ui:toggleDrawer', tab),
  showGameToast: (msg, kind, durationMs) => ipcRenderer.invoke('ui:showGameToast', msg, kind, durationMs),

  // Game & translation actions
  reloadGame: () => ipcRenderer.invoke('game:reload'),
  goHome: () => ipcRenderer.invoke('game:goHome'),
  toggleMute: () => ipcRenderer.invoke('game:toggleMute'),
  translateScreen: () => ipcRenderer.invoke('translate:screen'),
  rejectTranslation: () => ipcRenderer.invoke('translate:reject'),
  getTranslateMemoryStats: () => ipcRenderer.invoke('translate:getMemoryStats'),
  clearTranslateMemory: () => ipcRenderer.invoke('translate:clearMemory'),
  openTranslateMemoryFile: () => ipcRenderer.invoke('translate:openMemoryFile'),
  updateTranslatorSettings: (patch) => ipcRenderer.invoke('translate:updateSettings', patch),

  // Proxy actions
  updateProxySettings: (patch) => ipcRenderer.invoke('proxy:updateSettings', patch),
  fetchSubscription: (url) => ipcRenderer.invoke('proxy:fetchSubscription', url),
  selectNode: (nodeName) => ipcRenderer.invoke('proxy:selectNode', nodeName),
  testNodeDelay: (nodeName) => ipcRenderer.invoke('proxy:testNodeDelay', nodeName),
  manualSwitchProxy: (enable) => ipcRenderer.invoke('proxy:manualSwitch', enable),

  // Cache actions
  getCacheStats: () => ipcRenderer.invoke('cache:getStats'),
  updateCacheSettings: (patch) => ipcRenderer.invoke('cache:updateSettings', patch),
  chooseDataDir: () => ipcRenderer.invoke('cache:chooseDataDir'),
  resetDataDir: () => ipcRenderer.invoke('cache:resetDataDir'),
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
    const allowed = ['status:proxy', 'status:cache', 'status:perf', 'status:translate', 'status:updater', 'status:ui'];
    if (!allowed.includes(channel)) return () => {};
    const listener = (_e, data) => cb(data);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  }
});
