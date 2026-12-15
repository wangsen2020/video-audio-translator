const statusPill = document.getElementById('status-pill');
const statusDetail = document.getElementById('status-detail');
const btnToggleListen = document.getElementById('btn-toggle-listen');
const btnListenSpinner = document.getElementById('btn-listen-spinner');
const btnListenText = document.getElementById('btn-listen-text');
const btnToggleVisible = document.getElementById('btn-toggle-visible');
const btnToggleLock = document.getElementById('btn-toggle-lock');
const btnDemoPreview = document.getElementById('btn-demo-preview');
const btnNativeShow = document.getElementById('btn-native-show');
const btnNativeHide = document.getElementById('btn-native-hide');
const btnResetPos = document.getElementById('btn-reset-pos');

const selDisplayMode = document.getElementById('sel-display-mode');
const selTheme = document.getElementById('sel-theme');
const rngFontSize = document.getElementById('rng-font-size');
const valFontSize = document.getElementById('val-font-size');
const rngBgOpacity = document.getElementById('rng-bg-opacity');
const valBgOpacity = document.getElementById('val-bg-opacity');
const rngTextOpacity = document.getElementById('rng-text-opacity');
const valTextOpacity = document.getElementById('val-text-opacity');
const numMaxLines = document.getElementById('num-max-lines');
const numAutoHide = document.getElementById('num-autohide');

const selSourceLang = document.getElementById('sel-source-lang');
const selProvider = document.getElementById('sel-provider');
const selTranslationTiming = document.getElementById('sel-translation-timing');
const selTargetLang = document.getElementById('sel-target-lang');
const openaiFields = document.getElementById('openai-fields');
const deeplFields = document.getElementById('deepl-fields');
const inpOpenaiUrl = document.getElementById('inp-openai-url');
const inpOpenaiModel = document.getElementById('inp-openai-model');
const inpOpenaiKey = document.getElementById('inp-openai-key');
const inpOpenaiPrompt = document.getElementById('inp-openai-prompt');
const inpDeeplKey = document.getElementById('inp-deepl-key');

const inpTestSample = document.getElementById('inp-test-sample');
const btnTestTranslate = document.getElementById('btn-test-translate');
const btnTestSpinner = document.getElementById('btn-test-spinner');
const btnTestText = document.getElementById('btn-test-text');
const cacheStatsEl = document.getElementById('cache-stats');
const btnClearCache = document.getElementById('btn-clear-cache');
const testResult = document.getElementById('test-result');

const chkAutostart = document.getElementById('chk-autostart');
const chkHideNative = document.getElementById('chk-hide-native');
const chkCloseNative = document.getElementById('chk-close-native');
const scVisible = document.getElementById('sc-visible');
const scLock = document.getElementById('sc-lock');
const scListen = document.getElementById('sc-listen');

let currentConfig = null;
let currentState = {
  listening: false,
  bridgeState: 'idle',
  bridgeMessage: '',
  visible: true,
  locked: false,
  demoPreview: false
};
let listenBusy = false;

function syncProviderVisibility(provider) {
  openaiFields.classList.toggle('hidden', provider !== 'openai');
  deeplFields.classList.toggle('hidden', provider !== 'deepl');
}

function applyConfig(cfg) {
  if (!cfg) return;
  currentConfig = cfg;

  selDisplayMode.value = cfg.displayMode;
  selTheme.value = cfg.theme;
  rngFontSize.value = String(cfg.fontSize);
  valFontSize.textContent = `${cfg.fontSize}px`;
  rngBgOpacity.value = String(cfg.bgOpacity);
  valBgOpacity.textContent = `${Math.round(cfg.bgOpacity * 100)}%`;
  rngTextOpacity.value = String(cfg.textOpacity);
  valTextOpacity.textContent = `${Math.round(cfg.textOpacity * 100)}%`;
  numMaxLines.value = String(cfg.maxHistoryLines || 10);
  numAutoHide.value = String(cfg.autoHideSeconds);

  selSourceLang.value = cfg.sourceLang || 'en-US';
  selProvider.value = cfg.translator.provider;
  selTranslationTiming.value = cfg.translationTiming || 'sentence';
  selTargetLang.value = cfg.translator.targetLang;
  inpOpenaiUrl.value = cfg.translator.openaiBaseUrl || '';
  inpOpenaiModel.value = cfg.translator.openaiModel || '';
  inpOpenaiKey.value = cfg.translator.openaiApiKey || '';
  inpOpenaiPrompt.value = cfg.translator.openaiPrompt || '';
  inpDeeplKey.value = cfg.translator.deeplApiKey || '';
  syncProviderVisibility(cfg.translator.provider);

  chkAutostart.checked = Boolean(cfg.autoStartListening);
  chkHideNative.checked = Boolean(cfg.hideNativeWindow);
  chkCloseNative.checked = Boolean(cfg.closeNativeOnExit);

  scVisible.textContent = cfg.shortcuts.toggleVisible;
  scLock.textContent = cfg.shortcuts.toggleLock;
  scListen.textContent = cfg.shortcuts.toggleListen;

  btnToggleLock.textContent = cfg.locked ? '解锁鼠标穿透' : '锁定鼠标穿透';
}

