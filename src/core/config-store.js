const fs = require('fs');
const path = require('path');

const DEFAULT_OPENAI_PROMPT =
  'You are a concise real-time subtitle translator. Translate the speech into natural, fluent target language. Output ONLY the translated text without quotes or explanations.';

const DEFAULT_CONFIG = Object.freeze({
  autoStartListening: true,
  hideNativeWindow: true,
  closeNativeOnExit: true,
  sourceLang: 'en-US',
  displayMode: 'bilingual', // 'bilingual' | 'translated' | 'original'
  translationTiming: 'sentence', // 'sentence' | 'realtime'
  sentenceSettleMs: 850,
  speechPauseMs: 1600,
  theme: 'netease-dark', // 'netease-dark' | 'qq-green' | 'pure-white' | 'cinema-gold'
  fontSize: 16,
  originalFontSize: 13,
  bgOpacity: 0.45,
  textOpacity: 1,
  autoHideSeconds: 0,
  maxHistoryLines: 10,
  lineExpireSeconds: 5,
  locked: false,
  bounds: {
    x: null,
    y: null,
    width: 880,
    height: 380
  },
  shortcuts: {
    toggleVisible: 'Alt+L',
    toggleLock: 'Alt+Shift+L',
    toggleListen: 'Alt+Shift+S'
  },
  translator: {
    provider: 'auto', // 'auto' | 'edge' | 'google' | 'openai' | 'deepl'
    targetLang: 'zh-Hans',
    openaiBaseUrl: 'http://127.0.0.1:11434/v1',
    openaiApiKey: '',
    openaiModel: 'qwen3:8b-local',
    openaiPrompt: DEFAULT_OPENAI_PROMPT,
    deeplApiKey: ''
  }
});

const VALID_DISPLAY_MODES = new Set(['bilingual', 'translated', 'original']);
const VALID_TRANSLATION_TIMINGS = new Set(['sentence', 'realtime']);
const VALID_THEMES = new Set(['netease-dark', 'qq-green', 'pure-white', 'cinema-gold']);
const VALID_PROVIDERS = new Set(['auto', 'edge', 'google', 'openai', 'deepl']);

