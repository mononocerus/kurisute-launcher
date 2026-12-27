'use strict';

const {
  app,
  BrowserWindow,
  WebContentsView,
  session,
  protocol,
  Menu,
  shell,
  globalShortcut,
  dialog
} = require('electron');
const path = require('path');
const fs = require('fs');
const { AccountStore } = require('./services/account-store');

const {
  UpdaterService,
  resolvePatchedFile
} = require('./services/updater');

const GAME_URL = 'https://play.games.dmm.co.jp/game/charsapple_x_879635';
const CHROME_VER = (process.versions && process.versions.chrome) ? process.versions.chrome : '130.0.0.0';
const CHROME_MAJOR = CHROME_VER.split('.')[0] || '130';
const CHROME_UA = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_MAJOR}.0.0.0 Safari/537.36`;
const TOOLBAR_HEIGHT = 42;
const DRAWER_WIDTH = 380;

app.userAgentFallback = CHROME_UA;

// ============ Portable Same-Drive Data & Cache Directory Setup (runs before app.whenReady) ============
function getAppBaseDir() {
  if (process.env.PORTABLE_EXECUTABLE_DIR) {
    return process.env.PORTABLE_EXECUTABLE_DIR;
  }
  if (app.isPackaged) {
    return path.dirname(process.execPath);
  }
  return path.resolve(__dirname, '..');
}

const APP_BASE_DIR = getAppBaseDir();
const DEFAULT_PORTABLE_DATA_DIR = path.join(APP_BASE_DIR, 'launcher_data');
const PATH_POINTER_FILE = path.join(APP_BASE_DIR, 'launcher_storage.json');

function resolveActiveDataDir() {
  try {
    if (fs.existsSync(PATH_POINTER_FILE)) {
      const ptr = JSON.parse(fs.readFileSync(PATH_POINTER_FILE, 'utf8'));
      if (ptr && typeof ptr.dataDir === 'string' && ptr.dataDir.trim()) {
        return path.resolve(ptr.dataDir.trim());
      }
    }
  } catch (_) {}
  return DEFAULT_PORTABLE_DATA_DIR;
}

const LEGACY_APPDATA_DIR = app.getPath('userData');
const ACTIVE_DATA_DIR = resolveActiveDataDir();

// One-time seamless migration from legacy C-drive AppData to portable same-drive folder
(function migrateLegacyAppDataIfNeeded() {
  try {
    const newCfg = path.join(ACTIVE_DATA_DIR, 'launcher-config.json');
    const oldCfg = path.join(LEGACY_APPDATA_DIR, 'launcher-config.json');
    if (
      path.resolve(ACTIVE_DATA_DIR).toLowerCase() !== path.resolve(LEGACY_APPDATA_DIR).toLowerCase() &&
      !fs.existsSync(newCfg) &&
      fs.existsSync(oldCfg)
    ) {
      fs.mkdirSync(ACTIVE_DATA_DIR, { recursive: true });
      fs.cpSync(LEGACY_APPDATA_DIR, ACTIVE_DATA_DIR, { recursive: true, force: true });
      if (fs.existsSync(newCfg)) {
        // Free C-drive AppData after verified copy
        try { fs.rmSync(LEGACY_APPDATA_DIR, { recursive: true, force: true }); } catch (_) {}
        console.log('[Storage] 已自动将旧数据与缓存从 C 盘迁移至:', ACTIVE_DATA_DIR);
      }
    }
  } catch (e) {
    console.warn('[Storage] 迁移旧目录跳过:', e.message);
  }
})();

fs.mkdirSync(ACTIVE_DATA_DIR, { recursive: true });
app.setPath('userData', ACTIVE_DATA_DIR);

// Ensure hot-patched scripts outside app.asar can resolve bundled dependencies (e.g. js-yaml, opencc-js)
const Module = require('module');
const BUNDLED_NODE_MODULES = path.join(__dirname, '..', 'node_modules');
const existingNodePath = process.env.NODE_PATH ? process.env.NODE_PATH.split(path.delimiter).filter(Boolean) : [];
if (!existingNodePath.includes(BUNDLED_NODE_MODULES)) {
  existingNodePath.push(BUNDLED_NODE_MODULES);
  process.env.NODE_PATH = existingNodePath.join(path.delimiter);
  if (typeof Module._initPaths === 'function') Module._initPaths();
}
if (Array.isArray(Module.globalPaths) && !Module.globalPaths.includes(BUNDLED_NODE_MODULES)) {
  Module.globalPaths.push(BUNDLED_NODE_MODULES);
}

const CORE_VERSION = app.getVersion();

function requirePatched(relFromSrc) {
  const defaultPath = path.join(__dirname, relFromSrc);
  const targetPath = resolvePatchedFile(ACTIVE_DATA_DIR, CORE_VERSION, relFromSrc);
  if (targetPath === defaultPath) return require(defaultPath);
  try {
    return require(targetPath);
  } catch (err) {
    console.error(`[HotPatch] Failed to load ${relFromSrc} from hot-patch, rolling back:`, err && err.message ? err.message : err);
    try {
      const manifestPath = path.join(ACTIVE_DATA_DIR, 'hot-patch', 'manifest.json');
      if (fs.existsSync(manifestPath)) fs.unlinkSync(manifestPath);
    } catch (_) {}
    return require(defaultPath);
  }
}

const { ConfigStore } = requirePatched('services/config-store.js');
const { ProxyManager } = requirePatched('services/proxy-manager.js');
const { CacheManager } = requirePatched('services/cache-manager.js');
const { TranslatorService } = requirePatched('services/translator.js');
const {
  LocalizationPatcher,
  PATCH_SCHEME,
  R18_RES_BASE
} = requirePatched('services/localization-patcher.js');
const {
  buildCombinedInjectSource,
  buildGameToastScript,
  buildTranslationOverlayScript
} = requirePatched('services/game-scripts.js');
const { AutoRunner } = requirePatched('services/auto-runner.js');
const { GrowthTracker } = requirePatched('services/growth-tracker.js');
const { TowerHelper, buildTowerOverlayScript } = requirePatched('services/tower-helper.js');
const { QuestHelper, buildQuestOverlayScript } = requirePatched('services/quest-helper.js');
const { GachaHelper, buildGachaAnalysisModalScript } = requirePatched('services/gacha-helper.js');

protocol.registerSchemesAsPrivileged([
  {
    scheme: PATCH_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      bypassCSP: true
    }
  }
]);

const TRACKER_BLOCK_PATTERNS = [
  '*://analytics.tiktok.com/*',
  '*://connect.facebook.net/*',
  '*://ob.healthroundprince.com/*',
  '*://dmmgames.hashtag.zetacx.net/*',
  '*://ssgtm.trac.i3.dmm.co.jp/*',
  '*://www.googletagmanager.com/*',
  '*://www.google-analytics.com/*',
  '*://*.doubleclick.net/*',
  '*://*.googlesyndication.com/*',
  '*://*.criteo.com/*',
  '*://*.criteo.net/*',
  '*://*.im-apps.net/*',
  '*://*.intimate-merger.com/*'
];

// Read user's configured cache size (2 ~ 10 GB, default 6 GB) before Chromium initializes disk cache
let configuredMaxGB = 6;
try {
  const earlyCfgPath = path.join(ACTIVE_DATA_DIR, 'launcher-config.json');
  if (fs.existsSync(earlyCfgPath)) {
    const parsed = JSON.parse(fs.readFileSync(earlyCfgPath, 'utf8'));
    if (parsed && parsed.cache && parsed.cache.maxSizeGB) {
      configuredMaxGB = Math.max(2, Math.min(10, Number(parsed.cache.maxSizeGB) || 6));
    }
  }
} catch (_) {}

// Disable cross-origin iframe process isolation so backgroundThrottling=false works inside Unity iframe
app.commandLine.appendSwitch(
  'disable-features',
  'OutOfOrigins,ProcessPerSite,SitePerProcess,IsolateOrigins,ForceSiteProcess,ForceIsolationProcess,SiteIsolationForCrossSiteIFrames'
);
app.commandLine.appendSwitch('disable-site-isolation-trials');
// Enable hardware GPU rasterization & set Chromium HTTP disk cache size to user's chosen limit (2 ~ 10 GB)
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('disk-cache-size', String(configuredMaxGB * 1024 * 1024 * 1024));

// All launchers share the registry and common preferences. The game partition, IPC,
// battle state and proxy processes are owned by one launcher window at a time.
let accountStore, preferences;
const launchers = new Map();
let accountAction = false;
let applyingUpdate = false;

function accountList(activeId) {
  return {
    activeId,
    accounts: accountStore.data.accounts.map(a => ({ ...a, running: launchers.has(a.id) }))
  };
}

function notifyAccounts() {
  for (const [id, launcher] of launchers) launcher.update(accountList(id));
}

async function openLauncher(accountId) {
  accountStore.checkId(accountId);
  const existing = launchers.get(accountId);
  if (existing) {
    if (existing.closing) throw new Error('该账号正在关闭，请稍后再试');
    existing.focus();
    return;
  }
  const runtime = buildLauncher(accountId);
  launchers.set(accountId, runtime);
  try {
    await runtime.start();
    notifyAccounts();
  } catch (error) {
    runtime.close();
    throw error;
  }
}

function buildLauncher(accountId) {
const runtime = {
  closing: false,
  start,
  close() {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.destroy();
    else cleanup();
  },
  update(data) {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const label = data.accounts.find(a => a.id === accountId)?.name;
    mainWindow.setTitle('クリステの遺宝X 增强登陆器 · ' + label);
    sendUiEvent('status:accounts', data);
  },
  focus() {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    if (gameView) gameView.webContents.setAudioMuted(isMuted);
  },
  visible: () => mainWindow?.isVisible(),
  hide() {
    mainWindow?.hide();
    if (gameView) gameView.webContents.setAudioMuted(true);
  },
  stopProxy() { proxyManager?.terminate(); }
};

function cleanup() {
  if (runtime.closing) return;
  runtime.closing = true;
  clearTimeout(gameEnteredTimer);
  clearTimeout(updateTimer);
  if (autoRunner?.running) autoRunner.stop('账号窗口已关闭');
  if (gameView && !gameView.webContents.isDestroyed()) {
    detachGameInjections(gameView);
    gameView.webContents.close();
  }
  gameView = null;
  mainWindow = null;
  cacheManager?.dispose();
  if (gameSession) {
    gameSession.protocol.unhandle(PATCH_SCHEME);
    gameSession.webRequest.onBeforeRequest(null);
    gameSession.webRequest.onBeforeSendHeaders(null);
    gameSession.webRequest.onHeadersReceived(null);
    gameSession.webRequest.onCompleted(null);
    gameSession.setPermissionRequestHandler(null);
    gameSession.flushStorageData();
  }
  proxyManager?.terminate();
  Promise.allSettled([
    gameSession?.cookies.flushStore(),
    gameSession?.setProxy({ mode: 'direct' }),
    proxyManager?.dispose()
  ]).finally(() => {
    launchers.delete(accountId);
    notifyAccounts();
  });
}

let gameSession, updateTimer;
let mainWindow = null;
let gameView = null;
let configStore = null;
let autoStore = null;
let proxyManager = null;
let cacheManager = null;
let translatorService = null;
let localizationPatcher = null;
let updaterService = null;
let autoRunner = null;
let growthTracker = null;
let towerHelper = null;
let questHelper = null;
let gachaHelper = null;

let drawerTab = null; // null | 'proxy' | 'perf'
let toolbarHidden = false;
let isMuted = false;
let ecoManual = false;
let isWindowBg = false;
let blockedTrackersCount = 0;
let gameEnteredTimer = null;
let perfStatus = { fps: 0, targetFps: 30, dpr: 1.0, isBackground: false, ecoManual: false, blockedTrackersCount: 0 };

function getMihomoExePath() {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'bin', 'mihomo.exe');
  }
  return path.join(__dirname, '..', 'bin', 'mihomo.exe');
}

function sendUiEvent(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function layoutGameView() {
  if (!mainWindow || !gameView || mainWindow.isDestroyed() || mainWindow.isMinimized()) return;
  const [contentW, contentH] = mainWindow.getContentSize();
  if (contentW < 200 || contentH < 150) return;
  const topY = (toolbarHidden || mainWindow.isFullScreen()) ? 0 : TOOLBAR_HEIGHT;
  const rightW = (drawerTab && !toolbarHidden && !mainWindow.isFullScreen()) ? DRAWER_WIDTH : 0;
  gameView.setBounds({
    x: 0,
    y: topY,
    width: Math.max(320, contentW - rightW),
    height: Math.max(240, contentH - topY)
  });
}

function getInjectSource() {
  const cfg = configStore.get();
  return buildCombinedInjectSource({
    borderlessEnabled: true,
    performance: cfg.performance
  });
}

function showGameToast(message, kind = 'info', durationMs = 2800) {
  if (!gameView || !gameView.webContents) return;
  try {
    const script = buildGameToastScript(message, kind, durationMs);
    gameView.webContents.mainFrame.executeJavaScript(script).catch(() => {});
  } catch (_) {}
}

function normalizeAppMode(mode) {
  if (mode === 'en' || mode === 'orig') return mode;
  return 'zh';
}

async function runFullScreenTranslate() {
  if (!gameView) return { ok: false, error: 'Game view not ready' };
  // If overlay is already visible, pressing F8 / clicking Translate closes it and restores original (already saved!)
  try {
    const hadOverlay = await gameView.webContents.mainFrame.executeJavaScript(`
      (function(){
        var el = document.getElementById('__crystal-trans-overlay');
        if (el) { el.remove(); return true; }
        return false;
      })();
    `);
    if (hadOverlay) {
      sendUiEvent('status:translate', { busy: false, dismissed: true, memoryStats: translatorService.getMemoryStats() });
      return { ok: true, dismissed: true };
    }
  } catch (_) {}

  const mode = normalizeAppMode(configStore.get().appLanguage);
  const targetLang = mode === 'en' ? 'en' : 'zh';
  const imageOnly = mode === 'zh';
  sendUiEvent('status:translate', { busy: true });
  showGameToast(
    mode === 'en'
      ? 'Scanning & translating screen...'
      : (mode === 'zh' ? '正在识别并翻译图片中的日文...' : '正在识别并翻译当前画面...'),
    'busy',
    15000
  );

  try {
    const res = await translatorService.translateGameScreen(gameView, targetLang, { imageOnly });
    if (!res.items || res.items.length === 0) {
      showGameToast(
        mode === 'en'
          ? 'No Japanese text detected on current screen'
          : (mode === 'zh' ? '当前画面未检测到需要翻译的日文图片文本' : '当前画面未识别到需要翻译的日文文本'),
        'info',
        3000
      );
      sendUiEvent('status:translate', { busy: false, count: 0, memoryStats: translatorService.getMemoryStats() });
      return { ok: true, count: 0 };
    }
    const overlayScript = buildTranslationOverlayScript(res.items, targetLang);
    await gameView.webContents.mainFrame.executeJavaScript(overlayScript);
    sendUiEvent('status:translate', { busy: false, count: res.count, memoryStats: res.memoryStats });
    return { ok: true, count: res.count };
  } catch (e) {
    const errMsg = String(e.message || e);
    console.error('[Translator] translateGameScreen failed:', errMsg);
    const displayErr = errMsg === 'NO_JA_OCR_PACK'
      ? (mode === 'en'
          ? 'Windows Japanese OCR pack not installed (Settings -> Time & Language)'
          : '未检测到 Windows 日语 OCR 组件，请在系统「设置 → 时间和语言 → 添加日语」安装')
      : (mode === 'en' ? `Translation failed: ${errMsg}` : `翻译失败：${errMsg}`);
    showGameToast(displayErr, 'error', 4500);
    sendUiEvent('status:translate', { busy: false, error: errMsg });
    return { ok: false, error: errMsg };
  }
}

async function rejectTranslationOverlay() {
  if (!gameView) return { ok: false };
  let hadOverlay = false;
  try {
    hadOverlay = await gameView.webContents.mainFrame.executeJavaScript(`
      (function(){
        var el = document.getElementById('__crystal-trans-overlay');
        if (el) { el.remove(); return true; }
        return false;
      })();
    `);
  } catch (_) {}
  if (!hadOverlay) return { ok: false };

  const res = translatorService.rejectLastTranslation();
  const mode = normalizeAppMode(configStore.get().appLanguage);
  showGameToast(
    mode === 'en'
      ? `Deleted ${res.removed} translation(s) & restored original. Switch API/engine in Settings and press F8 to retry.`
      : `已删除本页 ${res.removed} 条译文并恢复原文；可在「性能与存储」更换翻译接口或平台后按 F8 重新翻译`,
    'info',
    4500
  );
  sendUiEvent('status:translate', { busy: false, rejected: true, removed: res.removed, memoryStats: res.stats });
  return { ok: true, removed: res.removed };
}

function pushPerfToGameFrames() {
  if (!gameView) return;
  const perf = configStore.get().performance;
  const payload = JSON.stringify({
    fgFps: perf.fgFps,
    bgFps: perf.bgFps,
    isBackground: isWindowBg,
    ecoManual
  });
  try {
    const frames = gameView.webContents.mainFrame.framesInSubtree;
    for (const f of frames) {
      if (!f.url || !isUnityGameFrameUrl(f.url)) continue;
      f.executeJavaScript(`window.__crystalUpdatePerf && window.__crystalUpdatePerf(${payload});`).catch(() => {});
    }
  } catch (_) {}
  perfStatus = {
    ...perfStatus,
    isBackground: isWindowBg,
    ecoManual,
    blockedTrackersCount,
    config: perf
  };
  sendUiEvent('status:perf', perfStatus);
}

async function captureGameScreenshot(label = 'game') {
  if (!gameView) throw new Error('游戏视图未就绪');
  const img = await gameView.webContents.capturePage();
  if (img.isEmpty()) throw new Error('截图失败，游戏画面为空');
  const dir = path.join(ACTIVE_DATA_DIR, 'screenshots');
  fs.mkdirSync(dir, { recursive: true });
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const filePath = path.join(dir, `${ts}_${label}.png`);
  fs.writeFileSync(filePath, img.toPNG());
  const size = img.getSize();
  return { filePath, width: size.width, height: size.height };
}

let cdpAttached = false;
let netSniffer = null;
if (process.env.KURISUTE_SNIFF === '1') {
  try {
    const snifferPath = path.join(__dirname, '..', 'local_notes', 'net-sniffer.js');
    if (fs.existsSync(snifferPath)) {
      netSniffer = require(snifferPath).createSniffer();
    }
  } catch (e) {
    console.warn('[Sniffer] load failed:', e.message);
  }
}

function isUnityGameFrameUrl(url) {
  if (!url) return false;
  return /^https:\/\/(games\.mofushippo\.com\/CryWebAws\/|[^/]+\.cloudfront\.net\/.*\/webgl\/)/i.test(url);
}

function isGameRelatedUrl(url) {
  if (!url) return false;
  return /^https:\/\/(play\.games\.dmm\.co\.jp\/game\/charsapple_x_879635|osapi\.games\.dmm\.com\/gadgets\/ifr|games\.mofushippo\.com\/|[^/]+\.cloudfront\.net\/)/i.test(url);
}

function detachGameInjections(view) {
  try {
    if (!view) return;
    const dbg = view.webContents.debugger;
    if (dbg.isAttached()) dbg.detach();
  } catch (_) {}
  cdpAttached = false;
}

async function attachGameInjections(view) {
  if (!view || cdpAttached) return;
  try {
    const dbg = view.webContents.debugger;
    if (!dbg.isAttached()) dbg.attach('1.3');
    cdpAttached = true;
    const { targetInfo: owner } = await dbg.sendCommand('Target.getTargetInfo');
    await dbg.sendCommand('Target.setDiscoverTargets', { discover: true });

    const injectInto = async (targetId, url, contextId) => {
      // Discovery includes other accounts' pages and out-of-process frames.
      if (targetId !== owner.targetId && (!owner.browserContextId || contextId !== owner.browserContextId)) return;
      try {
        if (url && !isGameRelatedUrl(url)) return;
        const { sessionId } = await dbg.sendCommand('Target.attachToTarget', { targetId, flatten: true });
        if (!sessionId) return;
        const src = getInjectSource();
        await dbg.sendCommand('Page.enable', {}, sessionId);
        await dbg.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: src }, sessionId);
        await dbg.sendCommand('Runtime.evaluate', { expression: src, returnByValue: false }, sessionId);
        if (netSniffer) {
          await netSniffer.enableOnSession(dbg, sessionId, url);
        } else if (url && /mofushippo\.com|cloudfront\.net/i.test(url)) {
          await dbg.sendCommand('Network.enable', {
            maxTotalBufferSize: 8 * 1024 * 1024,
            maxResourceBufferSize: 1024 * 1024
          }, sessionId).catch(() => {});
        }
      } catch (_) {}
    };

    const { targetInfos } = await dbg.sendCommand('Target.getTargets');
    for (const t of targetInfos) {
      if ((t.type === 'page' || t.type === 'iframe') && isGameRelatedUrl(t.url)) {
        injectInto(t.targetId, t.url, t.browserContextId);
      }
    }

    const trackedGameReqs = new Map();
    const seenFinishedKeys = new Set();

    dbg.removeAllListeners('message');
    dbg.on('message', (_event, method, params, sessionId) => {
      if (netSniffer) {
        netSniffer.onCdpMessage(dbg, method, params, sessionId);
      }
      if (autoRunner && method === 'Network.requestWillBeSent') {
        const reqUrl = params && params.request && params.request.url;
        if (reqUrl && reqUrl.includes('games.mofushippo.com/game')) {
          trackedGameReqs.set(`${sessionId || 'root'}:${params.requestId}`, true);
        }
      } else if (autoRunner && method === 'Network.loadingFinished') {
        const key = `${sessionId || 'root'}:${params.requestId}`;
        if (trackedGameReqs.has(key)) {
          trackedGameReqs.delete(key);
          dbg.sendCommand('Network.getResponseBody', { requestId: params.requestId }, sessionId)
            .then((res) => {
              if (!res || typeof res.body !== 'string') return;
              const dedupKey = `${Math.floor(Date.now() / 500)}_${res.body.length}_${res.body.slice(0, 12)}`;
              if (seenFinishedKeys.has(dedupKey)) return;
              seenFinishedKeys.add(dedupKey);
              if (seenFinishedKeys.size > 80) {
                seenFinishedKeys.delete(seenFinishedKeys.values().next().value);
              }
              autoRunner.onApiResponse(res.body);
              if (towerHelper && res.body.includes('8800100')) {
                towerHelper.onTowerProgressBody(res.body);
              }
            })
            .catch(() => {});
        }
      } else if (method === 'Network.loadingFailed') {
        trackedGameReqs.delete(`${sessionId || 'root'}:${params.requestId}`);
      }
      if (method === 'Target.targetCreated') {
        const t = params && params.targetInfo;
        if (t && (t.type === 'page' || t.type === 'iframe') && (!t.url || isGameRelatedUrl(t.url))) {
          injectInto(t.targetId, t.url, t.browserContextId);
        }
      }
    });
  } catch (e) {
    cdpAttached = false;
    console.error('[CDP] attach failed:', e.message);
  }
}

function broadcastUiState() {
  const cfg = configStore.get();
  sendUiEvent('status:ui', {
    drawerTab,
    toolbarHidden,
    isMuted,
    appLanguage: normalizeAppMode(cfg.appLanguage),
    zhStyle: cfg.zhStyle === 'tw' ? 'tw' : 'sc'
  });
}

function scheduleGameEnteredDisconnect() {
  // Fallback safety timer only (90s) in case GameAnalytics log format ever changes;
  // normal disconnect happens immediately upon receiving `login_game_success` / `init_game_success`.
  if (gameEnteredTimer) clearTimeout(gameEnteredTimer);
  gameEnteredTimer = setTimeout(() => {
    gameEnteredTimer = null;
    proxyManager.onGameEntered().catch(() => {});
  }, 90000);
}

async function createMainWindow() {
  const cfg = configStore.get();
  const gamePartition = accountStore.partition(accountId);
  gameSession = session.fromPartition(gamePartition);
  gameSession.setUserAgent(CHROME_UA);

  // Single combined onBeforeRequest handler:
  // 1) Redirect scene/table/font bundles to local Chinese+font-fallback/OpenCC patcher when in zh mode
  // 2) Block noisy third-party ad & tracking scripts on DMM portal to reduce CPU & network waste
  const combinedPatterns = [...TRACKER_BLOCK_PATTERNS, `${R18_RES_BASE}*.bundle*`];
  gameSession.webRequest.onBeforeRequest({ urls: combinedPatterns }, (details, callback) => {
    if (details.url && details.url.startsWith(R18_RES_BASE)) {
      const redirectURL = localizationPatcher ? localizationPatcher.getPatchedRedirectUrl(details.url) : null;
      if (redirectURL) {
        callback({ redirectURL });
        return;
      }
      callback({ cancel: false });
      return;
    }
    const perfCfg = configStore.get().performance;
    if (perfCfg && perfCfg.blockTrackers) {
      blockedTrackersCount++;
      callback({ cancel: true });
      return;
    }
    callback({ cancel: false });
  });

  // Strip Electron branding from Sec-CH-UA headers so Google / OAuth providers see a clean standard Chrome browser
  gameSession.webRequest.onBeforeSendHeaders((details, callback) => {
    const headers = { ...details.requestHeaders };
    for (const k of Object.keys(headers)) {
      const low = k.toLowerCase();
      if (low === 'user-agent') {
        headers[k] = CHROME_UA;
      } else if (low === 'sec-ch-ua') {
        headers[k] = `"Chromium";v="${CHROME_MAJOR}", "Google Chrome";v="${CHROME_MAJOR}", "Not?A_Brand";v="99"`;
      } else if (low === 'sec-ch-ua-full-version-list') {
        headers[k] = `"Chromium";v="${CHROME_VER}", "Google Chrome";v="${CHROME_VER}", "Not?A_Brand";v="99.0.0.0"`;
      }
    }
    callback({ requestHeaders: headers });
  });

  gameSession.setPermissionRequestHandler((_wc, permission, callback) => {
    const allowed = ['media', 'fullscreen', 'pointerLock', 'clipboard-sanitized-write', 'notifications'];
    callback(allowed.includes(permission));
  });

  proxyManager.attachSession(gameSession);
  cacheManager.attachSession(gameSession);
  localizationPatcher.attachSession(gameSession);

  mainWindow = new BrowserWindow({
    width: cfg.display.windowWidth || 1280,
    height: cfg.display.windowHeight || 780,
    minWidth: 920,
    minHeight: 580,
    title: 'クリステの遺宝X 增强登陆器',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    backgroundColor: '#0d0f14',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload-ui.js'),
      nodeIntegration: false,
      contextIsolation: true,
      spellcheck: false
    }
  });

  mainWindow.once('closed', cleanup);
  mainWindow.on('page-title-updated', event => event.preventDefault());
  mainWindow.webContents.on('page-title-updated', event => event.preventDefault());
  registerIpc(mainWindow.webContents.ipc);
  runtime.update(accountList(accountId));
  if (cfg.display.alwaysOnTop) {
    mainWindow.setAlwaysOnTop(true);
  }

  gameView = new WebContentsView({
    webPreferences: {
      partition: gamePartition,
      nodeIntegration: false,
      contextIsolation: true,
      spellcheck: false,
      backgroundThrottling: false
    }
  });

  require('./services/login-help').attachLoginHelp(gameView.webContents, () => configStore.get().appLanguage);

  // Auto-open Proxy panel on first launch if no subscription nodes configured yet
  if (cfg.proxy.mode === 'mihomo' && (!cfg.proxy.nodes || cfg.proxy.nodes.length === 0)) {
    drawerTab = 'proxy';
  }

  mainWindow.contentView.addChildView(gameView);
  layoutGameView();

  // Keep gameView sized properly (never shrink or persist size when minimized)
  mainWindow.on('resize', () => {
    if (!mainWindow || mainWindow.isMinimized()) return;
    layoutGameView();
    const [w, h] = mainWindow.getSize();
    if (w >= 900 && h >= 560) {
      configStore.update({ display: { windowWidth: w, windowHeight: h } });
    }
  });
  mainWindow.on('maximize', () => {
    layoutGameView();
    setTimeout(layoutGameView, 80);
  });
  mainWindow.on('unmaximize', () => {
    layoutGameView();
    setTimeout(layoutGameView, 80);
  });
  mainWindow.on('enter-full-screen', layoutGameView);
  mainWindow.on('leave-full-screen', layoutGameView);

  // Auto-mute on minimize + automatic background low-FPS power saving + restore layout fix
  mainWindow.on('minimize', () => {
    if (configStore.get().display.autoMuteOnMinimize && gameView) {
      gameView.webContents.setAudioMuted(true);
    }
    isWindowBg = true;
    pushPerfToGameFrames();
  });
  mainWindow.on('blur', () => {
    isWindowBg = true;
    pushPerfToGameFrames();
  });
  mainWindow.on('restore', () => {
    if (gameView) gameView.webContents.setAudioMuted(isMuted);
    isWindowBg = false;
    pushPerfToGameFrames();
    layoutGameView();
    setTimeout(layoutGameView, 80);
  });
  mainWindow.on('show', () => {
    layoutGameView();
    setTimeout(layoutGameView, 80);
  });
  mainWindow.on('focus', () => {
    if (gameView) gameView.webContents.setAudioMuted(isMuted);
    isWindowBg = false;
    pushPerfToGameFrames();
  });

  // OAuth popups must use the same profile as the game.
  gameView.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\/(accounts\.google\.com|accounts\.dmm\.co\.jp|accounts\.dmm\.com|appleid\.apple\.com|access\.line\.me|twitter\.com|x\.com)\//i.test(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 680,
          parent: mainWindow,
          autoHideMenuBar: true,
          webPreferences: {
            partition: gamePartition,
            nodeIntegration: false,
            contextIsolation: true
          }
        }
      };
    }
    if (url.startsWith('http')) shell.openExternal(url);
    return { action: 'deny' };
  });

  // Shortcuts inside game view
  const handleShortcuts = (event, input) => {
    if (input.type !== 'keyDown') return;
    const k = (input.key || '').toLowerCase();
    if (input.key === 'F11') {
      mainWindow.setFullScreen(!mainWindow.isFullScreen());
      event.preventDefault();
    } else if (input.key === 'F10') {
      toolbarHidden = !toolbarHidden;
      layoutGameView();
      broadcastUiState();
      event.preventDefault();
    } else if (input.key === 'F5' || (input.control && k === 'r')) {
      reloadWithAuthCheck();
      event.preventDefault();
    } else if (input.key === 'F8') {
      runFullScreenTranslate().catch(() => {});
      event.preventDefault();
    } else if (input.key === 'F7') {
      rejectTranslationOverlay().catch(() => {});
      event.preventDefault();
    } else if (input.key === 'F12') {
      gameView.webContents.toggleDevTools();
      event.preventDefault();
    } else if (input.alt && input.key === '1' && autoRunner) {
      const autoCfg = autoStore.get().auto?.activity || {};
      autoRunner.startActivityPush({ ...autoCfg, simulateFromFirst: false }).catch(() => {});
      event.preventDefault();
    } else if (input.alt && input.key === '2' && autoRunner) {
      autoRunner.startActivityPush({ simulateFromFirst: true, maxStages: 3 }).catch(() => {});
      event.preventDefault();
    } else if (input.alt && input.key === '3' && autoRunner) {
      const repCfg = autoStore.get().auto?.repeat || { maxWins: 10, maxConsecutiveDefeats: 3 };
      autoRunner.startRepeatBattle(repCfg).catch(() => {});
      event.preventDefault();
    } else if (input.alt && input.key === '0' && autoRunner) {
      autoRunner.stop('已按 Alt+0 紧急停止');
      event.preventDefault();
    }
  };
  gameView.webContents.on('before-input-event', handleShortcuts);
  mainWindow.webContents.on('before-input-event', handleShortcuts);

  // Listen to performance status & exact game login completion events from Unity console
  gameView.webContents.on('console-message', (_event, level, message) => {
    if (typeof message !== 'string') return;
    if (message.startsWith('__CRYSTAL_PROTO__:')) {
      try {
        const pkt = JSON.parse(message.slice('__CRYSTAL_PROTO__:'.length));
        if (pkt && pkt.msgId && pkt.b64) {
          if (growthTracker) growthTracker.onProtoPacket(pkt.msgId, pkt.b64);
          if (towerHelper) towerHelper.onProtoPacket(pkt.msgId, pkt.b64);
          if (questHelper) questHelper.onProtoPacket(pkt.msgId, pkt.b64);
          if (gachaHelper && gachaHelper.onProtoPacket(pkt.msgId, pkt.b64)) {
            sendUiEvent('status:gacha', gachaHelper.getState());
          }
        }
      } catch (_) {}
      return;
    }
    if (netSniffer) netSniffer.onConsole(level, message);
    if (autoRunner) autoRunner.onConsoleMessage(message);
    if (message.startsWith('__CRYSTAL_PERF_STATUS__:')) {
      try {
        const parsed = JSON.parse(message.slice('__CRYSTAL_PERF_STATUS__:'.length));
        perfStatus = {
          ...parsed,
          blockedTrackersCount,
          config: configStore.get().performance
        };
        sendUiEvent('status:perf', perfStatus);
      } catch (_) {}
      return;
    }
    // Only auto-disconnect proxy AFTER Unity finishes DMM SDK token handshake and logs into the game!
    if (/eventId:(login_game_success|init_game_success)\b/.test(message)) {
      if (gameEnteredTimer) { clearTimeout(gameEnteredTimer); gameEnteredTimer = null; }
      proxyManager.onGameEntered().catch(() => {});
    }
  });

  // Detect DMM login / Google OAuth / game iframe transitions
  gameView.webContents.on('did-frame-navigate', (_event, url, _code, _status, isMainFrame) => {
    if (!url) return;
    if (isMainFrame) {
      if (/accounts\.google\.com|accounts\.dmm\.co\.jp|dmm\.co\.jp\/my\/-\/login|dmm\.com\/my\/-\/login/i.test(url)) {
        detachGameInjections(gameView);
        proxyManager.onDmmAuthDetected().catch(() => {});
      } else if (isGameRelatedUrl(url)) {
        attachGameInjections(gameView).catch(() => {});
      }
    }
    if (isUnityGameFrameUrl(url)) {
      attachGameInjections(gameView).catch(() => {});
      scheduleGameEnteredDisconnect();
    }
  });

  // Fallback injection ONLY on game-related frames (never touch Google/login pages)
  gameView.webContents.on('did-frame-finish-load', () => {
    try {
      const src = getInjectSource();
      const frames = gameView.webContents.mainFrame.framesInSubtree;
      for (const f of frames) {
        if (!f.url || !isGameRelatedUrl(f.url)) continue;
        if (isUnityGameFrameUrl(f.url)) {
          attachGameInjections(gameView).catch(() => {});
          scheduleGameEnteredDisconnect();
        }
        f.executeJavaScript(src).catch(() => {});
      }
    } catch (_) {}
  });

  // Load UI shell first (uses hot-patched UI if available)
  await mainWindow.loadFile(resolvePatchedFile(ACTIVE_DATA_DIR, CORE_VERSION, 'ui/index.html'));
  if (runtime.closing) return;
  launchGame().catch(() => {
    if (!runtime.closing) showGameToast('游戏加载失败，请刷新重试', 'error', 4000);
  });
}

async function launchGame() {

  // Ensure YooAsset manifest hashes are known before Unity loads (instant if cached, ~200ms on cold boot)
  if (!localizationPatcher.hashes.scene || !localizationPatcher.hashes.table || !localizationPatcher.hashes.font) {
    await Promise.race([
      localizationPatcher.refreshManifest(),
      new Promise(r => setTimeout(r, 4000))
    ]);
  } else {
    localizationPatcher.refreshManifest().catch(() => {});
  }
  // Warm up live Language table index in background so Route 1 sentence matching works in all 3 modes (zh/orig/en)
  localizationPatcher.ensureLiveLanguageIndex().catch(() => {});

  // Enable login proxy (if configured) before loading DMM game URL
  if (runtime.closing) return;
  await proxyManager.enableLoginProxy('启动登录');
  if (runtime.closing) return;
  gameView.webContents.loadURL(GAME_URL).catch(() => {});

}

async function reloadWithAuthCheck() {
  if (!gameView) return;
  if (gameEnteredTimer) { clearTimeout(gameEnteredTimer); gameEnteredTimer = null; }
  detachGameInjections(gameView);
  const cfg = configStore.get().proxy;
  if (cfg.mode !== 'direct') {
    await proxyManager.enableLoginProxy('刷新重登');
  }
  try {
    await gameView.webContents.loadURL(GAME_URL);
  } catch (e) {
    if (!e || e.code !== 'ERR_ABORTED') throw e;
  }
}

function registerAccountIpc(ipcMain) {
  ipcMain.handle('accounts:list', () => accountList(accountId));
  function action(channel, handler) {
    ipcMain.handle('accounts:' + channel, async (event, ...args) => {
      if (event.sender !== mainWindow?.webContents || accountAction || applyingUpdate) {
        return {ok: false, error: '账号操作正在进行，请稍后再试'};
      }
      accountAction = true;
      try {
        await handler(...args);
        return {ok: true};
      } catch (err) {
        return {ok: false, error: err.code ? '账号操作失败，请检查目录权限' : err.message};
      } finally {
        accountAction = false;
        notifyAccounts();
      }
    });
  }
  action('create', name => {
    accountStore.create(name);
    return openLauncher(accountStore.data.activeId);
  });
  action('switch', id => {
    accountStore.activate(id);
    return openLauncher(id);
  });
  action('rename', (id, name) => accountStore.rename(id, name));
  action('remove', id => {
    if (launchers.has(id)) throw new Error('请先关闭该账号窗口');
    if (id === accountStore.data.activeId) accountStore.activate(accountId);
    return accountStore.remove(id, async partition => {
      const inactive = session.fromPartition(partition);
      await inactive.clearStorageData();
      await inactive.clearAuthCache();
      await inactive.clearCache();
      await inactive.cookies.flushStore();
    });
  });
}

function registerIpc(ipcMain) {
  registerAccountIpc(ipcMain);
  ipcMain.handle('app:getInitialState', () => ({
    config: { ...configStore.get(), auto: autoStore.get().auto },
    proxy: proxyManager.getStatus(),
    cache: {
      ...cacheManager.getStats(),
      isDefaultPortableDir: path.resolve(ACTIVE_DATA_DIR).toLowerCase() === path.resolve(DEFAULT_PORTABLE_DATA_DIR).toLowerCase(),
      defaultPortableDir: DEFAULT_PORTABLE_DATA_DIR
    },
    perf: {
      ...perfStatus,
      blockedTrackersCount,
      config: configStore.get().performance
    },
    updater: updaterService.getState(),
    translateMemory: translatorService.getMemoryStats(),
    auto: autoRunner ? autoRunner.getState() : null,
    growth: growthTracker ? growthTracker.getDashboardData() : null,
    ui: {
      drawerTab,
      toolbarHidden,
      isMuted,
      appLanguage: normalizeAppMode(configStore.get().appLanguage),
      zhStyle: configStore.get().zhStyle === 'tw' ? 'tw' : 'sc'
    }
  }));

  async function switchAppLanguage(lang) {
    const normalized = normalizeAppMode(lang);
    const prev = normalizeAppMode(configStore.get().appLanguage);
    configStore.update({ appLanguage: normalized });
    broadcastUiState();
    if (prev !== normalized) {
      if (normalized !== 'orig') {
        await localizationPatcher.refreshManifest().catch(() => {});
      }
      const msgMap = {
        zh: '已切换为「中文」模式（内置中文 + 补全字库），正在重启游戏...',
        orig: '「日本語」モードに切り替えました（日本語版 + F8翻訳）、再読み込み中...',
        en: 'Switched to English mode (English UI + JP story + F8 translator), reloading...'
      };
      showGameToast(msgMap[normalized], 'busy', 6000);
      await reloadWithAuthCheck();
    }
    return normalized;
  }

  ipcMain.handle('app:setLanguage', (_e, lang) => switchAppLanguage(lang));

  ipcMain.handle('ui:openLanguageMenu', (_e, anchor) => {
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    const current = normalizeAppMode(configStore.get().appLanguage);
    const menu = Menu.buildFromTemplate([
      {
        label: '中文',
        type: 'radio',
        checked: current === 'zh',
        click: () => { switchAppLanguage('zh').catch(() => {}); }
      },
      {
        label: '日本語',
        type: 'radio',
        checked: current === 'orig',
        click: () => { switchAppLanguage('orig').catch(() => {}); }
      },
      {
        label: 'English',
        type: 'radio',
        checked: current === 'en',
        click: () => { switchAppLanguage('en').catch(() => {}); }
      }
    ]);
    menu.popup({
      window: mainWindow,
      x: anchor && Number.isFinite(anchor.x) ? Math.round(anchor.x) : undefined,
      y: anchor && Number.isFinite(anchor.y) ? Math.round(anchor.y) : undefined
    });
    return true;
  });

  ipcMain.handle('app:setZhStyle', async (_e, style) => {
    const normalized = style === 'tw' ? 'tw' : 'sc';
    const prev = configStore.get().zhStyle === 'tw' ? 'tw' : 'sc';
    configStore.update({ zhStyle: normalized });
    broadcastUiState();
    if (prev !== normalized && normalizeAppMode(configStore.get().appLanguage) === 'zh') {
      showGameToast(
        normalized === 'tw'
          ? '已切换为繁體中文（OpenCC），正在重启游戏生效...'
          : '已切换为简体中文（内置字库补全），正在重启游戏生效...',
        'busy',
        6000
      );
      await reloadWithAuthCheck();
    }
    return normalized;
  });

  ipcMain.handle('translate:screen', () => runFullScreenTranslate());
  ipcMain.handle('translate:reject', () => rejectTranslationOverlay());
  ipcMain.handle('translate:getMemoryStats', () => translatorService.getMemoryStats());
  ipcMain.handle('translate:clearMemory', () => {
    const stats = translatorService.clearMemory();
    sendUiEvent('status:translate', { busy: false, memoryStats: stats });
    return stats;
  });
  ipcMain.handle('translate:openMemoryFile', () => {
    const stats = translatorService.getMemoryStats();
    if (stats.filePath) {
      if (!fs.existsSync(stats.filePath)) {
        fs.mkdirSync(path.dirname(stats.filePath), { recursive: true });
        fs.writeFileSync(stats.filePath, JSON.stringify({ zh: {}, en: {} }, null, 2), 'utf8');
      }
      shell.showItemInFolder(stats.filePath);
    }
  });
  ipcMain.handle('translate:updateSettings', (_e, patch) => {
    configStore.update({ translator: patch });
    return configStore.get().translator;
  });

  ipcMain.handle('ui:toggleDrawer', (_e, tab) => {
    drawerTab = (drawerTab === tab || !tab) ? null : tab;
    layoutGameView();
    broadcastUiState();
    return drawerTab;
  });

  ipcMain.handle('ui:showGameToast', (_e, message, kind, durationMs) => {
    showGameToast(message, kind || 'info', durationMs || 2800);
    return true;
  });

  // Game controls
  ipcMain.handle('game:reload', () => reloadWithAuthCheck());
  ipcMain.handle('game:goHome', async () => {
    if (!gameView) return;
    const cfg = configStore.get().proxy;
    if (cfg.mode !== 'direct') {
      await proxyManager.enableLoginProxy('返回游戏主页');
    }
    try {
      await gameView.webContents.loadURL(GAME_URL);
    } catch (e) {
      if (!e || e.code !== 'ERR_ABORTED') throw e;
    }
  });

  ipcMain.handle('game:toggleMute', () => {
    isMuted = !isMuted;
    if (gameView) gameView.webContents.setAudioMuted(isMuted);
    broadcastUiState();
    return isMuted;
  });

  ipcMain.handle('game:openDevTools', () => {
    if (gameView) gameView.webContents.toggleDevTools();
  });

  ipcMain.handle('game:screenshot', async (_e, label) => {
    return captureGameScreenshot(label || 'game');
  });

  // Proxy controls
  ipcMain.handle('proxy:updateSettings', async (_e, patch) => {
    configStore.update({ proxy: patch });
    if (patch.mode === 'direct') {
      await proxyManager.switchToDirect('已切换为直连模式');
    }
    return { config: configStore.get().proxy, status: proxyManager.getStatus() };
  });

  ipcMain.handle('proxy:fetchSubscription', async (_e, url) => {
    return proxyManager.fetchSubscription(url);
  });

  ipcMain.handle('proxy:importFile', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '选择 Clash / Mihomo 配置文件 (.yaml / .yml / .txt)',
      properties: ['openFile'],
      filters: [
        { name: '代理配置文件', extensions: ['yaml', 'yml', 'txt', 'conf'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    });
    if (res.canceled || !res.filePaths || !res.filePaths[0]) {
      return { canceled: true };
    }
    const content = fs.readFileSync(res.filePaths[0], 'utf8');
    return proxyManager.importRawSubscription(content);
  });

  ipcMain.handle('proxy:selectNode', async (_e, nodeName) => {
    await proxyManager.selectNode(nodeName);
    return proxyManager.getStatus();
  });

  ipcMain.handle('proxy:testNodeDelay', async (_e, nodeName) => {
    return proxyManager.testNodeDelay(nodeName);
  });

  ipcMain.handle('proxy:testExternalProxy', async () => {
    return proxyManager.testExternalProxy();
  });

  ipcMain.handle('proxy:manualSwitch', async (_e, enable) => {
    if (enable) {
      await proxyManager.enableLoginProxy('手动开启代理');
    } else {
      await proxyManager.switchToDirect('手动切回直连');
    }
    return proxyManager.getStatus();
  });

  // Cache controls
  ipcMain.handle('cache:getStats', () => ({
    ...cacheManager.getStats(),
    isDefaultPortableDir: path.resolve(ACTIVE_DATA_DIR).toLowerCase() === path.resolve(DEFAULT_PORTABLE_DATA_DIR).toLowerCase(),
    defaultPortableDir: DEFAULT_PORTABLE_DATA_DIR
  }));
  ipcMain.handle('cache:updateSettings', (_e, patch) => {
    if (patch && patch.maxSizeGB !== undefined) {
      patch.maxSizeGB = Math.max(2, Math.min(10, Math.round(Number(patch.maxSizeGB) || 6)));
    }
    configStore.update({ cache: patch });
    return {
      ...cacheManager.getStats(),
      isDefaultPortableDir: path.resolve(ACTIVE_DATA_DIR).toLowerCase() === path.resolve(DEFAULT_PORTABLE_DATA_DIR).toLowerCase(),
      defaultPortableDir: DEFAULT_PORTABLE_DATA_DIR
    };
  });
  ipcMain.handle('cache:chooseDataDir', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '选择登陆器数据与缓存保存目录（不占 C 盘）',
      defaultPath: ACTIVE_DATA_DIR,
      properties: ['openDirectory', 'createDirectory']
    });
    if (res.canceled || !res.filePaths || !res.filePaths[0]) {
      return { canceled: true };
    }
    const chosen = path.resolve(res.filePaths[0]);
    fs.writeFileSync(PATH_POINTER_FILE, JSON.stringify({ dataDir: chosen }, null, 2), 'utf8');
    return { canceled: false, dataDir: chosen, needsRestart: true };
  });
  ipcMain.handle('cache:resetDataDir', () => {
    try { if (fs.existsSync(PATH_POINTER_FILE)) fs.unlinkSync(PATH_POINTER_FILE); } catch (_) {}
    return { dataDir: DEFAULT_PORTABLE_DATA_DIR, needsRestart: true };
  });
  ipcMain.handle('cache:clearAssets', () => cacheManager.clearAssetCache());
  ipcMain.handle('cache:clearCookies', async () => {
    const res = await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      buttons: ['取消', '确认清除'],
      defaultId: 0,
      title: '清除登录状态',
      message: '确认要清除 DMM 登录 Cookie 吗？清除后需要重新输入账号密码登录。'
    });
    if (res.response === 1) {
      await cacheManager.clearLoginCookies();
      return { cleared: true };
    }
    return { cleared: false };
  });
  ipcMain.handle('cache:openFolder', () => {
    const dir = cacheManager.getCacheDirs().partitionDir;
    fs.mkdirSync(dir, { recursive: true });
    shell.openPath(dir);
  });

  // Performance & power-saving controls
  ipcMain.handle('perf:getStatus', () => ({
    ...perfStatus,
    blockedTrackersCount,
    config: configStore.get().performance
  }));
  ipcMain.handle('perf:updateSettings', (_e, patch) => {
    configStore.update({ performance: patch });
    pushPerfToGameFrames();
    return {
      ...perfStatus,
      blockedTrackersCount,
      config: configStore.get().performance
    };
  });
  ipcMain.handle('perf:toggleEco', () => {
    ecoManual = !ecoManual;
    pushPerfToGameFrames();
    return {
      ...perfStatus,
      ecoManual,
      blockedTrackersCount,
      config: configStore.get().performance
    };
  });
  // GitHub updater controls
  ipcMain.handle('updater:getState', () => updaterService.getState());
  ipcMain.handle('updater:check', () => updaterService.checkForUpdates());
  ipcMain.handle('updater:applyHot', async () => {
    if (launchers.size !== 1 || accountAction || applyingUpdate) throw new Error('请先关闭其他账号窗口，再进行热更新');
    applyingUpdate = true;
    try {
      const result = await updaterService.applyHotUpdate();
      if (!result?.ok) applyingUpdate = false;
      return result;
    } catch (err) {
      applyingUpdate = false;
      throw err;
    }
  });
  ipcMain.handle('updater:openDownload', () => {
    const url = updaterService.getState().exeDownloadUrl;
    if (url) shell.openExternal(url);
  });

  // Auto mode & growth stats controls
  ipcMain.handle('auto:getState', () => (autoRunner ? autoRunner.getState() : null));
  ipcMain.handle('auto:updateConfig', (_e, patch) => {
    const updated = autoStore.update({ auto: patch });
    return updated.auto;
  });
  ipcMain.handle('auto:start', (_e, payload) => {
    if (!autoRunner) return { ok: false };
    const cfg = payload || autoStore.get().auto || {};
    if (cfg.mode === 'repeat') {
      autoRunner.startRepeatBattle(cfg.repeat || {}).catch(() => {});
    } else if (cfg.mode === 'tower') {
      autoRunner.startTowerPush(cfg.tower || {}).catch(() => {});
    } else {
      autoRunner.startActivityPush({ ...(cfg.activity || {}), simulateFromFirst: false }).catch(() => {});
    }
    return { ok: true };
  });
  ipcMain.handle('auto:stop', () => {
    if (autoRunner) autoRunner.stop('已手动停止自动化');
    return { ok: true };
  });
  ipcMain.handle('growth:getStats', (_e, filter) => {
    return growthTracker ? growthTracker.getDashboardData(filter || {}) : null;
  });
  ipcMain.handle('growth:clear', () => {
    return growthTracker ? growthTracker.clearRecords() : null;
  });
  ipcMain.handle('tower:openHelper', async () => {
    if (!towerHelper || !gameView || !gameView.webContents) return { ok: false };
    const mode = normalizeAppMode(configStore.get().appLanguage);
    const uiLang = mode === 'en' ? 'en' : (mode === 'orig' ? 'ja' : 'zh');
    const payload = towerHelper.getOverlayPayload(uiLang);
    if (!payload.floors || payload.floors.length === 0) {
      const msg = uiLang === 'ja' ? 'すべての制限階はフルスター達成済みです！' : (uiLang === 'en' ? 'All tower floors are already full-star!' : '当前所有带满星条件的爬塔层均已满星！');
      showGameToast(msg, 'info', 3000);
      return { ok: true, empty: true };
    }
    const script = buildTowerOverlayScript(payload, uiLang);
    await gameView.webContents.mainFrame.executeJavaScript(script).catch(() => {});
    return { ok: true, floors: payload.floors.length };
  });
  ipcMain.handle('quest:openHelper', async () => {
    if (!questHelper || !gameView || !gameView.webContents) return { ok: false };
    const mode = normalizeAppMode(configStore.get().appLanguage);
    const uiLang = mode === 'en' ? 'en' : (mode === 'orig' ? 'ja' : 'zh');
    const payload = questHelper.getOverlayPayload(uiLang);
    if (payload.totalKnown > 0 && payload.items.length === 0) {
      const msg = uiLang === 'ja' ? 'すべてのミッションを達成・受取済みです！' : (uiLang === 'en' ? 'All quests are completed and claimed!' : '当前所有任务均已完成并领取！');
      showGameToast(msg, 'info', 3000);
      return { ok: true, empty: true };
    }
    const script = buildQuestOverlayScript(payload, uiLang);
    await gameView.webContents.mainFrame.executeJavaScript(script).catch(() => {});
    return { ok: true, count: payload.items.length };
  });
  ipcMain.handle('gacha:getState', () => {
    return gachaHelper ? gachaHelper.getState() : { gems: { known: false, total: 0, free: 0, paid: 0 }, banners: [] };
  });
  ipcMain.handle('gacha:openAnalysis', async (_e, bannerId) => {
    if (!gachaHelper || !gameView || !gameView.webContents) return { ok: false };
    const banner = gachaHelper.getBannerById(bannerId);
    if (!banner) return { ok: false };
    const mode = normalizeAppMode(configStore.get().appLanguage);
    const uiLang = mode === 'en' ? 'en' : (mode === 'orig' ? 'ja' : 'zh');
    const script = buildGachaAnalysisModalScript(banner, gachaHelper.gems, uiLang);
    await gameView.webContents.mainFrame.executeJavaScript(script).catch(() => {});
    return { ok: true };
  });
}

async function start() {
  const userDataPath = app.getPath('userData');
  const profileDir = accountStore.profileDir(accountId);
  configStore = preferences.forWindow();
  autoStore = accountId === 'game' ? preferences : new ConfigStore(profileDir);
  proxyManager = new ProxyManager({
    userDataPath: profileDir,
    mihomoExePath: getMihomoExePath(),
    configStore,
    onStatusChange: (status) => sendUiEvent('status:proxy', status)
  });
  cacheManager = new CacheManager({
    userDataPath,
    configStore,
    onStatsChange: (stats) => sendUiEvent('status:cache', stats)
  });
  localizationPatcher = new LocalizationPatcher({
    dataDir: ACTIVE_DATA_DIR,
    configStore
  });
  translatorService = new TranslatorService({
    dataDir: ACTIVE_DATA_DIR,
    configStore,
    localizationPatcher
  });
  updaterService = new UpdaterService({
    activeDataDir: ACTIVE_DATA_DIR,
    coreVersion: CORE_VERSION,
    onStatusChange: (st) => sendUiEvent('status:updater', st)
  });
  growthTracker = new GrowthTracker({
    dataDir: ACTIVE_DATA_DIR,
    profileDir,
    onUpdate: (data) => sendUiEvent('status:growth', data)
  });
  towerHelper = new TowerHelper({
    dataDir: ACTIVE_DATA_DIR
  });
  questHelper = new QuestHelper({
    dataDir: ACTIVE_DATA_DIR
  });
  gachaHelper = new GachaHelper({
    dataDir: ACTIVE_DATA_DIR
  });
  autoRunner = new AutoRunner({
    getGameView: () => gameView,
    showToast: (msg, kind, ms) => showGameToast(msg, kind, ms),
    onStateChange: (st) => sendUiEvent('status:auto', st),
    growthTracker
  });

  towerHelper.battleRunner = autoRunner;
  await createMainWindow();
  if (!runtime.closing) updateTimer = setTimeout(() => {
    updaterService.checkForUpdates().catch(() => {});
  }, 5000);
}

return runtime;
}

// Prevent a second copy of the app from racing the registry or Chromium files.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const current = launchers.get(accountStore?.data.activeId) || launchers.values().next().value;
    current?.focus();
  });
  app.whenReady().then(async () => {
    preferences = new ConfigStore(ACTIVE_DATA_DIR);
    accountStore = new AccountStore(ACTIVE_DATA_DIR);
    globalShortcut.register('Alt+Q', () => {
      const hide = [...launchers.values()].some(runtime => runtime.visible());
      for (const runtime of launchers.values()) hide ? runtime.hide() : runtime.focus();
    });
    await openLauncher(accountStore.data.activeId);
  }).catch(error => {
    dialog.showErrorBox('启动失败', error.message);
    app.quit();
  });
}

app.on('before-quit', () => {
  globalShortcut.unregisterAll();
  for (const runtime of launchers.values()) runtime.stopProxy();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