function applyState(st) {
  if (!st) return;
  currentState = { ...currentState, ...st };

  statusPill.classList.remove('is-listening', 'is-warning', 'is-error');
  if (st.bridgeState === 'needs_language_pack') {
    statusPill.textContent = '需下载语音包';
    statusPill.classList.add('is-warning');
  } else if (st.bridgeState === 'error') {
    statusPill.textContent = '监听异常';
    statusPill.classList.add('is-error');
  } else if (st.listening) {
    statusPill.textContent = '实时监听中';
    statusPill.classList.add('is-listening');
  } else {
    statusPill.textContent = '待机中';
  }

  if (st.bridgeMessage) {
    statusDetail.textContent = st.bridgeMessage;
  }

  if (!listenBusy) {
    btnToggleListen.classList.toggle('is-active', Boolean(st.listening));
    btnListenText.textContent = st.listening ? '停止监听' : '一键开启监听';
  }

  btnToggleVisible.textContent = st.visible ? '隐藏桌面字幕' : '显示桌面字幕';
  btnToggleLock.textContent = st.locked ? '解锁鼠标穿透' : '锁定鼠标穿透';
  btnDemoPreview.textContent = st.demoPreview ? '关闭预览' : '预览歌词效果';
  btnNativeShow.disabled = !st.listening;
  btnNativeHide.disabled = !st.listening;
}

async function refreshCacheStats() {
  if (!window.vatApi || !window.vatApi.getCacheStats || !cacheStatsEl) return;
  try {
    const stats = await window.vatApi.getCacheStats();
    cacheStatsEl.textContent = `翻译缓存：${stats.size || 0} 条 · 命中 ${stats.hits || 0} 次`;
  } catch {
    // ignore
  }
}

async function patchConfig(patch) {
  const updated = await window.vatApi.updateConfig(patch);
  applyConfig(updated);
}

btnToggleListen.addEventListener('click', async () => {
  if (listenBusy) return;
  listenBusy = true;
  const starting = !currentState.listening;
  btnToggleListen.disabled = true;
  btnListenSpinner.classList.remove('hidden');
  btnListenText.textContent = starting ? '正在启动监听…' : '正在停止监听…';
  statusDetail.textContent = starting
    ? '正在拉起 Windows 11 LiveCaptions 并建立 UIA 监听通道，请稍候…'
    : '正在停止监听并清理原生字幕窗口…';
  try {
    const nextState = await window.vatApi.toggleListening();
    listenBusy = false;
    applyState(nextState);
  } catch (err) {
    statusDetail.textContent = `操作失败: ${err.message}`;
  } finally {
    listenBusy = false;
    btnToggleListen.disabled = false;
    btnListenSpinner.classList.add('hidden');
    applyState(currentState);
  }
});

btnToggleVisible.addEventListener('click', async () => {
  await window.vatApi.setVisible(!currentState.visible);
});

btnToggleLock.addEventListener('click', async () => {
  const locked = currentConfig ? !currentConfig.locked : !currentState.locked;
  await window.vatApi.setLocked(locked);
});

btnDemoPreview.addEventListener('click', async () => {
  await window.vatApi.setDemoPreview(!currentState.demoPreview);
});

btnNativeShow.addEventListener('click', () => window.vatApi.showNativeWindow());
btnNativeHide.addEventListener('click', () => window.vatApi.hideNativeWindow());
btnResetPos.addEventListener('click', () => window.vatApi.resetPosition());

selDisplayMode.addEventListener('change', () => {
  patchConfig({ displayMode: selDisplayMode.value });
});

selTheme.addEventListener('change', () => {
  patchConfig({ theme: selTheme.value });
});

rngFontSize.addEventListener('input', () => {
  const size = Number(rngFontSize.value);
  valFontSize.textContent = `${size}px`;
  patchConfig({ fontSize: size });
});

