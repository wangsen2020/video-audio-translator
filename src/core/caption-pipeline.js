const TAIL_LIMIT = 15;

const ABBREVIATIONS = new Set([
  'mr',
  'mrs',
  'ms',
  'dr',
  'prof',
  'sr',
  'jr',
  'st',
  'vs',
  'etc',
  'no',
  'fig',
  'inc',
  'ltd',
  'co',
  'corp',
  'dept',
  'est',
  'approx',
  'jan',
  'feb',
  'mar',
  'apr',
  'aug',
  'sep',
  'sept',
  'oct',
  'nov',
  'dec',
  'vol',
  'al',
  'eg',
  'ie'
]);

const DOTTED_ABBR_RE = /(?:^|[\s(])(?:[A-Za-z]\.){2,}$/;
const CONJUNCTIONS = [' because ', ' although ', ' however ', ' which ', ' while ', ' and ', ' but ', ' so '];

function normalizeCaptionText(rawText) {
  if (typeof rawText !== 'string') return '';
  // LiveCaptions inserts '\n' for UI line wraps; normalize line breaks to spaces so abbreviations/sentences stay intact
  return rawText
    .replace(/[\r\n]+/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

function normalizeFingerprint(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function isAbbreviationBeforeDot(text, dotIdx) {
  const before = text.slice(0, dotIdx + 1);
  if (DOTTED_ABBR_RE.test(before)) {
    return true;
  }
  const match = before.match(/(?:^|[\s("'])([A-Za-z]{1,10})\.$/);
  if (!match) return false;
  return ABBREVIATIONS.has(match[1].toLowerCase());
}

function isTerminalPunctuation(text, idx) {
  const ch = text[idx];
  if (ch === '。' || ch === '？' || ch === '！') {
    return true;
  }
  if (ch === '?' || ch === '!') {
    const next = text[idx + 1] || '';
    return next === '' || /\s|["')\]”’」]/.test(next);
  }
  if (ch === '.') {
    const prev = text[idx - 1] || '';
    const next = text[idx + 1] || '';
    if (next === '.') return false;
    if (prev === '.') {
      // Closing ellipsis '...' ends a sentence if at end or followed by capitalized next sentence
      return next === '' || /^\s+[A-Z\u4e00-\u9fa5]/.test(text.slice(idx + 1));
    }
    // Decimal / version number like 3.5 or 0.1.5
    if (/\d/.test(prev) && /\d/.test(next)) return false;
    // Must be end of text, whitespace, or closing quote before next sentence
    if (next !== '' && !/\s|["')\]”’」]/.test(next)) return false;
    // Abbreviations like Mr., Dr., U.S., e.g., i.e.
    if (isAbbreviationBeforeDot(text, idx)) return false;
    return true;
  }
  return false;
}

function isSubstantialClause(clauseText) {
  const clean = String(clauseText || '').trim();
  if (!clean) return false;
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length >= 4) return true;
  const nonSpace = clean.replace(/\s+/g, '');
  if (nonSpace.length >= 18) return true;
  const cjk = clean.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g);
  return Boolean(cjk && cjk.length >= 6);
}

function isClauseBreakPunctuation(text, idx, clauseStart) {
  const ch = text[idx];
  if (ch !== ',' && ch !== ';' && ch !== '，' && ch !== '；') {
    return false;
  }
  const prev = text[idx - 1] || '';
  const next = text[idx + 1] || '';
  // Exclude numeric thousand separators such as 1,000
  if (ch === ',' && /\d/.test(prev) && /\d/.test(next)) {
    return false;
  }
  // Keep comma attached when followed by parenthetical abbreviations like ", e.g." / ", i.e." / ", etc."
  if (/^\s*(?:e\.g\.|i\.e\.|etc\.)/i.test(text.slice(idx + 1))) {
    return false;
  }
  // Only split substantial clauses (ignore short interjections like "like, hey.")
  const clauseText = text.slice(clauseStart, idx + 1).trim();
  return isSubstantialClause(clauseText);
}

function splitAllSentences(rawText, maxActiveChars = 220) {
  const normalized = normalizeCaptionText(rawText);
  if (!normalized) {
    return {
      normalized: '',
      completed: [],
      active: ''
    };
  }

  const completed = [];
  let start = 0;
  for (let i = 0; i < normalized.length; i++) {
    if (isTerminalPunctuation(normalized, i) || isClauseBreakPunctuation(normalized, i, start)) {
      // Consume trailing closing quotes if immediately attached
      let endIdx = i + 1;
      while (endIdx < normalized.length && /["')\]”’」]/.test(normalized[endIdx])) {
        endIdx++;
      }
      const seg = normalized.slice(start, endIdx).trim();
      if (seg) {
        completed.push(seg);
      }
      start = endIdx;
      while (start < normalized.length && /\s/.test(normalized[start])) {
        start++;
      }
      i = start - 1;
    }
  }

  const trailing = normalized.slice(start).trim();
  const active = trimTailToWindow(trailing, maxActiveChars);

  return {
    normalized,
    completed,
    active
  };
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

function splitCaptionSentences(rawText, maxActiveChars = 220) {
  const res = splitAllSentences(rawText, maxActiveChars);
  const committed = res.completed.length > 0 ? res.completed[res.completed.length - 1] : '';
  return {
    normalized: res.normalized,
    committed,
    active: res.active
  };
}

function splitLongUnpunctuatedClause(text, options = {}) {
  const minWords = options.minWords || 20;
  const minChars = options.minChars || 120;
  const clean = String(text || '').trim();
  if (!clean) return null;

  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length < minWords && clean.length < minChars) {
    return null;
  }

  const minCut = Math.floor(clean.length * 0.35);
  const maxCut = Math.floor(clean.length * 0.88);
  const idealCut = Math.floor(clean.length * 0.72);

  let bestIdx = -1;
  let bestDist = Infinity;

  // 1. Prefer clause punctuation (, ; — -- ， ；)
  const punctRe = /[,;—，；]|--/g;
  let m;
  while ((m = punctRe.exec(clean)) !== null) {
    const cut = m.index + m[0].length;
    if (cut >= minCut && cut <= maxCut) {
      const dist = Math.abs(cut - idealCut);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = cut;
      }
    }
  }

  // 2. Fallback to conjunction boundaries
  if (bestIdx < 0) {
    const lower = clean.toLowerCase();
    for (const conj of CONJUNCTIONS) {
      let from = minCut;
      while (from < maxCut) {
        const idx = lower.indexOf(conj, from);
        if (idx < 0 || idx > maxCut) break;
        const cut = idx; // split right before conjunction so second half keeps conjunction
        if (cut >= minCut) {
          const dist = Math.abs(cut - idealCut);
          if (dist < bestDist) {
            bestDist = dist;
            bestIdx = cut;
          }
        }
        from = idx + conj.length;
      }
    }
  }

  // 3. Hard fallback at nearest space
  if (bestIdx < 0) {
    const spaceIdx = clean.lastIndexOf(' ', maxCut);
    if (spaceIdx >= minCut) {
      bestIdx = spaceIdx;
    }
  }

  if (bestIdx < 0) return null;
  const head = clean.slice(0, bestIdx).trim();
  const tail = clean.slice(bestIdx).trim();
  if (!head || !tail) return null;
  return { head, tail };
}

function isSimilarRevision(fpA, fpB) {
  if (!fpA || !fpB) return false;
  if (fpA === fpB) return true;
  if (fpB.startsWith(fpA) || fpA.startsWith(fpB)) {
    const shorter = Math.min(fpA.length, fpB.length);
    if (shorter >= 4) {
      return true;
    }
  }
  const wordsA = fpA.split(' ').filter(Boolean);
  const wordsB = fpB.split(' ').filter(Boolean);
  const minWords = Math.min(wordsA.length, wordsB.length);
  if (minWords >= 2 && (fpB.includes(fpA) || fpA.includes(fpB))) {
    return true;
  }
  if (minWords < 3) return false;
  const setA = new Set(wordsA);
  let overlap = 0;
  for (const w of wordsB) {
    if (setA.has(w)) overlap++;
  }
  const ratio = overlap / minWords;
  return ratio >= 0.58;
}

class CaptionPipeline {
  constructor(options = {}) {
    this.maxActiveChars = options.maxActiveChars || 220;
    this.settleMs = options.settleMs !== undefined ? options.settleMs : 850;
    this.shortSettleMs =
      options.shortSettleMs !== undefined
        ? options.shortSettleMs
        : this.settleMs <= 0
          ? 0
          : Math.max(this.settleMs * 2, 1600);
    this.pauseMs = options.pauseMs !== undefined ? options.pauseMs : 1600;
    this.clauseMinWords = options.clauseMinWords || 20;
    this.clauseMinChars = options.clauseMinChars || 120;
    this.nowFn = options.nowFn || Date.now;
    this.onAsyncCommit = options.onAsyncCommit || null;

    this.lastNormalized = '';
    this.lastCommitted = '';
    this.lastActive = '';
    this.prevCompletedFingerprints = [];
    this.lastCompletedCount = 0;
    this.recentEmitted = []; // [{ text, fp }]
    this.isFirstPush = true;

    this.pendingSettling = null; // { text, fp, lastChangedAt }
    this.settleTimer = null;
    this.pauseTimer = null;
    this.consumedActiveFp = '';
    this.lastActiveRaw = '';
    this.lastActiveChangedAt = 0;
  }

  _requiredSettleMs(text) {
    if (this.settleMs <= 0) return 0;
    const words = String(text || '')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (words.length < 5 || String(text || '').trim().length < 24) {
      return this.shortSettleMs;
    }
    return this.settleMs;
  }

  _clearTimers() {
    if (this.settleTimer) {
      clearTimeout(this.settleTimer);
      this.settleTimer = null;
    }
    if (this.pauseTimer) {
      clearTimeout(this.pauseTimer);
      this.pauseTimer = null;
    }
  }

  _recordOrReviseSentence(text) {
    const fp = normalizeFingerprint(text);
    if (!fp) return null;

    // 1. Exact duplicate suppression across full 30-entry recent history
    for (let i = this.recentEmitted.length - 1; i >= 0; i--) {
      if (this.recentEmitted[i].fp === fp) {
        return null;
      }
    }

    // 2. Near-duplicate check across recent history: only allow in-place revision on latest 4 if genuinely extending
    for (let i = this.recentEmitted.length - 1; i >= 0; i--) {
      const prev = this.recentEmitted[i];
      if (isSimilarRevision(prev.fp, fp)) {
        const isRecentTail = i >= this.recentEmitted.length - 4;
        if (isRecentTail && text.length > prev.text.length) {
          const previousText = prev.text;
          prev.text = text;
          prev.fp = fp;
          return { kind: 'revise', previousText, text };
        }
        return null;
      }
    }

    this.recentEmitted.push({ text, fp });
    if (this.recentEmitted.length > 30) {
      this.recentEmitted.shift();
    }
    return { kind: 'commit', text };
  }

  _scheduleSettleTimer() {
    if (this.settleTimer) {
      clearTimeout(this.settleTimer);
      this.settleTimer = null;
    }
    if (!this.pendingSettling || !this.onAsyncCommit || this.settleMs <= 0) return;

    const delay = this._requiredSettleMs(this.pendingSettling.text);
    this.settleTimer = setTimeout(() => {
      this.settleTimer = null;
      const result = this.flushSettled();
      if (result && (result.newlyCommitted.length > 0 || result.revisedSentences.length > 0)) {
        this.onAsyncCommit(result);
      }
    }, delay);
  }

  _schedulePauseTimer() {
    if (this.pauseTimer) {
      clearTimeout(this.pauseTimer);
      this.pauseTimer = null;
    }
    if (!this.lastActive || !this.onAsyncCommit || this.pauseMs <= 0) return;

    this.pauseTimer = setTimeout(() => {
      this.pauseTimer = null;
      const result = this.flushPaused();
      if (result && (result.newlyCommitted.length > 0 || result.revisedSentences.length > 0)) {
        this.onAsyncCommit(result);
      }
    }, this.pauseMs);
  }

  flushSettled(now = this.nowFn()) {
    if (!this.pendingSettling) return null;
    const needed = this._requiredSettleMs(this.pendingSettling.text);
    if (now - this.pendingSettling.lastChangedAt < needed) {
      return null;
    }
    const text = this.pendingSettling.text;
    this.pendingSettling = null;
    const op = this._recordOrReviseSentence(text);
    const newlyCommitted = op && op.kind === 'commit' ? [op.text] : [];
    const revisedSentences = op && op.kind === 'revise' ? [{ previousText: op.previousText, text: op.text }] : [];
    if (op) {
      this.lastCommitted = op.text;
    }
    return {
      newlyCommitted,
      revisedSentences,
      active: this.lastActive
    };
  }

  flushPaused(now = this.nowFn()) {
    if (!this.lastActive || this.lastActive.length < 6) return null;
    if (now - this.lastActiveChangedAt < this.pauseMs) return null;

    const text = this.lastActive;
    const fp = normalizeFingerprint(text);
    if (!fp || fp === this.consumedActiveFp) return null;

    this.consumedActiveFp = fp;
    this.lastActive = '';
    const op = this._recordOrReviseSentence(text);
    const newlyCommitted = op && op.kind === 'commit' ? [op.text] : [];
    const revisedSentences = op && op.kind === 'revise' ? [{ previousText: op.previousText, text: op.text }] : [];
    if (op) {
      this.lastCommitted = op.text;
    }
    return {
      newlyCommitted,
      revisedSentences,
      active: ''
    };
  }

  _diffNewCompleted(completed) {
    if (!completed || completed.length === 0) return [];
    const fps = completed.map(normalizeFingerprint);

    if (this.isFirstPush) {
      this.isFirstPush = false;
      this.prevCompletedFingerprints = fps.slice(-TAIL_LIMIT);
      return [completed[completed.length - 1]];
    }

    if (this.prevCompletedFingerprints.length === 0) {
      this.prevCompletedFingerprints = fps.slice(-TAIL_LIMIT);
      return completed.slice(-3);
    }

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
      const lastPrevFp = this.prevCompletedFingerprints[this.prevCompletedFingerprints.length - 1];
      const anchorIdx = fps.lastIndexOf(lastPrevFp);
      if (anchorIdx >= 0) {
        newly = completed.slice(anchorIdx + 1);
      } else {
        const seen = new Set(this.prevCompletedFingerprints);
        newly = completed.filter((_, idx) => !seen.has(fps[idx]));
        if (newly.length > 5) {
          newly = newly.slice(-2);
        }
      }
    }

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
    const now = this.nowFn();
    const parsed = splitAllSentences(rawText, this.maxActiveChars);
    if (!parsed.normalized) {
      return {
        changed: false,
        committedChanged: false,
        activeChanged: false,
        committed: this.lastCommitted,
        newlyCommitted: [],
        revisedSentences: [],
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
        revisedSentences: [],
        active: this.lastActive,
        displayOriginal: parsed.active || this.lastCommitted
      };
    }

    const newlyCommitted = [];
    const revisedSentences = [];

    const prevCompletedCount = this.lastCompletedCount;
    const rawNewCompleted = this._diffNewCompleted(parsed.completed);
    this.lastCompletedCount = parsed.completed.length;
    const hasTrailingActive = Boolean(parsed.active);
    const activeWordsCount = parsed.active ? parsed.active.split(/\s+/).filter(Boolean).length : 0;

    // Handle pendingSettling: avoid premature flush when LiveCaptions retracts/rewrites the tail sentence
    if (this.pendingSettling) {
      const pendingIsShort = this._requiredSettleMs(this.pendingSettling.text) > this.settleMs;
      const retractedInPlace = rawNewCompleted.length === 1 && parsed.completed.length <= prevCompletedCount;

      if (
        rawNewCompleted.length > 0 &&
        (retractedInPlace || isSimilarRevision(this.pendingSettling.fp, normalizeFingerprint(rawNewCompleted[0])))
      ) {
        this.pendingSettling = {
          text: rawNewCompleted[0],
          fp: normalizeFingerprint(rawNewCompleted[0]),
          lastChangedAt: now
        };
        rawNewCompleted.shift();
      } else if (rawNewCompleted.length === 0 && parsed.completed.length < prevCompletedCount && hasTrailingActive) {
        // LiveCaptions removed the temporary period from pendingSettling and converted it back into active speech!
        const lastActiveFp = normalizeFingerprint(parsed.active);
        if (lastActiveFp && isSimilarRevision(this.pendingSettling.fp, lastActiveFp)) {
          this.pendingSettling = null;
        }
      }

      if (this.pendingSettling) {
        const shouldFlushNow =
          rawNewCompleted.length > 0 ||
          (hasTrailingActive && (!pendingIsShort || activeWordsCount >= 3));
        if (shouldFlushNow) {
          const settledText = this.pendingSettling.text;
          this.pendingSettling = null;
          const op = this._recordOrReviseSentence(settledText);
          if (op && op.kind === 'commit') newlyCommitted.push(op.text);
          else if (op && op.kind === 'revise') revisedSentences.push({ previousText: op.previousText, text: op.text });
        }
      }
    }

    if (rawNewCompleted.length > 0) {
      // All except possibly the very last closed sentence (when no active text yet & settleMs > 0) are definitely closed
      const commitImmediatelyCount =
        !hasTrailingActive && this.settleMs > 0 ? rawNewCompleted.length - 1 : rawNewCompleted.length;

      for (let i = 0; i < commitImmediatelyCount; i++) {
        const op = this._recordOrReviseSentence(rawNewCompleted[i]);
        if (op && op.kind === 'commit') newlyCommitted.push(op.text);
        else if (op && op.kind === 'revise') revisedSentences.push({ previousText: op.previousText, text: op.text });
      }

      if (commitImmediatelyCount < rawNewCompleted.length) {
        const tailSentence = rawNewCompleted[rawNewCompleted.length - 1];
        this.pendingSettling = {
          text: tailSentence,
          fp: normalizeFingerprint(tailSentence),
          lastChangedAt: now
        };
      }
    }

    // Handle active unclosed phrase (minus any portion already flushed by pause/clause split)
    let active = parsed.active;
    if (active && this.consumedActiveFp) {
      const activeFp = normalizeFingerprint(active);
      if (activeFp === this.consumedActiveFp) {
        active = '';
      } else if (activeFp.startsWith(this.consumedActiveFp + ' ')) {
        // Strip consumed prefix words proportionally
        const consumedWordCount = this.consumedActiveFp.split(' ').filter(Boolean).length;
        const words = active.split(/\s+/);
        active = words.slice(consumedWordCount).join(' ').trim();
      } else if (!this.consumedActiveFp.startsWith(activeFp)) {
        // Completely new active utterance
        this.consumedActiveFp = '';
      }
    }

    // Long unpunctuated sentence clause split fallback
    if (active) {
      const clauseSplit = splitLongUnpunctuatedClause(active, {
        minWords: this.clauseMinWords,
        minChars: this.clauseMinChars
      });
      if (clauseSplit) {
        const op = this._recordOrReviseSentence(clauseSplit.head);
        if (op && op.kind === 'commit') newlyCommitted.push(op.text);
        else if (op && op.kind === 'revise') revisedSentences.push({ previousText: op.previousText, text: op.text });
        const headWords = normalizeFingerprint(clauseSplit.head);
        this.consumedActiveFp = this.consumedActiveFp ? `${this.consumedActiveFp} ${headWords}`.trim() : headWords;
        active = clauseSplit.tail;
      }
    }

    const activeChanged = active !== this.lastActive;
    if (activeChanged) {
      this.lastActiveChangedAt = now;
    }

    const committed =
      newlyCommitted.length > 0
        ? newlyCommitted[newlyCommitted.length - 1]
        : revisedSentences.length > 0
          ? revisedSentences[revisedSentences.length - 1].text
          : this.lastCommitted;

    const committedChanged = newlyCommitted.length > 0 || revisedSentences.length > 0;

    this.lastNormalized = parsed.normalized;
    if (committed) {
      this.lastCommitted = committed;
    }
    this.lastActive = active;
    this.lastActiveRaw = parsed.active;

    if (this.pendingSettling) {
      this._scheduleSettleTimer();
    } else if (this.settleTimer) {
      clearTimeout(this.settleTimer);
      this.settleTimer = null;
    }

    if (active && active.length >= 6) {
      this._schedulePauseTimer();
    } else if (this.pauseTimer) {
      clearTimeout(this.pauseTimer);
      this.pauseTimer = null;
    }

    const displayOriginal = active || committed;
    return {
      changed: committedChanged || activeChanged,
      committedChanged,
      activeChanged,
      committed,
      newlyCommitted,
      revisedSentences,
      active,
      displayOriginal
    };
  }

  reset() {
    this._clearTimers();
    this.lastNormalized = '';
    this.lastCommitted = '';
    this.lastActive = '';
    this.lastActiveRaw = '';
    this.lastActiveChangedAt = 0;
    this.consumedActiveFp = '';
    this.prevCompletedFingerprints = [];
    this.lastCompletedCount = 0;
    this.recentEmitted = [];
    this.pendingSettling = null;
    this.isFirstPush = true;
  }

  dispose() {
    this._clearTimers();
  }
}

module.exports = {
  normalizeCaptionText,
  normalizeFingerprint,
  isAbbreviationBeforeDot,
  splitAllSentences,
  splitCaptionSentences,
  splitLongUnpunctuatedClause,
  isSimilarRevision,
  CaptionPipeline
};
