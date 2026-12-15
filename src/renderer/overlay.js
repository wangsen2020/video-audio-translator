const MODE_ORDER = ['bilingual', 'translated', 'original'];
const MODE_LABELS = {
  bilingual: '双语',
  translated: '仅中文',
  original: '仅原文'
};

const rootEl = document.getElementById('overlay-root');
const btnListen = document.getElementById('btn-listen');
const listenSpinner = document.getElementById('listen-spinner');
const listenLabel = document.getElementById('listen-label');
const btnMode = document.getElementById('btn-mode');
const btnFontDec = document.getElementById('btn-font-dec');
const btnFontInc = document.getElementById('btn-font-inc');
const btnLock = document.getElementById('btn-lock');
const btnSettings = document.getElementById('btn-settings');
const btnHide = document.getElementById('btn-hide');
const toastBanner = document.getElementById('toast-banner');
const originalLine = document.getElementById('original-line');
const translatedLine = document.getElementById('translated-line');

let currentConfig = null;
let currentState = {
  listening: false,
  bridgeState: 'idle',
  locked: false,
  demoPreview: false
};
let idleTimer = null;
let toastTimer = null;
let isHovering = false;
let listenBusy = false;

function showToast(text, durationMs = 4200) {
  if (!text) return;
  toastBanner.textContent = text;
  toastBanner.classList.remove('hidden');
  rootEl.classList.remove('is-idle-faded');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastBanner.classList.add('hidden');
    scheduleAutoFade();
  }, durationMs);
}

function scheduleAutoFade() {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  if (!currentConfig || currentConfig.autoHideSeconds <= 0) {
    rootEl.classList.remove('is-idle-faded');
    return;
  }
  if (isHovering || currentState.demoPreview || currentState.bridgeState === 'needs_language_pack') {
    rootEl.classList.remove('is-idle-faded');
    return;
  }
  idleTimer = setTimeout(() => {
    if (!isHovering && !currentState.demoPreview && currentState.bridgeState !== 'needs_language_pack') {
      rootEl.classList.add('is-idle-faded');
    }
  }, currentConfig.autoHideSeconds * 1000);
}

function wakeOverlay() {
  rootEl.classList.remove('is-idle-faded');
  scheduleAutoFade();
}

function applyConfig(cfg) {
  if (!cfg) return;
  currentConfig = cfg;

  document.body.className = `theme-${cfg.theme || 'netease-dark'}`;
  document.documentElement.style.setProperty('--lyric-font-size', `${cfg.fontSize}px`);
  document.documentElement.style.setProperty('--original-font-size', `${cfg.originalFontSize}px`);
  document.documentElement.style.setProperty('--overlay-bg-opacity', String(cfg.bgOpacity));
  document.documentElement.style.setProperty('--lyric-text-opacity', String(cfg.textOpacity));

  btnMode.textContent = MODE_LABELS[cfg.displayMode] || '双语';

  if (cfg.displayMode === 'translated') {
    originalLine.classList.add('hidden');
    translatedLine.classList.remove('hidden');
  } else if (cfg.displayMode === 'original') {
    originalLine.classList.remove('hidden');
    translatedLine.classList.add('hidden');
  } else {
    originalLine.classList.remove('hidden');
    translatedLine.classList.remove('hidden');
  }

  rootEl.classList.toggle('is-locked', Boolean(cfg.locked));
  btnLock.textContent = cfg.locked ? '已锁定' : '穿透';

  scheduleAutoFade();
}

function applyState(st) {
  if (!st) return;
  currentState = { ...currentState, ...st };

  if (!listenBusy) {
    btnListen.classList.toggle('is-active', Boolean(st.listening));
    listenLabel.textContent = st.listening ? '监听中' : '开启监听';
  }

  if (!st.listening && !st.demoPreview) {
    rootEl.classList.add('force-toolbar');
  } else {
    rootEl.classList.remove('force-toolbar');
  }

  if (st.bridgeState === 'needs_language_pack' && st.bridgeMessage) {
    showToast(st.bridgeMessage, 12000);
  }
  scheduleAutoFade();
}

