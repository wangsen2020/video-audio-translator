# Video Audio Translator

> **Windows 11 桌面歌词式实时语音翻译字幕开源客户端** — 一键开启监听，把占屏的微软原生白条移至屏幕之外，以网易云/QQ音乐桌面歌词般的全透明悬浮样式，将浏览器、播放器或会议里的外语语音实时翻译为中文字幕。

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![Platform: Windows 11](https://img.shields.io/badge/Platform-Windows%2011%2022H2%2B-0078D4.svg)](#运行要求)
[![Version](https://img.shields.io/badge/Version-0.2.2-0f766e.svg)](package.json)
[![Website: GoodExts](https://img.shields.io/badge/GoodExts-%E5%AE%98%E7%BD%91%E4%BB%8B%E7%BB%8D-1d9bf0.svg)](https://goodexts.com/zh/video-audio-translator)

> **官网介绍页**：[GoodExts · Video Audio Translator 中文介绍](https://goodexts.com/zh/video-audio-translator) ｜ [English Page](https://goodexts.com/video-audio-translator) ｜ [GoodExts 工具合集](https://goodexts.com/)

## 效果对比与界面预览

| 使用后：透明桌面歌词悬浮中文字幕 | 使用前：Windows 11 原生占屏英文白条 |
| :---: | :---: |
| ![桌面歌词实时中文翻译悬浮窗](assets/screenshots/desktop-lyric-overlay.jpg) | ![Windows 11 原生实时字幕白条](assets/screenshots/native-livecaptions-before.jpg) |

<p align="center">
  <img src="assets/screenshots/settings-panel.png" alt="桌面实时翻译字幕设置面板（支持免 Key 免费通道、本机 Ollama Qwen3 与本地持久化缓存）" width="520" />
</p>

## 核心特性

1. **一键开启监听，彻底隐藏原生占屏条**
   - 自动拉起 Windows 11 内置的 `LiveCaptions.exe`（可按配置自动写入源语言），将原生窗口设为 `WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_LAYERED`（透明度 0）并移至 `(-32000, -32000)` 视窗之外，彻底不挤压桌面或浏览器工作区，也不在左下角残留最小化胶囊。
   - 通过 **Windows UI Automation (UIA)** 实时监听 `CaptionsTextBlock` 文本变化。
   - 若系统尚未下载对应语言语音包，会自动弹窗提示并暂显原生窗口方便一键下载。

2. **大众音乐软件「桌面歌词」交互与样式**
   - **极简透明悬浮**：支持 **上英下中双语 / 仅中文 / 仅原文** 一键切换，右上角精简齿轮入口（悬停显现），支持多行历史上下文保留与到期渐隐。
   - **4 套歌词配色**：云音乐经典白、QQ 翡翠绿、高对比纯白、影院暖金；支持译文字号、文字透明度与底板透明实时调节。
   - **锁定鼠标穿透 (`WS_EX_TRANSPARENT`)**：锁定后字幕置顶叠在 X/YouTube/B站视频上方，鼠标点击直接穿透操作播放器暂停、全屏与进度条。

3. **智能逗号/句号断句 + 三层去重防刷屏**
   - **按完整子句与整句触发**：在 `整句完成后翻译` 模式下，依据句末标点（`. ? ! 。 ？ ！`，排除 `Mr.`、`U.S.`、`3.5`、`e.g.`）与实质逗号子句边界切分翻译，结合停顿超时兜底与无标点长句切分，减少语流中途闪烁。
   - **三层防重复机制**：在 UIA 流水线（30 条指纹窗口）、主进程已定稿队列与译文返回后三处执行精确及相近语义去重，避免重复或半重合句子在字幕框内反复堆叠。

4. **零配置免费翻译 + 本机 Ollama (Qwen3) + 持久化缓存**
   - **开箱即用**：默认使用免 API Key 免费通道（Google 免费翻译优先 + 微软 Edge 免费翻译自动容灾切换）。
   - **本机 Ollama / OpenAI 兼容**：针对本机 `:11434` Ollama 自动路由至原生 `/api/chat` 并强制 `think: false`、`keep_alive: "30m"`（实测 `qwen3:8b-local` 不再陷入长思维链，同时本地回环请求自动绕过系统代理），亦支持 DeepL API 与自定义 System Prompt。
   - **本地持久化翻译缓存**：自动落盘至 `translation-cache.json`（上限 5000 条 LRU，键名做空白与大小写归一化），重看同一视频或重启客户端直接 0ms 命中缓存；设置面板可查看命中数或一键清空。

---

## 运行要求

- **操作系统**：Windows 11（22H2 及以上版本，系统需包含 `C:\Windows\System32\LiveCaptions.exe`）
- **开发环境**：Node.js 18+（推荐 Node 22），Windows 内置 `.NET Framework 4.x csc.exe`（无需额外安装 .NET SDK）

## 快速开始（源码运行）

```bash
git clone https://github.com/wangsen2020/video-audio-translator.git
cd video-audio-translator
npm install
npm start
```

### 常用命令

- `npm run build:bridge`：仅编译原生 C# UIA 桥接程序 `native/LiveCaptionsBridge.exe`
- `npm start`：编译桥接程序并启动客户端
- `npm test`：运行核心模块单元测试（`node --test`）
- `npm run dist`：使用 `electron-builder` 打包 Windows 安装包与便携版

## 默认全局快捷键

| 快捷键 | 功能 |
| :--- | :--- |
| `Alt + L` | 快速显示 / 隐藏桌面字幕 |
| `Alt + Shift + L` | 锁定 / 解锁鼠标穿透 |
| `Alt + Shift + S` | 一键开启 / 停止语音识别监听 |

> 提示：锁定鼠标穿透后，可通过按 `Alt + Shift + L` 或点击系统托盘图标随时解锁。

## 架构概览

```text
Windows 11 LiveCaptions.exe (System Audio -> Offline ASR)
        │  UI Automation (CaptionsTextBlock) + Off-Screen (-32000,-32000) Hidden Window
        ▼
native/LiveCaptionsBridge.exe (C# / .NET 4.x, JSON-Lines stdin/stdout)
        │
        ▼
Electron Main Process (src/main/index.js)
  ├── CaptionPipeline (逗号/句号断句、停顿兜底与 30 条去重窗口)
  ├── TranslationService (Google / Edge / Ollama think:false / OpenAI / DeepL)
  ├── PersistentTranslationCache (translation-cache.json 5000 条持久化 LRU)
  ├── ConfigStore (原子写入 config.json 与多屏边界钳位)
  └── Tray + GlobalShortcut + IPC
        │
        ├──▶ src/renderer/overlay.html  (全透明桌面歌词悬浮窗 + 右上角齿轮入口)
        └──▶ src/renderer/settings.html (紧凑设置、测试翻译与缓存管理面板)
```

## 官网介绍与协议

- **产品官网（GoodExts）**：[https://goodexts.com/video-audio-translator](https://goodexts.com/video-audio-translator)（[简体中文介绍页](https://goodexts.com/zh/video-audio-translator)）
- 本项目的 Windows 11 LiveCaptions UIA 监听与原生窗口隐藏思路致敬开源项目 [SakiRinn/LiveCaptions-Translator](https://github.com/SakiRinn/LiveCaptions-Translator)（Apache License 2.0）。
- 本项目基于 [MIT License](LICENSE) 开源。
