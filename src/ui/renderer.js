'use strict';

const api = window.launcherAPI;
const loadAccounts = accountPanel(api);

let appState = null;
let curMode = 'zh'; // 'zh' | 'orig' | 'en'
let curLang = 'zh'; // UI language: 'zh' | 'ja' | 'en'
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
  loadAccounts(curLang);
  const dict = T();
  document.title = dict.appTitle;
  $('lbl-brand').textContent = dict.brand;
  $('btn-translate').textContent = translateBusy ? dict.btnTranslateBusy : dict.btnTranslate;
  $('btn-translate').title = dict.btnTranslateTip;
  if ($('btn-language')) {
    $('btn-language').title = dict.modeSelectTip;
  }
  $('btn-reload').textContent = dict.btnReload;
  if ($('btn-home')) $('btn-home').textContent = dict.btnHome;
  $('btn-mute').title = dict.btnMuteTip;
  if ($('tab-gacha') && dict.tabGacha) $('tab-gacha').textContent = dict.tabGacha;
  if ($('tab-auto') && dict.tabAuto) $('tab-auto').textContent = dict.tabAuto;
  $('tab-proxy').textContent = dict.tabProxy;
  $('tab-perf').textContent = dict.tabSettings;

  $('input-sub-url').placeholder = dict.subPlaceholder;
  $('input-node-filter').placeholder = dict.subFilterPlaceholder;
  $('input-trans-url').placeholder = dict.transApiUrlPlaceholder;
  $('input-trans-key').placeholder = dict.transApiKeyPlaceholder;
  $('input-trans-model').placeholder = dict.transModelPlaceholder;
  if ($('input-growth-filter') && dict.growthFilterPlaceholder) {
    $('input-growth-filter').placeholder = dict.growthFilterPlaceholder;
  }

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
    if (latestGrowthData) renderGrowthDashboard(latestGrowthData);
    if (appState.gacha) renderGachaPanel(appState.gacha);
    if (appState.auto) renderAutoState(appState.auto);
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
  const nextUiLang = nextMode === 'en' ? 'en' : (nextMode === 'orig' ? 'ja' : 'zh');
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
  const tabs = ['gacha', 'auto', 'proxy', 'perf'];
  if (!ui.drawerTab || !tabs.includes(ui.drawerTab)) {
    drawer.classList.add('hidden');
  } else {
    drawer.classList.remove('hidden');
  }
  for (const t of tabs) {
    if ($(`tab-${t}`)) $(`tab-${t}`).classList.toggle('active', ui.drawerTab === t);
    if ($(`panel-${t}`)) $(`panel-${t}`).classList.toggle('hidden', ui.drawerTab !== t);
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
  $('chk-ssaa').checked = !!cfg.ssaa;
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

let growthView = 'chars';
let latestGrowthData = null;

function renderAutoConfig() {
  const cfg = (appState && appState.config && appState.config.auto) || {
    mode: 'activity',
    activity: { autoUseStamina: false, retryOnDefeat: false, maxConsecutiveDefeats: 3 },
    tower: { autoUseStamina: false, retryOnDefeat: false, maxConsecutiveDefeats: 3 },
    repeat: { maxWins: 10, maxStaminaPots: 0, maxConsecutiveDefeats: 3 }
  };
  const mode = (cfg.mode === 'repeat' || cfg.mode === 'tower') ? cfg.mode : 'activity';
  if ($('sel-auto-mode')) $('sel-auto-mode').value = mode;
  if ($('auto-cfg-activity')) $('auto-cfg-activity').classList.toggle('hidden', mode !== 'activity');
  if ($('auto-cfg-tower')) $('auto-cfg-tower').classList.toggle('hidden', mode !== 'tower');
  if ($('auto-cfg-repeat')) $('auto-cfg-repeat').classList.toggle('hidden', mode !== 'repeat');

  const act = cfg.activity || {};
  const twr = cfg.tower || {};
  const rep = cfg.repeat || {};
  if ($('chk-auto-act-stamina')) $('chk-auto-act-stamina').checked = !!act.autoUseStamina;
  if ($('auto-act-stamina-rows')) $('auto-act-stamina-rows').classList.toggle('hidden', !act.autoUseStamina);
  if ($('input-auto-act-maxlim')) $('input-auto-act-maxlim').value = String(act.maxLimitedPots ?? 5);
  if ($('input-auto-act-maxnor')) $('input-auto-act-maxnor').value = String(act.maxNormalPots ?? 0);
  if ($('chk-auto-act-retry')) $('chk-auto-act-retry').checked = !!act.retryOnDefeat;
  if ($('auto-act-defeat-row')) $('auto-act-defeat-row').classList.toggle('hidden', !act.retryOnDefeat);
  if ($('input-auto-act-maxdefeat')) $('input-auto-act-maxdefeat').value = String(act.maxConsecutiveDefeats || 3);

  if ($('chk-auto-twr-stamina')) $('chk-auto-twr-stamina').checked = !!twr.autoUseStamina;
  if ($('auto-twr-stamina-rows')) $('auto-twr-stamina-rows').classList.toggle('hidden', !twr.autoUseStamina);
  if ($('input-auto-twr-maxlim')) $('input-auto-twr-maxlim').value = String(twr.maxLimitedPots ?? 5);
  if ($('input-auto-twr-maxnor')) $('input-auto-twr-maxnor').value = String(twr.maxNormalPots ?? 0);
  if ($('chk-auto-twr-retry')) $('chk-auto-twr-retry').checked = !!twr.retryOnDefeat;
  if ($('auto-twr-defeat-row')) $('auto-twr-defeat-row').classList.toggle('hidden', !twr.retryOnDefeat);
  if ($('input-auto-twr-maxdefeat')) $('input-auto-twr-maxdefeat').value = String(twr.maxConsecutiveDefeats || 3);

  if ($('input-auto-rep-maxlim')) $('input-auto-rep-maxlim').value = String(rep.maxLimitedPots ?? 0);
  if ($('input-auto-rep-maxnor')) $('input-auto-rep-maxnor').value = String(rep.maxNormalPots ?? 0);
  if ($('input-auto-rep-maxdefeat')) $('input-auto-rep-maxdefeat').value = String(rep.maxConsecutiveDefeats || 3);
  updateRepeatEstimateHint();
}

function renderAutoState(st) {
  if (!st) return;
  const running = !!st.running;
  $('training-stop').classList.toggle('hidden', !running);
  if ($('tab-auto')) $('tab-auto').classList.toggle('auto-running', running);
  if ($('btn-auto-start')) $('btn-auto-start').classList.toggle('hidden', running);
  if ($('btn-auto-stop')) $('btn-auto-stop').classList.toggle('hidden', !running);
  if ($('auto-run-badge')) {
    const modeLabel = T().autoBadgeRunning || '运行中';
    $('auto-run-badge').textContent = running ? modeLabel : (T().autoBadgeIdle || '空闲');
    $('auto-run-badge').classList.toggle('ok', running);
  }
  if ($('auto-status-msg')) {
    $('auto-status-msg').textContent = st.message || T().autoIdleHint || '';
  }
  if ($('auto-stat-wins')) {
    $('auto-stat-wins').textContent = st.targetWins > 0 ? `${st.wins}/${st.targetWins}` : String(st.wins || 0);
  }
  if ($('auto-stat-defeats')) {
    $('auto-stat-defeats').textContent = String(st.defeats || 0);
  }
  if ($('auto-stat-streak')) {
    $('auto-stat-streak').textContent = `${st.consecutiveDefeats || 0}/${st.maxConsecutiveDefeats || 3}`;
  }
  if (st.sessionGrowth) {
    renderSessionGrowth(st.sessionGrowth);
  }
}

function renderSessionGrowth(session) {
  const el = $('auto-session-growth');
  if (!el) return;
  const dict = T();
  el.innerHTML = '';
  const chars = (session && session.chars) || [];
  if (chars.length === 0) {
    el.innerHTML = `<div class="hint" style="margin:0;">${dict.growthEmptyChars}</div>`;
    return;
  }
  for (const c of chars) {
    const row = document.createElement('div');
    row.className = 'growth-row';
    const bn = c.bottleneck ? `<span class="badge-bottleneck">${dict.growthBottleneck}</span>` : '';
    const dispName = (curLang === 'ja' && c.charNameJa) ? c.charNameJa : c.charName;
    const valCls = c.totalDelta > 0 ? 'g-val' : 'g-val zero';
    row.innerHTML = `
      <div>
        <div class="g-title">${dispName}${bn}</div>
        <div class="g-sub">${dict.growthBattlesExpand(c.battles)}</div>
      </div>
      <div class="${valCls}">${c.totalDelta > 0 ? '+' + c.totalDelta : '+0'}</div>
    `;
    el.appendChild(row);
  }
}

function fmtLocalTime(iso) {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  } catch (_) {
    return String(iso).slice(11, 19);
  }
}

