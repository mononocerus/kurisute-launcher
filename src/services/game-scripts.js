'use strict';

const fs = require('fs');
const path = require('path');

// 0. Early WASM memory capture hook (runs before Unity loader creates WASM memory, handles private closures)
const WASM_CAPTURE_HOOK_SOURCE = `
(function () {
  try {
    if (window.__crystalWasmHookInstalled) return;
    const host = location.hostname || '';
    if (!host.endsWith('.cloudfront.net') && host !== 'games.mofushippo.com') return;
    window.__crystalWasmHookInstalled = true;

    const recordMem = (exports) => {
      try {
        if (exports && exports.memory && exports.memory.buffer) {
          const prev = window.__crystalCapturedWasmMemory;
          if (!prev || exports.memory.buffer.byteLength >= prev.buffer.byteLength) {
            window.__crystalCapturedWasmMemory = exports.memory;
          }
        }
      } catch (_) {}
    };

    const origInst = WebAssembly.instantiate;
    if (typeof origInst === 'function') {
      WebAssembly.instantiate = function () {
        const p = origInst.apply(this, arguments);
        return Promise.resolve(p).then((res) => {
          if (res && res.instance) recordMem(res.instance.exports);
          else if (res && res.exports) recordMem(res.exports);
          return res;
        });
      };
    }

    const origInstStream = WebAssembly.instantiateStreaming;
    if (typeof origInstStream === 'function') {
      WebAssembly.instantiateStreaming = function () {
        const p = origInstStream.apply(this, arguments);
        return Promise.resolve(p).then((res) => {
          if (res && res.instance) recordMem(res.instance.exports);
          return res;
        });
      };
    }
  } catch (e) {}
})();
`;

// 0b. Performance & Power-Saving Optimizer (FPS limiter + DPR cap + live FPS telemetry)
function buildPerfOptimizerSource(perfCfg) {
  const fgFps = Number(perfCfg && perfCfg.fgFps !== undefined ? perfCfg.fgFps : 30);
  const bgFps = Number(perfCfg && perfCfg.bgFps !== undefined ? perfCfg.bgFps : 15);
  const dprScale = Number(perfCfg && perfCfg.dprScale !== undefined ? perfCfg.dprScale : 1.0);

  return `
(function () {
  try {
    const host = location.hostname || '';
    if (!host.endsWith('.cloudfront.net') && host !== 'games.mofushippo.com') return;

    // 1. Lock devicePixelRatio BEFORE Unity creates the WebGL canvas (prevents 2K/4K overdraw on HiDPI laptops)
    const targetDpr = ${dprScale};
    if (targetDpr > 0 && !window.__crystalDprLocked) {
      window.__crystalDprLocked = true;
      try {
        Object.defineProperty(window, 'devicePixelRatio', {
          configurable: true,
          get: function () { return targetDpr; }
        });
      } catch (_) {}
    }

    // 2. Live-adjustable requestAnimationFrame FPS limiter
    if (!window.__crystalPerfInstalled) {
      window.__crystalPerfInstalled = true;
      const state = {
        fgFps: ${fgFps},
        bgFps: ${bgFps},
        isBackground: false,
        ecoManual: false
      };
      window.__crystalPerfState = state;
      window.__crystalUpdatePerf = function (patch) {
        if (!patch || typeof patch !== 'object') return;
        if (patch.fgFps !== undefined) state.fgFps = Number(patch.fgFps) || 0;
        if (patch.bgFps !== undefined) state.bgFps = Number(patch.bgFps) || 15;
        if (patch.isBackground !== undefined) state.isBackground = !!patch.isBackground;
        if (patch.ecoManual !== undefined) state.ecoManual = !!patch.ecoManual;
      };

      const origRAF = window.requestAnimationFrame.bind(window);
      const origCancelRAF = window.cancelAnimationFrame.bind(window);
      const pending = new Map();
      let seqId = 1;
      let lastFrameTime = 0;
      let renderedFrames = 0;
      let lastReportTime = performance.now();

      function currentTargetFps() {
        if (state.ecoManual) return Math.min(state.bgFps || 15, 15);
        if (state.isBackground) return state.bgFps || 15;
        return state.fgFps || 0; // 0 = unlimited
      }

      window.requestAnimationFrame = function (cb) {
        if (typeof cb !== 'function') return origRAF(cb);
        const myId = seqId++;
        const entry = { canceled: false, nativeId: 0 };
        pending.set(myId, entry);

        function step(ts) {
          if (entry.canceled) return;
          const cap = currentTargetFps();
          if (cap > 0) {
            const minInterval = (1000 / cap) - 2.2;
            if (lastFrameTime > 0 && (ts - lastFrameTime) < minInterval) {
              entry.nativeId = origRAF(step);
              return;
            }
          }
          pending.delete(myId);
          lastFrameTime = ts;
          renderedFrames++;
          const elapsed = ts - lastReportTime;
          if (elapsed >= 1500) {
            const fps = Math.round((renderedFrames * 1000) / elapsed);
            renderedFrames = 0;
            lastReportTime = ts;
            console.info('__CRYSTAL_PERF_STATUS__:' + JSON.stringify({
              fps,
              targetFps: cap,
              isBackground: state.isBackground,
              ecoManual: state.ecoManual,
              dpr: window.devicePixelRatio
            }));
          }
          cb(ts);
        }

        entry.nativeId = origRAF(step);
        return myId;
      };

      window.cancelAnimationFrame = function (id) {
        const entry = pending.get(id);
        if (entry) {
          entry.canceled = true;
          origCancelRAF(entry.nativeId);
          pending.delete(id);
        } else {
          origCancelRAF(id);
        }
      };
    } else if (typeof window.__crystalUpdatePerf === 'function') {
      window.__crystalUpdatePerf({ fgFps: ${fgFps}, bgFps: ${bgFps} });
    }
  } catch (e) {}
})();
`;
}