function clampNumber(val, min, max, fallback) {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function cloneDefaults() {
  return JSON.parse(JSON.stringify(DEFAULT_CONFIG));
}

function normalizeConfig(raw) {
  const base = cloneDefaults();
  if (!raw || typeof raw !== 'object') return base;

  if (typeof raw.autoStartListening === 'boolean') base.autoStartListening = raw.autoStartListening;
  if (typeof raw.hideNativeWindow === 'boolean') base.hideNativeWindow = raw.hideNativeWindow;
  if (typeof raw.closeNativeOnExit === 'boolean') base.closeNativeOnExit = raw.closeNativeOnExit;
  if (typeof raw.sourceLang === 'string' && raw.sourceLang.trim()) base.sourceLang = raw.sourceLang.trim();
  if (VALID_DISPLAY_MODES.has(raw.displayMode)) base.displayMode = raw.displayMode;
  if (VALID_TRANSLATION_TIMINGS.has(raw.translationTiming)) base.translationTiming = raw.translationTiming;
  base.sentenceSettleMs = Math.round(clampNumber(raw.sentenceSettleMs, 100, 2500, base.sentenceSettleMs));
  base.speechPauseMs = Math.round(clampNumber(raw.speechPauseMs, 600, 5000, base.speechPauseMs));
  if (VALID_THEMES.has(raw.theme)) base.theme = raw.theme;

  base.fontSize = Math.round(clampNumber(raw.fontSize, 16, 52, base.fontSize));
  base.originalFontSize = Math.round(clampNumber(raw.originalFontSize, 11, 30, base.originalFontSize));
  base.bgOpacity = Number(clampNumber(raw.bgOpacity, 0, 0.9, base.bgOpacity).toFixed(2));
  base.textOpacity = Number(clampNumber(raw.textOpacity, 0.3, 1, base.textOpacity).toFixed(2));
  base.autoHideSeconds = Math.round(clampNumber(raw.autoHideSeconds, 0, 60, base.autoHideSeconds));
  base.maxHistoryLines = Math.round(clampNumber(raw.maxHistoryLines, 3, 25, base.maxHistoryLines));
  base.lineExpireSeconds = Math.round(clampNumber(raw.lineExpireSeconds, 2, 30, base.lineExpireSeconds));
  if (typeof raw.locked === 'boolean') base.locked = raw.locked;

  if (raw.bounds && typeof raw.bounds === 'object') {
    base.bounds = {
      x: Number.isFinite(raw.bounds.x) ? Math.round(raw.bounds.x) : null,
      y: Number.isFinite(raw.bounds.y) ? Math.round(raw.bounds.y) : null,
      width: Math.round(clampNumber(raw.bounds.width, 360, 2400, base.bounds.width)),
      height: Math.round(clampNumber(raw.bounds.height, 96, 600, base.bounds.height))
    };
  }

  if (raw.shortcuts && typeof raw.shortcuts === 'object') {
    if (typeof raw.shortcuts.toggleVisible === 'string' && raw.shortcuts.toggleVisible.trim()) {
      base.shortcuts.toggleVisible = raw.shortcuts.toggleVisible.trim();
    }
    if (typeof raw.shortcuts.toggleLock === 'string' && raw.shortcuts.toggleLock.trim()) {
      base.shortcuts.toggleLock = raw.shortcuts.toggleLock.trim();
    }
    if (typeof raw.shortcuts.toggleListen === 'string' && raw.shortcuts.toggleListen.trim()) {
      base.shortcuts.toggleListen = raw.shortcuts.toggleListen.trim();
    }
  }

  if (raw.translator && typeof raw.translator === 'object') {
    if (VALID_PROVIDERS.has(raw.translator.provider)) {
      base.translator.provider = raw.translator.provider;
    }
    if (typeof raw.translator.targetLang === 'string' && raw.translator.targetLang.trim()) {
      base.translator.targetLang = raw.translator.targetLang.trim();
    }
    if (typeof raw.translator.openaiBaseUrl === 'string') {
      base.translator.openaiBaseUrl = raw.translator.openaiBaseUrl.trim() || DEFAULT_CONFIG.translator.openaiBaseUrl;
    }
    if (typeof raw.translator.openaiApiKey === 'string') {
      base.translator.openaiApiKey = raw.translator.openaiApiKey.trim();
    }
    if (typeof raw.translator.openaiModel === 'string') {
      base.translator.openaiModel = raw.translator.openaiModel.trim() || DEFAULT_CONFIG.translator.openaiModel;
    }
    if (typeof raw.translator.openaiPrompt === 'string') {
      base.translator.openaiPrompt = raw.translator.openaiPrompt.trim() || DEFAULT_OPENAI_PROMPT;
    }
    if (typeof raw.translator.deeplApiKey === 'string') {
      base.translator.deeplApiKey = raw.translator.deeplApiKey.trim();
    }
  }

  return base;
}

function deepMergeConfig(current, patch) {
  const merged = cloneDefaults();
  Object.assign(merged, current);
  if (patch && typeof patch === 'object') {
    for (const [key, val] of Object.entries(patch)) {
      if (key === 'bounds' || key === 'shortcuts' || key === 'translator') {
        merged[key] = Object.assign({}, current[key] || {}, val && typeof val === 'object' ? val : {});
      } else {
        merged[key] = val;
      }
    }
  }
  return normalizeConfig(merged);
}

function clampBounds(bounds, workAreas) {
  const b = {
    x: bounds && Number.isFinite(bounds.x) ? Math.round(bounds.x) : null,
    y: bounds && Number.isFinite(bounds.y) ? Math.round(bounds.y) : null,
    width: Math.round(clampNumber(bounds && bounds.width, 360, 2400, DEFAULT_CONFIG.bounds.width)),
    height: Math.round(clampNumber(bounds && bounds.height, 96, 600, DEFAULT_CONFIG.bounds.height))
  };

  if (!Array.isArray(workAreas) || workAreas.length === 0) {
    return {
      x: b.x !== null ? b.x : 200,
      y: b.y !== null ? b.y : 680,
      width: b.width,
      height: b.height
    };
  }

  const primary = workAreas[0];
  const width = Math.min(b.width, primary.width);
  const height = Math.min(b.height, primary.height);

  if (b.x === null || b.y === null) {
    return {
      x: Math.round(primary.x + (primary.width - width) / 2),
      y: Math.round(primary.y + primary.height - height - 48),
      width,
      height
    };
  }

  // Find a workArea containing the center point or fall back to primary
  const cx = b.x + width / 2;
  const cy = b.y + height / 2;
  let targetArea = workAreas.find(
    (wa) => cx >= wa.x && cx <= wa.x + wa.width && cy >= wa.y && cy <= wa.y + wa.height
  );
  if (!targetArea) {
    targetArea = primary;
  }

  const minX = targetArea.x;
  const maxX = targetArea.x + targetArea.width - width;
  const minY = targetArea.y;
  const maxY = targetArea.y + targetArea.height - height;

  return {
    x: Math.round(Math.min(Math.max(b.x, minX), Math.max(minX, maxX))),
    y: Math.round(Math.min(Math.max(b.y, minY), Math.max(minY, maxY))),
    width: Math.min(b.width, targetArea.width),
    height: Math.min(b.height, targetArea.height)
  };
}

class ConfigStore {
  constructor(configDir) {
    this.configDir = configDir;
    this.configPath = path.join(configDir, 'config.json');
    this.config = cloneDefaults();
  }

  load() {
    fs.mkdirSync(this.configDir, { recursive: true });
    if (!fs.existsSync(this.configPath)) {
      this.config = cloneDefaults();
      this.saveSync();
      return this.get();
    }
    try {
      const raw = fs.readFileSync(this.configPath, 'utf8');
      this.config = normalizeConfig(JSON.parse(raw));
    } catch {
      this.config = cloneDefaults();
    }
    return this.get();
  }

  get() {
    return JSON.parse(JSON.stringify(this.config));
  }

  update(patch) {
    this.config = deepMergeConfig(this.config, patch);
    this.saveSync();
    return this.get();
  }

  resetBounds(workAreas) {
    const centered = clampBounds(
      {
        x: null,
        y: null,
        width: DEFAULT_CONFIG.bounds.width,
        height: DEFAULT_CONFIG.bounds.height
      },
      workAreas
    );
    return this.update({ bounds: centered });
  }

  saveSync() {
    fs.mkdirSync(this.configDir, { recursive: true });
    const tmpPath = `${this.configPath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(this.config, null, 2) + '\n', 'utf8');
    fs.renameSync(tmpPath, this.configPath);
  }
}

module.exports = {
  DEFAULT_CONFIG,
  DEFAULT_OPENAI_PROMPT,
  ConfigStore,
  normalizeConfig,
  clampBounds
};