let latestStaminaInv = { known: false, limitedTotal: 0, normalSmallCount: 0, currentStamina: null };

function updateRepeatEstimateHint() {
  const el = $('auto-rep-est-hint');
  if (!el) return;
  const lim = Math.max(0, Number($('input-auto-rep-maxlim') && $('input-auto-rep-maxlim').value) || 0);
  const nor = Math.max(0, Number($('input-auto-rep-maxnor') && $('input-auto-rep-maxnor').value) || 0);
  const cur = (latestStaminaInv && latestStaminaInv.currentStamina !== null && latestStaminaInv.currentStamina !== undefined)
    ? Number(latestStaminaInv.currentStamina)
    : 0;
  const totalStam = cur + (lim + nor) * 30;
  const hardRuns = Math.floor(totalStam / 24);
  const easyRuns = Math.floor(totalStam / 8);
  el.textContent = T().autoRepEst ? T().autoRepEst(totalStam, hardRuns, easyRuns) : '';
}

function applyStaminaInventoryLimits(inv) {
  if (!inv) return;
  latestStaminaInv = inv;
  const dict = T();
  const hintEl = $('auto-stamina-inv-hint');
  if (hintEl) {
    hintEl.textContent = inv.known
      ? dict.autoStaminaInv(inv.limitedTotal || 0, inv.normalSmallCount || 0)
      : dict.autoStaminaInvWait;
  }
  if (inv.known) {
    const maxLim = Math.max(0, Number(inv.limitedTotal) || 0);
    const maxNor = Math.max(0, Number(inv.normalSmallCount) || 0);
    for (const id of ['input-auto-act-maxlim', 'input-auto-twr-maxlim', 'input-auto-rep-maxlim']) {
      const inp = $(id);
      if (!inp) continue;
      inp.max = String(maxLim);
      if (Number(inp.value) > maxLim) inp.value = String(maxLim);
    }
    for (const id of ['input-auto-act-maxnor', 'input-auto-twr-maxnor', 'input-auto-rep-maxnor']) {
      const inp = $(id);
      if (!inp) continue;
      inp.max = String(maxNor);
      if (Number(inp.value) > maxNor) inp.value = String(maxNor);
    }
  }
  updateRepeatEstimateHint();
}

