const SENTENCE_SPLIT_RE = /(?<=[.?!。？！\n])\s*/;
const TAIL_LIMIT = 15;

function normalizeCaptionText(rawText) {
  if (typeof rawText !== 'string') return '';
  return rawText
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

function normalizeFingerprint(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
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

function splitAllSentences(rawText, maxActiveChars = 160) {
  const normalized = normalizeCaptionText(rawText);
  if (!normalized) {
    return {
      normalized: '',
      completed: [],
      active: ''
    };
  }

  const parts = normalized
    .split(SENTENCE_SPLIT_RE)
    .map((s) => s.trim())
    .filter(Boolean);

  if (parts.length === 0) {
    return { normalized, completed: [], active: '' };
  }

  const last = parts[parts.length - 1];
  const lastEndsPunct = /[.?!。？！]$/.test(last);

  if (lastEndsPunct) {
    return {
      normalized,
      completed: parts,
      active: ''
    };
  }

  return {
    normalized,
    completed: parts.slice(0, -1),
    active: trimTailToWindow(last, maxActiveChars)
  };
}

function splitCaptionSentences(rawText, maxActiveChars = 160) {
  const res = splitAllSentences(rawText, maxActiveChars);
  const committed = res.completed.length > 0 ? res.completed[res.completed.length - 1] : '';
  return {
    normalized: res.normalized,
    committed,
    active: res.active
  };
}

class CaptionPipeline {
  constructor(options = {}) {
    this.maxActiveChars = options.maxActiveChars || 160;
    this.lastNormalized = '';
    this.lastCommitted = '';
    this.lastActive = '';
    this.prevCompletedFingerprints = [];
    this.isFirstPush = true;
  }

  _diffNewCompleted(completed) {
    if (!completed || completed.length === 0) return [];
    const fps = completed.map(normalizeFingerprint);

    if (this.isFirstPush) {
      this.isFirstPush = false;
      this.prevCompletedFingerprints = fps.slice(-TAIL_LIMIT);
      // On initial attach, seed history and return at most the last 1 completed sentence
      return [completed[completed.length - 1]];
    }

    if (this.prevCompletedFingerprints.length === 0) {
      this.prevCompletedFingerprints = fps.slice(-TAIL_LIMIT);
      return completed.slice(-3);
    }

    // Find the longest suffix of prevCompletedFingerprints that matches a prefix of fps
    let overlap = 0;
    const maxOverlap = Math.min(this.prevCompletedFingerprints.length, fps.length);
    for (let k = maxOverlap; k >= 1; k--) {
      let matched = true;
      for (let i = 0; i < k; i++) {
        if (this.prevCompletedFingerprints[this.prevCompletedFingerprints.length - k + i] !== fps[i]) {
          matched = false;
          break;
        }
      }
      if (matched) {
        overlap = k;
        break;
      }
    }

    let newly = [];
    if (overlap > 0) {
      newly = completed.slice(overlap);
    } else {
      // Fallback: find the last anchor from prevCompletedFingerprints anywhere in fps
      const lastPrevFp = this.prevCompletedFingerprints[this.prevCompletedFingerprints.length - 1];
      const anchorIdx = fps.lastIndexOf(lastPrevFp);
      if (anchorIdx >= 0) {
        newly = completed.slice(anchorIdx + 1);
      } else {
        // Also avoid re-emitting sentences whose fingerprint already appeared in prevCompletedFingerprints
        const seen = new Set(this.prevCompletedFingerprints);
        newly = completed.filter((_, idx) => !seen.has(fps[idx]));
        if (newly.length > 5) {
          newly = newly.slice(-2);
        }
      }
    }

    // Filter out empty or duplicate fingerprints within the newly extracted batch
    const prevSet = new Set(this.prevCompletedFingerprints);
    const filtered = [];
    for (const s of newly) {
      const fp = normalizeFingerprint(s);
      if (!fp || prevSet.has(fp)) continue;
      prevSet.add(fp);
      filtered.push(s);
    }

    this.prevCompletedFingerprints = fps.slice(-TAIL_LIMIT);
    return filtered;
  }

  push(rawText) {
    const parsed = splitAllSentences(rawText, this.maxActiveChars);
    if (!parsed.normalized) {
      return {
        changed: false,
        committedChanged: false,
        activeChanged: false,
        committed: this.lastCommitted,
        newlyCommitted: [],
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
        newlyCommitted: [],
        active: this.lastActive,
        displayOriginal: parsed.active || this.lastCommitted
      };
    }

    const newlyCommitted = this._diffNewCompleted(parsed.completed);
    const committed =
      newlyCommitted.length > 0
        ? newlyCommitted[newlyCommitted.length - 1]
        : parsed.completed.length > 0
          ? parsed.completed[parsed.completed.length - 1]
          : this.lastCommitted;

    const committedChanged = newlyCommitted.length > 0;
    const activeChanged = parsed.active !== this.lastActive;

    this.lastNormalized = parsed.normalized;
    if (committed) {
      this.lastCommitted = committed;
    }
    this.lastActive = parsed.active;

    const displayOriginal = parsed.active || committed;
    return {
      changed: committedChanged || activeChanged,
      committedChanged,
      activeChanged,
      committed,
      newlyCommitted,
      active: parsed.active,
      displayOriginal
    };
  }

  reset() {
    this.lastNormalized = '';
    this.lastCommitted = '';
    this.lastActive = '';
    this.prevCompletedFingerprints = [];
    this.isFirstPush = true;
  }
}

module.exports = {
  normalizeCaptionText,
  normalizeFingerprint,
  splitAllSentences,
  splitCaptionSentences,
  CaptionPipeline
};