// 1. Anti-suspend script: keeps Unity WebGL running smoothly in background / minimized
const ANTI_SUSPEND_SOURCE = `
(function () {
  try {
    if (window.__antiSuspendInstalled) return;
    Object.defineProperty(document, 'hidden', { configurable: true, get: function () { return false; } });
    Object.defineProperty(document, 'webkitHidden', { configurable: true, get: function () { return false; } });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: function () { return 'visible'; } });
    Object.defineProperty(document, 'webkitVisibilityState', { configurable: true, get: function () { return 'visible'; } });
    var stop = function (e) { e.stopImmediatePropagation(); };
    document.addEventListener('visibilitychange', stop, true);
    document.addEventListener('webkitvisibilitychange', stop, true);
    window.addEventListener('blur', stop, true);
    window.addEventListener('focusout', stop, true);
    window.addEventListener('pagehide', stop, true);
    try {
      Object.defineProperty(document, 'hasFocus', { configurable: true, get: function () { return function () { return true; }; } });
    } catch (e2) {}
    window.__antiSuspendInstalled = true;
  } catch (e) {}
})();
`;

// 2. Borderless mode script for DMM game page: removes white borders, DMM headers, sidebars, footers
function buildBorderlessSource(initialEnabled) {
  return `
(function () {
  try {
    if (location.hostname !== 'play.games.dmm.co.jp' || location.pathname.indexOf('/game/charsapple_x_879635') !== 0) {
      return;
    }
    if (window.__crystalBorderlessInstalled) {
      if (typeof window.__crystalSetBorderless === 'function') {
        window.__crystalSetBorderless(${initialEnabled ? 'true' : 'false'});
      }
      return;
    }
    window.__crystalBorderlessInstalled = true;

    const STYLE_ID = 'crystal-borderless-style';
    let enabled = ${initialEnabled ? 'true' : 'false'};

    function findGameIframe() {
      const byId = document.getElementById('game_frame');
      if (byId) return byId;
      const frames = Array.from(document.querySelectorAll('iframe'));
      return frames.find(f => {
        const src = f.getAttribute('src') || '';
        return src.includes('mofushippo.com') || src.includes('osapi.dmm.com') || src.includes('charsapple');
      }) || null;
    }

    function applyStyles() {
      let style = document.getElementById(STYLE_ID);
      const iframe = findGameIframe();

      // Safety: only hide outer DMM chrome AFTER the game iframe actually exists
      // (so age-gate, login prompts, or region notices remain 100% visible!)
      if (!enabled || !iframe) {
        if (style) style.remove();
        if (iframe && iframe.dataset.crystalOrigStyle !== undefined) {
          iframe.setAttribute('style', iframe.dataset.crystalOrigStyle);
        }
        return;
      }

      if (iframe.dataset.crystalOrigStyle === undefined) {
        iframe.dataset.crystalOrigStyle = iframe.getAttribute('style') || '';
      }
      iframe.classList.add('crystal-game-iframe');
      let parent = iframe.parentElement;
      while (parent && parent !== document.body && parent !== document.documentElement) {
        parent.classList.add('crystal-game-ancestor');
        parent = parent.parentElement;
      }

      if (!style) {
        style = document.createElement('style');
        style.id = STYLE_ID;
        style.textContent = \`
          html, body {
            margin: 0 !important;
            padding: 0 !important;
            width: 100vw !important;
            height: 100vh !important;
            overflow: hidden !important;
            background: #0d0f14 !important;
          }
          body > *:not(.crystal-game-ancestor):not(#crystal-helper-outside) {
            display: none !important;
            visibility: hidden !important;
          }
          #crystal-helper-outside {
            display: none !important;
          }
          .crystal-game-ancestor {
            position: static !important;
            margin: 0 !important;
            padding: 0 !important;
            width: 100vw !important;
            height: 100vh !important;
            max-width: none !important;
            max-height: none !important;
            border: none !important;
            background: #0d0f14 !important;
          }
          .crystal-game-ancestor > *:not(.crystal-game-ancestor):not(.crystal-game-iframe) {
            display: none !important;
          }
          iframe.crystal-game-iframe {
            position: fixed !important;
            top: 0 !important;
            left: 0 !important;
            width: 100vw !important;
            height: 100vh !important;
            min-width: 100vw !important;
            min-height: 100vh !important;
            margin: 0 !important;
            padding: 0 !important;
            border: 0 !important;
            z-index: 999999 !important;
            background: #0d0f14 !important;
            display: block !important;
            visibility: visible !important;
          }
        \`;
        (document.head || document.documentElement).appendChild(style);
      }
    }

    window.__crystalSetBorderless = function (val) {
      enabled = !!val;
      applyStyles();
    };

    const obs = new MutationObserver(() => {
      if (enabled) applyStyles();
    });
    const startObs = () => {
      applyStyles();
      if (document.body) {
        obs.observe(document.body, { childList: true, subtree: true });
      }
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', startObs, { once: true });
    } else {
      startObs();
    }
    setInterval(() => { if (enabled) applyStyles(); }, 1500);
  } catch (e) {}
})();
`;
}

