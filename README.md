# Video Audio Translator

> **Windows 11 音乐桌面歌词式实时语音翻译字幕客户端** — 一键开启监听，隐藏系统原生占屏条，以网易云/QQ音乐桌面歌词般的全透明悬浮样式，将浏览器、播放器或会议里的外语语音实时翻译为中文字幕。

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![Platform: Windows 11](https://img.shields.io/badge/Platform-Windows%2011%2022H2%2B-0078D4.svg)](#运行要求)

## 核心特性

1. **一键开启监听，自动隐藏原生占屏条**
   - 自动拉起 Windows 11 内置的 `LiveCaptions.exe`，将其脱离 Dock 停靠并最小化隐藏（附带 `WS_EX_TOOLWINDOW` 样式），不挤压浏览器或桌面工作区。
   - 通过 **Windows UI Automation (UIA)** 实时监听字幕文本节点，几乎不占显卡资源。
   - 若系统尚未下载对应语言语音包，会自动弹出提示并保留系统窗口方便点击“下载”。

2. **大众音乐软件「桌面歌词」交互与视觉**
   - **默认全透明无边框**：仅保留高对比度描边与柔和阴影字幕，支持 **上英下中双语 / 仅中文 / 仅原文** 一键切换。
   - **4 套歌词配色**：云音乐经典白、QQ 翡翠绿、高对比纯白、影院暖金；支持字号、文字透明度、底板毛玻璃透明度实时调节。
   - **悬停迷你工具条**：鼠标移入字幕区域才浮现控制条（拖动把手、一键监听、切换模式、字号 `A-/A+`、鼠标穿透锁定、设置、隐藏），移开自动隐去。
   - **锁定鼠标穿透 (`WS_EX_TRANSPARENT`)**：锁定后字幕直接置顶叠在 X/YouTube/B站视频上方，鼠标点击可穿透操作视频暂停、全屏与进度条。

3. **自由移动、无声自动淡出、快速显隐**
   - 自由拖拽到主屏或副屏任意位置，坐标、大小与样式立即持久化保存。
   - 无新语音输出超过设定秒数（默认 5 秒）平滑淡出消失，有新语音立刻淡入显示。
   - 支持全局快捷键与系统托盘左键单击快速显隐、解锁与开关监听。

4. **小白零配置免费翻译 + 进阶大模型**
   - **开箱即用**：默认使用免 API Key 免费翻译通道（微软 Edge 翻译 + Google 翻译自动容灾切换）。
   - **进阶引擎**：支持 **OpenAI / DeepSeek / 本机 Ollama**（可自定义 System Prompt）及 **DeepL API**。
   - **流式防抖与断句**：针对系统实时字幕动态回改特性，内置句子切分、280ms 防抖、单调序号丢弃过期响应与 LRU 缓存，避免译文闪烁。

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
        │  UI Automation (CaptionsTextBlock) + Win32 Hidden ToolWindow
        ▼
native/LiveCaptionsBridge.exe (C# / .NET 4.x, JSON-Lines stdin/stdout)
        │
        ▼
Electron Main Process (src/main/index.js)
  ├── CaptionPipeline (流式断句与防抖增量拆分)
  ├── TranslationService (Edge / Google / OpenAI / Ollama / DeepL + LRU + seqId)
  ├── ConfigStore (原子写入 config.json 与多屏边界钳位)
  └── Tray + GlobalShortcut + IPC
        │
        ├──▶ src/renderer/overlay.html  (透明置顶桌面歌词悬浮窗)
        └──▶ src/renderer/settings.html (紧凑设置与实时调试面板)
```

## 致谢与协议

- 本项目的 Windows 11 LiveCaptions UIA 监听与原生窗口隐藏思路致敬开源项目 [SakiRinn/LiveCaptions-Translator](https://github.com/SakiRinn/LiveCaptions-Translator)（Apache License 2.0）。
- 本项目基于 [MIT License](LICENSE) 开源。
