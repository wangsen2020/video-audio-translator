const fs = require('fs');
const path = require('path');

class PersistentTranslationCache {
  constructor(options = {}) {
    this.filePath = options.filePath || '';
    this.maxSize = options.maxSize || 5000;
    this.flushDelayMs = options.flushDelayMs !== undefined ? options.flushDelayMs : 1200;
    this.map = new Map();
    this.hits = 0;
    this.misses = 0;
    this.dirty = false;
    this.flushTimer = null;
  }

  load() {
    this.map.clear();
    if (!this.filePath || !fs.existsSync(this.filePath)) {
      return 0;
    }
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw);
      const entries = parsed && Array.isArray(parsed.entries) ? parsed.entries : [];
      const start = Math.max(0, entries.length - this.maxSize);
      for (let i = start; i < entries.length; i++) {
        const pair = entries[i];
        if (!Array.isArray(pair) || pair.length < 2) continue;
        const [key, val] = pair;
        if (typeof key === 'string' && val && typeof val.text === 'string' && val.text) {
          this.map.set(key, {
            text: val.text,
            providerUsed: val.providerUsed || 'cached',
            updatedAt: val.updatedAt || Date.now()
          });
        }
      }
    } catch {
      this.map.clear();
    }
    return this.map.size;
  }

  get(key) {
    if (!this.map.has(key)) {
      this.misses++;
      return undefined;
    }
    const val = this.map.get(key);
    this.map.delete(key);
    this.map.set(key, val);
    this.hits++;
    return val;
  }

  set(key, val) {
    if (!key || !val || !val.text) return;
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxSize) {
      const oldestKey = this.map.keys().next().value;
      this.map.delete(oldestKey);
    }
    this.map.set(key, {
      text: val.text,
      providerUsed: val.providerUsed || '',
      updatedAt: val.updatedAt || Date.now()
    });
    this.dirty = true;
    this._scheduleFlush();
  }

  _scheduleFlush() {
    if (!this.filePath || this.flushTimer) return;
    if (this.flushDelayMs <= 0) {
      this.flushSync();
      return;
    }
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      this.flushSync();
    }, this.flushDelayMs);
  }

  flushSync() {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (!this.filePath || !this.dirty) return false;
    try {
      const dir = path.dirname(this.filePath);
      fs.mkdirSync(dir, { recursive: true });
      const payload = {
        version: 1,
        entries: Array.from(this.map.entries())
      };
      const tmpPath = `${this.filePath}.${process.pid}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(payload), 'utf8');
      fs.renameSync(tmpPath, this.filePath);
      this.dirty = false;
      return true;
    } catch {
      return false;
    }
  }

  clear() {
    this.map.clear();
    this.hits = 0;
    this.misses = 0;
    this.dirty = true;
    this.flushSync();
  }

  getStats() {
    return {
      size: this.map.size,
      hits: this.hits,
      misses: this.misses,
      maxSize: this.maxSize
    };
  }

  dispose() {
    this.flushSync();
  }
}

module.exports = {
  PersistentTranslationCache
};
