'use strict';

const api = window.launcherAPI;

let appState = null;
let nodeDelays = {};
let toastTimer = null;

const $ = (id) => document.getElementById(id);

function showToast(msg, duration = 2600) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), duration);
}

function renderProxyStatus(status) {
  if (!status) return;
  const pill = $('btn-proxy-pill');
  const txt = $('proxy-pill-text');
  pill.classList.remove('pill-proxy', 'pill-gamedirect', 'pill-direct');

  if (status.proxyActive) {
    pill.classList.add('pill-proxy');
    txt.textContent = `代理中: ${(status.selectedNode || '内置节点').slice(0, 14)}`;
  } else if (status.phase === 'game-direct') {
    pill.classList.add('pill-gamedirect');
    txt.textContent = '已进游戏 · 代理断开直连';
  } else {
    pill.classList.add('pill-direct');
    txt.textContent = status.mode === 'direct' ? '直连模式' : '直连（点击启用代理）';
  }

  $('proxy-error').textContent = status.lastError || '';
  $('proxy-logs').textContent = (status.logs || []).join('\n');
}

function renderCnStatus(cn) {
  const el = $('btn-cn-toggle');
  if (!el) return;
  el.classList.remove('done', 'err');
  const cnEnabled = appState && appState.ui ? !!appState.ui.chineseEnabled : true;
  if (!cnEnabled) {
    el.textContent = '🇯🇵 日文原版';
    el.title = '当前为日文原版（文本完整不缺字），点击切换为内置中文';
    return;
  }
  if (!cn) {
    el.textContent = '🈳 中文: 等待游戏';
    return;
  }
  if (cn.phase === 'done') {
    el.classList.add('done');
    el.textContent = '🈳 中文已激活';
    el.title = '当前已激活内置中文，如遇部分新文本空缺可点击一键切回日文原版';
  } else if (cn.phase === 'scanning') {
    el.textContent = '🈳 定位中文中...';
  } else if (cn.phase === 'error') {
    el.classList.add('err');
    el.textContent = '🈳 中文异常';
    el.title = (cn.lastError || '') + '（点击切换语言）';
  } else {
    el.textContent = cn.unityReady ? '🈳 激活中...' : '🈳 中文: 等待游戏';
  }
}

function renderUiState(ui) {
  if (!ui) return;
  $('btn-mute').textContent = ui.isMuted ? '🔇' : '🔊';
  $('btn-mute').classList.toggle('active', !!ui.isMuted);
  renderCnStatus(appState ? appState.cn : null);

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
}

function renderProxyModeSections(mode) {
  $('mihomo-section').classList.toggle('hidden', mode !== 'mihomo');
}

function renderNodeList() {
  const listEl = $('node-list');
  const proxyCfg = appState.config.proxy;
  const nodes = proxyCfg.nodes || [];
  const keyword = ($('input-node-filter').value || '').trim().toLowerCase();
  const filtered = keyword
    ? nodes.filter(n => n.name.toLowerCase().includes(keyword) || n.type.toLowerCase().includes(keyword))
    : nodes;

  if (filtered.length === 0) {
    listEl.innerHTML = `<div class="task-empty">${nodes.length ? '没有匹配的节点' : '请先粘贴机场订阅链接并点击“拉取”'}</div>`;
    return;
  }

  listEl.innerHTML = '';
  for (const n of filtered) {
    const row = document.createElement('div');
    row.className = 'node-item' + (n.name === proxyCfg.selectedNode ? ' selected' : '');
    const delayVal = nodeDelays[n.name];
    const delayText = delayVal === undefined ? '' : (delayVal > 0 ? `${delayVal}ms` : '超时');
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
        showToast(`已选中节点：${n.name}`);
      } catch (e) {
        showToast('切换节点失败: ' + e.message);
      }
    });
    listEl.appendChild(row);
  }
}

function fmtMB(bytes) {
  return (Number(bytes || 0) / (1024 * 1024)).toFixed(1) + ' MB';
}

