'use strict';

const api = window.launcherAPI;

let appState = null;
let curMode = 'zh'; // 'zh' | 'orig' | 'en'
let curLang = 'zh'; // UI language: 'en' only when curMode === 'en', otherwise 'zh'
let nodeDelays = {};
let toastTimer = null;
let translateBusy = false;

const $ = (id) => document.getElementById(id);
const T = () => (window.I18N && window.I18N[curLang]) ? window.I18N[curLang] : window.I18N.zh;

function showToast(msg, duration = 2800, kind = 'info') {
  if (api && typeof api.showGameToast === 'function') {
    api.showGameToast(msg, kind, duration).catch(() => {});
  }
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), duration);
}

function fmtMB(bytes) {
  return (Number(bytes || 0) / (1024 * 1024)).toFixed(1) + ' MB';
}

function fmtBytes(bytes) {
  const b = Math.max(0, Number(bytes || 0));
  if (b < 1024) return `${Math.round(b)} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(b < 10240 ? 1 : 0)} KB`;
  if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(2)} MB`;
  return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function fmtSpeed(bps) {
  const v = Math.max(0, Number(bps || 0));
  if (v < 1024 * 1024) return `↓ ${Math.round(v / 1024)} KB/s`;
  return `↓ ${(v / (1024 * 1024)).toFixed(2)} MB/s`;
}

function renderDownloadSpeed() {
  const el = $('speed-pill');
  if (!el) return;
  const cacheBps = (appState && appState.cache && Number(appState.cache.downloadSpeedBps)) || 0;
  const proxyBps = (appState && appState.proxy && appState.proxy.traffic && Number(appState.proxy.traffic.liveDownBps)) || 0;
  const bps = Math.max(cacheBps, proxyBps);
  el.textContent = fmtSpeed(bps);
  el.classList.toggle('active', bps >= 1024);
  el.title = T().speedPillTip || '';
}

function applyStaticI18n() {
  const dict = T();
  document.title = dict.appTitle;
  $('lbl-brand').textContent = dict.brand;
  $('btn-translate').textContent = translateBusy ? dict.btnTranslateBusy : dict.btnTranslate;
  $('btn-translate').title = dict.btnTranslateTip;
  if ($('btn-language')) {
    $('btn-language').title = dict.modeSelectTip;
  }
  $('btn-reload').textContent = dict.btnReload;
  $('btn-home').textContent = dict.btnHome;
  $('btn-mute').title = dict.btnMuteTip;
  $('tab-proxy').textContent = dict.tabProxy;
  $('tab-perf').textContent = dict.tabSettings;

  $('input-sub-url').placeholder = dict.subPlaceholder;
  $('input-node-filter').placeholder = dict.subFilterPlaceholder;
  $('input-trans-url').placeholder = dict.transApiUrlPlaceholder;
  $('input-trans-key').placeholder = dict.transApiKeyPlaceholder;
  $('input-trans-model').placeholder = dict.transModelPlaceholder;

  document.querySelectorAll('[data-i18n]').forEach(el => {
    const key = el.getAttribute('data-i18n');
    if (typeof dict[key] === 'string') {
      el.textContent = dict[key];
    }
  });

  if (appState) {
    const nodes = appState.config.proxy.nodes || [];
    if (nodes.length) {
      $('sub-meta').textContent = dict.subCached(nodes.length, nodes.filter(n => n.isJapan).length);
    }
    renderProxyStatus(appState.proxy);
    renderPerfStatus(appState.perf);
    renderCacheCompact(appState.cache);
    renderUpdaterState(appState.updater);
    renderTranslateMemoryStats(appState.translateMemory);
    renderNodeList();
  }
}

function renderProxyStatus(status) {
  if (!status) return;
  const dict = T();
  const pill = $('btn-proxy-pill');
  const txt = $('proxy-pill-text');
  pill.classList.remove('pill-proxy', 'pill-gamedirect', 'pill-direct');

  if (status.proxyActive) {
    pill.classList.add('pill-proxy');
    txt.textContent = dict.proxyActivePrefix + (status.selectedNode || dict.proxyBuiltinNode).slice(0, 14);
  } else if (status.phase === 'game-direct') {
    pill.classList.add('pill-gamedirect');
    txt.textContent = dict.proxyGameDirect;
  } else {
    pill.classList.add('pill-direct');
    txt.textContent = status.mode === 'direct' ? dict.proxyDirectMode : dict.proxyClickEnable;
  }

  $('proxy-error').textContent = status.lastError || '';
  $('proxy-logs').textContent = (status.logs || []).join('\n');

  if (status.traffic) {
    if ($('proxy-traffic-session')) $('proxy-traffic-session').textContent = fmtBytes(status.traffic.sessionTotal);
    if ($('proxy-traffic-total')) $('proxy-traffic-total').textContent = fmtBytes(status.traffic.totalAll);
    if ($('proxy-traffic-detail')) {
      $('proxy-traffic-detail').textContent = dict.proxyTrafficDetail(
        fmtBytes(status.traffic.sessionUp),
        fmtBytes(status.traffic.sessionDown)
      );
    }
  }
  renderDownloadSpeed();
}

function renderUiState(ui) {
  if (!ui) return;
  const nextMode = (ui.appLanguage === 'en' || ui.appLanguage === 'orig') ? ui.appLanguage : 'zh';
  const nextUiLang = nextMode === 'en' ? 'en' : 'zh';
  const langChanged = nextUiLang !== curLang;
  curMode = nextMode;
  curLang = nextUiLang;
  const zhStyle = ui.zhStyle === 'tw' ? 'tw' : 'sc';

  $('btn-mute').textContent = ui.isMuted ? '🔇' : '🔊';
  $('btn-mute').classList.toggle('active', !!ui.isMuted);
  if ($('zh-style-row')) {
    $('zh-style-row').classList.toggle('hidden', curMode !== 'zh');
  }
  document.querySelectorAll('[data-zh-style]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.zhStyle === zhStyle);
  });

  const drawer = $('drawer');
  const tabs = ['proxy', 'perf'];
  if (!ui.drawerTab || !tabs.includes(ui.drawerTab)) {
    drawer.classList.add('hidden');
  } else {
    drawer.classList.remove('hidden');
  }
  for (const t of tabs) {
    $(`tab-${t}`).classList.toggle('active', ui.drawerTab === t);
    $(`panel-${t}`).classList.toggle('hidden', ui.drawerTab !== t);
  }

  if (langChanged) applyStaticI18n();
}

function renderProxyModeSections(mode) {
  $('mihomo-section').classList.toggle('hidden', mode !== 'mihomo');
}

function renderNodeList() {
  const dict = T();
  const listEl = $('node-list');
  const proxyCfg = appState.config.proxy;
  const nodes = proxyCfg.nodes || [];
  const keyword = ($('input-node-filter').value || '').trim().toLowerCase();
  const filtered = keyword
    ? nodes.filter(n => n.name.toLowerCase().includes(keyword) || n.type.toLowerCase().includes(keyword))
    : nodes;

  if (filtered.length === 0) {
    listEl.innerHTML = `<div class="task-empty">${nodes.length ? dict.nodeNoMatch : dict.nodeEmpty}</div>`;
    return;
  }

  listEl.innerHTML = '';
  for (const n of filtered) {
    const row = document.createElement('div');
    row.className = 'node-item' + (n.name === proxyCfg.selectedNode ? ' selected' : '');
    const delayVal = nodeDelays[n.name];
    const delayText = delayVal === undefined ? '' : (delayVal > 0 ? `${delayVal}ms` : 'Timeout');
    row.innerHTML = `
      <span class="node-name" title="${n.name}">${n.name}</span>
      ${n.isJapan ? '<span class="node-tag jp">JP</span>' : ''}
      <span class="node-tag">${n.type}</span>
      <span class="node-delay">${delayText}</span>
    `;
    row.addEventListener('click', async () => {
      try {
        proxyCfg.selectedNode = n.name;
        renderNodeList();
        const st = await api.selectNode(n.name);
        renderProxyStatus(st);
        showToast(`${n.name}`);
      } catch (e) {
        showToast(String(e.message || e));
      }
    });
    listEl.appendChild(row);
  }
}

function renderCacheCompact(stats) {
  if (!stats) return;
  const dict = T();
  const maxGB = stats.maxSizeGB || 6;
  const totalBytes = Number(stats.totalDiskBytes || 0);
  if ($('cache-dir-path') && stats.dataDir) {
    $('cache-dir-path').textContent = stats.dataDir;
  }
  if ($('range-cache-gb')) $('range-cache-gb').value = String(maxGB);
  if ($('cache-max-gb-label')) $('cache-max-gb-label').textContent = `${maxGB} GB`;
  if ($('cache-usage-text')) {
    $('cache-usage-text').textContent = dict.cacheUsage(fmtMB(totalBytes), maxGB);
  }
  renderDownloadSpeed();
}

function renderUpdaterState(u) {
  if (!u) return;
  const dict = T();
  const pill = $('btn-update-pill');
  const badge = $('updater-ver-badge');
  const txt = $('updater-status-text');
  const btnHot = $('btn-apply-hot-update');
  const btnExe = $('btn-download-exe');
  const btnCheck = $('btn-check-update');

  if (badge) badge.textContent = `v${u.currentVersion || '1.1.3'}`;
  if (btnCheck) btnCheck.disabled = !!u.checking || !!u.applying;

  if (u.hasUpdate) {
    pill.classList.remove('hidden');
    pill.textContent = `⬆️ v${u.latestVersion}`;
    txt.textContent = u.applying
      ? dict.updaterApplying
      : (u.canHotUpdate ? dict.updaterFoundHot(u.latestVersion) : dict.updaterFoundExe(u.latestVersion));
    txt.style.color = '#fde68a';
    btnHot.classList.toggle('hidden', !u.canHotUpdate);
    btnHot.disabled = !!u.applying;
    btnExe.classList.remove('hidden');
  } else {
    pill.classList.add('hidden');
    btnHot.classList.add('hidden');
    btnExe.classList.add('hidden');
    if (u.checking) {
      txt.textContent = dict.updaterChecking;
      txt.style.color = '#94a3b8';
    } else if (u.error) {
      txt.textContent = dict.updaterErr(u.error);
      txt.style.color = '#fca5a5';
    } else {
      txt.textContent = dict.updaterLatest(u.currentVersion || '1.1.3');
      txt.style.color = '#86efac';
    }
  }
}

function renderPerfStatus(perf) {
  if (!perf) return;
  const dict = T();
  const cfg = perf.config || (appState && appState.config.performance) || { fgFps: 30, bgFps: 15, dprScale: 1.0, blockTrackers: true };
  const pill = $('btn-eco-pill');
  const isEco = !!perf.ecoManual;
  pill.classList.toggle('eco-on', isEco);
  if (isEco) {
    pill.textContent = dict.ecoSilent(perf.fps || cfg.bgFps);
  } else if (perf.fps > 0) {
    pill.textContent = dict.ecoNormal(perf.fps);
  } else {
    pill.textContent = dict.ecoCap(cfg.fgFps);
  }

  $('perf-live-fps').textContent = perf.fps > 0 ? `${perf.fps} FPS` : '-- FPS';
  $('perf-live-dpr').textContent = `${Number(perf.dpr || cfg.dprScale || 1).toFixed(1)}x`;
  $('perf-blocked-count').textContent = String(perf.blockedTrackersCount || 0);
  $('perf-mode-text').textContent = isEco ? dict.modeManualEco : (perf.isBackground ? dict.modeBgEco : dict.modeFgNormal);

  document.querySelectorAll('[data-fg-fps]').forEach(btn => {
    btn.classList.toggle('active', Number(btn.dataset.fgFps) === Number(cfg.fgFps));
  });
  document.querySelectorAll('[data-bg-fps]').forEach(btn => {
    btn.classList.toggle('active', Number(btn.dataset.bgFps) === Number(cfg.bgFps));
  });
  document.querySelectorAll('[data-dpr]').forEach(btn => {
    btn.classList.toggle('active', Number(btn.dataset.dpr) === Number(cfg.dprScale));
  });
  if ($('chk-block-trackers')) {
    $('chk-block-trackers').checked = cfg.blockTrackers !== false;
  }
}

function renderTranslateMemoryStats(stats) {
  if (!stats || !$('trans-mem-count')) return;
  appState.translateMemory = stats;
  $('trans-mem-count').textContent = T().transMemCount(stats.totalCount || 0);
}

function renderTranslateState(st) {
  if (!st) return;
  const dict = T();
  translateBusy = !!st.busy;
  const btn = $('btn-translate');
  btn.classList.toggle('busy', translateBusy);
  btn.disabled = translateBusy;
  btn.textContent = translateBusy ? dict.btnTranslateBusy : dict.btnTranslate;
  if (st.memoryStats) renderTranslateMemoryStats(st.memoryStats);
}

function renderTranslatorConfig() {
  const tCfg = (appState && appState.config.translator) || { engine: 'free', apiUrl: '', apiKey: '', model: 'deepseek-chat' };
  $('sel-trans-engine').value = tCfg.engine || 'free';
  $('input-trans-url').value = tCfg.apiUrl || '';
  $('input-trans-key').value = tCfg.apiKey || '';
  $('input-trans-model').value = tCfg.model || 'deepseek-chat';
  $('trans-openai-fields').classList.toggle('hidden', tCfg.engine !== 'openai');
}

async function init() {
  appState = await api.getInitialState();
  const initMode = appState.ui && (appState.ui.appLanguage === 'en' || appState.ui.appLanguage === 'orig')
    ? appState.ui.appLanguage
    : 'zh';
  curMode = initMode;
  curLang = initMode === 'en' ? 'en' : 'zh';
  const proxyCfg = appState.config.proxy;

  const activeMode = proxyCfg.mode === 'direct' ? 'direct' : 'mihomo';
  proxyCfg.mode = activeMode;
  const modeRadio = document.querySelector(`input[name="proxyMode"][value="${activeMode}"]`);
  if (modeRadio) modeRadio.checked = true;
  renderProxyModeSections(activeMode);

  $('chk-auto-disconnect').checked = !!proxyCfg.autoDisconnectInGame;
  $('chk-bypass-game').checked = !!proxyCfg.bypassGameDomainDuringLogin;
  $('input-sub-url').value = proxyCfg.subscriptionUrl || '';

  renderUiState(appState.ui);
  renderTranslatorConfig();
  applyStaticI18n();

  // Push events
  api.onStateEvent('status:proxy', (st) => { appState.proxy = st; renderProxyStatus(st); });
  api.onStateEvent('status:cache', (c) => { appState.cache = c; renderCacheCompact(c); });
  api.onStateEvent('status:perf', (p) => { appState.perf = p; renderPerfStatus(p); });
  api.onStateEvent('status:translate', (t) => renderTranslateState(t));
  api.onStateEvent('status:updater', (u) => { appState.updater = u; renderUpdaterState(u); });
  api.onStateEvent('status:ui', (u) => { appState.ui = u; renderUiState(u); });

  // Toolbar bindings
  $('btn-proxy-pill').addEventListener('click', async () => {
    const wantEnable = !appState.proxy.proxyActive;
    const st = await api.manualSwitchProxy(wantEnable);
    appState.proxy = st;
    renderProxyStatus(st);
    showToast(st.proxyActive ? T().toastProxyOn : T().toastProxyOff);
  });

  $('btn-eco-pill').addEventListener('click', async () => {
    const st = await api.toggleEcoMode();
    appState.perf = st;
    renderPerfStatus(st);
    showToast(st.ecoManual ? T().toastEcoOn : T().toastEcoOff(st.config.fgFps));
  });

  $('btn-update-pill').addEventListener('click', async () => {
    if (appState.ui.drawerTab !== 'perf') await api.toggleDrawer('perf');
    renderUpdaterState(await api.getUpdaterState());
  });

  $('btn-translate').addEventListener('click', async () => {
    if (translateBusy) return;
    await api.translateScreen();
  });

  $('btn-language').addEventListener('click', () => {
    const r = $('btn-language').getBoundingClientRect();
    api.openLanguageMenu({ x: Math.round(r.left), y: Math.round(r.bottom + 2) });
  });

  document.querySelectorAll('[data-zh-style]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const style = btn.dataset.zhStyle;
      appState.ui.zhStyle = await api.setZhStyle(style);
      renderUiState(appState.ui);
    });
  });

  $('btn-open-trans-mem').addEventListener('click', () => api.openTranslateMemoryFile());
  $('btn-clear-trans-mem').addEventListener('click', async () => {
    const stats = await api.clearTranslateMemory();
    renderTranslateMemoryStats(stats);
    showToast(T().toastMemCleared);
  });

  $('btn-reload').addEventListener('click', () => api.reloadGame());
  $('btn-home').addEventListener('click', () => api.goHome());
  $('btn-mute').addEventListener('click', () => api.toggleMute());

  for (const t of ['proxy', 'perf']) {
    $(`tab-${t}`).addEventListener('click', async () => {
      await api.toggleDrawer(t);
      if (t === 'perf') {
        renderPerfStatus(await api.getPerfStatus());
        renderCacheCompact(await api.getCacheStats());
      }
    });
  }
  document.querySelectorAll('[data-close]').forEach(btn => {
    btn.addEventListener('click', () => api.toggleDrawer(null));
  });

  // Proxy settings bindings
  document.querySelectorAll('input[name="proxyMode"]').forEach(r => {
    r.addEventListener('change', async () => {
      const mode = r.value;
      appState.config.proxy.mode = mode;
      renderProxyModeSections(mode);
      const res = await api.updateProxySettings({ mode });
      appState.proxy = res.status;
      renderProxyStatus(res.status);
    });
  });
  $('chk-auto-disconnect').addEventListener('change', (e) => {
    api.updateProxySettings({ autoDisconnectInGame: e.target.checked });
  });
  $('chk-bypass-game').addEventListener('change', (e) => {
    api.updateProxySettings({ bypassGameDomainDuringLogin: e.target.checked });
  });
  if ($('btn-reset-proxy-traffic')) {
    $('btn-reset-proxy-traffic').addEventListener('click', async () => {
      const res = await api.updateProxySettings({ trafficStats: { uploadBytes: 0, downloadBytes: 0 } });
      if (res && res.status) {
        appState.proxy = res.status;
        renderProxyStatus(res.status);
      }
      showToast(T().toastTrafficReset);
    });
  }
  $('btn-fetch-sub').addEventListener('click', async () => {
    const url = $('input-sub-url').value.trim();
    if (!url) return;
    const btn = $('btn-fetch-sub');
    btn.disabled = true;
    btn.textContent = T().btnFetching;
    try {
      const res = await api.fetchSubscription(url);
      appState.config.proxy.subscriptionUrl = url;
      appState.config.proxy.nodes = res.nodes;
      appState.config.proxy.selectedNode = res.selectedNode;
      $('sub-meta').textContent = T().subSuccess(res.count, res.japanCount);
      $('sub-meta').style.color = '#86efac';
      $('proxy-error').textContent = '';
      renderNodeList();
    } catch (e) {
      const cleanMsg = String(e.message || e).replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i, '');
      $('sub-meta').textContent = cleanMsg;
      $('sub-meta').style.color = '#fca5a5';
      $('proxy-error').textContent = cleanMsg;
    } finally {
      btn.disabled = false;
      btn.textContent = T().btnFetch;
    }
  });
  $('input-node-filter').addEventListener('input', renderNodeList);
  $('btn-test-selected').addEventListener('click', async () => {
    const node = appState.config.proxy.selectedNode;
    if (!node) return;
    try {
      const delay = await api.testNodeDelay(node);
      nodeDelays[node] = delay;
      renderNodeList();
      showToast(delay > 0 ? `${node}: ${delay}ms` : `${node}: Timeout`);
    } catch (e) {
      nodeDelays[node] = -1;
      renderNodeList();
    }
  });
  $('btn-proxy-apply-reload').addEventListener('click', async () => {
    await api.manualSwitchProxy(true);
    await api.goHome();
  });

  // Performance bindings
  document.querySelectorAll('[data-fg-fps]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const fgFps = Number(btn.dataset.fgFps);
      const st = await api.updatePerfSettings({ fgFps });
      appState.perf = st;
      renderPerfStatus(st);
    });
  });
  document.querySelectorAll('[data-bg-fps]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const bgFps = Number(btn.dataset.bgFps);
      const st = await api.updatePerfSettings({ bgFps });
      appState.perf = st;
      renderPerfStatus(st);
    });
  });
  document.querySelectorAll('[data-dpr]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const dprScale = Number(btn.dataset.dpr);
      const st = await api.updatePerfSettings({ dprScale });
      appState.perf = st;
      renderPerfStatus(st);
    });
  });
  $('btn-perf-apply-reload').addEventListener('click', () => api.reloadGame());
  $('chk-block-trackers').addEventListener('change', async (e) => {
    const st = await api.updatePerfSettings({ blockTrackers: e.target.checked });
    appState.perf = st;
    renderPerfStatus(st);
  });

  // Translator settings bindings
  $('sel-trans-engine').addEventListener('change', async (e) => {
    const engine = e.target.value;
    appState.config.translator = await api.updateTranslatorSettings({ engine });
    renderTranslatorConfig();
    if (engine === 'free') showToast(T().toastTransSaved);
  });
  $('btn-save-trans').addEventListener('click', async () => {
    appState.config.translator = await api.updateTranslatorSettings({
      engine: $('sel-trans-engine').value,
      apiUrl: $('input-trans-url').value.trim(),
      apiKey: $('input-trans-key').value.trim(),
      model: $('input-trans-model').value.trim() || 'deepseek-chat'
    });
    showToast(T().toastTransSaved);
  });

  // Storage bindings
  $('range-cache-gb').addEventListener('input', (e) => {
    $('cache-max-gb-label').textContent = `${e.target.value} GB`;
  });
  $('range-cache-gb').addEventListener('change', async (e) => {
    const gb = Number(e.target.value) || 6;
    renderCacheCompact(await api.updateCacheSettings({ maxSizeGB: gb }));
  });
  $('btn-choose-data-dir').addEventListener('click', async () => {
    const res = await api.chooseDataDir();
    if (res && !res.canceled) $('cache-dir-path').textContent = res.dataDir;
  });
  $('btn-reset-data-dir').addEventListener('click', async () => {
    const res = await api.resetDataDir();
    if (res && res.dataDir) $('cache-dir-path').textContent = res.dataDir;
  });
  $('btn-open-cache-dir').addEventListener('click', () => api.openCacheFolder());

  // Updater bindings
  $('btn-check-update').addEventListener('click', async () => {
    const st = await api.checkUpdates();
    renderUpdaterState(st);
  });
  $('btn-apply-hot-update').addEventListener('click', async () => {
    try { await api.applyHotUpdate(); } catch (e) { showToast(String(e.message || e)); }
  });
  $('btn-download-exe').addEventListener('click', () => api.openReleaseDownload());
}

init();
