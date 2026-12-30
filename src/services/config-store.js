'use strict';

const fs = require('fs');
const path = require('path');

const DEFAULT_CONFIG = {
  proxy: {
    mode: 'mihomo', // 'mihomo' | 'direct'
    autoDisconnectInGame: false,
    bypassGameDomainDuringLogin: true,
    subscriptionUrl: '',
    selectedNode: '',
    nodes: [],
    rawProxies: [],
    lastSubUpdatedAt: null,
    trafficStats: {
      uploadBytes: 0,
      downloadBytes: 0
    }
  },
  display: {
    borderless: true,
    alwaysOnTop: false,
    autoMuteOnMinimize: true,
    bossKey: 'Alt+Q',
    windowWidth: 1280,
    windowHeight: 780
  },
  cache: {
    enabled: true,
    forceLongCache: true,
    maxSizeGB: 6
  },
  appLanguage: 'zh', // 'zh' (CN UI + built-in CN + image F8) | 'orig' (CN UI + JP orig + F8) | 'en' (EN UI + EN game UI & JP story + F8)
  zhStyle: 'sc',     // 'sc' (Simplified CN + built-in font fix) | 'tw' (Traditional CN via OpenCC)
  translator: {
    engine: 'free', // 'free' | 'openai'
    apiUrl: '',
    apiKey: '',
    model: 'deepseek-chat'
  },
  performance: {
    fgFps: 30,       // 0 = 不限, 60, 45, 30
    bgFps: 15,       // 最小化/后台自动降帧: 10, 15, 20, 30
    dprScale: 1.0,   // 1 = standard, 1.5 = SSAA
    blockTrackers: true
  },
  auto: {
    mode: 'activity', // 'activity' | 'tower' | 'repeat'
    activity: {
      autoUseStamina: false,
      maxLimitedPots: 5,
      maxNormalPots: 0,
      retryOnDefeat: false,
      maxConsecutiveDefeats: 3
    },
    tower: {
      autoUseStamina: false,
      maxLimitedPots: 5,
      maxNormalPots: 0,
      retryOnDefeat: false,
      maxConsecutiveDefeats: 3
    },
    repeat: {
      maxWins: 10,
      maxLimitedPots: 0,
      maxNormalPots: 0,
      maxConsecutiveDefeats: 3
    }
  }
};

function deepMerge(target, source) {
  if (!source || typeof source !== 'object') return target;
  const out = Array.isArray(target) ? [...target] : { ...target };
  for (const key of Object.keys(source)) {
    const val = source[key];
    if (val && typeof val === 'object' && !Array.isArray(val) && target[key] && typeof target[key] === 'object' && !Array.isArray(target[key])) {
      out[key] = deepMerge(target[key], val);
    } else if (val !== undefined) {
      out[key] = val;
    }
  }
  return out;
}

// Preserve the uncapped option (0) and migrate retired foreground presets.
function normalizeFps(config) {
  const fps = Number(config.performance?.fgFps);
  if (fps === 120 || fps === 144) {
    config.performance = { ...config.performance, fgFps: 60 };
  }
  // Old high-DPI settings were absolute, so projecting them onto physical DPR could overload GPUs.
  if (config.performance?.ssaa !== true) config.performance = { ...config.performance, ssaa: false, dprScale: 1 };
  else config.performance = { ...config.performance, dprScale: 1.5 };
  return config;
}

class ConfigStore {
  constructor(userDataPath) {
    this.filePath = path.join(userDataPath, 'launcher-config.json');
    this.data = normalizeFps(this._load());
  }

  _load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        return deepMerge(DEFAULT_CONFIG, JSON.parse(raw));
      }
    } catch (e) {
      console.error('[ConfigStore] Load failed, using defaults:', e.message);
    }
    return deepMerge(DEFAULT_CONFIG, {});
  }

  save() {
    try {
      const dir = path.dirname(this.filePath);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), 'utf8');
    } catch (e) {
      console.error('[ConfigStore] Save failed:', e.message);
    }
  }

  get() {
    return this.data;
  }

  // Keep runtime choices local to the open window. Persist only changed keys
  // through one shared writer so two windows cannot overwrite unrelated changes.
  forWindow() {
    let local = this.get();
    return {
      get: () => ({ ...local, proxy: { ...local.proxy, trafficStats: this.data.proxy.trafficStats } }),
      update: patch => {
        local = normalizeFps(deepMerge(local, patch));
        this.update(patch);
        return local;
      }
    };
  }

  update(patch) {
    this.data = normalizeFps(deepMerge(this.data, patch));
    this.save();
    return this.data;
  }
}

module.exports = { ConfigStore, DEFAULT_CONFIG };