// 3. Inside DMM osapi gadget iframe & Unity WebGL iframe: ensure canvas fills 100% cleanly without white margins
const GAME_IFRAME_FIT_SOURCE = `
(function () {
  try {
    const host = location.hostname || '';
    if (host === 'osapi.games.dmm.com') {
      if (window.__crystalOsapiFitInstalled) return;
      window.__crystalOsapiFitInstalled = true;
      const st = document.createElement('style');
      st.textContent = \`
        html, body { margin: 0 !important; padding: 0 !important; width: 100vw !important; height: 100vh !important; overflow: hidden !important; background: #0d0f14 !important; }
        iframe { position: fixed !important; inset: 0 !important; width: 100vw !important; height: 100vh !important; border: 0 !important; margin: 0 !important; padding: 0 !important; }
      \`;
      const add = () => (document.head || document.documentElement).appendChild(st);
      if (document.head || document.documentElement) add();
      else document.addEventListener('DOMContentLoaded', add, { once: true });
      return;
    }

    if (host !== 'games.mofushippo.com' && !host.endsWith('.cloudfront.net')) return;
    if (window.__crystalIframeFitInstalled) return;
    window.__crystalIframeFitInstalled = true;
    const style = document.createElement('style');
    style.id = 'crystal-iframe-fit-style';
    style.textContent = \`
      html, body {
        margin: 0 !important;
        padding: 0 !important;
        width: 100vw !important;
        height: 100vh !important;
        overflow: hidden !important;
        background: #0d0f14 !important;
        display: flex !important;
        align-items: center !important;
        justify-content: center !important;
      }
      #unity-container {
        width: min(100vw, calc(100vh * 16 / 9)) !important;
        height: min(100vh, calc(100vw * 9 / 16)) !important;
        margin: 0 !important;
        padding: 0 !important;
        display: flex !important;
        align-items: center !important;
        justify-content: center !important;
        position: relative !important;
        left: auto !important;
        top: auto !important;
        transform: none !important;
        overflow: hidden !important;
        background: #0d0f14 !important;
      }
      #unity-canvas, canvas {
        width: 100% !important;
        height: 100% !important;
        max-width: none !important;
        max-height: none !important;
        display: block !important;
        background: #0d0f14 !important;
      }
      #unity-footer, .webgl-footer {
        display: none !important;
      }
    \`;
    const inject = () => (document.head || document.documentElement).appendChild(style);
    if (document.head || document.documentElement) inject();
    else document.addEventListener('DOMContentLoaded', inject, { once: true });
  } catch (e) {}
})();
`;