function renderGrowthDashboard(data) {
  if (!data) return;
  latestGrowthData = data;
  training.update(data.training, curLang);
  if (data.staminaInventory) applyStaminaInventoryLimits(data.staminaInventory);
  if (data.session) renderSessionGrowth(data.session);
  const el = $('growth-analytics-list');
  if (!el) return;
  el.innerHTML = '';
  const stats = data.stats || { chars: [], recent: [] };

  if (growthView === 'chars') {
    const dict = T();
    if (!stats.chars.length) {
      el.innerHTML = `<div class="hint" style="margin:0;">${dict.growthEmptyChars}</div>`;
      return;
    }
    for (const c of stats.chars) {
      const wrap = document.createElement('div');
      wrap.className = 'growth-item-wrap';
      const bn = c.bottleneck ? `<span class="badge-bottleneck">${dict.growthBottleneck}</span>` : '';
      const dispName = (curLang === 'ja' && c.charNameJa) ? c.charNameJa : c.charName;
      const head = document.createElement('div');
      head.className = 'growth-item-head';
      head.innerHTML = `
        <div>
          <div class="g-title">${dispName}${bn}</div>
          <div class="g-sub">${dict.growthBattlesExpand(c.battles)}</div>
        </div>
        <div class="${c.totalDelta > 0 ? 'g-val' : 'g-val zero'}">+${c.totalDelta}</div>
      `;
      const body = document.createElement('div');
      body.className = 'growth-item-body hidden';
      for (const h of (c.history || [])) {
        const sr = document.createElement('div');
        sr.className = 'growth-sub-row';
        const stName = (curLang === 'ja' && h.stageNameJa) ? h.stageNameJa : h.stageName;
        sr.innerHTML = `
          <span>${stName} <span class="g-time">${fmtLocalTime(h.ts)}</span></span>
          <span class="${h.deltaPower > 0 ? 'g-val' : 'g-val zero'}">+${h.deltaPower}</span>
        `;
        body.appendChild(sr);
      }
      head.addEventListener('click', () => body.classList.toggle('hidden'));
      wrap.appendChild(head);
      wrap.appendChild(body);
      el.appendChild(wrap);
    }
  } else {
    const dict = T();
    if (!stats.recent.length) {
      el.innerHTML = `<div class="hint" style="margin:0;">${dict.growthEmptyRecent}</div>`;
      return;
    }
    for (const r of stats.recent) {
      const wrap = document.createElement('div');
      wrap.className = 'growth-item-wrap';
      const head = document.createElement('div');
      head.className = 'growth-item-head';
      const stName = (curLang === 'ja' && r.stageNameJa) ? r.stageNameJa : r.stageName;
      head.innerHTML = `
        <div>
          <div class="g-title">${stName}</div>
          <div class="g-sub">${fmtLocalTime(r.ts)} · ${dict.growthRecentExpand}</div>
        </div>
        <span style="color:#64748b;font-size:11px;">${dict.growthPeople((r.gains || []).length)}</span>
      `;
      const body = document.createElement('div');
      body.className = 'growth-item-body hidden';
      for (const g of (r.gains || [])) {
        const sr = document.createElement('div');
        sr.className = 'growth-sub-row';
        const dispName = (curLang === 'ja' && g.charNameJa) ? g.charNameJa : g.charName;
        sr.innerHTML = `
          <span>${dispName}</span>
          <span class="${g.deltaPower > 0 ? 'g-val' : 'g-val zero'}">+${g.deltaPower}</span>
        `;
        body.appendChild(sr);
      }
      head.addEventListener('click', () => body.classList.toggle('hidden'));
      wrap.appendChild(head);
      wrap.appendChild(body);
      el.appendChild(wrap);
    }
  }
}

