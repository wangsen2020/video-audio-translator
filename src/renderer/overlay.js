const MODE_ORDER = ['bilingual', 'translated', 'original'];
const MODE_LABELS = {
  bilingual: '双语',
  translated: '仅中文',
  original: '仅原文'
};

const rootEl = document.getElementById('overlay-root');
const lyricStage = document.getElementById('lyric-stage');
const lyricList = document.getElementById('lyric-list');
const placeholderEl = document.getElementById('placeholder-line');
const activeEl = document.getElementById('active-line');
const activeOrigEl = document.getElementById('active-original');
const activeTransEl = document.getElementById('active-translated');

const btnListen = document.getElementById('btn-listen');
const listenSpinner = document.getElementById('listen-spinner');
const listenLabel = document.getElementById('listen-label');
const btnMode = document.getElementById('btn-mode');
const btnFontDec = document.getElementById('btn-font-dec');
const btnFontInc = document.getElementById('btn-font-inc');
const btnClear = document.getElementById('btn-clear');
const btnLock = document.getElementById('btn-lock');
const btnSettings = document.getElementById('btn-settings');
const btnHide = document.getElementById('btn-hide');
const toastBanner = document.getElementById('toast-banner');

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

// Map of committed line id -> { id, el, origEl, transEl, committedAt, expiring }
const renderedLines = new Map();
const dismissedIds = new Set();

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

  lyricList.classList.remove('mode-bilingual', 'mode-translated', 'mode-original');
  lyricList.classList.add(`mode-${cfg.displayMode || 'bilingual'}`);

  rootEl.classList.toggle('is-locked', Boolean(cfg.locked));
  btnLock.textContent = cfg.locked ? '已锁定' : '穿透';

  enforceLineCap();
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

function scrollToBottomIfNeeded() {
  const distFromBottom = lyricStage.scrollHeight - lyricStage.scrollTop - lyricStage.clientHeight;
  if (!isHovering || distFromBottom < 80) {
    lyricStage.scrollTop = lyricStage.scrollHeight;
  }
}

function expireLineEntry(entry) {
  if (!entry || entry.expiring) return;
  entry.expiring = true;
  dismissedIds.add(entry.id);
  renderedLines.delete(entry.id);
  entry.el.classList.add('is-expiring');
  setTimeout(() => {
    if (entry.el && entry.el.parentNode) {
      entry.el.parentNode.removeChild(entry.el);
    }
    updatePlaceholderVisibility();
  }, 300);
}

function enforceLineCap() {
  const maxLines = (currentConfig && currentConfig.maxHistoryLines) || 10;
  if (renderedLines.size <= maxLines) return;
  const sorted = Array.from(renderedLines.values()).sort((a, b) => a.id - b.id);
  const excess = sorted.length - maxLines;
  for (let i = 0; i < excess; i++) {
    expireLineEntry(sorted[i]);
  }
}

function updatePlaceholderVisibility() {
  const hasLines = renderedLines.size > 0 || !activeEl.classList.contains('hidden');
  placeholderEl.classList.toggle('hidden', hasLines);
}

function upsertCommittedLine(item) {
  if (!item || dismissedIds.has(item.id)) return;
  let entry = renderedLines.get(item.id);
  if (entry) {
    if (entry.origEl.textContent !== item.original) {
      entry.origEl.textContent = item.original || '';
    }
    const nextTrans = item.translated || '';
    if (entry.transEl.textContent !== nextTrans) {
      entry.transEl.textContent = nextTrans;
    }
    return;
  }

  const el = document.createElement('div');
  el.className = 'lyric-item';
  el.dataset.lineId = String(item.id);

  const origEl = document.createElement('div');
  origEl.className = 'lyric-original';
  origEl.textContent = item.original || '';

  const transEl = document.createElement('div');
  transEl.className = 'lyric-translated';
  transEl.textContent = item.translated || '';

  el.appendChild(origEl);
  el.appendChild(transEl);
  lyricList.insertBefore(el, activeEl);

  entry = {
    id: item.id,
    el,
    origEl,
    transEl,
    committedAt: item.committedAt || Date.now(),
    expiring: false
  };
  renderedLines.set(item.id, entry);
}

