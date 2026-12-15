const SENTENCE_SPLIT_RE = /(?<=[.?!。？！\n])\s*/;

function normalizeCaptionText(rawText) {
  if (typeof rawText !== 'string') return '';
  return rawText
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

function trimTailToWindow(text, maxChars) {
  if (!text || text.length <= maxChars) return text;
  const slice = text.slice(text.length - maxChars);
  const firstSpace = slice.indexOf(' ');
  if (firstSpace > 0 && firstSpace < 24) {
    return slice.slice(firstSpace + 1).trim();
  }
  return slice.trim();
}

function splitCaptionSentences(rawText, maxActiveChars = 160) {
  const normalized = normalizeCaptionText(rawText);
  if (!normalized) {
    return {
      normalized: '',
      committed: '',
      active: ''
    };
  }

  const parts = normalized
    .split(SENTENCE_SPLIT_RE)
    .map((s) => s.trim())
    .filter(Boolean);

  if (parts.length === 0) {
    return { normalized, committed: '', active: '' };
  }

  const last = parts[parts.length - 1];
  const lastEndsPunct = /[.?!。？！]$/.test(last);

  if (lastEndsPunct) {
    return {
      normalized,
      committed: last,
      active: ''
    };
  }

  const committed = parts.length >= 2 ? parts[parts.length - 2] : '';
  const active = trimTailToWindow(last, maxActiveChars);

  return {
    normalized,
    committed,
    active
  };
}

class CaptionPipeline {
  constructor(options = {}) {
    this.maxActiveChars = options.maxActiveChars || 160;
    this.lastNormalized = '';
    this.lastCommitted = '';
    this.lastActive = '';
  }

  push(rawText) {
    const parsed = splitCaptionSentences(rawText, this.maxActiveChars);
    if (!parsed.normalized) {
      return {
        changed: false,
        committedChanged: false,
        activeChanged: false,
        committed: this.lastCommitted,
        active: this.lastActive,
        displayOriginal: ''
      };
    }

    if (parsed.normalized === this.lastNormalized) {
      return {
        changed: false,
        committedChanged: false,
        activeChanged: false,
        committed: this.lastCommitted,
        active: this.lastActive,
        displayOriginal: parsed.active || parsed.committed
      };
    }

    const committedChanged = Boolean(parsed.committed && parsed.committed !== this.lastCommitted);
    const activeChanged = parsed.active !== this.lastActive;

    this.lastNormalized = parsed.normalized;
    if (parsed.committed) {
      this.lastCommitted = parsed.committed;
    }
    this.lastActive = parsed.active;

    const displayOriginal = parsed.active || parsed.committed;
    return {
      changed: committedChanged || activeChanged,
      committedChanged,
      activeChanged,
      committed: parsed.committed,
      active: parsed.active,
      displayOriginal
    };
  }

  reset() {
    this.lastNormalized = '';
    this.lastCommitted = '';
    this.lastActive = '';
  }
}

module.exports = {
  normalizeCaptionText,
  splitCaptionSentences,
  CaptionPipeline
};