function renderTranslatorConfig() {
  const tCfg = (appState && appState.config.translator) || { engine: 'free', apiUrl: '', apiKey: '', model: 'deepseek-chat' };
  $('sel-trans-engine').value = tCfg.engine || 'free';
  $('input-trans-url').value = tCfg.apiUrl || '';
  $('input-trans-key').value = tCfg.apiKey || '';
  $('input-trans-model').value = tCfg.model || 'deepseek-chat';
  $('trans-openai-fields').classList.toggle('hidden', tCfg.engine !== 'openai');
}

function fmtRemainingTime(endTs) {
  const dict = T();
  if (!endTs) return dict.gachaTagPerm;
  const diff = endTs - Date.now();
  if (diff <= 0) return dict.gachaEnded;
  const days = Math.floor(diff / 86400000);
  const hours = Math.floor((diff % 86400000) / 3600000);
  const mins = Math.max(1, Math.floor((diff % 3600000) / 60000));
  return dict.gachaRemain(days, hours, mins);
}

function renderGachaPanel(state) {
  if (!state) return;
  appState.gacha = state;
  const dict = T();
  const isJa = curLang === 'ja';
  const g = state.gems || { known: false, total: 0, free: 0, paid: 0 };
  if ($('gacha-gems-sync')) {
    $('gacha-gems-sync').textContent = g.known ? dict.gachaSynced : dict.gachaWaitSync;
  }
  if ($('gacha-gems-total')) $('gacha-gems-total').textContent = g.known ? g.total.toLocaleString() : '--';
  if ($('gacha-gems-free')) $('gacha-gems-free').textContent = g.known ? g.free.toLocaleString() : '--';
  if ($('gacha-gems-paid')) $('gacha-gems-paid').textContent = g.known ? g.paid.toLocaleString() : '--';

  const listEl = $('gacha-banner-list');
  if (!listEl) return;
  const banners = state.banners || [];
  if (!banners.length) {
    listEl.innerHTML = `<div class="card auto-card"><div class="hint" style="margin:0;">${dict.gachaEmpty}</div></div>`;
    return;
  }

  listEl.innerHTML = '';
  for (const b of banners) {
    const card = document.createElement('div');
    card.className = 'gacha-card';
    const bName = isJa ? (b.nameJa || b.name) : (b.nameZh || b.name);
    const tagCls = b.poolTag === 'limited' ? 'limited' : 'perm';
    const tagLabel = b.poolTag === 'limited'
      ? dict.gachaTagLimited
      : (b.poolTag === 'to_perm' ? dict.gachaTagToPerm : dict.gachaTagPerm);
    const costCls = b.isPaid ? 'paid' : 'free';
    const costLabel = b.isTicket
      ? dict.gachaTicketPool
      : (b.isPaid ? dict.gachaPaidPool(b.cost1, b.cost10) : dict.gachaFreePool(b.cost1, b.cost10));

    let upHtml = '';
    if (b.ups && b.ups.length) {
      const rows = b.ups.map((u) => {
        const uName = isJa ? (u.nameJa || u.name) : (u.nameZh || u.name);
        const uJob = isJa ? (u.jobJa || u.jobName) : (curLang === 'en' ? (u.jobEn || u.jobName) : (u.jobZh || u.jobName));
        return `
        <div class="gacha-up-row">
          <span class="gacha-up-name">★${u.rarity} ${uName}<span class="gacha-up-job">[${uJob || '?'}]</span></span>
          <span class="gacha-up-rate">${(u.rate * 100).toFixed(2)}%</span>
        </div>`;
      }).join('');
      upHtml = `<div class="gacha-up-list">${rows}</div>`;
    } else {
      upHtml = `<div class="hint" style="margin:0;">${dict.gachaNoUp((b.probs.p3 * 100).toFixed(1))}</div>`;
    }

    const timeHtml = b.startTs && b.endTs
      ? `<div class="gacha-time-box">
           <span>${dict.gachaTimePrefix}${b.startText} ~ ${b.endText}</span>
           <span class="gacha-remain">⏳ ${fmtRemainingTime(b.endTs)}</span>
         </div>`
      : `<div class="gacha-time-box"><span>${dict.gachaTimePerm}</span></div>`;

    card.innerHTML = `
      <div class="gacha-card-head">
        <div class="gacha-card-title">${bName}</div>
        <span class="gacha-tag ${tagCls}">${tagLabel}</span>
      </div>
      <div class="gacha-tags">
        <span class="gacha-tag ${costCls}">${costLabel}</span>
        <span class="gacha-tag" style="background:#0f172a;border:1px solid #334155;color:#cbd5e1;">${dict.gachaRatePity((b.probs.p3 * 100).toFixed(1))}</span>
      </div>
      ${upHtml}
      ${timeHtml}
      <div class="gacha-card-foot">${dict.gachaClickAnalyze}</div>
    `;
    card.addEventListener('click', async () => {
      await api.toggleDrawer(null);
      await api.openGachaAnalysis(b.id);
    });
    listEl.appendChild(card);
  }
}

