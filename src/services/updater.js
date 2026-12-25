'use strict';

const fs = require('fs');
const path = require('path');
const { app, net: electronNet } = require('electron');

const GITHUB_REPO = 'mononocerus/kurisute-launcher';
const LATEST_RELEASE_API = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;
const RELEASES_PAGE_URL = `https://github.com/${GITHUB_REPO}/releases`;

function compareSemver(a, b) {
  const pa = String(a || '0.0.0').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const pb = String(b || '0.0.0').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

function getPatchDir(activeDataDir) {
  return path.join(activeDataDir, 'hot-patch');
}

function getEffectiveVersion(activeDataDir, coreVersion) {
  try {
    const manifestPath = path.join(getPatchDir(activeDataDir), 'manifest.json');
    if (fs.existsSync(manifestPath)) {
      const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      if (m && m.version && compareSemver(m.version, coreVersion) > 0 && compareSemver(coreVersion, m.minCoreVersion || '1.0.0') >= 0) {
        return m.version;
      }
    }
  } catch (_) {}
  return coreVersion;
}

function resolvePatchedFile(activeDataDir, coreVersion, relFromSrc) {
  const defaultPath = path.join(__dirname, '..', relFromSrc);
  try {
    const patchDir = getPatchDir(activeDataDir);
    const manifestPath = path.join(patchDir, 'manifest.json');
    if (fs.existsSync(manifestPath)) {
      const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      if (m && m.version && compareSemver(m.version, coreVersion) > 0 && compareSemver(coreVersion, m.minCoreVersion || '1.0.0') >= 0) {
        const candidate = path.join(patchDir, relFromSrc);
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  } catch (_) {}
  return defaultPath;
}

async function fetchWithFallback(url, headers = {}) {
  const mergedHeaders = {
    'User-Agent': 'kurisute-launcher-updater',
    ...headers
  };

  // Try Electron net.fetch first (uses system proxy if configured), then Node native fetch
  for (const useElectron of [true, false]) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const fn = (useElectron && electronNet && typeof electronNet.fetch === 'function')
        ? electronNet.fetch
        : fetch;
      const resp = await fn(url, { signal: controller.signal, redirect: 'follow', headers: mergedHeaders });
      if (resp.ok) {
        return await resp.text();
      }
      if (resp.status === 404) {
        return null; // No releases published yet
      }
    } catch (_) {
      // Try fallback
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error('无法连接 GitHub（请检查网络或代理设置）');
}

class UpdaterService {
  constructor({ activeDataDir, coreVersion, onStatusChange }) {
    this.activeDataDir = activeDataDir;
    this.coreVersion = coreVersion;
    this.onStatusChange = onStatusChange || (() => {});
    this.state = {
      checking: false,
      applying: false,
      currentVersion: getEffectiveVersion(activeDataDir, coreVersion),
      coreVersion,
      hasUpdate: false,
      canHotUpdate: false,
      latestVersion: null,
      releaseNotes: '',
      hotPatchUrl: null,
      exeDownloadUrl: RELEASES_PAGE_URL,
      releasePageUrl: RELEASES_PAGE_URL,
      error: ''
    };
  }

  getState() {
    return { ...this.state };
  }

  _emit() {
    this.onStatusChange(this.getState());
  }

  async checkForUpdates() {
    if (this.state.checking) return this.getState();
    this.state.checking = true;
    this.state.error = '';
    this._emit();

    try {
      const text = await fetchWithFallback(LATEST_RELEASE_API, {
        Accept: 'application/vnd.github+json'
      });

      if (!text) {
        this.state.hasUpdate = false;
        this.state.latestVersion = this.state.currentVersion;
        return this.getState();
      }

      const rel = JSON.parse(text);
      const latestVer = String(rel.tag_name || '').replace(/^v/i, '');
      const assets = Array.isArray(rel.assets) ? rel.assets : [];
      const patchAsset = assets.find(a => a.name === 'hot-patch.json');
      const exeAsset = assets.find(a => /\.exe$/i.test(a.name || ''));

      const hasUpdate = !!latestVer && compareSemver(latestVer, this.state.currentVersion) > 0;

      this.state.latestVersion = latestVer || this.state.currentVersion;
      this.state.hasUpdate = hasUpdate;
      this.state.canHotUpdate = hasUpdate && !!patchAsset;
      this.state.hotPatchUrl = patchAsset ? patchAsset.browser_download_url : null;
      this.state.exeDownloadUrl = exeAsset ? exeAsset.browser_download_url : (rel.html_url || RELEASES_PAGE_URL);
      this.state.releasePageUrl = rel.html_url || RELEASES_PAGE_URL;
      this.state.releaseNotes = String(rel.body || '').trim().slice(0, 600);
    } catch (e) {
      this.state.error = e.message;
    } finally {
      this.state.checking = false;
      this._emit();
    }
    return this.getState();
  }

  async applyHotUpdate() {
    if (!this.state.canHotUpdate || !this.state.hotPatchUrl) {
      throw new Error('当前没有可用的轻量热更新包');
    }
    this.state.applying = true;
    this.state.error = '';
    this._emit();

    try {
      const raw = await fetchWithFallback(this.state.hotPatchUrl);
      if (!raw) throw new Error('热更新补丁下载失败');
      const patch = JSON.parse(raw);
      if (!patch || !patch.version || !patch.files || typeof patch.files !== 'object') {
        throw new Error('热更新补丁格式无效');
      }
      if (compareSemver(this.coreVersion, patch.minCoreVersion || '1.0.0') < 0) {
        this.state.canHotUpdate = false;
        this._emit();
        throw new Error(`此版本需要升级底层核心（需 v${patch.minCoreVersion}+），请直接下载新版 .exe 覆盖`);
      }

      const patchDir = getPatchDir(this.activeDataDir);
      const stagingDir = path.join(this.activeDataDir, 'hot-patch-staging');
      fs.rmSync(stagingDir, { recursive: true, force: true });
      fs.mkdirSync(stagingDir, { recursive: true });

      for (const [relPath, content] of Object.entries(patch.files)) {
        const normalized = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
        if (path.isAbsolute(normalized) || normalized.includes('..')) {
          throw new Error(`拒绝非法补丁路径: ${relPath}`);
        }
        const outPath = path.join(stagingDir, normalized);
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, String(content), 'utf8');
      }

      fs.writeFileSync(path.join(stagingDir, 'manifest.json'), JSON.stringify({
        version: patch.version,
        minCoreVersion: patch.minCoreVersion || '1.0.0',
        appliedAt: new Date().toISOString()
      }, null, 2), 'utf8');

      // Swap staging -> hot-patch atomically
      fs.rmSync(patchDir, { recursive: true, force: true });
      fs.renameSync(stagingDir, patchDir);

      this.state.currentVersion = patch.version;
      this.state.hasUpdate = false;
      this.state.canHotUpdate = false;
      this._emit();

      // Relaunch launcher to load updated UI/scripts immediately
      setTimeout(() => {
        app.relaunch();
        app.exit(0);
      }, 600);

      return { ok: true, version: patch.version };
    } catch (e) {
      this.state.error = e.message;
      this._emit();
      throw e;
    } finally {
      this.state.applying = false;
      this._emit();
    }
  }
}

module.exports = {
  UpdaterService,
  GITHUB_REPO,
  RELEASES_PAGE_URL,
  getEffectiveVersion,
  resolvePatchedFile
};