// 4. Bridge that forwards crystal-cn-helper state to console with a structured prefix so main process reads it cleanly
const CN_STATUS_BRIDGE_SOURCE = `
(function () {
  try {
    const host = location.hostname || '';
    if (host !== 'games.mofushippo.com' && !host.endsWith('.cloudfront.net')) return;
    if (window.__crystalCnBridgeInstalled) return;
    window.__crystalCnBridgeInstalled = true;
    let lastJson = '';
    setInterval(() => {
      try {
        if (window.CrystalCN && typeof window.CrystalCN.status === 'function') {
          const st = window.CrystalCN.status();
          const j = JSON.stringify({
            phase: st.phase,
            values: st.values,
            writes: st.writes,
            lastError: st.lastError,
            scanElapsedMs: st.scanElapsedMs,
            unityReady: !!(window.unityInstance || window.__crystalCapturedWasmMemory || st.heapBytes > 0)
          });
          if (j !== lastJson) {
            lastJson = j;
            console.info('__CRYSTAL_CN_STATUS__:' + j);
          }
        }
      } catch (e) {}
    }, 800);
  } catch (e) {}
})();
`;

function loadChineseHelperSource() {
  const helperPath = path.join(__dirname, '..', 'assets', 'crystal-cn-helper.js');
  try {
    return fs.readFileSync(helperPath, 'utf8');
  } catch (e) {
    console.error('[GameScripts] Failed to read crystal-cn-helper.js:', e.message);
    return '';
  }
}

function buildCombinedInjectSource({ borderlessEnabled, chineseEnabled, performance }) {
  const parts = [
    WASM_CAPTURE_HOOK_SOURCE,
    buildPerfOptimizerSource(performance || {}),
    ANTI_SUSPEND_SOURCE,
    buildBorderlessSource(borderlessEnabled),
    GAME_IFRAME_FIT_SOURCE
  ];
  if (chineseEnabled) {
    const helper = loadChineseHelperSource();
    if (helper) {
      parts.push(helper);
      parts.push(CN_STATUS_BRIDGE_SOURCE);
    }
  }
  return parts.join('\n;\n');
}

module.exports = {
  ANTI_SUSPEND_SOURCE,
  buildBorderlessSource,
  buildCombinedInjectSource
};