const training = createTrainingPanel(showToast);
async function init() {
  training.update(null, curLang);
  $('training-stop').onclick = () => $('btn-auto-stop').click();
  appState = await api.getInitialState();
  const initMode = appState.ui && (appState.ui.appLanguage === 'en' || appState.ui.appLanguage === 'orig')
    ? appState.ui.appLanguage
    : 'zh';
  curMode = initMode;
  curLang = initMode === 'en' ? 'en' : (initMode === 'orig' ? 'ja' : 'zh');
  const proxyCfg = appState.config.proxy;

  const activeMode = proxyCfg.mode === 'direct' ? 'direct' : 'mihomo';
  proxyCfg.mode = activeMode;
  const modeRadio = document.querySelector(`input[name="proxyMode"][value="${activeMode}"]`);
  if (modeRadio) modeRadio.checked = true;
  renderProxyModeSections(activeMode);

  $('chk-auto-disconnect').checked = !!proxyCfg.autoDisconnectInGame;
  $('auto-disconnect-warning').hidden = !proxyCfg.autoDisconnectInGame;
  $('chk-bypass-game').checked = !!proxyCfg.bypassGameDomainDuringLogin;
  $('input-sub-url').value = proxyCfg.subscriptionUrl || '';

  renderUiState(appState.ui);
  renderTranslatorConfig();
  renderAutoConfig();
  if (appState.auto) renderAutoState(appState.auto);
  if (appState.growth) renderGrowthDashboard(appState.growth);
  applyStaticI18n();

  // Push events
  api.onStateEvent('status:proxy', (st) => { appState.proxy = st; renderProxyStatus(st); });
  api.onStateEvent('status:cache', (c) => { appState.cache = c; renderCacheCompact(c); });
  api.onStateEvent('status:perf', (p) => { appState.perf = p; renderPerfStatus(p); });
  api.onStateEvent('status:translate', (t) => renderTranslateState(t));
  api.onStateEvent('status:updater', (u) => { appState.updater = u; renderUpdaterState(u); });
  api.onStateEvent('status:ui', (u) => { appState.ui = u; renderUiState(u); });
  api.onStateEvent('status:auto', (a) => { appState.auto = a; renderAutoState(a); });
  api.onStateEvent('status:growth', (g) => { appState.growth = g; renderGrowthDashboard(g); });
  api.onStateEvent('status:gacha', (ga) => { appState.gacha = ga; renderGachaPanel(ga); });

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
  if ($('btn-home')) $('btn-home').addEventListener('click', () => api.goHome());
  $('btn-mute').addEventListener('click', () => api.toggleMute());

  for (const t of ['gacha', 'auto', 'proxy', 'perf']) {
    $(`tab-${t}`).addEventListener('click', async () => {
      await api.toggleDrawer(t);
      if (t === 'perf') {
        renderPerfStatus(await api.getPerfStatus());
        renderCacheCompact(await api.getCacheStats());
      } else if (t === 'auto') {
        renderAutoState(await api.getAutoState());
        renderGrowthDashboard(await api.getGrowthStats({ charQuery: $('input-growth-filter').value, stageQuery: $('input-growth-filter').value }));
      } else if (t === 'gacha') {
        renderGachaPanel(await api.getGachaState());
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
    $('auto-disconnect-warning').hidden = !e.target.checked;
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
  $('chk-ssaa').addEventListener('change', async (e) => {
    const st = await api.updatePerfSettings({ ssaa: e.target.checked });
    appState.perf = st;
    renderPerfStatus(st);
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

  // Auto mode & growth analytics bindings
  const clampLim = (v) => {
    const n = Math.max(0, Number(v) || 0);
    return latestStaminaInv.known ? Math.min(n, latestStaminaInv.limitedTotal || 0) : n;
  };
  const clampNor = (v) => {
    const n = Math.max(0, Number(v) || 0);
    return latestStaminaInv.known ? Math.min(n, latestStaminaInv.normalSmallCount || 0) : n;
  };
  const collectAutoCfg = () => ({
    mode: $('sel-auto-mode').value,
    activity: {
      autoUseStamina: $('chk-auto-act-stamina').checked,
      maxLimitedPots: clampLim($('input-auto-act-maxlim').value),
      maxNormalPots: clampNor($('input-auto-act-maxnor').value),
      retryOnDefeat: $('chk-auto-act-retry').checked,
      maxConsecutiveDefeats: Math.max(1, Number($('input-auto-act-maxdefeat').value) || 3)
    },
    tower: {
      autoUseStamina: $('chk-auto-twr-stamina').checked,
      maxLimitedPots: clampLim($('input-auto-twr-maxlim').value),
      maxNormalPots: clampNor($('input-auto-twr-maxnor').value),
      retryOnDefeat: $('chk-auto-twr-retry').checked,
      maxConsecutiveDefeats: Math.max(1, Number($('input-auto-twr-maxdefeat').value) || 3)
    },
    repeat: {
      maxLimitedPots: clampLim($('input-auto-rep-maxlim').value),
      maxNormalPots: clampNor($('input-auto-rep-maxnor').value),
      maxConsecutiveDefeats: Math.max(1, Number($('input-auto-rep-maxdefeat').value) || 3)
    }
  });

  const saveAutoCfg = async () => {
    const patch = collectAutoCfg();
    appState.config.auto = await api.updateAutoConfig(patch);
    renderAutoConfig();
  };

  $('sel-auto-mode').addEventListener('change', saveAutoCfg);
  $('chk-auto-act-stamina').addEventListener('change', saveAutoCfg);
  $('input-auto-act-maxlim').addEventListener('change', saveAutoCfg);
  $('input-auto-act-maxnor').addEventListener('change', saveAutoCfg);
  $('chk-auto-act-retry').addEventListener('change', saveAutoCfg);
  $('input-auto-act-maxdefeat').addEventListener('change', saveAutoCfg);
  $('chk-auto-twr-stamina').addEventListener('change', saveAutoCfg);
  $('input-auto-twr-maxlim').addEventListener('change', saveAutoCfg);
  $('input-auto-twr-maxnor').addEventListener('change', saveAutoCfg);
  $('chk-auto-twr-retry').addEventListener('change', saveAutoCfg);
  $('input-auto-twr-maxdefeat').addEventListener('change', saveAutoCfg);
  $('input-auto-rep-maxlim').addEventListener('input', updateRepeatEstimateHint);
  $('input-auto-rep-maxnor').addEventListener('input', updateRepeatEstimateHint);
  $('input-auto-rep-maxlim').addEventListener('change', saveAutoCfg);
  $('input-auto-rep-maxnor').addEventListener('change', saveAutoCfg);
  $('input-auto-rep-maxdefeat').addEventListener('change', saveAutoCfg);

  $('btn-auto-start').addEventListener('click', async () => {
    const cfg = collectAutoCfg();
    appState.config.auto = await api.updateAutoConfig(cfg);
    await api.toggleDrawer(null); // Auto-collapse drawer so game runs full 16:9!
    await api.startAuto(cfg);
  });

  $('btn-auto-stop').addEventListener('click', async () => {
    await api.stopAuto();
  });

  if ($('btn-tower-helper')) {
    $('btn-tower-helper').addEventListener('click', async () => {
      await api.toggleDrawer(null);
      await api.openTowerHelper();
    });
  }
  if ($('btn-quest-helper')) {
    $('btn-quest-helper').addEventListener('click', async () => {
      await api.toggleDrawer(null);
      await api.openQuestHelper();
    });
  }

  document.querySelectorAll('[data-growth-view]').forEach(btn => {
    btn.addEventListener('click', () => {
      growthView = btn.dataset.growthView;
      document.querySelectorAll('[data-growth-view]').forEach(b => b.classList.toggle('active', b === btn));
      if (latestGrowthData) renderGrowthDashboard(latestGrowthData);
    });
  });

  $('input-growth-filter').addEventListener('input', async () => {
    const q = $('input-growth-filter').value.trim();
    renderGrowthDashboard(await api.getGrowthStats({ charQuery: q, stageQuery: '' }));
  });

  $('btn-growth-clear').addEventListener('click', async () => {
    renderGrowthDashboard(await api.clearGrowthStats());
    showToast('已清空战力成长记录');
  });
}

init();