function renderCacheCompact(stats) {
  if (!stats) return;
  const maxGB = stats.maxSizeGB || 6;
  const totalBytes = Number(stats.totalDiskBytes || 0);
  if ($('cache-dir-path') && stats.dataDir) {
    $('cache-dir-path').textContent = stats.dataDir;
  }
  if ($('range-cache-gb')) $('range-cache-gb').value = String(maxGB);
  if ($('cache-max-gb-label')) $('cache-max-gb-label').textContent = `${maxGB} GB`;
  if ($('cache-usage-text')) {
    $('cache-usage-text').textContent = `当前已缓存 ${fmtMB(totalBytes)} / 上限 ${maxGB} GB`;
  }
}

function renderUpdaterState(u) {
  if (!u) return;
  const pill = $('btn-update-pill');
  const badge = $('updater-ver-badge');
  const txt = $('updater-status-text');
  const btnHot = $('btn-apply-hot-update');
  const btnExe = $('btn-download-exe');
  const btnCheck = $('btn-check-update');

  if (badge) badge.textContent = `v${u.currentVersion || '1.0.0'}`;
  if (btnCheck) btnCheck.disabled = !!u.checking || !!u.applying;

  if (u.hasUpdate) {
    pill.classList.remove('hidden');
    pill.textContent = `⬆️ v${u.latestVersion}`;
    txt.textContent = u.applying
      ? '正在下载热更新补丁并准备重启...'
      : `发现新版本 v${u.latestVersion}！${u.canHotUpdate ? '支持轻量热更新（约 40KB，1 秒生效）' : '请下载新版便携 .exe 覆盖升级'}`;
    txt.style.color = '#fde68a';
    btnHot.classList.toggle('hidden', !u.canHotUpdate);
    btnHot.disabled = !!u.applying;
    btnExe.classList.remove('hidden');
  } else {
    pill.classList.add('hidden');
    btnHot.classList.add('hidden');
    btnExe.classList.add('hidden');
    if (u.checking) {
      txt.textContent = '正在连接 GitHub 检查最新版本...';
      txt.style.color = '#94a3b8';
    } else if (u.error) {
      txt.textContent = `检查更新失败：${u.error}`;
      txt.style.color = '#fca5a5';
    } else {
      txt.textContent = `当前 v${u.currentVersion || '1.0.0'} 已是最新版本`;
      txt.style.color = '#86efac';
    }
  }
}

