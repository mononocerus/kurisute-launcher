'use strict';

const fs = require('fs');
const path = require('path');

const STATIC_EXT_RE = /\.(wasm|data|unityweb|bundle|ab|assets|png|jpg|jpeg|webp|gif|svg|mp3|ogg|wav|m4a|mp4|webm|ttf|otf|woff2?|bin|gz|br|js|css|json)(\?.*)?$/i;
const DYNAMIC_SKIP_RE = /(api|login|auth|token|session|payment|buy|purchase|heartbeat|ping|servertime|version\.json|manifest\.json|config\.json)/i;

function calcDirStats(dirPath) {
  let files = 0;
  let bytes = 0;
  if (!fs.existsSync(dirPath)) return { files, bytes };
  const stack = [dirPath];
  while (stack.length) {
    const cur = stack.pop();
    let entries;
    try { entries = fs.readdirSync(cur, { withFileTypes: true }); } catch { continue; }
    for (const ent of entries) {
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) {
        stack.push(full);
      } else if (ent.isFile()) {
        try {
          bytes += fs.statSync(full).size;
          files++;
        } catch {}
      }
    }
  }
  return { files, bytes };
}

class CacheManager {
  constructor({ userDataPath, configStore, onStatsChange }) {
    this.userDataPath = userDataPath;
    this.configStore = configStore;
    this.onStatsChange = onStatsChange || (() => {});
    this.gameSession = null;

    this.sessionHits = 0;
    this.sessionMisses = 0;
    this.sessionSavedBytes = 0;
    this.sessionDownloadedBytes = 0;
    this._lastEmitAt = 0;
  }

  attachSession(gameSession) {
    this.gameSession = gameSession;

    const GAME_ASSET_URLS = [
      'https://d1yl2keu90rg3.cloudfront.net/*',
      'https://games.mofushippo.com/*'
    ];

    // 1. Force long-term caching on static Unity/game assets
    gameSession.webRequest.onHeadersReceived(
      { urls: GAME_ASSET_URLS },
      (details, callback) => {
        const cfg = this.configStore.get().cache;
        if (!cfg.enabled || !cfg.forceLongCache || details.method !== 'GET' || details.statusCode !== 200) {
          callback({ responseHeaders: details.responseHeaders });
          return;
        }
        const url = details.url || '';
        if (STATIC_EXT_RE.test(url) && !DYNAMIC_SKIP_RE.test(url)) {
          const headers = { ...details.responseHeaders };
          for (const k of Object.keys(headers)) {
            if (/^(cache-control|pragma|expires)$/i.test(k)) {
              delete headers[k];
            }
          }
          headers['Cache-Control'] = ['public, max-age=31536000, immutable'];
          callback({ responseHeaders: headers });
          return;
        }
        callback({ responseHeaders: details.responseHeaders });
      }
    );

    // 2. Track cache hits vs network downloads for user visibility
    gameSession.webRequest.onCompleted(
      { urls: GAME_ASSET_URLS },
      (details) => {
        if (details.statusCode !== 200) return;
        let len = 0;
        if (details.responseHeaders) {
          for (const [k, v] of Object.entries(details.responseHeaders)) {
            if (k.toLowerCase() === 'content-length' && Array.isArray(v) && v[0]) {
              len = parseInt(v[0], 10) || 0;
              break;
            }
          }
        }
        if (details.fromCache) {
          this.sessionHits++;
          this.sessionSavedBytes += len;
        } else {
          this.sessionMisses++;
          this.sessionDownloadedBytes += len;
        }
        const now = Date.now();
        if (now - this._lastEmitAt > 1200) {
          this._lastEmitAt = now;
          this.onStatsChange(this.getStats());
        }
      }
    );
  }

  getCacheDirs() {
    const partDir = path.join(this.userDataPath, 'Partitions', 'game');
    return {
      partitionDir: partDir,
      httpCacheDir: path.join(partDir, 'Cache'),
      webStorageDir: path.join(partDir, 'WebStorage'),
      indexedDbDir: path.join(partDir, 'IndexedDB'),
      gpuCacheDir: path.join(partDir, 'GPUCache'),
      patchedBundlesDir: path.join(this.userDataPath, 'patched-bundles')
    };
  }

  getStats() {
    const dirs = this.getCacheDirs();
    const httpStats = calcDirStats(dirs.httpCacheDir);
    const webStorageStats = calcDirStats(dirs.webStorageDir);
    const idbStats = calcDirStats(dirs.indexedDbDir);
    const gpuStats = calcDirStats(dirs.gpuCacheDir);
    const patchedStats = calcDirStats(dirs.patchedBundlesDir);
    const cacheCfg = this.configStore.get().cache;
    const maxSizeGB = Math.max(2, Math.min(10, Number(cacheCfg.maxSizeGB) || 6));
    return {
      enabled: cacheCfg.enabled,
      forceLongCache: cacheCfg.forceLongCache,
      maxSizeGB,
      maxSizeBytes: maxSizeGB * 1024 * 1024 * 1024,
      httpCacheBytes: httpStats.bytes,
      httpCacheFiles: httpStats.files,
      indexedDbBytes: webStorageStats.bytes + idbStats.bytes,
      patchedBundlesBytes: patchedStats.bytes,
      totalDiskBytes: httpStats.bytes + webStorageStats.bytes + idbStats.bytes + gpuStats.bytes + patchedStats.bytes,
      sessionHits: this.sessionHits,
      sessionMisses: this.sessionMisses,
      sessionSavedBytes: this.sessionSavedBytes,
      sessionDownloadedBytes: this.sessionDownloadedBytes,
      dataDir: this.userDataPath,
      cacheDir: dirs.partitionDir
    };
  }

  async clearAssetCache() {
    if (!this.gameSession) return;
    await this.gameSession.clearCache();
    // Also clear UnityCache IndexedDB without touching login cookies
    for (const origin of ['https://d1yl2keu90rg3.cloudfront.net', 'https://games.mofushippo.com']) {
      await this.gameSession.clearStorageData({
        origin,
        storages: ['indexdb', 'cachestorage']
      });
    }
    this.sessionHits = 0;
    this.sessionMisses = 0;
    this.sessionSavedBytes = 0;
    this.sessionDownloadedBytes = 0;
    const stats = this.getStats();
    this.onStatsChange(stats);
    return stats;
  }

  async clearLoginCookies() {
    if (!this.gameSession) return;
    await this.gameSession.clearStorageData({
      storages: ['cookies', 'localstorage']
    });
  }
}

module.exports = { CacheManager };