rngBgOpacity.addEventListener('input', () => {
  const op = Number(rngBgOpacity.value);
  valBgOpacity.textContent = `${Math.round(op * 100)}%`;
  patchConfig({ bgOpacity: op });
});

rngTextOpacity.addEventListener('input', () => {
  const op = Number(rngTextOpacity.value);
  valTextOpacity.textContent = `${Math.round(op * 100)}%`;
  patchConfig({ textOpacity: op });
});

numMaxLines.addEventListener('change', () => {
  patchConfig({ maxHistoryLines: Number(numMaxLines.value) });
});

numAutoHide.addEventListener('change', () => {
  patchConfig({ autoHideSeconds: Number(numAutoHide.value) });
});

selSourceLang.addEventListener('change', () => {
  patchConfig({ sourceLang: selSourceLang.value });
});

selProvider.addEventListener('change', () => {
  syncProviderVisibility(selProvider.value);
  patchConfig({ translator: { provider: selProvider.value } });
});

selTranslationTiming.addEventListener('change', () => {
  patchConfig({ translationTiming: selTranslationTiming.value });
});

selTargetLang.addEventListener('change', () => {
  patchConfig({ translator: { targetLang: selTargetLang.value } });
});

inpOpenaiUrl.addEventListener('change', () => {
  patchConfig({ translator: { openaiBaseUrl: inpOpenaiUrl.value } });
});

inpOpenaiModel.addEventListener('change', () => {
  patchConfig({ translator: { openaiModel: inpOpenaiModel.value } });
});

inpOpenaiKey.addEventListener('change', () => {
  patchConfig({ translator: { openaiApiKey: inpOpenaiKey.value } });
});

inpOpenaiPrompt.addEventListener('change', () => {
  patchConfig({ translator: { openaiPrompt: inpOpenaiPrompt.value } });
});

inpDeeplKey.addEventListener('change', () => {
  patchConfig({ translator: { deeplApiKey: inpDeeplKey.value } });
});

chkAutostart.addEventListener('change', () => {
  patchConfig({ autoStartListening: chkAutostart.checked });
});

chkHideNative.addEventListener('change', () => {
  patchConfig({ hideNativeWindow: chkHideNative.checked });
});

chkCloseNative.addEventListener('change', () => {
  patchConfig({ closeNativeOnExit: chkCloseNative.checked });
});

btnTestTranslate.addEventListener('click', async () => {
  if (btnTestTranslate.disabled) return;
  btnTestTranslate.disabled = true;
  btnTestSpinner.classList.remove('hidden');
  btnTestText.textContent = '翻译测试中…';
  testResult.classList.remove('hidden');
  testResult.textContent = '正在请求翻译接口，请稍候…';
  try {
    // Ensure pending input edits are flushed before testing
    await patchConfig({
      translator: {
        provider: selProvider.value,
        targetLang: selTargetLang.value,
        openaiBaseUrl: inpOpenaiUrl.value,
        openaiModel: inpOpenaiModel.value,
        openaiApiKey: inpOpenaiKey.value,
        openaiPrompt: inpOpenaiPrompt.value,
        deeplApiKey: inpDeeplKey.value
      }
    });
    const res = await window.vatApi.testTranslation(inpTestSample.value);
    testResult.textContent = `译文 (${res.providerUsed}${res.cached ? ', 缓存' : ''})：${res.text}`;
    await refreshCacheStats();
  } catch (err) {
    testResult.textContent = `测试失败：${err.message}`;
  } finally {
    btnTestTranslate.disabled = false;
    btnTestSpinner.classList.add('hidden');
    btnTestText.textContent = '测试翻译';
  }
});

if (btnClearCache) {
  btnClearCache.addEventListener('click', async () => {
    const stats = await window.vatApi.clearCache();
    if (cacheStatsEl) {
      cacheStatsEl.textContent = `翻译缓存：${stats.size || 0} 条 · 命中 ${stats.hits || 0} 次`;
    }
    testResult.classList.remove('hidden');
    testResult.textContent = '已清空本地持久化翻译缓存';
  });
}

window.vatApi.onConfig((cfg) => applyConfig(cfg));
window.vatApi.onStatus((st) => applyState(st));

(async function init() {
  const [cfg, st] = await Promise.all([window.vatApi.getConfig(), window.vatApi.getState()]);
  applyConfig(cfg);
  applyState(st);
  refreshCacheStats();
})();
