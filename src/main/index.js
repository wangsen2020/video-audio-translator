const path = require('path');
const {
  app,
  BrowserWindow,
  Tray,
  Menu,
  ipcMain,
  globalShortcut,
  screen,
  nativeImage,
  net
} = require('electron');
const { ConfigStore, clampBounds } = require('../core/config-store');
const { CaptionPipeline, normalizeFingerprint, isSimilarRevision } = require('../core/caption-pipeline');
const { TranslationService } = require('../core/translator');
const { PersistentTranslationCache } = require('../core/translation-cache');
const { BridgeManager } = require('./bridge-manager');

const isTestMode = process.env.VAT_TEST_MODE === '1' || process.argv.includes('--no-autostart');
const shouldOpenSettingsOnStart = process.argv.includes('--open-settings');

if (!isTestMode) {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
  }
}

let configStore = null;
let bridgeManager = null;
let captionPipeline = null;
let translationCache = null;
let translationService = null;
let activeTranslationService = null;

let overlayWin = null;
let settingsWin = null;
let tray = null;

let overlayVisible = true;
let demoPreviewEnabled = false;
let isQuitting = false;
let boundsSaveTimer = null;
let nextLineId = 1;
let committedLines = [];
let activeLine = null;
let latestCaptionState = {
  original: '',
  translated: '',
  providerUsed: '',
  ts: 0
};

function getWorkAreas() {
  try {
    return screen.getAllDisplays().map((d) => d.workArea);
  } catch {
    return [];
  }
}

function getAssetsPath(fileName) {
  return path.join(__dirname, '..', '..', 'assets', fileName);
}

function smartFetch(url, init) {
  if (/^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::|\/|$)/i.test(String(url || ''))) {
    return globalThis.fetch(url, init);
  }
  return net.fetch(url, init);
}

function sendToAllWindows(channel, payload) {
  for (const win of [overlayWin, settingsWin]) {
    if (win && !win.isDestroyed()) {
      win.webContents.send(channel, payload);
    }
  }
}

function getRuntimeState() {
  const cfg = configStore ? configStore.get() : null;
  const bridgeStatus = bridgeManager
    ? bridgeManager.getStatus()
    : { running: false, state: 'idle', message: '', recognitionLang: '' };
  let bridgeMessage = bridgeStatus.message;
  if (
    bridgeStatus.recognitionLang &&
    cfg &&
    String(cfg.translator.targetLang || '').toLowerCase().startsWith('zh') &&
    /中文|chinese/i.test(bridgeStatus.recognitionLang)
  ) {
    bridgeMessage = `系统识别语言当前为「${bridgeStatus.recognitionLang}」：若要看英文视频，请点“显示系统原生窗”→ 齿轮 → 字幕语言 → 选 English`;
  }
  return {
    listening: bridgeStatus.running,
    bridgeState: bridgeStatus.state,
    bridgeMessage,
    recognitionLang: bridgeStatus.recognitionLang || '',
    visible: overlayVisible,
    locked: cfg ? cfg.locked : false,
    demoPreview: demoPreviewEnabled,
    latestCaption: latestCaptionState.original ? latestCaptionState : null,
    captionsState: {
      committedLines,
      activeLine
    }
  };
}

function applyOverlayLockState(locked) {
  if (!overlayWin || overlayWin.isDestroyed()) return;
  overlayWin.setIgnoreMouseEvents(Boolean(locked), { forward: true });
}

function setOverlayVisible(visible) {
  overlayVisible = Boolean(visible);
  if (overlayWin && !overlayWin.isDestroyed()) {
    if (overlayVisible) {
      overlayWin.showInactive();
      overlayWin.setAlwaysOnTop(true, 'screen-saver');
    } else {
      overlayWin.hide();
    }
  }
  refreshTrayMenu();
  sendToAllWindows('vat:status', getRuntimeState());
}