function clearAllLines() {
  for (const entry of renderedLines.values()) {
    if (entry.el && entry.el.parentNode) {
      entry.el.parentNode.removeChild(entry.el);
    }
  }
  renderedLines.clear();
  dismissedIds.clear();
  activeEl.classList.add('hidden');
  activeOrigEl.textContent = '';
  activeTransEl.textContent = '';
  updatePlaceholderVisibility();
}

function renderCaptionsState(payload) {
  if (!payload) return;
  wakeOverlay();

  const lines = Array.isArray(payload.committedLines) ? payload.committedLines : [];
  if (lines.length === 0 && !payload.activeLine) {
    clearAllLines();
    return;
  }

  for (const item of lines) {
    upsertCommittedLine(item);
  }
  enforceLineCap();

  if (payload.activeLine && payload.activeLine.original) {
    activeOrigEl.textContent = payload.activeLine.original;
    activeTransEl.textContent = payload.activeLine.translated || '';
    activeEl.classList.remove('hidden');
  } else {
    activeEl.classList.add('hidden');
  }

  updatePlaceholderVisibility();
  scrollToBottomIfNeeded();
}

function renderSingleCaptionFallback(payload) {
  if (!payload) return;
  wakeOverlay();
  placeholderEl.classList.remove('hidden');
  const orig = placeholderEl.querySelector('.lyric-original');
  const trans = placeholderEl.querySelector('.lyric-translated');
  if (orig && payload.original) orig.textContent = payload.original;
  if (trans && payload.translated) trans.textContent = payload.translated;
}

// Time-based expiry ONLY begins once retained lines reach maxHistoryLines (e.g. 10 lines)
setInterval(() => {
  if (isHovering || !currentConfig) return;
  const maxLines = currentConfig.maxHistoryLines || 10;
  if (renderedLines.size < maxLines) return;
  const expireMs = (currentConfig.lineExpireSeconds || 5) * 1000;
  const sorted = Array.from(renderedLines.values()).sort((a, b) => a.id - b.id);
  const oldest = sorted[0];
  if (oldest && Date.now() - oldest.committedAt >= expireMs) {
    expireLineEntry(oldest);
  }
}, 1000);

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
    if (nextState.listening && renderedLines.size === 0) {
      renderSingleCaptionFallback({
        original: 'Listening to system audio via Windows 11 LiveCaptions...',
        translated: '正在聆听系统声音，播放视频后将实时保留并翻译中文字幕'
      });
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

btnClear.addEventListener('click', async () => {
  await window.vatApi.clearCaptions();
  clearAllLines();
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
window.vatApi.onCaptionsState((state) => renderCaptionsState(state));
window.vatApi.onCaptionLineUpdate((item) => {
  upsertCommittedLine(item);
  scrollToBottomIfNeeded();
});
window.vatApi.onCaption((cap) => renderSingleCaptionFallback(cap));
window.vatApi.onToast((msg) => showToast(msg && msg.text));
window.vatApi.onDemoPreview((payload) => {
  currentState.demoPreview = Boolean(payload && payload.enabled);
  if (currentState.demoPreview) {
    renderSingleCaptionFallback({
      original: 'This floating desktop lyric overlay retains context lines cleanly.',
      translated: '桌面歌词式悬浮字幕已开启预览：顶部吸边操作栏、稳定保留10行上下文与防闪烁翻译'
    });
  } else {
    scheduleAutoFade();
  }
});

(async function init() {
  const [cfg, st] = await Promise.all([window.vatApi.getConfig(), window.vatApi.getState()]);
  applyConfig(cfg);
  applyState(st);
  if (st && st.captionsState && (st.captionsState.committedLines.length > 0 || st.captionsState.activeLine)) {
    renderCaptionsState(st.captionsState);
  } else if (st && st.latestCaption && (st.latestCaption.translated || st.latestCaption.original)) {
    renderSingleCaptionFallback(st.latestCaption);
  }
})();
