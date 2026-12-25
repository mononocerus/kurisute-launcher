# Kurisute Launcher

Enhanced portable Windows desktop launcher for the DMM / FANZA browser game **クリステの遺宝X (Kurisute no Ihou X)**.

[English](#english) | [中文说明](#中文说明)

> **Beta Notice:** The **English UI localization** and built-in **`F8` / `F7` manual on-screen translation** features are currently in **Beta** (under active testing and optimization). Translation accuracy, UI edge cases, and glossary entries are still being refined — feedback, issue reports, and PRs are welcome!

---

<a id="english"></a>

## English

### Key Features

- **Borderless 16:9 Gameplay**: Automatically removes DMM headers, sidebars, and white margins while scaling the game cleanly to 16:9. Supports fullscreen (`F11`) and hiding the top toolbar (`F10`).
- **Built-in Login Proxy (Mihomo) with Auto-Disconnect**:
  - Paste any subscription URL (Clash YAML / v2ray / SS / Trojan / VLESS / Hysteria2) to fetch nodes, pin Japan nodes to the top, and test latency.
  - Routes only DMM login & authentication through your selected node, then **automatically disconnects and switches to direct connection** once the game launches.
  - Bypasses static game asset CDNs during login to save proxy bandwidth.
- **Three Language Modes (`🌐 Language ▾`)**:
  - **中文 (Chinese)**: Activates the game's built-in Chinese, replaces missing JP UI font glyphs with the game's own full-coverage Simplified Chinese font (`TIEJILITI`, 100% coverage, zero missing characters), fills missing CN rows, and offers optional Traditional Chinese conversion (OpenCC).
  - **原文 (Japanese Original)**: Serves completely unmodified original Japanese game bundles.
  - **English (Beta)**: Replaces non-story UI, menus, skills, and item labels with pre-translated English and a curated 107-character/NPC name glossary while keeping story dialogue in original Japanese. Automatically adapts when future game updates add new text.
- **Manual On-Screen Translation (`F8` / `F7`, Beta)**:
  - Press **`F8`** (or click **`Trans`** / **`译`** on the toolbar) to OCR and translate on-screen dialogue or banners with multi-line paragraph merging and live game `Language` table matching; press **`F8`** again (or click the overlay) to toggle back to the original.
  - Accepted translations are automatically saved to your local dictionary (`launcher_data/translation-memory.json`). Press **`F7`** while translated to delete unsatisfactory results and retry with another engine or API.
  - Includes a zero-config free engine (Bing / Google) plus optional custom OpenAI-compatible AI API support (DeepSeek / OpenAI / Ollama) with automatic character-name glossary hints.
  - *Prerequisite*: Requires the Windows Japanese OCR pack (`Settings → Time & Language → Language & region → Add Japanese`).
- **Portable Same-Drive Cache (Zero C: Drive Usage)**:
  - Stores all game cache, login cookies, local dictionary, and settings inside a `launcher_data/` folder right next to the `.exe`.
  - Adjustable cache limit (**2 GB – 10 GB**, default 6 GB) and customizable storage directory for fast repeat launches.
- **Performance & Fan-Cooling**:
  - **Live foreground FPS cap** (`30 / 45 / 60 / Uncapped`, default `30 FPS`) to keep laptop fans quiet.
  - **Background / minimized eco mode** (`15 FPS` default with anti-throttle so auto-repeat farming keeps running silently).
  - **WebGL render scale lock** (`1.0x` default) to eliminate unnecessary GPU overdraw on HiDPI (125%–200%) Windows scaling.
  - **Ad & tracker blocker**, one-click mute, auto-mute when minimized, and Boss Key (`Alt + Q`).

### Quick Start

1. Download the latest `kurisute-launcher-x.x.x-portable.exe` from **[Releases](https://github.com/mononocerus/kurisute-launcher/releases)**.
2. Place the `.exe` in any non-system folder (e.g. `D:\KurisuteLauncher\`) and double-click to launch.
3. Open **Proxy** on the right panel, paste your subscription URL, click **Fetch**, pick a Japan node that supports DMM, and click **Apply Proxy & Reload Login**.
4. Log in to your DMM account. Once the game loads, the launcher automatically disconnects the proxy and switches to direct connection.
5. Switch modes anytime via the always-visible **`🌐 Language ▾`** button on the top toolbar.

### Hotkeys

| Hotkey | Action |
| :--- | :--- |
| `F8` | Translate screen / Toggle original (auto-saves to local dictionary) |
| `F7` | Delete current screen's translation from dictionary & retry |
| `Alt + Q` | Boss Key (hide window and mute; press again to restore) |
| `F11` | Toggle fullscreen |
| `F10` | Hide / Show top toolbar |
| `F5` / `Ctrl + R` | Reload game |
| `F12` | Open Developer Tools |

### Local Development & Build

```bash
# 1. Install dependencies (Node.js 20+ required)
npm install

# 2. Place Windows x64 mihomo.exe into bin/mihomo.exe

# 3. Run in development mode
npm start

# 4. Build portable Windows .exe (output in dist/)
npm run build
```

### Privacy & Disclaimer

- This project is completely open-source. All configs, subscription links, login cookies, local translation dictionaries, and game caches stay strictly inside your local `launcher_data/` folder and are never uploaded to any third-party server.
- Provided for personal learning and improved local gameplay experience only. Please do not use it to violate game terms of service or disrupt game balance.

---

<a id="中文说明"></a>

## 中文说明

专为 DMM / FANZA 网页游戏 **《クリステの遺宝X》（克里斯蒂的遗宝X）** 打造的 Windows 轻量化便携增强登陆器。

> **测试说明：** **英文界面（English UI）** 与内置 **`F8` / `F7` 手动翻译** 功能目前处于 **Beta 测试与持续优化阶段**，部分界面细节、译文与角色名表仍在不断完善中，欢迎反馈问题或提交 PR！

### 核心特性

- **纯游戏无白边画面**：自动隐藏 DMM 顶栏、侧边栏与白边，锁定标准 16:9 等比缩放，支持全屏（`F11`）与隐藏顶栏（`F10`）。
- **内置登录代理（Mihomo），进游戏自动断开切直连**：
  - 直接粘贴机场订阅链接（支持 Clash YAML / v2ray / SS / Trojan / VLESS / Hysteria2）即可拉取节点，自动置顶日本节点并支持测延迟；
  - 仅在 DMM 账号登录与鉴权阶段走日本节点，检测到进入游戏后**自动停止代理并切换直连**；
  - 登录阶段即对游戏静态资源 CDN 分流直连，节省机场流量。
- **三模式语言切换（顶栏常驻 `🌐 Language ▾` 按钮）**：
  - **中文（简体 / 繁體）**：激活游戏内置中文，将缺字日文字体替换为游戏自带的全字库中文字体（`TIEJILITI`，零缺字），补全缺失中文条目，并支持在设置中切换 OpenCC 繁体中文。
  - **原文（日本語）**：加载 100% 未修改的原版日文游戏资源。
  - **English（Beta）**：预翻译 UI、菜单、技能与道具文本，并内置 107 个角色/NPC 专有名词词库，同时保留剧情对白为日文原文；后续游戏更新时可自动适配新增文本。
- **手动屏幕翻译（`F8` / `F7`，Beta）**：
  - 按 **`F8`**（或点顶栏 **`译`** / **`Trans`**）识别并翻译当前画面文本或横幅图片，支持多行自动合并为整句并匹配实时游戏文本表；再按 **`F8`**（或点击译文遮罩）切换回原文。
  - 默认自动将已翻译文本保存到本地词典（`launcher_data/translation-memory.json`）；如对某次译文不满意，按 **`F7`** 即可删除该条记录，方便更换接口后重译。
  - 内置免费免配置引擎（微软必应 / Google），同时支持自定义 OpenAI 兼容 AI 接口（DeepSeek / OpenAI / Ollama），并自动注入角色名表提示词。
  - *前置要求*：需在 Windows「设置 → 时间和语言 → 语言和区域 → 添加日语」中安装基础日语 OCR 识别组件。
- **同盘便携缓存（不占 C 盘）**：
  - 默认在程序同文件夹下自动新建 `launcher_data` 文件夹保存游戏资源缓存、DMM 登录态、本地词典与配置；
  - 支持自由调节缓存上限（**2 GB ~ 10 GB**，默认 6 GB）与自定义存储目录，大幅加快二次启动速度。
- **性能与省电降温**：
  - **前台实时限帧**（`30 / 45 / 60 / 不限 FPS`，默认 `30 FPS`），显著降低风扇噪音；
  - **后台 / 最小化自动 15 FPS 静音挂机**（反后台暂停，自动周回不断线，大幅降温省电）；
  - **锁定渲染分辨率倍率**（默认 `1.0x`），避免 Windows 125%~200% 高分屏缩放导致的显卡超采；
  - **广告与第三方追踪拦截**、一键静音、最小化自动静音、`Alt + Q` 老板键一键隐藏静音。

### 快速使用（推荐）

1. 前往本仓库右侧 **[Releases](https://github.com/mononocerus/kurisute-launcher/releases)** 下载最新版的 `kurisute-launcher-x.x.x-portable.exe`。
2. 将 `.exe` 放到任意非系统盘文件夹（例如 `D:\KurisuteLauncher\`）中双击运行。
3. 首次打开在右侧 **「代理设置」** 粘贴你的机场订阅链接 → 点击 **「拉取」** → 选择一个支持 DMM 的日本节点 → 点击 **「应用代理并刷新登录」**。
4. 登录 DMM 账号进入游戏后，登陆器会自动断开代理并切回直连，后续启动免密秒进。
5. 随时点击顶栏常驻的 **`🌐 Language ▾`** 按钮切换「中文 / 原文 / English (Beta)」。

### 快捷键一览

| 快捷键 | 功能 |
| :--- | :--- |
| `F8` | 翻译当前画面 / 恢复原文（自动保存至本地词典） |
| `F7` | 从本地词典删除当前译文以便更换接口重译 |
| `Alt + Q` | 老板键（一键隐藏窗口并静音，再按恢复） |
| `F11` | 全屏 / 退出全屏 |
| `F10` | 隐藏 / 显示顶部工具栏 |
| `F5` / `Ctrl + R` | 重新载入游戏 |
| `F12` | 打开开发者调试台 |

### 本地开发与构建

```bash
# 1. 安装依赖（需要 Node.js 20+）
npm install

# 2. 将 Windows x64 版 mihomo.exe 放入 bin/mihomo.exe

# 3. 本地开发运行
npm start

# 4. 打包便携版 .exe（输出到 dist/）
npm run build
```

### 隐私与免责声明

- 本程序完全开源，所有配置、机场订阅、登录 Cookie、本地翻译词典及游戏缓存均仅存储在本地 `launcher_data` 文件夹中，绝不上传至任何第三方服务器。
- 本项目仅供个人学习与改善本地游玩体验，请勿用于任何破坏游戏平衡或违反服务条款的用途。