function renderCaption(payload) {
  if (!payload) return;
  wakeOverlay();
  if (payload.original) {
    originalLine.textContent = payload.original;
  }
  if (payload.translated) {
    translatedLine.textContent = payload.translated;
  } else if (payload.translating) {
    translatedLine.textContent = '…';
  }
}

rootEl.addEventListener('mouseenter', () => {
  isHovering = true;
  wakeOverlay();
});

rootEl.addEventListener('mouseleave', () => {
  isHovering = false;
  scheduleAutoFade();
});

btnListen.addEventListener('click', async () => {
  if (listenBusy) return;
  listenBusy = true;
  const starting = !currentState.listening;
  btnListen.disabled = true;
  listenSpinner.classList.remove('hidden');
  listenLabel.textContent = starting ? '启动中…' : '停止中…';
  try {
    const nextState = await window.vatApi.toggleListening();
    listenBusy = false;
    applyState(nextState);
    if (nextState.listening) {
      originalLine.textContent = 'Listening to system audio via Windows 11 LiveCaptions...';
      translatedLine.textContent = '正在聆听系统声音，播放视频后将实时显示中文字幕';
      wakeOverlay();
    }
  } finally {
    listenBusy = false;
    btnListen.disabled = false;
    listenSpinner.classList.add('hidden');
    applyState(currentState);
  }
});

btnMode.addEventListener('click', async () => {
  if (!currentConfig) return;
  const idx = MODE_ORDER.indexOf(currentConfig.displayMode);
  const nextMode = MODE_ORDER[(idx + 1) % MODE_ORDER.length];
  const updated = await window.vatApi.updateConfig({ displayMode: nextMode });
  applyConfig(updated);
});

btnFontDec.addEventListener('click', async () => {
  if (!currentConfig) return;
  const nextFont = Math.max(16, currentConfig.fontSize - 2);
  const nextOrig = Math.max(11, currentConfig.originalFontSize - 1);
  const updated = await window.vatApi.updateConfig({ fontSize: nextFont, originalFontSize: nextOrig });
  applyConfig(updated);
});

btnFontInc.addEventListener('click', async () => {
  if (!currentConfig) return;
  const nextFont = Math.min(52, currentConfig.fontSize + 2);
  const nextOrig = Math.min(30, currentConfig.originalFontSize + 1);
  const updated = await window.vatApi.updateConfig({ fontSize: nextFont, originalFontSize: nextOrig });
  applyConfig(updated);
});

btnLock.addEventListener('click', async () => {
  if (!currentConfig) return;
  await window.vatApi.setLocked(!currentConfig.locked);
});

btnSettings.addEventListener('click', () => {
  window.vatApi.openSettings();
});

btnHide.addEventListener('click', () => {
  window.vatApi.setVisible(false);
});

window.vatApi.onConfig((cfg) => applyConfig(cfg));
window.vatApi.onStatus((st) => applyState(st));
window.vatApi.onCaption((cap) => renderCaption(cap));
window.vatApi.onToast((msg) => showToast(msg && msg.text));
window.vatApi.onDemoPreview((payload) => {
  currentState.demoPreview = Boolean(payload && payload.enabled);
  if (currentState.demoPreview) {
    renderCaption({
      original: 'This floating desktop lyric overlay stays clear over any video player.',
      translated: '桌面歌词式悬浮字幕已开启预览：可透明、自由拖动、无声淡出与鼠标穿透'
    });
  } else {
    scheduleAutoFade();
  }
});

(async function init() {
  const [cfg, st] = await Promise.all([window.vatApi.getConfig(), window.vatApi.getState()]);
  applyConfig(cfg);
  applyState(st);
  if (st && st.latestCaption && (st.latestCaption.translated || st.latestCaption.original)) {
    renderCaption(st.latestCaption);
  }
})();