function setLocked(locked) {
  const cfg = configStore.update({ locked: Boolean(locked) });
  applyOverlayLockState(cfg.locked);
  sendToAllWindows('vat:config', cfg);
  sendToAllWindows('vat:status', getRuntimeState());
  refreshTrayMenu();
  if (cfg.locked) {
    sendToAllWindows('vat:toast', {
      text: `已锁定鼠标穿透，按 ${cfg.shortcuts.toggleLock} 或点击托盘图标解锁`
    });
  } else {
    sendToAllWindows('vat:toast', { text: '已解锁，可自由拖动与调整字幕' });
  }
  return cfg;
}

function createOverlayWindow() {
  const cfg = configStore.get();
  const bounds = clampBounds(cfg.bounds, getWorkAreas());

  overlayWin = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    minWidth: 360,
    minHeight: 96,
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: true,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: true,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  overlayWin.setAlwaysOnTop(true, 'screen-saver');
  overlayWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  applyOverlayLockState(cfg.locked);

  overlayWin.loadFile(path.join(__dirname, '..', 'renderer', 'overlay.html'));
  overlayWin.webContents.on('did-finish-load', () => {
    if (overlayWin && !overlayWin.isDestroyed()) {
      if (committedLines.length > 0 || activeLine) {
        overlayWin.webContents.send('vat:captions-state', {
          committedLines,
          activeLine
        });
      } else if (latestCaptionState.original) {
        overlayWin.webContents.send('vat:caption', {
          ...latestCaptionState,
          translating: false
        });
      }
    }
  });

  const scheduleBoundsSave = () => {
    if (!overlayWin || overlayWin.isDestroyed()) return;
    if (boundsSaveTimer) clearTimeout(boundsSaveTimer);
    boundsSaveTimer = setTimeout(() => {
      if (!overlayWin || overlayWin.isDestroyed()) return;
      const b = overlayWin.getBounds();
      const updated = configStore.update({ bounds: b });
      sendToAllWindows('vat:config', updated);
    }, 150);
  };

  overlayWin.on('move', scheduleBoundsSave);
  overlayWin.on('resize', scheduleBoundsSave);
  overlayWin.on('closed', () => {
    overlayWin = null;
  });
}