function renderPerfStatus(perf) {
  if (!perf) return;
  const cfg = perf.config || (appState && appState.config.performance) || { fgFps: 30, bgFps: 15, dprScale: 1.0, blockTrackers: true };
  const pill = $('btn-eco-pill');
  const isEco = !!perf.ecoManual;
  pill.classList.toggle('eco-on', isEco);
  if (isEco) {
    pill.textContent = `🌙 静音 ${perf.fps || cfg.bgFps} FPS`;
  } else if (perf.fps > 0) {
    pill.textContent = `⚡ ${perf.fps} FPS`;
  } else {
    pill.textContent = `⚡ 限 ${cfg.fgFps || '不限'} FPS`;
  }

  $('perf-live-fps').textContent = perf.fps > 0 ? `${perf.fps} FPS` : '-- FPS';
  $('perf-live-dpr').textContent = `${Number(perf.dpr || cfg.dprScale || 1).toFixed(1)}x`;
  $('perf-blocked-count').textContent = String(perf.blockedTrackersCount || 0);
  $('perf-mode-text').textContent = isEco ? '手动静音' : (perf.isBackground ? '后台省电' : '前台正常');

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

async function init() {
  appState = await api.getInitialState();
  const proxyCfg = appState.config.proxy;

  // Normalize legacy external mode to mihomo
  const activeMode = proxyCfg.mode === 'direct' ? 'direct' : 'mihomo';
  proxyCfg.mode = activeMode;
  const modeRadio = document.querySelector(`input[name="proxyMode"][value="${activeMode}"]`);
  if (modeRadio) modeRadio.checked = true;
  renderProxyModeSections(activeMode);

  $('chk-auto-disconnect').checked = !!proxyCfg.autoDisconnectInGame;
  $('chk-bypass-game').checked = !!proxyCfg.bypassGameDomainDuringLogin;
  $('input-sub-url').value = proxyCfg.subscriptionUrl || '';

  if (proxyCfg.nodes && proxyCfg.nodes.length) {
    const jpCount = proxyCfg.nodes.filter(n => n.isJapan).length;
    $('sub-meta').textContent = `已缓存 ${proxyCfg.nodes.length} 个节点（日本节点 ${jpCount} 个）`;
  }

  renderProxyStatus(appState.proxy);
  renderCnStatus(appState.cn);
  renderUiState(appState.ui);
  renderNodeList();
  renderPerfStatus(appState.perf);
  renderCacheCompact(appState.cache);
  renderUpdaterState(appState.updater);

  // Subscribe to main process push events
  api.onStateEvent('status:proxy', (st) => { appState.proxy = st; renderProxyStatus(st); });
  api.onStateEvent('status:cn', (cn) => { appState.cn = cn; renderCnStatus(cn); });
  api.onStateEvent('status:cache', (c) => { appState.cache = c; renderCacheCompact(c); });
  api.onStateEvent('status:perf', (p) => { appState.perf = p; renderPerfStatus(p); });
  api.onStateEvent('status:updater', (u) => { appState.updater = u; renderUpdaterState(u); });
  api.onStateEvent('status:ui', (u) => { appState.ui = u; renderUiState(u); });

  // Toolbar bindings
  $('btn-proxy-pill').addEventListener('click', async () => {
    const wantEnable = !appState.proxy.proxyActive;
    const st = await api.manualSwitchProxy(wantEnable);
    appState.proxy = st;
    renderProxyStatus(st);
    showToast(st.proxyActive ? '已手动开启代理' : '已切回直连');
  });

  $('btn-cn-toggle').addEventListener('click', async () => {
    const next = !appState.ui.chineseEnabled;
    await api.toggleChinese(next);
    appState.ui.chineseEnabled = next;
    renderCnStatus(appState.cn);
    showToast(next ? '已切换为「内置中文」，正在刷新游戏...' : '已切换为「日文原版」，正在刷新游戏...');
    await api.reloadGame();
  });

  $('btn-eco-pill').addEventListener('click', async () => {
    const st = await api.toggleEcoMode();
    appState.perf = st;
    renderPerfStatus(st);
    showToast(st.ecoManual ? '🌙 已开启挂机静音省电模式（限 15 FPS）' : `⚡ 已恢复正常帧率（${st.config.fgFps || '不限'} FPS）`);
  });

  $('btn-update-pill').addEventListener('click', async () => {
    if (appState.ui.drawerTab !== 'perf') {
      await api.toggleDrawer('perf');
    }
    renderUpdaterState(await api.getUpdaterState());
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

  $('btn-fetch-sub').addEventListener('click', async () => {
    const url = $('input-sub-url').value.trim();
    if (!url) { showToast('请先粘贴机场订阅链接'); return; }
    const btn = $('btn-fetch-sub');
    btn.disabled = true;
    btn.textContent = '拉取中...';
    $('sub-meta').textContent = '正在拉取订阅...';
    $('sub-meta').style.color = '#94a3b8';
    try {
      const res = await api.fetchSubscription(url);
      appState.config.proxy.subscriptionUrl = url;
      appState.config.proxy.nodes = res.nodes;
      appState.config.proxy.selectedNode = res.selectedNode;
      $('sub-meta').textContent = `导入成功：共 ${res.count} 个节点（日本 ${res.japanCount} 个）`;
      $('sub-meta').style.color = '#86efac';
      $('proxy-error').textContent = '';
      renderNodeList();
      showToast(`订阅导入成功，已自动选日本节点：${res.selectedNode}`);
    } catch (e) {
      const cleanMsg = String(e.message || e).replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i, '');
      $('sub-meta').textContent = cleanMsg;
      $('sub-meta').style.color = '#fca5a5';
      $('proxy-error').textContent = cleanMsg;
      showToast('订阅拉取失败，请看红色提示');
    } finally {
      btn.disabled = false;
      btn.textContent = '拉取';
    }
  });

  $('input-node-filter').addEventListener('input', renderNodeList);

  $('btn-test-selected').addEventListener('click', async () => {
    const node = appState.config.proxy.selectedNode;
    if (!node) { showToast('请先选择一个节点'); return; }
    showToast(`正在测速: ${node}...`);
    try {
      const delay = await api.testNodeDelay(node);
      nodeDelays[node] = delay;
      renderNodeList();
      showToast(delay > 0 ? `${node} 延迟 ${delay}ms` : `${node} 测速超时`);
    } catch (e) {
      nodeDelays[node] = -1;
      renderNodeList();
      showToast('测速失败: ' + e.message);
    }
  });

  $('btn-proxy-apply-reload').addEventListener('click', async () => {
    await api.manualSwitchProxy(true);
    await api.goHome();
    showToast('已开启登录代理并重新加载游戏页');
  });

  // Performance & power-saving bindings
  document.querySelectorAll('[data-fg-fps]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const fgFps = Number(btn.dataset.fgFps);
      const st = await api.updatePerfSettings({ fgFps });
      appState.perf = st;
      renderPerfStatus(st);
      showToast(`前台帧率上限已实时设为 ${fgFps ? fgFps + ' FPS' : '不限'}`);
    });
  });
  document.querySelectorAll('[data-bg-fps]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const bgFps = Number(btn.dataset.bgFps);
      const st = await api.updatePerfSettings({ bgFps });
      appState.perf = st;
      renderPerfStatus(st);
      showToast(`后台/最小化自动挂机帧率已设为 ${bgFps} FPS`);
    });
  });
  document.querySelectorAll('[data-dpr]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const dprScale = Number(btn.dataset.dpr);
      const st = await api.updatePerfSettings({ dprScale });
      appState.perf = st;
      renderPerfStatus(st);
      showToast(`渲染倍率已设为 ${dprScale ? dprScale + 'x' : '跟随系统'}（点击下方刷新立即生效）`);
    });
  });
  $('btn-perf-apply-reload').addEventListener('click', async () => {
    await api.reloadGame();
    showToast('正在刷新游戏应用新渲染倍率...');
  });
  $('chk-block-trackers').addEventListener('change', async (e) => {
    const st = await api.updatePerfSettings({ blockTrackers: e.target.checked });
    appState.perf = st;
    renderPerfStatus(st);
    showToast(e.target.checked ? '已开启广告与追踪脚本拦截' : '已关闭广告追踪拦截');
  });

  // Compact storage & cache size bindings
  $('range-cache-gb').addEventListener('input', (e) => {
    $('cache-max-gb-label').textContent = `${e.target.value} GB`;
  });
  $('range-cache-gb').addEventListener('change', async (e) => {
    const gb = Number(e.target.value) || 6;
    renderCacheCompact(await api.updateCacheSettings({ maxSizeGB: gb }));
    showToast(`缓存上限已设为 ${gb} GB（下次启动登陆器生效）`);
  });
  $('btn-choose-data-dir').addEventListener('click', async () => {
    const res = await api.chooseDataDir();
    if (res && !res.canceled) {
      $('cache-dir-path').textContent = res.dataDir;
      showToast('缓存保存位置已更新，重启登陆器后生效', 3500);
    }
  });
  $('btn-reset-data-dir').addEventListener('click', async () => {
    const res = await api.resetDataDir();
    if (res && res.dataDir) {
      $('cache-dir-path').textContent = res.dataDir;
      showToast('已恢复默认同目录 launcher_data，重启登陆器后生效', 3500);
    }
  });
  $('btn-open-cache-dir').addEventListener('click', () => api.openCacheFolder());

  // Updater bindings
  $('btn-check-update').addEventListener('click', async () => {
    const st = await api.checkUpdates();
    renderUpdaterState(st);
    if (st.hasUpdate) showToast(`发现新版本 v${st.latestVersion}！`);
    else if (!st.error) showToast('当前已是最新版本');
  });
  $('btn-apply-hot-update').addEventListener('click', async () => {
    try {
      showToast('正在下载轻量热更新并重启...');
      await api.applyHotUpdate();
    } catch (e) {
      showToast('热更新失败: ' + String(e.message || e));
    }
  });
  $('btn-download-exe').addEventListener('click', () => api.openReleaseDownload());
}

init();
