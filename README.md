# Kurisute Launcher

Portable Windows desktop launcher for the DMM / FANZA game **クリステの遺宝X (Kurisute no Ihou X)**.

[中文](#中文) | [日本語](#日本語) | [English](#english)

---

<a id="中文"></a>

## 中文

### 核心功能
- **16:9 纯净画面**：自动去除 DMM 顶栏、侧边栏与白边，支持全屏（`F11`）、隐藏顶栏（`F10`）与老板键（`Alt+Q`）。
- **内置登录代理（Mihomo）**：粘贴订阅链接即可拉取节点并置顶日本节点；仅登录阶段走代理，**进游戏后自动断开切直连**，登录期静态资源 CDN 自动分流并统计代理流量。
- **三语模式（`🌐 Language ▾`）**：支持 **`中文`**（激活内置中文 + `TIEJILITI` 全字库零缺字 + 可选繁体）、**`日本語`**（原版日文 + 日语 UI）与 **`English`**（英文 UI + 日文剧情，Beta）。
- **战斗辅助与实用工具**：
  - **自动模式**：支持活动自动推关（Easy → Normal → Hard）、爬塔自动推关（1~50 层）、重复刷关（按胜利次数与最大连续失败数控制），`Alt+0` 一键急停。
  - **战力提升统计**：自动记录每场战斗各角色战力成长、按角色/最近战斗展开查询，并标记连续 0 提升的瓶颈角色。
  - **实用悬浮窗**：**爬塔满星编队查询**（自动读取当期爬塔职业限制并按战力列出可用角色，隐藏已满星层）与 **任务清单查询**（按每日/每周/活动/未完成分类并显示奖励）。
- **屏幕手动翻译（`F8` / `F7`，Beta）**：按 `F8` 识别翻译当前画面并自动存入本地词典，再按恢复原文，`F7` 删除重译；支持免费引擎与自定义 OpenAI 兼容 API（需安装 Windows 日语 OCR 组件）。
- **便携缓存与降温省电**：全部数据与游戏缓存存于同目录 `launcher_data/`（不占 C 盘，更新 `.exe` 放回同目录即可无缝继承缓存与配置）；支持前台/后台限帧（默认 `30/15 FPS`）、锁定 `1.0x` 渲染倍率与广告拦截。

### 快速使用
1. 前往 **[Releases](https://github.com/mononocerus/kurisute-launcher/releases)** 下载 `kurisute-launcher-x.x.x-portable.exe`。
2. 放到非系统盘目录（如 `D:\KurisuteLauncher\`）双击运行；**旧版用户将新版 `.exe` 放入原文件夹即可直接沿用全部缓存与配置**。
3. 在 **「代理」** 中粘贴订阅链接 → 拉取并选择日本节点 → 点击「应用代理并刷新登录」。

### 快捷键
`F8` 翻译/恢复 · `F7` 删除当前译文重译 · `Alt+0` 停止自动模式 · `Alt+Q` 老板键 · `F11` 全屏 · `F10` 隐藏顶栏 · `F5` 刷新

---

<a id="日本語"></a>

## 日本語

### 主な機能
- **16:9 ボーダレス表示**：DMM のヘッダー・サイドバー・余白を自動非表示。フルスクリーン（`F11`）、バー非表示（`F10`）、ボスキー（`Alt+Q`）対応。
- **内蔵ログインプロキシ（Mihomo）**：購読 URL からノード取得・日本ノード優先表示。ログイン認証時のみプロキシ経由とし、**ゲーム起動後は自動で直接接続へ切替**（ゲーム素材は常時直接接続・通信量表示付き）。
- **3言語切替（`🌐 Language ▾`）**：**`中文`** / **`日本語`**（オリジナル日本語版＋日本語 UI） / **`English`**（英語 UI・Beta）をワンクリック切替。
- **戦闘アシスト＆便利ツール**：
  - **オートモード**：イベント自動攻略（Easy→Normal→Hard）、塔オート攻略（1〜50階）、周回バトル（目標勝利数・最大連続敗北数設定可）、`Alt+0` で緊急停止。
  - **戦力上昇ログ**：戦闘ごとのキャラ戦力上昇を自動記録し、キャラ別・履歴別で展開表示（停滞キャラの自動マーク対応）。
  - **オーバーレイ支援**：**塔フルスター編成検索**（未達成の職業制限条件と一致する所持キャラを戦力順表示）と **ミッション進捗一覧**（デイリー／ウィークリー／イベント／未達成・報酬表示）。
- **画面手動翻訳（`F8` / `F7`・Beta）**：`F8` で画面内テキストを OCR 翻訳しローカル辞書へ自動保存、`F7` で削除して再翻訳（Windows 日本語 OCR パックが必要）。
- **ポータブル設計＆省電力**：キャッシュ・Cookie・設定はすべて同フォルダの `launcher_data/` に保存（新版 `.exe` を同じフォルダに置けばキャッシュと設定をそのまま引き継ぎ可能）。FPS 上限（既定 `30/15 FPS`）、描画倍率 `1.0x` 固定、広告ブロック対応。

### クイックスタート
1. **[Releases](https://github.com/mononocerus/kurisute-launcher/releases)** から `kurisute-launcher-x.x.x-portable.exe` をダウンロード。
2. 任意のフォルダに配置して起動（アップデート時は旧 `.exe` と同じフォルダに置くだけでデータ引き継ぎ）。
3. 必要な場合は **「プロキシ」** で購読 URL を設定してログインしてください。

### ショートカット
`F8` 翻訳/解除 · `F7` 訳文削除 · `Alt+0` オート停止 · `Alt+Q` ボスキー · `F11` 全画面 · `F10` バー非表示 · `F5` 更新

---

<a id="english"></a>

## English

### Key Features
- **Borderless 16:9 View**: Strips DMM chrome/margins and scales cleanly to 16:9, with fullscreen (`F11`), toolbar toggle (`F10`), and Boss Key (`Alt+Q`).
- **Built-in Login Proxy (Mihomo)**: Fetches nodes from Clash/v2ray/Base64 subscriptions (Japan nodes pinned), proxies DMM login only, then **auto-disconnects to direct connection** once in-game while bypassing static game CDNs.
- **3 Language Modes (`🌐 Language ▾`)**: **`中文`** (built-in CN + full `TIEJILITI` font fix + optional Traditional CN), **`日本語`** (unmodified JP + Japanese UI), and **`English`** (English UI + JP story, Beta).
- **Battle Assistant & Overlays**:
  - **Auto Mode**: Event auto-push (Easy → Normal → Hard), Tower auto-push (Floors 1–50), and Repeat Battle (victory cap & consecutive defeat cap), with `Alt+0` emergency stop.
  - **Power Growth Tracker**: Logs per-battle character combat power gains, filterable by character or recent battles, with bottleneck badges.
  - **In-Game Overlays**: **Tower Full-Star Helper** (auto-reads active tower job restrictions and lists matching owned characters by power, hiding completed floors) and **Quest Progress List** (Daily / Weekly / Event / Active with rewards).
- **On-Screen Translator (`F8` / `F7`, Beta)**: OCR-translates on-screen text with local dictionary caching (`F7` to delete & retry); supports free engine and custom OpenAI-compatible APIs (requires Windows Japanese OCR pack).
- **Portable Cache & Cooling**: Stores all game cache, cookies, and settings in `launcher_data/` next to the `.exe` (drop a newer `.exe` into the same folder to keep all cached data). Includes live FPS cap (`30/15 FPS`), `1.0x` WebGL render scale lock, and tracker blocking.

### Quick Start
1. Download `kurisute-launcher-x.x.x-portable.exe` from **[Releases](https://github.com/mononocerus/kurisute-launcher/releases)**.
2. Place it in any non-system folder and run. **Upgrading? Just place the new `.exe` in your existing folder to keep all cache and settings.**
3. Open **Proxy**, paste your subscription URL, pick a Japan node, and click **Apply Proxy & Reload Login**.

### Hotkeys
`F8` Translate/Toggle · `F7` Delete & Retry · `Alt+0` Stop Auto · `Alt+Q` Boss Key · `F11` Fullscreen · `F10` Hide Bar · `F5` Reload

---

### Local Build & Privacy
```bash
npm install          # Node.js 20+; place Windows x64 mihomo.exe in bin/mihomo.exe
npm start            # Run locally
npm run build        # Build portable .exe into dist/
```
All configs, proxy subscriptions, cookies, and game caches stay strictly inside your local `launcher_data/` folder and are never uploaded. Provided for personal learning and local gameplay convenience only.