function createOrFocusSettingsWindow() {
  if (settingsWin && !settingsWin.isDestroyed()) {
    if (settingsWin.isMinimized()) settingsWin.restore();
    settingsWin.show();
    settingsWin.focus();
    settingsWin.moveTop();
    return settingsWin;
  }

  const icon = nativeImage.createFromPath(getAssetsPath('icon.png'));
  settingsWin = new BrowserWindow({
    width: 560,
    height: 700,
    minWidth: 520,
    minHeight: 500,
    title: '桌面实时翻译字幕 - 设置',
    icon,
    autoHideMenuBar: true,
    backgroundColor: '#0f1420',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  settingsWin.loadFile(path.join(__dirname, '..', 'renderer', 'settings.html'));
  settingsWin.once('ready-to-show', () => {
    if (settingsWin && !settingsWin.isDestroyed()) {
      settingsWin.show();
      settingsWin.focus();
      settingsWin.moveTop();
    }
  });
  settingsWin.on('closed', () => {
    settingsWin = null;
  });
  return settingsWin;
}

function refreshTrayMenu() {
  if (!tray) return;
  const cfg = configStore.get();
  const listening = bridgeManager.isRunning();
  const menu = Menu.buildFromTemplate([
    {
      label: listening ? '停止语音识别监听' : '一键开启监听',
      click: () => {
        if (listening) stopListening();
        else startListening();
      }
    },
    {
      label: overlayVisible ? '隐藏桌面字幕' : '显示桌面字幕',
      click: () => setOverlayVisible(!overlayVisible)
    },
    {
      label: cfg.locked ? '解锁鼠标穿透' : '锁定鼠标穿透',
      click: () => setLocked(!cfg.locked)
    },
    { type: 'separator' },
    {
      label: '显示原生 LiveCaptions 窗',
      enabled: listening,
      click: () => bridgeManager.sendCommand('show')
    },
    {
      label: '隐藏原生 LiveCaptions 窗',
      enabled: listening,
      click: () => bridgeManager.sendCommand('hide')
    },
    {
      label: '重置字幕到默认位置',
      click: () => resetOverlayPosition()
    },
    { type: 'separator' },
    {
      label: '打开设置',
      click: () => createOrFocusSettingsWindow()
    },
    {
      label: '退出',
      click: () => {
        isQuitting = true;
        app.quit();
      }
    }
  ]);
  tray.setContextMenu(menu);
}

function createTray() {
  const icon = nativeImage.createFromPath(getAssetsPath('tray.png'));
  tray = new Tray(icon);
  tray.setToolTip('Video Audio Translator - 桌面实时翻译字幕');
  tray.on('click', () => {
    const cfg = configStore.get();
    if (cfg.locked && !overlayVisible) {
      setLocked(false);
      setOverlayVisible(true);
    } else {
      setOverlayVisible(!overlayVisible);
    }
  });
  refreshTrayMenu();
}

function registerShortcuts() {
  globalShortcut.unregisterAll();
  const cfg = configStore.get();
  const tryRegister = (accel, fn) => {
    if (!accel) return;
    try {
      globalShortcut.register(accel, fn);
    } catch {
      // ignore invalid or conflicting shortcut
    }
  };

  tryRegister(cfg.shortcuts.toggleVisible, () => setOverlayVisible(!overlayVisible));
  tryRegister(cfg.shortcuts.toggleLock, () => setLocked(!configStore.get().locked));
  tryRegister(cfg.shortcuts.toggleListen, () => {
    if (bridgeManager.isRunning()) stopListening();
    else startListening();
  });
}

function resetOverlayPosition() {
  const updated = configStore.resetBounds(getWorkAreas());
  if (overlayWin && !overlayWin.isDestroyed()) {
    overlayWin.setBounds(updated.bounds);
  }
  sendToAllWindows('vat:config', updated);
  return updated;
}

async function startListening() {
  const cfg = configStore.get();
  try {
    await bridgeManager.start({
      hideNativeWindow: cfg.hideNativeWindow,
      closeNativeOnExit: cfg.closeNativeOnExit,
      sourceLang: cfg.sourceLang
    });
  } catch (err) {
    sendToAllWindows('vat:toast', { text: err.message });
  }
  refreshTrayMenu();
  sendToAllWindows('vat:status', getRuntimeState());
  return getRuntimeState();
}

async function stopListening() {
  await bridgeManager.stop();
  captionPipeline.reset();
  if (activeTranslationService) {
    activeTranslationService.dispose();
    activeTranslationService = new TranslationService({
      fetchImpl: smartFetch,
      cacheStore: translationCache,
      throttleMs: 750
    });
  }
  activeLine = null;
  sendToAllWindows('vat:captions-state', { committedLines, activeLine });
  refreshTrayMenu();
  sendToAllWindows('vat:status', getRuntimeState());
  return getRuntimeState();
}

function trimCommittedLinesToBufferCap() {
  const cfg = configStore.get();
  const cap = (cfg.maxHistoryLines || 10) + 5;
  if (committedLines.length > cap) {
    committedLines = committedLines.slice(committedLines.length - cap);
  }
}

function findMatchingCommittedLine(text) {
  const fpTarget = normalizeFingerprint(text);
  if (!fpTarget) return null;
  for (let i = committedLines.length - 1; i >= 0; i--) {
    const line = committedLines[i];
    if (line.original === text) return line;
    const fpExisting = normalizeFingerprint(line.original);
    if (fpExisting === fpTarget || isSimilarRevision(fpExisting, fpTarget)) {
      return line;
    }
  }
  return null;
}

function translateCommittedLine(lineObj, cfg) {
  const lineId = lineObj.id;
  translationService
    .translateDirect(lineObj.original, cfg.translator)
    .then((res) => {
      const targetIdx = committedLines.findIndex((l) => l.id === lineId);
      if (targetIdx < 0) return;
      const target = committedLines[targetIdx];

      // Post-translation semantic dedup across all retained committed lines
      const resFp = normalizeFingerprint(res.text);
      if (resFp) {
        const dup = committedLines.find((other) => {
          if (other.id === lineId || !other.translated || other.translated === '…') return false;
          const otherFp = normalizeFingerprint(other.translated);
          return otherFp === resFp || isSimilarRevision(otherFp, resFp);
        });
        if (dup) {
          if (res.text.length > dup.translated.length) {
            dup.original = target.original;
            dup.translated = res.text;
            dup.providerUsed = res.providerUsed;
            dup.translating = false;
          }
          committedLines.splice(targetIdx, 1);
          latestCaptionState = {
            original: dup.original,
            translated: dup.translated,
            providerUsed: dup.providerUsed,
            ts: Date.now()
          };
          sendToAllWindows('vat:captions-state', {
            committedLines,
            activeLine
          });
          return;
        }
      }

      target.translated = res.text;
      target.providerUsed = res.providerUsed;
      target.translating = false;
      latestCaptionState = {
        original: target.original,
        translated: target.translated,
        providerUsed: target.providerUsed,
        ts: Date.now()
      };
      sendToAllWindows('vat:caption-line-update', {
        id: lineId,
        original: target.original,
        translated: target.translated,
        providerUsed: target.providerUsed,
        translating: false
      });
    })
    .catch((err) => {
      const target = committedLines.find((l) => l.id === lineId);
      if (!target) return;
      target.translated = `[翻译暂不可用: ${err.message}]`;
      target.providerUsed = 'error';
      target.translating = false;
      sendToAllWindows('vat:caption-line-update', {
        id: lineId,
        original: target.original,
        translated: target.translated,
        providerUsed: 'error',
        translating: false
      });
    });
}

function applyPipelineBatch(parsed, cfg) {
  const isOriginalOnly = cfg.displayMode === 'original';
  const isSentenceMode = cfg.translationTiming !== 'realtime';
  const newlyCommitted = Array.isArray(parsed.newlyCommitted) ? parsed.newlyCommitted.slice() : [];
  const revisedSentences = Array.isArray(parsed.revisedSentences) ? parsed.revisedSentences : [];

  // 1. Apply in-place revisions to matching committed lines (exact, fingerprint, or near-duplicate)
  for (const rev of revisedSentences) {
    let target = null;
    for (let i = committedLines.length - 1; i >= 0; i--) {
      if (committedLines[i].original === rev.previousText) {
        target = committedLines[i];
        break;
      }
    }
    if (!target) {
      target = findMatchingCommittedLine(rev.previousText) || findMatchingCommittedLine(rev.text);
    }
    if (target) {
      target.original = rev.text;
      if (!isOriginalOnly) {
        target.translating = true;
        translateCommittedLine(target, cfg);
      }
      sendToAllWindows('vat:caption-line-update', {
        id: target.id,
        original: target.original,
        translated: target.translated,
        providerUsed: target.providerUsed,
        translating: target.translating
      });
    } else {
      newlyCommitted.push(rev.text);
    }
  }

  // 2. Append newly completed sentences only when not duplicating/near-duplicating existing lines
  for (const sentence of newlyCommitted) {
    const existingDup = findMatchingCommittedLine(sentence);
    if (existingDup) {
      if (sentence.length > existingDup.original.length) {
        existingDup.original = sentence;
        if (!isOriginalOnly) {
          existingDup.translating = true;
          translateCommittedLine(existingDup, cfg);
        }
        sendToAllWindows('vat:caption-line-update', {
          id: existingDup.id,
          original: existingDup.original,
          translated: existingDup.translated,
          providerUsed: existingDup.providerUsed,
          translating: existingDup.translating
        });
      }
      continue;
    }

    const lineId = nextLineId++;
    const lineObj = {
      id: lineId,
      original: sentence,
      translated: isOriginalOnly ? '' : '…',
      providerUsed: '',
      translating: !isOriginalOnly,
      committedAt: Date.now()
    };
    committedLines.push(lineObj);
    trimCommittedLinesToBufferCap();

    if (!isOriginalOnly) {
      translateCommittedLine(lineObj, cfg);
    } else {
      latestCaptionState = {
        original: sentence,
        translated: '',
        providerUsed: 'original',
        ts: Date.now()
      };
    }
  }

  // 3. Handle active in-progress utterance
  if (!parsed.active) {
    activeLine = null;
  } else if (isSentenceMode) {
    // In sentence-completion mode, never translate mid-sentence fragments and never show '...' in Chinese-only mode
    if (cfg.displayMode === 'translated') {
      activeLine = null;
    } else {
      activeLine = {
        original: parsed.active,
        translated: '',
        translating: false
      };
    }
  } else {
    const prevActiveTranslated = activeLine && activeLine.translated ? activeLine.translated : '';
    activeLine = {
      original: parsed.active,
      translated: isOriginalOnly ? '' : prevActiveTranslated || '…',
      translating: !isOriginalOnly && parsed.active.length >= 6
    };

    if (!isOriginalOnly && parsed.active.length >= 6) {
      activeTranslationService.scheduleTranslate(
        parsed.active,
        cfg.translator,
        false,
        (res) => {
          if (!activeLine) return;
          activeLine = {
            original: activeLine.original,
            translated: res.text,
            translating: false
          };
          latestCaptionState = {
            original: activeLine.original,
            translated: res.text,
            providerUsed: res.providerUsed,
            ts: Date.now()
          };
          sendToAllWindows('vat:captions-state', {
            committedLines,
            activeLine
          });
        },
        () => {}
      );
    }
  }

  sendToAllWindows('vat:captions-state', {
    committedLines,
    activeLine
  });
}

function handleCaptionEvent(msg) {
  const cfg = configStore.get();
  const parsed = captionPipeline.push(msg.text || '');
  if (!parsed.changed) return;
  applyPipelineBatch(parsed, cfg);
}

function registerIpc() {
  ipcMain.handle('vat:get-config', () => configStore.get());
  ipcMain.handle('vat:update-config', async (_event, patch) => {
    const prev = configStore.get();
    const updated = configStore.update(patch);
    if (prev.locked !== updated.locked) {
      applyOverlayLockState(updated.locked);
    }
    if (prev.hideNativeWindow !== updated.hideNativeWindow && bridgeManager.isRunning()) {
      bridgeManager.sendCommand(updated.hideNativeWindow ? 'hide' : 'show');
    }
    if (prev.sourceLang !== updated.sourceLang && bridgeManager.isRunning()) {
      await stopListening();
      await startListening();
    }
    if (JSON.stringify(prev.shortcuts) !== JSON.stringify(updated.shortcuts)) {
      registerShortcuts();
    }
    refreshTrayMenu();
    sendToAllWindows('vat:config', updated);
    return updated;
  });
  ipcMain.handle('vat:reset-position', () => resetOverlayPosition());
  ipcMain.handle('vat:get-state', () => getRuntimeState());
  ipcMain.handle('vat:start-listening', () => startListening());
  ipcMain.handle('vat:stop-listening', () => stopListening());
  ipcMain.handle('vat:toggle-listening', () =>
    bridgeManager.isRunning() ? stopListening() : startListening()
  );
  ipcMain.handle('vat:native-show', () => bridgeManager.sendCommand('show'));
  ipcMain.handle('vat:native-hide', () => bridgeManager.sendCommand('hide'));
  ipcMain.handle('vat:set-locked', (_event, locked) => setLocked(locked));
  ipcMain.handle('vat:set-visible', (_event, visible) => {
    setOverlayVisible(visible);
    return overlayVisible;
  });
  ipcMain.handle('vat:open-settings', () => {
    createOrFocusSettingsWindow();
    return true;
  });
  ipcMain.handle('vat:set-demo-preview', (_event, enabled) => {
    demoPreviewEnabled = Boolean(enabled);
    sendToAllWindows('vat:demo-preview', { enabled: demoPreviewEnabled });
    sendToAllWindows('vat:status', getRuntimeState());
    return demoPreviewEnabled;
  });
  ipcMain.handle('vat:test-translation', async (_event, sampleText) => {
    const cfg = configStore.get();
    const text = String(sampleText || 'Hello world, live captions translation is working smoothly.').trim();
    const res = await translationService.translateDirect(text, cfg.translator);
    return { source: text, ...res };
  });
  ipcMain.handle('vat:get-cache-stats', () => {
    return translationCache ? translationCache.getStats() : translationService.getCacheStats();
  });
  ipcMain.handle('vat:clear-cache', () => {
    if (translationCache) {
      translationCache.clear();
      return translationCache.getStats();
    }
    translationService.clearCache();
    return translationService.getCacheStats();
  });
  ipcMain.handle('vat:clear-captions', () => {
    committedLines = [];
    activeLine = null;
    latestCaptionState = { original: '', translated: '', providerUsed: '', ts: 0 };
    sendToAllWindows('vat:captions-state', { committedLines: [], activeLine: null });
    return true;
  });
}

app.on('second-instance', () => {
  setOverlayVisible(true);
  createOrFocusSettingsWindow();
});

app.on('window-all-closed', (e) => {
  if (!isQuitting) {
    e.preventDefault();
  }
});

app.on('before-quit', async (e) => {
  if (isQuitting) return;
  isQuitting = true;
  e.preventDefault();
  globalShortcut.unregisterAll();
  if (captionPipeline) captionPipeline.dispose();
  if (translationService) translationService.dispose();
  if (activeTranslationService) activeTranslationService.dispose();
  if (translationCache) translationCache.flushSync();
  if (bridgeManager) {
    try {
      await bridgeManager.stop();
    } catch {
      // ignore
    }
  }
  app.exit(0);
});

app.whenReady().then(async () => {
  const configDir = process.env.VAT_CONFIG_DIR || app.getPath('userData');
  configStore = new ConfigStore(configDir);
  const cfg = configStore.load();

  captionPipeline = new CaptionPipeline({
    settleMs: cfg.sentenceSettleMs,
    speechPauseMs: cfg.speechPauseMs,
    pauseMs: cfg.speechPauseMs,
    onAsyncCommit: (batch) => {
      applyPipelineBatch(batch, configStore.get());
    }
  });
  translationCache = new PersistentTranslationCache({
    filePath: path.join(configDir, 'translation-cache.json'),
    maxSize: 5000,
    flushDelayMs: 1200
  });
  translationCache.load();

  translationService = new TranslationService({
    fetchImpl: smartFetch,
    cacheStore: translationCache,
    throttleMs: 0
  });
  activeTranslationService = new TranslationService({
    fetchImpl: smartFetch,
    cacheStore: translationCache,
    throttleMs: 750
  });
  bridgeManager = new BridgeManager();

  bridgeManager.on('status', (st) => {
    refreshTrayMenu();
    const rt = getRuntimeState();
    sendToAllWindows('vat:status', rt);
    if (st && st.state === 'needs_language_pack') {
      sendToAllWindows('vat:toast', { text: st.message });
    } else if (st && st.recognitionLang && /中文|chinese/i.test(st.recognitionLang)) {
      const cfgNow = configStore.get();
      if (String(cfgNow.translator.targetLang || '').toLowerCase().startsWith('zh')) {
        sendToAllWindows('vat:toast', { text: rt.bridgeMessage });
      }
    }
  });
  bridgeManager.on('caption', handleCaptionEvent);

  registerIpc();
  createOverlayWindow();
  createTray();
  registerShortcuts();

  if (shouldOpenSettingsOnStart) {
    createOrFocusSettingsWindow();
  }

  if (!isTestMode && cfg.autoStartListening) {
    startListening();
  }
});
